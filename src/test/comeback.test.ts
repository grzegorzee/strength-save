// Ekran powrotu (etap 5 budowy v3): kiedy „Dzisiaj" wita po przerwie i jakie
// okno lżejszego startu zapisuje. Lżejszy start = istniejąca rampa trybu
// lżejszego (85% → 92% → 100%), bez nowego mechanizmu.
import { describe, expect, it } from 'vitest';
import { buildComebackWindow, COMEBACK_MIN_DAYS, detectComeback } from '@/lib/comeback';
import { reducedModeAdviceFactor, sanitizeReducedMode } from '@/lib/reduced-mode';

const base = { completedDates: ['2026-11-10', '2026-11-24'], todayISO: '2026-12-03' };

describe('detectComeback', () => {
  it('po tygodniu bez treningu zwraca liczbę dni i datę ostatniego treningu', () => {
    expect(detectComeback(base)).toEqual({ lastWorkoutDate: '2026-11-24', daysAway: 9 });
  });

  it(`krótsza przerwa niż ${COMEBACK_MIN_DAYS} dni to nie powrót`, () => {
    expect(detectComeback({ ...base, todayISO: '2026-11-30' })).toBeNull();
    expect(detectComeback({ ...base, todayISO: '2026-12-01' })).not.toBeNull();
  });

  it('konto bez żadnego treningu nie „wraca"', () => {
    expect(detectComeback({ completedDates: [], todayISO: '2026-12-03' })).toBeNull();
  });

  it('ignoruje daty z przyszłości (zegar telefonu, inna strefa)', () => {
    expect(detectComeback({ ...base, completedDates: ['2026-11-24', '2026-12-09'] }))
      .toEqual({ lastWorkoutDate: '2026-11-24', daysAway: 9 });
  });

  it('odrzucony ekran nie wraca dla tej samej przerwy, ale wraca po następnej', () => {
    expect(detectComeback({ ...base, dismissedAnchor: '2026-11-24' })).toBeNull();
    expect(detectComeback({ ...base, dismissedAnchor: '2026-11-10' })).not.toBeNull();
  });

  it('urlop albo tryb lżejszy po ostatnim treningu wyłącza ekran (przerwa była zgłoszona)', () => {
    expect(detectComeback({ ...base, vacation: { startDate: '2026-11-25', endDate: '2026-12-01', activity: 'none', extendedWeeks: 1 } })).toBeNull();
    expect(detectComeback({ ...base, reducedMode: { startDate: '2026-12-01', endDate: '2026-12-06', level: 'lighter' } })).toBeNull();
    // Stare okno sprzed ostatniego treningu nie ma znaczenia.
    expect(detectComeback({ ...base, reducedMode: { startDate: '2026-11-01', endDate: '2026-11-05', level: 'pause' } })).not.toBeNull();
  });

  // Zgłoszenie z kontroli przed wysyłką (2026-12-03): kto trenuje raz w tygodniu,
  // ma 7 dni między sesjami co tydzień. To rytm, nie przerwa.
  it('tydzień między sesjami bez opuszczonej zaplanowanej sesji to nie powrót', () => {
    const mondaysOnly = (dateISO: string) => new Date(`${dateISO}T12:00:00`).getDay() === 1;
    expect(detectComeback({ completedDates: ['2026-11-23'], todayISO: '2026-11-30', isPlannedDate: mondaysOnly })).toBeNull();
    // Dwa tygodnie później poniedziałek 30.11 został opuszczony: to już powrót.
    expect(detectComeback({ completedDates: ['2026-11-23'], todayISO: '2026-12-07', isPlannedDate: mondaysOnly }))
      .toEqual({ lastWorkoutDate: '2026-11-23', daysAway: 14 });
  });

  it('dzisiejsza sesja i dzień ostatniego treningu nie liczą się jako opuszczone', () => {
    const seen: string[] = [];
    detectComeback({ ...base, isPlannedDate: (dateISO) => { seen.push(dateISO); return false; } });
    expect(seen[0]).toBe('2026-11-25');
    expect(seen.at(-1)).toBe('2026-12-02');
  });

  it('liczy dni kalendarzowe także przez zmianę czasu', () => {
    expect(detectComeback({ completedDates: ['2026-10-20'], todayISO: '2026-10-27' })?.daysAway).toBe(7);
    expect(detectComeback({ completedDates: ['2026-03-25'], todayISO: '2026-04-01' })?.daysAway).toBe(7);
  });
});

describe('buildComebackWindow', () => {
  const window = buildComebackWindow('2026-11-24', '2026-12-03');

  it('obejmuje dni przerwy: od dnia po ostatnim treningu do wczoraj, jako pauza', () => {
    expect(window).toEqual({ startDate: '2026-11-25', endDate: '2026-12-02', level: 'pause' });
    expect(sanitizeReducedMode(window)).toEqual(window);
  });

  it('po zapisaniu okna ekran powrotu znika, a pierwsze dwie sesje ćwiczenia idą rampą 85% i 92%', () => {
    expect(detectComeback({ ...base, reducedMode: window })).toBeNull();
    const session = (date: string) => ({
      date, completed: true,
      exercises: [{ exerciseId: 'ex-1', sets: [{ reps: 8, weight: 50, completed: true }] }],
    });
    const factor = (workouts: ReturnType<typeof session>[]) => reducedModeAdviceFactor({
      mode: window, todayISO: '2026-12-03', workouts, exerciseId: 'ex-1',
    });
    expect(factor([session('2026-11-24')])).toEqual({ factor: 0.85, phase: 'ramp' });
    expect(factor([session('2026-11-24'), session('2026-12-03')])).toEqual({ factor: 0.92, phase: 'ramp' });
    expect(factor([session('2026-11-24'), session('2026-12-03'), session('2026-12-05')])).toBeNull();
  });
});
