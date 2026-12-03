// Incydent 2026-07-20 (konto admina): po szybkim treningu powrót do treningu z planu
// pokazywał TYLKO 1 ćwiczenie — dzień był odtwarzany WYŁĄCZNIE z kluczy draftu, więc
// ćwiczenia, których user jeszcze nie dotknął, znikały z ekranu (i z treningu).
import { describe, it, expect } from 'vitest';
import { buildDayFromDraft } from '@/lib/workout-day-view';
import type { TrainingDay } from '@/data/trainingPlan';
import type { SetData } from '@/types';

const planDay: TrainingDay = {
  id: 'day-1',
  dayName: 'Poniedziałek',
  weekday: 'monday',
  focus: 'Góra A',
  exercises: [
    { id: 'tpl-ex-29', name: 'Wyciskanie sztangi na skosie', sets: '4 x 6-8', instructions: [{ title: 'T', content: 'C' }] },
    { id: 'tpl-ex-30', name: 'Wiosłowanie sztangą', sets: '4 x 6-8', instructions: [] },
    { id: 'tpl-ex-31', name: 'Wyciskanie hantli nad głowę', sets: '3 x 8-10', instructions: [] },
  ],
};

const sets = (n: number): SetData[] =>
  Array.from({ length: n }, () => ({ reps: 8, weight: 60, completed: true }));

