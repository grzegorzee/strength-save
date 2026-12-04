// Przewodnik nowego konta (v2 2026-09-30, trening próbny + zakładki): warunek startu,
// stan per konto (chmura + localStorage), pętla zapis -> snapshot -> mapper ->
// warunek, komponent (akcje, pauza przy obcym overlayu, Pomiń, brak pułapek),
// cele data-tour na karcie ćwiczenia.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { UnitProvider } from '@/contexts/UnitContext';
import { ExerciseCard } from '@/components/ExerciseCard';
import { AppTour } from '@/components/AppTour';
import {
  APP_TOUR_STORAGE_PREFIX,
  DASHBOARD_TOUR_STEPS,
  FIRST_WORKOUT_TOUR_KEY,
  PRACTICE_TOUR_STEPS,
  TABS_TOUR_STEPS,
  countCheckedSets,
  readCloudAppTour,
  readLocalAppTour,
  resolveAppTourStage,
  writeLocalAppTour,
  type AppTourStartContext,
} from '@/lib/first-workout-tour';
import { buildPendingAuthProfile, mapAppUserProfile } from '@/lib/user-profile';
import type { AppUserProfile } from '@/lib/registration-api';
import type { Exercise } from '@/data/trainingPlan';
import type { SetData } from '@/types';

const updateDocMock = vi.fn();
vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  doc: vi.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
  updateDoc: (...args: unknown[]) => updateDocMock(...args),
}));
vi.mock('@/contexts/UserContext', () => ({
  useCurrentUser: () => ({ uid: 'test-uid' }),
}));
vi.mock('@/lib/app-telemetry', () => ({ trackTelemetryEvent: vi.fn() }));
vi.mock('@/lib/error-telemetry', () => ({ reportClientError: vi.fn() }));
vi.mock('@/lib/firebase', () => ({ db: {} }));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('app-language', 'pl');
  updateDocMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  document.querySelectorAll('[data-foreign]').forEach((el) => el.remove());
});

/** Przewodnik uzbraja Escape i kliknięcia klatkę po montażu (guard X37 QA). */
const nextFrame = () => act(() => new Promise<void>((resolve) => { window.requestAnimationFrame(() => resolve()); }));

const baseCtx: AppTourStartContext = {
  cloud: null,
  local: null,
  legacySeen: false,
  completedCount: 0,
  isDesktop: false,
};

describe('resolveAppTourStage: kto dostaje przewodnik', () => {
  it('nowe konto (0 ukończonych, brak flag): startuje sam od Dashboardu', () => {
    expect(resolveAppTourStage(baseCtx)).toBe('dashboard');
  });

  it('dane jeszcze się ładują (null): NIE startuje (user z historią nie zobaczy mignięcia)', () => {
    expect(resolveAppTourStage({ ...baseCtx, completedCount: null })).toBeNull();
  });

  it('konto z treningami, flaga w profilu, stary klucz urządzenia, lokalny koniec, desktop: brak', () => {
    expect(resolveAppTourStage({ ...baseCtx, completedCount: 3 })).toBeNull();
    expect(resolveAppTourStage({ ...baseCtx, cloud: { status: 'skipped', at: '2026-09-29' } })).toBeNull();
    expect(resolveAppTourStage({ ...baseCtx, legacySeen: true })).toBeNull();
    expect(resolveAppTourStage({ ...baseCtx, local: { stage: 'done', outcome: 'done' } })).toBeNull();
    expect(resolveAppTourStage({ ...baseCtx, isDesktop: true })).toBeNull();
  });

  it('rozpoczęty przewodnik (próba, zakładki) trwa niezależnie od liczby treningów', () => {
    expect(resolveAppTourStage({ ...baseCtx, completedCount: 1, local: { stage: 'practice' } })).toBe('practice');
    expect(resolveAppTourStage({ ...baseCtx, completedCount: null, local: { stage: 'tabs', step: 'tab-history' } })).toBe('tabs');
  });

  it('odtworzenie z Profilu omija warunek treningów, flagę chmury i stary klucz', () => {
    expect(resolveAppTourStage({
      ...baseCtx,
      completedCount: 40,
      cloud: { status: 'done', at: 'x' },
      legacySeen: true,
      local: { stage: 'dashboard', replay: true },
    })).toBe('dashboard');
  });
});

