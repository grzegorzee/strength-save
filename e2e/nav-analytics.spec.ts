import { test, expect } from '@playwright/test';
import { blockFirebase, expectHashRoute, navigateAndWait, setE2EAuthScenario } from './helpers';

// D-T1/X51: dolny pasek prowadzi do Postępów (od 2026-12-04 także do Historii). Legacy /analytics przekierowuje
// do wspólnego ekranu i zachowuje wybór zakładki w query.
test.describe('Nawigacja Postępów', () => {
  test('mobile tab bar otwiera Postępy; Historia jest piątym widokiem Postępów', async ({ page }) => {
    await blockFirebase(page);
    await setE2EAuthScenario(page, 'active-user');
    await navigateAndWait(page, '/');

    // 2026-12-04: środek paska to przycisk „Trening", Historia przeszła do Postępów.
    const mobileNav = page.getByRole('navigation', { name: 'Nawigacja mobilna' });
    await expect(mobileNav.getByRole('link', { name: /Historia/i })).toHaveCount(0);
    await expect(mobileNav.getByTestId('nav-workout')).toBeVisible();
    await expect(mobileNav.getByRole('link', { name: /Dzisiaj/i })).toBeVisible();
    await expect(mobileNav.getByRole('link', { name: /Analityka/i })).toHaveCount(0);
    await mobileNav.getByRole('link', { name: 'Postępy', exact: true }).click();

    await expectHashRoute(page, '/achievements');
    const progressTabs = page.getByRole('tablist', { name: 'Postępy' });
    await expect(progressTabs.getByRole('tab')).toHaveCount(5);
    await expect(progressTabs.getByRole('tab', { name: 'Wyniki', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(progressTabs.getByRole('tab', { name: 'Wykresy', exact: true })).toBeVisible();
    await expect(progressTabs.getByRole('tab', { name: 'Rekordy', exact: true })).toBeVisible();
    await expect(progressTabs.getByRole('tab', { name: 'Odznaki', exact: true })).toBeVisible();

    await progressTabs.getByRole('tab', { name: 'Historia', exact: true }).click();
    await expectHashRoute(page, '/history');
    await expect(page.getByTestId('progress-view-history')).toHaveAttribute('aria-selected', 'true');
    await expect(mobileNav.getByRole('link', { name: 'Postępy', exact: true })).toHaveAttribute('aria-current', 'page');
    // Powrót z Historii do innego widoku Postępów tym samym rzędem zakładek.
    await page.getByTestId('progress-view-records').click();
    await expectHashRoute(page, '/achievements?view=records');
  });

  // Pięć słów nie zawsze się mieści: wąski telefon i powiększony tekst systemowy.
  // Historia nie ma już innego wejścia na telefonie, więc jej zakładka nie może
  // wyjść poza ekran.
  for (const [language, width] of [['pl', 320], ['en', 320], ['pl', 390]] as const) {
    test(`pięć zakładek Postępów mieści się na ekranie ${width} px, także przy dużym tekście: ${language.toUpperCase()}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.addInitScript((value) => localStorage.setItem('app-language', value), language);
      await blockFirebase(page);
      await setE2EAuthScenario(page, 'active-user');
      await navigateAndWait(page, '/achievements');

      const tabs = page.getByRole('tab');
      await expect(tabs).toHaveCount(5);
      const boxes = async () => tabs.evaluateAll((elements) => elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: Math.round(rect.top), width: rect.width, height: rect.height };
      }));

      // Zwykły tekst: jeden rząd, wszystko w ekranie, dotyk co najmniej 44 px.
      const normal = await boxes();
      expect(new Set(normal.map((box) => box.top)).size, JSON.stringify(normal)).toBe(1);
      for (const box of normal) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width + 0.5);
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }

      // Tekst 160%: rząd się zawija, ale żadna zakładka nie wychodzi poza ekran.
      await page.addStyleTag({ content: '[role="tab"] { font-size: 17.6px !important; }' });
      const large = await boxes();
      expect(new Set(large.map((box) => box.top)).size, JSON.stringify(large)).toBeGreaterThan(1);
      for (const box of large) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width + 0.5);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
      await tabs.last().click();
      await expectHashRoute(page, '/history');
    });
  }

  test('legacy /analytics przekierowuje na właściwy segment Postępów', async ({ page }) => {
    await blockFirebase(page);
    await setE2EAuthScenario(page, 'active-user');
    await navigateAndWait(page, '/analytics');

    await expectHashRoute(page, '/achievements?view=analytics');
    await expect(page.getByTestId('progress-view-summary')).toHaveAttribute('aria-selected', 'true');

    // Jawny parametr nie ginie podczas redirectu.
    await navigateAndWait(page, '/analytics?tab=charts');
    await expectHashRoute(page, '/achievements?view=analytics&tab=charts');
    await expect(page.getByTestId('progress-view-charts')).toHaveAttribute('aria-selected', 'true');

    // Event tygodniowy niesie okres i przesunięcie — redirect nie może ich zgubić.
    await navigateAndWait(page, '/analytics?period=week&offset=-1');
    await expectHashRoute(page, '/achievements?view=analytics&period=week&offset=-1');
    await expect(page.getByTestId('progress-view-summary')).toHaveAttribute('aria-selected', 'true');
  });
});
