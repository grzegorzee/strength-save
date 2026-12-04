// Rząd zakładek Postępów (2026-12-04, decyzja właściciela): po wejściu środkowego
// przycisku „Trening" do dolnego menu Historia nie ma własnej zakładki i jest
// piątym widokiem Postępów na telefonie. Na dużym ekranie zostają cztery zakładki,
// bo boczne menu dalej ma osobną pozycję Historia.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ProgressHeader } from '@/components/ProgressHeader';
import { translate } from '@/i18n';

vi.mock('@/contexts/LanguageContext', () => ({
  useTranslation: () => ({ t: (key: Parameters<typeof translate>[1]) => translate('pl', key), lang: 'pl' }),
}));

const Where = () => {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
};

const renderHeader = (view: 'records' | 'analytics' | 'history', path: string) => render(
  <MemoryRouter initialEntries={[path]}><ProgressHeader view={view} /><Where /></MemoryRouter>,
);

describe('rząd zakładek Postępów', () => {
  it('pokazuje pięć widoków: Wyniki, Wykresy, Rekordy, Odznaki i Historię', () => {
    renderHeader('analytics', '/achievements');
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Wyniki', 'Wykresy', 'Rekordy', 'Odznaki', 'Historia']);
    expect(screen.getByTestId('progress-view-summary')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('progress-view-history')).toHaveAttribute('aria-selected', 'false');
  });

  it('Historia jest tylko na telefonie: duży ekran zostaje przy czterech zakładkach', () => {
    renderHeader('analytics', '/achievements');
    expect(screen.getByTestId('progress-view-history').className).toContain('desktop-shell:hidden');
    for (const id of ['summary', 'charts', 'records', 'badges']) {
      expect(screen.getByTestId(`progress-view-${id}`).className).not.toContain('desktop-shell:hidden');
    }
  });

  // Pięć słów nie mieści się zawsze: wąski telefon (320 px) i powiększony tekst
  // systemowy. Rząd ma się wtedy zawinąć, a nie uciąć Historię poza ekran ani
  // przewijać w bok (jak chipy w Historii). Poniżej 360 px zakładki oddają
  // odstępy, żeby standardowy tekst został w jednym rzędzie.
  it('gdy słowa się nie mieszczą, rząd się zawija zamiast ucinać ostatnią zakładkę', () => {
    renderHeader('analytics', '/achievements');
    const rail = screen.getByRole('tablist');
    expect(rail.className).toContain('flex-wrap');
    expect(rail.className).not.toContain('overflow-x-auto');
    expect(rail.className).not.toContain('grid-cols');
    for (const tab of screen.getAllByRole('tab')) {
      expect(tab.className).toContain('whitespace-nowrap');
      expect(tab.className).toContain('flex-auto');
      expect(tab.className).toContain('phone:flex-1');
      expect(tab.className).toContain('phone:px-1');
    }
  });

  it('tap w Historię otwiera /history, a na Historii zaznaczona jest tylko ona', () => {
    renderHeader('analytics', '/achievements');
    fireEvent.click(screen.getByRole('tab', { name: 'Historia' }));
    expect(screen.getByTestId('where').textContent).toBe('/history');
  });

  it('z Historii wraca się do widoków Postępów tym samym rzędem', () => {
    renderHeader('history', '/history');
    expect(screen.getAllByRole('tab').filter((tab) => tab.getAttribute('aria-selected') === 'true').map((tab) => tab.textContent)).toEqual(['Historia']);
    fireEvent.click(screen.getByRole('tab', { name: 'Rekordy' }));
    expect(screen.getByTestId('where').textContent).toBe('/achievements?view=records');
  });

  it('każda zakładka ma co najmniej 44 px dotyku i przewodnik ma swój cel na Historii', () => {
    renderHeader('analytics', '/achievements');
    for (const tab of screen.getAllByRole('tab')) expect(tab.className).toContain('min-h-11');
    expect(screen.getByTestId('progress-view-history').getAttribute('data-tour')).toBe('progress-history');
  });
});