describe('buildDayFromDraft — dzień planu (regresja incydentu 2026-07-20)', () => {
  it('draft z JEDNYM ćwiczeniem NIE kasuje pozostałych ćwiczeń planu', () => {
    const day = buildDayFromDraft(planDay, {
      dayId: 'day-1',
      exerciseSets: { 'tpl-ex-29': sets(3) },
    });
    expect(day.exercises.map((e) => e.id)).toEqual(['tpl-ex-29', 'tpl-ex-30', 'tpl-ex-31']);
  });

  it('kolejność planu zachowana nawet gdy draft ma ćwiczenia w innej kolejności', () => {
    const day = buildDayFromDraft(planDay, {
      dayId: 'day-1',
      exerciseSets: { 'tpl-ex-31': sets(3), 'tpl-ex-29': sets(3) },
    });
    expect(day.exercises.map((e) => e.id)).toEqual(['tpl-ex-29', 'tpl-ex-30', 'tpl-ex-31']);
  });

  it('ćwiczenie dotknięte w drafcie zachowuje preskrypcję planu niezależnie od faktycznej liczby serii', () => {
    const withWarmup: SetData[] = [
      { reps: 12, weight: 20, completed: true, isWarmup: true },
      ...sets(3),
    ];
    const day = buildDayFromDraft(planDay, { dayId: 'day-1', exerciseSets: { 'tpl-ex-29': withWarmup } });
    expect(day.exercises[0].sets).toBe('4 x 6-8');
    expect(withWarmup.filter((set) => !set.isWarmup)).toHaveLength(3);
    // Nietknięte zostaje z etykietą z planu.
    expect(day.exercises[1].sets).toBe('4 x 6-8');
  });

  it('ćwiczenia spoza planu (dodane w locie / swap) dochodzą NA KOŃCU z nazwą z draftu', () => {
    const day = buildDayFromDraft(planDay, {
      dayId: 'day-1',
      exerciseSets: { 'tpl-ex-29': sets(3), 'adhoc-ex-plank': sets(2) },
      exerciseNames: { 'adhoc-ex-plank': 'Plank' },
    });
    expect(day.exercises.map((e) => e.id)).toEqual(['tpl-ex-29', 'tpl-ex-30', 'tpl-ex-31', 'adhoc-ex-plank']);
    expect(day.exercises[3].name).toBe('Plank');
  });

  it('instrukcje i nazwa z planu zachowane dla ćwiczeń planu', () => {
    const day = buildDayFromDraft(planDay, { dayId: 'day-1', exerciseSets: { 'tpl-ex-29': sets(3) } });
    expect(day.exercises[0].name).toBe('Wyciskanie sztangi na skosie');
    expect(day.exercises[0].instructions).toHaveLength(1);
  });

  it('nazwa z draftu wygrywa dla ćwiczenia planu (swap "tylko dziś")', () => {
    const day = buildDayFromDraft(planDay, {
      dayId: 'day-1',
      exerciseSets: { 'tpl-ex-30': sets(3) },
      exerciseNames: { 'tpl-ex-30': 'Wiosłowanie hantlem' },
    });
    expect(day.exercises[1].name).toBe('Wiosłowanie hantlem');
  });

  it('superseria: zamiana „tylko dziś” zostaje w superserii na miejscu zamienianego ćwiczenia', () => {
    const supersetDay: TrainingDay = {
      ...planDay,
      exercises: planDay.exercises.map((exercise, index) => (index < 2
        ? { ...exercise, isSuperset: true, supersetGroup: '1' }
        : exercise)),
    };
    const day = buildDayFromDraft(supersetDay, {
      dayId: 'day-1',
      exerciseSets: { 'tpl-ex-29': sets(3), 'tpl-ex-30__swap-wioslowanie-hantlem': sets(3) },
      exerciseNames: { 'tpl-ex-30__swap-wioslowanie-hantlem': 'Wiosłowanie hantlem' },
    });
    expect(day.exercises.map((e) => e.supersetGroup ?? '-')).toEqual(['1', '1', '-']);
    expect(day.exercises[1].isSuperset).toBe(true);
    expect('isSuperset' in day.exercises[2]).toBe(false);
  });

  it('Z185: klucz swapu "tylko dziś" ZASTĘPUJE kartę planu zamiast tworzyć drugą (restart sesji)', () => {
    const day = buildDayFromDraft(planDay, {
      dayId: 'day-1',
      exerciseSets: { 'tpl-ex-29': sets(3), 'tpl-ex-30__swap-wioslowanie-hantlem': sets(3) },
      exerciseNames: { 'tpl-ex-30__swap-wioslowanie-hantlem': 'Wiosłowanie hantlem' },
    });
    // Jedna karta na pozycji planowej tpl-ex-30 — z tożsamością swapu, zero extras.
    expect(day.exercises.map((e) => e.id)).toEqual([
      'tpl-ex-29',
      'tpl-ex-30__swap-wioslowanie-hantlem',
      'tpl-ex-31',
    ]);
    expect(day.exercises[1].name).toBe('Wiosłowanie hantlem');
    expect(day.exercises[1].sets).toBe('3 serii');
  });

  it('Z185 niezmiennik: gdy draft ANORMALNIE ma oba klucze (plan + swap), nic nie znika z widoku', () => {
    const day = buildDayFromDraft(planDay, {
      dayId: 'day-1',
      exerciseSets: { 'tpl-ex-30': sets(2), 'tpl-ex-30__swap-wioslowanie-hantlem': sets(3) },
      exerciseNames: { 'tpl-ex-30__swap-wioslowanie-hantlem': 'Wiosłowanie hantlem' },
    });
    // Reprezentacja bez utraty edycji: karta planu zostaje, swap jako extras.
    expect(day.exercises.map((e) => e.id)).toEqual([
      'tpl-ex-29',
      'tpl-ex-30',
      'tpl-ex-31',
      'tpl-ex-30__swap-wioslowanie-hantlem',
    ]);
  });
});

describe('buildDayFromDraft — szybki trening (bez dnia planu)', () => {
  it('bez baseDay renderuje wyłącznie ćwiczenia z draftu, w kolejności draftu', () => {
    const day = buildDayFromDraft(undefined, {
      dayId: 'adhoc-2026-07-20-1',
      dayName: 'Szybki trening',
      exerciseSets: { 'adhoc-ex-a': sets(2), 'adhoc-ex-b': sets(1) },
      exerciseNames: { 'adhoc-ex-a': 'A', 'adhoc-ex-b': 'B' },
    });
    expect(day.exercises.map((e) => e.id)).toEqual(['adhoc-ex-a', 'adhoc-ex-b']);
    expect(day.dayName).toBe('Szybki trening');
  });

  it('pusty szybki trening => dzień bez ćwiczeń, bez wywrotki', () => {
    const day = buildDayFromDraft(undefined, { dayId: 'adhoc-1', exerciseSets: {} });
    expect(day.exercises).toEqual([]);
  });
});

import { hasAnyCompletedSet, workoutScrollStorageKey } from '@/lib/workout-day-view';

