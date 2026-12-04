import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AppNavigation } from '@/components/AppNavigation';
import { translate, type LanguageCode } from '@/i18n';
import { MOBILE_TABS } from '@/lib/main-navigation';

let activeLanguage: LanguageCode = 'pl';
vi.mock('@/contexts/LanguageContext', () => ({
  useTranslation: () => ({
    t: (key: Parameters<typeof translate>[1]) => translate(activeLanguage, key),
    lang: activeLanguage,
  }),
}));
vi.mock('@/contexts/UserContext', () => ({
  useCurrentUser: () => ({ uid: 'u1', profile: { displayName: 'Test' }, isAdmin: false }),
}));
const drafts = vi.hoisted(() => ({ active: null as unknown, load: null as unknown as ReturnType<typeof vi.fn> }));
vi.mock('@/lib/workout-draft-db', () => {
  drafts.load = vi.fn(async () => drafts.active);
  return { workoutDraftDb: { loadActiveDraft: drafts.load } };
});
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ logout: vi.fn() }) }));

// __APP_VERSION__ definiuje vite.config (define); vitest.config go nie ma.
vi.stubGlobal('__APP_VERSION__', '0.0.0-test');

const Where = () => {
  const location = useLocation();
  return <output data-testid="where" data-state={JSON.stringify(location.state)}>{location.pathname}</output>;
};

