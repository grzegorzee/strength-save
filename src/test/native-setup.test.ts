// Motywy (2026-12-03): paski systemowe muszą pasować do motywu, ale ikony nie
// mogą nigdy zniknąć. Na Androidzie ciemne ikony wolno włączyć tylko wtedy,
// gdy pod paskiem faktycznie jest jasna strona.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  platform: 'ios' as 'ios' | 'android' | 'web',
  setStyle: vi.fn(async (_options: { style: string }) => {}),
  setBackgroundColor: vi.fn(async (_options: { color: string }) => {}),
  setOverlaysWebView: vi.fn(async (_options: { overlay: boolean }) => {}),
  systemBarsSetStyle: vi.fn(async (_options: { style: string }) => {}),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => native.platform !== 'web',
    getPlatform: () => native.platform,
  },
  SystemBars: { setStyle: native.systemBarsSetStyle },
  SystemBarsStyle: { Dark: 'DARK', Light: 'LIGHT' },
}));
vi.mock('@capacitor/status-bar', () => ({
  StatusBar: {
    setStyle: native.setStyle,
    setBackgroundColor: native.setBackgroundColor,
    setOverlaysWebView: native.setOverlaysWebView,
  },
  Style: { Dark: 'DARK', Light: 'LIGHT' },
}));

import { applyNativeChrome, setupNativeUI } from '@/lib/native-setup';

const PAPER = '#f7f5f1';
const CARBON = '#182028';

beforeEach(() => {
  vi.clearAllMocks();
  native.platform = 'ios';
  document.documentElement.style.removeProperty('--safe-area-inset-top');
});

describe('paski systemowe pod motyw', () => {
  it('web: nic nie woła', async () => {
    native.platform = 'web';
    await applyNativeChrome({ light: true, background: PAPER });
    expect(native.setStyle).not.toHaveBeenCalled();
    expect(native.setBackgroundColor).not.toHaveBeenCalled();
  });

  it('iOS, jasny motyw: jasny pasek i ciemne ikony', async () => {
    await applyNativeChrome({ light: true, background: PAPER });
    expect(native.setStyle).toHaveBeenCalledWith({ style: 'LIGHT' });
    expect(native.systemBarsSetStyle).toHaveBeenCalledWith({ style: 'LIGHT' });
    expect(native.setBackgroundColor).toHaveBeenCalledWith({ color: PAPER });
  });

  it('iOS, ciemny motyw z odcieniem: pasek w kolorze góry ekranu, jasne ikony', async () => {
    await applyNativeChrome({ light: false, background: CARBON });
    expect(native.setStyle).toHaveBeenCalledWith({ style: 'DARK' });
    expect(native.setBackgroundColor).toHaveBeenCalledWith({ color: CARBON });
  });

  it('Android, jasny motyw, strona NIE sięga pod pasek: zostaje ciemny pasek z jasnymi ikonami', async () => {
    native.platform = 'android';
    await applyNativeChrome({ light: true, background: PAPER });
    expect(native.setStyle).toHaveBeenCalledWith({ style: 'DARK' });
    expect(native.systemBarsSetStyle).toHaveBeenCalledWith({ style: 'DARK' });
    expect(native.setBackgroundColor).toHaveBeenCalledWith({ color: '#0e0e0e' });
  });

  it('Android, jasny motyw, strona sięga pod pasek: ciemne ikony', async () => {
    native.platform = 'android';
    document.documentElement.style.setProperty('--safe-area-inset-top', '24px');
    await applyNativeChrome({ light: true, background: PAPER });
    expect(native.setStyle).toHaveBeenCalledWith({ style: 'LIGHT' });
    expect(native.systemBarsSetStyle).toHaveBeenCalledWith({ style: 'LIGHT' });
  });

  it('Android, ciemny motyw z odcieniem: pasek w kolorze góry ekranu', async () => {
    native.platform = 'android';
    await applyNativeChrome({ light: false, background: CARBON });
    expect(native.setStyle).toHaveBeenCalledWith({ style: 'DARK' });
    expect(native.setBackgroundColor).toHaveBeenCalledWith({ color: CARBON });
  });

  it('błąd jednego wywołania nie blokuje pozostałych (Android 15+ odrzuca kolor paska)', async () => {
    native.platform = 'android';
    native.setBackgroundColor.mockRejectedValueOnce(new Error('not available'));
    native.setStyle.mockRejectedValueOnce(new Error('boom'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(applyNativeChrome({ light: false, background: CARBON })).resolves.toBeUndefined();
    expect(native.systemBarsSetStyle).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('start bez motywu: jak dotąd, ciemny pasek i jasne ikony', async () => {
    native.platform = 'android';
    await setupNativeUI();
    expect(native.setOverlaysWebView).toHaveBeenCalledWith({ overlay: false });
    expect(native.setStyle).toHaveBeenCalledWith({ style: 'DARK' });
    expect(native.setBackgroundColor).toHaveBeenCalledWith({ color: '#0e0e0e' });
  });
});
