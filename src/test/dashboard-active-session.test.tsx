import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { UnitProvider } from '@/contexts/UnitContext';
import type { TrainingDay } from '@/data/trainingPlan';

// Z174: jedna prawda o aktywnej sesji na Dashboardzie. Z buildem 80 user widział
// DWA przyciski "Kontynuuj trening" (baner sync + karta dnia) i licznik
// "Odhaczone serie: 0/4" rozjechany z ekranem treningu (rozgrzewka wliczana).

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
import { workoutDraftDb } from '@/lib/workout-draft-db';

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

const provisionalDraft = (dayId: string) => ({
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
  exerciseSets: {
    'ex-a': [
      { reps: 10, weight: 20, completed: true, isWarmup: true },
      { reps: 5, weight: 100, completed: true },
      { reps: 5, weight: 100, completed: true },
      { reps: 5, weight: 100, completed: true },
      { reps: 5, weight: 100, completed: false },
    ],
  },
});

const renderDashboard = () =>
  render(
    <MemoryRouter>
      <LanguageProvider>
        <UnitProvider>
          <Dashboard />
        </UnitProvider>
      </LanguageProvider>
    </MemoryRouter>,
  );

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('app-language', 'pl');
  navigateSpy.mockClear();
  planFixture.plan = [dayForToday()];
  draftFixture.draft = null;
  draftFixture.pageDrafts = {};
  draftFixture.queue = [];
});

