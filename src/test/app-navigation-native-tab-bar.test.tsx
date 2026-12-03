// Dolne menu przy natywnym pasku iOS (2026-12-03): gdy pasek natywny jest na
// ekranie, menu z WebView zostaje w DOM (rezerwa i pomiar miejsca), ale jest
// niewidoczne i niedostępne dla czytnika ekranu. Bez paska natywnego nic się nie zmienia.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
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

const Where = () => <output data-testid="where">{useLocation().pathname}</output>;
const renderNav = (path = '/plan') => render(
  <MemoryRouter initialEntries={[path]}><AppNavigation /><Where /></MemoryRouter>,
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
    expect(Array.from(nav.querySelectorAll('a')).every((link) => link.getAttribute('tabindex') === '-1')).toBe(true);
    // Niewidoczne menu musi dalej łapać „trafienie", inaczej test zasłonięcia zawsze by je chował.
    expect(nav.classList.contains('pointer-events-none')).toBe(false);
  });

  it('przekazuje paskowi pięć zakładek z podpisami w języku aplikacji i bieżącą trasę', () => {
    renderNav('/history');
    const last = hook.calls.at(-1)!;
    expect(last.pathname).toBe('/history');
    expect(last.items).toEqual([
      { id: 'today', title: 'nav.today' },
      { id: 'plan', title: 'nav.plan' },
      { id: 'history', title: 'nav.history' },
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
});
