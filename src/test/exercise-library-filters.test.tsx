// Baza ćwiczeń: ten sam przycisk filtrów co w oknie wyboru ćwiczeń (propozycja v3,
// „Ten sam przycisk filtrów trafi też tutaj"). Filtr działa na całą bazę: z aktywnym
// filtrem ekran pokazuje płaską listę wyników, jak przy wyszukiwaniu.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { exerciseLibrary, EQUIPMENT_KEYS, MOVEMENT_KEYS, type LibraryExercise } from '@/data/exerciseLibrary';
import { translate } from '@/i18n';
import type { TranslationKey } from '@/i18n';
import type { CustomExercise } from '@/hooks/useCustomExercises';
import ExerciseLibrary from '@/pages/ExerciseLibrary';

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => vi.fn() };
});
vi.mock('@/contexts/UserContext', () => ({
  useCurrentUser: () => ({ uid: 'u1', profile: null, isAdmin: false }),
}));
const customFixture = vi.hoisted(() => ({ list: [] as CustomExercise[] }));
vi.mock('@/hooks/useCustomExercises', () => ({
  useCustomExercises: () => ({
    customExercises: customFixture.list,
    addCustomExercise: vi.fn(),
    removeCustomExercise: vi.fn(),
    isLoaded: true,
  }),
}));

const pl = (key: string) => translate('pl', key as TranslationKey);
const renderPage = (initialEntry = '/exercises') => render(
  <MemoryRouter initialEntries={[initialEntry]}>
    <LanguageProvider>
      <ExerciseLibrary />
    </LanguageProvider>
  </MemoryRouter>,
);

const openSheet = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Filtry' }));
  return screen.getByTestId('library-filters-sheet');
};
// Radix Tabs przełącza zakładkę na mousedown, nie na click.
const openTab = (sheet: HTMLElement, name: RegExp) => {
  const tab = within(sheet).getByRole('tab', { name });
  fireEvent.mouseDown(tab, { button: 0 });
  fireEvent.click(tab);
};
const pick = (sheet: HTMLElement, tab: RegExp, label: string) => {
  openTab(sheet, tab);
  fireEvent.click(within(sheet).getByRole('button', { name: label }));
};
const resultNames = () => within(screen.getByTestId('library-results'))
  .getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('app-language', 'pl');
  customFixture.list = [];
});

