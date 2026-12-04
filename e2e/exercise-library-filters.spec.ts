// Baza ćwiczeń: ten sam przycisk filtrów co w oknie wyboru ćwiczeń (propozycja v3:
// „Ten sam przycisk filtrów trafi też tutaj"). Filtr działa na całą bazę.
import { test, expect } from '@playwright/test';
import { blockFirebase, expectPageRendered, navigateAndWait } from './helpers';

test.describe('Baza ćwiczeń: filtry', () => {
  test.beforeEach(async ({ page }) => {
    await blockFirebase(page);
    await page.addInitScript(() => localStorage.setItem('app-language', 'pl'));
  });

  for (const viewport of [{ width: 393, height: 852 }, { width: 320, height: 568 }]) {
    test(`przycisk obok wyszukiwarki, arkusz zawęża całą bazę, kafel zdejmuje filtr (${viewport.width}x${viewport.height})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await navigateAndWait(page, '/exercises');
      await expectPageRendered(page);

      // Przycisk stoi w jednym rzędzie z wyszukiwarką i ma 44 px dotyku.
      const button = page.getByTestId('library-filters-button');
      const search = page.getByTestId('exercise-search');
      const buttonBox = (await button.boundingBox())!;
      const searchBox = (await search.boundingBox())!;
      expect(buttonBox.width).toBeGreaterThanOrEqual(44);
      expect(buttonBox.height).toBeGreaterThanOrEqual(44);
      expect(buttonBox.x).toBeGreaterThanOrEqual(searchBox.x + searchBox.width);
      expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(viewport.width);
      expect(Math.abs((buttonBox.y + buttonBox.height / 2) - (searchBox.y + searchBox.height / 2))).toBeLessThanOrEqual(2);
      await expect(page.getByTestId('exercise-group-tile').first()).toBeVisible();

      await button.click();
      const sheet = page.getByTestId('library-filters-sheet');
      await expect(sheet).toBeVisible();
      await sheet.getByRole('tab', { name: 'Sprzęt' }).click();
      await sheet.getByRole('button', { name: 'Kettlebell', exact: true }).click();
      await expect(sheet.getByRole('tab', { name: 'Sprzęt · 1' })).toBeVisible();
      // Arkusz mieści się w ekranie, nic nie wystaje w bok.
      const sheetBox = (await sheet.boundingBox())!;
      expect(sheetBox.y).toBeGreaterThanOrEqual(0);
      expect(sheetBox.x + sheetBox.width).toBeLessThanOrEqual(viewport.width + 0.5);
      const show = sheet.getByRole('button', { name: /^Pokaż wyniki \(\d+\)$/ });
      const expectedCount = Number((await show.textContent())!.match(/\((\d+)\)/)![1]);
      expect(expectedCount).toBeGreaterThan(0);
      await show.click();
      await expect(sheet).toBeHidden();

      // Płaska lista wyników zamiast kafli grup; licznik i kafel aktywnego filtra.
      const results = page.getByTestId('library-results');
      await expect(results).toBeVisible();
      await expect(page.getByTestId('exercise-group-tile')).toHaveCount(0);
      await expect(page.getByTestId('library-filters-count')).toHaveText('1');
      // Na liście jest dokładnie tyle ćwiczeń, ile zapowiedział przycisk arkusza
      // (dużo mniej niż cała baza).
      const names = await results.getByRole('heading', { level: 3 }).allTextContents();
      expect(names.length).toBe(expectedCount);
      expect(names.length).toBeLessThan(100);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

      // Filtr łączy się z wyszukiwaniem: fraza z pierwszego wyniku zawęża listę dalej.
      const word = names[0].trim().split(/\s+/)[0];
      await search.fill(word);
      const narrowed = await results.getByRole('heading', { level: 3 }).allTextContents();
      expect(narrowed.length).toBeGreaterThan(0);
      expect(narrowed.length).toBeLessThanOrEqual(names.length);
      for (const name of narrowed) expect(name.toLowerCase()).toContain(word.toLowerCase());
      await search.fill('');
      await expect(results.getByRole('heading', { level: 3 })).toHaveCount(expectedCount);

      // Zdjęcie filtra kaflem wraca do kafli grup.
      await page.getByRole('button', { name: 'Usuń filtr: Kettlebell' }).click();
      await expect(results).toHaveCount(0);
      await expect(page.getByTestId('library-filters-count')).toHaveCount(0);
      await expect(page.getByTestId('exercise-group-tile').first()).toBeVisible();
    });
  }
});
