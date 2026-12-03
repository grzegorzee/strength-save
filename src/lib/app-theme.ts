// Motyw aplikacji (2026-12-03): tło, karty i tekst. Kolor przewodni zostaje
// osobnym wyborem (src/lib/accent-theme.ts). Kolory motywu mieszkają w
// src/index.css jako tokeny pod [data-theme]; tu jest tylko wybór, zapis i
// przeliczenie akcentu pod nową powierzchnię.
// Persistencja jak przy akcencie: localStorage (działa od splashu i offline)
// + mirror users/{uid}.preferences.appTheme (między urządzeniami).
import {
  applyAccent,
  readStoredAccentId,
  setAccentSurface,
  setThemeOwnerResetHandler,
} from '@/lib/accent-theme';
import { applyNativeChrome, type NativeChrome } from '@/lib/native-setup';

export type AppThemeId = 'onyks' | 'karbon' | 'polnoc' | 'zar' | 'papier';

export interface AppTheme {
  id: AppThemeId;
  light: boolean;
  /** Kanały sRGB tokenu --surface-low (pilnuje app-theme-tokens.test.ts). */
  surfaceLow: readonly [number, number, number];
}

export const APP_THEMES: readonly AppTheme[] = [
  { id: 'onyks', light: false, surfaceLow: [19, 19, 19] },
  { id: 'karbon', light: false, surfaceLow: [22, 28, 34] },
  { id: 'polnoc', light: false, surfaceLow: [17, 22, 39] },
  { id: 'zar', light: false, surfaceLow: [34, 27, 22] },
  { id: 'papier', light: true, surfaceLow: [239, 236, 231] },
];

export const DEFAULT_APP_THEME_ID: AppThemeId = 'onyks';
const STORAGE_KEY = 'ss-app-theme';

export const getAppThemeById = (id: unknown): AppTheme =>
  APP_THEMES.find((theme) => theme.id === id) ?? APP_THEMES[0];

export const readStoredAppThemeId = (): AppThemeId => {
  try {
    return getAppThemeById(localStorage.getItem(STORAGE_KEY)).id;
  } catch {
    return DEFAULT_APP_THEME_ID;
  }
};

let active: AppTheme = APP_THEMES[0];
const listeners = new Set<() => void>();

export const getActiveAppTheme = (): AppTheme => active;

export const subscribeAppTheme = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

const hslTokenToHex = (value: string): string | null => {
  const match = value.trim().match(/^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/);
  if (!match) return null;
  const [h, s, l] = [Number(match[1]), Number(match[2]) / 100, Number(match[3]) / 100];
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b].map((channel) => Math.round((channel + m) * 255).toString(16).padStart(2, '0')).join('')}`;
};

// Pasek przeglądarki i pasek systemowy Androida biorą kolor z tego, co widać
// na górze ekranu: w motywach z gradientem to jego górny kraniec.
const topColorHex = (theme: AppTheme): string => {
  const styles = getComputedStyle(document.documentElement);
  const fromCss = hslTokenToHex(styles.getPropertyValue('--canvas-top'))
    ?? hslTokenToHex(styles.getPropertyValue('--background'));
  if (fromCss) return fromCss;
  // Arkusz jeszcze nie wczytany (albo test bez CSS): przybliżenie z kodu.
  return `#${theme.surfaceLow.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
};

/** Wygląd pasków systemowych dla aktywnego motywu (start natywnej aplikacji). */
export const getActiveNativeChrome = (): NativeChrome => ({ light: active.light, background: topColorHex(active) });

/** Nakłada motyw na <html> i przelicza kolor przewodni pod jego powierzchnię. */
export const applyAppTheme = (id: unknown): AppTheme => {
  const theme = getAppThemeById(id);
  const root = document.documentElement;
  if (theme.id === DEFAULT_APP_THEME_ID) delete root.dataset.theme;
  else root.dataset.theme = theme.id;
  root.classList.toggle('dark', !theme.light);
  root.classList.toggle('light', theme.light);
  root.style.colorScheme = theme.light ? 'light' : 'dark';

  setAccentSurface(theme.id === DEFAULT_APP_THEME_ID ? null : theme);
  applyAccent(readStoredAccentId());

  const topColor = topColorHex(theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', topColor);
  void applyNativeChrome({ light: theme.light, background: topColor });

  active = theme;
  listeners.forEach((listener) => listener());
  return theme;
};

export const selectAppTheme = (id: unknown): AppTheme => {
  const theme = applyAppTheme(id);
  try {
    localStorage.setItem(STORAGE_KEY, theme.id);
  } catch { /* prywatny tryb: zostaje mirror w profilu */ }
  return theme;
};

/** Boot: motyw z pamięci urządzenia, zanim wyrenderuje się aplikacja. */
export const applyStoredAppTheme = (): void => {
  applyAppTheme(readStoredAppThemeId());
};

setThemeOwnerResetHandler(() => {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch { /* prywatny tryb */ }
  applyAppTheme(DEFAULT_APP_THEME_ID);
});