// 2026-11-30 (zgłoszenie właściciela): zwykłe „czeka na zapis" nie jest informacją
// dla klienta — AutoSync donosi trening do chmury w tle. Pasek z „Synchronizuj
// teraz" zostaje wyłącznie dla wpisu, którego automat nie naprawi (trwały błąd).
const permanentQueueEntry = (sessionId = 's1') => ({
  queueId: sessionId, userId: 'u1', sessionId, dayId: 'day-1', date: '2026-08-01',
  sessionOrigin: 'remote', dirty: true, finalSyncPending: true, updatedAt: 1, enqueuedAt: 1,
  retryCount: 2, lastError: 'permission-denied', lastErrorAt: 1, permanent: true,
});
const settle = async () => {
  await waitFor(() => expect(vi.mocked(workoutDraftDb.listDrafts)).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
};

describe('Bezpośrednia synchronizacja po zgłoszeniu z telefonu (2026-09-09)', () => {
  it('draft zakończony lokalnie: bez paska synchronizacji, bez centrum i kontynuacji (zapis idzie w tle)', async () => {
    draftFixture.draft = { ...provisionalDraft('day-1'), completedLocally: true, finalSyncPending: true, finalizedAt: Date.now() };
    renderDashboard();
    await settle();
    expect(screen.queryByTestId('dashboard-sync-banner')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Synchronizuj teraz' })).toBeNull();
    expect(screen.queryByText('Otwórz centrum synchronizacji')).toBeNull();
    expect(screen.queryByText('Kontynuuj trening')).toBeNull();
  });

  it('wpis trwały zachowuje ponowienie oraz dodatkową ścieżkę rozwiązania problemu', async () => {
    draftFixture.queue = [{
      queueId: 'q1', userId: 'u1', sessionId: 'q1', dayId: 'day-1', date: '2026-08-01',
      sessionOrigin: 'remote', dirty: true, finalSyncPending: true, updatedAt: 1, enqueuedAt: 1,
      retryCount: 2, lastError: 'permission-denied', lastErrorAt: 1, permanent: true,
    }];
    renderDashboard();
    await screen.findByRole('button', { name: 'Synchronizuj teraz' });
    fireEvent.click(screen.getByRole('button', { name: 'Rozwiąż problem' }));
    expect(navigateSpy).toHaveBeenLastCalledWith('/profile?section=data');
    expect(screen.queryByText('Otwórz centrum synchronizacji')).toBeNull();
  });

  it('żywy draft zachowuje kontynuację niezależnie od synchronizacji', async () => {
    draftFixture.draft = provisionalDraft('day-1');
    renderDashboard();
    await screen.findByRole('button', { name: 'Kontynuuj trening' });
    await settle();
    expect(screen.queryByTestId('dashboard-sync-banner')).toBeNull();
  });
});

describe('Z174: jedna prawda o aktywnej sesji', () => {
  it('żywy draft dzisiejszego dnia → DOKŁADNIE JEDEN przycisk "Kontynuuj trening" i licznik bez rozgrzewki', async () => {
    draftFixture.draft = provisionalDraft('day-1');
    renderDashboard();

    await waitFor(() => expect(screen.getAllByText('Kontynuuj trening').length).toBeGreaterThan(0));
    // Bez paska „Zapisano na telefonie" (2026-11-30); przycisk tylko na karcie dnia.
    await settle();
    expect(screen.queryByText('Zapisano na telefonie')).toBeNull();
    expect(screen.getAllByText('Kontynuuj trening')).toHaveLength(1);
    // 3 odhaczone robocze + 1 rozgrzewkowa → licznik pokazuje 3 (spójnie z ekranem treningu).
    expect(screen.getByText('Odhaczone serie: 3')).toBeTruthy();
  });

  it('zapisu wymagającego decyzji nie można ukryć; kontynuacja pozostaje dostępna', async () => {
    draftFixture.draft = provisionalDraft('day-1');
    draftFixture.queue = [permanentQueueEntry()];
    renderDashboard();
    await screen.findByRole('button', { name: 'Synchronizuj teraz' });
    expect(screen.queryByRole('button', { name: 'Ukryj komunikat o synchronizacji' })).toBeNull();
    expect(screen.getAllByText('Kontynuuj trening')).toHaveLength(1);
  });

  it('stary zapis ukrycia banera nie ukrywa zapisu wymagającego decyzji', async () => {
    localStorage.setItem('fittracker_sync_notice_dismissed_v1', 's1:provisional:normal:0:empty');
    draftFixture.draft = provisionalDraft('day-1');
    draftFixture.queue = [permanentQueueEntry()];
    renderDashboard();
    await screen.findByRole('button', { name: 'Synchronizuj teraz' });
    expect(screen.getByTestId('dashboard-sync-banner')).toBeInTheDocument();
  });

  it('draft INNEGO dnia planu → oddzielna kontynuacja pozostaje mimo uproszczenia banera', async () => {
    draftFixture.draft = provisionalDraft('other-day');
    renderDashboard();

    await waitFor(() => expect(screen.getAllByText('Kontynuuj trening').length).toBeGreaterThan(0));
    expect(screen.getAllByText('Kontynuuj trening')).toHaveLength(1);
    expect(screen.getByText('Rozpocznij trening')).toBeTruthy();
  });

  it('D-T2: hero przy żywym drafcie nawiguje z ?session=, nie ?autostart', async () => {
    // Kafel tygodnia (timeline) zszedł z Dashboardu w D-T2 — niezmiennik Z174
    // pilnuje jedynej pozostałej powierzchni: CTA hero dnia.
    draftFixture.draft = provisionalDraft('day-1');
    renderDashboard();
    await waitFor(() => expect(screen.getAllByText('Kontynuuj trening').length).toBeGreaterThan(0));

    fireEvent.click(screen.getAllByText('Kontynuuj trening')[0]);
    const { todayStr } = todayParts();
    expect(navigateSpy).toHaveBeenLastCalledWith(`/workout/day-1?date=${todayStr}&session=s1`);
  });

  it('bug 4: porzucony szybki trening nie odbiera sesji planu ścieżki powrotu — hero linkuje z session= sesji planu', async () => {
    const { todayStr } = todayParts();
    // Globalny pick (nowszy, dirty) wskazuje adhoc — dokładnie stan po sekwencji
    // "plan → wyjście → szybki trening → porzucenie → powrót na Dashboard".
    draftFixture.draft = { ...provisionalDraft('adhoc-999'), sessionId: 's-adhoc' };
    // Żywa sesja planu wciąż istnieje pod swoim dniem (draft per strona).
    draftFixture.pageDrafts[`day-1:${todayStr}`] = { ...provisionalDraft('day-1'), sessionId: 's-plan' };
    renderDashboard();

    await waitFor(() => expect(screen.getAllByText('Kontynuuj trening').length).toBeGreaterThan(0));
    // Jedna prawda o sesji (Z174): CTA kontynuacji tylko na karcie dnia.
    expect(screen.getAllByText('Kontynuuj trening')).toHaveLength(1);

    fireEvent.click(screen.getByText('Kontynuuj trening'));
    expect(navigateSpy).toHaveBeenLastCalledWith(`/workout/day-1?date=${todayStr}&session=s-plan`);
  });

  it('bug 4 niezmiennik: globalny pick zgodny z dniem planu ma pierwszeństwo jak dotąd', async () => {
    const { todayStr } = todayParts();
    draftFixture.draft = provisionalDraft('day-1');
    draftFixture.pageDrafts[`day-1:${todayStr}`] = { ...provisionalDraft('day-1'), sessionId: 's-inny' };
    renderDashboard();

    await waitFor(() => expect(screen.getAllByText('Kontynuuj trening').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByText('Kontynuuj trening')[0]);
    expect(navigateSpy).toHaveBeenLastCalledWith(`/workout/day-1?date=${todayStr}&session=s1`);
  });
});
