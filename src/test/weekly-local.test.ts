import { describe, expect, it } from 'vitest';
import type { WorkoutSession } from '@/types';
import { buildLocalWeeklySummaries } from '@/lib/weekly-summary';

const session = (id: string, date: string, weight: number): WorkoutSession => ({
  id,
  userId: 'u1',
  dayId: 'day-1',
  date,
  completed: true,
  exercises: [{
    exerciseId: 'ex-1-1',
    name: 'Wyciskanie sztangi na ławce płaskiej',
    sets: [{ reps: 10, weight, completed: true }],
  }],
});

describe('buildLocalWeeklySummaries (Z78)', () => {
  // now = środa 2026-07-01; tygodnie: 2026-06-29 (bieżący), 2026-06-22, 2026-06-15...
  const now = new Date('2026-07-01T12:00:00');

  it('liczy tygodnie lokalnie z workouts: tonaż, liczba treningów, PR', () => {
    const workouts = [
      session('w1', '2026-06-23', 60),  // tydzień 2026-06-22
      session('w2', '2026-06-25', 60),  // tydzień 2026-06-22
      session('w3', '2026-06-30', 80),  // tydzień 2026-06-29 — nowy PR ciężaru
    ];
    const summaries = buildLocalWeeklySummaries(workouts, [], [], now);

    expect(summaries).toHaveLength(2);
    // Najnowszy tydzień pierwszy.
    expect(summaries[0].weekStart).toBe('2026-06-29');
    expect(summaries[0].stats.workoutCount).toBe(1);
    expect(summaries[0].stats.tonnageKg).toBe(800);
    expect(summaries[0].stats.prs.length).toBeGreaterThan(0);
    expect(summaries[1].weekStart).toBe('2026-06-22');
    expect(summaries[1].stats.workoutCount).toBe(2);
    expect(summaries[1].stats.tonnageKg).toBe(1200);
  });

  it('tygodnie bez danych są pomijane', () => {
    const summaries = buildLocalWeeklySummaries([session('w1', '2026-04-15', 60)], [], [], now, 12);
    expect(summaries).toHaveLength(1);
    expect(summaries[0].weekStart).toBe('2026-04-13');
  });

  it('puste dane → []', () => {
    expect(buildLocalWeeklySummaries([], [], [], now)).toEqual([]);
  });

  // Bug 51 (zasada 11): rekord z datą o poprawnym KSZTAŁCIE, ale semantycznie
  // niemożliwą ('2026-02-30' — przechodzi regex sanitizeWorkoutDoc, np. import CSV
  // z ręcznie edytowanym plikiem) nie ma prawa położyć całej zakładki Tygodnie
  // (throwing parseLocalDate w filterWorkoutsByPeriod i filtrze historii PR).
  it('bug 51: data semantycznie niemożliwa nie rzuca — rekord jest pomijany', () => {
    const workouts = [
      session('bad', '2026-02-30', 999),
      session('w1', '2026-06-23', 60),
    ];

    expect(() => buildLocalWeeklySummaries(workouts, [], [], now)).not.toThrow();
    const summaries = buildLocalWeeklySummaries(workouts, [], [], now);
    expect(summaries).toHaveLength(1);
    expect(summaries[0].weekStart).toBe('2026-06-22');
    expect(summaries[0].stats.workoutCount).toBe(1);
    expect(summaries[0].stats.tonnageKg).toBe(600);
  });

  // Z156: PR-y w trybie EN dostają nazwę EN (snapshoty w treningach są kanoniczne PL).
  it('lang=en lokalizuje nazwy ćwiczeń w PR-ach', () => {
    const workouts = [session('w1', '2026-06-23', 60), session('w2', '2026-06-30', 80)];

    const summaries = buildLocalWeeklySummaries(workouts, [], [], now, 12, 'en');

    expect(summaries[0].stats.prs.length).toBeGreaterThan(0);
    expect(summaries[0].stats.prs[0].exerciseName).toBe('Barbell Bench Press');
  });

  it('bez lang (default pl) nazwy PR zostają kanoniczne', () => {
    const workouts = [session('w1', '2026-06-23', 60), session('w2', '2026-06-30', 80)];

    const summaries = buildLocalWeeklySummaries(workouts, [], [], now);

    expect(summaries[0].stats.prs[0].exerciseName).toBe('Wyciskanie sztangi na ławce płaskiej');
  });

  it('kanonicznie odrzuca puste/warmup-only, deduplikuje sync i zachowuje dwa szybkie treningi jednego dnia', () => {
    const remote = session('workout-u1-day-1-2026-06-30', '2026-06-30', 80);
    const warmupOnly: WorkoutSession = {
      ...session('warmup-only', '2026-06-30', 20),
      exercises: [{ exerciseId: 'ex-1-1', sets: [{ reps: 10, weight: 20, completed: true, isWarmup: true }] }],
    };
    const empty = { ...session('empty', '2026-06-30', 0), exercises: [] };
    const summaries = buildLocalWeeklySummaries([
      { ...remote, id: `local-${remote.id}` },
      remote,
      warmupOnly,
      empty,
      { ...session('quick-a', '2026-06-30', 40), dayId: 'quick-a' },
      { ...session('quick-b', '2026-06-30', 50), dayId: 'quick-b' },
    ], [], [], now);

    expect(summaries[0].stats.workoutCount).toBe(3);
    expect(summaries[0].stats.tonnageKg).toBe(1700);
    expect(summaries[0].stats.totalTimeMinutes).toBe(180);
  });
});

it('powtórka starego ciężaru po rekordzie w tym samym tygodniu nie daje drugiego PR', () => {
  const workouts = [
    session('a', '2026-06-22', 70), session('b', '2026-06-29', 90), session('c', '2026-06-30', 80),
  ];
  workouts[2].exercises[0].exerciseId = 'different-plan';
  const [week] = buildLocalWeeklySummaries(workouts, [], [], new Date('2026-07-01T12:00:00'));
  expect(week.stats.prs.map(pr => pr.newValue)).toEqual([90]);
});
