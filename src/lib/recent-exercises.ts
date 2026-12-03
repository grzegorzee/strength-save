import type { WorkoutSession } from '@/types';

/**
 * v3 (okno wyboru ćwiczeń): nazwy ostatnio wykonywanych ćwiczeń, od najnowszego,
 * bez powtórzeń. Liczą się tylko ukończone treningi i ćwiczenia z choć jedną
 * odhaczoną serią: plan dnia wpisany do sesji, ale pominięty, to nie „używane".
 * Nazwa pochodzi ze snapshotu w sesji (odporna na późniejszą zmianę planu).
 */
export const getRecentExerciseNames = (
  workouts: readonly Pick<WorkoutSession, 'date' | 'completed' | 'exercises'>[],
  limit = 12,
): string[] => {
  const newestFirst = workouts
    .filter((workout) => workout.completed)
    .sort((a, b) => b.date.localeCompare(a.date));
  const names: string[] = [];
  const seen = new Set<string>();
  for (const workout of newestFirst) {
    for (const exercise of workout.exercises ?? []) {
      const name = exercise.name?.trim();
      if (!name || seen.has(name)) continue;
      if (!exercise.sets?.some((set) => set.completed)) continue;
      seen.add(name);
      names.push(name);
      if (names.length >= limit) return names;
    }
  }
  return names;
};