describe('stan lokalny i chmurowy', () => {
  it('localStorage per uid: zapis/odczyt, śmieci = null, konta rozdzielone', () => {
    writeLocalAppTour('u1', { stage: 'tabs', step: 'tab-plan' });
    expect(readLocalAppTour('u1')).toEqual({ stage: 'tabs', step: 'tab-plan' });
    expect(readLocalAppTour('u2')).toBeNull();
    localStorage.setItem(`${APP_TOUR_STORAGE_PREFIX}u3`, '{"stage":"hack","step":"x"}');
    expect(readLocalAppTour('u3')).toBeNull();
    localStorage.setItem(`${APP_TOUR_STORAGE_PREFIX}u4`, 'nie-json');
    expect(readLocalAppTour('u4')).toBeNull();
  });

  // 2026-12-04: krok Historii ma cel tylko na ekranie Postępów (zakładka w ich
  // rzędzie). Stan zapisany na tym kroku, także sprzed zmiany menu, wznawia się
  // od Postępów, żeby przewodnik nie stanął na ekranie bez celu.
  it('wznowienie na kroku Historii zaczyna od Postępów', () => {
    writeLocalAppTour('u5', { stage: 'tabs', step: 'tab-history' });
    expect(readLocalAppTour('u5')).toEqual({ stage: 'tabs', step: 'tab-progress' });
    writeLocalAppTour('u6', { stage: 'tabs', step: 'tab-profile' });
    expect(readLocalAppTour('u6')).toEqual({ stage: 'tabs', step: 'tab-profile' });
  });

  it('readCloudAppTour przyjmuje tylko done/skipped', () => {
    expect(readCloudAppTour({ status: 'done', at: '2026-09-29T10:00:00Z' })).toEqual({ status: 'done', at: '2026-09-29T10:00:00Z' });
    expect(readCloudAppTour({ status: 'skipped' })).toEqual({ status: 'skipped', at: '' });
    expect(readCloudAppTour({ status: 'maybe' })).toBeNull();
    expect(readCloudAppTour('done')).toBeNull();
    expect(readCloudAppTour(undefined)).toBeNull();
  });

  it('etapy v1 (build 152: workout / after-finish przez PRAWDZIWĄ sesję) wracają na początek', () => {
    localStorage.setItem(`${APP_TOUR_STORAGE_PREFIX}u5`, JSON.stringify({ stage: 'workout', step: 'set-check', replay: true }));
    expect(readLocalAppTour('u5')).toEqual({ stage: 'dashboard', replay: true });
    localStorage.setItem(`${APP_TOUR_STORAGE_PREFIX}u6`, JSON.stringify({ stage: 'after-finish' }));
    expect(readLocalAppTour('u6')).toEqual({ stage: 'dashboard' });
  });

  it('kroki: próba bez celu na hero/prawdziwą sesję, rozdziały max 4 kroki, zakładki = 4 taby + koniec', () => {
    expect(DASHBOARD_TOUR_STEPS.map((s) => s.target)).toEqual(['']);
    const targets = [...PRACTICE_TOUR_STEPS, ...TABS_TOUR_STEPS].map((s) => s.target).join(' ');
    expect(targets).not.toMatch(/start-workout|workout-start|dashboard-primary/);
    for (const chunk of ['first-set', 'after-set', 'tabs'] as const) {
      expect([...PRACTICE_TOUR_STEPS, ...TABS_TOUR_STEPS].filter((s) => s.chunk === chunk).length).toBeLessThanOrEqual(4);
    }
    // 2026-12-04: Historia jest widokiem Postępów, więc jej krok idzie po Postępach
    // i celuje w zakładkę „Historia" w rzędzie zakładek Postępów, nie w dolne menu.
    expect(TABS_TOUR_STEPS.map((s) => s.id)).toEqual(['tab-plan', 'tab-progress', 'tab-history', 'tab-profile', 'tabs-done']);
    expect(TABS_TOUR_STEPS.find((s) => s.id === 'tab-history')?.target).toBe('[data-tour="progress-history"]');
  });

  it('countCheckedSets liczy każdą odhaczoną serię (także rozgrzewkową)', () => {
    expect(countCheckedSets({ a: [{ completed: true }, { completed: false }], b: [{ completed: true }] })).toBe(2);
    expect(countCheckedSets({})).toBe(0);
  });
});