describe('hasAnyCompletedSet — blokada zapisu pustego treningu (regresja 2026-07-20)', () => {
  it('brak ćwiczeń => false', () => {
    expect(hasAnyCompletedSet({})).toBe(false);
  });

  it('serie bez odhaczenia => false (sam pre-fill to nie trening)', () => {
    expect(hasAnyCompletedSet({ a: [{ reps: 8, weight: 60, completed: false }] })).toBe(false);
  });

  it('jedna odhaczona seria => true', () => {
    expect(hasAnyCompletedSet({ a: [{ reps: 8, weight: 60, completed: true }] })).toBe(true);
  });

  it('legacy/corrupt: completed=true bez żadnego wyniku nadal jest pustym treningiem', () => {
    expect(hasAnyCompletedSet({
      a: [{ reps: 0, weight: 0, completed: true }],
    })).toBe(false);
  });

  it('legacy/corrupt: sama waga albo sama asysta bez ruchu nadal są pustym treningiem', () => {
    expect(hasAnyCompletedSet({
      a: [{ reps: 0, weight: 100, completed: true }],
    })).toBe(false);
    expect(hasAnyCompletedSet({
      a: [{ reps: 0, weight: 0, assistWeight: 30, completed: true }],
    })).toBe(false);
  });

  it('prawidłowy wynik reps-only, czasowy albo dystansowy przechodzi', () => {
    expect(hasAnyCompletedSet({ a: [{ reps: 10, weight: 0, completed: true }] })).toBe(true);
    expect(hasAnyCompletedSet({ a: [{ reps: 0, weight: 0, durationSec: 45, completed: true }] })).toBe(true);
    expect(hasAnyCompletedSet({ a: [{ reps: 0, weight: 0, distanceM: 100, completed: true }] })).toBe(true);
  });

  it('sama rozgrzewka nie finalizuje treningu i nie tworzy rozjazdu Historia ↔ licznik', () => {
    expect(hasAnyCompletedSet({ a: [{ reps: 12, weight: 20, completed: true, isWarmup: true }] })).toBe(false);
  });
});

describe('workoutScrollStorageKey — izolacja sesji tego samego dnia', () => {
  it('jest stabilny przez promocję sessionId, ale różny dla planu i quick workout', () => {
    expect(workoutScrollStorageKey('u1', 'day-1', '2026-09-03'))
      .toBe('workout-scroll:u1:day-1:2026-09-03');
    expect(workoutScrollStorageKey('u1', 'day-1', '2026-09-03'))
      .not.toBe(workoutScrollStorageKey('u1', 'adhoc-123', '2026-09-03'));
  });
});

import { seedSetsFromSession } from '@/lib/workout-day-view';

// Bug 5 (X30): mapper seedujacy stan widoku z sesji Firestore enumerowal tylko
// reps/weight/completed/isWarmup — pola serii Z105 (durationSec, distanceM,
// assistWeight, updatedAt, updatedEventId) ginely przy powrocie do sesji.
describe('seedSetsFromSession — pelny ksztalt serii Z105 przezywa seed widoku', () => {
  it('przenosi pola opcjonalne Z105 i LWW bez zmian', () => {
    const seeded = seedSetsFromSession([{
      reps: 1, weight: 0, completed: true,
      durationSec: 60, distanceM: 50, assistWeight: 30,
      updatedAt: 1700000000000, updatedEventId: 'evt-1',
    }]);
    expect(seeded).toEqual([{
      reps: 1, weight: 0, completed: true,
      durationSec: 60, distanceM: 50, assistWeight: 30,
      updatedAt: 1700000000000, updatedEventId: 'evt-1',
    }]);
  });

  it('niezmiennik starego przeplywu: braki reps/weight/completed dostaja defaulty', () => {
    const seeded = seedSetsFromSession([
      { completed: true } as unknown as SetData,
      { reps: 5, weight: 80, completed: true, isWarmup: true },
    ]);
    expect(seeded[0]).toEqual({ reps: 0, weight: 0, completed: true });
    expect(seeded[1]).toEqual({ reps: 5, weight: 80, completed: true, isWarmup: true });
  });

  it('zwraca nowe obiekty (mutacja stanu widoku nie dotyka danych sesji)', () => {
    const source: SetData[] = [{ reps: 5, weight: 80, completed: false }];
    const seeded = seedSetsFromSession(source);
    expect(seeded[0]).not.toBe(source[0]);
  });
});

