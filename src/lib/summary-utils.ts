import type { WorkoutSession } from '@/types';
import { formatLocalDate, parseLocalDate, parseLocalDateSafe } from '@/lib/utils';

export const getWeekBounds = (date: Date = new Date()): { start: Date; end: Date } => {
  const d = new Date(date);
  const dayOfWeek = d.getDay();
  const daysSinceMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;

  const start = new Date(d);
  start.setDate(d.getDate() - daysSinceMonday);
  start.setHours(0, 0, 0, 0);

  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  end.setHours(23, 59, 59, 999);

  return { start, end };
};

export const getMonthBounds = (date: Date = new Date()): { start: Date; end: Date } => {
  const start = new Date(date.getFullYear(), date.getMonth(), 1);
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999);
  return { start, end };
};

// Tonaż pojedynczej serii (Z106, reguła zapisana testem): zwykłe serie reps x weight;
// czas/asysta NIE wchodzą (fałszowałyby trend sztangowy); ciężar+dystans+czas wchodzi
// jako ciężar x 1 (reps=0, ale przenoszony ciężar jest realną pracą).
// 2026-11-30 (decyzja właściciela): ukończona rozgrzewka WCHODZI do tonażu —
// przeniesiony ciężar to praca. Liczniki serii roboczych, PR i progresja nadal
// rozgrzewkę pomijają.
const setTonnage = (set: WorkoutSession['exercises'][number]['sets'][number]): number => {
  if (!set?.completed) return 0;
  const reps = Number(set.reps) || 0;
  const weight = Number(set.weight) || 0;
  if (reps > 0) return reps * weight;
  if (((set.durationSec ?? 0) > 0 || (set.distanceM ?? 0) > 0) && weight > 0) return weight;
  return 0;
};

/**
 * Ćwiczenia treningu jako TABLICA, zawsze.
 *
 * CRASH 2026-07-20 (build 73): rekord przerwanego szybkiego treningu przyszedł bez
 * pola `exercises`, a pół apki robiło na nim `.reduce` / `.forEach`. Jeden taki
 * rekord wywracał całą stronę przez ErrorBoundary („Coś poszło nie tak"), bo
 * statystyki liczą się w nagłówku obecnym na każdym ekranie.
 *
 * Kształtu danych z Firestore nie kontrolujemy w 100% (przerwany zapis, stara
 * sesja, częściowy sync), więc odczyt musi być odporny — nie wolno zakładać,
 * że pole istnieje.
 */
export const workoutExercises = (w: WorkoutSession | null | undefined): WorkoutSession['exercises'] =>
  Array.isArray(w?.exercises) ? w.exercises : [];

/** Serie ćwiczenia jako TABLICA, zawsze (patrz `workoutExercises`). */
export const exerciseSets = (
  ex: WorkoutSession['exercises'][number] | null | undefined,
): WorkoutSession['exercises'][number]['sets'] => (Array.isArray(ex?.sets) ? ex.sets : []);

export const calculateTonnage = (workouts: WorkoutSession[]): number => {
  return workouts.reduce((total, w) => {
    return total + workoutExercises(w).reduce((exTotal, ex) => {
      return exTotal + exerciseSets(ex).reduce((setTotal, set) => setTotal + setTonnage(set), 0);
    }, 0);
  }, 0);
};

// B-T1: seria robocza = completed && !isWarmup. Jedna definicja dla wszystkich
// konsumentów metryk (Dashboard, Historia, Postępy, streak, ukończenie planu).
export const countWorkoutCompletedWorkingSets = (w: WorkoutSession | null | undefined): number =>
  workoutExercises(w).reduce(
    (sum, ex) => sum + exerciseSets(ex).filter((set) => set?.completed && !set.isWarmup).length,
    0,
  );

// Trening liczy się do streaku i ukończenia planu tylko z >=1 serią roboczą;
// samo odhaczenie rozgrzewki (albo pusty rekord po przerwanym zapisie) nie wystarcza.
// W historii i drafcie taki trening nadal jest widoczny.
export const hasCompletedWorkingSet = (w: WorkoutSession | null | undefined): boolean =>
  workoutExercises(w).some((ex) => exerciseSets(ex).some((set) => set?.completed && !set.isWarmup));

export interface StreakDetails {
  /** Liczba kolejnych zaliczonych tygodni (>=2 treningi). */
  streak: number;
  /** Początki tygodni (YYYY-MM-DD) uratowanych tarczą, od najnowszego. */
  frozenWeeks: string[];
}

// Tarcza serii (streak freeze): tydzień bez 2 treningów nie zeruje serii, jeśli
// poprzednia tarcza była użyta co najmniej FREEZE_SPACING_WEEKS tygodni wcześniej
// (max ~1/miesiąc). Zamrożony tydzień nie powiększa serii, tylko ją chroni.
// Bieżący (trwający) tydzień nigdy nie łamie serii i nie zużywa tarczy.
const FREEZE_SPACING_WEEKS = 4;

