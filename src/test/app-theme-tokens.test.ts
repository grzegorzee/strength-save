// Motywy (2026-12-03): tokeny każdego motywu w src/index.css muszą być kompletne
// i czytelne. Test czyta CSS, więc pilnuje tego, co faktycznie trafia na ekran.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { APP_THEMES } from '@/lib/app-theme';

const css = readFileSync('src/index.css', 'utf8');

type Rgb = readonly [number, number, number];

const SELECTORS: Record<string, string> = {
  onyks: '.dark',
  karbon: '.dark[data-theme="karbon"]',
  polnoc: '.dark[data-theme="polnoc"]',
  zar: '.dark[data-theme="zar"]',
  papier: '[data-theme="papier"]',
};

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const block = (selector: string): string => {
  const match = css.match(new RegExp(`(?:^|[\\s,])${escapeRegExp(selector)}\\s*\\{([\\s\\S]*?)\\n\\s*\\}`, 'm'));
  expect(match, `brak bloku ${selector} w src/index.css`).not.toBeNull();
  return match![1];
};

const tokensOf = (body: string): Map<string, string> => {
  const tokens = new Map<string, string>();
  for (const match of body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) tokens.set(match[1], match[2].trim());
  return tokens;
};

/** Ciemne motywy dziedziczą resztę z .dark; Papier musi mieć komplet sam. */
const resolved = (id: string): Map<string, string> => {
  const own = tokensOf(block(SELECTORS[id]));
  if (id === 'onyks' || id === 'papier') return own;
  return new Map([...tokensOf(block('.dark')), ...own]);
};

const rgb = (value: string | undefined, label: string): Rgb => {
  const match = value?.match(/^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/);
  expect(match, `${label}: oczekiwany token HSL, jest „${value}”`).not.toBeNull();
  const [h, s, l] = [Number(match![1]), Number(match![2]) / 100, Number(match![3]) / 100];
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
};