const localToday = () => {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

beforeEach(() => {
  drafts.active = null;
  drafts.load.mockClear();
});

describe('AppNavigation mobile', () => {
  // 2026-12-04 (decyzja właściciela, makieta „środkowy przycisk Trening"):
  // cztery zakładki i przycisk akcji pośrodku; Historia przeszła do Postępów.
  it.each([
    ['pl', ['Dzisiaj', 'Plan', 'Trening', 'Postępy', 'Profil']],
    ['en', ['Today', 'Plan', 'Workout', 'Progress', 'Profile']],
  ] as const)('%s renderuje cztery zakładki i przycisk „Trening" z pełnymi etykietami', (lang, labels) => {
    activeLanguage = lang;
    const { container } = render(<MemoryRouter><AppNavigation /></MemoryRouter>);
    const mobileNav = container.querySelector(
      `nav[aria-label="${translate(lang, 'nav.ariaMobile')}"]`,
    ) as HTMLElement;
    const mobileLinks = Array.from(mobileNav.querySelectorAll('a'))
      .map((a) => a.getAttribute('href'));
    expect(mobileLinks).toEqual(['/', '/plan', '/achievements', '/profile']);
    expect(mobileLinks).not.toContain('/history');
    expect(mobileLinks).not.toContain('/exercises');
    // Kolejność na ekranie: przycisk stoi dokładnie pośrodku.
    expect(Array.from(mobileNav.children).map((child) => child.textContent)).toEqual([...labels]);
    expect(mobileNav.children[2].tagName).toBe('BUTTON');
    expect(MOBILE_TABS[2].path).toBeNull();
  });

  // 2026-12-03 (zgłoszenie właściciela): ikony stały nierówno, bo szerokość
  // zakładki szła z długości etykiety. Pięć równych kolumn, które rosną tylko
  // wtedy, gdy słowo się nie mieści (stary wymóg z 2026-09-29: bez łamania słów).
  it('pięć równych kolumn: siatka minmax(min-content, 1fr), bez szerokości z treści', () => {
    activeLanguage = 'pl';
    const { container } = render(<MemoryRouter><AppNavigation /></MemoryRouter>);
    const mobileNav = container.querySelector(
      `nav[aria-label="${translate('pl', 'nav.ariaMobile')}"]`,
    ) as HTMLElement;
    expect(mobileNav.className).toContain('grid-cols-[repeat(5,minmax(min-content,1fr))]');
    expect(mobileNav.className).not.toMatch(/\bjustify-around\b/);
    expect(mobileNav.children).toHaveLength(5);
    for (const item of Array.from(mobileNav.children)) expect(item.className).not.toMatch(/\bflex-auto\b/);
  });

  it('oznacza aktywną zakładkę i zachowuje co najmniej 44 px obszaru dotyku', () => {
    activeLanguage = 'pl';
    const { container } = render(
      <MemoryRouter initialEntries={['/plan']}><AppNavigation /></MemoryRouter>,
    );
    const mobileNav = container.querySelector(
      `nav[aria-label="${translate('pl', 'nav.ariaMobile')}"]`,
    ) as HTMLElement;

    const active = within(mobileNav).getByRole('link', { name: /Plan/i });
    expect(active.getAttribute('aria-current')).toBe('page');
    expect(active.className).toContain('min-h-11');
    expect(mobileNav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it('na Historii aktywna jest zakładka Postępy (Historia to jej widok)', () => {
    activeLanguage = 'pl';
    const { container } = render(
      <MemoryRouter initialEntries={['/history']}><AppNavigation /></MemoryRouter>,
    );
    const mobileNav = container.querySelector(
      `nav[aria-label="${translate('pl', 'nav.ariaMobile')}"]`,
    ) as HTMLElement;
    expect(within(mobileNav).getByRole('link', { name: /Postępy/i }).getAttribute('aria-current')).toBe('page');
    expect(mobileNav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it('przycisk „Trening" ma opis dla czytnika, 44 px dotyku i prosi „Dzisiaj" o start treningu', () => {
    activeLanguage = 'pl';
    const { container, getByTestId } = render(
      <MemoryRouter initialEntries={['/profile']}><AppNavigation /><Where /></MemoryRouter>,
    );
    const mobileNav = container.querySelector(
      `nav[aria-label="${translate('pl', 'nav.ariaMobile')}"]`,
    ) as HTMLElement;
    const button = within(mobileNav).getByRole('button', { name: translate('pl', 'nav.workoutAria') });
    expect(button.className).toContain('min-h-11');
    expect(button.hasAttribute('aria-current')).toBe(false);
    fireEvent.click(button);
    expect(getByTestId('where').textContent).toBe('/');
    expect(JSON.parse(getByTestId('where').dataset.state!)).toEqual({ startWorkout: true });
    // Poza ekranem treningu przycisk nie czyta szkiców: decyduje „Dzisiaj".
    expect(drafts.load).not.toHaveBeenCalled();
  });

  // Dolne menu jest widoczne także w sesji: tap w „Trening" na ekranie trwającego
  // treningu nie może go przeładować.
  it('na ekranie trwającego treningu przycisk „Trening" zostawia użytkownika na miejscu', async () => {
    activeLanguage = 'pl';
    const today = localToday();
    drafts.active = { dayId: 'day-1', date: today, sessionId: 's1', completedLocally: false, finalSyncPending: false };
    const { getByTestId } = render(
      <MemoryRouter initialEntries={[`/workout/day-1?date=${today}`]}><AppNavigation /><Where /></MemoryRouter>,
    );
    await act(async () => { fireEvent.click(getByTestId('nav-workout')); });
    expect(drafts.load).toHaveBeenCalledWith('u1');
    expect(getByTestId('where').textContent).toBe('/workout/day-1');
    expect(getByTestId('where').dataset.state).toBe('null');
  });

  it('z podglądu innego dnia przycisk „Trening" prowadzi przez „Dzisiaj" do trwającego treningu', async () => {
    activeLanguage = 'pl';
    const today = localToday();
    drafts.active = { dayId: 'day-1', date: today, sessionId: 's1', completedLocally: false, finalSyncPending: false };
    const { getByTestId } = render(
      <MemoryRouter initialEntries={['/workout/day-2?date=2099-01-05']}><AppNavigation /><Where /></MemoryRouter>,
    );
    fireEvent.click(getByTestId('nav-workout'));
    await waitFor(() => expect(getByTestId('where').textContent).toBe('/'));
    expect(JSON.parse(getByTestId('where').dataset.state!)).toEqual({ startWorkout: true });
  });

  it('gdy szkicu nie da się odczytać, przycisk działa jak zwykle', async () => {
    activeLanguage = 'pl';
    drafts.load.mockRejectedValueOnce(new Error('idb'));
    const { getByTestId } = render(
      <MemoryRouter initialEntries={[`/workout/day-1?date=${localToday()}`]}><AppNavigation /><Where /></MemoryRouter>,
    );
    fireEvent.click(getByTestId('nav-workout'));
    await waitFor(() => expect(getByTestId('where').textContent).toBe('/'));
  });
});