export const calculateStreakDetails = (workouts: WorkoutSession[]): StreakDetails => {
  const completedWorkouts = workouts.filter(w => w.completed && hasCompletedWorkingSet(w));
  if (completedWorkouts.length === 0) return { streak: 0, frozenWeeks: [] };

  // Liczba ukończonych treningów per początek tygodnia (poniedziałek, czas lokalny).
  const weekCounts = new Map<string, number>();
  let earliestWeek = '';
  completedWorkouts.forEach(w => {
    const { start } = getWeekBounds(parseLocalDate(w.date));
    const key = formatLocalDate(start);
    weekCounts.set(key, (weekCounts.get(key) || 0) + 1);
    if (!earliestWeek || key < earliestWeek) earliestWeek = key;
  });

  const { start: currentWeekStart } = getWeekBounds(new Date());
  const weekStartAt = (weeksBack: number): string => {
    const d = new Date(currentWeekStart);
    d.setDate(d.getDate() - weeksBack * 7);
    return formatLocalDate(d);
  };
  const weekQualifies = (key: string) => (weekCounts.get(key) || 0) >= 2;

  let streak = 0;
  const frozenWeeks: string[] = [];
  let lastFreezeIndex: number | null = null;

  for (let i = 0; ; i++) {
    const key = weekStartAt(i);
    if (key < earliestWeek) break;
    if (weekQualifies(key)) {
      streak += 1;
      continue;
    }
    // Bieżący tydzień w toku: ani nie łamie serii, ani nie zużywa tarczy.
    if (i === 0) continue;
    // Tarcza tylko gdy chroni realną kontynuację (starszy tydzień zaliczony)
    // i poprzednia była użyta >= FREEZE_SPACING_WEEKS tygodni temu.
    const freezeAvailable = lastFreezeIndex === null || i - lastFreezeIndex >= FREEZE_SPACING_WEEKS;
    if (freezeAvailable && weekQualifies(weekStartAt(i + 1))) {
      frozenWeeks.push(key);
      lastFreezeIndex = i;
      continue;
    }
    break;
  }

  return { streak, frozenWeeks };
};

// Fala 2 (Profil): streak z samych dat agregatu all-time. Agregat zlicza
// wyłącznie treningi po finalnej walidacji (>=1 seria robocza), więc syntetyczna
// seria robocza odtwarza kontrakt hasCompletedWorkingSet bez pełnych sesji.
export const streakDetailsFromDates = (dates: readonly string[]): StreakDetails =>
  calculateStreakDetails(dates.map((date, i) => ({
    id: `agg-${i}`,
    userId: '',
    dayId: '',
    date,
    completed: true,
    exercises: [{ exerciseId: 'aggregate', sets: [{ reps: 1, weight: 0, completed: true }] }],
  })));

export const calculateStreak = (workouts: WorkoutSession[]): number =>
  calculateStreakDetails(workouts).streak;

export const calculateLongestStreak = (workouts: WorkoutSession[]): number => {
  const completedWorkouts = workouts.filter(w => w.completed && hasCompletedWorkingSet(w));
  if (completedWorkouts.length === 0) return 0;

  // Build a set of week-start dates that have ≥2 completed workouts
  const weekCounts = new Map<string, number>();
  completedWorkouts.forEach(w => {
    const d = parseLocalDate(w.date);
    const { start } = getWeekBounds(d);
    const key = formatLocalDate(start);
    weekCounts.set(key, (weekCounts.get(key) || 0) + 1);
  });

  // Only keep weeks with ≥2 workouts
  const qualifyingWeeks = new Set<string>();
  weekCounts.forEach((count, key) => {
    if (count >= 2) qualifyingWeeks.add(key);
  });

  if (qualifyingWeeks.size === 0) return 0;

  // Sort weeks ascending
  const sortedWeeks = Array.from(qualifyingWeeks).sort();

  let longest = 1;
  let current = 1;

  for (let i = 1; i < sortedWeeks.length; i++) {
    const prev = parseLocalDate(sortedWeeks[i - 1]);
    const curr = parseLocalDate(sortedWeeks[i]);
    const diffDays = (curr.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24);

    if (Math.abs(diffDays - 7) < 1) {
      current++;
      longest = Math.max(longest, current);
    } else {
      current = 1;
    }
  }

  return longest;
};

export const filterWorkoutsByPeriod = (
  workouts: WorkoutSession[],
  bounds: { start: Date; end: Date },
): WorkoutSession[] => {
  return workouts.filter(w => {
    if (!w.completed) return false;
    // Bug 51 (zasada 11): data o poprawnym kształcie, ale semantycznie niemożliwa
    // ('2026-02-30' przechodzi regex sanitizeWorkoutDoc) nie może rzucać w agregacji
    // — rekord nienaparsowalny jest pomijany zamiast kłaść całą zakładkę.
    const d = parseLocalDateSafe(w.date);
    return d !== null && d >= bounds.start && d <= bounds.end;
  });
};
