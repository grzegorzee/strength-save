import { withTimeout } from '@/lib/promise-timeout';

// 2026-12-15: setDoc czeka na potwierdzenie serwera; zawieszony klient Firestore
// (iOS po tle) trzymał formularz pomiarów w "Zapisuję..." bez końca. Mały
// dokument przy działającym internecie potwierdza się w ułamku sekundy, więc
// 15 s to bezpieczny zapas. Po limicie zapis może jeszcze dojść z kolejki,
// dlatego dodanie oddaje `pending`, a ponowienie pisze pod to samo id.
export const MEASUREMENT_WRITE_TIMEOUT_MS = 15_000;
export const MEASUREMENT_SAVE_TIMEOUT = 'MEASUREMENT_SAVE_TIMEOUT';

const MEASUREMENT_WRITE_LABEL = 'measurement-write';

export const withMeasurementWriteTimeout = <T>(operation: Promise<T>): Promise<T> =>
  withTimeout(operation, MEASUREMENT_WRITE_TIMEOUT_MS, MEASUREMENT_WRITE_LABEL);

export const isMeasurementWriteTimeout = (err: unknown): boolean =>
  err instanceof Error && err.message.startsWith(`${MEASUREMENT_WRITE_LABEL} timed out`);
