// Superserie (etap 4 budowy v3): czysta logika grupowania, etykiet i edycji.
// Superseria = co najmniej dwa SĄSIEDNIE ćwiczenia dnia z tym samym
// `supersetGroup`. Osierocona flaga (jedno ćwiczenie) nie tworzy ramki.
import { describe, expect, it } from 'vitest';
import {
  appendSupersetToDay,
  firstSupersetMemberWithWork,
  groupExerciseBlocks,
  linkExerciseWithNext,
  moveExerciseWithSupersets,
  nextSupersetGroupId,
  nextSupersetMember,
  removeExerciseWithSupersets,
  supersetLabels,
  supersetRounds,
  unlinkExerciseFromSuperset,
} from '@/lib/supersets';
import type { Exercise, TrainingDay } from '@/data/trainingPlan';

const single = (id: string, sets = '3 × 8-10'): Exercise => ({ id, name: `Ćwiczenie ${id}`, sets, instructions: [] });
const member = (id: string, group: string, sets = '3 × 8-10'): Exercise => ({
  ...single(id, sets), isSuperset: true, supersetGroup: group,
});
const ids = (exercises: ReadonlyArray<{ id: string }>) => exercises.map((exercise) => exercise.id);
const groups = (exercises: ReadonlyArray<Exercise>) => exercises.map((exercise) => exercise.supersetGroup ?? '-');

describe('groupExerciseBlocks', () => {
  it('łączy sąsiednie ćwiczenia tej samej grupy w blok, resztę zostawia pojedynczo', () => {
    const blocks = groupExerciseBlocks([single('a'), member('b', '1'), member('c', '1'), single('d')]);
    expect(blocks.map((block) => block.kind)).toEqual(['single', 'superset', 'single']);
    const block = blocks[1];
    expect(block.kind === 'superset' && ids(block.members)).toEqual(['b', 'c']);
    expect(block.kind === 'superset' && block.startIndex).toBe(1);
  });

  it('osierocona flaga i rozdzielona para nie tworzą bloku', () => {
    const blocks = groupExerciseBlocks([member('a', '1'), single('b'), member('c', '1'), { ...single('d'), isSuperset: true }]);
    expect(blocks.map((block) => block.kind)).toEqual(['single', 'single', 'single', 'single']);
  });

  it('kolejne superserie dnia dostają kolejne litery', () => {
    const blocks = groupExerciseBlocks([member('a', '1'), member('b', '1'), single('x'), member('c', '2'), member('d', '2'), member('e', '2')]);
    expect(blocks.filter((block) => block.kind === 'superset').map((block) => block.kind === 'superset' && block.letter)).toEqual(['A', 'B']);
  });
});

describe('supersetLabels', () => {
  it('A1, A2 dla pierwszej superserii, B1… dla drugiej; pojedyncze bez etykiety', () => {
    const labels = supersetLabels([member('a', '1'), member('b', '1'), single('x'), member('c', '2'), member('d', '2'), member('e', '2')]);
    expect(Object.fromEntries(labels)).toEqual({ a: 'A1', b: 'A2', c: 'B1', d: 'B2', e: 'B3' });
  });
});

describe('supersetRounds', () => {
  it('liczba obwodów = największa liczba serii wśród ćwiczeń', () => {
    expect(supersetRounds([single('a', '3 × 6-8'), single('b', '4 x 10')])).toBe(4);
  });

  it('zapis bez liczby serii (np. AMRAP) nie zgaduje obwodów', () => {
    expect(supersetRounds([single('a', 'AMRAP 8'), single('b', 'EMOM 10')])).toBeNull();
  });
});

describe('nextSupersetGroupId', () => {
  it('najmniejszy wolny numer w dniu', () => {
    expect(nextSupersetGroupId([single('a')])).toBe('1');
    expect(nextSupersetGroupId([member('a', '1'), member('b', '1'), member('c', '3'), member('d', '3')])).toBe('2');
  });
});

