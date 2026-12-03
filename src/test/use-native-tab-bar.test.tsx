// Sterowanie natywnym dolnym menu iOS (2026-12-03). Hook pokazuje pasek natywny
// tylko wtedy, gdy telefon go wspiera i nic nie zasłania menu z WebView; w każdej
// innej chwili zostaje menu z WebView (stan zwracany przez hook = „natywny widoczny").
import { useRef } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MainDestinationId } from '@/lib/main-navigation';

const remove = vi.fn();
type ConfigureOptions = { items: Array<{ id: string; title: string; icon: string }>; selectedId: string | null; dark: boolean };
const api = {
  isSupported: vi.fn(),
  configure: vi.fn<(options: ConfigureOptions) => Promise<{ height: number; bottomOffset: number }>>(
    () => Promise.resolve({ height: 62, bottomOffset: 34 }),
  ),
  setSelected: vi.fn<(options: { id: string | null }) => Promise<void>>(() => Promise.resolve()),
  setVisible: vi.fn<(options: { visible: boolean; animated: boolean }) => Promise<void>>(() => Promise.resolve()),
  addListener: vi.fn<(event: string, listener: (event: { id: string }) => void) => Promise<{ remove: typeof remove }>>(
    () => Promise.resolve({ remove }),
  ),
};
const state = { supported: true, occluded: false };

vi.mock('@/lib/native-tab-bar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/native-tab-bar')>();
  return {
    ...actual,
    getNativeTabBar: () => api,
    nativeTabBarSupport: () => Promise.resolve(state.supported),
    isNavOccluded: () => state.occluded,
  };
});

import { useNativeTabBar } from '@/hooks/useNativeTabBar';

const ITEMS: Array<{ id: MainDestinationId; title: string }> = [
  { id: 'today', title: 'Dzisiaj' },
  { id: 'plan', title: 'Plan' },
  { id: 'history', title: 'Historia' },
  { id: 'progress', title: 'Postępy' },
  { id: 'profile', title: 'Profil' },
];

const Harness = ({ pathname, onSelect = () => undefined, items = ITEMS, enabled }: {
  pathname: string;
  onSelect?: (id: MainDestinationId) => void;
  items?: typeof ITEMS;
  enabled?: boolean;
}) => {
  const ref = useRef<HTMLElement | null>(null);
  const shown = useNativeTabBar({ navRef: ref, items, pathname, onSelect, enabled });
  return <nav ref={ref} data-testid="nav" data-shown={String(shown)} />;
};

const lastVisible = () => api.setVisible.mock.calls.at(-1)?.[0];

beforeEach(() => {
  vi.clearAllMocks();
  state.supported = true;
  state.occluded = false;
  document.documentElement.className = 'dark';
  document.documentElement.style.setProperty('--primary', '120 100% 50%');
  localStorage.clear();
});

