import type { WorkoutSession } from '@/types';
import type { StravaActivity } from '@/types/strava';
import type { TrainingDay } from '@/data/trainingPlan';
import type { LanguageCode } from '@/i18n';
import { getWeekBounds, calculateTonnage, filterWorkoutsByPeriod } from '@/lib/summary-utils';
import { isChronologicallyBefore } from '@/lib/session-prs';
import { detectNewPRs } from '@/lib/pr-utils';
import { localizeExerciseName } from '@/data/exercise-i18n';
import { formatLocalDate, parseLocalDateSafe } from '@/lib/utils';
import { selectCompletedWorkouts } from '@/lib/completed-workouts';

// --- Types ---

export interface WeeklySummaryStats {
  workoutCount: number;
  tonnageKg: number;
  runKm: number;
  totalTimeMinutes: number;
  prs: { exerciseName: string; type: string; newValue: number }[];
}

export interface WeeklySummary {
  id: string;
  userId: string;
  weekStart: string; // YYYY-MM-DD
  weekEnd: string;   // YYYY-MM-DD
  generatedAt: string; // ISO
  summary: string;
  stats: WeeklySummaryStats;
}

export interface LocalWeeklySummary {
  weekStart: string;
  weekEnd: string;
  stats: WeeklySummaryStats;
}

/**
 * Tygodnie liczone lokalnie (Z78): zastępuje zamrożoną kolekcję weekly_summaries
 * (generator usunięty w R2 — kolekcja nigdy nie pokaże nowych danych). Ostatnie
 * `weeksBack` tygodni od `now`, tygodnie bez danych pomijane, najnowsze pierwsze.
 */
export function buildLocalWeeklySummaries(
  workouts: WorkoutSession[],
  stravaActivities: StravaActivity[],
  trainingPlan: TrainingDay[],
  now: Date = new Date(),
  weeksBack = 12,
  lang: LanguageCode = 'pl',
): LocalWeeklySummary[] {
  const summaries: LocalWeeklySummary[] = [];
  for (let i = 0; i < weeksBack; i += 1) {
    const weekDate = new Date(now);
    weekDate.setDate(weekDate.getDate() - i * 7);
    const { stats, weekStart, weekEnd, hasData } = prepareWeeklyData(weekDate, workouts, stravaActivities, trainingPlan, lang);
    if (hasData) summaries.push({ weekStart, weekEnd, stats });
  }
  return summaries;
}

// --- Prepare weekly data ---

export function prepareWeeklyData(
  weekDate: Date,
  workouts: WorkoutSession[],
  stravaActivities: StravaActivity[],
  trainingPlan: TrainingDay[],
  lang: LanguageCode = 'pl',
): { stats: WeeklySummaryStats; weekStart: string; weekEnd: string; hasData: boolean } {
  const bounds = getWeekBounds(weekDate);
  const weekStart = formatLocalDate(bounds.start);
  const weekEnd = formatLocalDate(bounds.end);

  // Strength workouts
  const completedWorkouts = selectCompletedWorkouts(workouts);
  const weekWorkouts = filterWorkoutsByPeriod(completedWorkouts, bounds);
  const tonnageKg = calculateTonnage(weekWorkouts);

  // PRs
  const allNames = new Map(trainingPlan.flatMap(d => d.exercises.map(e => [e.id, e.name])));
  // Wzbogać o nazwy-snapshoty z samych treningów (ćwiczenia spoza bieżącego planu
  // nie są w trainingPlan i bez tego renderowałyby się jako surowe id, np. "EX-3-1").
  weekWorkouts.forEach(w => w.exercises.forEach(ex => {
    if (ex.name && !allNames.has(ex.exerciseId)) allNames.set(ex.exerciseId, ex.name);
  }));
  // Bug 51: safe parse — rekord z nienaparsowalną datą wypada z porównania
  // zamiast rzucać RangeError w useMemo zakładki Tygodnie.
  const historicalWorkouts = completedWorkouts.filter(w => {
    const d = parseLocalDateSafe(w.date);
    return d !== null && d <= bounds.end;
  });
  const prs: WeeklySummaryStats['prs'] = [];
  weekWorkouts.forEach(w => {
    const detected = detectNewPRs(w, historicalWorkouts.filter(other => isChronologicallyBefore(other, w)), allNames);
    // Z156: nazwy PR-ów lokalizowane u źródła — snapshoty w treningach są kanoniczne PL.
    detected.forEach(pr => prs.push({ exerciseName: localizeExerciseName(pr.exerciseName, lang), type: pr.type, newValue: pr.newValue }));
  });

  // Strava activities this week
  const weekStrava = stravaActivities.filter(a => a.date >= weekStart && a.date <= weekEnd);
  const runKm = weekStrava
    .filter(a => a.type === 'Run' || a.sportType?.includes('Run'))
    .reduce((sum, a) => sum + ((a.distance || 0) / 1000), 0);
  const totalTimeMinutes = weekStrava.reduce((sum, a) => sum + ((a.movingTime || 0) / 60), 0)
    + weekWorkouts.length * 60; // estimate ~60min per strength session

  const stats: WeeklySummaryStats = {
    workoutCount: weekWorkouts.length,
    tonnageKg: Math.round(tonnageKg),
    runKm: Math.round(runKm * 10) / 10,
    totalTimeMinutes: Math.round(totalTimeMinutes),
    prs,
  };

  const hasData = weekWorkouts.length > 0 || weekStrava.length > 0;

  return { stats, weekStart, weekEnd, hasData };
}
