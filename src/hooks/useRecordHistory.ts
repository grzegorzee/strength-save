import { useEffect, useMemo, useState } from 'react';
import { isBodyweightLoadedExercise } from '@/data/exerciseLibrary';
import { buildBodyWeightTimeline, normalizeBodyweightLoadedWorkouts } from '@/lib/bodyweight-load';
import type { WorkoutResolver } from '@/lib/exercise-name-resolver';
import { fetchWorkoutHistoryPage, type WorkoutHistoryCursor, type WorkoutReadSnapshot } from '@/lib/workout-read-store';
import type { WorkoutSession } from '@/types';

type Source = Pick<WorkoutReadSnapshot, 'workouts' | 'measurements' | 'isLoaded' | 'recordCursor' | 'recordWindow'>
  & Partial<Pick<WorkoutReadSnapshot, 'workoutsFromCache' | 'error'>>;
const EMPTY: WorkoutSession[] = [];

// Listener treningów jest ograniczony. Tylko przy pełnym oknie doczytujemy
// starsze strony po (data, id). Dane te służą wyłącznie rekordom, nie zapisom.
export function useRecordHistory(uid: string, source: Source, resolver: WorkoutResolver) {
  const { workouts = EMPTY, measurements, recordCursor, recordWindow, workoutsFromCache, error, isLoaded } = source;
  const [tail, setTail] = useState<{ key: string; sessions: WorkoutSession[] }>();
  const date = recordCursor?.date;
  const id = recordCursor?.id;
  const key = JSON.stringify([uid, date, id]);
  const baseReady = !!uid && isLoaded !== false && !error && recordWindow !== 'recent';
  const canFetchTail = baseReady && !workoutsFromCache;
  useEffect(() => {
    if (!canFetchTail || !date || !id) return;
    let cancelled = false;
    const load = async () => {
      let cursor: WorkoutHistoryCursor | null = { date, id };
      const sessions: WorkoutSession[] = [];
      // Nie uzależniaj zakończenia planu od liczby stron w historii.
      while (cursor && !cancelled) {
        const batch = await fetchWorkoutHistoryPage(uid, { cursor, pageSize: 250, source: 'server' });
        if (batch.nextCursor?.id === cursor.id) return;
        sessions.push(...batch.workouts);
        cursor = batch.nextCursor;
      }
      if (!cancelled && !cursor) setTail({ key, sessions });
    };
    void load().catch(() => { /* kolejna próba po odzyskaniu połączenia lub wejściu na ekran */ });
    return () => { cancelled = true; };
  }, [canFetchTail, uid, date, id, key]);
  const older = recordCursor && tail?.key === key ? tail.sessions : undefined;
  const sessions = useMemo(() => {
    const all = older?.length
      ? workouts.concat(normalizeBodyweightLoadedWorkouts(older, buildBodyWeightTimeline(measurements ?? []), isBodyweightLoadedExercise))
      : workouts;
    // Stare zapisy bez nazwy: odtwórz ją z przypisanego cyklu, bez tłumaczenia interfejsu.
    return all.map(w => w.exercises.every(ex => ex.name) ? w : ({
      ...w, exercises: w.exercises.map(ex => ex.name ? ex : {
        ...ex, name: resolver.resolveCanonicalExerciseName(w, ex.exerciseId),
      }),
    }));
  }, [older, workouts, measurements, resolver]);
  return { sessions, ready: baseReady && (!recordCursor || (!workoutsFromCache && !!older)) };
}