describe('Baza ćwiczeń: przycisk filtrów', () => {
  it('stoi obok wyszukiwarki; bez filtrów ekran pokazuje kafle grup jak dotąd', () => {
    renderPage();
    const button = screen.getByTestId('library-filters-button');
    expect(button).toHaveAccessibleName('Filtry');
    expect(button.className).toContain('h-11');
    expect(button.className).toContain('w-11');
    expect(button.parentElement?.parentElement).toContainElement(screen.getByTestId('exercise-search'));
    expect(screen.queryByTestId('library-filters-count')).toBeNull();
    expect(screen.queryByTestId('library-active-filters')).toBeNull();
    expect(screen.getAllByTestId('exercise-group-tile').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('library-results')).toBeNull();
  });

  it('arkusz ma te same zakładki co okno wyboru: Mięśnie, Sprzęt, Ruch', () => {
    renderPage();
    const sheet = openSheet();
    expect(within(sheet).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Mięśnie', 'Sprzęt', 'Ruch']);
    openTab(sheet, /Sprzęt/);
    for (const key of EQUIPMENT_KEYS) {
      expect(within(sheet).getByRole('button', { name: pl(`picker.equipment.${key}`) })).toHaveAttribute('aria-pressed', 'false');
    }
    openTab(sheet, /Ruch/);
    for (const key of MOVEMENT_KEYS) {
      expect(within(sheet).getByRole('button', { name: pl(`picker.movement.${key}`) })).toBeTruthy();
    }
  });

  it('filtr sprzętu zamienia kafle grup na płaską listę pasujących ćwiczeń z całej bazy', () => {
    renderPage();
    const expected = exerciseLibrary.filter((ex) => ex.equipment === 'kettlebell').map((ex) => ex.name);
    expect(expected.length).toBeGreaterThan(0);
    const sheet = openSheet();
    pick(sheet, /Sprzęt/, 'Kettlebell');
    expect(within(sheet).getByRole('button', { name: `Pokaż wyniki (${expected.length})` })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: `Pokaż wyniki (${expected.length})` }));

    expect(screen.queryAllByTestId('exercise-group-tile')).toHaveLength(0);
    expect(resultNames().sort()).toEqual([...expected].sort());
    // Jak na liście grupy (v3): nazwa do dwóch linii, bo obcięte warianty tego
    // samego ćwiczenia były na liście wyników nie do odróżnienia.
    for (const heading of within(screen.getByTestId('library-results')).getAllByRole('heading', { level: 3 })) {
      expect(heading.className).toContain('line-clamp-2');
      expect(heading.className).not.toMatch(/\btruncate\b/);
    }
    expect(screen.getByTestId('library-filters-count').textContent).toBe('1');
    const chips = screen.getByTestId('library-active-filters');
    expect(within(chips).getByRole('button', { name: 'Usuń filtr: Kettlebell' })).toBeTruthy();
  });

  it('zakładki zawężają się nawzajem i łączą z wyszukiwaniem', () => {
    renderPage();
    const sheet = openSheet();
    pick(sheet, /Mięśnie/, 'Klatka piersiowa');
    pick(sheet, /Sprzęt/, 'Hantle');
    const expected = exerciseLibrary.filter((ex) => ex.category === 'chest' && ex.equipment === 'dumbbell');
    expect(expected.length).toBeGreaterThan(1);
    // Otwarty arkusz ukrywa ekran pod spodem przed czytnikiem; lista jest już przefiltrowana.
    fireEvent.click(within(sheet).getByRole('button', { name: `Pokaż wyniki (${expected.length})` }));
    expect(resultNames().sort()).toEqual(expected.map((ex) => ex.name).sort());
    expect(screen.getByTestId('library-filters-count').textContent).toBe('2');

    const word = expected[0].name.split(' ')[0].toLowerCase();
    fireEvent.change(screen.getByTestId('exercise-search'), { target: { value: word } });
    const narrowed = expected.filter((ex) => ex.name.toLowerCase().includes(word));
    expect(resultNames().sort()).toEqual(narrowed.map((ex) => ex.name).sort());
  });

  it('zdjęcie filtra kaflem nad listą albo „Wyczyść" wraca do kafli grup', () => {
    renderPage();
    let sheet = openSheet();
    pick(sheet, /Sprzęt/, 'Kettlebell');
    fireEvent.click(within(sheet).getByRole('button', { name: /Pokaż wyniki/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Usuń filtr: Kettlebell' }));
    expect(screen.queryByTestId('library-results')).toBeNull();
    expect(screen.getAllByTestId('exercise-group-tile').length).toBeGreaterThan(0);

    sheet = openSheet();
    pick(sheet, /Ruch/, 'Przysiad');
    expect(screen.getByTestId('library-filters-count').textContent).toBe('1');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Wyczyść' }));
    expect(screen.queryByTestId('library-filters-count')).toBeNull();
  });

  it('własne ćwiczenie przechodzi filtr mięśni; własne z masą ciała przechodzi filtr „Masa ciała"', () => {
    const custom = (name: string, extra: Partial<CustomExercise>): CustomExercise => ({
      id: `custom-${name}`, name, category: 'chest' as LibraryExercise['category'], type: 'compound',
      isBodyweight: false, instructions: [], ...extra,
    });
    customFixture.list = [custom('Moje rozpiętki', {}), custom('Moje pompki', { isBodyweight: true })];
    renderPage();
    const sheet = openSheet();
    pick(sheet, /Mięśnie/, 'Klatka piersiowa');
    const results = screen.getByTestId('library-results');
    expect(within(results).getByText('Moje rozpiętki')).toBeTruthy();
    expect(within(results).getByText('Moje pompki')).toBeTruthy();
    pick(sheet, /Sprzęt/, 'Masa ciała');
    expect(within(results).queryByText('Moje rozpiętki')).toBeNull();
    expect(within(results).getByText('Moje pompki')).toBeTruthy();
  });

  it('filtry bez żadnego wyniku pokazują „Brak wyników", nie pusty ekran', () => {
    const pair = EQUIPMENT_KEYS.flatMap((equipment) => MOVEMENT_KEYS.map((movement) => ({ equipment, movement })))
      .find(({ equipment, movement }) => !exerciseLibrary.some((ex) => ex.equipment === equipment && ex.movement === movement));
    expect(pair, 'para sprzęt+ruch bez ćwiczeń').toBeTruthy();
    renderPage();
    const sheet = openSheet();
    pick(sheet, /Sprzęt/, pl(`picker.equipment.${pair!.equipment}`));
    pick(sheet, /Ruch/, pl(`picker.movement.${pair!.movement}`));
    expect(within(sheet).getByRole('button', { name: 'Pokaż wyniki (0)' })).toBeTruthy();
    expect(within(screen.getByTestId('library-results')).getByText('Brak wyników')).toBeTruthy();
  });
});
