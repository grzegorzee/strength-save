import { doc, getDocFromCache } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { withTimeout } from '@/lib/promise-timeout';
import { preserveFirestoreCrashDraft, shouldAutoReload } from '@/lib/firestore-crash-guard';

// 2026-12-15: iOS po powrocie z tła potrafi zostawić klienta Firestore w stanie
// "żywy trup": IndexedDB w WKWebView traci połączenie (WebKit 277615,
// firebase-js-sdk #8068), a kolejka Firestore ponawia w nieskończoność BEZ błędu.
// Skutek u właściciela: zdjęcie doszło (Storage to osobny HTTP), pomiar nie,
// lista pomiarów pusta, telemetria też stoi. Crash-guard łapie tylko INTERNAL
// ASSERTION, więc tu sonda: po dłuższym tle czytamy JEDEN dokument z pamięci
// telefonu. Brak odpowiedzi w limicie = klient martwy = pełny reload (ten sam
// anti-loop i ta sama ochrona szkicu treningu co crash-guard).
// Decyzja native-first: natywny plugin Firestore (Capawesome) odłożony — to
// migracja całej warstwy danych, nie poprawka (DECYZJE.md 2026-12-15).

export type FirestoreHealth = 'healthy' | 'dead' | 'unknown';

export const RESUME_PROBE_MIN_BACKGROUND_MS = 15_000;
export const RESUME_PROBE_TIMEOUT_MS = 10_000;
export const RESUME_RELOAD_MARK_KEY = 'ss_firestore_resume_reload';

const CACHE_MISS = /failed to get document from cache/i;
const FATAL = /indexed ?d(b|atabase)|internal assertion failed|asyncqueue is already failed|timed out after/i;

export const classifyFirestoreProbeError = (error: unknown): FirestoreHealth => {
  const message = error instanceof Error ? error.message : '';
  if (CACHE_MISS.test(message)) return 'healthy';
  if (FATAL.test(message)) return 'dead';
  return 'unknown';
};

export const probeFirestoreHealth = async (
  read: () => Promise<unknown>,
  timeoutMs = RESUME_PROBE_TIMEOUT_MS,
): Promise<FirestoreHealth> => {
  try {
    await withTimeout(read(), timeoutMs, 'firestore-resume-probe');
    return 'healthy';
  } catch (error) {
    return classifyFirestoreProbeError(error);
  }
};

/** Dokument profilu siedzi w pamięci telefonu (UserContext go słucha), więc odczyt jest tani. */
export const probeUserDocFromCache = (uid: string): Promise<FirestoreHealth> =>
  probeFirestoreHealth(() => getDocFromCache(doc(db, 'users', uid)));

interface ResumeReloadMark {
  at: number;
  backgroundMs: number;
}

const markResumeReload = (mark: ResumeReloadMark): void => {
  try {
    localStorage.setItem(RESUME_RELOAD_MARK_KEY, JSON.stringify(mark));
  } catch {
    // Brak znacznika = brak raportu po restarcie; reload i tak ma sens.
  }
};

/** Jednorazowy odczyt znacznika (raport do client_errors już po restarcie, gdy baza żyje). */
export const consumeResumeReloadMark = (): ResumeReloadMark | null => {
  try {
    const raw = localStorage.getItem(RESUME_RELOAD_MARK_KEY);
    if (!raw) return null;
    localStorage.removeItem(RESUME_RELOAD_MARK_KEY);
    const parsed = JSON.parse(raw) as Partial<ResumeReloadMark>;
    if (typeof parsed.at !== 'number' || typeof parsed.backgroundMs !== 'number') return null;
    return { at: parsed.at, backgroundMs: parsed.backgroundMs };
  } catch {
    return null;
  }
};

export const installFirestoreResumeProbe = ({
  addAppStateListener,
  probe,
  reload,
  now = Date.now,
}: {
  addAppStateListener: (onChange: (isActive: boolean) => void) => () => void;
  probe: () => Promise<FirestoreHealth>;
  reload: () => void;
  now?: () => number;
}): (() => void) => {
  let backgroundAt: number | null = null;
  let probing = false;

  return addAppStateListener((isActive) => {
    if (!isActive) {
      backgroundAt = now();
      return;
    }
    const since = backgroundAt;
    backgroundAt = null;
    if (since === null || probing) return;
    const backgroundMs = now() - since;
    if (backgroundMs < RESUME_PROBE_MIN_BACKGROUND_MS) return;

    probing = true;
    void probe()
      .then((health) => {
        if (health !== 'dead') return;
        if (!shouldAutoReload(Date.now())) return;
        markResumeReload({ at: Date.now(), backgroundMs });
        preserveFirestoreCrashDraft();
        reload();
      })
      .catch(() => undefined)
      .finally(() => {
        probing = false;
      });
  });
};
