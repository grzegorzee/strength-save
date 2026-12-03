// 2026-12-03 (zgłoszenie właściciela): przy rozgrzewce „Dalej" przesuwało aktywną
// pozycję w dół listy, ale okno nie przewijało się za nią. Po kilku tapnięciach
// aktywne ćwiczenie chowało się pod stopką i trzeba było przewijać ręcznie.
import { test, expect } from '@playwright/test';
import { blockFirebase, navigateAndWait, localToday } from './helpers';

// Aktywna pozycja ma być w całości w oknie listy, a jej opis w całości na ekranie.
const activeVisibility = (dialog: import('@playwright/test').Locator) => dialog.evaluate((el) => {
  const active = el.querySelector('[data-active="true"]');
  const list = el.querySelector('[data-testid="warmup-list"]');
  const instruction = el.querySelector('[data-testid="warmup-active-instruction"]');
  if (!active || !list || !instruction) return 'brak aktywnej pozycji, listy albo opisu';
  const row = active.getBoundingClientRect();
  const box = list.getBoundingClientRect();
  const text = instruction.getBoundingClientRect();
  const dialogBox = el.getBoundingClientRect();
  const range = (r: DOMRect) => `${Math.round(r.top)}-${Math.round(r.bottom)}`;
  if (row.top < box.top - 1 || row.bottom > box.bottom + 1) return `pozycja ukryta (wiersz ${range(row)}, lista ${range(box)})`;
  if (text.top < dialogBox.top - 1 || text.bottom > box.top + 1) return `opis ukryty (opis ${range(text)}, okno od ${Math.round(dialogBox.top)}, lista ${range(box)})`;
  return 'widoczna';
});

for (const viewport of [{ width: 393, height: 852 }, { width: 320, height: 568 }]) {
  test(`rozgrzewka: „Dalej" przewija okno do aktywnej pozycji (${viewport.width}x${viewport.height})`, async ({ page }, testInfo) => {
    await blockFirebase(page);
    await page.addInitScript(() => localStorage.setItem('app-language', 'pl'));
    await page.setViewportSize(viewport);
    await navigateAndWait(page, `/workout/day-1?date=${localToday()}`);
    await page.getByRole('button', { name: 'Rozpocznij trening', exact: true }).click();
    await page.getByTestId('prestart-yes').click();

    const dialog = page.getByRole('dialog');
    const items = dialog.getByTestId('warmup-item');
    await expect(items.first()).toBeVisible();
    const total = await items.count();
    expect(total).toBeGreaterThan(3);
    await expect.poll(() => activeVisibility(dialog), { message: 'po otwarciu', timeout: 3000 }).toBe('widoczna');
    await page.screenshot({ path: testInfo.outputPath('warmup-step-0.png') });

    for (let step = 1; step < total; step += 1) {
      await dialog.getByTestId('warmup-next').click();
      await expect(items.nth(step)).toHaveAttribute('data-active', 'true');
      await expect.poll(() => activeVisibility(dialog), { message: `krok ${step}`, timeout: 3000 }).toBe('widoczna');
      if (step === 3 || step === total - 1) await page.screenshot({ path: testInfo.outputPath(`warmup-step-${step}.png`) });
    }

    // Ręczne odhaczenie wcześniejszej pozycji (tap w wiersz) też prowadzi do aktywnej.
    await items.nth(0).click();
    await expect(items.nth(0)).toHaveAttribute('data-active', 'true');
    await expect.poll(() => activeVisibility(dialog), { timeout: 3000 }).toBe('widoczna');
  });
}
