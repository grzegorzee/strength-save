// Dolne menu przy natywnym pasku iOS (2026-12-03): gdy pasek natywny jest na
// ekranie, menu z WebView zostaje w DOM (rezerwa i pomiar miejsca), ale jest
// niewidoczne i niedostępne dla czytnika ekranu. Bez paska natywnego nic się nie zmienia.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { AppNavigation } from '@/components/AppNavigation';

const hook = vi.hoisted(() => ({ shown: false, calls: [] as Array<{ items: Array<{ id: string; title: string }>; pathname: string; onSelect: (id: string) => void }> }));

vi.mock('@/hooks/useNativeTabBar', () => ({
  useNativeTabBar: (options: (typeof hook.calls)[number]) => {
    hook.calls.push(options);
    return hook.shown;
  },
}));
vi.mock('@/contexts/LanguageContext', () => ({
  useTranslation: () => ({ t: (key: string) => key, lang: 'pl' }),
}));
vi.mock('@/contexts/UserContext', () => ({
  useCurrentUser: () => ({ profile: { displayName: 'Test' }, isAdmin: false }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ logout: vi.fn() }) }));
vi.stubGlobal('__APP_VERSION__', '0.0.0-test');

const Where = () => {
  const location = useLocation();
  return <output data-testid="where" data-state={JSON.stringify(location.state)}>{location.pathname}</output>;
};
// Zastępuje ekran „Dzisiaj": rozstrzyga prośbę o start treningu tak jak on.
const Resolve = () => {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" data-testid="resolve-workout" onClick={() => navigate('/workout/day-1?date=2026-12-04', { replace: true, state: null })} />
      <button type="button" data-testid="resolve-stay" onClick={() => navigate('/', { replace: true, state: null })} />
    </>
  );
};
const renderNav = (path = '/plan') => render(
  <MemoryRouter initialEntries={[path]}><AppNavigation /><Where /><Resolve /></MemoryRouter>,
);
const mobileNav = (container: HTMLElement) => container.querySelector('nav[aria-label="nav.ariaMobile"]') as HTMLElement;

beforeEach(() => {
  hook.shown = false;
  hook.calls.length = 0;
});

describe('dolne menu a natywny pasek iOS', () => {
  it('bez paska natywnego menu z WebView jest widoczne i dostępne jak dotąd', () => {
    const { container } = renderNav();
    const nav = mobileNav(container);
    expect(nav.classList.contains('opacity-0')).toBe(false);
    expect(nav.hasAttribute('aria-hidden')).toBe(false);
    expect(nav.querySelector('a')!.hasAttribute('tabindex')).toBe(false);
  });

  it('z paskiem natywnym menu z WebView zostaje w DOM, ale niewidoczne i poza czytnikiem ekranu', () => {
    hook.shown = true;
    const { container } = renderNav();
    const nav = mobileNav(container);
    expect(nav.classList.contains('opacity-0')).toBe(true);
    expect(nav.getAttribute('aria-hidden')).toBe('true');
    expect(Array.from(nav.querySelectorAll('a, button')).every((item) => item.getAttribute('tabindex') === '-1')).toBe(true);
    // Niewidoczne menu musi dalej łapać „trafienie", inaczej test zasłonięcia zawsze by je chował.
    expect(nav.classList.contains('pointer-events-none')).toBe(false);
  });

  it('przekazuje paskowi cztery zakładki i przycisk „Trening" z podpisami w języku aplikacji oraz bieżącą trasę', () => {
    renderNav('/history');
    const last = hook.calls.at(-1)!;
    expect(last.pathname).toBe('/history');
    expect(last.items).toEqual([
      { id: 'today', title: 'nav.today' },
      { id: 'plan', title: 'nav.plan' },
      { id: 'workout', title: 'nav.workout' },
      { id: 'progress', title: 'nav.progress' },
      { id: 'profile', title: 'nav.profile' },
    ]);
  });

  it('wybór zakładki na pasku natywnym zmienia trasę', async () => {
    const { getByTestId, findByText } = renderNav('/plan');
    hook.calls.at(-1)!.onSelect('progress');
    await findByText('/achievements');
    expect(getByTestId('where').textContent).toBe('/achievements');
  });

  it('„Trening" na pasku natywnym prosi ekran „Dzisiaj" o start treningu', async () => {
    const { getByTestId, findByText } = renderNav('/profile');
    hook.calls.at(-1)!.onSelect('workout');
    await findByText('/');
    expect(JSON.parse(getByTestId('where').dataset.state!)).toEqual({ startWorkout: true });
  });

  // Zgłoszenie właściciela 2026-12-04: po tapnięciu „Trening" soczewka zaznaczenia
  // przejeżdżała przez cały pasek do „Dzisiaj" (trasa prośby to „/"), zanim trening
  // się otworzył. Dopóki „Dzisiaj" rozstrzyga prośbę, menu pokazuje poprzedni ekran.
  it('w trakcie prośby o start treningu zaznaczenie nie skacze na „Dzisiaj"', async () => {
    const { container, getByTestId, findByText } = renderNav('/achievements');
    hook.calls.at(-1)!.onSelect('workout');
    await findByText('/');
    expect(hook.calls.at(-1)!.pathname).toBe('/achievements');
    const current = () => Array.from(mobileNav(container).querySelectorAll('[aria-current="page"]')).map((item) => item.getAttribute('data-tour'));
    expect(current()).toEqual(['nav-progress']);

    // Trening się otwiera: żadna zakładka nie jest zaznaczona, bez przystanku na „Dzisiaj".
    fireEvent.click(getByTestId('resolve-workout'));
    expect(hook.calls.at(-1)!.pathname).toBe('/workout/day-1');
    expect(current()).toEqual([]);
    expect(hook.calls.map((call) => call.pathname)).not.toContain('/');
  });

  it('gdy nie ma czego otworzyć, zaznaczenie przechodzi na „Dzisiaj" dopiero po rozstrzygnięciu', async () => {
    const { container, getByTestId, findByText } = renderNav('/achievements');
    hook.calls.at(-1)!.onSelect('workout');
    await findByText('/');
    expect(hook.calls.at(-1)!.pathname).toBe('/achievements');
    fireEvent.click(getByTestId('resolve-stay'));
    expect(hook.calls.at(-1)!.pathname).toBe('/');
    expect(Array.from(mobileNav(container).querySelectorAll('[aria-current="page"]')).map((item) => item.getAttribute('data-tour'))).toEqual(['nav-today']);
  });
});
