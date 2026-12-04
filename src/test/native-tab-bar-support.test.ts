// Natywne menu iOS: kiedy telefon rysuje pasek sam (2026-12-04). Build 156 miał
// plugin w wersji 1 (pięć zakładek, bez ikony „Trening"), więc z nowym menu
// zostaje przy pasku z WebView. Pasek natywny dostaje dopiero build z wersją 2.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  native: true,
  platform: 'ios',
  available: true,
  result: { supported: true, version: 2 } as { supported: boolean; version?: number } | Error,
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => env.native,
    getPlatform: () => env.platform,
    isPluginAvailable: () => env.available,
  },
  registerPlugin: () => ({
    isSupported: () => (env.result instanceof Error ? Promise.reject(env.result) : Promise.resolve(env.result)),
  }),
}));

const support = async () => {
  vi.resetModules();
  delete (globalThis as { __strengthSaveNativeTabBar?: unknown }).__strengthSaveNativeTabBar;
  const { nativeTabBarSupport } = await import('@/lib/native-tab-bar');
  return nativeTabBarSupport();
};

beforeEach(() => {
  env.native = true;
  env.platform = 'ios';
  env.available = true;
  env.result = { supported: true, version: 2 };
});

describe('natywne menu: wsparcie w buildzie', () => {
  it('iPhone z pluginem w wersji 2 rysuje pasek natywnie', async () => {
    expect(await support()).toBe(true);
  });

  it('starszy plugin (build 156, bez numeru wersji) zostaje przy menu z WebView', async () => {
    env.result = { supported: true };
    expect(await support()).toBe(false);
    env.result = { supported: true, version: 1 };
    expect(await support()).toBe(false);
  });

  it('brak wsparcia po stronie systemu, Android, web i błąd pluginu: menu z WebView', async () => {
    env.result = { supported: false, version: 2 };
    expect(await support()).toBe(false);
    env.result = { supported: true, version: 2 };
    env.platform = 'android';
    expect(await support()).toBe(false);
    env.platform = 'ios';
    env.native = false;
    expect(await support()).toBe(false);
    env.native = true;
    env.available = false;
    expect(await support()).toBe(false);
    env.available = true;
    env.result = new Error('plugin');
    expect(await support()).toBe(false);
  });
});
