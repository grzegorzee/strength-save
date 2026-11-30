import type { ActiveWorkoutDraft } from '@/lib/workout-draft-db';
import type { WorkoutSession } from '@/types';

export type WorkoutSyncErrorCode =
  | 'offline'
  | 'timeout'
  | 'not-found'
  | 'revision-conflict'
  | 'validation'
  | 'permission'
  | 'invalid-argument'
  | 'unknown';

export interface WorkoutContentSummary {
  exercises: number;
  completedSets: number;
}

/** Preserve the machine code across string-based queue/adapter boundaries.
 * SDK messages such as "Connection failed." do not identify a retryable error. */
export const workoutSyncErrorText = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error ?? '');
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  return typeof code === 'string' && !message.includes(code) ? `${code}: ${message}` : message;
};

export const classifyWorkoutSyncError = (error: unknown): WorkoutSyncErrorCode => {
  const message = workoutSyncErrorText(error).toLowerCase();
  if (
    message.includes('workout_conflict')
    || message.includes('workout_revision_unknown')
    || message.includes('revision-conflict')
    // 2026-11-30: backend odrzuca ponowne użycie writeId z inną treścią (np. final
    // po checkpoincie, którego ACK zginął). To też rozjazd bazy z chmurą — ta sama
    // naprawa: świeża rewizja + nowy writeId, nie „nieznany błąd" bez wyjścia.
    || message.includes('workout_write_id_reused')
  ) return 'revision-conflict';
  if (message.includes('workout_not_found') || message.includes('not-found')) return 'not-found';
  if (
    message.includes('validation')
    || message.includes('mismatch')
    || message.includes('cloud_not_confirmed')
    || message.includes('cloudnotconfirmed')
  ) return 'validation';
  if (
    message.includes('permission-denied')
    || message.includes('permission')
    || message.includes('unauthenticated')
  ) return 'permission';
  if (message.includes('invalid-argument')) return 'invalid-argument';
  if (
    message.includes('offline')
    || message.includes('network')
    || message.includes('unavailable')
    || message.includes('deadline-exceeded')
  ) return 'offline';
  // WP-C (X38): timeout silnika (withTimeout: "... timed out after N ms") to
  // osobny kod retryable; "network timeout" zostaje offline (gałąź wyżej).
  if (message.includes('timed out') || message.includes('timeout')) return 'timeout';
  return 'unknown';
};

// WP-C (X38): klasyfikacja retryable vs trwale. Trwale wypadaja z auto-retry
// (Sync Center daje wyjscie: Sprobuj ponownie / Usun szkic / Eksportuj, zasada 6).
// Konflikt rewizji obsluguje osobny filtr (dialog w treningu), wiec nie jest tu
// "trwaly", ale tez nie jest auto-ponawiany przez AutoSync.
export const isPermanentWorkoutSyncError = (error: unknown): boolean => {
  const code = classifyWorkoutSyncError(error);
  return code === 'permission' || code === 'not-found' || code === 'invalid-argument';
};

// Blad, ktory NIE wymaga telemetrii client_errors (brak sieci to stan, nie bug).
export const isOfflineLikeWorkoutSyncError = (error: unknown): boolean => {
  const code = classifyWorkoutSyncError(error);
  return code === 'offline';
};

export type WorkoutSyncErrorMessageKey =
  | 'workout.err.conflict'
  | 'workout.err.permission'
  | 'workout.err.notFound'
  | 'workout.err.validation'
  | 'workout.err.offline'
  | 'workout.err.unknown';

/**
 * Surowa treść błędu do pokazania obok komunikatu.
 *
 * User zgłosił „nieznany błąd" bez żadnego konkretu — komunikat nie dawał się
 * powiązać z przyczyną. Nierozpoznany błąd musi nieść oryginalną treść, inaczej
 * diagnoza jest zgadywaniem.
 */
export const workoutSyncErrorDetail = (error: unknown): string | null => {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.length > 160 ? `${trimmed.slice(0, 160)}…` : trimmed;
};

export const workoutSyncErrorMessageKey = (error: unknown): WorkoutSyncErrorMessageKey => {
  switch (classifyWorkoutSyncError(error)) {
    case 'revision-conflict': return 'workout.err.conflict';
    case 'permission': return 'workout.err.permission';
    case 'not-found': return 'workout.err.notFound';
    case 'validation': return 'workout.err.validation';
    case 'invalid-argument': return 'workout.err.validation';
    case 'offline': return 'workout.err.offline';
    case 'timeout': return 'workout.err.offline';
    default: return 'workout.err.unknown';
  }
};

export const isRevisionConflictError = (error: unknown): boolean => (
  classifyWorkoutSyncError(error) === 'revision-conflict'
);

export const isWriteIdReusedError = (error: unknown): boolean => (
  workoutSyncErrorText(error).toLowerCase().includes('workout_write_id_reused')
);

// Local-wins (Z87): konflikt rewizji rozwiązujemy automatycznie na korzyść wersji
// lokalnej. Limit chroni przed pętlą, gdy drugie urządzenie aktywnie pisze; po
// wyczerpaniu zostajemy przy lokalnym drafcie (kolejny checkpoint dośle dane).
export const MAX_CONFLICT_AUTO_RESOLVES = 2;

export const shouldAutoResolveConflict = (attemptsSoFar: number): boolean =>
  attemptsSoFar < MAX_CONFLICT_AUTO_RESOLVES;

export const summarizeLocalDraft = (draft: ActiveWorkoutDraft): WorkoutContentSummary => ({
  exercises: Object.keys(draft.exerciseSets).length,
  completedSets: Object.values(draft.exerciseSets).reduce(
    (total, sets) => total + sets.filter((set) => set.completed === true).length,
    0,
  ),
});

export const summarizeCloudWorkout = (
  workout: WorkoutSession | null,
): WorkoutContentSummary | null => workout ? ({
  exercises: workout.exercises.length,
  completedSets: workout.exercises.reduce(
    (total, exercise) => total + exercise.sets.filter((set) => set.completed === true).length,
    0,
  ),
}) : null;
