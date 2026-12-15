import { runTransaction } from '@/lib/firestore-transaction';
import { MEASUREMENT_SAVE_TIMEOUT, isMeasurementWriteTimeout, withMeasurementWriteTimeout } from '@/lib/measurement-write';
import { workoutSyncErrorText } from '@/lib/workout-sync-conflict';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  collection,
  doc,
  getDocs,
  getDoc,
  getDocFromServer,
  setDoc,
  deleteDoc,
  query,
  where,
  writeBatch,
  type UpdateData,
} from 'firebase/firestore';
import { ref as storageRef, deleteObject } from 'firebase/storage';
import { auth, db, storage } from '@/lib/firebase';
import type { SetData, ExerciseProgress, WorkoutSession, BodyMeasurement } from '@/types';
import { MEASUREMENT_LIMITS, validateMeasurement } from '@/lib/measurement-validation';
import { calculateTonnage } from '@/lib/summary-utils';
import type { PlanCycle } from '@/types/cycles';
import { formatLocalDate, parseLocalDate } from '@/lib/utils';
import { buildWorkoutResolver } from '@/lib/exercise-name-resolver';
import { sanitizeMeasurementDoc, sanitizePlanCycleDoc, sanitizeTrainingPlanDays } from '@/lib/firestore-doc-guards';
import { resolvePlanDaysForSave } from '@/lib/training-plan-save';
import type { TrainingDay } from '@/data/trainingPlan';
import {
  buildWorkoutSessionId,
  createProvisionalWorkoutSession,
  isProvisionalWorkoutSessionId,
} from '@/lib/workout-session';
import { useTranslation } from '@/contexts/LanguageContext';
import { e2eCloudMock, isE2ECloudMockEnabled } from '@/lib/e2e-cloud-mock';
import { clampSet } from '@/lib/workout-sanitizers';
import {
  fetchWorkoutHistoryPage,
  getWorkoutReadSnapshot,
  retryMeasurementReads,
  subscribeWorkoutReads,
  selectLatestMeasurement,
  type MeasurementTier,
  type WorkoutTier,
} from '@/lib/workout-read-store';
import type { ActiveHealthGrant } from '@/lib/legal-versions';
import { useActiveHealthGrant } from '@/hooks/useHealthConsent';
import { deleteWorkoutCloudDocuments } from '@/lib/workout-delete';
import {
  buildWorkoutBackupV3,
  collectAllWorkoutBackupPages,
  planWorkoutBackupV3Restore,
  type WorkoutBackupV3RestoreItem,
} from '@/lib/workout-backup-v3';
import { createWorkoutV2SaveAdapter } from '@/lib/workout-sync-v2';
import { restoreWorkoutBackupV3Item } from '@/lib/workout-restore-v3';
import { countCompletedWorkouts, selectCompletedWorkouts } from '@/lib/completed-workouts';
import { buildBodyWeightTimeline, normalizeBodyweightLoadedWorkouts } from '@/lib/bodyweight-load';
import { isBodyweightLoadedExercise } from '@/data/exerciseLibrary';

export type { SetData, ExerciseProgress, WorkoutSession, BodyMeasurement };

const WORKOUTS_COLLECTION = 'workouts';
const MEASUREMENTS_COLLECTION = 'measurements';

// Ponowienie zapisu po limicie czasu pisze pod id z pierwszej próby (tylko nasz format).
const MEASUREMENT_ID_PATTERN = /^measurement-\d+$/;

// WP-M: wspólny sanitizer zapisu pomiaru (add + update) — usuwa undefined
// (Firebase ich nie przyjmuje) i pilnuje identyfikatorów. recordedAt przychodzi
// z zewnątrz: add daje Date.now(), edycja wartość z formularza/oryginału
// (twardy zegar w środku nadpisywałby godzinę wykonania przy edycji).
const sanitizeMeasurementWrite = (
  userId: string,
  id: string,
  measurement: Omit<BodyMeasurement, 'id' | 'userId'>,
): Record<string, string | number> => {
  const sanitized: Record<string, string | number> = { id, userId, date: measurement.date };
  for (const [key, value] of Object.entries(measurement)) {
    if (value !== undefined && key !== 'id' && key !== 'userId') {
      sanitized[key] = value;
    }
  }
  return sanitized;
};

// WP-M: best-effort sprzątnięcie zdjęcia ze Storage — błąd Storage nigdy nie
// blokuje operacji na dokumencie (wpis bez pliku > plik-sierota bez wpisu).
const deleteBodyPhotoBestEffort = async (photoPath: string): Promise<void> => {
  try {
    await deleteObject(storageRef(storage, photoPath));
  } catch (err) {
    console.error('Error deleting body photo (best-effort):', err);
  }
};

// Metryki autoregulacji (RPE/ból/jakość) — opcjonalne. Zwraca tylko zdefiniowane,
// poprawne liczby w zakresie (Firebase nie przyjmuje undefined, więc pomijamy puste).
const cleanMetrics = (ex: { rpe?: number; pain?: number; quality?: number }): Record<string, number> => {
  const out: Record<string, number> = {};
  const clamp = (v: unknown, lo: number, hi: number, step: number): number | null => {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Math.max(lo, Math.min(hi, Math.round(n / step) * step));
  };
  const rpe = clamp(ex.rpe, 0, 10, 0.5);
  const pain = clamp(ex.pain, 0, 10, 1);
  const quality = clamp(ex.quality, 0, 5, 1);
  if (ex.rpe !== undefined && rpe !== null) out.rpe = rpe;
  if (ex.pain !== undefined && pain !== null) out.pain = pain;
  if (ex.quality !== undefined && quality !== null) out.quality = quality;
  return out;
};

