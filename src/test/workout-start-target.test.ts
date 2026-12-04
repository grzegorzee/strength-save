// Środkowy przycisk „Trening" w dolnym menu (decyzja właściciela 2026-12-04):
// „otwiera dzisiejszy albo trwający trening". Cel jest ten sam, co głównego
// przycisku karty dnia na „Dzisiaj"; gdy nie ma czego otworzyć (urlop, plan
// jeszcze nie ruszył, ekran powrotu czeka na decyzję), zostajemy na „Dzisiaj".
import { describe, expect, it } from 'vitest';
import { isOnOngoingWorkout, resolveWorkoutStartTarget } from '@/lib/workout-start-target';
import type { ActiveWorkoutDraft } from '@/lib/workout-draft-db';

const TODAY = '2026-12-04';
const NOW = Date.parse('2026-12-04T10:00:00');

const draft = (overrides: Partial<ActiveWorkoutDraft> = {}): ActiveWorkoutDraft => ({
  sessionId: 's1',
  userId: 'u1',
  dayId: 'day-1',
  date: TODAY,
  dirty: true,
  sessionOrigin: 'provisional',
  completedLocally: false,
  finalSyncPending: false,
  updatedAt: NOW - 60_000,
  version: 1,
  exerciseSets: {},
  ...overrides,
} as ActiveWorkoutDraft);

const base = {
  todayISO: TODAY,
  now: NOW,
  activeDraft: null,
  todayPlanDraft: null,
  comebackPending: false,
};

describe('cel środkowego przycisku „Trening"', () => {
  it('dzień treningu bez szkicu: start dzisiejszej sesji, jak „Rozpocznij trening"', () => {
    expect(resolveWorkoutStartTarget({ ...base, today: { type: 'training', dayId: 'day-1', dateStr: TODAY } }))
      .toBe(`/workout/day-1?date=${TODAY}&autostart=true`);
  });

  it('dzisiejszy trening już trwa: powrót do niego, jak „Kontynuuj trening"', () => {
    expect(resolveWorkoutStartTarget({
      ...base,
      today: { type: 'training', dayId: 'day-1', dateStr: TODAY },
      activeDraft: draft(),
    })).toBe(`/workout/day-1?date=${TODAY}&session=s1`);
  });

  it('globalny szkic wskazuje inną sesję, ale dzień planu ma własny żywy szkic: wraca do dnia planu', () => {
    expect(resolveWorkoutStartTarget({
      ...base,
      today: { type: 'training', dayId: 'day-1', dateStr: TODAY },
      activeDraft: draft({ dayId: 'quick', sessionId: 'q1', completedLocally: true }),
      todayPlanDraft: draft({ sessionId: 's2', dirty: false, sessionOrigin: 'remote' }),
    })).toBe(`/workout/day-1?date=${TODAY}&session=s2`);
  });

  it('trwa trening z innego dnia (np. szybki trening): pierwszeństwo ma trwający', () => {
    expect(resolveWorkoutStartTarget({
      ...base,
      today: { type: 'rest', next: { day: { id: 'day-2' }, dateKey: '2026-12-05' } },
      activeDraft: draft({ dayId: 'quick-1', sessionId: 'q1' }),
    })).toBe(`/workout/quick-1?date=${TODAY}&session=q1`);
  });

  it('dzień wolny albo trening już zrobiony: najbliższa sesja, jak „Otwórz sesję"', () => {
    for (const type of ['rest', 'completed'] as const) {
      expect(resolveWorkoutStartTarget({
        ...base,
        today: { type, next: { day: { id: 'day-2' }, dateKey: '2026-12-05' } },
      })).toBe('/workout/day-2?date=2026-12-05');
    }
  });

  it('ukończony albo czekający na zapis szkic to nie jest trwający trening', () => {
    expect(resolveWorkoutStartTarget({
      ...base,
      today: { type: 'completed', next: { day: { id: 'day-2' }, dateKey: '2026-12-05' } },
      activeDraft: draft({ completedLocally: true, finalSyncPending: true }),
    })).toBe('/workout/day-2?date=2026-12-05');
  });

  it('ekran powrotu po przerwie czeka na decyzję: zostajemy na „Dzisiaj"', () => {
    expect(resolveWorkoutStartTarget({
      ...base,
      today: { type: 'training', dayId: 'day-1', dateStr: TODAY },
      comebackPending: true,
    })).toBeNull();
  });

  it('urlop, plan przed startem, koniec planu: nie ma czego otworzyć', () => {
    expect(resolveWorkoutStartTarget({ ...base, today: { type: 'break', next: { day: { id: 'day-2' }, dateKey: '2026-12-12' } } })).toBeNull();
    expect(resolveWorkoutStartTarget({ ...base, today: { type: 'preStart' } })).toBeNull();
    expect(resolveWorkoutStartTarget({ ...base, today: { type: 'rest', next: null } })).toBeNull();
  });
});

// Dolne menu jest widoczne także w sesji. Tap w „Trening" na ekranie trwającego
// treningu nie może przeładować ekranu (znikłaby pozycja przewijania i otwarte
// okna): przycisk prowadzi tam, gdzie użytkownik już jest.
describe('„Trening" na ekranie trwającego treningu', () => {
  const at = (pathname: string, search: string, active: ActiveWorkoutDraft | null) => (
    isOnOngoingWorkout({ draft: active, pathname, search, todayISO: TODAY })
  );

  it('ten sam dzień i data co trwający szkic: jesteś na miejscu', () => {
    expect(at('/workout/day-1', `?date=${TODAY}`, draft())).toBe(true);
    expect(at('/workout/day-1', `?date=${TODAY}&session=s1`, draft())).toBe(true);
    // Adres bez daty oznacza dzisiejszą sesję.
    expect(at('/workout/day-1', '', draft())).toBe(true);
  });

  it('podgląd innego dnia albo innej daty: przycisk ma zaprowadzić do trwającego', () => {
    expect(at('/workout/day-2', `?date=${TODAY}`, draft())).toBe(false);
    expect(at('/workout/day-1', '?date=2026-12-08', draft())).toBe(false);
    expect(at('/workout/day-1', '', draft({ date: '2026-12-03' }))).toBe(false);
  });

  it('brak szkicu, szkic ukończony albo inny ekran: zwykła droga przez „Dzisiaj"', () => {
    expect(at('/workout/day-1', `?date=${TODAY}`, null)).toBe(false);
    expect(at('/workout/day-1', `?date=${TODAY}`, draft({ completedLocally: true }))).toBe(false);
    expect(at('/workout/day-1', `?date=${TODAY}`, draft({ finalSyncPending: true }))).toBe(false);
    expect(at('/plan', '', draft())).toBe(false);
  });
});
