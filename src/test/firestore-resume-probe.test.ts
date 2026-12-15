import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 2026-12-15: iOS po powrocie z tła potrafi zostawić klienta Firestore w stanie
// "żywy trup" (WebKit 277615 / firebase-js-sdk #8068): zapisy i listenery wiszą
// bez błędu, a crash-guard (INTERNAL ASSERTION) nic nie widzi. Sonda po resume
// czyta jeden dokument z pamięci telefonu; brak odpowiedzi = pełny reload.

vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), getDocFromCache: vi.fn() }));

import {
  RESUME_PROBE_MIN_BACKGROUND_MS,
  RESUME_PROBE_TIMEOUT_MS,
  RESUME_RELOAD_MARK_KEY,
  classifyFirestoreProbeError,
  consumeResumeReloadMark,
  installFirestoreResumeProbe,
  probeFirestoreHealth,
} from '@/lib/firestore-resume-probe';
import { RELOAD_GUARD_KEY, registerFirestoreCrashDraftPreserver } from '@/lib/firestore-crash-guard';

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('classifyFirestoreProbeError', () => {
  it('brak dokumentu w pamięci telefonu to zdrowy klient', () => {
    const miss = Object.assign(new Error('Failed to get document from cache. (However, this document may exist on the server.)'), { code: 'unavailable' });
    expect(classifyFirestoreProbeError(miss)).toBe('healthy');
  });

  it.each([
    'Connection to Indexed Database server lost. Refresh the page to try again',
    "IndexedDB transaction 'Locally write mutations' failed: AbortError",
    'FIRESTORE (12.8.0) INTERNAL ASSERTION FAILED: Unexpected state',
    'AsyncQueue is already failed: something',
    'firestore-resume-probe timed out after 10000 ms',
  ])('martwy klient: %s', (message) => {
    expect(classifyFirestoreProbeError(new Error(message))).toBe('dead');
  });

  it('nieznany błąd nie przeładowuje aplikacji', () => {
    expect(classifyFirestoreProbeError(new Error('permission-denied'))).toBe('unknown');
    expect(classifyFirestoreProbeError('cokolwiek')).toBe('unknown');
  });
});

describe('probeFirestoreHealth', () => {
  it('odczyt wraca = healthy', async () => {
    await expect(probeFirestoreHealth(async () => ({}))).resolves.toBe('healthy');
  });

  it('odczyt wisi dłużej niż limit = dead', async () => {
    vi.useFakeTimers();
    const result = probeFirestoreHealth(() => new Promise(() => undefined));
    await vi.advanceTimersByTimeAsync(RESUME_PROBE_TIMEOUT_MS);
    await expect(result).resolves.toBe('dead');
  });
});

const setupProbe = (probe: () => Promise<'healthy' | 'dead' | 'unknown'>) => {
  let emit: (isActive: boolean) => void = () => undefined;
  let clock = 1_000_000;
  const reload = vi.fn();
  const uninstall = installFirestoreResumeProbe({
    addAppStateListener: (callback) => {
      emit = callback;
      return () => { emit = () => undefined; };
    },
    probe,
    reload,
    now: () => clock,
  });
  const backgroundFor = async (ms: number) => {
    emit(false);
    clock += ms;
    emit(true);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };
  return { reload, uninstall, backgroundFor };
};

describe('installFirestoreResumeProbe', () => {
  it('martwy klient po dłuższym tle: zabezpiecza szkic treningu i przeładowuje raz', async () => {
    const preserve = vi.fn();
    const unregister = registerFirestoreCrashDraftPreserver(preserve);
    const probe = vi.fn(async () => 'dead' as const);
    const { reload, uninstall, backgroundFor } = setupProbe(probe);

    await backgroundFor(RESUME_PROBE_MIN_BACKGROUND_MS);

    expect(probe).toHaveBeenCalledTimes(1);
    expect(preserve).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(RESUME_RELOAD_MARK_KEY)).not.toBeNull();

    // Anti-loop: kolejny martwy resume w oknie 2 min nie przeładowuje drugi raz.
    await backgroundFor(RESUME_PROBE_MIN_BACKGROUND_MS);
    expect(reload).toHaveBeenCalledTimes(1);

    uninstall();
    unregister();
  });

  it('zdrowy klient: zero reloadu', async () => {
    const { reload, uninstall, backgroundFor } = setupProbe(async () => 'healthy');
    await backgroundFor(RESUME_PROBE_MIN_BACKGROUND_MS * 4);
    expect(reload).not.toHaveBeenCalled();
    uninstall();
  });

  it('nieznany błąd sondy: zero reloadu', async () => {
    const { reload, uninstall, backgroundFor } = setupProbe(async () => 'unknown');
    await backgroundFor(RESUME_PROBE_MIN_BACKGROUND_MS * 4);
    expect(reload).not.toHaveBeenCalled();
    uninstall();
  });

  it('krótkie tło (np. powiadomienie): sonda w ogóle nie rusza', async () => {
    const probe = vi.fn(async () => 'dead' as const);
    const { reload, uninstall, backgroundFor } = setupProbe(probe);
    await backgroundFor(RESUME_PROBE_MIN_BACKGROUND_MS - 1);
    expect(probe).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    uninstall();
  });

  it('wspólny anti-loop z crash-guardem: świeży reload w oknie 2 min blokuje kolejny', async () => {
    localStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
    const { reload, uninstall, backgroundFor } = setupProbe(async () => 'dead');
    await backgroundFor(RESUME_PROBE_MIN_BACKGROUND_MS);
    expect(reload).not.toHaveBeenCalled();
    uninstall();
  });
});

describe('consumeResumeReloadMark', () => {
  it('zwraca znacznik raz i go czyści (raport po restarcie, bez duplikatów)', () => {
    localStorage.setItem(RESUME_RELOAD_MARK_KEY, JSON.stringify({ at: 123, backgroundMs: 60_000 }));
    expect(consumeResumeReloadMark()).toEqual({ at: 123, backgroundMs: 60_000 });
    expect(consumeResumeReloadMark()).toBeNull();
  });
});
