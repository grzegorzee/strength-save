// 2026-11-30 (zgłoszenie właściciela, iPhone, zrzut IMG_3059): nakładka „Nowy
// rekord" nie zakrywała całego ekranu — nad nią było widać 24 px strony
// z przyciskiem „Metryki". Przyczyna: `space-y-6` kontenera treningu dokładało
// margin-top warstwom `position: fixed`, które są jego dziećmi.
import { test, expect } from '@playwright/test';
import {
  blockFirebase, navigateAndWait, setE2EWorkouts, skipPreStartWarmup, localDaysAgo, localToday,
} from './helpers';

const previousWorkout = {
  id: 'live-pr-prev',
  userId: 'e2e-test-user',
  dayId: 'day-1',
  dayName: 'Poniedziałek',
  date: localDaysAgo(7),
  completed: true,
  durationSec: 3600,
  exercises: [{
    exerciseId: 'ex-1-1',
    name: 'Wyciskanie hantli (Lekki skos)',
    sets: [{ reps: 8, weight: 60, completed: true }],
  }],
};

for (const viewport of [{ width: 393, height: 852 }, { width: 320, height: 568 }]) {
  test(`rekord w trakcie serii zakrywa cały ekran (${viewport.width}x${viewport.height})`, async ({ page }, testInfo) => {
    await blockFirebase(page);
    await page.addInitScript(() => localStorage.setItem('app-language', 'pl'));
    await page.setViewportSize(viewport);
    await setE2EWorkouts(page, [previousWorkout]);
    await navigateAndWait(page, `/workout/day-1?date=${localToday()}`);
    await page.getByRole('button', { name: 'Rozpocznij trening', exact: true }).click();
    await skipPreStartWarmup(page);

    const card = page.locator('.exercise-card').first();
    await card.getByRole('textbox', { name: /Set 1, kg/ }).fill('70');
    await card.getByRole('spinbutton', { name: /Set 1, Powt\./ }).fill('8');
    // Strona przewinięta jak na siłowni: nad nakładką NIE może zostać treść.
    await page.evaluate(() => window.scrollBy(0, 120));
    await card.getByRole('button', { name: /^Zaznacz serię/ }).first().click();

    const overlay = page.getByTestId('live-pr-celebration');
    await expect(overlay).toBeVisible();
    await expect(overlay).toContainText('70 kg');

    // Dowód wizualny do przeglądu przed wydaniem (katalog wyników testu, poza repo).
    await page.screenshot({ path: testInfo.outputPath('live-pr-overlay.png') });

    // Warstwa leży bezpośrednio w <body>: `space-y-6` kontenera treningu nie
    // dokłada jej już margin-top (to on odsłaniał 24 px strony u góry).
    expect(await overlay.evaluate((el) => el.parentElement === document.body)).toBe(true);
    const box = await overlay.boundingBox();
    expect(box).not.toBeNull();
    expect(Math.round(box!.x)).toBe(0);
    expect(Math.round(box!.y)).toBe(0);
    expect(Math.round(box!.width)).toBe(viewport.width);
    expect(Math.round(box!.height)).toBe(viewport.height);

    // Każdy punkt ekranu trafia w nakładkę, nie w kartę ćwiczenia pod spodem.
    const covered = await page.evaluate(() => {
      const points: Array<[number, number]> = [
        [8, 1], [innerWidth / 2, 1], [innerWidth - 8, 1],
        [8, innerHeight / 2], [innerWidth - 8, innerHeight / 2],
        [8, innerHeight - 2], [innerWidth / 2, innerHeight - 2], [innerWidth - 8, innerHeight - 2],
      ];
      return points.map(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-testid="live-pr-celebration"]'));
    });
    expect(covered).toEqual(Array(8).fill(true));

    // Tap przy samej górnej krawędzi (tam, gdzie było widać „Metryki") zamyka rekord,
    // a nie klika w przycisk strony pod spodem.
    await page.mouse.click(viewport.width / 2, 2);
    await expect(overlay).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Ta sama przyczyna w sąsiedniej warstwie: pełnoekranowa przerwa też zaczyna
    // się od samej góry ekranu.
    await page.getByRole('button', { name: 'Rozwiń timer przerwy' }).click();
    const rest = await page.getByTestId('rest-fullscreen').boundingBox();
    expect(Math.round(rest!.y)).toBe(0);
    expect(Math.round(rest!.height)).toBe(viewport.height);
  });
}
