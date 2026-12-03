// Ekran powrotu (etap 5 budowy v3): po tygodniu bez treningu „Dzisiaj" wita,
// a „Zacznij lżej" zapisuje dni przerwy jako pauzę (rampa 85% → 92%).
import { test, expect } from '@playwright/test';
import { blockFirebase, navigateAndWait } from './helpers';

const exercises = ['Przysiad ze sztangą', 'Wyciskanie sztangi na ławce płaskiej', 'Wiosłowanie sztangą']
  .map((name, index) => ({ id: `cb-ex-${index}`, name, sets: '3 x 8-10', instructions: [] }));

const lastWorkout = {
  id: 'workout-e2e-test-user-day-a-2026-11-23', userId: 'e2e-test-user', dayId: 'day-a', date: '2026-11-23',
  completed: true, startedAt: '2026-11-23T17:00:00.000Z', completedAt: '2026-11-23T18:00:00.000Z',
  exercises: exercises.map((exercise) => ({
    exerciseId: exercise.id, name: exercise.name,
    sets: [{ reps: 8, weight: 60, completed: true }, { reps: 8, weight: 60, completed: true }],
  })),
};

const planReducedMode = (page: import('@playwright/test').Page) => page.evaluate(() => {
  const raw = window.localStorage.getItem('fittracker_e2e_plan');
  return raw ? (JSON.parse(raw) as { reducedMode?: unknown }).reducedMode ?? null : null;
});

test.describe('Ekran powrotu na Dzisiaj', () => {
  test.beforeEach(async ({ page }) => {
    await blockFirebase(page);
    // Czwartek 3 grudnia; ostatni trening w poniedziałek 23 listopada = 10 dni przerwy.
    await page.clock.setFixedTime(new Date('2026-12-03T10:00:00+01:00'));
    await page.addInitScript(({ exercises, lastWorkout }) => {
      localStorage.setItem('app-language', 'pl');
      // Pomocnik e2e domyślnie ucisza kartę zaległości; tu sprawdzamy, kiedy ustępuje powrotowi.
      localStorage.setItem('fittracker_lapse_dismissed_v1', '[]');
      if (!localStorage.getItem('fittracker_e2e_plan')) {
        localStorage.setItem('fittracker_e2e_plan', JSON.stringify({
          startDate: '2026-11-02', durationWeeks: 12, name: 'Full Body',
          days: [
            { id: 'day-a', dayName: 'Poniedziałek', weekday: 'monday', focus: 'Full Body A', exercises },
            { id: 'day-b', dayName: 'Środa', weekday: 'wednesday', focus: 'Full Body B', exercises },
            { id: 'day-c', dayName: 'Piątek', weekday: 'friday', focus: 'Full Body C', exercises },
          ],
        }));
        localStorage.setItem('fittracker_e2e_workouts', JSON.stringify([lastWorkout]));
      }
    }, { exercises, lastWorkout });
    await page.setViewportSize({ width: 393, height: 852 });
  });

  test('wita po przerwie zamiast wypominać zaległość; lżejszy start zapisuje pauzę', async ({ page }, testInfo) => {
    await navigateAndWait(page, '/');
    const card = page.getByTestId('comeback-card');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Wracasz po 10 dniach');
    await expect(card).toContainText('Dobrze, że jesteś');
    await expect(page.getByTestId('lapse-status-card')).toHaveCount(0);
    // Ekran powrotu stoi w miejscu karty dnia: jeden główny przycisk na ekranie.
    await expect(page.getByTestId('dash-hero')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('powrot.png'), fullPage: true });

    // Powód jest opcjonalny; wybór pokazuje pasującą zmianę.
    await card.getByRole('button', { name: 'Wyjazd' }).click();
    await expect(card.getByTestId('comeback-follow-up')).toHaveText('Włącz urlop');

    // Najbliższa sesja jest w piątek (dziś czwartek, dzień wolny).
    await card.getByRole('button', { name: 'Zacznij lżej: Piątek' }).click();
    await expect(card).toHaveCount(0);
    await expect(page.getByTestId('dash-hero')).toBeVisible();
    await expect.poll(() => planReducedMode(page)).toEqual({ startDate: '2026-11-24', endDate: '2026-12-02', level: 'pause' });
    // Dni przerwy są pauzą, więc zaległość z nich też nie wraca.
    await expect(page.getByTestId('lapse-status-card')).toHaveCount(0);

    await page.reload();
    await expect(page.locator('#root > *').first()).toBeAttached();
    await expect(page.getByTestId('dash-status-slot').getByTestId('comeback-card')).toHaveCount(0);
  });

  test('„Wolę zacząć jak w planie" zamyka ekran na stałe dla tej przerwy i nie zmienia planu', async ({ page }) => {
    await navigateAndWait(page, '/');
    await page.getByTestId('comeback-keep-plan').click();
    await expect(page.getByTestId('comeback-card')).toHaveCount(0);
    expect(await planReducedMode(page)).toBeNull();
    // Bez ekranu powrotu wraca zwykła karta zaległości.
    await expect(page.getByTestId('lapse-status-card')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('lapse-status-card')).toBeVisible();
    await expect(page.getByTestId('comeback-card')).toHaveCount(0);
  });

  test('w dniu treningu „Zacznij lżej" prowadzi od razu do podglądu dzisiejszej sesji', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-04T10:00:00+01:00'));
    await navigateAndWait(page, '/');
    await page.getByRole('button', { name: 'Zacznij lżej: Piątek' }).click();
    await expect(page).toHaveURL(/\/day$/);
    await expect(page.getByText('Full Body C', { exact: true })).toBeVisible();
    await expect.poll(() => planReducedMode(page)).toEqual({ startDate: '2026-11-24', endDate: '2026-12-03', level: 'pause' });
  });

  test('320 px: karta mieści się w ekranie', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await navigateAndWait(page, '/');
    await expect(page.getByTestId('comeback-card')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
