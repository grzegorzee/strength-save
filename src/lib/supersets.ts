// Superserie (etap 4 budowy v3). Czysta logika, zero Reacta.
//
// Model danych jest stary i zostaje bez zmian: `isSuperset` + `supersetGroup`
// na ćwiczeniu planu (szablony i plan domyślny używają go od dawna).
// Superseria = co najmniej dwa SĄSIEDNIE ćwiczenia dnia z tym samym
// `supersetGroup`. Osierocona flaga nie tworzy bloku, więc stare albo ręcznie
// rozjechane dane nigdy nie narysują pustej ramki.
import type { Exercise, TrainingDay } from '@/data/trainingPlan';
import { appendExercisesToDay } from '@/lib/plan-cycle-utils';

type Grouped = Pick<Exercise, 'id'> & Partial<Pick<Exercise, 'isSuperset' | 'supersetGroup'>>;

export interface SupersetBlock<T> {
  kind: 'superset';
  /** Litera bloku w dniu: pierwsza superseria to A, druga B. */
  letter: string;
  group: string;
  members: T[];
  /** Pozycja pierwszego ćwiczenia bloku na liście dnia. */
  startIndex: number;
}

export interface SingleBlock<T> {
  kind: 'single';
  exercise: T;
  index: number;
}

export type ExerciseBlock<T> = SupersetBlock<T> | SingleBlock<T>;

const groupOf = (exercise: Grouped): string | null =>
  exercise.isSuperset && exercise.supersetGroup ? exercise.supersetGroup : null;

export const groupExerciseBlocks = <T extends Grouped>(exercises: readonly T[]): ExerciseBlock<T>[] => {
  const blocks: ExerciseBlock<T>[] = [];
  let supersetCount = 0;
  let index = 0;
  while (index < exercises.length) {
    const group = groupOf(exercises[index]);
    let end = index + 1;
    if (group) {
      while (end < exercises.length && groupOf(exercises[end]) === group) end += 1;
    }
    if (group && end - index >= 2) {
      blocks.push({
        kind: 'superset',
        letter: String.fromCharCode(65 + (supersetCount % 26)),
        group,
        members: exercises.slice(index, end),
        startIndex: index,
      });
      supersetCount += 1;
      index = end;
    } else {
      blocks.push({ kind: 'single', exercise: exercises[index], index });
      index += 1;
    }
  }
  return blocks;
};

/** id ćwiczenia → etykieta „A1", „A2" (tylko ćwiczenia w superserii). */
export const supersetLabels = (exercises: readonly Grouped[]): Map<string, string> => {
  const labels = new Map<string, string>();
  for (const block of groupExerciseBlocks(exercises)) {
    if (block.kind !== 'superset') continue;
    block.members.forEach((exercise, position) => labels.set(exercise.id, `${block.letter}${position + 1}`));
  }
  return labels;
};

/** Liczba obwodów = największa liczba serii z zapisu „N × powt."; brak liczby = null. */
export const supersetRounds = (members: ReadonlyArray<Pick<Exercise, 'sets'>>): number | null => {
  const counts = members
    .map((exercise) => exercise.sets.match(/^\s*(\d+)\s*[x×]/i))
    .filter((match): match is RegExpMatchArray => match !== null)
    .map((match) => Number(match[1]));
  return counts.length > 0 ? Math.max(...counts) : null;
};

/** Najmniejszy wolny numer grupy w dniu (identyfikator jest lokalny dla dnia). */
export const nextSupersetGroupId = (exercises: readonly Grouped[]): string => {
  const used = new Set(exercises.map((exercise) => exercise.supersetGroup).filter(Boolean));
  let candidate = 1;
  while (used.has(String(candidate))) candidate += 1;
  return String(candidate);
};

// Bez kluczy z `undefined`: setDoc w Firestore je odrzuca.
const withoutSuperset = <T extends Grouped>(exercise: T): T => {
  const { isSuperset: _flag, supersetGroup: _group, ...rest } = exercise;
  void _flag;
  void _group;
  return rest as T;
};

const withSuperset = <T extends Grouped>(exercise: T, group: string): T =>
  ({ ...exercise, isSuperset: true, supersetGroup: group });

const flatten = <T>(blocks: ReadonlyArray<ExerciseBlock<T>>): T[] =>
  blocks.flatMap((block) => (block.kind === 'superset' ? block.members : [block.exercise]));

const blockIndexOf = <T extends Grouped>(blocks: ReadonlyArray<ExerciseBlock<T>>, exerciseId: string): number =>
  blocks.findIndex((block) => (block.kind === 'superset'
    ? block.members.some((exercise) => exercise.id === exerciseId)
    : block.exercise.id === exerciseId));

/** Dodaje wybrane ćwiczenia na koniec dnia jako jedną superserię (jedno = zwykłe dodanie). */
export const appendSupersetToDay = (
  day: TrainingDay,
  picks: ReadonlyArray<{ name: string; type: 'compound' | 'isolation' }>,
): TrainingDay => {
  const appended = appendExercisesToDay(day, picks);
  if (picks.length < 2) return appended;
  const group = nextSupersetGroupId(day.exercises);
  const firstNew = day.exercises.length;
  return {
    ...appended,
    exercises: appended.exercises.map((exercise, index) => (index >= firstNew ? withSuperset(exercise, group) : exercise)),
  };
};

/**
 * Strzałki w edytorze planu. W środku superserii zamieniają kolejność jej
 * ćwiczeń; na krawędzi przesuwają całą superserię. Pojedyncze ćwiczenie
 * przeskakuje superserię w całości. Strzałki nigdy nie zmieniają składu grupy.
 */