describe('appendSupersetToDay', () => {
  const day: TrainingDay = { id: 'day-1', dayName: 'Pon', weekday: 'monday', focus: '', exercises: [single('ex-1-1')] };

  it('dopisuje wybrane ćwiczenia na koniec dnia jako jedną superserię', () => {
    const next = appendSupersetToDay(day, [
      { name: 'Wyciskanie', type: 'compound' },
      { name: 'Wiosłowanie', type: 'compound' },
    ]);
    expect(next.exercises).toHaveLength(3);
    const [, first, second] = next.exercises;
    expect([first.name, second.name]).toEqual(['Wyciskanie', 'Wiosłowanie']);
    expect(first.isSuperset && second.isSuperset).toBe(true);
    expect(first.supersetGroup).toBe('1');
    expect(second.supersetGroup).toBe('1');
    expect(new Set(ids(next.exercises)).size).toBe(3);
    expect(day.exercises).toHaveLength(1);
  });

  it('jedno ćwiczenie to nie superseria: zwykłe dodanie bez flag', () => {
    const next = appendSupersetToDay(day, [{ name: 'Wyciskanie', type: 'compound' }]);
    expect(next.exercises[1].isSuperset).toBeUndefined();
    expect('supersetGroup' in next.exercises[1]).toBe(false);
  });
});

describe('moveExerciseWithSupersets', () => {
  const list = [single('x'), member('a', '1'), member('b', '1'), member('c', '1'), single('y')];

  it('w środku superserii zamienia kolejność członków', () => {
    expect(ids(moveExerciseWithSupersets(list, 'b', 'up'))).toEqual(['x', 'b', 'a', 'c', 'y']);
    expect(ids(moveExerciseWithSupersets(list, 'b', 'down'))).toEqual(['x', 'a', 'c', 'b', 'y']);
  });

  it('na krawędzi superserii przesuwa całą superserię, nie rozrywa jej', () => {
    expect(ids(moveExerciseWithSupersets(list, 'a', 'up'))).toEqual(['a', 'b', 'c', 'x', 'y']);
    expect(ids(moveExerciseWithSupersets(list, 'c', 'down'))).toEqual(['x', 'y', 'a', 'b', 'c']);
  });

  it('pojedyncze ćwiczenie przeskakuje całą superserię i do niej nie wchodzi', () => {
    const moved = moveExerciseWithSupersets(list, 'x', 'down');
    expect(ids(moved)).toEqual(['a', 'b', 'c', 'x', 'y']);
    expect(groups(moved)).toEqual(['1', '1', '1', '-', '-']);
    expect(ids(moveExerciseWithSupersets(list, 'y', 'up'))).toEqual(['x', 'y', 'a', 'b', 'c']);
  });

  it('bez superserii działa jak zwykła zamiana sąsiadów; poza listę nic nie robi', () => {
    const plain = [single('a'), single('b'), single('c')];
    expect(ids(moveExerciseWithSupersets(plain, 'b', 'up'))).toEqual(['b', 'a', 'c']);
    expect(ids(moveExerciseWithSupersets(plain, 'a', 'up'))).toEqual(['a', 'b', 'c']);
    expect(ids(moveExerciseWithSupersets(plain, 'c', 'down'))).toEqual(['a', 'b', 'c']);
    expect(ids(moveExerciseWithSupersets(plain, 'brak', 'down'))).toEqual(['a', 'b', 'c']);
  });
});

describe('removeExerciseWithSupersets', () => {
  it('usunięcie z pary rozwiązuje superserię (drugie zostaje zwykłym ćwiczeniem)', () => {
    const next = removeExerciseWithSupersets([single('x'), member('a', '1'), member('b', '1')], 'a');
    expect(ids(next)).toEqual(['x', 'b']);
    expect(next[1].isSuperset).toBeUndefined();
    expect('supersetGroup' in next[1]).toBe(false);
  });

  it('usunięcie z trójki zostawia superserię z dwóch', () => {
    const next = removeExerciseWithSupersets([member('a', '1'), member('b', '1'), member('c', '1')], 'b');
    expect(ids(next)).toEqual(['a', 'c']);
    expect(groups(next)).toEqual(['1', '1']);
  });

  it('nie rusza flag ćwiczeń spoza dotkniętej superserii', () => {
    const orphan = { ...single('o'), isSuperset: true };
    const next = removeExerciseWithSupersets([orphan, single('x')], 'x');
    expect(next[0].isSuperset).toBe(true);
  });
});

describe('linkExerciseWithNext', () => {
  it('dwa pojedyncze ćwiczenia stają się superserią z nową grupą', () => {
    const next = linkExerciseWithNext([single('a'), single('b'), single('c')], 'a');
    expect(groups(next)).toEqual(['1', '1', '-']);
    expect(next[0].isSuperset && next[1].isSuperset).toBe(true);
  });

  it('ćwiczenie tuż nad superserią dołącza do niej', () => {
    const next = linkExerciseWithNext([single('a'), member('b', '4'), member('c', '4')], 'a');
    expect(groups(next)).toEqual(['4', '4', '4']);
  });

  it('nowa grupa nie koliduje z istniejącą w dniu', () => {
    const next = linkExerciseWithNext([member('a', '1'), member('b', '1'), single('c'), single('d')], 'c');
    expect(groups(next)).toEqual(['1', '1', '2', '2']);
  });

  it('ostatnie ćwiczenie dnia i członek superserii: bez zmian', () => {
    const list = [single('a'), member('b', '1'), member('c', '1')];
    expect(linkExerciseWithNext(list, 'c')).toEqual(list);
    expect(linkExerciseWithNext(list, 'b')).toEqual(list);
  });
});