describe('useNativeTabBar', () => {
  it('telefon bez wsparcia: plugin nietknięty, zostaje menu z WebView', async () => {
    state.supported = false;
    const { getByTestId } = render(<Harness pathname="/" />);
    await act(async () => { await Promise.resolve(); });
    expect(api.configure).not.toHaveBeenCalled();
    expect(api.setVisible).not.toHaveBeenCalled();
    expect(getByTestId('nav').dataset.shown).toBe('false');
  });

  it('wsparcie: konfiguruje pięć zakładek z ikonami, zaznaczeniem i kolorem motywu, potem pokazuje pasek', async () => {
    const { getByTestId } = render(<Harness pathname="/plan/edit" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));
    expect(api.configure).toHaveBeenCalledWith({
      items: [
        { id: 'today', title: 'Dzisiaj', icon: 'TabToday' },
        { id: 'plan', title: 'Plan', icon: 'TabPlan' },
        { id: 'history', title: 'Historia', icon: 'TabHistory' },
        { id: 'progress', title: 'Postępy', icon: 'TabProgress' },
        { id: 'profile', title: 'Profil', icon: 'TabProfile' },
      ],
      selectedId: 'plan',
      dark: true,
      tint: { r: 0, g: 255, b: 0 },
    });
    // Pierwsze pokazanie bez animacji: menu z WebView znika w tej samej chwili.
    expect(lastVisible()).toEqual({ visible: true, animated: false });
  });

  it('zmiana trasy przenosi zaznaczenie; trasa spoza zakładek je zdejmuje', async () => {
    const { getByTestId, rerender } = render(<Harness pathname="/" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));
    rerender(<Harness pathname="/history" />);
    await waitFor(() => expect(api.setSelected).toHaveBeenLastCalledWith({ id: 'history' }));
    rerender(<Harness pathname="/workout/day-1" />);
    await waitFor(() => expect(api.setSelected).toHaveBeenLastCalledWith({ id: null }));
  });

  it('dotknięcie zakładki na pasku natywnym trafia do nawigacji aplikacji', async () => {
    const onSelect = vi.fn();
    const { getByTestId } = render(<Harness pathname="/" onSelect={onSelect} />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));
    const listener = api.addListener.mock.calls.find(([event]) => event === 'select')![1];
    act(() => listener({ id: 'profile' }));
    expect(onSelect).toHaveBeenCalledWith('profile');
    // Nieznany identyfikator z natywnej strony nie nawiguje.
    act(() => listener({ id: 'admin' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('coś zasłania menu (arkusz, przewodnik): pasek natywny znika, a po odsłonięciu wraca', async () => {
    const { getByTestId } = render(<Harness pathname="/" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));

    state.occluded = true;
    const sheet = document.createElement('div');
    act(() => { document.body.appendChild(sheet); });
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('false'));
    expect(lastVisible()).toEqual({ visible: false, animated: true });

    state.occluded = false;
    act(() => { sheet.remove(); });
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));
    expect(lastVisible()).toEqual({ visible: true, animated: true });
  });

  it('zmiana motywu albo języka konfiguruje pasek od nowa', async () => {
    const { getByTestId, rerender } = render(<Harness pathname="/" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));
    expect(api.configure).toHaveBeenCalledTimes(1);

    act(() => { document.documentElement.className = 'light'; });
    await waitFor(() => expect(api.configure).toHaveBeenCalledTimes(2));
    expect(api.configure.mock.calls[1][0]).toMatchObject({ dark: false });

    rerender(<Harness pathname="/" items={ITEMS.map((item) => (item.id === 'today' ? { ...item, title: 'Today' } : item))} />);
    await waitFor(() => expect(api.configure).toHaveBeenCalledTimes(3));
    expect(api.configure.mock.calls[2][0].items[0]).toMatchObject({ id: 'today', title: 'Today' });
  });

  it('zmiana, która nie dotyczy wyglądu paska, nie konfiguruje go ponownie', async () => {
    const { getByTestId } = render(<Harness pathname="/" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));
    act(() => { document.documentElement.style.setProperty('--mobile-nav-clearance', '96px'); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(api.configure).toHaveBeenCalledTimes(1);
  });

  it('po odmontowaniu menu pasek natywny znika i przestaje słuchać', async () => {
    const { getByTestId, unmount } = render(<Harness pathname="/" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));
    unmount();
    expect(lastVisible()).toEqual({ visible: false, animated: false });
    expect(remove).toHaveBeenCalled();
  });

  it('strona zaczęła się przeładowywać, ale została (pobieranie pliku): pasek schowany natywnie wraca', async () => {
    const { getByTestId } = render(<Harness pathname="/" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));
    const reset = api.addListener.mock.calls.find(([event]) => event === 'reset')![1];
    api.setVisible.mockClear();
    act(() => reset({ id: '' }));
    await waitFor(() => expect(api.setVisible).toHaveBeenCalledWith({ visible: true, animated: false }));
    expect(getByTestId('nav').dataset.shown).toBe('true');
  });

  it('ekran bez menu (enabled=false) chowa też pasek natywny', async () => {
    const { getByTestId, rerender } = render(<Harness pathname="/" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));
    rerender(<Harness pathname="/" enabled={false} />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('false'));
    expect(lastVisible()).toEqual({ visible: false, animated: false });
  });

  it('błąd konfiguracji po stronie natywnej zostawia menu z WebView', async () => {
    api.configure.mockRejectedValueOnce(new Error('No host view'));
    const { getByTestId } = render(<Harness pathname="/" />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(getByTestId('nav').dataset.shown).toBe('false');
    expect(api.setVisible).not.toHaveBeenCalledWith(expect.objectContaining({ visible: true }));
  });
});

describe('useNativeTabBar: start aplikacji bez mignięcia menu z WebView', () => {
  const HINT = 'ss-native-tab-bar';

  it('telefon, który już pokazał pasek natywny, chowa menu z WebView od pierwszej klatki', async () => {
    localStorage.setItem(HINT, '1');
    const { getByTestId } = render(<Harness pathname="/" />);
    expect(getByTestId('nav').dataset.shown).toBe('true');
    await waitFor(() => expect(lastVisible()).toEqual({ visible: true, animated: false }));
    expect(getByTestId('nav').dataset.shown).toBe('true');
  });

  it('pierwsze pokazanie paska zapamiętuje to na następny start', async () => {
    const { getByTestId } = render(<Harness pathname="/" />);
    expect(getByTestId('nav').dataset.shown).toBe('false');
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));
    expect(localStorage.getItem(HINT)).toBe('1');
  });

  it('pasek nie przychodzi (brak wsparcia po aktualizacji systemu w dół albo błąd): menu z WebView wraca', async () => {
    localStorage.setItem(HINT, '1');
    state.supported = false;
    const { getByTestId } = render(<Harness pathname="/" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('false'));
    expect(localStorage.getItem(HINT)).toBeNull();
  });

  it('błąd konfiguracji nie zostawia menu w ukryciu', async () => {
    localStorage.setItem(HINT, '1');
    api.configure.mockRejectedValueOnce(new Error('No host view'));
    const { getByTestId } = render(<Harness pathname="/" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('false'));
  });

  it('coś zasłania menu już na starcie: menu z WebView nie zostaje niewidoczne', async () => {
    localStorage.setItem(HINT, '1');
    state.occluded = true;
    const { getByTestId } = render(<Harness pathname="/" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('false'));
    expect(api.setVisible).not.toHaveBeenCalledWith(expect.objectContaining({ visible: true }));
  });
});
