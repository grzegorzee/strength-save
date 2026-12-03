// Superserie w edytorze planu (etap 4 budowy v3): ramka A1/A2, łączenie
// sąsiadów, wyłączanie z superserii i dodanie pary z okna wyboru.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { PlanDaysEditor } from '@/components/PlanDaysEditor';
import type { ExercisePickerProps } from '@/components/ExercisePicker';
import type { TrainingDay } from '@/data/trainingPlan';

vi.mock('@/contexts/LanguageContext', () => ({
  useTranslation: () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k), lang: 'pl' }),
}));
vi.mock('@/contexts/UserContext', () => ({
  useCurrentUser: () => ({ uid: 'u1' }),
}));
vi.mock('@/hooks/useCustomExercises', () => ({
  useCustomExercises: () => ({ customExercises: [], addCustomExercise: vi.fn() }),
}));

let pickerProps: ExercisePickerProps | null = null;
vi.mock('@/components/ExercisePicker', () => ({
  ExercisePicker: (props: ExercisePickerProps) => {
    pickerProps = props;
    return null;
  },
}));

const day: TrainingDay = {
  id: 'day-1',
  dayName: 'Góra A',
  weekday: 'monday',
  focus: 'Push',
  exercises: [
    { id: 'ex-1-1', name: 'Rozgrzewkowe', sets: '2 × 10', instructions: [] },
    { id: 'ex-1-2', name: 'Wyciskanie', sets: '3 × 6-8', isSuperset: true, supersetGroup: '1', instructions: [] },
    { id: 'ex-1-3', name: 'Wiosłowanie', sets: '4 × 8-10', isSuperset: true, supersetGroup: '1', instructions: [] },
    { id: 'ex-1-4', name: 'Uginanie', sets: '3 × 12', instructions: [] },
    { id: 'ex-1-5', name: 'Prostowanie', sets: '3 × 12', instructions: [] },
  ],
};

const renderEditor = (props: Partial<Parameters<typeof PlanDaysEditor>[0]> = {}) => {
  const onDaysChange = vi.fn();
  render(
    <PlanDaysEditor
      days={[day]}
      onDaysChange={onDaysChange}
      onAddExercise={() => {}}
      onAddExercises={() => {}}
      onSwapExercise={() => {}}
      onRemoveExercise={() => {}}
      onMoveExercise={() => {}}
      onUpdateSets={() => {}}
      durationWeeks={12}
      onDurationWeeksChange={() => {}}
      {...props}
    />,
  );
  return { onDaysChange };
};

const savedExercises = (onDaysChange: ReturnType<typeof vi.fn>) =>
  (onDaysChange.mock.calls[0][0] as TrainingDay[])[0].exercises;

beforeEach(() => { pickerProps = null; });

describe('PlanDaysEditor: superserie', () => {
  it('para ćwiczeń stoi w jednej ramce z oznaczeniami A1 i A2 i podpisem „bez przerwy”', () => {
    renderEditor();
    const frame = screen.getByTestId('superset-frame');
    expect(within(frame).getByText('A1')).toBeTruthy();
    expect(within(frame).getByText('A2')).toBeTruthy();
    expect(within(frame).getByTestId('exercise-name-ex-1-2')).toBeTruthy();
    expect(within(frame).getByTestId('exercise-name-ex-1-3')).toBeTruthy();
    expect(within(frame).getAllByTestId('superset-join')).toHaveLength(1);
    expect(within(frame).queryByTestId('exercise-name-ex-1-1')).toBeNull();
  });

  it('nagłówek podaje liczbę obwodów (największa liczba serii) i przerwę po obwodzie', () => {
    renderEditor();
    const frame = screen.getByTestId('superset-frame');
    expect(within(frame).getByText(/superset\.roundsFew:\{"n":4\}/)).toBeTruthy();
    expect(within(frame).getByTestId('superset-rest')).toHaveTextContent('1:30');
  });

  it('ćwiczenia poza superserią zachowują numer pozycji w dniu', () => {
    renderEditor();
    const badge = (id: string) => screen.getByTestId(`exercise-badge-${id}`).textContent;
    expect(badge('ex-1-1')).toBe('1');
    expect(badge('ex-1-2')).toBe('A1');
    expect(badge('ex-1-4')).toBe('4');
  });

  it('„Połącz z następnym” robi superserię z dwóch sąsiadów jednym zapisem', () => {
    const { onDaysChange } = renderEditor();
    const actions = screen.getByTestId('exercise-actions-ex-1-4');
    fireEvent.click(within(actions).getByRole('button', { name: 'superset.link' }));
    expect(onDaysChange).toHaveBeenCalledTimes(1);
    const exercises = savedExercises(onDaysChange);
    expect(exercises.map((exercise) => exercise.supersetGroup ?? '-')).toEqual(['-', '1', '1', '2', '2']);
  });

  it('ostatnie ćwiczenie dnia nie ma z czym się połączyć', () => {
    renderEditor();
    const actions = screen.getByTestId('exercise-actions-ex-1-5');
    expect(within(actions).getByRole('button', { name: 'superset.link' })).toBeDisabled();
  });

  it('ćwiczenie w superserii ma „Wyłącz z superserii” zamiast łączenia', () => {
    const { onDaysChange } = renderEditor();
    const actions = screen.getByTestId('exercise-actions-ex-1-2');
    expect(within(actions).queryByRole('button', { name: 'superset.link' })).toBeNull();
    fireEvent.click(within(actions).getByRole('button', { name: 'superset.unlink' }));
    const exercises = savedExercises(onDaysChange);
    expect(exercises.every((exercise) => exercise.isSuperset === undefined)).toBe(true);
    expect(exercises.map((exercise) => exercise.id)).toEqual(day.exercises.map((exercise) => exercise.id));
  });

  it('okno dodawania oddaje parę jako superserię na końcu dnia', () => {
    const { onDaysChange } = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'planbuilder.addExercise' }));
    expect(pickerProps?.onPickSuperset).toBeTypeOf('function');
    pickerProps!.onPickSuperset!([
      { name: 'Pompki', type: 'compound' },
      { name: 'Podciąganie', type: 'compound' },
    ] as Parameters<NonNullable<ExercisePickerProps['onPickSuperset']>>[0]);
    const exercises = savedExercises(onDaysChange);
    expect(exercises).toHaveLength(7);
    expect(exercises.slice(5).map((exercise) => [exercise.name, exercise.supersetGroup])).toEqual([
      ['Pompki', '2'],
      ['Podciąganie', '2'],
    ]);
  });

  it('zamiana ćwiczenia i edytor bez dodawania wielu nie pokazują przycisku superserii', () => {
    renderEditor({ onAddExercises: undefined });
    fireEvent.click(screen.getByRole('button', { name: 'planbuilder.addExercise' }));
    expect(pickerProps?.onPickSuperset).toBeUndefined();
  });
});
