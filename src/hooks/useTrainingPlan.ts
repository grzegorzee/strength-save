import { runTransaction } from '@/lib/firestore-transaction';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteField,
  onSnapshot,
  collection,
  query,
  where,
  getDocs,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { trainingPlan as defaultPlan, type TrainingDay, type Exercise } from '@/data/trainingPlan';
import { formatLocalDate, parseLocalDate } from '@/lib/utils';
import { getStartOfPlanWeek, planWeekNumberForDate, type ScheduleOverrides } from '@/lib/plan-schedule';
import {
  buildScheduleMove,
  sanitizeScheduleOverrides,
  shouldClearOverridesOnPlanSave,
} from '@/lib/schedule-overrides';
import { useTranslation } from '@/contexts/LanguageContext';
import { useToday } from '@/hooks/useToday';
import { swapExerciseIdentity } from '@/lib/exercise-swap';
import { clampPlanDurationWeeks, resolvePlanDaysForSave, saveTrainingPlanWithRevision } from '@/lib/training-plan-save';
import { sanitizeProgressionConfig, type ProgressionConfig, type DeloadDecision } from '@/lib/progression-engine';
import { pruneSkippedDates, sanitizeSkippedDates } from '@/lib/skipped-days';
import { sanitizeReducedMode, type ReducedMode } from '@/lib/reduced-mode';
import { sanitizeVacationMode, type VacationMode } from '@/lib/vacation-mode';
import { sanitizeTrainingPlanDays, sanitizeTrainingPlanName, sanitizeTrainingPlanStatus, type TrainingPlanStatus } from '@/lib/firestore-doc-guards';
import { reportClientError } from '@/lib/error-telemetry';
import { classifyWorkoutSyncError } from '@/lib/workout-sync-conflict';
import { trackTelemetryEvent } from '@/lib/app-telemetry';
import { moveExerciseWithSupersets, removeExerciseWithSupersets } from '@/lib/supersets';

const PLAN_COLLECTION = 'training_plans';

