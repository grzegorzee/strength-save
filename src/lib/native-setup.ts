import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';

/** Wygląd pasków systemowych wynikający z motywu aplikacji. */
export interface NativeChrome {
  /** Jasny motyw = ciemne ikony na paskach systemowych. */
  light: boolean;
  /** Kolor góry ekranu (#rrggbb): tło paska stanu. */
  background?: string;
}

// Domyślny motyw (Onyks): celowo równy --background dark, jednolity start apki.
const DARK_BAR = '#0e0e0e';

// Android 15+ z aktualnym WebView rysuje stronę POD paskami systemowymi i
// Capacitor wstrzykuje wtedy realny --safe-area-inset-top. Starszy WebView
// dostaje odsunięte okno, a pod paskami widać ciemne tło okna z motywu
// natywnego, którego z JS nie zmienimy.
const pageDrawsUnderSystemBars = (): boolean => {
  const top = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-area-inset-top'));
  return Number.isFinite(top) && top > 0;
};

const attempt = async (action: () => Promise<void>): Promise<void> => {
  try {
    await action();
  } catch (error) {
    console.warn('Native UI setup failed:', error);
  }
};

/**
 * Dopasowuje paski systemowe do motywu (iOS/Android). Na web nie robi nic.
 * Style.Dark = jasne ikony na ciemnym tle, Style.Light = ciemne ikony na jasnym.
 * SystemBars (Capacitor 8) obejmuje też pasek nawigacji Androida.
 *
 * iOS: pasek stanu dostaje kolor góry ekranu i ikony pod motyw.
 * Android: ciemne ikony tylko wtedy, gdy pod paskami faktycznie jest jasna
 * strona; w pozostałych przypadkach zostaje ciemny pasek z jasnymi ikonami
 * (jak przed motywami), żeby ikony nigdy nie znikły na ciemnym tle okna.
 */
export async function applyNativeChrome({ light, background }: NativeChrome): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const android = Capacitor.getPlatform() === 'android';
  const lightBars = light && (!android || pageDrawsUnderSystemBars());
  await attempt(() => StatusBar.setStyle({ style: lightBars ? Style.Light : Style.Dark }));
  await attempt(() => SystemBars.setStyle({ style: lightBars ? SystemBarsStyle.Light : SystemBarsStyle.Dark }));
  // Android < 15 i iOS: tło paska stanu. Android 15+ ignoruje to wywołanie.
  const barColor = android && light ? DARK_BAR : background ?? DARK_BAR;
  await attempt(() => StatusBar.setBackgroundColor({ color: barColor }));
}

/**
 * Konfiguracja natywnego UI (iOS/Android). Na web nie robi nic.
 * overlay:false sprawia, że WebView zaczyna się POD status barem — treść nie
 * jest już przykrywana przez zegar/baterię (problem widoczny np. na WorkoutDay).
 * Domyślny motyw to ciemny glassmorphism, więc status bar ma jasny tekst i
 * ciemne tło; inny motyw podaje swój wygląd w `chrome`.
 */
export async function setupNativeUI(chrome: NativeChrome = { light: false, background: DARK_BAR }): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await attempt(() => StatusBar.setOverlaysWebView({ overlay: false }));
  await applyNativeChrome(chrome);
  if (chrome.light && Capacitor.getPlatform() === 'android') {
    // Wcięcia systemowe docierają do strony chwilę po starcie; dopiero wtedy
    // wiadomo, czy jasny motyw może mieć ciemne ikony.
    window.setTimeout(() => { void applyNativeChrome(chrome); }, 1500);
  }
}
