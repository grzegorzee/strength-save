// X17C Z136 → Fala 2 (2026-08-20): STICKY pasek przerwy na dole ekranu sesji
// (render w WorkoutDay zamiast inline w karcie). Pasek tyka SAM, żeby rodzic nie
// re-renderował się cztery razy na sekundę (kontrakt memo() z X17A).
// Z188: RestBar jest czysto prezentacyjny — deadline przychodzi propsem od
// właściciela stanu (kontroler w WorkoutDay), ±15 idzie w górę przez onAdjust.
// -15/+15 mieszkają w widoku pełnoekranowym (rest-bar-expand), tap w korpus
// paska (rest-bar-settings) otwiera ustawienia timera u właściciela.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { RestBar } from '@/components/RestBar';
import { WorkoutSettingsSheet } from '@/components/WorkoutSettingsSheet';
import { armRestEndNotification, cancelRestEndNotification } from '@/lib/rest-notification';
import { playTimerSound } from '@/lib/timer-sound';
import { hapticRestEnd } from '@/lib/haptics';

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));
vi.mock('@capacitor/haptics', () => ({ Haptics: { notification: vi.fn() }, NotificationType: { Success: 'SUCCESS' } }));
vi.mock('@/lib/timer-sound', () => ({ playTimerSound: vi.fn(), unlockTimerSound: vi.fn() }));
// Bug 28 (X30): asercje na haptyce końca przerwy (mock modułu, nie pluginu —
// web path hapticRestEnd używa navigator.vibrate, którego jsdom nie ma).
vi.mock('@/lib/haptics', () => ({ hapticRestEnd: vi.fn() }));
vi.mock('@/lib/rest-notification', () => ({
  armRestEndNotification: vi.fn(),
  cancelRestEndNotification: vi.fn().mockResolvedValue(undefined),
  // Adapter WorkoutEffects (przewodnik v2) importuje cały moduł powiadomień.
  armSetCountdownNotification: vi.fn(),
  cancelSetCountdownNotification: vi.fn().mockResolvedValue(undefined),
}));
// Z189: raport wyjątku sygnału — moduł ciągnie Firestore, więc mock.
vi.mock('@/lib/global-error-telemetry', () => ({
  reportClientErrorWithCurrentUid: vi.fn(),
}));
// Krok 6 (spec 2026-08-11): zębatka na pasku renderuje WorkoutSettingsSheet,
// który pisze do Firestore i czyta uid — mocki jak w profile-sections.
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})),
  updateDoc: vi.fn(async () => {}),
}));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('@/contexts/UserContext', () => ({
  useCurrentUser: () => ({ uid: 'u1', profile: null, isAdmin: false }),
}));

// Harness = właściciel stanu (jak kontroler w WorkoutDay po Z188): trzyma deadline,
// obsługuje onAdjust dokładnie tak jak useRestTimerController.adjustRest.
// Fala 2: harness renderuje też WorkoutSettingsSheet (jak WorkoutDay — sheet żyje
// u właściciela, NIEZALEŻNIE od paska; lekcja Radix b.92).
const OwnerHarness = ({
  seconds = 90,
  runId = 1,
  onSkip = vi.fn(),
  onFinished,
  nextSetLabel,
}: { seconds?: number; runId?: number; onSkip?: () => void; onFinished?: () => void; nextSetLabel?: string }) => {
  const [state, setState] = useState(() => ({
    deadlineAt: Date.now() + seconds * 1000,
    totalSeconds: seconds,
  }));
  const [settingsOpen, setSettingsOpen] = useState(false);
  return (
    <>
      <RestBar
        deadlineAt={state.deadlineAt}
        totalSeconds={state.totalSeconds}
        runId={runId}
        exerciseLabel="Przysiad"
        nextSetLabel={nextSetLabel}
        onSkip={onSkip}
        onAdjust={(delta) => setState((current) => ({
          deadlineAt: Math.max(Date.now(), current.deadlineAt + delta * 1000),
          totalSeconds: Math.max(1, current.totalSeconds + delta),
        }))}
        onFinished={onFinished}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <WorkoutSettingsSheet open={settingsOpen} onOpenChange={setSettingsOpen} />
    </>
  );
};

const renderBar = (props: Parameters<typeof OwnerHarness>[0] = {}) => {
  const onSkip = vi.fn();
  render(
    <LanguageProvider>
      <OwnerHarness onSkip={onSkip} {...props} />
    </LanguageProvider>,
  );
  return { onSkip };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-07-20T10:00:00.000Z'));
  localStorage.setItem('app-language', 'pl');
  vi.mocked(armRestEndNotification).mockClear();
  vi.mocked(cancelRestEndNotification).mockClear();
  vi.mocked(playTimerSound).mockClear();
  vi.mocked(hapticRestEnd).mockClear();
});
afterEach(() => vi.useRealTimers());

