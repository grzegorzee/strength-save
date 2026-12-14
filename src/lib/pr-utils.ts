import type { SetData, WorkoutSession } from '@/types';
import type { TrackingType } from '@/lib/set-tracking';
import { workoutExercises, exerciseSets } from '@/lib/summary-utils';

// ID identyfikuje pozycję planu. Rekord należy do ćwiczenia, także po
// przeniesieniu na inny dzień lub do innego planu. Nie łączymy wariantów.
export const recordNameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

export const matchesRecord = (
  entry: { exerciseId: string; name?: string }, exerciseId: string, name?: string,
) => {
  if (!name?.trim() || !entry.name?.trim()) return entry.exerciseId === exerciseId;
  return entry.name === name || recordNameKey(entry.name) === recordNameKey(name);
};

// Epley formula: 1RM = weight × (1 + reps / 30)
export const calculate1RM = (weight: number, reps: number): number => {
  if (weight <= 0 || reps <= 0) return 0;
  if (reps === 1) return weight;
  return Math.round(weight * (1 + reps / 30) * 10) / 10;
};

export interface ExerciseBest {
  exerciseId: string;
  maxWeight: number;
  best1RM: number;
  best1RMWeight: number;
  best1RMReps: number;
  bestDate: string;
}

export const getExerciseBest1RM = (
  workouts: WorkoutSession[],
  exerciseId: string,
  // Snapshot nazwy — z nim rekordy widzą też sesje ad-hoc (spec C5).
  exerciseName?: string,
): ExerciseBest => {
  let maxWeight = 0;
  let best1RM = 0;
  let best1RMWeight = 0;
  let best1RMReps = 0;
  let bestDate = '';

  workouts.forEach(w => {
    if (!w.completed) return;
    workoutExercises(w).forEach(ex => {
      if (!matchesRecord(ex, exerciseId, exerciseName)) return;
      exerciseSets(ex).forEach(set => {
        if (!set.completed || set.isWarmup || set.weight <= 0) return;
        if (set.weight > maxWeight) maxWeight = set.weight;
        const estimated = calculate1RM(set.weight, set.reps);
        if (estimated > best1RM) {
          best1RM = estimated;
          best1RMWeight = set.weight;
          best1RMReps = set.reps;
          bestDate = w.date;
        }
      });
    });
  });

  return { exerciseId, maxWeight, best1RM, best1RMWeight, best1RMReps, bestDate };
};

export const getExerciseBestReps = (
  workouts: WorkoutSession[],
  exerciseId: string,
  exerciseName?: string,
): number => {
  let maxReps = 0;
  workouts.forEach(w => {
    if (!w.completed) return;
    workoutExercises(w).forEach(ex => {
      if (!matchesRecord(ex, exerciseId, exerciseName)) return;
      exerciseSets(ex).forEach(set => {
        if (!set.completed || set.isWarmup) return;
        if (set.reps > maxReps) maxReps = set.reps;
      });
    });
  });
  return maxReps;
};

// ===== Z106: rekordy dla nowych typów śledzenia =====

/** Najdłuższy czas ukończonej serii roboczej (typ 'duration'). */
export const getExerciseBestDuration = (
  workouts: WorkoutSession[],
  exerciseId: string,
  exerciseName?: string,
): number => {
  let best = 0;
  workouts.forEach(w => {
    if (!w.completed) return;
    workoutExercises(w).forEach(ex => {
      if (!matchesRecord(ex, exerciseId, exerciseName)) return;
      exerciseSets(ex).forEach(set => {
        if (!set.completed || set.isWarmup) return;
        if ((set.durationSec ?? 0) > best) best = set.durationSec!;
      });
    });
  });
  return best;
};

/** Najlepszy iloczyn ciężar x dystans (typ 'weight_distance_duration'). */
export const getExerciseBestWeightDistance = (
  workouts: WorkoutSession[],
  exerciseId: string,
  exerciseName?: string,
): { score: number; weight: number; distanceM: number } => {
  let best = { score: 0, weight: 0, distanceM: 0 };
  workouts.forEach(w => {
    if (!w.completed) return;
    workoutExercises(w).forEach(ex => {
      if (!matchesRecord(ex, exerciseId, exerciseName)) return;
      exerciseSets(ex).forEach(set => {
        if (!set.completed || set.isWarmup) return;
        const score = (set.weight || 0) * (set.distanceM ?? 0);
        if (score > best.score) best = { score, weight: set.weight, distanceM: set.distanceM ?? 0 };
      });
    });
  });
  return best;
};