import { autoCompleteFilledSets, plSetsPluralForm } from '@/lib/workout-day-view';

// WP-D (X37): przy "Zakończ" serie robocze z kompletem danych, ale bez odhaczenia,
// odhaczają się same (Hevy pomija je po cichu; my liczymy i mówimy ile).
describe('autoCompleteFilledSets: auto-odhaczanie serii z danymi przy Zakończ', () => {
  const weightReps = () => 'weight_reps' as const;

  it('weight_reps: seria z wagą i powtórzeniami dostaje completed, pusta zostaje pusta', () => {
    const result = autoCompleteFilledSets({
      a: [
        { reps: 8, weight: 60, completed: true },
        { reps: 8, weight: 60, completed: false },
        { reps: 0, weight: 60, completed: false },
        { reps: 0, weight: 0, completed: false },
      ],
    }, weightReps);
    expect(result.autoCompleted).toBe(1);
    expect(result.changedExerciseIds).toEqual(['a']);
    expect(result.exerciseSets.a.map((s) => s.completed)).toEqual([true, true, false, false]);
  });

  it('weight_reps: same powtórzenia bez wagi to NIE komplet danych', () => {
    const result = autoCompleteFilledSets({ a: [{ reps: 8, weight: 0, completed: false }] }, weightReps);
    expect(result.autoCompleted).toBe(0);
    expect(result.changedExerciseIds).toEqual([]);
  });

  it('bodyweight_reps: powtórzenia bez wagi wystarczą', () => {
    const result = autoCompleteFilledSets(
      { pullups: [{ reps: 10, weight: 0, completed: false }, { reps: 0, weight: 0, completed: false }] },
      () => 'bodyweight_reps',
    );
    expect(result.autoCompleted).toBe(1);
    expect(result.exerciseSets.pullups.map((s) => s.completed)).toEqual([true, false]);
  });

  it('assisted_bodyweight: powtórzenia wystarczą (asysta opcjonalna)', () => {
    const result = autoCompleteFilledSets(
      { dips: [{ reps: 8, weight: 0, completed: false, assistWeight: 20 }, { reps: 0, weight: 0, completed: false, assistWeight: 20 }] },
      () => 'assisted_bodyweight',
    );
    expect(result.exerciseSets.dips.map((s) => s.completed)).toEqual([true, false]);
  });

  it('duration: czas > 0 odhacza, brak czasu nie', () => {
    const result = autoCompleteFilledSets(
      { plank: [{ reps: 0, weight: 0, completed: false, durationSec: 45 }, { reps: 0, weight: 0, completed: false, durationSec: 0 }] },
      () => 'duration',
    );
    expect(result.autoCompleted).toBe(1);
    expect(result.exerciseSets.plank.map((s) => s.completed)).toEqual([true, false]);
  });

  it('weight_distance_duration: dystans albo czas odhacza, sama waga nie', () => {
    const result = autoCompleteFilledSets(
      {
        farmer: [
          { reps: 0, weight: 24, completed: false, distanceM: 40 },
          { reps: 0, weight: 24, completed: false, durationSec: 30 },
          { reps: 0, weight: 24, completed: false },
        ],
      },
      () => 'weight_distance_duration',
    );
    expect(result.autoCompleted).toBe(2);
    expect(result.exerciseSets.farmer.map((s) => s.completed)).toEqual([true, true, false]);
  });

  it('rozgrzewka NIETKNIĘTA nawet z kompletem danych', () => {
    const result = autoCompleteFilledSets(
      { a: [{ reps: 10, weight: 20, completed: false, isWarmup: true }, { reps: 8, weight: 60, completed: false }] },
      weightReps,
    );
    expect(result.autoCompleted).toBe(1);
    expect(result.exerciseSets.a[0]).toEqual({ reps: 10, weight: 20, completed: false, isWarmup: true });
    expect(result.exerciseSets.a[1].completed).toBe(true);
  });

  it('niezmiennik: nic nie zmienia => te same referencje tablic, zero zmienionych ćwiczeń', () => {
    const untouched: SetData[] = [{ reps: 0, weight: 0, completed: false }, { reps: 8, weight: 60, completed: true }];
    const result = autoCompleteFilledSets({ a: untouched }, weightReps);
    expect(result.autoCompleted).toBe(0);
    expect(result.changedExerciseIds).toEqual([]);
    expect(result.exerciseSets.a).toBe(untouched);
  });

  it('nie mutuje wejścia i przenosi pola serii bez zmian (durationSec, updatedAt)', () => {
    const source: SetData[] = [{ reps: 8, weight: 60, completed: false, durationSec: 12, updatedAt: 5 }];
    const result = autoCompleteFilledSets({ a: source }, weightReps);
    expect(source[0].completed).toBe(false);
    expect(result.exerciseSets.a[0]).toEqual({ reps: 8, weight: 60, completed: true, durationSec: 12, updatedAt: 5 });
  });

  it('resolver trackingu dostaje id ćwiczenia (różne typy w jednej sesji)', () => {
    const result = autoCompleteFilledSets(
      {
        bench: [{ reps: 8, weight: 0, completed: false }],
        plank: [{ reps: 0, weight: 0, completed: false, durationSec: 30 }],
      },
      (id) => (id === 'plank' ? 'duration' : 'weight_reps'),
    );
    expect(result.changedExerciseIds).toEqual(['plank']);
    expect(result.autoCompleted).toBe(1);
  });
});

