// Szkło pływających pasków (2026-12-03, prośba właściciela o „liquid glass").
// Dolne menu i pasek „Wstecz" stały na tafli arkuszy (90-94% krycia), więc
// szkła nie było widać. Dostają własną taflę .kinetic-glass-bar: wyraźnie
// przezroczystą, z rozmyciem tła i krawędzią światła. Test pilnuje, żeby
// szkło zostało szkłem, a etykiety menu czytelne.
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { AppNavigation } from '@/components/AppNavigation';
import { BackBar } from '@/components/BackBar';
import { APP_THEMES } from '@/lib/app-theme';

vi.mock('@/contexts/LanguageContext', () => ({
  useTranslation: () => ({ t: (key: string) => key, lang: 'pl' }),
}));
vi.mock('@/contexts/UserContext', () => ({
  useCurrentUser: () => ({ profile: { displayName: 'Test' }, isAdmin: false }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ logout: vi.fn() }) }));
vi.stubGlobal('__APP_VERSION__', '0.0.0-test');

const css = readFileSync('src/index.css', 'utf8');

const BAR_SELECTORS: Record<string, string> = {
  papier: '.kinetic-glass-bar',
  onyks: '.dark .kinetic-glass-bar',
  karbon: '.dark[data-theme="karbon"] .kinetic-glass-bar',
  polnoc: '.dark[data-theme="polnoc"] .kinetic-glass-bar',
  zar: '.dark[data-theme="zar"] .kinetic-glass-bar',
};

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const block = (selector: string): string => {
  const match = css.match(new RegExp(`^\\s*${escapeRegExp(selector)}\\s*\\{([\\s\\S]*?)\\n\\s*\\}`, 'm'));
  expect(match, `brak bloku ${selector} w src/index.css`).not.toBeNull();
  return match![1].replace(/\/\*[\s\S]*?\*\//g, '');
};

const alphaOf = (body: string, token: string): number => {
  const match = body.match(new RegExp(`--${token}:\\s*rgba\\(\\s*\\d+,\\s*\\d+,\\s*\\d+,\\s*([\\d.]+)\\s*\\)`));
  expect(match, `brak --${token} jako rgba()`).not.toBeNull();
  return Number(match![1]);
};

describe('szkło pływających pasków: tafla w CSS', () => {
  it('każdy motyw ma własny odcień tafli paska', () => {
    expect(Object.keys(BAR_SELECTORS).sort()).toEqual(APP_THEMES.map((theme) => theme.id).sort());
    for (const selector of Object.values(BAR_SELECTORS)) block(selector);
  });

  it('rozmywa tło także na iOS (prefiks -webkit-) i nie używa will-change ani color-mix', () => {
    const base = block(BAR_SELECTORS.papier);
    expect(base).toMatch(/-webkit-backdrop-filter:\s*blur\((\d+)px\)/);
    expect(base).toMatch(/[^-]backdrop-filter:\s*blur\((\d+)px\)/);
    const blur = Number(base.match(/[^-]backdrop-filter:\s*blur\((\d+)px\)/)![1]);
    expect(blur).toBeGreaterThanOrEqual(20);
    for (const selector of Object.values(BAR_SELECTORS)) {
      const body = block(selector);
      expect(body).not.toMatch(/will-change/);
      expect(body).not.toMatch(/color-mix\(/);
    }
  });

  it.each(Object.keys(BAR_SELECTORS))('%s: tafla przepuszcza tło, ale etykiety zostają czytelne', (id) => {
    const body = block(BAR_SELECTORS[id]);
    const top = alphaOf(body, 'glass-bar-top');
    const bottom = alphaOf(body, 'glass-bar-bottom');
    // Góra (ikony) wyraźnie przezroczysta; dół (etykiety 11 px) gęstszy.
    expect(top).toBeGreaterThanOrEqual(0.4);
    expect(top).toBeLessThanOrEqual(0.6);
    expect(bottom).toBeGreaterThanOrEqual(0.62);
    expect(bottom).toBeLessThanOrEqual(0.8);
    expect(bottom).toBeGreaterThan(top);
  });

  it('bez rozmycia tafla kryje: brak backdrop-filter albo systemowe „Zmniejsz przezroczystość"', () => {
    const opaque = /\.kinetic-glass-bar,\s*\n\s*\.dark \.kinetic-glass-bar\s*\{[^}]*background:\s*hsl\(var\(--surface-low\)\);/;
    const supports = css.match(/@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)\s*\{([\s\S]*?)\n {2}\}/);
    expect(supports, 'brak @supports not (backdrop-filter)').not.toBeNull();
    expect(supports![1]).toMatch(opaque);
    const reduced = css.match(/@media \(prefers-reduced-transparency: reduce\)\s*\{([\s\S]*?)\n {2}\}/);
    expect(reduced, 'brak @media (prefers-reduced-transparency)').not.toBeNull();
    expect(reduced![1]).toMatch(opaque);
    expect(reduced![1]).toMatch(/backdrop-filter:\s*none/);
  });

  it('krawędź światła: wewnętrzny połysk u góry w jasnym i ciemnym wariancie', () => {
    for (const id of ['papier', 'onyks']) {
      expect(block(BAR_SELECTORS[id]), id).toMatch(/box-shadow:[^;]*inset 0 1px 0 rgba\(255, 255, 255/);
    }
  });
});

describe('szkło pływających pasków: użycie', () => {
  // Klasa narzędziowa shadow-[…] nadpisałaby box-shadow tafli (połysk krawędzi).
  const expectGlassBar = (element: HTMLElement | null) => {
    expect(element).not.toBeNull();
    expect(element!.classList.contains('kinetic-glass-bar')).toBe(true);
    expect(element!.classList.contains('kinetic-glass-sheet')).toBe(false);
    expect(element!.className).not.toMatch(/(^|\s)shadow-/);
  };

  it('dolne menu stoi na tafli paska', () => {
    const { container } = render(<MemoryRouter><AppNavigation /></MemoryRouter>);
    expectGlassBar(container.querySelector('nav[aria-label="nav.ariaMobile"]'));
  });

  it('pasek „Wstecz" stoi na tej samej tafli', () => {
    const { getByTestId } = render(<BackBar onBack={() => undefined} title="Ćwiczenia" />);
    expectGlassBar(getByTestId('back-bar'));
  });
});