/**
 * Najlepsze obciążenie efektywne dla asysty (typ 'assisted_bodyweight'):
 * masa ciała minus NAJMNIEJSZA asysta + powtórzenia przy tym obciążeniu.
 * null gdy brak pomiaru wagi ciała (wtedy PR tylko po powtórzeniach).
 */
export const getExerciseBestEffectiveLoad = (
  workouts: WorkoutSession[],
  exerciseId: string,
  bodyWeightKg: number | null,
  exerciseName?: string,
): { effectiveLoad: number; reps: number } | null => {
  if (bodyWeightKg === null) return null;
  let best: { effectiveLoad: number; reps: number } | null = null;
  workouts.forEach(w => {
    if (!w.completed) return;
    workoutExercises(w).forEach(ex => {
      if (!matchesRecord(ex, exerciseId, exerciseName)) return;
      exerciseSets(ex).forEach(set => {
        if (!set.completed || set.isWarmup || set.reps <= 0) return;
        const effectiveLoad = Math.max(0, bodyWeightKg - (set.assistWeight ?? 0));
        if (!best
          || effectiveLoad > best.effectiveLoad
          || (effectiveLoad === best.effectiveLoad && set.reps > best.reps)) {
          best = { effectiveLoad, reps: set.reps };
        }
      });
    });
  });
  return best;
};

/**
 * F6: rekord bodyweight_loaded (weight = dociążenie, 0 = sama MC): największe
 * dociążenie, a przy nim najwięcej powtórzeń. null = brak historii.
 */
export const getExerciseBestBodyweightLoad = (
  workouts: WorkoutSession[],
  exerciseId: string,
  exerciseName?: string,
): { load: number; reps: number } | null => {
  let best: { load: number; reps: number } | null = null;
  workouts.forEach(w => {
    if (!w.completed) return;
    workoutExercises(w).forEach(ex => {
      if (!matchesRecord(ex, exerciseId, exerciseName)) return;
      exerciseSets(ex).forEach(set => {
        if (!set.completed || set.isWarmup || set.reps <= 0) return;
        const load = Math.max(0, set.weight || 0);
        if (!best || load > best.load || (load === best.load && set.reps > best.reps)) {
          best = { load, reps: set.reps };
        }
      });
    });
  });
  return best;
};

export interface PRComparison {
  exerciseId: string;
  exerciseName: string;
  type: 'weight' | '1rm' | 'both' | 'reps' | 'duration' | 'weight_distance' | 'effective_load';
  newValue: number;
  oldValue: number;
}

// PRO-B T4: jeden formatter wartości PR dla podsumowania i inboxa powiadomień.
// Formattery wstrzykiwane (i18n + jednostki żyją w komponentach/hookach).
export interface PRValueFormatters {
  prReps: (n: number) => string;
  weight: (kg: number) => string;
  duration: (sec: number) => string;
  /** B-T2: PR typu '1rm' to estymacja i musi być tak podpisany (fakt != Epley). */
  est1RM?: (kg: number) => string;
}

export const formatPRValue = (pr: PRComparison, fmt: PRValueFormatters): string =>
  pr.type === 'reps' ? fmt.prReps(pr.newValue)
    : pr.type === 'duration' ? fmt.duration(pr.newValue)
      : pr.type === '1rm' && fmt.est1RM ? fmt.est1RM(pr.newValue)
        : fmt.weight(pr.newValue);

/** Delta rekordu do wyświetlenia ("+5 kg" / "+2") albo null (brak sensownej bazy). */
export const formatPRDelta = (
  pr: PRComparison,
  fmtWeight: (kg: number) => string,
): string | null => {
  if (pr.oldValue <= 0 || pr.newValue <= pr.oldValue) return null;
  const diff = Math.round((pr.newValue - pr.oldValue) * 10) / 10;
  if (pr.type === 'reps') return `+${diff}`;
  if (pr.type === 'duration') return `+${Math.round(diff)}s`;
  return `+${fmtWeight(diff)}`;
};

