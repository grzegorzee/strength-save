// 2026-12-03: startowa paczka niesie tylko aktywny język. Drugi słownik
// doładowuje się dopiero przy zmianie języka (budżet paczki startowej).
import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { act, render, screen, waitFor } from '@testing-library/react';
import {
  DEFAULT_LANGUAGE,
  loadLocale,
  locales,
  registerLocale,
  resolveInitialLanguage,
  translate,
} from '@/i18n';
import { pl } from '@/i18n/locales/pl';
import { en } from '@/i18n/locales/en';
import { LanguageProvider, useTranslation } from '@/contexts/LanguageContext';

const setNavigatorLanguage = (value: string) => {
  Object.defineProperty(window.navigator, 'language', { value, configurable: true });
};

beforeEach(() => {
  localStorage.clear();
  registerLocale('pl', pl);
  registerLocale('en', en);
  setNavigatorLanguage('en-US');
});

describe('i18n: słowniki ładowane na żądanie', () => {
  it('źródło: żaden słownik nie jest importowany statycznie (tylko typ)', () => {
    const source = readFileSync('src/i18n/index.ts', 'utf8');
    const staticValueImports = source.split('\n')
      .filter((line) => /^import\s/.test(line) && /\.\/locales\//.test(line) && !/^import\s+type\s/.test(line));
    expect(staticValueImports).toEqual([]);
    expect(source).toMatch(/import\('\.\/locales\/pl'\)/);
    expect(source).toMatch(/import\('\.\/locales\/en'\)/);
  });

  it('loadLocale wczytuje brakujący słownik i jest bezpieczne przy powtórzeniu', async () => {
    delete locales.pl;
    expect(translate('pl', 'nav.today')).toBe(en['nav.today']);
    await Promise.all([loadLocale('pl'), loadLocale('pl')]);
    expect(locales.pl).toBeDefined();
    expect(translate('pl', 'nav.today')).toBe(pl['nav.today']);
    await expect(loadLocale('pl')).resolves.toBeUndefined();
  });

  it('translate: brak słownika języka = domyślny, brak domyślnego = dowolny wczytany, brak wszystkich = klucz', () => {
    delete locales.pl;
    expect(translate('pl', 'nav.today')).toBe(en['nav.today']);
    registerLocale('pl', pl);
    delete locales[DEFAULT_LANGUAGE];
    expect(translate(DEFAULT_LANGUAGE, 'nav.today')).toBe(pl['nav.today']);
    delete locales.pl;
    expect(translate('pl', 'nav.today')).toBe('nav.today');
  });

  it('translate nadal podstawia parametry', () => {
    expect(translate('pl', 'picker.showResults', { n: 7 })).toBe('Pokaż wyniki (7)');
  });

  it('język startowy: zapisany wybór wygrywa, śmieci w pamięci = język urządzenia', () => {
    setNavigatorLanguage('pl-PL');
    expect(resolveInitialLanguage()).toBe('pl');
    localStorage.setItem('app-language', 'en');
    expect(resolveInitialLanguage()).toBe('en');
    localStorage.setItem('app-language', 'klingoński');
    expect(resolveInitialLanguage()).toBe('pl');
    setNavigatorLanguage('de-DE');
    expect(resolveInitialLanguage()).toBe(DEFAULT_LANGUAGE);
  });
});

const Probe = () => {
  const { lang, setLang, t } = useTranslation();
  return (
    <div>
      <span data-testid="lang">{lang}</span>
      <span data-testid="label">{t('nav.today')}</span>
      <button type="button" onClick={() => setLang('pl')}>pl</button>
      <button type="button" onClick={() => setLang('en')}>en</button>
    </div>
  );
};

describe('LanguageProvider: zmiana języka doładowuje słownik', () => {
  it('przełącza dopiero po wczytaniu słownika, bez mignięcia kluczy', async () => {
    localStorage.setItem('app-language', 'en');
    delete locales.pl;
    render(<LanguageProvider><Probe /></LanguageProvider>);
    expect(screen.getByTestId('label')).toHaveTextContent(en['nav.today']);

    act(() => { screen.getByRole('button', { name: 'pl' }).click(); });
    // Do czasu wczytania zostaje poprzedni język, nigdy surowy klucz.
    expect(screen.getByTestId('label').textContent).not.toBe('nav.today');
    await waitFor(() => expect(screen.getByTestId('lang')).toHaveTextContent('pl'));
    expect(screen.getByTestId('label')).toHaveTextContent(pl['nav.today']);
    expect(localStorage.getItem('app-language')).toBe('pl');
    expect(document.documentElement.lang).toBe('pl');
  });

  it('wczytany język przełącza się od razu', () => {
    localStorage.setItem('app-language', 'en');
    render(<LanguageProvider><Probe /></LanguageProvider>);
    act(() => { screen.getByRole('button', { name: 'pl' }).click(); });
    expect(screen.getByTestId('lang')).toHaveTextContent('pl');
  });

  it('dwa szybkie wybory: wygrywa ostatni, nie ten, który wczytał się później', async () => {
    localStorage.setItem('app-language', 'en');
    delete locales.pl;
    render(<LanguageProvider><Probe /></LanguageProvider>);
    act(() => {
      screen.getByRole('button', { name: 'pl' }).click();
      screen.getByRole('button', { name: 'en' }).click();
    });
    await loadLocale('pl');
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByTestId('lang')).toHaveTextContent('en');
    expect(localStorage.getItem('app-language')).toBe('en');
  });

  it('start bez słownika zapisanego języka (błąd wczytania): pokazuje wczytany język zamiast kluczy', () => {
    localStorage.setItem('app-language', 'pl');
    delete locales.pl;
    render(<LanguageProvider><Probe /></LanguageProvider>);
    expect(screen.getByTestId('label')).toHaveTextContent(en['nav.today']);
  });
});
