// Motywy (2026-12-03, zgoda właściciela na propozycję v3): tło i karty wybiera
// motyw, kolor przewodni zostaje osobnym wyborem. Kontrakt lib: atrybut na
// <html>, klasa dark/light, persistencja, przeliczenie akcentu pod powierzchnię.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_THEMES,
  DEFAULT_APP_THEME_ID,
  applyAppTheme,
  applyStoredAppTheme,
  getActiveAppTheme,
  getAppThemeById,
  readStoredAppThemeId,
  selectAppTheme,
  subscribeAppTheme,
} from '@/lib/app-theme';
import { applyAccent, claimStoredThemeOwner, selectLegacyAccent } from '@/lib/accent-theme';

const root = document.documentElement;

const hslToRgb = (value: string): [number, number, number] => {
  const [h, s, l] = value.replace(/%/g, '').split(/\s+/).map(Number);
  const sat = s / 100;
  const light = l / 100;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = light - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
};
const luminance = (rgb: readonly number[]): number => {
  const [r, g, b] = rgb.map((channel) => {
    const v = channel / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: readonly number[], b: readonly number[]): number => {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
};
const tint = (accent: readonly number[], surface: readonly number[], alpha: number): number[] =>
  accent.map((channel, index) => alpha * channel + (1 - alpha) * surface[index]);

beforeEach(() => {
  localStorage.clear();
  root.style.cssText = '';
  root.className = 'dark';
  delete root.dataset.accent;
  applyAppTheme(DEFAULT_APP_THEME_ID);
});

describe('app-theme: lista i wybór motywu', () => {
  it('pięć motywów w ustalonej kolejności, Onyks domyślny, tylko Papier jest jasny', () => {
    expect(APP_THEMES.map((theme) => theme.id)).toEqual(['onyks', 'karbon', 'polnoc', 'zar', 'papier']);
    expect(DEFAULT_APP_THEME_ID).toBe('onyks');
    expect(APP_THEMES.filter((theme) => theme.light).map((theme) => theme.id)).toEqual(['papier']);
  });

  it('nieznany albo pusty wpis = Onyks (stary klient, uszkodzony cache)', () => {
    expect(getAppThemeById('nie-ma-takiego').id).toBe('onyks');
    expect(getAppThemeById(undefined).id).toBe('onyks');
    expect(getAppThemeById(null).id).toBe('onyks');
    expect(getAppThemeById(42).id).toBe('onyks');
  });

  it('Onyks nie zostawia atrybutu: domyślny wygląd to czyste tokeny z index.css', () => {
    applyAppTheme('karbon');
    applyAppTheme('onyks');
    expect(root.dataset.theme).toBeUndefined();
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.classList.contains('light')).toBe(false);
  });

  it('ciemny motyw: data-theme na <html>, klasa dark zostaje', () => {
    const applied = applyAppTheme('polnoc');
    expect(applied.id).toBe('polnoc');
    expect(root.dataset.theme).toBe('polnoc');
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.classList.contains('light')).toBe(false);
    expect(root.style.colorScheme).toBe('dark');
  });

  it('Papier: zdejmuje dark, zakłada light (kontrolki systemowe też jasne)', () => {
    applyAppTheme('papier');
    expect(root.dataset.theme).toBe('papier');
    expect(root.classList.contains('dark')).toBe(false);
    expect(root.classList.contains('light')).toBe(true);
    expect(root.style.colorScheme).toBe('light');
  });

  it('applyAppTheme nie zapisuje wyboru; selectAppTheme zapisuje', () => {
    applyAppTheme('zar');
    expect(readStoredAppThemeId()).toBe('onyks');
    selectAppTheme('zar');
    expect(readStoredAppThemeId()).toBe('zar');
  });

  it('zimny start: motyw z pamięci urządzenia przed pierwszym renderem', () => {
    selectAppTheme('karbon');
    applyAppTheme('onyks');
    applyStoredAppTheme();
    expect(root.dataset.theme).toBe('karbon');
    expect(getActiveAppTheme().id).toBe('karbon');
  });

  it('subskrypcja: słuchacz dostaje zmianę, po odpięciu już nie', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeAppTheme(listener);
    applyAppTheme('papier');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getActiveAppTheme().id).toBe('papier');
    unsubscribe();
    applyAppTheme('onyks');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('pasek przeglądarki (meta theme-color) nie zostaje pusty po zmianie motywu', () => {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = '#000000';
    document.head.appendChild(meta);
    try {
      applyAppTheme('papier');
      expect(meta.content).toMatch(/^#[0-9a-f]{6}$/);
    } finally {
      meta.remove();
    }
  });

  it('zmiana konta na tym samym telefonie: motyw poprzedniej osoby nie przechodzi dalej', () => {
    claimStoredThemeOwner('uid-a');
    selectAppTheme('papier');
    expect(claimStoredThemeOwner('uid-b')).toBe('reset');
    expect(readStoredAppThemeId()).toBe('onyks');
    expect(root.dataset.theme).toBeUndefined();
    expect(root.classList.contains('dark')).toBe(true);
  });

  it('to samo konto: motyw zostaje', () => {
    claimStoredThemeOwner('uid-a');
    selectAppTheme('zar');
    expect(claimStoredThemeOwner('uid-a')).toBe('same');
    expect(readStoredAppThemeId()).toBe('zar');
    expect(root.dataset.theme).toBe('zar');
  });
});

describe('app-theme: kolor przewodni czytelny na powierzchni motywu', () => {
  it('Onyks + limonka: zero nadpisań (jak przed motywami)', () => {
    selectLegacyAccent('lime');
    applyAppTheme('onyks');
    expect(root.style.getPropertyValue('--primary')).toBe('');
    expect(root.style.getPropertyValue('--primary-text')).toBe('');
    expect(root.style.getPropertyValue('--ring')).toBe('');
  });

  it('ciemne motywy + limonka: też bez nadpisań (limonka jest czytelna na każdym ciemnym tle)', () => {
    selectLegacyAccent('lime');
    for (const id of ['karbon', 'polnoc', 'zar']) {
      applyAppTheme(id);
      expect(root.style.getPropertyValue('--primary-text'), id).toBe('');
    }
  });

  it.each(APP_THEMES.filter((theme) => !theme.light).map((theme) => theme.id))(
    'ciemny motyw %s: ciemne akcenty (indigo, slate) jako tekst mają >= 4.5:1 na jego powierzchni',
    (id) => {
      const theme = applyAppTheme(id);
      for (const accentId of ['indigo', 'slate', 'violet', 'rose']) {
        const accent = applyAccent(accentId);
        const text = root.style.getPropertyValue('--primary-text');
        if (!text) continue; // jasny akcent: tekst = --primary
        const background = tint(hslToRgb(accent.hsl), theme.surfaceLow, 0.15);
        expect(contrast(hslToRgb(text), background), `${id}/${accentId}`).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it('Papier: każdy akcent palety jako tekst ma >= 4.5:1 na jasnej powierzchni i na swoim tincie', () => {
    const theme = applyAppTheme('papier');
    for (const accentId of ['lime', 'sky', 'indigo', 'violet', 'lavender', 'magenta', 'rose', 'amber', 'emerald', 'slate', 'gray']) {
      const accent = applyAccent(accentId);
      const text = root.style.getPropertyValue('--primary-text');
      expect(text, accentId).not.toBe('');
      const onTint = tint(hslToRgb(accent.hsl), theme.surfaceLow, 0.15);
      expect(contrast(hslToRgb(text), onTint), `${accentId} na tincie`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hslToRgb(text), [255, 255, 255]), `${accentId} na karcie`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('Papier: obrys fokusu ma >= 3:1 na jasnym tle także dla limonki i bursztynu', () => {
    const theme = applyAppTheme('papier');
    for (const accentId of ['lime', 'amber', 'sky', 'indigo']) {
      applyAccent(accentId);
      const ring = root.style.getPropertyValue('--ring');
      expect(ring, accentId).not.toBe('');
      expect(contrast(hslToRgb(ring), theme.surfaceLow), accentId).toBeGreaterThanOrEqual(3);
    }
  });

  it('Papier: wypełnienie przycisku zostaje wybranym kolorem (zmienia się tylko tekst i obrys)', () => {
    applyAppTheme('papier');
    const lime = applyAccent('lime');
    expect(root.style.getPropertyValue('--primary')).toBe(lime.hsl);
    expect(root.style.getPropertyValue('--primary-foreground')).toBe('0 0% 0%');
  });

  it('Papier: gradient przycisku nie ucieka w prawie biel (przycisk nie zlewa się z jasnym tłem)', () => {
    applyAppTheme('papier');
    applyAccent('lime');
    const lightness = Number(root.style.getPropertyValue('--primary-light').split(/\s+/)[2].replace('%', ''));
    expect(lightness).toBeLessThanOrEqual(75);
  });

  it('zmiana motywu przelicza akcent od razu, powrót do Onyksu zdejmuje nadpisania limonki', () => {
    selectLegacyAccent('lime');
    applyAppTheme('papier');
    expect(root.style.getPropertyValue('--primary-text')).not.toBe('');
    applyAppTheme('onyks');
    expect(root.style.getPropertyValue('--primary-text')).toBe('');
    expect(root.style.getPropertyValue('--primary')).toBe('');
  });

  it('zmiana motywu nie zmienia zapisanego koloru przewodniego', () => {
    selectLegacyAccent('violet');
    selectAppTheme('zar');
    selectAppTheme('papier');
    expect(localStorage.getItem('ss-accent-color')).toBe('violet');
    expect(root.dataset.accent).toBe('violet');
  });
});