export const useFirebaseWorkoutReads = (
  userId: string,
  measurementTier: MeasurementTier = 'full',
  workoutTier: WorkoutTier = 'full',
  activeHealthGrant: ActiveHealthGrant | null = null,
) => {
  const healthEpoch = activeHealthGrant?.healthEpoch;
  const healthGrantId = activeHealthGrant?.healthGrantId;
  const subscribe = useCallback(
    (listener: () => void) => subscribeWorkoutReads(
      userId,
      listener,
      measurementTier,
      workoutTier,
      healthEpoch && healthGrantId ? { healthEpoch, healthGrantId } : null,
    ),
    [userId, measurementTier, workoutTier, healthEpoch, healthGrantId],
  );
  const getSnapshot = useCallback(() => getWorkoutReadSnapshot(userId), [userId]);
  const getServerSnapshot = useCallback(() => getWorkoutReadSnapshot(''), []);

  return useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );
};

type FirebaseWorkoutReads = ReturnType<typeof useFirebaseWorkoutReads>;

export const useFirebaseWorkoutActions = (
  userId: string,
  { workouts, measurements }: Pick<FirebaseWorkoutReads, 'workouts' | 'measurements'>,
  healthEpoch?: number,
  activeHealthGrant: ActiveHealthGrant | null = null,
) => {
  const { t } = useTranslation();

  const createWorkoutSession = useCallback(async (dayId: string, date?: string, cycleId?: string): Promise<{ session: WorkoutSession | null; error?: string; existing?: boolean; provisional?: boolean }> => {
    const workoutDate = date || formatLocalDate(new Date());
    const sessionId = buildWorkoutSessionId(userId, dayId, workoutDate);

    // WP-C (X38): mock chmury e2e (tylko z jawną flagą testu, patrz e2e-cloud-mock.ts).
    if (isE2ECloudMockEnabled()) {
      try {
        return e2eCloudMock.createSession(userId, dayId, workoutDate, cycleId);
      } catch (err) {
        return { session: null, error: err instanceof Error ? err.message : String(err) };
      }
    }

    // Check if workout for this date already exists (prevent duplicates)
    const existingWorkout = workouts.find(w => w.id === sessionId || (w.dayId === dayId && w.date === workoutDate));
    if (existingWorkout) {
      if (cycleId && !existingWorkout.cycleId) {
        try {
          const workoutRef = doc(db, WORKOUTS_COLLECTION, existingWorkout.id);
          const repaired = await runTransaction(db, async (transaction) => {
            const snapshot = await transaction.get(workoutRef);
            if (!snapshot.exists()) throw new Error('WORKOUT_NOT_FOUND');
            const current = { id: snapshot.id, ...snapshot.data() } as WorkoutSession;
            if (current.userId !== userId || current.dayId !== dayId || current.date !== workoutDate) {
              throw new Error('WORKOUT_IDENTITY_MISMATCH');
            }
            if (current.cycleId && current.cycleId !== cycleId) {
              throw new Error('WORKOUT_CYCLE_CONFLICT');
            }
            if (current.cycleId === cycleId) return current;

            const revision = Math.max(0, Math.floor(current.revision ?? 0)) + 1;
            transaction.update(workoutRef, { cycleId, revision });
            return { ...current, cycleId, revision };
          });
          return {
            session: repaired,
            existing: true,
          };
        } catch (err) {
          console.error('Error attaching cycleId to existing workout:', err);
        }
      }
      return { session: existingWorkout, existing: true };
    }

    const createdAt = Date.now();
    const session: WorkoutSession = {
      id: sessionId,
      userId,
      dayId,
      date: workoutDate,
      exercises: [],
      completed: false,
      // Z155: startedAt od utworzenia — backend (daily reminder) musi widzieć
      // aktywny trening od pierwszego zapisu, nie dopiero po finalnym syncu.
      startedAt: createdAt,
      updatedAt: createdAt,
      revision: 0,
      ...(cycleId && { cycleId }),
    };

    try {
      const workoutRef = doc(db, WORKOUTS_COLLECTION, session.id);
      const transactionResult = await runTransaction(db, async (transaction) => {
        const existingSnapshot = await transaction.get(workoutRef);
        if (existingSnapshot.exists()) {
          return { session: { id: existingSnapshot.id, ...existingSnapshot.data() } as WorkoutSession, existing: true };
        }

        transaction.set(workoutRef, session);
        return { session, existing: false };
      });
      return transactionResult;
    } catch (err) {
      console.error('Error creating workout:', err);
      const errorMessage = workoutSyncErrorText(err) || t('common.unknownError');
      return { session: null, error: errorMessage };
    }
  }, [workouts, userId, t]);

  const createOfflineWorkoutSession = useCallback((dayId: string, date?: string, cycleId?: string): WorkoutSession => {
    const workoutDate = date || formatLocalDate(new Date());
    return createProvisionalWorkoutSession(userId, dayId, workoutDate, cycleId);
  }, [userId]);

  const getWorkoutsByDay = useCallback((dayId: string) => {
    return workouts.filter(w => w.dayId === dayId).sort((a, b) =>
      parseLocalDate(b.date).getTime() - parseLocalDate(a.date).getTime()
    );
  }, [workouts]);

  const getTodaysWorkout = useCallback((dayId: string) => {
    const today = formatLocalDate(new Date());
    const todaysWorkouts = workouts.filter(w => w.dayId === dayId && w.date === today);

    if (todaysWorkouts.length === 0) return undefined;
    if (todaysWorkouts.length === 1) return todaysWorkouts[0];

    return todaysWorkouts.sort((a, b) => {
      const aHasExercises = a.exercises.length > 0;
      const bHasExercises = b.exercises.length > 0;
      if (aHasExercises && !bHasExercises) return -1;
      if (!aHasExercises && bHasExercises) return 1;
      if (a.completed && !b.completed) return -1;
      if (!a.completed && b.completed) return 1;
      return b.id.localeCompare(a.id);
    })[0];
  }, [workouts]);

  const getLatestWorkout = useCallback((dayId: string) => {
    const dayWorkouts = getWorkoutsByDay(dayId);
    return dayWorkouts[0];
  }, [getWorkoutsByDay]);

  const addMeasurement = useCallback(async (
    measurement: Omit<BodyMeasurement, 'id' | 'userId'>,
    options?: { id?: string },
  ): Promise<{ measurement: BodyMeasurement | null; error?: string; pending?: BodyMeasurement }> => {
    if (!Number.isSafeInteger(healthEpoch) || (healthEpoch ?? 0) <= 0) {
      return { measurement: null, error: 'HEALTH_CONSENT_REQUIRED' };
    }
    const id = options?.id && MEASUREMENT_ID_PATTERN.test(options.id) ? options.id : `measurement-${Date.now()}`;
    if (!validateMeasurement(measurement).valid) return { measurement: null, error: 'INVALID_MEASUREMENT' };

    // FIX-B T7: recordedAt = godzina wykonania pomiaru (rules dopuszczają number).
    const sanitized = sanitizeMeasurementWrite(userId, id, {
      ...measurement,
      healthEpoch,
      recordedAt: measurement.recordedAt ?? Date.now(),
    });

    try {
      await withMeasurementWriteTimeout(setDoc(doc(db, MEASUREMENTS_COLLECTION, id), sanitized));
      return { measurement: { ...sanitized } as unknown as BodyMeasurement };
    } catch (err) {
      if (isMeasurementWriteTimeout(err)) {
        return { measurement: null, error: MEASUREMENT_SAVE_TIMEOUT, pending: { ...sanitized } as unknown as BodyMeasurement };
      }
      console.error('Error adding measurement:', err);
      const errorMessage = err instanceof Error ? err.message : t('common.unknownError');
      return { measurement: null, error: errorMessage };
    }
  }, [userId, healthEpoch, t]);

  // WP-M: edycja istniejącego wpisu — PEŁNY setDoc (bez merge), więc pole
  // wyczyszczone w formularzu znika z dokumentu (rules: zamknięta lista pól,
  // update dozwolony). recordedAt bierzemy z inputu (formularz/oryginał), nie
  // z zegara. Podmiana albo usunięcie zdjęcia = best-effort deleteObject
  // starego pliku PO udanym zapisie dokumentu.
  const updateMeasurement = useCallback(async (
    id: string,
    measurement: Omit<BodyMeasurement, 'id' | 'userId'>,
  ): Promise<{ measurement: BodyMeasurement | null; error?: string }> => {
    if (!Number.isSafeInteger(healthEpoch) || (healthEpoch ?? 0) <= 0) {
      return { measurement: null, error: 'HEALTH_CONSENT_REQUIRED' };
    }
    const existing = measurements.find((m) => m.id === id);
    if (!existing) return { measurement: null, error: 'MEASUREMENT_NOT_FOUND' };
    if (!validateMeasurement(measurement).valid) return { measurement: null, error: 'INVALID_MEASUREMENT' };

    const sanitized = sanitizeMeasurementWrite(userId, id, { ...measurement, healthEpoch });
    try {
      await withMeasurementWriteTimeout(setDoc(doc(db, MEASUREMENTS_COLLECTION, id), sanitized));
    } catch (err) {
      if (isMeasurementWriteTimeout(err)) return { measurement: null, error: MEASUREMENT_SAVE_TIMEOUT };
      console.error('Error updating measurement:', err);
      const errorMessage = err instanceof Error ? err.message : t('common.unknownError');
      return { measurement: null, error: errorMessage };
    }
    if (existing.photoPath && existing.photoPath !== measurement.photoPath) {
      await deleteBodyPhotoBestEffort(existing.photoPath);
    }
    return { measurement: { ...sanitized } as unknown as BodyMeasurement };
  }, [userId, measurements, healthEpoch, t]);

  // WP-M: usunięcie wpisu + best-effort sprzątnięcie jego zdjęcia ze Storage.
  const deleteMeasurement = useCallback(async (id: string): Promise<{ ok: boolean; error?: string }> => {
    const existing = measurements.find((m) => m.id === id);
    try {
      await withMeasurementWriteTimeout(deleteDoc(doc(db, MEASUREMENTS_COLLECTION, id)));
    } catch (err) {
      if (isMeasurementWriteTimeout(err)) return { ok: false, error: MEASUREMENT_SAVE_TIMEOUT };
      console.error('Error deleting measurement:', err);
      const errorMessage = err instanceof Error ? err.message : t('common.unknownError');
      return { ok: false, error: errorMessage };
    }
    if (existing?.photoPath) {
      await deleteBodyPhotoBestEffort(existing.photoPath);
    }
    return { ok: true };
  }, [measurements, t]);

  // Z213: jedna implementacja selekcji (pełna lista i sonda 'latest' dają ten sam wynik).
  const getLatestMeasurement = useCallback(() => selectLatestMeasurement(measurements), [measurements]);

  // X17D Z138.5 (dług): ta funkcja miała własną definicję tonażu, więc Dashboard
  // i Osiągnięcia pokazywały inną liczbę niż raport PDF i podsumowania.
  // Jedno źródło prawdy: calculateTonnage (reguła Z106; od 2026-11-30 z rozgrzewką).
  const getTotalWeight = useCallback(
    () => calculateTonnage(selectCompletedWorkouts(workouts)),
    [workouts],
  );

  const getCompletedWorkoutsCount = useCallback(() => {
    return countCompletedWorkouts(workouts);
  }, [workouts]);

  // Eksport nie może opierać się na oknie listenera (500 treningów / 365
  // pomiarów). Każde kliknięcie czyta wszystkie strony z serwera, a marker
  // brakującego sidecara przerywa operację zamiast tworzyć cicho niepełny plik.
  const exportData = useCallback(async (extras?: { trainingPlan?: unknown; planCycles?: unknown[] }) => {
    const allWorkouts = isE2ECloudMockEnabled()
      ? workouts
      : await collectAllWorkoutBackupPages((cursor) => fetchWorkoutHistoryPage(userId, {
        pageSize: 250,
        cursor,
      }));
    const allMeasurements = isE2ECloudMockEnabled()
      ? measurements
      : (await getDocs(query(
        collection(db, MEASUREMENTS_COLLECTION),
        where('userId', '==', userId),
      ))).docs
        .map((measurementDoc) => sanitizeMeasurementDoc(measurementDoc.id, measurementDoc.data()))
        .filter((measurement): measurement is BodyMeasurement => measurement !== null);

    return JSON.stringify(buildWorkoutBackupV3({
      workouts: allWorkouts,
      measurements: allMeasurements,
      ...(extras?.trainingPlan !== undefined ? { trainingPlan: extras.trainingPlan } : {}),
      ...(extras?.planCycles ? { planCycles: extras.planCycles } : {}),
    }), null, 2);
  }, [userId, workouts, measurements]);

  // Import data from JSON (with schema validation)
  const importData = useCallback(async (jsonString: string) => {
    let data: {
      schemaVersion?: unknown;
      workouts?: unknown[];
      workoutHealth?: unknown[];
      measurements?: unknown[];
      trainingPlan?: { days?: unknown; durationWeeks?: unknown; startDate?: unknown };
      planCycles?: unknown[];
      exportedAt?: unknown;
    };
    try {
      data = JSON.parse(jsonString);
    } catch (err) {
      console.error('Error parsing import file:', err);
      return { success: false, message: t('data.importError') };
    }

    let v3RestoreItems: WorkoutBackupV3RestoreItem[] | null = null;
    if (data.schemaVersion === 3) {
      try {
        v3RestoreItems = planWorkoutBackupV3Restore(data, activeHealthGrant).items;
      } catch (error) {
        if (error instanceof Error && error.message === 'WORKOUT_BACKUP_HEALTH_CONSENT_REQUIRED') {
          return { success: false, message: t('data.healthConsentRequired') };
        }
        return { success: false, message: t('data.importError') };
      }
    }

    // Import pomiarów jest nowym zapisem danych zdrowotnych. Brak aktywnej
    // generacji kończy operację przed pierwszym batchem, żeby nie powstał
    // trudny do zrozumienia częściowy import.
    if (
      Array.isArray(data.measurements)
      && data.measurements.length > 0
      && (!Number.isSafeInteger(healthEpoch) || (healthEpoch ?? 0) <= 0)
    ) {
      return { success: false, message: t('data.healthConsentRequired') };
    }
    const legacyHasEmbeddedHealth = data.schemaVersion !== 3
      && Array.isArray(data.workouts)
      && data.workouts.some((workout) => (
        workout !== null
        && typeof workout === 'object'
        && Array.isArray((workout as { exercises?: unknown }).exercises)
        && ((workout as { exercises: unknown[] }).exercises).some((exercise) => (
          exercise !== null
          && typeof exercise === 'object'
          && ['rpe', 'pain', 'quality'].some((field) => field in exercise)
        ))
      ));
    if (legacyHasEmbeddedHealth && !activeHealthGrant) {
      return { success: false, message: t('data.healthConsentRequired') };
    }

    let imported = 0;
    try {
      const ops: Array<{ collection: string; id: string; data: Record<string, unknown> }> = [];

      if (v3RestoreItems) {
        for (const item of v3RestoreItems) {
          await restoreWorkoutBackupV3Item(
            item,
            activeHealthGrant,
            crypto.randomUUID(),
            userId,
          );
          imported += 1;
        }
      } else if (data.workouts && Array.isArray(data.workouts)) {
        for (const workout of data.workouts as Array<Record<string, unknown>>) {
          if (!workout.id || typeof workout.id !== 'string') continue;
          if (!workout.date || typeof workout.date !== 'string') continue;
          // Whitelist only known fields
          const safe: Record<string, unknown> = {
            id: String(workout.id).slice(0, 100),
            userId,
            dayId: String(workout.dayId || '').slice(0, 50),
            date: String(workout.date).slice(0, 10),
            completed: !!workout.completed,
            ...(workout.notes ? { notes: String(workout.notes).slice(0, 5000) } : {}),
            ...(workout.cycleId ? { cycleId: String(workout.cycleId).slice(0, 100) } : {}),
            ...(workout.dayName ? { dayName: String(workout.dayName).slice(0, 200) } : {}),
            ...(workout.dayFocus ? { dayFocus: String(workout.dayFocus).slice(0, 200) } : {}),
            ...(typeof workout.durationSec === 'number' && workout.durationSec > 0 && { durationSec: Math.floor(workout.durationSec) }),
            ...(typeof workout.startedAt === 'number' && workout.startedAt > 0 && { startedAt: Math.floor(workout.startedAt) }),
            ...(typeof workout.completedAt === 'number' && workout.completedAt > 0 && { completedAt: Math.floor(workout.completedAt) }),
            // updatedAt/revision zachowane — bez nich detekcja konfliktów zapisu nie działa po imporcie.
            ...(typeof workout.updatedAt === 'number' && workout.updatedAt > 0 && { updatedAt: Math.floor(workout.updatedAt) }),
            ...(typeof workout.revision === 'number' && workout.revision > 0 && { revision: Math.floor(workout.revision) }),
            ...(Array.isArray(workout.skippedExercises) && { skippedExercises: workout.skippedExercises.filter((s: unknown) => typeof s === 'string').slice(0, 50) }),
          };
          const healthMetrics: Array<{ exerciseId: string; rpe?: number; pain?: number; quality?: number }> = [];
          if (Array.isArray(workout.exercises)) {
            safe.exercises = workout.exercises.slice(0, 50).map((ex: { exerciseId?: string; sets?: unknown[]; notes?: string; name?: string; rpe?: number; pain?: number; quality?: number }) => {
              const exerciseId = String(ex.exerciseId || '').slice(0, 100);
              const metrics = cleanMetrics(ex);
              if (Object.keys(metrics).length > 0) healthMetrics.push({ exerciseId, ...metrics });
              return {
                exerciseId,
                sets: Array.isArray(ex.sets) ? ex.sets.slice(0, 20).map((s) => clampSet(s as Partial<SetData>)) : [],
                ...(ex.notes && { notes: String(ex.notes).slice(0, 2000) }),
                ...(ex.name && { name: String(ex.name).slice(0, 200) }),
              };
            });
          } else {
            safe.exercises = [];
          }
          const workoutId = safe.id as string;
          await restoreWorkoutBackupV3Item({
            workout: safe as unknown as WorkoutSession,
            ...(healthMetrics.length > 0 ? {
              health: { workoutId, metrics: healthMetrics },
            } : {}),
          }, activeHealthGrant, crypto.randomUUID(), userId);
          imported += 1;
        }
      }

      if (data.measurements && Array.isArray(data.measurements)) {
        for (const m of data.measurements as Array<Record<string, unknown>>) {
          if (!m.id || typeof m.id !== 'string') continue;
          if (!m.date || typeof m.date !== 'string') continue;
          const safe: Record<string, string | number> = {
            id: String(m.id).slice(0, 100),
            userId,
            date: String(m.date).slice(0, 10),
            healthEpoch: healthEpoch!,
          };
          for (const field of Object.keys(MEASUREMENT_LIMITS)) {
            if (m[field] !== undefined) safe[field] = m[field] as number;
          }
          if (!validateMeasurement({ ...safe, date: String(safe.date) }).valid) continue;
          ops.push({ collection: MEASUREMENTS_COLLECTION, id: safe.id as string, data: safe });
        }
      }

      if (data.planCycles && Array.isArray(data.planCycles)) {
        for (const cycle of data.planCycles as Array<Record<string, unknown>>) {
          if (!cycle || typeof cycle.id !== 'string' || !cycle.id) continue;
          // Bug 14 (X30): eksport niesie pole `id` (sanitizePlanCycleDoc), a
          // validPlanCycleShape w rules NIE ma go na hasOnly — surowy zapis
          // dawał PERMISSION_DENIED na całym batchu cykli przy każdym imporcie.
          // Ten sam guard co hydracja: sanityzacja + zapis BEZ `id` (id jest
          // tylko identyfikatorem dokumentu); nieczytelny cykl = pomijamy wpis.
          const sanitized = sanitizePlanCycleDoc(cycle.id.slice(0, 100), cycle);
          if (!sanitized) continue;
          const { id: cycleDocId, ...cycleData } = sanitized;
          ops.push({ collection: 'plan_cycles', id: cycleDocId, data: { ...cycleData, userId } });
        }
      }

      // Batch po 400 (limit Firestore: 500 operacji) — bez twardego limitu liczby rekordów.
      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = ops.slice(i, i + 400);
        chunk.forEach((op) => batch.set(doc(db, op.collection, op.id), op.data));
        await batch.commit();
        imported += chunk.length;
      }

      const tp = data.trainingPlan;
      if (tp && typeof tp === 'object' && Array.isArray(tp.days) && tp.days.length > 0) {
        // Bug 44 (X30): niezmiennik Z151 — dni planu wyrównane do id dni
        // PIERWSZEGO aktywnego cyklu także przy imporcie backupu (stary plik
        // z ery poprzedniego cyklu / formatu day-N nie może rozjechać pary
        // plan/cykl). Sanityzacja jak przy hydracji; dni w nieczytelnym
        // kształcie legacy wchodzą jak dotąd, bez alignacji.
        let daysToWrite: unknown = tp.days;
        const sanitizedDays = sanitizeTrainingPlanDays(tp.days);
        if (sanitizedDays) {
          // Odczyt PO batchach: cykle z tego samego backupu już zapisane, więc
          // alignacja widzi faktyczny stan konta (importowany albo istniejący cykl).
          const activeCyclesSnap = await getDocs(query(
            collection(db, 'plan_cycles'),
            where('userId', '==', userId),
            where('status', '==', 'active'),
          ));
          daysToWrite = resolvePlanDaysForSave(
            sanitizedDays,
            activeCyclesSnap.docs.map((cycleDoc) => cycleDoc.data() as { days?: TrainingDay[]; startDate?: string }),
          );
        }
        await setDoc(doc(db, 'training_plans', userId), {
          days: daysToWrite,
          durationWeeks: typeof tp.durationWeeks === 'number' ? tp.durationWeeks : 12,
          ...(typeof tp.startDate === 'string' ? { startDate: tp.startDate.slice(0, 10) } : {}),
          updatedAt: new Date().toISOString(),
        }, { merge: true });
        imported++;
      }

      return { success: true, message: t('data.imported', { n: imported }) };
    } catch (err) {
      console.error('Error importing data:', err);
      return { success: false, message: t('data.importWriteError', { n: imported }) };
    }
  }, [userId, healthEpoch, activeHealthGrant, t]);

  // === Import CSV Strong/Hevy (Z110) — dane usera święte: zapis wyłącznie NOWYCH
  // dokumentów imported-*, idempotentny (te same id), cofnięcie po importBatchId. ===

  const isMockE2E = import.meta.env.VITE_E2E_MODE === 'true' && import.meta.env.VITE_USE_EMULATORS !== 'true';

  const importCsvSessions = useCallback(async (
    sessions: WorkoutSession[],
    onProgress?: (written: number, total: number) => void,
  ): Promise<{ success: boolean; written: number; error?: string }> => {
    if (sessions.length === 0) return { success: true, written: 0 };
    if (!userId || sessions.some(session => session.userId !== userId)) {
      return { success: false, written: 0, error: t('import.accountChanged') };
    }
    const backup = buildWorkoutBackupV3({ workouts: sessions, measurements: [] });
    if (backup.workoutHealth.length > 0 && !activeHealthGrant) {
      return { success: false, written: 0, error: t('import.healthConsentRequired') };
    }
    let written = 0;
    try {
      // Preflight CAŁEGO pliku, zanim powstanie pierwszy dokument; RPE nigdy nie
      // trafia do bazowego dokumentu ani nie znika po cichu przy braku zgody.
      const { items } = planWorkoutBackupV3Restore(backup, activeHealthGrant);
      if (isMockE2E) {
        // E2E mock zachowuje tę samą tożsamość i ochronę istniejącego importu.
        const raw = window.localStorage.getItem('fittracker_e2e_workouts');
        const existing: WorkoutSession[] = raw ? JSON.parse(raw) : [];
        const byId = new Map(existing.map((w) => [w.id, w]));
        sessions.forEach((s) => {
          const legacyId = `imported-${s.importBatchId}-${s.id.split('-').pop()}`;
          const legacy = byId.get(legacyId);
          if (!byId.has(s.id) && legacy?.userId !== userId) byId.set(s.id, s);
        });
        window.localStorage.setItem('fittracker_e2e_workouts', JSON.stringify(Array.from(byId.values())));
        onProgress?.(sessions.length, sessions.length);
        return { success: true, written: sessions.length };
      }

      const assertOwner = () => {
        if (auth.currentUser?.uid !== userId) throw new Error(t('import.accountChanged'));
      };
      const legacyIds = new Set<string>();
      // Pliki sprzed namespace UID mogą już być na tym koncie. Odczyt z chmury
      // obejmuje także importy starsze niż okno 120 treningów i chroni je przed duplikacją.
      for (const batchId of new Set(sessions.map(session => session.importBatchId).filter(Boolean))) {
        assertOwner();
        const existing = await getDocs(query(
          collection(db, WORKOUTS_COLLECTION),
          where('userId', '==', userId),
          where('importBatchId', '==', batchId),
        ));
        existing.docs.forEach((snapshot) => {
          if (snapshot.data().userId === userId) legacyIds.add(snapshot.id);
        });
      }
      for (const item of items) {
        assertOwner();
        const legacyId = `imported-${item.workout.importBatchId}-${item.workout.id.split('-').pop()}`;
        if (!legacyIds.has(legacyId)) {
          // Atomowy restore chroni istniejący workout przed nadpisaniem oraz
          // sprawdza zgodę i zapisuje prywatne metryki w osobnym sidecarze.
          await restoreWorkoutBackupV3Item(item, activeHealthGrant, crypto.randomUUID(), userId);
        }
        written += 1;
        onProgress?.(written, sessions.length);
      }
      return { success: true, written };
    } catch (err) {
      console.error('[importCsvSessions] Error:', err);
      const error = err instanceof Error
        && ['CALLABLE_ACCOUNT_CHANGED', 'RESTORE_OWNER_CHANGED'].includes(err.message)
        ? t('import.accountChanged')
        : err instanceof Error ? err.message : String(err);
      return { success: false, written, error };
    }
  }, [isMockE2E, userId, activeHealthGrant, t]);

  const deleteImportBatch = useCallback(async (
    batchId: string,
  ): Promise<{ success: boolean; deleted: number; error?: string }> => {
    if (!userId) return { success: false, deleted: 0, error: t('import.accountChanged') };
    let deleted = 0;
    try {
      if (isMockE2E) {
        const raw = window.localStorage.getItem('fittracker_e2e_workouts');
        const existing: WorkoutSession[] = raw ? JSON.parse(raw) : [];
        const remaining = existing.filter((w) => w.userId !== userId || w.importBatchId !== batchId);
        window.localStorage.setItem('fittracker_e2e_workouts', JSON.stringify(remaining));
        return { success: true, deleted: existing.length - remaining.length };
      }

      const assertOwner = () => {
        if (auth.currentUser?.uid !== userId) throw new Error(t('import.accountChanged'));
      };
      assertOwner();
      const snapshot = await getDocs(query(
        collection(db, WORKOUTS_COLLECTION),
        where('userId', '==', userId),
        where('importBatchId', '==', batchId),
      ));
      const docs = snapshot.docs.filter(d => d.data().userId === userId);
      for (let i = 0; i < docs.length; i += 200) {
        assertOwner();
        const batch = writeBatch(db);
        docs.slice(i, i + 200).forEach((d) => {
          batch.delete(d.ref);
          batch.delete(doc(db, 'workout_health_v2', d.id));
        });
        await batch.commit();
        deleted += Math.min(200, docs.length - i);
      }
      return { success: true, deleted };
    } catch (err) {
      console.error('[deleteImportBatch] Error:', err);
      return { success: false, deleted, error: err instanceof Error ? err.message : String(err) };
    }
  }, [isMockE2E, userId, t]);

  // Delete a specific workout (for cleanup)
  const deleteWorkout = useCallback(async (workoutId: string): Promise<{ success: boolean; error?: string }> => {
    try {
      await deleteWorkoutCloudDocuments(workoutId);
      return { success: true };
    } catch (err) {
      console.error('Error deleting workout:', err);
      const errorMessage = err instanceof Error ? err.message : t('common.unknownError');
      return { success: false, error: errorMessage };
    }
  }, [t]);

  // Cleanup empty/duplicate workouts
  const cleanupEmptyWorkouts = useCallback(async (): Promise<{ deleted: number; error?: string }> => {
    try {
      const grouped = new Map<string, WorkoutSession[]>();
      workouts.forEach(w => {
        const key = `${w.date}-${w.dayId}`;
        const existing = grouped.get(key) || [];
        existing.push(w);
        grouped.set(key, existing);
      });

      let deleted = 0;

      for (const [key, group] of grouped) {
        if (group.length <= 1) continue;

        const sorted = [...group].sort((a, b) => {
          const aHasExercises = a.exercises.length > 0;
          const bHasExercises = b.exercises.length > 0;
          if (aHasExercises && !bHasExercises) return -1;
          if (!aHasExercises && bHasExercises) return 1;
          if (a.completed && !b.completed) return -1;
          if (!a.completed && b.completed) return 1;
          return b.id.localeCompare(a.id);
        });

        const toDelete = sorted.slice(1);
        for (const workout of toDelete) {
          await deleteWorkoutCloudDocuments(workout.id);
          deleted++;
        }
      }

      return { deleted };
    } catch (err) {
      console.error('Error cleaning up workouts:', err);
      const errorMessage = err instanceof Error ? err.message : t('common.unknownError');
      return { deleted: 0, error: errorMessage };
    }
  }, [workouts, t]);

  // Jednorazowa naprawa historycznych treningów: dopisuje cycleId + snapshot nazw (ćwiczeń i dnia)
  // ze zarchiwizowanych cykli. Idempotentna — pomija treningi, które już mają komplet danych.
  const backfillHistoricalWorkouts = useCallback(async (
    allCycles: PlanCycle[],
  ): Promise<{ updated: number; scanned: number; error?: string }> => {
    if (!userId) return { updated: 0, scanned: 0, error: t('err.noUserId') };

    try {
      const cyclesForRepair = allCycles.length > 0
        ? allCycles
        : await (async () => {
          const snap = await getDocs(query(
            collection(db, 'plan_cycles'),
            where('userId', '==', userId),
          ));
          // Bug 15: fallback przez ten sam P0-guard co listener cykli — surowy
          // dokument dawał ciche błędne dopasowanie cycleId przy "napraw historię".
          return snap.docs
            .map(cycleDoc => sanitizePlanCycleDoc(cycleDoc.id, cycleDoc.data()))
            .filter((cycle): cycle is PlanCycle => cycle !== null);
        })();
      const resolver = buildWorkoutResolver([], cyclesForRepair);
      let updated = 0;
      for (const w of workouts) {
        const matchedCycle = w.cycleId
          ? cyclesForRepair.find(c => c.id === w.cycleId)
          : cyclesForRepair.find(c => w.date >= c.startDate && (!c.endDate || w.date <= c.endDate));

        const update: Record<string, unknown> = {};

        // 1. Brakujący cycleId — przypisz pasujący cykl (po zakresie dat).
        if (!w.cycleId && matchedCycle) update.cycleId = matchedCycle.id;

        // 2. Brakująca etykieta dnia — uzupełnij ze snapshotu cyklu (jeśli resolver coś realnego zwróci).
        if (!w.dayName) {
          const label = resolver.resolveDayLabel(w);
          if (label.dayName && label.dayName !== w.dayId) {
            update.dayName = label.dayName;
            update.dayFocus = label.focus;
          }
        }

        // 3. Brakujące nazwy ćwiczeń — dopisz snapshot, ale tylko gdy resolver zna realną nazwę.
        if (w.exercises.some(ex => !ex.name)) {
          let changedAny = false;
          const nextExercises = w.exercises.map(ex => {
            if (ex.name) return ex;
            const resolved = resolver.resolveExerciseName(w, ex.exerciseId);
            if (resolved && resolved !== ex.exerciseId) {
              changedAny = true;
              return { ...ex, name: resolved };
            }
            return ex;
          }).map(ex => ({
            exerciseId: ex.exerciseId,
            sets: ex.sets.map(clampSet),
            ...(ex.notes !== undefined && { notes: String(ex.notes).slice(0, 2000) }),
            ...(ex.name && { name: String(ex.name).slice(0, 200) }),
            ...cleanMetrics(ex),
          }));
          if (changedAny) update.exercises = nextExercises;
        }

        if (Object.keys(update).length === 0) continue;
        if (update.exercises) {
          // Exercise arrays are server-owned. Preserve all base data and let
          // syncWorkoutV2 retain existing health without granting a new health write.
          const result = await createWorkoutV2SaveAdapter(null)(
            w.id,
            update.exercises as Array<{ exerciseId: string; sets: SetData[]; name?: string; notes?: string }>,
            {
              expectedRevision: Math.max(0, Math.floor(w.revision ?? 0)),
              writeId: crypto.randomUUID(),
              ...(typeof update.cycleId === 'string' && { cycleId: update.cycleId }),
              ...(typeof update.dayName === 'string' && { dayName: update.dayName }),
              ...(typeof update.dayFocus === 'string' && { dayFocus: update.dayFocus }),
            },
          );
          if (result.success) updated++;
          continue;
        }
        // Bug 43 (X30): zapis w transakcji z precondycją rewizji — naprawa
        // liczy update ze snapshotu klienta (closure), więc równoległy zapis
        // tej samej sesji (drugie urządzenie edytuje stary trening w trakcie
        // "Napraw"/archiwizacji) nie może zostać cicho cofnięty. Rozjazd
        // rewizji lub brak dokumentu = pomiń (kolejny przebieg naprawi na
        // świeżym snapshotcie). Wzorzec: saveWorkoutBatchWithRevision.
        const snapshotRevision = Math.max(0, Math.floor(w.revision ?? 0));
        const workoutRef = doc(db, WORKOUTS_COLLECTION, w.id);
        const applied = await runTransaction(db, async (transaction) => {
          const snapshot = await transaction.get(workoutRef);
          if (!snapshot.exists()) return false;
          const currentRevision = Math.max(0, Math.floor((snapshot.data() as { revision?: number }).revision ?? 0));
          if (currentRevision !== snapshotRevision) return false;
          // Inwariant "każdy zapis podbija revision": zmiana musi być widoczna
          // dla preconditionów optimistic concurrency (audyt 3.2).
          transaction.update(workoutRef, {
            ...update,
            revision: currentRevision + 1,
            updatedAt: Date.now(),
          } as UpdateData<Record<string, unknown>>);
          return true;
        });
        if (applied) updated += 1;
      }
      return { updated, scanned: workouts.length };
    } catch (err) {
      console.error('Error backfilling workouts:', err);
      const errorMessage = err instanceof Error ? err.message : t('common.unknownError');
      return { updated: 0, scanned: workouts.length, error: errorMessage };
    }
  }, [userId, workouts, t]);

  const batchSaveWorkout = useCallback(async (
    sessionId: string,
    exercises: { exerciseId: string; sets: SetData[]; notes?: string; name?: string; rpe?: number; pain?: number; quality?: number }[],
    // expectedRevision wymagane: null = świadome pominięcie preconditionu (tylko migracje/naprawy danych).
    // writeId wymagane: klucz idempotencji — ten sam przy retry tej samej treści, nowy przy nowej treści.
    options: { cycleId?: string; notes?: string; skippedExercises?: string[]; completed?: boolean; dayName?: string; dayFocus?: string; durationSec?: number; startedAt?: number; completedAt?: number; expectedRevision: number | null; writeId: string },
    health?: { healthGrant: ActiveHealthGrant | null; healthMode?: 'replace' },
  ): Promise<{ success: boolean; error?: string; updatedAt?: number; revision?: number; alreadyApplied?: boolean; health?: 'none' | 'stripped' | 'written' | 'pending' }> => {
    if (!sessionId) return { success: false, error: t('err.noSessionId') };

    try {
      if (isE2ECloudMockEnabled()) {
        return { success: true, ...e2eCloudMock.save(sessionId, exercises, options) };
      }
      const syncState = await createWorkoutV2SaveAdapter(health ? health.healthGrant : activeHealthGrant)(sessionId, exercises, options);
      if (!syncState.success) return syncState;
      return syncState;
    } catch (err) {
      console.error('Error batch saving workout:', err);
      const errorMessage = err instanceof Error ? err.message : t('common.unknownSaveError');
      return { success: false, error: errorMessage };
    }
  }, [activeHealthGrant, t]);

  const getWorkoutSessionFromServer = useCallback(async (sessionId: string): Promise<WorkoutSession | null> => {
    if (!sessionId) return null;
    if (isE2ECloudMockEnabled()) return e2eCloudMock.getFromServer(userId, sessionId);

    const snapshot = await getDocFromServer(doc(db, WORKOUTS_COLLECTION, sessionId));
    if (!snapshot.exists()) return null;

    const workout = { id: snapshot.id, ...snapshot.data() } as WorkoutSession;
    if (workout.userId !== userId) return null;
    return workout;
  }, [userId]);

  return {
    createWorkoutSession,
    createOfflineWorkoutSession,
    batchSaveWorkout,
    getWorkoutSessionFromServer,
    getWorkoutsByDay,
    getTodaysWorkout,
    getLatestWorkout,
    addMeasurement,
    updateMeasurement,
    deleteMeasurement,
    getLatestMeasurement,
    getTotalWeight,
    getCompletedWorkoutsCount,
    exportData,
    importData,
    importCsvSessions,
    deleteImportBatch,
    deleteWorkout,
    cleanupEmptyWorkouts,
    backfillHistoricalWorkouts,
    isProvisionalWorkoutSessionId,
  };
};