describe('pętla zapis -> snapshot -> mapper -> warunek startu (lekcja builda 88)', () => {
  const seed = { userId: 'test-uid', email: 'a@b.c', displayName: 'A', photoURL: '' };

  it('persistAppTourOutcome pisze preferences.appTour (dot-path), a dokument po zapisie wyłącza przewodnik', async () => {
    updateDocMock.mockResolvedValue(undefined);
    const { persistAppTourOutcome } = await import('@/lib/app-tour-sync');
    await expect(persistAppTourOutcome('test-uid', 'skipped')).resolves.toBe(true);
    expect(updateDocMock).toHaveBeenCalledOnce();
    const [ref, patch] = updateDocMock.mock.calls[0] as [{ path: string }, Record<string, unknown>];
    expect(ref.path).toBe('users/test-uid');
    expect(Object.keys(patch)).toEqual(['preferences.appTour']);

    // "Snapshot": dokument z zapisanym polem przechodzi przez produkcyjny mapper.
    const snapshotDoc = { preferences: { unit: 'kg', appTour: patch['preferences.appTour'] } } as unknown as AppUserProfile;
    const profile = mapAppUserProfile('test-uid', snapshotDoc, seed);
    expect(profile.preferences?.appTour?.status).toBe('skipped');
    expect(profile.preferences?.unit).toBe('kg');
    expect(resolveAppTourStage({ ...baseCtx, cloud: profile.preferences?.appTour ?? null })).toBeNull();
  });

  it('mapper odrzuca zły kształt appTour (luźna mapa preferences), reszta preferencji zostaje', () => {
    const profile = mapAppUserProfile('u', { preferences: { unit: 'lbs', appTour: { status: 'hacked' } } } as unknown as AppUserProfile, seed);
    expect(profile.preferences).toEqual({ unit: 'lbs' });
    expect(buildPendingAuthProfile(seed).preferences).toBeUndefined();
  });

  it('offline: zapis do chmury się nie udaje -> false (wywołujący trzyma pendingSync)', async () => {
    updateDocMock.mockRejectedValue(new Error('unavailable'));
    const { persistAppTourOutcome } = await import('@/lib/app-tour-sync');
    await expect(persistAppTourOutcome('test-uid', 'done')).resolves.toBe(false);
  });
});