export interface DetectPROptions {
  /** Typ śledzenia per exerciseId (Z106) — brak wpisu = dotychczasowa logika weight/bodyweight. */
  trackingByExerciseId?: Map<string, TrackingType>;
  /** Masa ciała w kg (najnowszy pomiar) do obciążenia efektywnego asysty. */
  bodyWeightKg?: number | null;
}

export const detectNewPRs = (
  currentWorkout: WorkoutSession,
  previousWorkouts: WorkoutSession[],
  exerciseNames: Map<string, string>,
  bodyweightExerciseIds?: Set<string>,
  options?: DetectPROptions,
): PRComparison[] => {
  const prs: PRComparison[] = [];
  if (!currentWorkout.completed) return prs;

  workoutExercises(currentWorkout).forEach(ex => {
    // Realna nazwa (mapa planu albo snapshot sesji) — bez fallbacku do id,
    // żeby match po nazwie (spec C5, sesje ad-hoc) nie dostał sztucznej wartości.
    const snapshotName = ex.name || exerciseNames.get(ex.exerciseId) || undefined;
    const name = snapshotName || ex.exerciseId;
    const tracking = options?.trackingByExerciseId?.get(ex.exerciseId);

    // Z106: PR czasu — dłuższa ukończona seria niż kiedykolwiek.
    if (tracking === 'duration') {
      let currentBest = 0;
      exerciseSets(ex).forEach(set => {
        if (!set.completed || set.isWarmup) return;
        if ((set.durationSec ?? 0) > currentBest) currentBest = set.durationSec!;
      });
      if (currentBest === 0) return;
      const historicalBest = getExerciseBestDuration(previousWorkouts, ex.exerciseId, snapshotName);
      if (currentBest > historicalBest && historicalBest > 0) {
        prs.push({ exerciseId: ex.exerciseId, exerciseName: name, type: 'duration', newValue: currentBest, oldValue: historicalBest });
      }
      return;
    }

    // Z106: PR ciężar x dystans.
    if (tracking === 'weight_distance_duration') {
      let currentBest = 0;
      exerciseSets(ex).forEach(set => {
        if (!set.completed || set.isWarmup) return;
        const score = (set.weight || 0) * (set.distanceM ?? 0);
        if (score > currentBest) currentBest = score;
      });
      if (currentBest === 0) return;
      const historicalBest = getExerciseBestWeightDistance(previousWorkouts, ex.exerciseId, snapshotName);
      if (currentBest > historicalBest.score && historicalBest.score > 0) {
        prs.push({ exerciseId: ex.exerciseId, exerciseName: name, type: 'weight_distance', newValue: currentBest, oldValue: historicalBest.score });
      }
      return;
    }

    // Z106 (wyróżnik kategorii): asysta — mniejsza asysta przy >= powtórzeniach = NOWY PR.
    if (tracking === 'assisted_bodyweight') {
      const bodyWeightKg = options?.bodyWeightKg ?? null;
      if (bodyWeightKg !== null) {
        const historicalBest = getExerciseBestEffectiveLoad(previousWorkouts, ex.exerciseId, bodyWeightKg, snapshotName);
        let bestPr: PRComparison | null = null;
        exerciseSets(ex).forEach(set => {
          if (!set.completed || set.isWarmup || set.reps <= 0) return;
          const effectiveLoad = Math.max(0, bodyWeightKg - (set.assistWeight ?? 0));
          if (historicalBest
            && effectiveLoad > historicalBest.effectiveLoad
            && set.reps >= historicalBest.reps
            && (!bestPr || effectiveLoad > bestPr.newValue)) {
            bestPr = { exerciseId: ex.exerciseId, exerciseName: name, type: 'effective_load', newValue: effectiveLoad, oldValue: historicalBest.effectiveLoad };
          }
        });
        if (bestPr) prs.push(bestPr);
        return;
      }
      // Brak pomiaru wagi ciała: PR tylko po powtórzeniach (zachęta do uzupełnienia w UI).
      let currentMaxReps = 0;
      exerciseSets(ex).forEach(set => {
        if (!set.completed || set.isWarmup) return;
        if (set.reps > currentMaxReps) currentMaxReps = set.reps;
      });
      if (currentMaxReps === 0) return;
      const historicalMaxReps = getExerciseBestReps(previousWorkouts, ex.exerciseId, snapshotName);
      if (currentMaxReps > historicalMaxReps && historicalMaxReps > 0) {
        prs.push({ exerciseId: ex.exerciseId, exerciseName: name, type: 'reps', newValue: currentMaxReps, oldValue: historicalMaxReps });
      }
      return;
    }

    // F6: bodyweight_loaded — więcej dociążenia przy powtórzeniach >= rekordowych
    // = PR ciężaru; przy równym dociążeniu więcej powtórzeń = PR powtórzeń.
    if (tracking === 'bodyweight_loaded') {
      const record = getExerciseBestBodyweightLoad(previousWorkouts, ex.exerciseId, snapshotName);
      if (!record) return;
      let bestPr: PRComparison | null = null;
      exerciseSets(ex).forEach(set => {
        if (!set.completed || set.isWarmup || set.reps <= 0) return;
        const load = Math.max(0, set.weight || 0);
        if (load > record.load && set.reps >= record.reps) {
          if (!bestPr || bestPr.type !== 'weight' || load > bestPr.newValue) {
            bestPr = { exerciseId: ex.exerciseId, exerciseName: name, type: 'weight', newValue: load, oldValue: record.load };
          }
        } else if (load === record.load && set.reps > record.reps) {
          if (!bestPr || (bestPr.type === 'reps' && set.reps > bestPr.newValue)) {
            bestPr = { exerciseId: ex.exerciseId, exerciseName: name, type: 'reps', newValue: set.reps, oldValue: record.reps };
          }
        }
      });
      if (bestPr) prs.push(bestPr);
      return;
    }

    const isBw = tracking === 'bodyweight_reps' || (bodyweightExerciseIds?.has(ex.exerciseId) ?? false);

    if (isBw) {
      // Bodyweight: PR based on max reps
      let currentMaxReps = 0;
      exerciseSets(ex).forEach(set => {
        if (!set.completed || set.isWarmup) return;
        if (set.reps > currentMaxReps) currentMaxReps = set.reps;
      });

      if (currentMaxReps === 0) return;

      const historicalMaxReps = getExerciseBestReps(previousWorkouts, ex.exerciseId, snapshotName);
      if (currentMaxReps > historicalMaxReps && historicalMaxReps > 0) {
        prs.push({
          exerciseId: ex.exerciseId,
          exerciseName: name,
          type: 'reps',
          newValue: currentMaxReps,
          oldValue: historicalMaxReps,
        });
      }
      return;
    }

    // Weighted: PR based on weight / 1RM
    let currentMaxWeight = 0;
    let currentBest1RM = 0;
    exerciseSets(ex).forEach(set => {
      if (!set.completed || set.isWarmup || set.weight <= 0) return;
      if (set.weight > currentMaxWeight) currentMaxWeight = set.weight;
      const est = calculate1RM(set.weight, set.reps);
      if (est > currentBest1RM) currentBest1RM = est;
    });

    if (currentMaxWeight === 0) return;

    // Get historical bests (excluding current workout)
    const historicalBest = getExerciseBest1RM(previousWorkouts, ex.exerciseId, snapshotName);

    const isWeightPR = currentMaxWeight > historicalBest.maxWeight && historicalBest.maxWeight > 0;
    const is1RMPR = currentBest1RM > historicalBest.best1RM && historicalBest.best1RM > 0;

    if (isWeightPR && is1RMPR) {
      prs.push({
        exerciseId: ex.exerciseId,
        exerciseName: name,
        type: 'both',
        newValue: currentMaxWeight,
        oldValue: historicalBest.maxWeight,
      });
    } else if (isWeightPR) {
      prs.push({
        exerciseId: ex.exerciseId,
        exerciseName: name,
        type: 'weight',
        newValue: currentMaxWeight,
        oldValue: historicalBest.maxWeight,
      });
    } else if (is1RMPR) {
      prs.push({
        exerciseId: ex.exerciseId,
        exerciseName: name,
        type: '1rm',
        newValue: currentBest1RM,
        oldValue: historicalBest.best1RM,
      });
    }
  });

  return prs;
};