export const useTrainingPlan = (userId: string) => {
  const { t } = useTranslation();
  const [plan, setPlan] = useState<TrainingDay[]>(defaultPlan);
  const [isLoaded, setIsLoaded] = useState(false);
  // H1 (X31): isLoaded staje sie true juz na snapshocie Z CACHE (persistent
  // cache). Automatyczne mutacje (auto-end planu) czekaja na snapshot z serwera
  // (metadata.fromCache === false przynajmniej raz), inaczej stary dokument w
  // IndexedDB "konczy" plan, ktory na serwerze jest juz innym planem.
  const [hasServerSnapshot, setHasServerSnapshot] = useState(false);
  const [isCustom, setIsCustom] = useState(false);
  const [planDurationWeeks, setPlanDurationWeeks] = useState(12);
  const [planStartDate, setPlanStartDate] = useState<string | null>(null);
  const [planRevision, setPlanRevision] = useState(0);
  // Progresja programowa (Z119): null = pole nieustawione (stare plany, silnik wyłączony).
  const [progression, setProgression] = useState<ProgressionConfig | null>(null);
  // Z172: błąd snapshotu — plan usera ZOSTAJE w stanie (nie podmieniamy na default),
  // konsument może pokazać komunikat zamiast cudzego planu.
  const [planError, setPlanError] = useState(false);
  // Przełożenia treningów (spec 2026-08-11): mapa data -> dayId|null.
  const [scheduleOverrides, setScheduleOverrides] = useState<ScheduleOverrides>({});
  // Runna p.1 (spec C1): daty jawnie pominięte ("tego nie zrobię"), per data.
  const [skippedDates, setSkippedDates] = useState<string[]>([]);
  // Runna p.1 (spec C3): tryb "nie na 100%" (okres + poziom); null = wyłączony.
  const [reducedMode, setReducedModeState] = useState<ReducedMode | null>(null);
  // Runna p.1 (spec C4): urlop deklarowany z góry; null = brak.
  const [vacation, setVacationState] = useState<VacationMode | null>(null);
  // WP-PLANS-1 (X27): cykl życia planu na dokumencie; brak pola = 'active'
  // (kompatybilność wsteczna). 'none' liczone przy ekspozycji (brak doca/dni).
  const [planDocStatus, setPlanDocStatus] = useState<TrainingPlanStatus>('active');
  // WP-PLANS-2 (X27): nazwa planu z dokumentu; null = brak (UI pokazuje fallback).
  const [planName, setPlanName] = useState<string | null>(null);

  // Subscribe to plan document using userId as doc ID
  useEffect(() => {
    // Brak userId (np. odświeżanie tokena): nie ma czego ładować → "puste, ale gotowe".
    // Inaczej isLoaded zostaje false i gate startu treningu wisi w spinnerze (#6).
    if (!userId) {
      setIsLoaded(true);
      setHasServerSnapshot(true);
      return;
    }

    setHasServerSnapshot(false);

    // E2E mock (Z120/Z141): Firestore zablokowany, więc cały plan (days + meta)
    // żyje w localStorage. Subskrypcję snapshotów POMIJAMY — cache'owy snapshot
    // "exists=false" nadpisywałby dni z mocka defaultem chwilę po mouncie.
    if (import.meta.env.VITE_E2E_MODE === 'true' && import.meta.env.VITE_USE_EMULATORS !== 'true') {
      try {
        const raw = window.localStorage.getItem('fittracker_e2e_plan');
        if (raw) {
          const data = JSON.parse(raw) as { startDate?: string; progression?: unknown; days?: unknown; durationWeeks?: number; scheduleOverrides?: unknown; skippedDates?: unknown; reducedMode?: unknown; status?: unknown };
          if (data.startDate) setPlanStartDate(data.startDate);
          setProgression(sanitizeProgressionConfig(data.progression));
          if (data.durationWeeks) setPlanDurationWeeks(clampPlanDurationWeeks(data.durationWeeks));
          setScheduleOverrides(sanitizeScheduleOverrides(data.scheduleOverrides));
          setSkippedDates(sanitizeSkippedDates(data.skippedDates));
          setReducedModeState(sanitizeReducedMode(data.reducedMode));
          setVacationState(sanitizeVacationMode((data as { vacation?: unknown }).vacation));
          setPlanDocStatus(sanitizeTrainingPlanStatus(data.status));
          setPlanName(sanitizeTrainingPlanName((data as { name?: unknown }).name));
          const days = data.days !== undefined ? sanitizeTrainingPlanDays(data.days) : null;
          if (days) {
            setPlan(days);
            setIsCustom(true);
          }
        }
      } catch { /* uszkodzony wpis e2e — zostaje default */ }
      setIsLoaded(true);
      setHasServerSnapshot(true);
      return;
    }

    const docRef = doc(db, PLAN_COLLECTION, userId);

    // H1: includeMetadataChanges — bez tego snapshot z serwera o identycznej
    // tresci co cache NIE jest dostarczany, wiec flaga serwera nigdy by nie
    // wstala i auto-end nie ruszylby nawet ze swiezym cache.
    const unsubscribe = onSnapshot(docRef, { includeMetadataChanges: true },
      (snapshot) => {
        if (!snapshot.metadata.fromCache) setHasServerSnapshot(true);
        if (snapshot.exists()) {
          const data = snapshot.data();
          if (data.days !== undefined) {
            // P0: uszkodzone days NIE nadpisują stanu (zostaje poprzedni dobry
            // plan lub default) — raport zamiast renderowania śmieci.
            const days = sanitizeTrainingPlanDays(data.days);
            if (days !== null) {
              setPlan(days);
              setIsCustom(true);
            } else {
              void reportClientError(userId, { code: 'invalid-doc', phase: 'other', detail: `training_plans/${userId}:days` });
            }
          }
          if (data.durationWeeks) setPlanDurationWeeks(clampPlanDurationWeeks(data.durationWeeks));
          if (data.startDate) setPlanStartDate(data.startDate);
          setProgression(sanitizeProgressionConfig(data.progression));
          setScheduleOverrides(sanitizeScheduleOverrides(data.scheduleOverrides));
          setSkippedDates(sanitizeSkippedDates(data.skippedDates));
          setReducedModeState(sanitizeReducedMode(data.reducedMode));
          setVacationState(sanitizeVacationMode(data.vacation));
          setPlanDocStatus(sanitizeTrainingPlanStatus(data.status));
          setPlanName(sanitizeTrainingPlanName(data.name));
          setPlanRevision(typeof data.revision === 'number' ? Math.max(0, Math.floor(data.revision)) : 0);
        } else {
          // No custom plan, use default
          setPlan(defaultPlan);
          setIsCustom(false);
          setPlanRevision(0);
          setScheduleOverrides({});
          setSkippedDates([]);
          setReducedModeState(null);
          setVacationState(null);
          setPlanDocStatus('active');
          setPlanName(null);
        }
        setPlanError(false);
        setIsLoaded(true);
      },
      (err) => {
        console.error('Error fetching training plan:', err);
        // Z172: NIE podmieniamy planu na default — jeśli wcześniej doszedł dobry
        // snapshot, zostaje plan usera; jeśli nie, konsument widzi planError i sam
        // decyduje, co pokazać (Dashboard nie renderuje wtedy cudzego planu).
        setPlanError(true);
        setIsLoaded(true);
      },
    );

    return () => unsubscribe();
  }, [userId]);

  // Auto-repair: if custom plan exists but startDate is missing, recover it from workout history
  const repairAttempted = useRef(false);
  useEffect(() => {
    if (!isLoaded || !isCustom || planStartDate || !userId || repairAttempted.current) return;
    repairAttempted.current = true;

    const repair = async () => {
      try {
        // Find earliest workout for this user to determine plan start
        // No orderBy — avoids composite index mismatch (existing index is date DESC)
        const q = query(
          collection(db, 'workouts'),
          where('userId', '==', userId),
        );
        const snap = await getDocs(q);
        let startDateStr: string;

        if (!snap.empty) {
          // Find earliest date in JS
          let earliest: string | null = null;
          snap.forEach(d => {
            const date = d.data().date as string;
            if (!earliest || date < earliest) earliest = date;
          });
          startDateStr = formatLocalDate(getStartOfPlanWeek(parseLocalDate(earliest!)));
        } else {
          // No workouts found - use current week's Monday
          startDateStr = formatLocalDate(getStartOfPlanWeek(new Date()));
        }

        console.log('[useTrainingPlan] Auto-repairing missing startDate:', startDateStr);
        await updateDoc(doc(db, PLAN_COLLECTION, userId), { startDate: startDateStr });
        setPlanStartDate(startDateStr);
      } catch (err) {
        console.error('[useTrainingPlan] Failed to auto-repair startDate:', err);
      }
    };

    repair();
  }, [isLoaded, isCustom, planStartDate, userId]);

  // Bug 39 (X30): "dzisiaj" z useToday (wzorzec Z173), nie z new Date() w memo.
  // WKWebView zyje dniami: surowe new Date() zamrazalo currentWeek do remountu
  // trasy, wiec po nocy nd->pn Dashboard pokazywal zeszly tydzien i deload.
  const today = useToday();
  const currentWeek = useMemo(() => {
    if (!planStartDate) return 1;
    // Bug 12 (X30): rachunek kalendarzowy (planWeekNumberForDate) zamiast
    // dzielenia milisekund, ktore od wiosennej do jesiennej zmiany czasu
    // zanizalo numer tygodnia o 1 (tydzien zmiany ma lokalnie 23h).
    const week = planWeekNumberForDate(parseLocalDate(planStartDate), today);
    // Plan startujący w przyszłości: tydzień 0 (jeszcze nie ruszył) — nie liczy postępu.
    return week < 1 ? 0 : week;
  }, [planStartDate, today]);

  const isPlanExpired = currentWeek > planDurationWeeks;
  const weeksRemaining = Math.max(0, planDurationWeeks - currentWeek);
  // False when the plan's start date is still in the future (plan hasn't begun yet).
  const planStarted = !planStartDate
    || getStartOfPlanWeek(today).getTime() >= getStartOfPlanWeek(parseLocalDate(planStartDate)).getTime();

  const savePlan = useCallback(async (
    newPlan: TrainingDay[],
    options?: { durationWeeks?: number; startDate?: string; syncActiveCycle?: boolean; progression?: ProgressionConfig; status?: 'active' | 'ended'; name?: string; skippedDates?: string[] },
  ): Promise<{ success: boolean; error?: string }> => {
    if (!userId) return { success: false, error: t('err.noUserId') };
    // Zapis przed załadowaniem snapshotu nadpisałby istniejący plan domyślnym stanem
    // (durationWeeks=12, startDate=null) — czyli skasowałby custom plan i datę startu.
    if (!isLoaded) return { success: false, error: t('err.planNotLoaded') };
    // E2E mock (Z141): zapis planu do localStorage zamiast transakcji Firestore
    // (ten sam seam co saveDeloadDecision) — edycja planu testowalna bez backendu.
    if (import.meta.env.VITE_E2E_MODE === 'true' && import.meta.env.VITE_USE_EMULATORS !== 'true') {
      const nextDurationWeeks = options?.durationWeeks ?? planDurationWeeks;
      const nextStartDate = options?.startDate !== undefined ? options.startDate : planStartDate;
      const nextProgression = options?.progression !== undefined ? options.progression : progression;
      // WP-PLANS-1 (X27): mirror e2e przenosi status jak prod (pominięcie pola
      // w mirrorze = zielone unit testy i czerwone e2e — pułapka z planu).
      const nextStatus = options?.status ?? planDocStatus;
      // WP-PLANS-2 (X27): mirror przenosi też nazwę planu.
      const nextName = options?.name !== undefined ? sanitizeTrainingPlanName(options.name) : planName;
      // X34b: mirror przenosi skippedDates z kreatora (data pierwszego treningu).
      const nextSkipped = options?.skippedDates !== undefined ? sanitizeSkippedDates(options.skippedDates) : skippedDates;
      // Z151: ta gałąź omija saveTrainingPlanWithRevision, więc niezmiennik id dni
      // aktywnego cyklu egzekwujemy tu tak samo — cykle z seamu e2e.
      let alignedPlan = newPlan;
      if (options?.syncActiveCycle !== false) {
        try {
          const raw = window.localStorage.getItem('fittracker_e2e_cycles');
          const cycles = raw ? (JSON.parse(raw) as Array<{ status?: string; days?: TrainingDay[]; startDate?: string }>) : [];
          alignedPlan = resolvePlanDaysForSave(newPlan, cycles.filter(cycle => cycle.status === 'active'));
        } catch { /* noop */ }
      }
      // Przełożenia: zmiana zestawu dni czyści scheduleOverrides jak w transakcji
      // prod; edycja ćwiczeń je zachowuje (bez tego e2e zapis by je dropował).
      const nextOverrides = shouldClearOverridesOnPlanSave(plan, alignedPlan) ? {} : scheduleOverrides;
      try {
        window.localStorage.setItem('fittracker_e2e_plan', JSON.stringify({
          days: alignedPlan,
          durationWeeks: nextDurationWeeks,
          ...(nextStartDate ? { startDate: nextStartDate } : {}),
          ...(nextProgression ? { progression: nextProgression } : {}),
          ...(Object.keys(nextOverrides).length > 0 ? { scheduleOverrides: nextOverrides } : {}),
          ...(nextStatus === 'ended' ? { status: 'ended' } : {}),
          ...(nextName ? { name: nextName } : {}),
          ...(nextSkipped.length > 0 ? { skippedDates: nextSkipped } : {}),
        }));
      } catch { /* noop */ }
      setPlan(alignedPlan);
      setIsCustom(true);
      setPlanDurationWeeks(nextDurationWeeks);
      setPlanStartDate(nextStartDate);
      setProgression(nextProgression ?? null);
      setScheduleOverrides(nextOverrides);
      setPlanDocStatus(nextStatus);
      setPlanName(nextName);
      setSkippedDates(nextSkipped);
      return { success: true };
    }
    try {
      const nextDurationWeeks = options?.durationWeeks ?? planDurationWeeks;
      await saveTrainingPlanWithRevision(db, {
        userId,
        newPlan,
        expectedRevision: planRevision,
        durationWeeks: nextDurationWeeks,
        startDate: options?.startDate !== undefined ? options.startDate : planStartDate,
        syncActiveCycle: options?.syncActiveCycle,
        ...(options?.progression !== undefined ? { progression: options.progression } : {}),
        ...(options?.status !== undefined ? { status: options.status } : {}),
        ...(options?.name !== undefined ? { name: options.name } : {}),
        ...(options?.skippedDates !== undefined ? { skippedDates: options.skippedDates } : {}),
      });

      trackTelemetryEvent(userId, 'action_plan_edited');
      return { success: true };
    } catch (err) {
      console.error('Error saving training plan:', err);
      // M19: transakcja zapisu planu wymaga sieci — offline dostaje ludzki
      // komunikat zamiast surowego błędu Firestore.
      if (classifyWorkoutSyncError(err) === 'offline') {
        return { success: false, error: t('err.planOffline') };
      }
      const errorMessage = err instanceof Error ? err.message : t('common.unknownError');
      return { success: false, error: errorMessage };
    }
  }, [userId, isLoaded, plan, scheduleOverrides, planDurationWeeks, planStartDate, planRevision, progression, planDocStatus, planName, skippedDates, t]);

  /**
   * WP-PLANS-1 (X27): punktowy zapis cyklu życia planu (ended/reaktywacja),
   * bez podbijania rewizji.
   *
   * H1 (X31): zapis w transakcji z PRECONDYCJĄ. `expectedStartDate` = startDate
   * kończonego planu; jeśli dokument na serwerze ma inny startDate (user zrobił
   * replan na innym urządzeniu / ten klient działał na stale cache) albo status
   * 'ended' szedłby do planu, który nie jest już 'active' → { success: false,
   * reason: 'stale' } BEZ zapisu. Incydent 2026-08-24: setDoc merge wpisał
   * 'ended' do dokumentu, który był już nowym planem 09-07.
   */
  const setPlanStatus = useCallback(async (
    status: TrainingPlanStatus,
    opts?: { expectedStartDate?: string | null },
  ): Promise<{ success: boolean; reason?: 'stale' }> => {
    if (!userId || !isLoaded) return { success: false };
    const isStale = (data: { startDate?: unknown; status?: unknown } | undefined): boolean => {
      if (!data) return true;
      if (opts?.expectedStartDate !== undefined && (data.startDate ?? null) !== opts.expectedStartDate) return true;
      return status === 'ended' && sanitizeTrainingPlanStatus(data.status) !== 'active';
    };
    if (import.meta.env.VITE_E2E_MODE === 'true' && import.meta.env.VITE_USE_EMULATORS !== 'true') {
      try {
        const raw = window.localStorage.getItem('fittracker_e2e_plan');
        const data = raw ? JSON.parse(raw) : {};
        if (isStale(data)) return { success: false, reason: 'stale' };
        if (status === 'ended') data.status = 'ended';
        else delete data.status;
        window.localStorage.setItem('fittracker_e2e_plan', JSON.stringify(data));
      } catch { /* noop */ }
      setPlanDocStatus(status);
      return { success: true };
    }
    const planRef = doc(db, PLAN_COLLECTION, userId);
    try {
      const outcome = await runTransaction(db, async (transaction) => {
        const current = await transaction.get(planRef);
        if (isStale(current.exists() ? current.data() : undefined)) return 'stale' as const;
        transaction.set(planRef, {
          status,
          updatedAt: new Date().toISOString(),
        }, { merge: true });
        return 'ok' as const;
      });
      if (outcome === 'stale') {
        void reportClientError(userId, {
          code: 'plan-status-stale',
          phase: 'other',
          detail: `status=${status} expectedStartDate=${opts?.expectedStartDate ?? 'n/a'}`,
        });
        return { success: false, reason: 'stale' };
      }
    } catch (err) {
      console.error('Error saving plan status:', err);
      void reportClientError(userId, { code: 'plan-status-save', phase: 'other', detail: String(err) });
      return { success: false };
    }
    setPlanDocStatus(status);
    return { success: true };
  }, [userId, isLoaded]);

  /**
   * Przełożenie treningu z daty na datę (spec 2026-08-11): jedna nowa mapa
   * scheduleOverrides (move {A: null, B: dayId} albo swap) w JEDNYM zapisie pola
   * (atomowość, LWW). Zapis offline-first: setDoc merge trafia od razu do lokalnej
   * kolejki Firestore (snapshot dostarcza stan bez sieci), promise potwierdza
   * dopiero serwer — nie blokujemy na nim wyniku.
   */
  const moveScheduledDay = useCallback(async (
    fromDateISO: string,
    toDateISO: string,
    // WP-A (X27): daty z ukończoną sesją — guard silnika (buildScheduleMove)
    // niezależny od disabled w UI; reason wraca do wołającego pod toast.
    // WP-B (X28): opcjonalne planStartDateISO — cel przed startem planu odpada
    // w silniku (before-start), bo override sprzed startu jest martwy w resolverze.
    opts?: { completedDates?: ReadonlySet<string>; planStartDateISO?: string | null },
  ): Promise<{ success: boolean; swapped?: boolean; reason?: 'completed-source' | 'completed-target' | 'before-start' }> => {
    if (!userId || !isLoaded) return { success: false };
    const move = buildScheduleMove({
      overrides: scheduleOverrides,
      planDays: plan,
      fromISO: fromDateISO,
      toISO: toDateISO,
      todayISO: formatLocalDate(new Date()),
      completedDates: opts?.completedDates,
      planStartDateISO: opts?.planStartDateISO,
    });
    if (!move.ok) return { success: false, reason: move.reason };
    if (import.meta.env.VITE_E2E_MODE === 'true' && import.meta.env.VITE_USE_EMULATORS !== 'true') {
      try {
        const raw = window.localStorage.getItem('fittracker_e2e_plan');
        const data = raw ? JSON.parse(raw) : {};
        window.localStorage.setItem('fittracker_e2e_plan', JSON.stringify({ ...data, scheduleOverrides: move.overrides }));
      } catch { /* noop */ }
      setScheduleOverrides(move.overrides);
      return { success: true, swapped: move.swapped };
    }
    setDoc(doc(db, PLAN_COLLECTION, userId), {
      scheduleOverrides: move.overrides,
      updatedAt: new Date().toISOString(),
    }, { merge: true }).catch((err) => {
      console.error('Error saving schedule override:', err);
      void reportClientError(userId, { code: 'schedule-override-save', phase: 'other', detail: String(err) });
    });
    setScheduleOverrides(move.overrides);
    return { success: true, swapped: move.swapped };
  }, [userId, isLoaded, plan, scheduleOverrides]);

  /**
   * Runna p.1 (spec C1): jawne pominięcie/przywrócenie treningu danej daty.
   * Wzorzec moveScheduledDay: pole nadpisywane w całości (LWW), zapis
   * offline-first (setDoc merge), pruning 28 dni przy każdym zapisie.
   */
  const setDaySkipped = useCallback(async (
    dateISO: string,
    skipped: boolean,
  ): Promise<{ success: boolean }> => {
    if (!userId || !isLoaded) return { success: false };
    const todayISO = formatLocalDate(new Date());
    const pruned = pruneSkippedDates(skippedDates, todayISO);
    const next = skipped
      ? [...new Set([...pruned, dateISO])].sort()
      : pruned.filter((date) => date !== dateISO);
    if (import.meta.env.VITE_E2E_MODE === 'true' && import.meta.env.VITE_USE_EMULATORS !== 'true') {
      try {
        const raw = window.localStorage.getItem('fittracker_e2e_plan');
        const data = raw ? JSON.parse(raw) : {};
        window.localStorage.setItem('fittracker_e2e_plan', JSON.stringify({ ...data, skippedDates: next }));
      } catch { /* noop */ }
      setSkippedDates(next);
      return { success: true };
    }
    setDoc(doc(db, PLAN_COLLECTION, userId), {
      skippedDates: next,
      updatedAt: new Date().toISOString(),
    }, { merge: true }).catch((err) => {
      console.error('Error saving skipped dates:', err);
      void reportClientError(userId, { code: 'skipped-dates-save', phase: 'other', detail: String(err) });
    });
    setSkippedDates(next);
    return { success: true };
  }, [userId, isLoaded, skippedDates]);

  /**
   * Spec C3: tryb "nie na 100%" — włączenie (mapa) albo wyłączenie (null,
   * reguła #6: stan jawny i wyłączalny w każdej chwili). Zapis offline-first.
   */
  const setReducedMode = useCallback(async (mode: ReducedMode | null): Promise<{ success: boolean }> => {
    if (!userId || !isLoaded) return { success: false };
    if (import.meta.env.VITE_E2E_MODE === 'true' && import.meta.env.VITE_USE_EMULATORS !== 'true') {
      try {
        const raw = window.localStorage.getItem('fittracker_e2e_plan');
        const data = raw ? JSON.parse(raw) : {};
        if (mode) data.reducedMode = mode;
        else delete data.reducedMode;
        window.localStorage.setItem('fittracker_e2e_plan', JSON.stringify(data));
      } catch { /* noop */ }
      setReducedModeState(mode);
      return { success: true };
    }
    setDoc(doc(db, PLAN_COLLECTION, userId), {
      reducedMode: mode ?? deleteField(),
      updatedAt: new Date().toISOString(),
    }, { merge: true }).catch((err) => {
      console.error('Error saving reduced mode:', err);
      void reportClientError(userId, { code: 'reduced-mode-save', phase: 'other', detail: String(err) });
    });
    setReducedModeState(mode);
    return { success: true };
  }, [userId, isLoaded]);

  /**
   * Spec C4: urlop — włączenie wydłuża cykl o pełne tygodnie przerwy, anulowanie
   * (przed startem i w trakcie) je odejmuje. JEDEN zapis pola vacation +
   * durationWeeks (days nieruszane — id dni bez zmian, niezmiennik X19).
   */
  const setVacation = useCallback(async (mode: VacationMode | null): Promise<{ success: boolean }> => {
    if (!userId || !isLoaded) return { success: false };
    const delta = mode ? mode.extendedWeeks : -(vacation?.extendedWeeks ?? 0);
    const nextDuration = Math.max(1, planDurationWeeks + delta);
    if (import.meta.env.VITE_E2E_MODE === 'true' && import.meta.env.VITE_USE_EMULATORS !== 'true') {
      try {
        const raw = window.localStorage.getItem('fittracker_e2e_plan');
        const data = raw ? JSON.parse(raw) : {};
        if (mode) data.vacation = mode;
        else delete data.vacation;
        data.durationWeeks = nextDuration;
        window.localStorage.setItem('fittracker_e2e_plan', JSON.stringify(data));
      } catch { /* noop */ }
      setVacationState(mode);
      setPlanDurationWeeks(nextDuration);
      return { success: true };
    }
    setDoc(doc(db, PLAN_COLLECTION, userId), {
      vacation: mode ?? deleteField(),
      durationWeeks: nextDuration,
      updatedAt: new Date().toISOString(),
    }, { merge: true }).catch((err) => {
      console.error('Error saving vacation:', err);
      void reportClientError(userId, { code: 'vacation-save', phase: 'other', detail: String(err) });
    });
    setVacationState(mode);
    setPlanDurationWeeks(nextDuration);
    return { success: true };
  }, [userId, isLoaded, vacation, planDurationWeeks]);

  /** Spec C2 ("Kontynuuj od dziś"): masowe odpuszczenie zaległych dat JEDNYM zapisem pola. */
  const skipPastDates = useCallback(async (dates: string[]): Promise<{ success: boolean }> => {
    if (!userId || !isLoaded) return { success: false };
    if (dates.length === 0) return { success: true };
    const todayISO = formatLocalDate(new Date());
    const next = [...new Set([...pruneSkippedDates(skippedDates, todayISO), ...dates])].sort().slice(0, 60);
    if (import.meta.env.VITE_E2E_MODE === 'true' && import.meta.env.VITE_USE_EMULATORS !== 'true') {
      try {
        const raw = window.localStorage.getItem('fittracker_e2e_plan');
        const data = raw ? JSON.parse(raw) : {};
        window.localStorage.setItem('fittracker_e2e_plan', JSON.stringify({ ...data, skippedDates: next }));
      } catch { /* noop */ }
      setSkippedDates(next);
      return { success: true };
    }
    setDoc(doc(db, PLAN_COLLECTION, userId), {
      skippedDates: next,
      updatedAt: new Date().toISOString(),
    }, { merge: true }).catch((err) => {
      console.error('Error saving skipped dates:', err);
      void reportClientError(userId, { code: 'skipped-dates-save', phase: 'other', detail: String(err) });
    });
    setSkippedDates(next);
    return { success: true };
  }, [userId, isLoaded, skippedDates]);

  const swapExercise = useCallback(async (
    dayId: string,
    exerciseId: string,
    newName: string,
    newSets?: string,
    newVideoUrl?: string,
  ): Promise<{ success: boolean; error?: string }> => {
    const newPlan = plan.map(day => {
      if (day.id !== dayId) return day;
      return {
        ...day,
        exercises: day.exercises.map(ex => {
          if (ex.id !== exerciseId) return ex;
          return swapExerciseIdentity(
            ex,
            { name: newName, sets: newSets, videoUrl: newVideoUrl },
            day.exercises.map(e => e.id),
          );
        }),
      };
    });
    return savePlan(newPlan);
  }, [plan, savePlan]);

  const updateExerciseSets = useCallback(async (
    dayId: string,
    exerciseId: string,
    newSets: string,
  ): Promise<{ success: boolean; error?: string }> => {
    const newPlan = plan.map(day => {
      if (day.id !== dayId) return day;
      return {
        ...day,
        exercises: day.exercises.map(ex =>
          ex.id === exerciseId ? { ...ex, sets: newSets } : ex,
        ),
      };
    });
    return savePlan(newPlan);
  }, [plan, savePlan]);

  const removeExercise = useCallback(async (
    dayId: string,
    exerciseId: string,
  ): Promise<{ success: boolean; error?: string }> => {
    const newPlan = plan.map(day => {
      if (day.id !== dayId) return day;
      return {
        ...day,
        // Superseria, w której zostaje jedno ćwiczenie, przestaje nią być.
        exercises: removeExerciseWithSupersets(day.exercises, exerciseId),
      };
    });
    return savePlan(newPlan);
  }, [plan, savePlan]);

  const addExercise = useCallback(async (
    dayId: string,
    exercise: Exercise,
  ): Promise<{ success: boolean; error?: string }> => {
    const newPlan = plan.map(day => {
      if (day.id !== dayId) return day;
      return {
        ...day,
        exercises: [...day.exercises, exercise],
      };
    });
    return savePlan(newPlan);
  }, [plan, savePlan]);

  const moveExercise = useCallback(async (
    dayId: string,
    exerciseId: string,
    direction: 'up' | 'down',
  ): Promise<{ success: boolean; error?: string }> => {
    const newPlan = plan.map(day => {
      if (day.id !== dayId) return day;
      // Strzałki nie rozrywają superserii (src/lib/supersets.ts).
      const exercises = moveExerciseWithSupersets(day.exercises, exerciseId, direction);
      if (exercises.every((exercise, index) => exercise === day.exercises[index])) return day;
      return { ...day, exercises };
    });
    return savePlan(newPlan);
  }, [plan, savePlan]);

  const resetToDefault = useCallback(async (): Promise<{ success: boolean; error?: string }> => {
    return savePlan(defaultPlan);
  }, [savePlan]);

  // Z121: decyzja deload usera ([Zastosuj]/[Pomiń]) — punktowy update pola progression,
  // bez podbijania rewizji planu (dni się nie zmieniają).
  const saveDeloadDecision = useCallback(async (
    weekIndex: number,
    decision: DeloadDecision,
  ): Promise<{ success: boolean }> => {
    if (!userId || !progression) return { success: false };
    const next: ProgressionConfig = {
      ...progression,
      deloadDecisions: { ...progression.deloadDecisions, [String(weekIndex)]: decision },
    };
    if (import.meta.env.VITE_E2E_MODE === 'true' && import.meta.env.VITE_USE_EMULATORS !== 'true') {
      try {
        const raw = window.localStorage.getItem('fittracker_e2e_plan');
        const data = raw ? JSON.parse(raw) : {};
        window.localStorage.setItem('fittracker_e2e_plan', JSON.stringify({ ...data, progression: next }));
      } catch { /* noop */ }
      setProgression(next);
      return { success: true };
    }
    try {
      await updateDoc(doc(db, PLAN_COLLECTION, userId), {
        progression: next,
        updatedAt: new Date().toISOString(),
      });
      setProgression(next);
      return { success: true };
    } catch (err) {
      console.error('Error saving deload decision:', err);
      return { success: false };
    }
  }, [userId, progression]);

  // WP-PLANS-1 (X27, Interfaces): 'none' = brak doca/dni (konto na defaultPlan),
  // inaczej status dokumentu (brak pola = 'active' w sanitizerze).
  const planStatus: 'active' | 'ended' | 'none' = isCustom ? planDocStatus : 'none';

  return {
    plan,
    isLoaded,
    hasServerSnapshot,
    planError,
    isCustom,
    planStatus,
    setPlanStatus,
    planName,
    scheduleOverrides,
    moveScheduledDay,
    skippedDates,
    setDaySkipped,
    skipPastDates,
    reducedMode,
    setReducedMode,
    vacation,
    setVacation,
    planDurationWeeks,
    planStartDate,
    progression,
    currentWeek,
    isPlanExpired,
    weeksRemaining,
    planStarted,
    savePlan,
    saveDeloadDecision,
    swapExercise,
    updateExerciseSets,
    removeExercise,
    addExercise,
    moveExercise,
    resetToDefault,
  };
};
