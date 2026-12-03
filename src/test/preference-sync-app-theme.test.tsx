// Motywy (2026-12-03): motyw z profilu w chmurze wchodzi na świeżym urządzeniu
// od pierwszego ekranu, a konto B nie dziedziczy motywu konta A z tego telefonu.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const updateDoc = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(() => ({})), updateDoc }));
vi.mock('@/lib/firebase', () => ({ db: {} }));

const mockProfile = vi.hoisted(() => ({
  uid: 'u1',
  current: {} as Record<string, unknown>,
}));
vi.mock('@/contexts/UserContext', () => ({
  useCurrentUser: () => ({ uid: mockProfile.uid, profile: mockProfile.current }),
}));
vi.mock('@/contexts/UnitContext', () => ({
  useUnit: () => ({ unit: 'kg', setUnit: vi.fn() }),
}));
vi.mock('@/contexts/LanguageContext', () => ({
  useTranslation: () => ({ lang: 'pl', setLang: vi.fn() }),
}));

import { PreferenceSync } from '@/components/PreferenceSync';
import { applyAppTheme } from '@/lib/app-theme';

const root = document.documentElement;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  root.style.cssText = '';
  root.className = 'dark';
  applyAppTheme('onyks');
  mockProfile.uid = 'u1';
  mockProfile.current = { uid: 'u1', preferences: undefined };
});

describe('PreferenceSync: motyw aplikacji', () => {
  it('motyw z chmury jest źródłem prawdy i trafia do pamięci urządzenia', async () => {
    localStorage.setItem('ss-app-theme', 'zar');
    mockProfile.current = { uid: 'u1', preferences: { appTheme: 'papier', accentColor: 'indigo' } };

    render(<PreferenceSync />);
    await Promise.resolve();

    expect(root.dataset.theme).toBe('papier');
    expect(root.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem('ss-app-theme')).toBe('papier');
    // Akcent policzony już pod jasną powierzchnię (tekst akcentowy przyciemniony).
    expect(root.style.getPropertyValue('--primary-text')).not.toBe('');
  });

  it('profil bez motywu (konto sprzed motywów): zostaje wybór z tego urządzenia', async () => {
    localStorage.setItem('ss-theme-owner-v1', 'u1');
    localStorage.setItem('ss-app-theme', 'karbon');

    render(<PreferenceSync />);
    await Promise.resolve();

    expect(root.dataset.theme).toBe('karbon');
    expect(localStorage.getItem('ss-app-theme')).toBe('karbon');
  });

  it('nieznany motyw z chmury (nowszy klient) nie psuje wyglądu: Onyks', async () => {
    mockProfile.current = { uid: 'u1', preferences: { appTheme: 'neon-2030' } };

    render(<PreferenceSync />);
    await Promise.resolve();

    expect(root.dataset.theme).toBeUndefined();
    expect(root.classList.contains('dark')).toBe(true);
  });

  it('konto B nie dziedziczy motywu konta A z tego samego telefonu', async () => {
    localStorage.setItem('ss-theme-owner-v1', 'user-a');
    localStorage.setItem('ss-app-theme', 'papier');
    applyAppTheme('papier');
    mockProfile.uid = 'user-b';
    mockProfile.current = { uid: 'user-b', preferences: undefined };

    render(<PreferenceSync />);
    await Promise.resolve();

    expect(root.dataset.theme).toBeUndefined();
    expect(root.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('ss-app-theme')).toBe('onyks');
  });

  it('samo wczytanie profilu nie zapisuje motywu do chmury', async () => {
    mockProfile.current = { uid: 'u1', preferences: { appTheme: 'zar' } };

    render(<PreferenceSync />);
    await Promise.resolve();

    const themeWrites = updateDoc.mock.calls
      .map((call) => (call as unknown as [unknown, Record<string, unknown>])[1])
      .filter((patch) => 'preferences.appTheme' in patch);
    expect(themeWrites).toHaveLength(0);
  });
});
