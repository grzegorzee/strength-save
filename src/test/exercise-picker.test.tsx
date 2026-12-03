import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { ExercisePicker } from '@/components/ExercisePicker';
import type { LibraryExercise } from '@/data/exerciseLibrary';
import { getExercisePosterUrl } from '@/lib/exercise-media';

const toastMock = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ toast: toastMock, useToast: () => ({ toast: toastMock }) }));
const reportErrorMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/global-error-telemetry', () => ({ reportClientErrorWithCurrentUid: reportErrorMock }));

// Ten pakiet sprawdza zachowanie pickera, nie kompletność ~300-elementowej
// biblioteki (ją chronią exercise-i18n-coverage/static i exercise-utils). Pełna
// lista mnożyła każdy render przez setki węzłów i pod coverage blokowała workera
// CI na >70 s. Reprezentatywne ćwiczenia zachowują filtrowanie PL/EN i kategorii.
vi.mock('@/data/exerciseLibrary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data/exerciseLibrary')>();
  const fixtureNames = new Set([
    'Wyciskanie sztangi na ławce płaskiej',
    'Przysiad ze sztangą (High Bar)',
    'Wiosłowanie hantlami na ławce (przodem)',
    // T6: reprezentant kategorii Kondycja.
    'Pchanie sań (Sled Push)',
  ]);
  return {
    ...actual,
    exerciseLibrary: actual.exerciseLibrary.filter((exercise) => fixtureNames.has(exercise.name)),
  };
});

// Kanoniczne nazwy ćwiczeń są PL — testujemy z językiem UI PL (jsdom domyślnie wykrywa EN).
beforeEach(() => {
  localStorage.setItem('app-language', 'pl');
});

const renderPicker = (props: Partial<Parameters<typeof ExercisePicker>[0]> = {}) => {
  const onPick = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <LanguageProvider>
      <ExercisePicker open onOpenChange={onOpenChange} onPick={onPick} {...props} />
    </LanguageProvider>,
  );
  return { onPick, onOpenChange };
};

