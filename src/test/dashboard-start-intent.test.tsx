import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { UnitProvider } from '@/contexts/UnitContext';
import type { TrainingDay } from '@/data/trainingPlan';

// Środkowy przycisk „Trening" w dolnym menu (decyzja właściciela 2026-12-04)
// nie liczy celu sam: wchodzi na „Dzisiaj" z prośbą `startWorkout`, a ekran
// robi to samo, co jego główny przycisk. Prośba jest jednorazowa i nie zostaje
// w historii przeglądarki.

const navigateSpy = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigateSpy };
});

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})),
  getDoc: vi.fn(),
  getDocFromServer: vi.fn(),
  setDoc: vi.fn(async () => {}),
  updateDoc: vi.fn(async () => {}),
  deleteDoc: vi.fn(async () => {}),
  onSnapshot: vi.fn(() => () => {}),
  collection: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  getDocs: vi.fn(async () => ({ empty: true, forEach: () => {} })),
  runTransaction: vi.fn(),
  writeBatch: vi.fn(),
  increment: vi.fn(),
  Timestamp: { fromMillis: (ms: number) => ({ toMillis: () => ms }) },
  addDoc: vi.fn(async () => ({})),
}));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('@/lib/error-telemetry', () => ({ reportClientError: vi.fn() }));
vi.mock('@/lib/app-telemetry', () => ({ trackTelemetryEvent: vi.fn() }));

const draftFixture = vi.hoisted(() => ({
  draft: null as unknown,
  // Bug 4 (X30): drafty per strona (dayId:date) dla loadDraftForDay.
  pageDrafts: {} as Record<string, unknown>,
  // WP-C (X38): wpisy kolejki syncu (permanent/konflikt decyduje o kartcie vs chmurce).
  queue: [] as unknown[],
}));

vi.mock('@/contexts/UserContext', () => ({
  useCurrentUser: () => ({ uid: 'u1', profile: { displayName: 'Tester' }, isAdmin: false, canUseStrava: false }),
}));
vi.mock('@/hooks/useFirebaseWorkouts', () => ({
  useFirebaseWorkouts: () => ({
    workouts: [],
    getTotalWeight: () => 0,
    getCompletedWorkoutsCount: () => 0,
    getLatestMeasurement: () => null,
    isLoaded: true,
    error: null,
    backfillHistoricalWorkouts: vi.fn(),
  }),
}));
vi.mock('@/hooks/useTrainingPlan', () => ({
  useTrainingPlan: () => ({
    plan: planFixture.plan,
    isLoaded: true,
    isCustom: true,
    planDurationWeeks: 12,
    planStartDate: '2026-07-27',
    progression: null,
    skippedDates: [],
    setDaySkipped: vi.fn(async () => ({ success: true })),
    skipPastDates: vi.fn(async () => ({ success: true })),
    reducedMode: null,
    setReducedMode: vi.fn(async () => ({ success: true })),
    vacation: null,
    setVacation: vi.fn(async () => ({ success: true })),
    currentWeek: 1,
    isPlanExpired: false,
    weeksRemaining: 11,
    planStarted: true,
    planError: false,
    savePlan: vi.fn(),
    saveDeloadDecision: vi.fn(),
    swapExercise: vi.fn(),
    updateExerciseSets: vi.fn(),
    removeExercise: vi.fn(),
    addExercise: vi.fn(),
    moveExercise: vi.fn(),
    resetToDefault: vi.fn(),
  }),
}));
vi.mock('@/hooks/useActivities', () => ({
  useActivities: () => ({
    activities: [],
    stravaActivities: [],
    connection: { connected: false },
    addActivity: vi.fn(),
    updateActivity: vi.fn(),
    deleteActivity: vi.fn(),
  }),
}));
vi.mock('@/hooks/usePlanCycles', () => ({
  usePlanCycles: () => ({ cycles: [], isLoaded: true, archiveCurrentPlan: vi.fn(), createActiveCycle: vi.fn() }),
}));
vi.mock('@/hooks/useWatchPlanPreview', () => ({ useWatchPlanPreview: () => {} }));
vi.mock('@/components/ProUpsellBanner', () => ({ ProUpsellBanner: () => null }));
vi.mock('@/lib/workout-draft-db', () => ({
  workoutDraftDb: {
    loadActiveDraft: vi.fn(async () => draftFixture.draft),
    listDrafts: vi.fn(async () => draftFixture.draft ? [draftFixture.draft] : []),
    loadDraftForDay: vi.fn(async (_uid: string, dayId: string, date: string) => (
      draftFixture.pageDrafts[`${dayId}:${date}`] ?? null
    )),
  },
}));
vi.mock('@/lib/workout-sync-queue', () => ({
  workoutSyncQueue: { pendingCount: () => draftFixture.queue.length, list: () => draftFixture.queue },
}));

