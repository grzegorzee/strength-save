import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { buildWorkoutResolver } from '@/lib/exercise-name-resolver';
import { buildExerciseRecords } from '@/lib/achievements-utils';
import { useRecordHistory } from '@/hooks/useRecordHistory';
import type { WorkoutSession } from '@/types';

const fetchPage = vi.hoisted(() => vi.fn());
vi.mock('@/lib/workout-read-store', () => ({ fetchWorkoutHistoryPage: fetchPage }));
const workout = (id: string, exerciseId: string, weight: number): WorkoutSession => ({
  id, userId: 'u', date: '2026-01-03', dayId: 'd', completed: true,
  exercises: [{ exerciseId, name: 'Bench', sets: [{ weight, reps: 5, completed: true }] }],
});
const resolver = buildWorkoutResolver([]);
const base = { workouts: [workout('today', 'new', 90)], measurements: [], isLoaded: true };
const after = { date: '2026-01-02', id: 'w500' };

describe('rekordy przy zmianie okna historii', () => {
  it('łączy stare sesje spoza pierwszej strony i nie ogłasza rekordu podczas pobierania', async () => {
    const cursor = { date: '2025-01-01', id: 'w750' };
    fetchPage.mockResolvedValueOnce({ workouts: [workout('w501', 'old', 100)], nextCursor: cursor })
      .mockResolvedValueOnce({ workouts: [workout('w751', 'old-2', 120)], nextCursor: null });
    const { result, rerender } = renderHook((uid) => useRecordHistory(uid, { ...base, recordCursor: after }, resolver), { initialProps: 'u' });
    expect(result.current.ready).toBe(false);
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(fetchPage).toHaveBeenLastCalledWith('u', expect.objectContaining({ cursor, source: 'server' }));
    expect(buildExerciseRecords(result.current.sessions, resolver.resolveCanonicalExerciseName))
      .toMatchObject([{ maxWeight: 120, history: [{ weight: 90 }, { weight: 100 }, { weight: 120 }] }]);
    fetchPage.mockRejectedValueOnce(new Error('offline'));
    rerender('u2');
    expect(result.current.ready).toBe(false);
    expect(result.current.sessions.some(w => w.id === 'w751')).toBe(false);
  });

  it('dla krótkiej historii jest gotowy od razu z cache offline i nie pobiera stron', () => {
    fetchPage.mockClear();
    const { result, rerender } = renderHook((cached) =>
      useRecordHistory('u', { ...base, workoutsFromCache: cached }, resolver), { initialProps: true });
    expect(result.current.ready).toBe(true);
    rerender(false);
    expect(result.current.ready).toBe(true);
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it('dla pełnego okna (>500) czeka na potwierdzenie z serwera przed doczytaniem ogona', () => {
    fetchPage.mockClear();
    const cursor = { date: '2025-01-01', id: 'w500' };
    const { result } = renderHook(() =>
      useRecordHistory('u', { ...base, workoutsFromCache: true, recordCursor: cursor }, resolver));
    expect(result.current.ready).toBe(false);
    expect(fetchPage).not.toHaveBeenCalled();
  });
});