describe('unlinkExerciseFromSuperset', () => {
  it('z pary: oba wracają do zwykłych ćwiczeń, kolejność bez zmian', () => {
    const next = unlinkExerciseFromSuperset([member('a', '1'), member('b', '1'), single('x')], 'a');
    expect(ids(next)).toEqual(['a', 'b', 'x']);
    expect(next.every((exercise) => exercise.isSuperset === undefined && !('supersetGroup' in exercise))).toBe(true);
  });

  it('ze środka trójki: wyłączone ćwiczenie ląduje tuż za superserią, reszta zostaje razem', () => {
    const next = unlinkExerciseFromSuperset([member('a', '1'), member('b', '1'), member('c', '1'), single('x')], 'b');
    expect(ids(next)).toEqual(['a', 'c', 'b', 'x']);
    expect(groups(next)).toEqual(['1', '1', '-', '-']);
  });

  it('pojedyncze ćwiczenie: bez zmian', () => {
    const list = [single('a'), single('b')];
    expect(unlinkExerciseFromSuperset(list, 'a')).toEqual(list);
  });
});

describe('nextSupersetMember (trening: jedna przerwa po obwodzie)', () => {
  const list = [single('x'), member('a', '1'), member('b', '1'), member('c', '1')];
  const todo = [{ completed: false }, { completed: false }];
  const done = [{ completed: true }, { completed: true }];

  it('po serii pierwszego ćwiczenia wskazuje następne z pracą do zrobienia', () => {
    expect(nextSupersetMember(list, 'a', { a: todo, b: todo, c: todo }, [])).toBe('b');
  });

  it('pomija ćwiczenia pominięte i ukończone', () => {
    expect(nextSupersetMember(list, 'a', { a: todo, b: done, c: todo }, [])).toBe('c');
    expect(nextSupersetMember(list, 'a', { a: todo, b: todo, c: todo }, ['b'])).toBe('c');
  });

  it('po ostatnim ćwiczeniu obwodu nic nie wskazuje (wtedy startuje przerwa)', () => {
    expect(nextSupersetMember(list, 'c', { a: todo, b: todo, c: todo }, [])).toBeNull();
    expect(nextSupersetMember(list, 'a', { a: todo, b: done, c: done }, [])).toBeNull();
  });

  it('nietknięte ćwiczenie (bez stanu serii) liczy się jako praca do zrobienia', () => {
    expect(nextSupersetMember(list, 'a', { a: todo }, [])).toBe('b');
  });

  it('rozgrzewka nie jest pracą; ćwiczenie spoza superserii nic nie wskazuje', () => {
    const warmupOnly = [{ completed: false, isWarmup: true }, { completed: true }];
    expect(nextSupersetMember(list, 'a', { a: todo, b: warmupOnly, c: done }, [])).toBeNull();
    expect(nextSupersetMember(list, 'x', { x: todo, a: todo }, [])).toBeNull();
  });
});

describe('firstSupersetMemberWithWork (trening: od czego zaczyna się kolejny obwód)', () => {
  const list = [single('x'), member('a', '1'), member('b', '1')];
  const todo = [{ completed: false }];
  const done = [{ completed: true }];

  it('pierwsze ćwiczenie superserii, które ma jeszcze serie', () => {
    expect(firstSupersetMemberWithWork(list, 'b', { a: todo, b: todo }, [])).toBe('a');
    expect(firstSupersetMemberWithWork(list, 'b', { a: done, b: todo }, [])).toBe('b');
  });

  it('skończona superseria i ćwiczenie spoza niej: nic', () => {
    expect(firstSupersetMemberWithWork(list, 'b', { a: done, b: done }, [])).toBeNull();
    expect(firstSupersetMemberWithWork(list, 'x', { x: todo }, [])).toBeNull();
  });

  it('pominięte ćwiczenie rozwiązuje parę na czas treningu', () => {
    expect(firstSupersetMemberWithWork(list, 'b', { a: todo, b: todo }, ['a'])).toBeNull();
    expect(nextSupersetMember(list, 'a', { a: todo, b: todo }, ['b'])).toBeNull();
  });
});