const planFixture = vi.hoisted(() => ({
  plan: [] as unknown[],
}));

import Dashboard from '@/pages/Dashboard';

const todayParts = () => {
  const now = new Date();
  return {
    todayStr: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`,
    weekdayName: ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][now.getDay()],
  };
};

const dayForToday = (): TrainingDay => ({
  id: 'day-1',
  dayName: 'Mój dzień A',
  weekday: todayParts().weekdayName as TrainingDay['weekday'],
  focus: 'Martwy ciąg i plecy',
  exercises: [{ id: 'ex-a', name: 'Martwy ciąg', sets: '3 x 5', instructions: [] }],
});

const liveDraft = (dayId: string) => ({
  sessionId: 's1',
  userId: 'u1',
  dayId,
  date: todayParts().todayStr,
  dirty: true,
  sessionOrigin: 'provisional',
  completedLocally: false,
  finalSyncPending: false,
  updatedAt: Date.now(),
  version: 5,
  exerciseSets: { 'ex-a': [{ reps: 5, weight: 100, completed: true }] },
});

const renderDashboard = (state: unknown = { startWorkout: true }) =>
  render(
    <MemoryRouter initialEntries={[{ pathname: '/', state }]}>
      <LanguageProvider>
        <UnitProvider>
          <Dashboard />
        </UnitProvider>
      </LanguageProvider>
    </MemoryRouter>,
  );

const workoutNavigations = () => navigateSpy.mock.calls.filter(([to]) => typeof to === 'string' && to.startsWith('/workout/'));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('app-language', 'pl');
  navigateSpy.mockClear();
  planFixture.plan = [dayForToday()];
  draftFixture.draft = null;
  draftFixture.pageDrafts = {};
  draftFixture.queue = [];
});

describe('„Dzisiaj" z prośbą o start treningu (środkowy przycisk menu)', () => {
  it('dzień treningu: otwiera dzisiejszą sesję i zamienia wpis historii', async () => {
    renderDashboard();
    await waitFor(() => expect(workoutNavigations()).toHaveLength(1));
    expect(navigateSpy).toHaveBeenCalledWith(
      `/workout/day-1?date=${todayParts().todayStr}&autostart=true`,
      { replace: true, state: null },
    );
  });

  it('trening już trwa: wraca do niego zamiast zaczynać od nowa', async () => {
    draftFixture.draft = liveDraft('day-1');
    renderDashboard();
    await waitFor(() => expect(workoutNavigations()).toHaveLength(1));
    expect(navigateSpy).toHaveBeenCalledWith(
      `/workout/day-1?date=${todayParts().todayStr}&session=s1`,
      { replace: true, state: null },
    );
  });

  it('bez prośby ekran nigdzie nie przenosi', async () => {
    renderDashboard(null);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(workoutNavigations()).toHaveLength(0);
    expect(navigateSpy).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ state: null }));
  });

  it('nie ma czego otworzyć (pusty plan): zostaje na „Dzisiaj", a prośba znika', async () => {
    planFixture.plan = [];
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    renderDashboard();
    await waitFor(() => expect(navigateSpy).toHaveBeenCalledWith(
      { pathname: '/', search: '' },
      { replace: true, state: null },
    ));
    expect(workoutNavigations()).toHaveLength(0);
    // Tap coś jednak robi: ekran wraca na górę, do karty dnia, która mówi dlaczego.
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
    scrollTo.mockRestore();
  });

  it('prośba działa raz: kolejne odświeżenia ekranu nie otwierają treningu ponownie', async () => {
    const { rerender } = renderDashboard();
    await waitFor(() => expect(workoutNavigations()).toHaveLength(1));
    rerender(
      <MemoryRouter initialEntries={[{ pathname: '/', state: { startWorkout: true } }]}>
        <LanguageProvider>
          <UnitProvider>
            <Dashboard />
          </UnitProvider>
        </LanguageProvider>
      </MemoryRouter>,
    );
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(workoutNavigations()).toHaveLength(1);
  });
});
