// Superserie (etap 4 budowy v3, makiety zaakceptowane przez właściciela 2026-12-03):
// para z okna wyboru trafia do planu w jednej ramce (A1/A2), a w treningu
// przerwa startuje dopiero po obwodzie.
import { test, expect, type Page } from '@playwright/test';
import { blockFirebase, navigateAndWait, skipPreStartWarmup } from './helpers';

const PULLUP = 'Podciąganie na drążku';
const ROW = 'Wiosłowanie hantlami na ławce (przodem)';

const pickerOf = (page: Page) => page.getByRole('dialog').filter({ has: page.getByTestId('exercise-picker-scroll') });

test.describe('Superserie', () => {
  test.beforeEach(async ({ page }) => {
    await blockFirebase(page);
    await page.addInitScript(() => {
      localStorage.setItem('app-language', 'pl');
      localStorage.setItem('fittracker_e2e_flag_workoutTimers', 'true');
    });
    await page.setViewportSize({ width: 393, height: 852 });
  });

  test('edytor planu: para z okna wyboru staje w ramce, da się ją rozłączyć i połączyć z powrotem', async ({ page }, testInfo) => {
    await navigateAndWait(page, '/plan/edit');
    const names = page.locator('[data-testid^="exercise-name-"]');
    await expect(names.first()).toBeVisible();
    const frames = page.getByTestId('superset-frame');
    const framesBefore = await frames.count();
    const namesBefore = await names.count();

    await page.getByRole('button', { name: 'Dodaj ćwiczenie' }).first().click();
    const picker = pickerOf(page);
    await picker.getByText(PULLUP, { exact: true }).click();
    await expect(picker.getByRole('button', { name: 'Superseria' })).toBeDisabled();
    await picker.getByText(ROW, { exact: true }).click();
    await page.screenshot({ path: testInfo.outputPath('superseria-wybor.png') });
    await picker.getByRole('button', { name: 'Superseria' }).click();
    await expect(picker).toBeHidden();

    await expect(frames).toHaveCount(framesBefore + 1);
    await expect(names).toHaveCount(namesBefore + 2);
    const frame = frames.filter({ hasText: PULLUP });
    await expect(frame).toContainText(ROW);
    await expect(frame.getByTestId('superset-join')).toHaveText(/bez przerwy/i);
    await expect(frame.locator('[data-testid^="exercise-badge-"]')).toHaveText([/^[A-Z]1$/, /^[A-Z]2$/]);
    await frame.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('superseria-plan.png') });

    // Ramka mieści się w ekranie, a kafle w środku nie są węższe od pojedynczych.
    const geometry = await page.evaluate((pullup) => {
      const frameEl = [...document.querySelectorAll<HTMLElement>('[data-testid="superset-frame"]')]
        .find((el) => el.textContent?.includes(pullup))!;
      const member = frameEl.querySelector<HTMLElement>('[data-testid^="exercise-name-"]')!.closest<HTMLElement>('.rounded-xl')!;
      const single = [...document.querySelectorAll<HTMLElement>('[data-testid^="exercise-name-"]')]
        .map((el) => el.closest<HTMLElement>('.rounded-xl')!)
        .find((el) => !el.closest('[data-testid="superset-frame"]'))!;
      const box = frameEl.getBoundingClientRect();
      return { left: box.left, right: box.right, member: member.getBoundingClientRect().width, single: single.getBoundingClientRect().width, viewport: innerWidth };
    }, PULLUP);
    expect(geometry.left).toBeGreaterThanOrEqual(0);
    expect(geometry.right).toBeLessThanOrEqual(geometry.viewport);
    expect(Math.abs(geometry.member - geometry.single)).toBeLessThanOrEqual(1);

    // Wyłączenie jednego z pary rozwiązuje superserię; ćwiczenia zostają w planie.
    await frame.getByRole('button', { name: 'Wyłącz z superserii' }).first().click();
    await expect(frames).toHaveCount(framesBefore);
    await expect(names).toHaveCount(namesBefore + 2);

    // „Połącz z następnym” na pierwszym z nich składa parę z powrotem.
    const pullupCard = names.filter({ hasText: PULLUP }).last().locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
    await pullupCard.getByRole('button', { name: 'Połącz z następnym w superserię' }).click();
    await expect(frames).toHaveCount(framesBefore + 1);
    await expect(frames.filter({ hasText: PULLUP })).toContainText(ROW);
  });

  test('trening: po serii pierwszego ćwiczenia nie ma przerwy, przerwa startuje po obwodzie', async ({ page }, testInfo) => {
    await navigateAndWait(page, '/workout/day-1');
    await page.getByRole('button', { name: 'Rozpocznij trening', exact: true }).click();
    await skipPreStartWarmup(page);

    const frame = page.getByTestId('superset-frame').first();
    await expect(frame).toBeVisible();
    await expect(frame.getByTestId('superset-label')).toHaveText(['A1', 'A2']);
    await expect(frame.getByTestId('superset-join')).toHaveText(/bez przerwy · od razu drugie ćwiczenie/i);
    await expect(frame.getByTestId('superset-rest')).toHaveText(/Przerwa \d:\d\d/i);
    const [first, second] = [frame.locator('.exercise-card').nth(0), frame.locator('.exercise-card').nth(1)];

    const checkFirstSet = async (card: typeof first) => {
      await card.getByLabel(/Set 1, (kg|lbs)/).fill('20');
      await card.getByLabel(/Set 1, Powt\./).fill('10');
      await card.getByRole('button', { name: 'Zaznacz serię jako zrobioną' }).first().click();
    };

    await first.scrollIntoViewIfNeeded();
    await checkFirstSet(first);
    // Bez przerwy: pasek nie startuje, ekran sam przechodzi do drugiego ćwiczenia.
    await expect(second.getByRole('heading')).toBeInViewport();
    await expect(page.getByTestId('rest-bar')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('superseria-trening.png') });

    await checkFirstSet(second);
    // Koniec obwodu: jedna przerwa i powrót do ćwiczenia, od którego rusza następny.
    await expect(page.getByTestId('rest-bar')).toBeVisible();
    await expect(first.getByRole('heading')).toBeInViewport();
  });

  test('trening 320 px: ramka nie wystaje poza ekran', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await navigateAndWait(page, '/workout/day-1');
    const frame = page.getByTestId('superset-frame').first();
    await frame.scrollIntoViewIfNeeded();
    const box = await frame.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