describe('RestBar (Z136)', () => {
  // 2026-12-03: pasek przerwy pływa nad menu, więc stoi na tej samej tafli szkła
  // (wcześniej nieprzezroczysty klocek obok szklanego menu).
  it('stoi na tafli pływających pasków, jak dolne menu', () => {
    renderBar({ seconds: 90 });
    const bar = screen.getByTestId('rest-bar');
    expect(bar.classList.contains('kinetic-glass-bar')).toBe(true);
    expect(bar.className).not.toMatch(/(^|\s)bg-surface-low(\s|$)/);
    expect(bar.className).not.toMatch(/(^|\s)shadow-/);
  });

  it('pokazuje odliczanie i skraca je z upływem czasu', () => {
    renderBar({ seconds: 90 });
    expect(screen.getByTestId('rest-bar')).toHaveTextContent('1:30');
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(screen.getByTestId('rest-bar')).toHaveTextContent('1:20');
  });

  it('+15 wydłuża przerwę, −15 skraca (przez onAdjust u właściciela; korekty w fullscreen)', () => {
    renderBar({ seconds: 60 });
    // Fala 2: -15/+15 mieszkają w widoku pełnoekranowym (kompaktowy sticky pasek).
    fireEvent.click(screen.getByTestId('rest-bar-expand'));
    fireEvent.click(screen.getByRole('button', { name: '+15' }));
    expect(screen.getByTestId('rest-bar')).toHaveTextContent('1:15');
    fireEvent.click(screen.getByRole('button', { name: '-15' }));
    expect(screen.getByTestId('rest-bar')).toHaveTextContent('1:00');
  });

  it('„Pomiń" kończy przerwę i woła rodzica', () => {
    const { onSkip } = renderBar({ seconds: 90 });
    fireEvent.click(screen.getByRole('button', { name: /Pomiń/i }));
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it('Runna p.1 (B3): aktywna przerwa rośnie do hero — wielki countdown + linia "Następne"', () => {
    renderBar({ seconds: 90, nextSetLabel: '100 kg × 8' });
    expect(screen.getByTestId('rest-bar-hero')).toBeTruthy();
    expect(screen.getByTestId('rest-bar')).toHaveTextContent('Następne: 100 kg × 8');
  });

  it('bug 8 (X30): start UZBRAJA notyfikację na deadline (schedule dopiero przy przejściu w tło)', () => {
    renderBar({ seconds: 90 });
    expect(armRestEndNotification).toHaveBeenCalled();
    const [deadlineAt] = vi.mocked(armRestEndNotification).mock.calls[0];
    expect(deadlineAt).toBeGreaterThanOrEqual(Date.now() + 90_000);
  });

  it('pominięcie ANULUJE zaplanowane powiadomienie (inaczej sygnał przyjdzie do nieistniejącej przerwy)', () => {
    renderBar({ seconds: 90 });
    vi.mocked(cancelRestEndNotification).mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Pomiń/i }));
    expect(cancelRestEndNotification).toHaveBeenCalled();
  });

  it('zmiana czasu PRZEZBRAJA notyfikację na nowy deadline', () => {
    renderBar({ seconds: 60 });
    vi.mocked(armRestEndNotification).mockClear();
    fireEvent.click(screen.getByTestId('rest-bar-expand'));
    fireEvent.click(screen.getByRole('button', { name: '+15' }));
    expect(armRestEndNotification).toHaveBeenCalled();
    const [deadlineAt] = vi.mocked(armRestEndNotification).mock.calls.at(-1)!;
    expect(deadlineAt).toBeGreaterThanOrEqual(Date.now() + 75_000);
  });

  it('powrót z tła po dłuższej nieobecności pokazuje koniec, nie zamrożony czas', () => {
    renderBar({ seconds: 90 });
    // Skok zegara jak po wyjęciu telefonu z kieszeni: JS był wstrzymany.
    act(() => { vi.setSystemTime(new Date('2026-07-20T10:05:00.000Z')); vi.advanceTimersByTime(250); });
    expect(screen.getByTestId('rest-bar')).toHaveTextContent(/Koniec|0:00/);
  });

  it('nowy runId startuje przerwę od nowa', () => {
    const { rerender } = render(
      <LanguageProvider>
        <RestBar
          deadlineAt={Date.now() + 90_000}
          totalSeconds={90}
          runId={1}
          exerciseLabel="Przysiad"
          onSkip={vi.fn()}
          onAdjust={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      </LanguageProvider>,
    );
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(screen.getByTestId('rest-bar')).toHaveTextContent('1:00');

    rerender(
      <LanguageProvider>
        <RestBar
          deadlineAt={Date.now() + 90_000}
          totalSeconds={90}
          runId={2}
          exerciseLabel="Przysiad"
          onSkip={vi.fn()}
          onAdjust={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      </LanguageProvider>,
    );
    expect(screen.getByTestId('rest-bar')).toHaveTextContent('1:30');
  });

  it('Z188: zmiana exerciseLabel NIE restartuje przerwy ani nie przezbraja notyfikacji', () => {
    const props = {
      deadlineAt: Date.now() + 90_000,
      totalSeconds: 90,
      runId: 1,
      onSkip: vi.fn(),
      onAdjust: vi.fn(),
      onOpenSettings: vi.fn(),
    };
    const { rerender } = render(
      <LanguageProvider>
        <RestBar {...props} exerciseLabel="Przysiad" />
      </LanguageProvider>,
    );
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(screen.getByTestId('rest-bar')).toHaveTextContent('1:00');
    vi.mocked(armRestEndNotification).mockClear();

    rerender(
      <LanguageProvider>
        <RestBar {...props} exerciseLabel="Przysiad ze sztangą" />
      </LanguageProvider>,
    );
    // Ten sam runId i deadline: czas biegnie dalej, zero nowych notyfikacji.
    expect(screen.getByTestId('rest-bar')).toHaveTextContent('1:00');
    expect(armRestEndNotification).not.toHaveBeenCalled();
  });

  it('tap na pasek rozwija widok pełnoekranowy', () => {
    renderBar({ seconds: 90 });
    expect(screen.queryByTestId('rest-fullscreen')).toBeNull();
    fireEvent.click(screen.getByTestId('rest-bar-expand'));
    expect(screen.getByTestId('rest-fullscreen')).toBeTruthy();
    expect(screen.getByTestId('rest-fullscreen')).toHaveAttribute('data-app-overlay');
    expect(screen.getByRole('button', { name: 'Zwiń' })).toBeTruthy();
  });

  it('fala 2 (wymóg właściciela): tap w KORPUS paska otwiera arkusz ustawień timera (długość, dźwięk, auto-start)', () => {
    renderBar({ seconds: 90 });
    fireEvent.click(screen.getByTestId('rest-bar-settings'));
    expect(screen.getByText('Ustawienia treningu')).toBeTruthy();
    expect(screen.getByText('Dźwięk timera')).toBeTruthy();
  });

  it('fala 2: tap w SKIP kończy przerwę i NIE otwiera arkusza ustawień', () => {
    const { onSkip } = renderBar({ seconds: 90 });
    fireEvent.click(screen.getByRole('button', { name: /Pomiń/i }));
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Ustawienia treningu')).toBeNull();
  });

  it('naturalny koniec w foregroundzie gra gong i haptykę (niezmiennik przy grace window)', () => {
    const onFinished = vi.fn();
    renderBar({ seconds: 5, onFinished });

    act(() => { vi.advanceTimersByTime(6_000); });

    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(playTimerSound).toHaveBeenCalledWith('finish');
    expect(hapticRestEnd).toHaveBeenCalledTimes(1);
  });

  it('bug 28 (X30): ciepły resume po deadline sprząta BEZ gongu i haptyki (sygnał dała notyfikacja)', () => {
    const onFinished = vi.fn();
    renderBar({ seconds: 90, onFinished });

    // Ekran zgaszony w połowie przerwy: JS wstrzymany, zegar skacze o 5 minut
    // (notyfikacja systemowa zadzwoniła o deadline). Pierwszy tick po wznowieniu
    // widzi done=true wiele minut po fakcie.
    act(() => {
      vi.setSystemTime(new Date('2026-07-20T10:05:00.000Z'));
      vi.advanceTimersByTime(250);
    });

    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(cancelRestEndNotification).toHaveBeenCalled();
    expect(playTimerSound).not.toHaveBeenCalled();
    expect(hapticRestEnd).not.toHaveBeenCalled();
  });

  it('Z189: wyjątek sygnału końca NIE blokuje onFinished (stan zawsze posprzątany)', async () => {
    const { playTimerSound } = await import('@/lib/timer-sound');
    vi.mocked(playTimerSound).mockImplementation(() => {
      throw new Error('AudioContext closed');
    });
    try {
      const onFinished = vi.fn();
      renderBar({ seconds: 5, onFinished });

      act(() => { vi.advanceTimersByTime(6_000); });

      expect(onFinished).toHaveBeenCalledTimes(1);
    } finally {
      vi.mocked(playTimerSound).mockReset();
    }
  });
});
