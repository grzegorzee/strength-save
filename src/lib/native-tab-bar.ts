// Natywne dolne menu iOS (UITabBar nad WKWebView, NativeTabBarPlugin.swift).
// Prawdziwy Liquid Glass działa tylko na natywnych elementach iOS 26, więc na
// iPhonie z iOS 26+ pasek rysuje system, a menu z WebView zostaje pod spodem
// jako rezerwa (Android, web, starszy iOS i każda chwila, gdy pasek natywny
// musi zniknąć). Ten plik: rejestracja pluginu i czysta logika; sterowanie
// siedzi w src/hooks/useNativeTabBar.ts.
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { MAIN_DESTINATIONS, type MainDestinationId } from '@/lib/main-navigation';

export interface Rgb { r: number; g: number; b: number }

export interface NativeTabBarItem {
  id: MainDestinationId;
  title: string;
  /** Nazwa zasobu w Assets.xcassets. */
  icon: string;
}

export interface NativeTabBarApi {
  isSupported(): Promise<{ supported: boolean }>;
  configure(options: {
    items: NativeTabBarItem[];
    selectedId: MainDestinationId | null;
    dark: boolean;
    tint: Rgb | null;
  }): Promise<{ height: number; bottomOffset: number }>;
  setSelected(options: { id: MainDestinationId | null }): Promise<void>;
  setVisible(options: { visible: boolean; animated: boolean }): Promise<void>;
  addListener(eventName: 'select', listener: (event: { id: string }) => void): Promise<PluginListenerHandle>;
  /** Natywna strona schowała pasek przy starcie ładowania strony, a strona została (np. pobieranie pliku). */
  addListener(eventName: 'reset', listener: () => void): Promise<PluginListenerHandle>;
}

/** Te same ikony co w menu z WebView (lucide), jako zasoby wektorowe aplikacji. */
export const NATIVE_TAB_ICONS: Record<MainDestinationId, string> = {
  today: 'TabToday',
  plan: 'TabPlan',
  history: 'TabHistory',
  progress: 'TabProgress',
  profile: 'TabProfile',
};

// Rejestracja przez globalny cache: ponowny import modułu (vi.resetModules
// w testach) nie może rejestrować pluginu drugi raz w tym samym oknie.
export const getNativeTabBar = (): NativeTabBarApi => {
  const holder = globalThis as { __strengthSaveNativeTabBar?: NativeTabBarApi };
  holder.__strengthSaveNativeTabBar ??= registerPlugin<NativeTabBarApi>('NativeTabBar');
  return holder.__strengthSaveNativeTabBar;
};

let support: Promise<boolean> | null = null;

/** Czy ten telefon rysuje menu natywnie (iOS 26+ z pluginem w buildzie). Wynik jest stały do restartu. */
export const nativeTabBarSupport = (): Promise<boolean> => {
  support ??= (async () => {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'ios') return false;
    if (!Capacitor.isPluginAvailable('NativeTabBar')) return false;
    try {
      return (await getNativeTabBar().isSupported()).supported === true;
    } catch {
      return false;
    }
  })();
  return support;
};

/** Zakładka aktywna dla trasy; ta sama reguła co NavLink w menu z WebView. */
export const activeDestinationId = (pathname: string): MainDestinationId | null => {
  for (const destination of MAIN_DESTINATIONS) {
    if (destination.path === '/') {
      if (pathname === '/') return destination.id;
    } else if (pathname === destination.path || pathname.startsWith(`${destination.path}/`)) {
      return destination.id;
    }
  }
  return null;
};

/**
 * Natywny pasek leży nad całą stroną, więc musi zniknąć, gdy cokolwiek w WebView
 * zasłania menu (arkusz, dialog, przyciemnienie przewodnika). Sprawdzamy środek
 * każdej zakładki: wystarczy jedna zasłonięta.
 */
export const isNavOccluded = (
  nav: Element,
  hitTest: (x: number, y: number) => Element | null = (x, y) => document.elementFromPoint(x, y),
): boolean => {
  const rect = nav.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return true;
  const boxes = nav.children.length > 0
    ? Array.from(nav.children).map((child) => child.getBoundingClientRect())
    : [rect];
  return boxes.some((box) => {
    const hit = hitTest(box.left + box.width / 2, box.top + box.height / 2);
    return !hit || !nav.contains(hit);
  });
};

/** Token motywu „H S% L%" (np. --primary) na RGB 0–255. */
export const hslTokenToRgb = (token: string): Rgb | null => {
  const match = token.trim().match(/^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/);
  if (!match) return null;
  const [h, s, l] = [Number(match[1]), Number(match[2]) / 100, Number(match[3]) / 100];
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const channel = (value: number) => Math.round((value + m) * 255);
  return { r: channel(r), g: channel(g), b: channel(b) };
};