describe('ExercisePicker (Z69)', () => {
  it('renderuje listę ćwiczeń z biblioteki', () => {
    renderPicker();
    expect(screen.getByText('Wyciskanie sztangi na ławce płaskiej')).toBeTruthy();
    expect(screen.getByText('Przysiad ze sztangą (High Bar)')).toBeTruthy();
  });

  it('filtruje po nazwie PL (bez polskich znaków)', () => {
    renderPicker();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'wioslowanie' } });
    expect(screen.getByText('Wiosłowanie hantlami na ławce (przodem)')).toBeTruthy();
    expect(screen.queryByText('Wyciskanie sztangi na ławce płaskiej')).toBeNull();
  });

  it('filtruje po nazwie EN', () => {
    renderPicker();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'bench press' } });
    expect(screen.getByText('Wyciskanie sztangi na ławce płaskiej')).toBeTruthy();
    expect(screen.queryByText('Przysiad ze sztangą (High Bar)')).toBeNull();
  });

  // v3 (2026-12-03): siatka partii przeniosła się z okna do arkusza „Filtry"
  // (zakładka Mięśnie). Kafle te same co wcześniej: 3 kolumny, bez przewijania w bok.
  it('arkusz filtrów: kafel partii zawęża listę, można łączyć partie', () => {
    renderPicker();
    expect(screen.queryByTestId('picker-category-grid')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Filtry' }));
    const sheet = screen.getByTestId('picker-filters-sheet');
    const grid = within(sheet).getByTestId('picker-category-grid');
    expect(grid.className).toContain('grid-cols-3');
    expect(grid.className).not.toContain('overflow-x');
    // 9 partii (z Kondycją); „Wszystkie" zastąpił przycisk „Wyczyść".
    expect(grid.querySelectorAll('button[aria-pressed]')).toHaveLength(9);
    expect(within(sheet).getByRole('button', { name: 'Wyczyść' })).toBeDisabled();

    fireEvent.click(within(grid).getByRole('button', { name: 'Plecy' }));
    expect(within(grid).getByRole('button', { name: 'Plecy' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Wiosłowanie hantlami na ławce (przodem)')).toBeTruthy();
    expect(screen.queryByText('Wyciskanie sztangi na ławce płaskiej')).toBeNull();
    expect(within(sheet).getByRole('button', { name: 'Pokaż wyniki (1)' })).toBeTruthy();

    fireEvent.click(within(grid).getByRole('button', { name: 'Kondycja' }));
    expect(screen.getByText('Pchanie sań (Sled Push)')).toBeTruthy();
    expect(screen.getByText('Wiosłowanie hantlami na ławce (przodem)')).toBeTruthy();
    expect(screen.queryByText('Przysiad ze sztangą (High Bar)')).toBeNull();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Wyczyść' }));
    expect(screen.getByText('Przysiad ze sztangą (High Bar)')).toBeTruthy();
    expect(within(grid).getByRole('button', { name: 'Plecy' })).toHaveAttribute('aria-pressed', 'false');
  }, 30000);

  it('aktywny filtr: licznik na przycisku i kafel nad listą, który zdejmuje filtr', () => {
    renderPicker({ initialCategory: 'back' });
    expect(screen.getByTestId('picker-filters-count').textContent).toBe('1');
    expect(screen.queryByText('Wyciskanie sztangi na ławce płaskiej')).toBeNull();
    const chips = screen.getByTestId('picker-active-filters');
    fireEvent.click(within(chips).getByRole('button', { name: 'Usuń filtr: Plecy' }));
    expect(screen.queryByTestId('picker-active-filters')).toBeNull();
    expect(screen.queryByTestId('picker-filters-count')).toBeNull();
    expect(screen.getByText('Wyciskanie sztangi na ławce płaskiej')).toBeTruthy();
  });

  it('zamknięcie arkusza filtrów nie zamyka okna wyboru', () => {
    const { onOpenChange } = renderPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Filtry' }));
    fireEvent.click(within(screen.getByTestId('picker-filters-sheet')).getByRole('button', { name: 'Pokaż wyniki (4)' }));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(screen.getByText('Wyciskanie sztangi na ławce płaskiej')).toBeTruthy();
  });

  it('excludeNames ukrywa pozycję', () => {
    renderPicker({ excludeNames: ['Wyciskanie sztangi na ławce płaskiej'] });
    expect(screen.queryByText('Wyciskanie sztangi na ławce płaskiej')).toBeNull();
    expect(screen.getByText('Przysiad ze sztangą (High Bar)')).toBeTruthy();
  });

  it('tapnięcie pozycji woła onPick z ćwiczeniem i zamyka dialog', () => {
    const { onPick, onOpenChange } = renderPicker();
    fireEvent.click(screen.getByText('Wyciskanie sztangi na ławce płaskiej'));
    expect(onPick).toHaveBeenCalledTimes(1);
    const picked = onPick.mock.calls[0][0] as LibraryExercise;
    expect(picked.name).toBe('Wyciskanie sztangi na ławce płaskiej');
    expect(picked.category).toBe('chest');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('renderFooter: tapnięcie zaznacza pozycję, footer dostaje wybór, onPick nie odpala', () => {
    const footer = vi.fn((picked: LibraryExercise) => <p>footer-{picked.name}</p>);
    const { onPick } = renderPicker({ renderFooter: footer });
    fireEvent.click(screen.getByText('Wyciskanie sztangi na ławce płaskiej'));
    expect(onPick).not.toHaveBeenCalled();
    expect(screen.getByText('footer-Wyciskanie sztangi na ławce płaskiej')).toBeTruthy();
  });

  // X28 WP-A: przy klawiaturze iOS max-h-[88vh] nadpisywało (tailwind-merge)
  // keyboard-aware max-h z ui/dialog i góra dialogu wyjeżdżała poza ekran.
  it('DialogContent bez nadpisania max-h — dziedziczy keyboard-aware z ui/dialog', () => {
    renderPicker();
    const content = screen.getByRole('dialog');
    expect(content.className).not.toContain('max-h-[88vh]');
    expect(content.className).toContain('max-h-[calc(100dvh_-_var(--keyboard-inset');
  });

  it('nie otwiera klawiatury automatycznie, a podczas szukania daje jawne schowanie', () => {
    renderPicker();
    const search = screen.getByPlaceholderText('Szukaj ćwiczenia...');
    expect(search).not.toHaveFocus();

    fireEvent.focus(search);
    expect(screen.getByRole('button', { name: 'Ukryj klawiaturę' })).toBeTruthy();
    // Podczas pisania przycisk filtrów ustępuje miejsca schowaniu klawiatury.
    expect(screen.queryByRole('button', { name: 'Filtry' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Ukryj klawiaturę' }));
    expect(search).not.toHaveFocus();
    expect(screen.getByRole('button', { name: 'Filtry' })).toBeTruthy();
  });

  it('scroll formularza może się skurczyć nad klawiaturą, więc CTA pozostaje osiągalne', () => {
    renderPicker({ onCreateCustomExercise: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: 'Dodaj własne ćwiczenie' }));
    const scroll = screen.getByTestId('exercise-picker-scroll');
    expect(scroll.className).toContain('min-h-0');
    expect(scroll.className).toContain('overflow-y-auto');
    expect(scroll.contains(screen.getByRole('button', { name: 'Zapisz i wybierz' }))).toBe(true);
  });

  // X28 WP-A: przycisk "Dodaj własne" NAD scrollowaną listą ~200 pozycji —
  // widoczny bez scrollowania niezależnie od długości listy.
  it('przycisk "Dodaj własne ćwiczenie" renderuje się POZA scrollowanym kontenerem listy', () => {
    renderPicker({ onCreateCustomExercise: vi.fn() });
    const button = screen.getByRole('button', { name: 'Dodaj własne ćwiczenie' });
    const scroll = screen.getByText('Wyciskanie sztangi na ławce płaskiej').closest('.overflow-y-auto');
    expect(scroll).toBeTruthy();
    expect(scroll!.contains(button)).toBe(false);
  });

  // 30 s: klik wymusza re-render pełnej biblioteki (jak test chipa kategorii wyżej);
  // pod pełnym biegiem suite'u domyślne 15 s potrafi nie wystarczyć.
  it('tapnięcie "Dodaj własne ćwiczenie" otwiera formularz inline (flow pickera bez zmian)', () => {
    renderPicker({ onCreateCustomExercise: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: 'Dodaj własne ćwiczenie' }));
    expect(screen.getByPlaceholderText('Nazwa ćwiczenia (min 2 znaki)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Zapisz i wybierz' })).toBeTruthy();
  }, 30000);

  // Bug 54 (X30): błąd zapisu własnego ćwiczenia był ŁYKANY po cichu (pusty
  // catch): spinner znikał, zero komunikatu, zero śladu w client_errors —
  // naruszenie zasady 6 (stan błędu bez informującego wyjścia). Konwencja
  // jak CreateCustomExerciseDialog: destructive toast + telemetria.
  it('błąd zapisu własnego ćwiczenia: destructive toast + telemetria, formularz zostaje', async () => {
    toastMock.mockClear();
    reportErrorMock.mockClear();
    const onCreate = vi.fn(async () => { throw new Error('permission-denied'); });
    renderPicker({ onCreateCustomExercise: onCreate });
    fireEvent.click(screen.getByRole('button', { name: 'Dodaj własne ćwiczenie' }));
    fireEvent.change(screen.getByPlaceholderText('Nazwa ćwiczenia (min 2 znaki)'), { target: { value: 'Moje ćwiczenie' } });
    fireEvent.click(screen.getByRole('button', { name: 'Zapisz i wybierz' }));

    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' })));
    expect(reportErrorMock).toHaveBeenCalledWith(expect.objectContaining({ code: 'custom-exercise-save' }));
    // Wyjście dla usera: formularz z danymi zostaje (ponów/anuluj), przycisk odblokowany.
    expect((screen.getByPlaceholderText('Nazwa ćwiczenia (min 2 znaki)') as HTMLInputElement).value).toBe('Moje ćwiczenie');
    expect((screen.getByRole('button', { name: 'Zapisz i wybierz' }) as HTMLButtonElement).disabled).toBe(false);
  }, 30000);

  it('F6: własne ćwiczenie „Masa ciała + kg” zapisuje bodyweight_loaded jako ćwiczenie z masą ciała', async () => {
    const onCreate = vi.fn(async (input: unknown) => ({ id: 'c2', ...(input as object) }));
    renderPicker({ onCreateCustomExercise: onCreate as never });
    fireEvent.click(screen.getByRole('button', { name: 'Dodaj własne ćwiczenie' }));
    fireEvent.change(screen.getByPlaceholderText('Nazwa ćwiczenia (min 2 znaki)'), { target: { value: 'Podciąganie na kółkach' } });
    fireEvent.click(screen.getByRole('button', { name: 'Masa ciała + kg' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zapisz i wybierz' }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(onCreate.mock.calls[0][0]).toMatchObject({ name: 'Podciąganie na kółkach', tracking: 'bodyweight_loaded', isBodyweight: true });
  }, 30000);

  it('udany zapis własnego ćwiczenia: bez toastu błędu, picker wybiera ćwiczenie (stary przepływ)', async () => {
    toastMock.mockClear();
    const created = { id: 'c1', name: 'Moje ćwiczenie', category: 'chest', type: 'compound', isBodyweight: false };
    const onCreate = vi.fn(async () => created);
    const { onPick } = renderPicker({ onCreateCustomExercise: onCreate as never });
    fireEvent.click(screen.getByRole('button', { name: 'Dodaj własne ćwiczenie' }));
    fireEvent.change(screen.getByPlaceholderText('Nazwa ćwiczenia (min 2 znaki)'), { target: { value: 'Moje ćwiczenie' } });
    fireEvent.click(screen.getByRole('button', { name: 'Zapisz i wybierz' }));

    await waitFor(() => expect(onPick).toHaveBeenCalledWith(created));
    expect(toastMock).not.toHaveBeenCalled();
  }, 30000);

  // Bug 54: Firestore potrafi pozostawić Promise zapisu w stanie pending przy
  // słabym internecie. UI musi odzyskać sterowanie bez ponowienia tego samego
  // zapisu (duplikatu), a późne powodzenie nadal ma wybrać ćwiczenie.
  it('zapis pending: po timeout pokazuje status, ponowne kliknięcie nie duplikuje zapisu, późny sukces kończy flow', async () => {
    vi.useFakeTimers();
    toastMock.mockClear();
    reportErrorMock.mockClear();
    let resolveCreate!: (value: {
      id: string;
      name: string;
      category: 'chest';
      type: 'compound';
      isBodyweight: false;
    }) => void;
    const onCreate = vi.fn(() => new Promise((resolve) => { resolveCreate = resolve; }));

    try {
      const { onPick } = renderPicker({ onCreateCustomExercise: onCreate as never });
      fireEvent.click(screen.getByRole('button', { name: 'Dodaj własne ćwiczenie' }));
      fireEvent.change(screen.getByPlaceholderText('Nazwa ćwiczenia (min 2 znaki)'), { target: { value: 'Offline press' } });
      fireEvent.click(screen.getByRole('button', { name: 'Zapisz i wybierz' }));
      expect(onCreate).toHaveBeenCalledTimes(1);

      await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
      expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Zapis nadal trwa',
      }));
      const retryButton = screen.getByRole('button', { name: 'Sprawdź zapis' });
      expect(retryButton).not.toBeDisabled();

      fireEvent.click(retryButton);
      expect(onCreate).toHaveBeenCalledTimes(1);

      const created = { id: 'offline-1', name: 'Offline press', category: 'chest' as const, type: 'compound' as const, isBodyweight: false as const };
      await act(async () => { resolveCreate(created); });
      expect(onPick).toHaveBeenCalledWith(created);
    } finally {
      vi.useRealTimers();
    }
  }, 30000);
});

// v3 (2026-12-03, makiety zaakceptowane przez właściciela): miniatury, wybór kilku
// ćwiczeń naraz przy dodawaniu, sekcja „Ostatnio używane". Niezmiennik: tryb
// pojedynczy (zamiana) działa jak dotąd — tap wybiera i zamyka.
describe('ExercisePicker v3', () => {
  const BENCH = 'Wyciskanie sztangi na ławce płaskiej';
  const SQUAT = 'Przysiad ze sztangą (High Bar)';
  const ROW = 'Wiosłowanie hantlami na ławce (przodem)';
  const SLED = 'Pchanie sań (Sled Push)';
  const rowOf = (name: string) => screen.getByText(name).closest('[data-testid="picker-row"]') as HTMLElement;

  it('wiersz ma miniaturę: poster z CDN, a bez animacji ikonę; nazwa może się złamać', () => {
    renderPicker({ customExercises: [{ id: 'c1', name: 'Moje ćwiczenie bez animacji', category: 'arms', type: 'isolation', isBodyweight: false }] });
    const poster = getExercisePosterUrl(BENCH);
    expect(poster).toBeTruthy();
    expect(rowOf(BENCH).querySelector('img')?.getAttribute('src')).toBe(poster);
    expect(rowOf(BENCH).querySelector('img')?.getAttribute('loading')).toBe('lazy');
    expect(rowOf('Moje ćwiczenie bez animacji').querySelector('img')).toBeNull();
    expect(rowOf('Moje ćwiczenie bez animacji').querySelector('svg')).toBeTruthy();
    expect(screen.getByText(BENCH).className).not.toContain('truncate');
  });

  it('błąd wczytania postera podmienia miniaturę na ikonę (wiersz zostaje klikalny)', () => {
    const { onPick } = renderPicker();
    fireEvent.error(rowOf(BENCH).querySelector('img')!);
    expect(rowOf(BENCH).querySelector('img')).toBeNull();
    fireEvent.click(rowOf(BENCH));
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it('wybór kilku: tap zaznacza i odznacza, „Dodaj N" oddaje listę w kolejności zaznaczania i zamyka', () => {
    const onPickMany = vi.fn();
    const { onPick, onOpenChange } = renderPicker({ onPickMany });
    expect(screen.queryByTestId('picker-multi-footer')).toBeNull();

    fireEvent.click(rowOf(SQUAT));
    fireEvent.click(rowOf(BENCH));
    fireEvent.click(rowOf(ROW));
    fireEvent.click(rowOf(ROW));
    expect(rowOf(SQUAT)).toHaveAttribute('aria-pressed', 'true');
    expect(rowOf(ROW)).toHaveAttribute('aria-pressed', 'false');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(within(screen.getByTestId('picker-multi-footer')).getByText('Wybrane: 2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Dodaj 2' }));
    expect(onPickMany).toHaveBeenCalledTimes(1);
    expect((onPickMany.mock.calls[0][0] as LibraryExercise[]).map((exercise) => exercise.name)).toEqual([SQUAT, BENCH]);
    expect(onPick).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('superseria: przycisk działa od dwóch zaznaczonych i oddaje je w kolejności zaznaczania', () => {
    const onPickMany = vi.fn();
    const onPickSuperset = vi.fn();
    const { onOpenChange } = renderPicker({ onPickMany, onPickSuperset });

    fireEvent.click(rowOf(SQUAT));
    const superset = screen.getByRole('button', { name: 'Superseria' });
    expect(superset).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Dodaj 1' })).toBeEnabled();

    fireEvent.click(rowOf(BENCH));
    expect(superset).toBeEnabled();
    fireEvent.click(superset);
    expect(onPickSuperset).toHaveBeenCalledTimes(1);
    expect((onPickSuperset.mock.calls[0][0] as LibraryExercise[]).map((exercise) => exercise.name)).toEqual([SQUAT, BENCH]);
    expect(onPickMany).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('bez obsługi superserii stopka ma tylko „Dodaj N” (trening ad hoc, zamiana)', () => {
    renderPicker({ onPickMany: vi.fn() });
    fireEvent.click(rowOf(SQUAT));
    fireEvent.click(rowOf(BENCH));
    expect(screen.queryByTestId('picker-add-superset')).toBeNull();
    expect(screen.getByRole('button', { name: 'Dodaj 2' })).toBeTruthy();
  });

  it('wybór kilku: zaznaczenie przeżywa zmianę filtra i wyszukiwanie', () => {
    const onPickMany = vi.fn();
    renderPicker({ onPickMany });
    fireEvent.click(rowOf(BENCH));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'przysiad' } });
    expect(screen.queryByText(BENCH)).toBeNull();
    fireEvent.click(rowOf(SQUAT));
    fireEvent.click(screen.getByRole('button', { name: 'Dodaj 2' }));
    expect((onPickMany.mock.calls[0][0] as LibraryExercise[]).map((exercise) => exercise.name)).toEqual([BENCH, SQUAT]);
  });

  it('ponowne otwarcie zaczyna bez zaznaczeń', () => {
    const onPickMany = vi.fn();
    const view = render(
      <LanguageProvider>
        <ExercisePicker open onOpenChange={() => {}} onPickMany={onPickMany} />
      </LanguageProvider>,
    );
    fireEvent.click(rowOf(BENCH));
    expect(screen.getByTestId('picker-multi-footer')).toBeTruthy();
    view.rerender(<LanguageProvider><ExercisePicker open={false} onOpenChange={() => {}} onPickMany={onPickMany} /></LanguageProvider>);
    view.rerender(<LanguageProvider><ExercisePicker open onOpenChange={() => {}} onPickMany={onPickMany} /></LanguageProvider>);
    expect(screen.queryByTestId('picker-multi-footer')).toBeNull();
  });

  it('„Ostatnio używane" to pierwsza sekcja; pozycje nie powtarzają się niżej', () => {
    renderPicker({ recentNames: [ROW, SQUAT, 'Ćwiczenie spoza biblioteki'] });
    const recent = screen.getByTestId('picker-recent');
    expect(within(recent).getByText('Ostatnio używane')).toBeTruthy();
    expect(within(recent).getAllByTestId('picker-row').map((row) => row.textContent)).toEqual([
      expect.stringContaining(ROW),
      expect.stringContaining(SQUAT),
    ]);
    expect(screen.getAllByText(ROW)).toHaveLength(1);
    expect(screen.getByText('Pozostałe · 2')).toBeTruthy();
    expect(screen.getByText(BENCH)).toBeTruthy();
    expect(screen.getByText(SLED)).toBeTruthy();
  });

  it('„Ostatnio używane" respektuje filtr partii i excludeNames, a znika przy wyszukiwaniu', () => {
    renderPicker({ recentNames: [ROW, SQUAT], excludeNames: [SQUAT], initialCategory: 'back' });
    expect(within(screen.getByTestId('picker-recent')).getAllByTestId('picker-row')).toHaveLength(1);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'wioslowanie' } });
    expect(screen.queryByTestId('picker-recent')).toBeNull();
    expect(screen.getAllByText(ROW)).toHaveLength(1);
  });

  it('bez historii nie ma sekcji „Ostatnio używane" i zostaje zwykły licznik', () => {
    renderPicker({ recentNames: [] });
    expect(screen.queryByTestId('picker-recent')).toBeNull();
    expect(screen.getByText('4 ćwiczeń')).toBeTruthy();
  });

  it('własne ćwiczenie zapisane w trybie wielu trafia do zaznaczonych (okno zostaje otwarte)', async () => {
    const created = { id: 'c9', name: 'Mój wynalazek', category: 'chest' as const, type: 'compound' as const, isBodyweight: false };
    const onCreateCustomExercise = vi.fn().mockResolvedValue(created);
    const onPickMany = vi.fn();
    const { onOpenChange } = renderPicker({ onPickMany, onCreateCustomExercise });
    fireEvent.click(screen.getByRole('button', { name: 'Dodaj własne ćwiczenie' }));
    fireEvent.change(screen.getByPlaceholderText('Nazwa ćwiczenia (min 2 znaki)'), { target: { value: 'Mój wynalazek' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Zapisz i wybierz' })); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Dodaj 1' })).toBeTruthy());
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByRole('button', { name: 'Dodaj 1' }));
    expect((onPickMany.mock.calls[0][0] as LibraryExercise[]).map((exercise) => exercise.name)).toEqual(['Mój wynalazek']);
  });
});

// v3, etap 2: zakładki Sprzęt i Ruch w arkuszu filtrów + podtytuł „Partia · Sprzęt".
describe('ExercisePicker v3: filtry sprzętu i ruchu', () => {
  const BENCH = 'Wyciskanie sztangi na ławce płaskiej';
  const SQUAT = 'Przysiad ze sztangą (High Bar)';
  const ROW = 'Wiosłowanie hantlami na ławce (przodem)';
  const SLED = 'Pchanie sań (Sled Push)';
  const openSheet = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Filtry' }));
    return screen.getByTestId('picker-filters-sheet');
  };
  // Radix Tabs przełącza na mousedown (klik w jsdom nie wystarcza).
  const openTab = (sheet: HTMLElement, name: RegExp) => {
    const tab = within(sheet).getByRole('tab', { name });
    fireEvent.mouseDown(tab, { button: 0 });
    fireEvent.click(tab);
  };

  it('podtytuł wiersza: partia i sprzęt', () => {
    renderPicker();
    expect(screen.getByText('Klatka piersiowa · Sztanga')).toBeTruthy();
    expect(screen.getByText('Plecy · Hantle')).toBeTruthy();
    expect(screen.getByText('Kondycja · Inne')).toBeTruthy();
  });

  it('własne ćwiczenie bez sprzętu zachowuje dawny podtytuł (typ)', () => {
    renderPicker({ customExercises: [{ id: 'c1', name: 'Mój wynalazek', category: 'arms', type: 'isolation', isBodyweight: false }] });
    expect(screen.getByText('Ramiona · Izolacja')).toBeTruthy();
  });

  it('zakładka Sprzęt zawęża listę; licznik na zakładce i na przycisku', () => {
    renderPicker();
    const sheet = openSheet();
    expect(within(sheet).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Mięśnie', 'Sprzęt', 'Ruch']);
    openTab(sheet, /Sprzęt/);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Sztanga' }));
    expect(within(sheet).getByRole('tab', { name: /Sprzęt/ }).textContent).toBe('Sprzęt · 1');
    expect(screen.getByText(BENCH)).toBeTruthy();
    expect(screen.getByText(SQUAT)).toBeTruthy();
    expect(screen.queryByText(ROW)).toBeNull();
    expect(screen.queryByText(SLED)).toBeNull();
    expect(within(sheet).getByRole('button', { name: 'Pokaż wyniki (2)' })).toBeTruthy();
  });

  it('filtry łączą się między zakładkami (i), a w zakładce sumują (lub)', () => {
    renderPicker();
    const sheet = openSheet();
    openTab(sheet, /Sprzęt/);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Sztanga' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Hantle' }));
    expect(screen.getByText(ROW)).toBeTruthy();
    openTab(sheet, /Ruch/);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Przysiad' }));
    expect(screen.getByText(SQUAT)).toBeTruthy();
    expect(screen.queryByText(BENCH)).toBeNull();
    expect(screen.queryByText(ROW)).toBeNull();
    expect(within(sheet).getByRole('button', { name: 'Pokaż wyniki (1)' })).toBeTruthy();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Wyczyść' }));
    expect(screen.getByText(BENCH)).toBeTruthy();
    expect(within(sheet).getByRole('tab', { name: /Sprzęt/ }).textContent).toBe('Sprzęt');
  });

  it('aktywne filtry wszystkich grup są kaflami nad listą; zdjęcie kafla zdejmuje filtr', () => {
    renderPicker({ initialCategory: 'legs' });
    const sheet = openSheet();
    openTab(sheet, /Ruch/);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Przysiad' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Pokaż wyniki (1)' }));
    expect(screen.getByTestId('picker-filters-count').textContent).toBe('2');
    const chips = screen.getByTestId('picker-active-filters');
    expect(within(chips).getByRole('button', { name: 'Usuń filtr: Nogi' })).toBeTruthy();
    fireEvent.click(within(chips).getByRole('button', { name: 'Usuń filtr: Przysiad' }));
    expect(screen.getByTestId('picker-filters-count').textContent).toBe('1');
  });

  it('własne ćwiczenie bez opisu sprzętu znika przy filtrze sprzętu, ale „Masa ciała" je łapie po fladze', () => {
    renderPicker({
      customExercises: [
        { id: 'c1', name: 'Mój drążek', category: 'back', type: 'compound', isBodyweight: true },
        { id: 'c2', name: 'Moja maszyna', category: 'back', type: 'compound', isBodyweight: false },
      ],
    });
    const sheet = openSheet();
    openTab(sheet, /Sprzęt/);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Masa ciała' }));
    expect(screen.getByText('Mój drążek')).toBeTruthy();
    expect(screen.queryByText('Moja maszyna')).toBeNull();
  });
});