// Z213: opts.measurements steruje listenerem pomiarów per ekran:
// 'full' (domyślnie) — pełna lista (ekrany Pomiary/Analityka/eksport),
// 'latest' — sonda pod getLatestMeasurement (Dashboard, WorkoutDay),
// 'none' — ekran nie czyta pomiarów wcale (sync, listy, profile).
// Z216: opts.workouts analogicznie dla treningów:
// 'full' (domyślnie) — okno 500 (ekrany liczące z pełnej historii: WorkoutDay
// z PR, Achievements, Analytics, eksport, backfill cykli),
// 'recent' — okno 120 dla ekranów bieżących (Dashboard, DayPlan, nagłówek,
// sync); liczby all-time dostarcza agregat Z217.
// F6: `workouts` zwracane ekranom są znormalizowane dla bodyweight_loaded
// (legacy masa ciała wpisana jako kg = dociążenie 0), dlatego ekran z tierem
// 'none' dostaje sondę pomiarów ('latest'). Akcje (zapisy, backfill, eksport)
// zawsze pracują na SUROWYCH danych. `rawWorkouts` = ścieżki sync/import/naprawa:
// surowe `workouts` i bez dodatkowej sondy.
export const useFirebaseWorkouts = (
  userId: string,
  opts?: { measurements?: MeasurementTier; workouts?: WorkoutTier; healthEpoch?: number; rawWorkouts?: boolean },
) => {
  const activeHealthGrant = useActiveHealthGrant();
  const rawWorkouts = opts?.rawWorkouts === true;
  const requestedMeasurementTier = opts?.measurements ?? 'full';
  const reads = useFirebaseWorkoutReads(
    userId,
    requestedMeasurementTier === 'none' && !rawWorkouts ? 'latest' : requestedMeasurementTier,
    opts?.workouts ?? 'full',
    activeHealthGrant,
  );
  const actions = useFirebaseWorkoutActions(
    userId,
    reads,
    opts?.healthEpoch ?? activeHealthGrant?.healthEpoch,
    activeHealthGrant,
  );
  const retryMeasurements = useCallback(() => retryMeasurementReads(userId), [userId]);
  const bodyWeightTimeline = useMemo(
    () => (rawWorkouts ? [] : buildBodyWeightTimeline(reads.measurements)),
    [rawWorkouts, reads.measurements],
  );
  const workouts = useMemo(
    () => normalizeBodyweightLoadedWorkouts(reads.workouts, bodyWeightTimeline, isBodyweightLoadedExercise),
    [reads.workouts, bodyWeightTimeline],
  );
  // Tonaż klasyczny z danych znormalizowanych (Osiągnięcia): legacy MC ≠ ciężar.
  const getTotalWeight = useCallback(
    () => calculateTonnage(selectCompletedWorkouts(workouts)),
    [workouts],
  );

  return {
    ...reads,
    ...actions,
    workouts,
    getTotalWeight,
    retryMeasurements,
  };
};