const luminance = (color: Rgb): number => {
  const [r, g, b] = color.map((channel) => {
    const v = channel / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: Rgb, b: Rgb): number => {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
};

const blend = (top: Rgb, bottom: Rgb, alpha: number): Rgb => [
  top[0] * alpha + bottom[0] * (1 - alpha),
  top[1] * alpha + bottom[1] * (1 - alpha),
  top[2] * alpha + bottom[2] * (1 - alpha),
];

// Tło, karty i tekst: to, co motyw ma prawo zmienić.
const SURFACE_TOKENS = [
  'background', 'foreground', 'card', 'card-foreground', 'popover', 'popover-foreground',
  'muted', 'muted-foreground', 'secondary', 'border', 'input',
  'surface', 'surface-lowest', 'surface-low', 'surface-container', 'surface-high', 'surface-highest',
  'outline-variant', 'sidebar-background', 'sidebar-foreground', 'sidebar-accent', 'sidebar-border',
  'ec-set-number', 'ec-delete',
];

const SURFACES = ['background', 'card', 'surface-low', 'surface-container', 'surface-high', 'surface-highest', 'muted'];

describe('motywy: tokeny w index.css', () => {
  it('każdy motyw z listy ma swój blok w CSS', () => {
    expect(Object.keys(SELECTORS)).toEqual(APP_THEMES.map((theme) => theme.id));
    for (const theme of APP_THEMES) block(SELECTORS[theme.id]);
  });

  it('podgląd Onyksu na kaflu wyboru działa także, gdy aktywny jest inny motyw', () => {
    expect(css).toMatch(/\[data-theme="onyks"\],\s*\n\s*\.dark\s*\{/);
  });

  it.each(APP_THEMES.filter((theme) => theme.id !== 'onyks').map((theme) => theme.id))(
    '%s: komplet tokenów tła, kart i tekstu',
    (id) => {
      const own = tokensOf(block(SELECTORS[id]));
      const missing = SURFACE_TOKENS.filter((token) => !own.has(token));
      expect(missing).toEqual([]);
    },
  );

  it('Papier ma też własne kolory statusów i akcentu (nie dziedziczy ciemnych)', () => {
    const own = tokensOf(block(SELECTORS.papier));
    const required = [
      'primary', 'primary-foreground', 'primary-light', 'primary-text', 'accent', 'accent-foreground', 'ring',
      'secondary-foreground', 'destructive', 'destructive-foreground', 'destructive-text',
      'fitness-cyan', 'fitness-navy', 'fitness-success', 'fitness-warning',
      'ec-warmup-gold', 'ec-warmup-gold-bg', 'ec-warmup-gold-border',
    ];
    expect(required.filter((token) => !own.has(token))).toEqual([]);
  });

  it('bloki motywów bez hexów i bez color-mix (same tokeny HSL)', () => {
    for (const theme of APP_THEMES.filter((item) => item.id !== 'onyks')) {
      const body = block(SELECTORS[theme.id]).replace(/\/\*[\s\S]*?\*\//g, '');
      expect(/#[0-9a-f]{3,8}\b/i.test(body), `${theme.id}: hex`).toBe(false);
      expect(/color-mix\(/.test(body), `${theme.id}: color-mix`).toBe(false);
    }
  });

  it.each(APP_THEMES.map((theme) => theme.id))('%s: tekst główny ma >= 7:1 na każdej powierzchni', (id) => {
    const tokens = resolved(id);
    const foreground = rgb(tokens.get('foreground'), `${id} foreground`);
    for (const surface of SURFACES) {
      const ratio = contrast(foreground, rgb(tokens.get(surface), `${id} ${surface}`));
      expect(ratio, `${id}: foreground na ${surface}`).toBeGreaterThanOrEqual(7);
    }
  });

  it.each(APP_THEMES.map((theme) => theme.id))('%s: tekst pomocniczy ma >= 4.5:1 na każdej powierzchni', (id) => {
    const tokens = resolved(id);
    const muted = rgb(tokens.get('muted-foreground'), `${id} muted-foreground`);
    for (const surface of SURFACES) {
      const ratio = contrast(muted, rgb(tokens.get(surface), `${id} ${surface}`));
      expect(ratio, `${id}: muted-foreground na ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(APP_THEMES.map((theme) => theme.id))('%s: statusy jako tekst czytelne na karcie i na własnym tincie', (id) => {
    const tokens = resolved(id);
    const card = rgb(tokens.get('card'), `${id} card`);
    for (const token of ['destructive-text', 'fitness-success', 'fitness-warning', 'fitness-cyan']) {
      const color = rgb(tokens.get(token), `${id} ${token}`);
      expect(contrast(color, card), `${id}: ${token} na karcie`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color, blend(color, card, 0.1)), `${id}: ${token} na tincie /10`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(APP_THEMES.map((theme) => theme.id))('%s: obrys pól i kart odróżnia się od karty', (id) => {
    const tokens = resolved(id);
    const ratio = contrast(rgb(tokens.get('border'), `${id} border`), rgb(tokens.get('card'), `${id} card`));
    expect(ratio, `${id}: border na karcie`).toBeGreaterThanOrEqual(1.25);
  });

  it('kanały surface-low w kodzie = token w CSS (rachunek kontrastu akcentu liczy na prawdziwym tle)', () => {
    for (const theme of APP_THEMES) {
      const fromCss = rgb(resolved(theme.id).get('surface-low'), `${theme.id} surface-low`).map(Math.round);
      expect([...theme.surfaceLow], theme.id).toEqual(fromCss);
    }
  });

  it('ciemne motywy z odcieniem mają gradient tła (góra jaśniejsza od dołu); Onyks i Papier są płaskie', () => {
    for (const id of ['karbon', 'polnoc', 'zar']) {
      const own = tokensOf(block(SELECTORS[id]));
      const top = luminance(rgb(own.get('canvas-top'), `${id} canvas-top`));
      const bottom = luminance(rgb(own.get('canvas-bottom'), `${id} canvas-bottom`));
      expect(top, id).toBeGreaterThan(bottom);
    }
    expect(tokensOf(block(SELECTORS.onyks)).has('canvas-top')).toBe(false);
    expect(tokensOf(block(SELECTORS.papier)).has('canvas-top')).toBe(false);
  });
});