describe('plSetsPluralForm: forma liczebnika do toastu "Odhaczono N serii"', () => {
  it('1 => one, 2-4 => few, 5-21 => many, 22-24 => few, 25 => many', () => {
    expect(plSetsPluralForm(1)).toBe('one');
    expect(plSetsPluralForm(2)).toBe('few');
    expect(plSetsPluralForm(4)).toBe('few');
    expect(plSetsPluralForm(5)).toBe('many');
    expect(plSetsPluralForm(12)).toBe('many');
    expect(plSetsPluralForm(21)).toBe('many');
    expect(plSetsPluralForm(22)).toBe('few');
    expect(plSetsPluralForm(25)).toBe('many');
  });
});

import { orderDraftExerciseIds } from '@/lib/workout-day-view';

// F4 (2026-09-29, sesja właściciela 28.09): zamiana ćwiczenia w trakcie treningu
// lądowała NA KOŃCU listy (i historii) ze starą nazwą. Niezmiennik: lista dnia
// z planu kompletna, zamiana ZASTĘPUJE na tej samej pozycji, sesja tylko dokłada.
describe('F4: zamiana ćwiczenia w trakcie treningu, ta sama pozycja', () => {
  const sixDay: TrainingDay = {
    id: 'd1',
    dayName: 'Poniedziałek',
    weekday: 'monday',
    focus: 'Góra',
    exercises: [1, 2, 3, 4, 5, 6].map((n) => ({
      id: `tpl-ex-1${n}`,
      name: `Ćwiczenie ${n}`,
      sets: '3 x 8-10',
      instructions: [],
    })),
  };
  const open = (n: number): SetData[] =>
    Array.from({ length: n }, () => ({ reps: 8, weight: 40, completed: false }));
  const prefilledAll = (): Record<string, SetData[]> =>
    Object.fromEntries(sixDay.exercises.map((exercise) => [exercise.id, open(3)]));
  const planWith = (index: number, id: string, name: string): TrainingDay => ({
    ...sixDay,
    exercises: sixDay.exercises.map((exercise, i) => (i === index ? { ...exercise, id, name } : exercise)),
  });
  const withoutOld = (): Record<string, SetData[]> => {
    const all = prefilledAll();
    delete all['tpl-ex-13'];
    return all;
  };

  it('"tylko dziś": 6 ćwiczeń, nowe na pozycji 3, bez starego id', () => {
    const swapKey = 'tpl-ex-13__swap-wioslowanie-hantlem';
    const day = buildDayFromDraft(sixDay, {
      dayId: 'd1',
      exerciseSets: { ...withoutOld(), [swapKey]: open(3) },
      exerciseNames: { [swapKey]: 'Wiosłowanie hantlem' },
      sessionSwaps: { 'tpl-ex-13': { id: swapKey, name: 'Wiosłowanie hantlem', sets: '3 x 8-10' } },
    });
    const ids = day.exercises.map((e) => e.id);
    expect(ids).toHaveLength(6);
    expect(ids[2]).toBe(swapKey);
    expect(ids).not.toContain('tpl-ex-13');
    expect(day.exercises[2].name).toBe('Wiosłowanie hantlem');
  });

  it('"Na stałe" po aktualizacji planu: 6 ćwiczeń, nowe na pozycji 3, bez starego id', () => {
    const newId = 'tpl-ex-13__swap-wioslowanie-hantlem';
    const plan = planWith(2, newId, 'Wiosłowanie hantlem');
    const day = buildDayFromDraft(plan, {
      dayId: 'd1',
      exerciseSets: { ...withoutOld(), [newId]: open(3) },
      sessionSwaps: { 'tpl-ex-13': { id: newId, name: 'Wiosłowanie hantlem', sets: '3 x 8-10' } },
    });
    const ids = day.exercises.map((e) => e.id);
    expect(ids).toEqual(plan.exercises.map((e) => e.id));
    expect(ids).not.toContain('tpl-ex-13');
  });

  it('"Na stałe" zanim dojdzie snapshot planu (plan jeszcze stary): nowe już na pozycji 3', () => {
    const newId = 'tpl-ex-13__swap-wioslowanie-hantlem';
    const day = buildDayFromDraft(sixDay, {
      dayId: 'd1',
      exerciseSets: { ...withoutOld(), [newId]: open(3) },
      sessionSwaps: { 'tpl-ex-13': { id: newId, name: 'Wiosłowanie hantlem', sets: '3 x 8-10' } },
    });
    expect(day.exercises.map((e) => e.id)[2]).toBe(newId);
    expect(day.exercises).toHaveLength(6);
  });

  it('sesja w toku ze starego buildu (odwrotne dopasowanie): stary klucz X przy X__swap-* w planie, nie na końcu', () => {
    // Stan z produkcji 28.09: plan ma już zamianę, draft trzyma stary klucz
    // (sprzed zamiany) i nowe ćwiczenie dopisane na końcu kluczy.
    const newId = 'tpl-ex-13__swap-wioslowanie-hantlem';
    const plan = planWith(2, newId, 'Wiosłowanie hantlem');
    const day = buildDayFromDraft(plan, {
      dayId: 'd1',
      exerciseSets: { ...prefilledAll(), [newId]: open(3) },
      exerciseNames: { 'tpl-ex-13': 'Ćwiczenie 3' },
    });
    const ids = day.exercises.map((e) => e.id);
    expect(ids.slice(0, 2)).toEqual(['tpl-ex-11', 'tpl-ex-12']);
    expect(ids.slice(2, 4)).toEqual(['tpl-ex-13', newId]);
    expect(ids.slice(4)).toEqual(['tpl-ex-14', 'tpl-ex-15', 'tpl-ex-16']);
  });

  it('stare z odhaczonymi seriami NIE ginie ("tylko dziś"): osobna karta tuż przed nowym', () => {
    const swapKey = 'tpl-ex-13__swap-wioslowanie-hantlem';
    const day = buildDayFromDraft(sixDay, {
      dayId: 'd1',
      exerciseSets: { ...prefilledAll(), 'tpl-ex-13': sets(2), [swapKey]: open(3) },
      exerciseNames: { [swapKey]: 'Wiosłowanie hantlem' },
      sessionSwaps: { 'tpl-ex-13': { id: swapKey, name: 'Wiosłowanie hantlem', sets: '3 x 8-10' } },
    });
    expect(day.exercises.map((e) => e.id)).toEqual([
      'tpl-ex-11', 'tpl-ex-12', 'tpl-ex-13', swapKey, 'tpl-ex-14', 'tpl-ex-15', 'tpl-ex-16',
    ]);
  });

  it('stare z odhaczonymi seriami NIE ginie ("Na stałe"): karta starego przed nowym, z nazwą z draftu', () => {
    const newId = 'tpl-ex-13__swap-wioslowanie-hantlem';
    const plan = planWith(2, newId, 'Wiosłowanie hantlem');
    const day = buildDayFromDraft(plan, {
      dayId: 'd1',
      exerciseSets: { ...prefilledAll(), 'tpl-ex-13': sets(2), [newId]: open(3) },
      exerciseNames: { 'tpl-ex-13': 'Ćwiczenie 3' },
      sessionSwaps: { 'tpl-ex-13': { id: newId, name: 'Wiosłowanie hantlem', sets: '3 x 8-10' } },
    });
    expect(day.exercises.map((e) => e.id).slice(2, 4)).toEqual(['tpl-ex-13', newId]);
    expect(day.exercises[2].name).toBe('Ćwiczenie 3');
    expect(day.exercises).toHaveLength(7);
  });

  it('podwójny swap X__swap-a__swap-b: jedna karta na pozycji 3 (dziś, na planie po zamianie na stałe)', () => {
    const planA = planWith(2, 'tpl-ex-13__swap-a', 'A');
    const keyB = 'tpl-ex-13__swap-a__swap-b';
    const day = buildDayFromDraft(planA, {
      dayId: 'd1',
      exerciseSets: { ...withoutOld(), [keyB]: open(3) },
      exerciseNames: { [keyB]: 'B' },
      sessionSwaps: { 'tpl-ex-13__swap-a': { id: keyB, name: 'B', sets: '3 x 8-10' } },
    });
    expect(day.exercises.map((e) => e.id)[2]).toBe(keyB);
    expect(day.exercises).toHaveLength(6);
  });

  it('podwójny swap: plan X__swap-a__swap-b, draft ze starym X (dwie zamiany na stałe), X obok, nie na końcu', () => {
    const planB = planWith(2, 'tpl-ex-13__swap-a__swap-b', 'B');
    const ids = buildDayFromDraft(planB, {
      dayId: 'd1',
      exerciseSets: { ...prefilledAll(), 'tpl-ex-13__swap-a__swap-b': open(3) },
    }).exercises.map((e) => e.id);
    expect(ids.indexOf('tpl-ex-13')).toBe(2);
    expect(ids.indexOf('tpl-ex-13__swap-a__swap-b')).toBe(3);
  });

  it('podwójny swap "tylko dziś" z odhaczonymi seriami: łańcuch X, a, b w miejscu X', () => {
    const keyA = 'tpl-ex-13__swap-a';
    const keyB = 'tpl-ex-13__swap-a__swap-b';
    const ids = buildDayFromDraft(sixDay, {
      dayId: 'd1',
      exerciseSets: { ...prefilledAll(), 'tpl-ex-13': sets(1), [keyA]: sets(1), [keyB]: open(3) },
      sessionSwaps: {
        'tpl-ex-13': { id: keyA, name: 'A', sets: '3 x 8-10' },
        [keyA]: { id: keyB, name: 'B', sets: '3 x 8-10' },
      },
    }).exercises.map((e) => e.id);
    expect(ids.slice(2, 5)).toEqual(['tpl-ex-13', keyA, keyB]);
    expect(ids).toHaveLength(8);
  });

  it('extras (dodane w locie) nadal na końcu, po zamianach', () => {
    const swapKey = 'tpl-ex-13__swap-x';
    const ids = buildDayFromDraft(sixDay, {
      dayId: 'd1',
      exerciseSets: { 'adhoc-ex-plank': open(2), ...withoutOld(), [swapKey]: open(3) },
      sessionSwaps: { 'tpl-ex-13': { id: swapKey, name: 'X', sets: '3 x 8-10' } },
    }).exercises.map((e) => e.id);
    expect(ids[2]).toBe(swapKey);
    expect(ids[ids.length - 1]).toBe('adhoc-ex-plank');
  });

  it('orderDraftExerciseIds: kolejność kluczy draftu = kolejność kart dnia (tylko klucze obecne w drafcie)', () => {
    const swapKey = 'tpl-ex-13__swap-x';
    const draftKeys = Object.keys({ 'adhoc-ex-plank': open(1), ...withoutOld(), [swapKey]: open(3) });
    expect(orderDraftExerciseIds(sixDay.exercises.map((e) => e.id), draftKeys, {
      'tpl-ex-13': { id: swapKey, name: 'X', sets: '3 x 8-10' },
    })).toEqual(['tpl-ex-11', 'tpl-ex-12', swapKey, 'tpl-ex-14', 'tpl-ex-15', 'tpl-ex-16', 'adhoc-ex-plank']);
  });
});
