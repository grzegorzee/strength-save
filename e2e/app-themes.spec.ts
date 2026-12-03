import { test, expect, type Page } from '@playwright/test';
import { blockFirebase, expectPageRendered, navigateAndWait } from './helpers';

// Motywy (2026-12-03): Profil → Wygląd. Motyw zmienia tło, karty i tekst,
// kolor przewodni zostaje osobnym wyborem. Sprawdzamy to, co widzi user:
// prawdziwe kolory po przeliczeniu przez przeglądarkę, nie same atrybuty.

type Rgb = [number, number, number];

const lookOf = (page: Page) => page.evaluate(() => {
  const root = document.documentElement;
  const probe = document.createElement('div');
  document.body.appendChild(probe);
  const colorOf = (css: string): number[] => {
    probe.style.color = css;
    return (getComputedStyle(probe).color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  };
  const look = {
    theme: root.dataset.theme ?? null,
    stored: localStorage.getItem('ss-app-theme'),
    dark: root.classList.contains('dark'),
    light: root.classList.contains('light'),
    background: colorOf('hsl(var(--background))'),
    card: colorOf('hsl(var(--card))'),
    foreground: colorOf('hsl(var(--foreground))'),
    primary: colorOf('hsl(var(--primary))'),
    primaryText: colorOf('hsl(var(--primary-text))'),
    gradient: getComputedStyle(document.body, '::before').backgroundImage,
    metaThemeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? null,
    overflowX: root.scrollWidth - root.clientWidth,
  };
  probe.remove();
  return look;
});

const luminance = (rgb: number[]): number => {
  const [r, g, b] = rgb.map((channel) => {
    const v = channel / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: number[], b: number[]): number => {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
};

const openAppearance = async (page: Page) => {
  await navigateAndWait(page, '/profile');
  await expectPageRendered(page);
  await page.getByTestId('profile-toggle-accent').click();
  await expect(page.getByTestId('theme-tiles')).toBeVisible();
};

test.describe('Motywy aplikacji', () => {
  test.beforeEach(async ({ page }) => {
    await blockFirebase(page);
    await page.addInitScript(() => localStorage.setItem('app-language', 'pl'));
  });

  test('Profil → Wygląd: pięć motywów nad kolorami, domyślnie Onyks', async ({ page }) => {
    await openAppearance(page);
    const tiles = page.getByTestId('theme-tiles').getByRole('radio');
    await expect(tiles).toHaveText(['Onyks', 'Karbon', 'Północ', 'Żar', 'Papier']);
    await expect(page.getByTestId('theme-onyks')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('accent-swatches')).toBeVisible();
    const order = await page.evaluate(() => {
      const themes = document.querySelector('[data-testid="theme-tiles"]')!.getBoundingClientRect();
      const accents = document.querySelector('[data-testid="accent-swatches"]')!.getBoundingClientRect();
      return themes.bottom <= accents.top;
    });
    expect(order).toBe(true);
    // Każdy kafel da się trafić palcem.
    for (const box of await tiles.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()))) {
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
    expect(await lookOf(page)).toMatchObject({ theme: null, dark: true, light: false });
  });

  test('ciemne motywy: inne tło i karty, gradient pod treścią, wybór przeżywa odświeżenie', async ({ page }) => {
    await openAppearance(page);
    const onyx = await lookOf(page);
    expect(onyx.gradient).toBe('none');

    const seen = new Set<string>([onyx.background.join(',')]);
    for (const id of ['karbon', 'polnoc', 'zar']) {
      await page.getByTestId(`theme-${id}`).click();
      await expect(page.getByTestId(`theme-${id}`)).toHaveAttribute('aria-checked', 'true');
      const look = await lookOf(page);
      expect(look, id).toMatchObject({ theme: id, stored: id, dark: true, light: false, overflowX: 0 });
      expect(seen.has(look.background.join(',')), `${id}: tło inne niż w pozostałych motywach`).toBe(false);
      seen.add(look.background.join(','));
      expect(look.gradient, id).toContain('linear-gradient');
      expect(contrast(look.foreground, look.card), `${id}: tekst na karcie`).toBeGreaterThanOrEqual(7);
      // Limonka zostaje limonką: motyw nie rusza koloru przewodniego.
      expect(look.primary, id).toEqual(onyx.primary);
    }

    await page.reload();
    await expectPageRendered(page);
    expect(await lookOf(page)).toMatchObject({ theme: 'zar', stored: 'zar', dark: true });

    await page.getByTestId('profile-toggle-accent').click();
    await page.getByTestId('theme-onyks').click();
    const back = await lookOf(page);
    expect(back).toMatchObject({ theme: null, stored: 'onyks', gradient: 'none' });
    expect(back.background).toEqual(onyx.background);
  });

  for (const viewport of [{ width: 393, height: 852 }, { width: 320, height: 568 }]) {
    test(`Papier ${viewport.width}×${viewport.height}: jasne tło, czytelny tekst i akcent, nic nie wystaje`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openAppearance(page);
      await page.getByTestId('theme-papier').click();
      await expect(page.getByTestId('theme-papier')).toHaveAttribute('aria-checked', 'true');

      const look = await lookOf(page);
      expect(look).toMatchObject({ theme: 'papier', stored: 'papier', dark: false, light: true, overflowX: 0, gradient: 'none' });
      expect(luminance(look.background)).toBeGreaterThan(0.8);
      expect(contrast(look.foreground, look.background)).toBeGreaterThanOrEqual(7);
      // Domyślna limonka: wypełnienie zostaje, ale tekst akcentowy jest przyciemniony.
      expect(contrast(look.primaryText, look.card)).toBeGreaterThanOrEqual(4.5);
      expect(look.metaThemeColor).not.toBe('#0e0e0e');

      // Kafle nie wychodzą poza ekran i nie nachodzą na siebie.
      const boxes = await page.getByTestId('theme-tiles').getByRole('radio')
        .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
      for (const box of boxes) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(viewport.width);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const apart = boxes[i].right <= boxes[j].left + 0.5 || boxes[j].right <= boxes[i].left + 0.5
            || boxes[i].bottom <= boxes[j].top + 0.5 || boxes[j].bottom <= boxes[i].top + 0.5;
          expect(apart, `kafle ${i} i ${j} nachodzą na siebie`).toBe(true);
        }
      }

      // Zaznaczony kolor przewodni ma widoczny pierścień także na jasnym tle.
      const ring = await page.getByTestId('accent-lime').evaluate((el) => {
        const shadow = getComputedStyle(el).boxShadow;
        return (shadow.match(/rgba?\([^)]+\)/g) ?? []).map((color) => (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number));
      });
      expect(ring.some((color) => contrast(color, look.background) >= 3), 'pierścień zaznaczenia widoczny na jasnym tle').toBe(true);

      // Ekran „Dzisiaj” w jasnym motywie: główny przycisk i tekst na nim czytelne.
      await navigateAndWait(page, '/');
      await expectPageRendered(page);
      const cta = page.getByTestId('dashboard-primary-action');
      if (await cta.count()) {
        const colors = await cta.first().evaluate((el) => {
          const numbers = (value: string) => (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
          const probe = document.createElement('div');
          probe.style.color = 'hsl(var(--primary))';
          document.body.appendChild(probe);
          const fill = numbers(getComputedStyle(probe).color);
          probe.remove();
          return { text: numbers(getComputedStyle(el).color), fill };
        });
        expect(contrast(colors.text as Rgb, colors.fill as Rgb)).toBeGreaterThanOrEqual(4.5);
      }
      expect((await lookOf(page)).overflowX).toBe(0);
    });
  }

  test('motyw i kolor przewodni są niezależne: zmiana motywu zostawia wybrany kolor', async ({ page }) => {
    await openAppearance(page);
    await page.getByTestId('accent-indigo').click();
    await page.getByTestId('theme-papier').click();
    await page.getByTestId('theme-polnoc').click();
    const state = await page.evaluate(() => ({
      accent: localStorage.getItem('ss-accent-color'),
      dataAccent: document.documentElement.dataset.accent,
      theme: document.documentElement.dataset.theme,
    }));
    expect(state).toEqual({ accent: 'indigo', dataAccent: 'indigo', theme: 'polnoc' });
    await expect(page.getByTestId('accent-indigo')).toHaveAttribute('aria-checked', 'true');
  });

  test('zimny start: zapisany motyw jest na ekranie od pierwszej klatki aplikacji', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('ss-theme-owner-v1', 'e2e-test-user');
      localStorage.setItem('ss-app-theme', 'papier');
    });
    await navigateAndWait(page, '/');
    await expectPageRendered(page);
    const look = await lookOf(page);
    expect(look).toMatchObject({ theme: 'papier', dark: false, light: true });
    expect(luminance(look.background)).toBeGreaterThan(0.8);
  });
});
