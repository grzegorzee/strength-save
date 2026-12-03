import { describe, expect, it } from 'vitest';
import { getRecentExerciseNames } from '@/lib/recent-exercises';

const set = (completed: boolean) => ({ reps: 8, weight: 50, completed });
const workout = (date: string, completed: boolean, exercises: Array<[string | undefined, boolean]>) => ({
  date,
  completed,
  exercises: exercises.map(([name, done], index) => ({ exerciseId: `ex-${index}`, name, sets: [set(done), set(false)] })),
});

describe('getRecentExerciseNames (v3: sekcja „Ostatnio używane")', () => {
  it('zwraca nazwy od najnowszego treningu, bez powtórzeń, niezależnie od kolejności wejścia', () => {
    const names = getRecentExerciseNames([
      workout('2026-11-20', true, [['Przysiad', true], ['Martwy ciąg', true]]),
      workout('2026-12-01', true, [['Wyciskanie', true], ['Przysiad', true]]),
      workout('2026-11-25', true, [['Wiosłowanie', true]]),
    ]);
    expect(names).toEqual(['Wyciskanie', 'Przysiad', 'Wiosłowanie', 'Martwy ciąg']);
  });

  it('pomija nieukończone treningi, ćwiczenia bez odhaczonej serii i pozycje bez nazwy', () => {
    const names = getRecentExerciseNames([
      workout('2026-12-02', false, [['W trakcie', true]]),
      workout('2026-12-01', true, [['Pominięte', false], [undefined, true], ['  ', true], ['Zrobione', true]]),
    ]);
    expect(names).toEqual(['Zrobione']);
  });

  it('respektuje limit i nie psuje wejściowej tablicy', () => {
    const input = [
      workout('2026-11-01', true, [['A', true], ['B', true]]),
      workout('2026-12-01', true, [['C', true], ['D', true]]),
    ];
    const snapshot = JSON.stringify(input);
    expect(getRecentExerciseNames(input, 3)).toEqual(['C', 'D', 'A']);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it('pusta historia daje pustą listę', () => {
    expect(getRecentExerciseNames([])).toEqual([]);
  });
});