export const moveExerciseWithSupersets = <T extends Grouped>(
  exercises: readonly T[],
  exerciseId: string,
  direction: 'up' | 'down',
): T[] => {
  const blocks = groupExerciseBlocks(exercises);
  const at = blockIndexOf(blocks, exerciseId);
  if (at < 0) return [...exercises];
  const step = direction === 'up' ? -1 : 1;
  const block = blocks[at];

  if (block.kind === 'superset') {
    const position = block.members.findIndex((exercise) => exercise.id === exerciseId);
    const target = position + step;
    if (target >= 0 && target < block.members.length) {
      const members = [...block.members];
      [members[position], members[target]] = [members[target], members[position]];
      return flatten(blocks.map((item, index) => (index === at ? { ...block, members } : item)));
    }
  }

  const target = at + step;
  if (target < 0 || target >= blocks.length) return [...exercises];
  const next = [...blocks];
  [next[at], next[target]] = [next[target], next[at]];
  return flatten(next);
};

/** Usuwa ćwiczenie; superseria, w której zostało jedno ćwiczenie, przestaje nią być. */
export const removeExerciseWithSupersets = <T extends Grouped>(exercises: readonly T[], exerciseId: string): T[] => {
  const blocks = groupExerciseBlocks(exercises);
  const at = blockIndexOf(blocks, exerciseId);
  if (at < 0) return [...exercises];
  const block = blocks[at];
  if (block.kind === 'single') return exercises.filter((exercise) => exercise.id !== exerciseId);
  const rest = block.members.filter((exercise) => exercise.id !== exerciseId);
  const members = rest.length >= 2 ? rest : rest.map(withoutSuperset);
  return flatten(blocks.map((item, index) => (index === at ? { ...block, members } : item)));
};

/** „Połącz z następnym": tworzy superserię z sąsiadem albo dołącza do superserii tuż pod spodem. */
export const linkExerciseWithNext = <T extends Grouped>(exercises: readonly T[], exerciseId: string): T[] => {
  const blocks = groupExerciseBlocks(exercises);
  const at = blockIndexOf(blocks, exerciseId);
  const block = blocks[at];
  const next = blocks[at + 1];
  if (!block || block.kind !== 'single' || !next) return [...exercises];
  const group = next.kind === 'superset' ? next.group : nextSupersetGroupId(exercises);
  const index = block.index;
  return exercises.map((exercise, position) => {
    if (position === index) return withSuperset(exercise, group);
    if (position === index + 1 && next.kind === 'single') return withSuperset(exercise, group);
    return exercise;
  });
};

/** Wyłącza ćwiczenie z superserii i stawia je tuż za nią; para rozwiązuje się w całości. */
export const unlinkExerciseFromSuperset = <T extends Grouped>(exercises: readonly T[], exerciseId: string): T[] => {
  const blocks = groupExerciseBlocks(exercises);
  const at = blockIndexOf(blocks, exerciseId);
  const block = blocks[at];
  if (!block || block.kind !== 'superset') return [...exercises];
  if (block.members.length <= 2) {
    return flatten(blocks.map((item, index) => (index === at ? { ...block, members: block.members.map(withoutSuperset) } : item)));
  }
  const leaving = block.members.find((exercise) => exercise.id === exerciseId)!;
  const members = [...block.members.filter((exercise) => exercise.id !== exerciseId), withoutSuperset(leaving)];
  return flatten(blocks.map((item, index) => (index === at ? { ...block, members } : item)));
};

type SetState = { completed: boolean; isWarmup?: boolean };

/** Ćwiczenia superserii, do której należy `exerciseId` (bez pominiętych); brak superserii = pusta lista. */
const activeSupersetMembers = <T extends Grouped>(
  exercises: readonly T[],
  exerciseId: string,
  skippedExercises: readonly string[],
): T[] => {
  const block = groupExerciseBlocks(exercises.filter((exercise) => !skippedExercises.includes(exercise.id)))
    .find((item) => item.kind === 'superset' && item.members.some((exercise) => exercise.id === exerciseId));
  return block && block.kind === 'superset' ? block.members : [];
};

// Ćwiczenie bez stanu serii (jeszcze nietknięte) liczy się jako praca; rozgrzewka nie.
const hasWork = (sets: ReadonlyArray<SetState> | undefined): boolean =>
  !sets || sets.some((set) => !set.isWarmup && !set.completed);

/**
 * Trening: po odhaczonej serii roboczej wskazuje następne ćwiczenie tej samej
 * superserii, które ma jeszcze pracę do zrobienia. `null` = to było ostatnie
 * ćwiczenie obwodu (albo ćwiczenie nie jest w superserii) i startuje przerwa.
 */
export const nextSupersetMember = (
  exercises: readonly Grouped[],
  exerciseId: string,
  exerciseSets: Record<string, ReadonlyArray<SetState> | undefined>,
  skippedExercises: readonly string[],
): string | null => {
  const members = activeSupersetMembers(exercises, exerciseId, skippedExercises);
  const position = members.findIndex((exercise) => exercise.id === exerciseId);
  return members.slice(position + 1).find((exercise) => hasWork(exerciseSets[exercise.id]))?.id ?? null;
};

/**
 * Trening: od którego ćwiczenia superserii zaczyna się kolejny obwód (pierwsze
 * z pracą do zrobienia). `null` = superseria skończona albo ćwiczenie poza nią.
 */
export const firstSupersetMemberWithWork = (
  exercises: readonly Grouped[],
  exerciseId: string,
  exerciseSets: Record<string, ReadonlyArray<SetState> | undefined>,
  skippedExercises: readonly string[],
): string | null =>
  activeSupersetMembers(exercises, exerciseId, skippedExercises)
    .find((exercise) => hasWork(exerciseSets[exercise.id]))?.id ?? null;