describe('useAppTour: koniec zapisuje lokalnie NAJPIERW, chmura w tle, ponowienie po offline', () => {
  it('finish(skipped) offline zostawia pendingSync i ponawia przy następnym montażu', async () => {
    const { useAppTour } = await import('@/hooks/useAppTour');
    updateDocMock.mockRejectedValue(new Error('offline'));
    const Probe = ({ count }: { count: number | null }) => {
      const tour = useAppTour(count);
      return (
        <div>
          <span data-testid="stage">{tour.stage ?? 'none'}</span>
          <button type="button" onClick={() => tour.finish('skipped')}>skip</button>
        </div>
      );
    };
    const first = render(<Probe count={0} />);
    expect(screen.getByTestId('stage').textContent).toBe('dashboard');
    fireEvent.click(screen.getByText('skip'));
    expect(screen.getByTestId('stage').textContent).toBe('none');
    await waitFor(() => expect(updateDocMock).toHaveBeenCalledTimes(1));
    expect(readLocalAppTour('test-uid')).toEqual({ stage: 'done', outcome: 'skipped', pendingSync: true });
    first.unmount();

    updateDocMock.mockResolvedValue(undefined);
    render(<Probe count={0} />);
    expect(screen.getByTestId('stage').textContent).toBe('none');
    await waitFor(() => expect(updateDocMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(readLocalAppTour('test-uid')).toEqual({ stage: 'done', outcome: 'skipped' }));
  });

  it('stary klucz urządzenia X37 "1" = widziany (zgodność wstecz)', async () => {
    const { useAppTour } = await import('@/hooks/useAppTour');
    localStorage.setItem(FIRST_WORKOUT_TOUR_KEY, '1');
    const Probe = () => <span data-testid="stage">{useAppTour(0).stage ?? 'none'}</span>;
    render(<Probe />);
    expect(screen.getByTestId('stage').textContent).toBe('none');
  });

  it('replay z Profilu: startAppTourReplay uruchamia etap Dashboard mimo historii', async () => {
    const { useAppTour, startAppTourReplay } = await import('@/hooks/useAppTour');
    localStorage.setItem(FIRST_WORKOUT_TOUR_KEY, '1');
    startAppTourReplay('test-uid');
    const Probe = () => <span data-testid="stage">{useAppTour(12).stage ?? 'none'}</span>;
    render(<Probe />);
    expect(screen.getByTestId('stage').textContent).toBe('dashboard');
  });
});

// Cele jak w sesji: wiersz aktywnej serii z inputami, checkmark, pasek przerwy, menu, Zakończ.
const Targets = ({ rest = true }: { rest?: boolean }) => (
  <div>
    <div data-tour="set-inputs">
      <input aria-label="kg" />
      <input aria-label="powt" />
    </div>
    <button type="button" data-tour="set-check">ok</button>
    {rest && <div data-tour="rest-bar">przerwa</div>}
    <button type="button" data-tour="exercise-menu">menu</button>
    <button type="button" data-tour="finish">Zakończ</button>
    <button type="button" data-tour="practice-email">Wyślij do trenera</button>
    <button type="button" data-tour="practice-show-tabs">Pokaż</button>
  </div>
);

const renderWorkoutTour = (props: Partial<Parameters<typeof AppTour>[0]> = {}, targets: { rest?: boolean } = {}) => {
  const handlers = { onComplete: vi.fn(), onSkip: vi.fn(), onFirstSet: vi.fn(), onStepChange: vi.fn() };
  const view = render(
    <LanguageProvider>
      <Targets {...targets} />
      <AppTour steps={PRACTICE_TOUR_STEPS} checkedSets={0} {...handlers} {...props} />
    </LanguageProvider>,
  );
  const rerenderSets = (checkedSets: number, emailSent = false) => view.rerender(
    <LanguageProvider>
      <Targets {...targets} />
      <AppTour steps={PRACTICE_TOUR_STEPS} {...handlers} {...props} checkedSets={checkedSets} emailSent={emailSent} />
    </LanguageProvider>,
  );
  return { ...view, ...handlers, rerenderSets };
};

describe('AppTour: pierwsza seria prowadzona akcją', () => {
  it('wpis -> Dalej -> krok odhaczenia BEZ "Dalej" czeka na realne odhaczenie -> celebracja -> menu -> tap w Zakończ', async () => {
    const { onComplete, onFirstSet, rerenderSets } = renderWorkoutTour();
    const step1 = await screen.findByTestId('tour-step-set-inputs');
    expect(step1.getAttribute('role')).toBe('dialog');
    expect(step1.getAttribute('aria-modal')).toBe('false');
    expect(screen.getByText('Tu wpisujesz ciężar i powtórzenia.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('tour-next'));

    await screen.findByTestId('tour-step-set-check');
    expect(screen.getByText('Skończysz serię? Tapnij podświetlony ptaszek.')).toBeTruthy();
    // Krok-akcja: nie ma "Dalej", jest Pomiń i podpowiedź.
    expect(screen.queryByTestId('tour-next')).toBeNull();
    expect(screen.getByTestId('tour-skip')).toBeTruthy();
    // Podpowiedź akcji to nieklikalny tekst, nie przycisk.
    expect(screen.getByTestId('tour-action-hint').textContent).toBe('Odhacz serię, by iść dalej');
    expect(screen.getByTestId('tour-action-hint').tagName).toBe('P');
    // Sam klik w cel bez zmiany stanu serii NIE zalicza kroku.
    fireEvent.click(screen.getByText('ok'));
    expect(screen.getByTestId('tour-step-set-check')).toBeTruthy();
    expect(onFirstSet).not.toHaveBeenCalled();

    rerenderSets(1);
    await screen.findByTestId('tour-step-first-set-done');
    expect(onFirstSet).toHaveBeenCalledOnce();
    expect(screen.getByTestId('tour-celebration').textContent).toContain('Pierwsza seria zaliczona!');
    expect(screen.getByText(/możesz zgasić ekran/)).toBeTruthy();
    fireEvent.click(screen.getByTestId('tour-next'));

    await screen.findByTestId('tour-step-exercise-menu');
    expect(screen.getByText(/zamienisz albo pominiesz/)).toBeTruthy();
    fireEvent.click(screen.getByTestId('tour-next'));
    await screen.findByTestId('tour-step-finish');
    // Zakończ = akcja na prawdziwym przycisku próby (bez „Dalej”).
    expect(screen.queryByTestId('tour-next')).toBeNull();
    await nextFrame();
    fireEvent.click(screen.getByText('Zakończ'));

    // Po treningu (nowa porcja): mail czeka na realną (w próbie symulowaną) wysyłkę.
    await screen.findByTestId('tour-step-send-email');
    expect(screen.getByTestId('tour-progress').textContent).toBe('Krok 1 z 2');
    expect(screen.queryByTestId('tour-next')).toBeNull();
    expect(screen.getByTestId('tour-action-hint').textContent).toBe('Wyślij podsumowanie, by iść dalej');
    // Sam tap w przycisk maila (otwarcie dialogu) nie zalicza kroku.
    await nextFrame();
    fireEvent.click(screen.getByText('Wyślij do trenera'));
    expect(screen.getByTestId('tour-step-send-email')).toBeTruthy();
    rerenderSets(1, true);
    await screen.findByTestId('tour-step-show-tabs');
    await nextFrame();
    fireEvent.click(screen.getByText('Pokaż'));
    expect(onComplete).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('first-workout-tour')).toBeNull();
  });

  it('krok maila ma wyjście „Pomiń ten krok” (nie blokuje reszty przewodnika)', async () => {
    const { onSkip } = renderWorkoutTour({ initialStepId: 'send-email' });
    await screen.findByTestId('tour-step-send-email');
    fireEvent.click(screen.getByTestId('tour-skip-step'));
    await screen.findByTestId('tour-step-show-tabs');
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('odhaczenie już w kroku wpisu (user działa, nie czyta) też daje celebrację', async () => {
    const { onFirstSet, rerenderSets } = renderWorkoutTour();
    await screen.findByTestId('tour-step-set-inputs');
    rerenderSets(1);
    await screen.findByTestId('tour-step-first-set-done');
    expect(onFirstSet).toHaveBeenCalledOnce();
  });

  it('licznik „k z n” liczony w porcji (max 3 kroki), nie gołe paski', async () => {
    const { rerenderSets } = renderWorkoutTour();
    await screen.findByTestId('tour-step-set-inputs');
    expect(screen.getByTestId('tour-progress').textContent).toBe('Krok 1 z 2');
    rerenderSets(1);
    await screen.findByTestId('tour-step-first-set-done');
    expect(screen.getByTestId('tour-progress').textContent).toBe('Krok 1 z 3');
  });

  it('timer wyłączony (brak paska przerwy): celebracja bez wycięcia, zdanie bez obietnicy powiadomienia', async () => {
    const { rerenderSets } = renderWorkoutTour({}, { rest: false });
    await screen.findByTestId('tour-step-set-inputs');
    rerenderSets(1);
    await screen.findByTestId('tour-step-first-set-done', {}, { timeout: 3000 });
    expect(screen.getByText('Tak odhaczasz każdą serię. Wynik zapisuje się sam.')).toBeTruthy();
    expect(screen.queryByText(/zgasić ekran/)).toBeNull();
  });

  it('Pomiń na dowolnym kroku: onSkip raz, overlay znika od razu (zero pułapki)', async () => {
    const { onSkip } = renderWorkoutTour({ initialStepId: 'set-check' });
    await screen.findByTestId('tour-step-set-check');
    fireEvent.click(screen.getByTestId('tour-skip'));
    expect(onSkip).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('first-workout-tour')).toBeNull();
  });

  it('Escape z dispatchu montażu jest ignorowany (X37: Escape zamykający rozgrzewkę), po klatce = Pomiń', async () => {
    const { onSkip } = renderWorkoutTour();
    // Ten sam tick co montaż: zdarzenie nie należy do przewodnika.
    act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(onSkip).not.toHaveBeenCalled();
    await screen.findByTestId('tour-step-set-inputs');
    await nextFrame();
    act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(onSkip).toHaveBeenCalledOnce();
  });

  it('obcy overlay (dialog/menu/celebracja) CHOWA przewodnik bez zużycia, zamknięcie go przywraca', async () => {
    const { onSkip, onComplete } = renderWorkoutTour();
    await screen.findByTestId('tour-step-set-inputs');
    const foreign = document.createElement('div');
    foreign.setAttribute('role', 'dialog');
    foreign.setAttribute('data-state', 'open');
    foreign.setAttribute('data-foreign', '');
    document.body.appendChild(foreign);
    await waitFor(() => expect(screen.queryByTestId('first-workout-tour')).toBeNull());
    foreign.remove();
    await screen.findByTestId('tour-step-set-inputs');
    expect(onSkip).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('brak celu kroku (np. Zakończ poza DOM): nic nie renderuje zamiast pustego przyciemnienia', async () => {
    render(
      <LanguageProvider>
        <AppTour steps={PRACTICE_TOUR_STEPS} initialStepId="finish" onComplete={vi.fn()} onSkip={vi.fn()} />
      </LanguageProvider>,
    );
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId('first-workout-tour')).toBeNull();
  });

  it('overlay: fixed, bez zaznaczania tekstu, z-[70], dymek z safe-area, przewijany, akcje sticky, cele dotyku 48 px', async () => {
    renderWorkoutTour();
    const bubble = await screen.findByTestId('tour-step-set-inputs');
    const root = screen.getByTestId('first-workout-tour');
    expect(root.className).toContain('fixed');
    expect(root.className).toContain('select-none');
    expect(root.className).toContain('z-[70]');
    expect(bubble.className).toContain('left-[max(1rem,env(safe-area-inset-left))]');
    expect(bubble.className).toContain('right-[max(1rem,env(safe-area-inset-right))]');
    expect(screen.getByTestId('tour-scroll').className).toMatch(/\boverflow-y-auto\b/);
    expect(bubble.style.maxHeight).toContain('safe-area-inset');
    expect(screen.getByTestId('tour-actions').className).toMatch(/\bsticky\b/);
    // Główny przycisk 48 px na całą szerokość, „Pomiń” jako dyskretny link 44 px.
    expect(screen.getByTestId('tour-next').className).toMatch(/\bmin-h-12\b/);
    expect(screen.getByTestId('tour-next').className).toMatch(/\bw-full\b/);
    expect(screen.getByTestId('tour-skip').className).toMatch(/\bmin-h-11\b/);
    expect(screen.getByTestId('tour-skip').className).toMatch(/underline/);
  });

  it('wycięcie w kształcie celu: promień celu + 4 px, bez grubej obwódki (pierścień akcentu z niską opacity)', async () => {
    renderWorkoutTour({ initialStepId: 'exercise-menu' });
    await screen.findByTestId('tour-step-exercise-menu');
    const cut = screen.getByTestId('tour-cutout');
    // jsdom: brak stylu celu = promień 0 z getComputedStyle -> 0 + odstęp.
    expect(Number.parseFloat(cut.style.borderRadius)).toBeGreaterThanOrEqual(4);
    expect(cut.style.boxShadow).toContain('rgba(0, 0, 0, 0.66)');
    const ring = cut.nextElementSibling as HTMLElement;
    expect(ring.className).not.toMatch(/\bring-\d/);
    expect(ring.style.boxShadow).toContain('/ 0.55');
    // 2026-12-03: ciasna poświata (10 px), żeby ramka nie wchodziła na sąsiadów.
    expect(ring.style.boxShadow).toContain('10px 1px');
    expect(ring.style.boxShadow).not.toContain('22px');
    expect(screen.getByTestId('tour-arrow')).toBeTruthy();
  });

  it('prefers-reduced-motion: przewinięcie do Zakończ bez smooth, bez animacji celebracji', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const scrollIntoView = vi.spyOn(window.HTMLElement.prototype, 'scrollIntoView');
    const { rerenderSets } = renderWorkoutTour();
    await screen.findByTestId('tour-step-set-inputs');
    rerenderSets(1);
    const celebration = await screen.findByTestId('tour-celebration');
    expect(celebration.innerHTML).not.toContain('tour-check-pop');
    fireEvent.click(screen.getByTestId('tour-next'));
    await screen.findByTestId('tour-step-exercise-menu');
    fireEvent.click(screen.getByTestId('tour-next'));
    await screen.findByTestId('tour-step-finish');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' });
  });
});

describe('AppTour: Dashboard (zaproszenie) i rozdział zakładek', () => {
  it('zaproszenie: dymek na środku bez wycięcia, główny przycisk „Wypróbuj trening próbny”, Pomiń', async () => {
    const onComplete = vi.fn();
    const onSkip = vi.fn();
    render(
      <LanguageProvider>
        <button type="button" data-tour="start-workout">Otwórz sesję</button>
        <AppTour steps={DASHBOARD_TOUR_STEPS} onComplete={onComplete} onSkip={onSkip} />
      </LanguageProvider>,
    );
    await screen.findByTestId('tour-step-welcome');
    expect(screen.queryByTestId('tour-cutout')).toBeNull();
    expect(screen.getByText('Pokażę Ci, jak to działa')).toBeTruthy();
    expect(screen.getByTestId('tour-next').textContent).toBe('Wypróbuj trening próbny');
    expect(screen.getByTestId('tour-skip')).toBeTruthy();
    fireEvent.click(screen.getByTestId('tour-next'));
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it('zakładki: tap w podświetloną zakładkę przenosi dalej; ostatni dymek bez „Pomiń”, Gotowe kończy', async () => {
    const onComplete = vi.fn();
    const onAction = vi.fn();
    render(
      <LanguageProvider>
        {['plan', 'progress', 'profile'].map((id) => (
          <a key={id} data-tour={`nav-${id}`} href={`#${id}`}>{id}</a>
        ))}
        <button type="button" data-tour="progress-history">history</button>
        <AppTour steps={TABS_TOUR_STEPS} onAction={onAction} onComplete={onComplete} onSkip={vi.fn()} />
      </LanguageProvider>,
    );
    await screen.findByTestId('tour-step-tab-plan');
    expect(screen.getByTestId('tour-progress').textContent).toBe('Krok 1 z 4');
    await nextFrame();
    for (const [id, next] of [['plan', 'progress'], ['progress', 'history'], ['history', 'profile'], ['profile', 'tabs-done']] as const) {
      fireEvent.click(screen.getByText(id));
      await screen.findByTestId(next === 'tabs-done' ? 'tour-step-tabs-done' : `tour-step-tab-${next}`);
    }
    expect(onAction).toHaveBeenCalledTimes(4);
    expect(screen.queryByTestId('tour-skip')).toBeNull();
    fireEvent.click(screen.getByTestId('tour-next'));
    expect(onComplete).toHaveBeenCalledOnce();
  });
});

const exercise = (over: Partial<Exercise> = {}): Exercise => ({
  id: 'ex-1',
  name: 'Wyciskanie sztangi na ławce płaskiej',
  sets: '3 x 6-8',
  instructions: [],
  ...over,
});

const workingSet = (over: Partial<SetData> = {}): SetData => ({
  reps: 0,
  weight: 0,
  completed: false,
  ...over,
});

const renderCard = (props: Partial<Parameters<typeof ExerciseCard>[0]> = {}) => render(
  <MemoryRouter>
    <LanguageProvider>
      <UnitProvider>
        <ExerciseCard exercise={exercise()} index={1} isEditable {...props} />
      </UnitProvider>
    </LanguageProvider>
  </MemoryRouter>,
);

describe('ExerciseCard: cele data-tour', () => {
  it('pierwsza NIEukończona seria robocza ma set-inputs (wiersz) i set-check (checkmark); menu ma exercise-menu', () => {
    const { container } = renderCard({
      savedSets: [workingSet({ weight: 60, reps: 8, completed: true }), workingSet(), workingSet()],
    });
    const rows = container.querySelectorAll('[data-tour="set-inputs"]');
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelectorAll('input').length).toBeGreaterThanOrEqual(2);
    const checks = container.querySelectorAll('[data-tour="set-check"]');
    expect(checks).toHaveLength(1);
    expect(checks[0].getAttribute('aria-label')).toBe('Zaznacz serię jako zrobioną (aktywna)');
    expect(rows[0].contains(checks[0])).toBe(true);
    expect(container.querySelectorAll('[data-tour="exercise-menu"]')).toHaveLength(1);
  });

  it('ćwiczenie czasowe też oznacza aktywną serię', () => {
    const { container } = renderCard({
      exercise: exercise({ name: 'Plank', sets: '3 x 30s' }),
      trackingType: 'duration',
      isBodyweight: true,
      savedSets: [workingSet(), workingSet()],
    });
    expect(container.querySelectorAll('[data-tour="set-inputs"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-tour="set-check"]')).toHaveLength(1);
  });

  it('wszystkie serie ukończone = brak celów serii', () => {
    const { container } = renderCard({
      savedSets: [workingSet({ weight: 60, reps: 8, completed: true })],
    });
    expect(container.querySelectorAll('[data-tour^="set-"]')).toHaveLength(0);
  });
});

describe('Kontrakt źródeł: przewodnik nie dotyka prawdziwych sesji', () => {
  it('WorkoutDay nie montuje przewodnika ani karty „co dalej”', () => {
    const source = readFileSync('src/pages/WorkoutDay.tsx', 'utf8');
    expect(source).not.toMatch(/AppTour|useAppTour|FirstWorkoutNextSteps|appTour/);
  });

  it('Dashboard: brak celu na hero/start sesji; zaproszenie prowadzi do /practice', () => {
    const dash = readFileSync('src/pages/Dashboard.tsx', 'utf8');
    expect(dash).not.toContain('data-tour="start-workout"');
    expect(dash).toContain('navigate(PRACTICE_PATH)');
    expect(readFileSync('src/components/PostPlanGuide.tsx', 'utf8')).not.toContain('data-tour');
  });

  it('zakładki paska i pasek przerwy mają cele; host zakładek nigdy nad sesją ani próbą', () => {
    expect(readFileSync('src/components/AppNavigation.tsx', 'utf8')).toContain('data-tour={`nav-${item.id}`}');
    expect(readFileSync('src/components/RestBar.tsx', 'utf8')).toContain('data-tour="rest-bar"');
    const host = readFileSync('src/components/AppTourTabsHost.tsx', 'utf8');
    expect(host).toContain("pathname.startsWith('/workout/')");
    expect(host).toContain('PRACTICE_PATH');
  });
});
