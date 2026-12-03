// v3 okna wyboru ćwiczeń (makiety zaakceptowane przez właściciela 2026-12-03):
// miniatury, wybór kilku naraz, arkusz filtrów NAD oknem, zamiana nadal pojedyncza.
import { test, expect, type Page } from '@playwright/test';
import { blockFirebase, navigateAndWait, clearWorkoutDraftDb, readWorkoutDraftDb } from './helpers';

const BENCH = 'Wyciskanie sztangi na ławce płaskiej';
const PULLUP = 'Podciąganie na drążku';
const ROW = 'Wiosłowanie hantlami na ławce (przodem)';

const pickerOf = (page: Page) => page.getByRole('dialog').filter({ has: page.getByTestId('exercise-picker-scroll') });

test.describe('Okno wyboru ćwiczeń v3', () => {
  test.beforeEach(async ({ page }) => {
    await blockFirebase(page);
    await page.addInitScript(() => localStorage.setItem('app-language', 'pl'));
    await page.setViewportSize({ width: 393, height: 852 });
  });

  test('edytor planu: filtr partii w arkuszu, dwa ćwiczenia jednym „Dodaj 2”', async ({ page }, testInfo) => {
    await navigateAndWait(page, '/plan/edit');
    const names = page.locator('[data-testid^="exercise-name-"]');
    await expect(names.first()).toBeVisible();
    const before = { pullup: await names.filter({ hasText: PULLUP }).count(), row: await names.filter({ hasText: ROW }).count(), all: await names.count() };
    await page.getByRole('button', { name: 'Dodaj ćwiczenie' }).first().click();
    const picker = pickerOf(page);
    await expect(picker.getByRole('heading', { name: 'Dodaj ćwiczenia' })).toBeVisible();
    await expect(picker.getByTestId('picker-multi-footer')).toHaveCount(0);

    // Każdy wiersz ma miniaturę i mieści się w oknie (nic nie wystaje w bok).
    const firstRow = picker.getByTestId('picker-row').first();
    await expect(firstRow.getByTestId('exercise-thumb')).toBeVisible();
    const overflow = await picker.evaluate((el) => [...el.querySelectorAll<HTMLElement>('[data-testid="picker-row"]')]
      .slice(0, 12)
      .filter((row) => row.scrollWidth > row.clientWidth + 1).length);
    expect(overflow).toBe(0);

    // Arkusz filtrów leży NAD oknem wyboru i go nie zamyka.
    await picker.getByTestId('picker-filters-button').click();
    const sheet = page.getByTestId('picker-filters-sheet');
    await expect(sheet).toBeVisible();
    await expect(page.getByTestId('exercise-picker-scroll')).toBeAttached();
    const layers = await page.evaluate(() => {
      const z = (el: Element | null) => Number(getComputedStyle(el as Element).zIndex);
      return {
        sheet: z(document.querySelector('[data-testid="picker-filters-sheet"]')),
        picker: z(document.querySelector('[data-testid="exercise-picker-scroll"]')!.closest('[role="dialog"]')),
      };
    });
    expect(layers.sheet).toBeGreaterThan(layers.picker);
    await sheet.getByRole('button', { name: 'Plecy' }).click();
    await expect(sheet.getByRole('button', { name: 'Plecy' })).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: testInfo.outputPath('v3-filtry.png') });

    // Escape zamyka tylko arkusz (Android Back idzie tą samą drogą: najwyższa warstwa).
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(picker).toBeVisible();
    await expect(picker.getByTestId('picker-filters-count')).toHaveText('1');
    await expect(picker.getByRole('button', { name: 'Usuń filtr: Plecy' })).toBeVisible();
    await expect(picker.getByText(BENCH)).toHaveCount(0);

    await picker.getByText(PULLUP, { exact: true }).click();
    await picker.getByText(ROW, { exact: true }).click();
    await expect(picker.getByText('Wybrane: 2')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('v3-wybor.png') });
    await picker.getByRole('button', { name: 'Dodaj 2' }).click();
    await expect(picker).toBeHidden();

    // Oba trafiły do planu (po jednym), nic nie zniknęło, id się nie powtarzają.
    await expect(names).toHaveCount(before.all + 2);
    await expect(names.filter({ hasText: PULLUP })).toHaveCount(before.pullup + 1);
    await expect(names.filter({ hasText: ROW })).toHaveCount(before.row + 1);
    const ids = await names.evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
    expect(new Set(ids).size).toBe(ids.length);
  });

  for (const viewport of [{ width: 393, height: 852 }, { width: 320, height: 568 }]) {
    test(`filtry: zakładki Sprzęt i Ruch zawężają listę, arkusz nie skacze (${viewport.width}x${viewport.height})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await navigateAndWait(page, '/plan/edit');
      await page.getByRole('button', { name: 'Dodaj ćwiczenie' }).first().click();
      const picker = pickerOf(page);
      await picker.getByTestId('picker-filters-button').click();
      const sheet = page.getByTestId('picker-filters-sheet');
      await expect(sheet).toBeVisible();
      const sheetTop = async () => Math.round((await sheet.boundingBox())!.y);
      // Animacja wjazdu arkusza musi się skończyć, zanim porównamy położenie.
      await expect.poll(async () => { const a = await sheetTop(); await page.waitForTimeout(150); return a === await sheetTop(); }).toBe(true);
      const top = await sheetTop();

      await sheet.getByRole('tab', { name: /Sprzęt/ }).click();
      await expect(sheet.getByTestId('picker-equipment-grid').getByRole('button')).toHaveCount(9);
      expect(await sheetTop()).toBe(top);
      await sheet.getByRole('button', { name: 'Hantle' }).click();
      await sheet.getByRole('tab', { name: /Ruch/ }).click();
      await expect(sheet.getByTestId('picker-movement-grid').getByRole('button')).toHaveCount(10);
      expect(await sheetTop()).toBe(top);
      await sheet.getByRole('button', { name: 'Wykrok', exact: true }).click();
      await expect(sheet.getByRole('tab', { name: 'Sprzęt · 1' })).toBeVisible();
      await expect(sheet.getByRole('tab', { name: 'Ruch · 1' })).toBeVisible();

      // Nic w arkuszu nie wystaje w bok ani poza ekran; przyciski stopki są widoczne.
      const layout = await sheet.evaluate((el) => ({
        overflowX: el.scrollWidth > el.clientWidth + 1,
        clipped: [...el.querySelectorAll<HTMLElement>('button, [role="tab"]')]
          .filter((node) => node.offsetParent !== null && node.scrollWidth > node.clientWidth + 1)
          .map((node) => node.textContent),
        bottom: Math.round(el.getBoundingClientRect().bottom),
      }));
      expect(layout.overflowX).toBe(false);
      expect(layout.clipped).toEqual([]);
      expect(layout.bottom).toBeLessThanOrEqual(viewport.height);
      await page.mouse.move(2, 2);
      await page.waitForTimeout(250);
      await page.screenshot({ path: testInfo.outputPath('v3-filtry-ruch.png') });

      await sheet.getByRole('button', { name: /Pokaż wyniki/ }).click();
      await expect(sheet).toBeHidden();
      await expect(picker.getByTestId('picker-filters-count')).toHaveText('2');
      await expect(picker.getByText('Wykroki bułgarskie', { exact: true })).toBeVisible();
      await expect(picker.getByText('Wykroki w tył ze sztangą', { exact: true })).toHaveCount(0);
      await expect(picker.getByText(/· Hantle$/).first()).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('v3-lista-po-filtrach.png') });
    });
  }

  test('edytor planu: zamiana zostaje pojedyncza (tap wybiera i zamyka)', async ({ page }) => {
    await navigateAndWait(page, '/plan/edit');
    const firstName = await page.locator('[data-testid^="exercise-name-"]').first().innerText();
    await page.getByRole('button', { name: /Zamień/ }).first().click();
    const picker = pickerOf(page);
    await expect(picker).toBeVisible();
    await picker.getByPlaceholder(/Szukaj/).fill('pompki na kolanach');
    await picker.getByText('Pompki na kolanach', { exact: true }).click();
    await expect(picker).toBeHidden();
    await expect(page.locator('[data-testid^="exercise-name-"]').first()).toHaveText('Pompki na kolanach');
    expect(firstName).not.toBe('Pompki na kolanach');
  });

  test('szybki trening: dwa ćwiczenia naraz → oba w szkicu → po przeładowaniu oba zostają', async ({ page }) => {
    await navigateAndWait(page, '/');
    await clearWorkoutDraftDb(page, 'e2e-test-user');
    await page.getByTestId('quick-workout-start').click();
    await expect(page).toHaveURL(/adhoc-/);
    await page.getByTestId('prestart-skip').click({ timeout: 10_000 });
    await expect(page.getByTestId('prestart-sheet')).toHaveCount(0);

    await page.getByTestId('adhoc-add-exercise').click();
    const picker = pickerOf(page);
    await picker.getByPlaceholder(/Szukaj/).fill('wyciskanie sztangi na lawce plaskiej');
    await picker.getByText(BENCH, { exact: true }).click();
    await picker.getByPlaceholder(/Szukaj/).fill('wioslowanie hantlami');
    await picker.getByText(ROW, { exact: true }).click();
    await picker.getByRole('button', { name: 'Dodaj 2' }).click();
    await expect(picker).toBeHidden();

    await expect(page.getByRole('heading', { name: BENCH })).toBeVisible();
    await expect(page.getByRole('heading', { name: ROW })).toBeVisible();

    // Szkic ma OBA ćwiczenia z nazwami (pętla po starym handlerze gubiłaby pierwszą nazwę).
    type DraftShape = { exerciseSets?: Record<string, unknown[]>; exerciseNames?: Record<string, string> } | null;
    await expect.poll(async () => {
      const draft = await readWorkoutDraftDb(page, 'e2e-test-user') as DraftShape;
      const ids = Object.keys(draft?.exerciseSets ?? {});
      return ids.map((id) => draft?.exerciseNames?.[id]).sort();
    }, { timeout: 10_000 }).toEqual([ROW, BENCH].sort());

    await page.reload();
    await expect(page.getByRole('heading', { name: BENCH })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: ROW })).toBeVisible();
    await expect(page.locator('.exercise-card')).toHaveCount(2);
  });
});
