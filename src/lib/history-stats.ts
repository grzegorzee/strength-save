import type { WorkoutSession } from '@/types';
import { detectNewPRs } from '@/lib/pr-utils';
import { isBodyweightExercise } from '@/lib/exercise-utils';
import { workoutExercises } from '@/lib/summary-utils';
import { isBodyweightLoadedExercise } from '@/data/exerciseLibrary';
import type { TrackingType } from '@/lib/set-tracking';

// Metadane wierszy historii (Z80): czas trwania + liczba PR per sesja,
// liczone RAZ dla całej listy (nie per wiersz w renderze).

/** "1h 12m" / "43m" — kompaktowy czas dla wiersza listy (min. 1m). */
export const formatDurationCompact = (durationSec: number): string => {
  const totalMinutes = Math.max(1, Math.round(durationSec / 60));
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

export interface HistoryRowMeta {
  durationLabel: string | null;
  prCount: number;
}

export const buildHistoryRowMeta = (
  workouts: WorkoutSession[],
  // F6: typ bodyweight_loaded po nazwie — domyślnie biblioteka; Historia podaje
  // predykat z własnymi ćwiczeniami (custom_exercises.tracking).
  isBodyweightLoaded: (name: string) => boolean = isBodyweightLoadedExercise,
  recordsReady = true,
  visibleIds?: ReadonlySet<string>,
): Map<string, HistoryRowMeta> => {
  const meta = new Map<string, HistoryRowMeta>();
  // Chronologicznie: PR sesji liczony względem WCZEŚNIEJSZYCH ukończonych sesji.
  const chronological = [...workouts].sort((a, b) => a.date.localeCompare(b.date)
    || (a.completedAt ?? a.startedAt ?? 0) - (b.completedAt ?? b.startedAt ?? 0));
  const seen: WorkoutSession[] = [];

  chronological.forEach((w) => {
    let prCount = 0;
    if (recordsReady && w.completed && (!visibleIds || visibleIds.has(w.id))) {
      const names = new Map<string, string>();
      const bodyweightIds = new Set<string>();
      // F6: bodyweight_loaded liczy PR po (dociążenie, powtórzenia), nie po samych powtórzeniach.
      const trackingByExerciseId = new Map<string, TrackingType>();
      workoutExercises(w).forEach((ex) => {
        if (ex.name) names.set(ex.exerciseId, ex.name);
        if (isBodyweightExercise(ex.name ?? '')) bodyweightIds.add(ex.exerciseId);
        if (isBodyweightLoaded(ex.name ?? '')) trackingByExerciseId.set(ex.exerciseId, 'bodyweight_loaded');
      });
      prCount = detectNewPRs(w, seen, names, bodyweightIds, { trackingByExerciseId }).length;
    }
    if (w.completed) seen.push(w);
    meta.set(w.id, {
      durationLabel: typeof w.durationSec === 'number' && w.durationSec > 0
        ? formatDurationCompact(w.durationSec)
        : null,
      prCount,
    });
  });

  return meta;
};
