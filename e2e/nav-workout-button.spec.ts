import { test, expect } from '@playwright/test';
import {
  blockFirebase,
  clearWorkoutDraftDb,
  expectHashRoute,
  expectPageRendered,
  navigateAndWait,
  setE2EAuthScenario,
  skipPreStartWarmup,
  writeWorkoutDraftDb,
} from './helpers';

// 2026-12-04 (decyzja właściciela): środek dolnego menu to przycisk „Trening".
// Otwiera to samo, co główny przycisk karty dnia na „Dzisiaj": trwający trening,
// dzisiejszą sesję albo najbliższą. Zegar strony zamrożony, żeby spec nie zależał
// od dnia tygodnia (poniedziałek = day-1 w domyślnym planie, wtorek = dzień wolny).

const E2E_UID = 'e2e-test-user';
const MONDAY = '2026-07-20';
const MONDAY_MS = new Date(`${MONDAY}T10:00:00`).getTime();
const TUESDAY_MS = new Date('2026-07-21T10:00:00').getTime();
const WEDNESDAY = '2026-07-22';

const mobileNav = (page: import('@playwright/test').Page) => page.getByRole('navigation', { name: 'Nawigacja mobilna' });

test.describe('Środkowy przycisk „Trening" w dolnym menu', () => {
  test.beforeEach(async ({ page }) => {
    await setE2EAuthScenario(page, 'active-admin');
    await blockFirebase(page);
  });

  test('dzień treningu: z dowolnej zakładki od razu startuje dzisiejszą sesję', async ({ page }) => {
    await page.clock.install({ time: MONDAY_MS });
    await navigateAndWait(page, '/profile');
    await expectPageRendered(page);

    await mobileNav(page).getByTestId('nav-workout').click();
    await expectHashRoute(page, `/workout/day-1?date=${MONDAY}`);
    // Jak „Rozpocznij trening": sesja rusza od razu (pytanie o rozgrzewkę), bez
    // dodatkowego ekranu startu.
    await skipPreStartWarmup(page);
    await expect(page.getByRole('button', { name: 'Rozpocznij trening' })).toHaveCount(0);
    // Przycisk nie jest zakładką: żadna pozycja menu nie udaje „aktywnej”.
    await expect(mobileNav(page).locator('[aria-current="page"]')).toHaveCount(0);

    await clearWorkoutDraftDb(page, E2E_UID);
  });

  test('trwający trening: przycisk wraca do sesji, a w sesji niczego nie przeładowuje', async ({ page }) => {
    await page.clock.install({ time: MONDAY_MS });
    await navigateAndWait(page, '/');
    const sessionId = `workout-${E2E_UID}-day-1-${MONDAY}`;
    await writeWorkoutDraftDb(page, {
      userId: E2E_UID,
      dayId: 'day-1',
      date: MONDAY,
      cycleId: null,
      sessionOrigin: 'remote',
      sessionId,
      remoteSessionId: sessionId,
      dirty: false,
      completedLocally: false,
      finalSyncPending: false,
      exerciseSets: { 'ex-1-1': [{ reps: 8, weight: 100, completed: true }, { reps: 8, weight: 100, completed: false }] },
      exerciseNotes: {},
      exerciseMetrics: {},
      dayNotes: '',
      skippedExercises: [],
      startedAt: MONDAY_MS - 30 * 60 * 1000,
      updatedAt: MONDAY_MS - 5 * 60 * 1000,
      lastFirebaseSyncAt: MONDAY_MS - 5 * 60 * 1000,
      version: 3,
    });
    await page.reload();
    await expectPageRendered(page);

    await mobileNav(page).getByRole('link', { name: 'Plan' }).click();
    await expectHashRoute(page, '/plan');
    await mobileNav(page).getByTestId('nav-workout').click();
    await expectHashRoute(page, `/workout/day-1?date=${MONDAY}&session=${sessionId}`);
    await expect(page.locator('.exercise-card').first()).toBeVisible();

    // Tap w „Trening" na ekranie trwającej sesji: ten sam ekran, bez nowego wpisu
    // w historii przeglądarki (czyli bez przejścia przez „Dzisiaj").
    const entries = await page.evaluate(() => window.history.length);
    await mobileNav(page).getByTestId('nav-workout').click();
    await page.waitForTimeout(500);
    await expectHashRoute(page, `/workout/day-1?date=${MONDAY}&session=${sessionId}`);
    expect(await page.evaluate(() => window.history.length)).toBe(entries);

    await clearWorkoutDraftDb(page, E2E_UID);
  });

  test('dzień wolny: przycisk otwiera najbliższą sesję, ale jej nie startuje', async ({ page }) => {
    await page.clock.install({ time: TUESDAY_MS });
    await navigateAndWait(page, '/profile');
    await expectPageRendered(page);

    await mobileNav(page).getByTestId('nav-workout').click();
    await expectHashRoute(page, `/workout/day-2?date=${WEDNESDAY}`);
    await expect(page.getByTestId('prestart-skip')).toHaveCount(0);
    await expect(page.locator('.exercise-card').first()).toBeVisible();
  });
});
