// Sterowanie natywnym dolnym menu iOS (2026-12-03). Hook pokazuje pasek natywny
// tylko wtedy, gdy telefon go wspiera i nic nie zasłania menu z WebView; w każdej
// innej chwili zostaje menu z WebView (stan zwracany przez hook = „natywny widoczny").
import { useRef } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MobileTabId } from '@/lib/main-navigation';

const remove = vi.fn();
type ConfigureOptions = { items: Array<{ id: string; title: string; icon: string; prominent?: boolean }>; selectedId: string | null; dark: boolean };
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
const state = { supported: true, cover: 'none' as 'none' | 'modal' | 'gone' | 'other' };

vi.mock('@/lib/native-tab-bar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/native-tab-bar')>();
  return {
    ...actual,
    getNativeTabBar: () => api,
    nativeTabBarSupport: () => Promise.resolve(state.supported),
    navCover: () => state.cover,
  };
});

import { useNativeTabBar } from '@/hooks/useNativeTabBar';

const ITEMS: Array<{ id: MobileTabId; title: string }> = [
  { id: 'today', title: 'Dzisiaj' },
  { id: 'plan', title: 'Plan' },
  { id: 'workout', title: 'Trening' },
  { id: 'progress', title: 'Postępy' },
  { id: 'profile', title: 'Profil' },
];

const Harness = ({ pathname, onSelect = () => undefined, items = ITEMS, enabled }: {
  pathname: string;
  onSelect?: (id: MobileTabId) => void;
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
  state.cover = 'none';
  document.documentElement.className = 'dark';
  document.documentElement.style.setProperty('--primary', '120 100% 50%');
  document.documentElement.style.setProperty('--primary-foreground', '0 0% 0%');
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

  it('wsparcie: konfiguruje cztery zakładki i przycisk „Trening" z ikonami, zaznaczeniem i kolorem motywu, potem pokazuje pasek', async () => {
    const { getByTestId } = render(<Harness pathname="/plan/edit" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));
    expect(api.configure).toHaveBeenCalledWith({
      items: [
        { id: 'today', title: 'Dzisiaj', icon: 'TabToday' },
        { id: 'plan', title: 'Plan', icon: 'TabPlan' },
        { id: 'workout', title: 'Trening', icon: 'TabWorkout', prominent: true },
        { id: 'progress', title: 'Postępy', icon: 'TabProgress' },
        { id: 'profile', title: 'Profil', icon: 'TabProfile' },
      ],
      selectedId: 'plan',
      dark: true,
      tint: { r: 0, g: 255, b: 0 },
      // Kolor ikony na przycisku „Trening": ten sam, co tekst na przyciskach motywu.
      onTint: { r: 0, g: 0, b: 0 },
    });
    // Pierwsze pokazanie bez animacji: menu z WebView znika w tej samej chwili.
    expect(lastVisible()).toEqual({ visible: true, animated: false });
  });

  it('zmiana trasy przenosi zaznaczenie; trasa spoza zakładek je zdejmuje', async () => {
    const { getByTestId, rerender } = render(<Harness pathname="/" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));
    // Historia jest widokiem Postępów, więc zaznacza Postępy.
    rerender(<Harness pathname="/history" />);
    await waitFor(() => expect(api.setSelected).toHaveBeenLastCalledWith({ id: 'progress' }));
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

  it('przycisk „Trening" uruchamia akcję, a zaznaczenie zostaje przy bieżącym ekranie', async () => {
    const onSelect = vi.fn();
    const { getByTestId } = render(<Harness pathname="/plan" onSelect={onSelect} />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));
    const listener = api.addListener.mock.calls.find(([event]) => event === 'select')![1];
    api.setSelected.mockClear();
    act(() => listener({ id: 'workout' }));
    expect(onSelect).toHaveBeenCalledWith('workout');
    expect(api.setSelected).toHaveBeenLastCalledWith({ id: 'plan' });
    // Zwykła zakładka nie cofa zaznaczenia: pójdzie za zmianą trasy.
    api.setSelected.mockClear();
    act(() => listener({ id: 'profile' }));
    expect(api.setSelected).not.toHaveBeenCalled();
  });

  it('coś zasłania menu (przewodnik, nakładka): pasek natywny znika, a po odsłonięciu wraca', async () => {
    const { getByTestId } = render(<Harness pathname="/" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));

    state.cover = 'other';
    const sheet = document.createElement('div');
    act(() => { document.body.appendChild(sheet); });
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('false'));
    expect(lastVisible()).toEqual({ visible: false, animated: true });

    state.cover = 'none';
    act(() => { sheet.remove(); });
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));
    expect(lastVisible()).toEqual({ visible: true, animated: true });
  });

  // 2026-12-04: menu z WebView ma inny kształt niż pasek natywny (wyższa tafla,
  // większe koło „Trening"). Pod oknem dialogowym nie wraca, bo przy zamykaniu
  // okna migało przez klatkę przed paskiem natywnym.
  it('okno dialogowe nad menu: pasek natywny znika, a menu z WebView zostaje niewidoczne', async () => {
    const { getByTestId } = render(<Harness pathname="/" />);
    await waitFor(() => expect(lastVisible()).toEqual({ visible: true, animated: false }));

    state.cover = 'modal';
    const dialog = document.createElement('div');
    act(() => { document.body.appendChild(dialog); });
    await waitFor(() => expect(lastVisible()).toEqual({ visible: false, animated: true }));
    expect(getByTestId('nav').dataset.shown).toBe('true');

    state.cover = 'none';
    act(() => { dialog.remove(); });
    await waitFor(() => expect(lastVisible()).toEqual({ visible: true, animated: true }));
    expect(getByTestId('nav').dataset.shown).toBe('true');
  });

  // Ekran ładowania trasy chowa cały układ strony razem z menu z WebView.
  it('menu z WebView schowane razem z układem strony: po powrocie nie miga przed paskiem natywnym', async () => {
    const { getByTestId } = render(<Harness pathname="/" />);
    await waitFor(() => expect(lastVisible()).toEqual({ visible: true, animated: false }));

    state.cover = 'gone';
    const loader = document.createElement('div');
    act(() => { document.body.appendChild(loader); });
    await waitFor(() => expect(lastVisible()).toEqual({ visible: false, animated: true }));
    expect(getByTestId('nav').dataset.shown).toBe('true');

    state.cover = 'none';
    act(() => { loader.remove(); });
    await waitFor(() => expect(lastVisible()).toEqual({ visible: true, animated: true }));
    expect(getByTestId('nav').dataset.shown).toBe('true');
  });

  it('okno dialogowe zamienia się w inną nakładkę: menu z WebView wraca', async () => {
    const { getByTestId } = render(<Harness pathname="/" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('true'));

    state.cover = 'modal';
    const layer = document.createElement('div');
    act(() => { document.body.appendChild(layer); });
    await waitFor(() => expect(lastVisible()).toEqual({ visible: false, animated: true }));

    state.cover = 'other';
    const other = document.createElement('div');
    act(() => { document.body.appendChild(other); });
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('false'));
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
    state.cover = 'other';
    const { getByTestId } = render(<Harness pathname="/" />);
    await waitFor(() => expect(getByTestId('nav').dataset.shown).toBe('false'));
    expect(api.setVisible).not.toHaveBeenCalledWith(expect.objectContaining({ visible: true }));
  });
});
