import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PlanDaysEditor } from '@/components/PlanDaysEditor';
import type { ExercisePickerProps } from '@/components/ExercisePicker';
import type { LibraryExercise } from '@/data/exerciseLibrary';
import type { TrainingDay } from '@/data/trainingPlan';

// v3 (2026-12-03): dodawanie kilku ćwiczeń naraz w edytorze dni. Niezmiennik:
// zamiana zostaje pojedyncza, a edytor bez onAddExercises działa jak dotąd.

vi.mock('@/contexts/LanguageContext', () => ({
  useTranslation: () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k), lang: 'pl' }),
}));
vi.mock('@/contexts/UserContext', () => ({ useCurrentUser: () => ({ uid: 'u1' }) }));
vi.mock('@/hooks/useCustomExercises', () => ({
  useCustomExercises: () => ({ customExercises: [], addCustomExercise: vi.fn() }),
}));

const pickerProps = vi.hoisted(() => ({ current: null as ExercisePickerProps | null }));
vi.mock('@/components/ExercisePicker', () => ({
  ExercisePicker: (props: ExercisePickerProps) => {
    pickerProps.current = props;
    return props.open ? <div data-testid="picker-open" /> : null;
  },
}));

const day: TrainingDay = {
  id: 'day-1',
  dayName: 'Góra A',
  weekday: 'monday',
  focus: 'Push',
  exercises: [{ id: 'ex-1', name: 'Wyciskanie sztangi', sets: '4 × 6-8', instructions: [] }],
};
const bench = { name: 'Wyciskanie hantli', category: 'chest', type: 'compound' } as LibraryExercise;
const row = { name: 'Wiosłowanie', category: 'back', type: 'compound' } as LibraryExercise;

const renderEditor = (extra: Partial<Parameters<typeof PlanDaysEditor>[0]> = {}) => {
  const handlers = { onAddExercise: vi.fn(), onSwapExercise: vi.fn() };
  render(
    <PlanDaysEditor
      days={[day]}
      onDaysChange={() => {}}
      onAddExercise={handlers.onAddExercise}
      onSwapExercise={handlers.onSwapExercise}
      onRemoveExercise={() => {}}
      onMoveExercise={() => {}}
      onUpdateSets={() => {}}
      durationWeeks={12}
      onDurationWeeksChange={() => {}}
      {...extra}
    />,
  );
  return handlers;
};

const openAdd = () => fireEvent.click(screen.getByRole('button', { name: /planbuilder\.addExercise/ }));

describe('PlanDaysEditor: dodawanie kilku ćwiczeń naraz (v3)', () => {
  it('z onAddExercises okno dodawania jest wielokrotne i oddaje dzień + listę', () => {
    const onAddExercises = vi.fn();
    const { onAddExercise } = renderEditor({ onAddExercises, recentExerciseNames: ['Wiosłowanie'] });
    openAdd();
    expect(screen.getByTestId('picker-open')).toBeTruthy();
    expect(pickerProps.current?.onPickMany).toBeTypeOf('function');
    expect(pickerProps.current?.recentNames).toEqual(['Wiosłowanie']);
    // Tytuł i opis bierze okno (wersja „Dodaj ćwiczenia / zaznacz kilka").
    expect(pickerProps.current?.title).toBeUndefined();
    expect(pickerProps.current?.description).toBeUndefined();

    pickerProps.current?.onPickMany?.([bench, row]);
    expect(onAddExercises).toHaveBeenCalledWith('day-1', [bench, row]);
    expect(onAddExercise).not.toHaveBeenCalled();
  });

  it('bez onAddExercises dodawanie zostaje pojedyncze (stary kontrakt)', () => {
    const { onAddExercise } = renderEditor();
    openAdd();
    expect(pickerProps.current?.onPickMany).toBeUndefined();
    expect(pickerProps.current?.title).toBe('planbuilder.addExercise');
    pickerProps.current?.onPick?.(bench);
    expect(onAddExercise).toHaveBeenCalledWith('day-1', bench);
  });

  it('zamiana jest zawsze pojedyncza, także gdy edytor umie dodawać kilka', () => {
    const onAddExercises = vi.fn();
    const { onSwapExercise } = renderEditor({ onAddExercises });
    fireEvent.click(screen.getByRole('button', { name: /planeditor\.swap/ }));
    expect(pickerProps.current?.open).toBe(true);
    expect(pickerProps.current?.onPickMany).toBeUndefined();
    pickerProps.current?.onPick?.(row);
    expect(onSwapExercise).toHaveBeenCalledWith('day-1', 'ex-1', row);
    expect(onAddExercises).not.toHaveBeenCalled();
  });
});
