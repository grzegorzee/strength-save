import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

// 2026-12-15 (zgłoszenie właściciela): "mam dobry internet, a nie mogę zapisać
// zdjęcia i 2 pomiarów". Klient Firestore na iOS po powrocie z tła wisiał,
// a setDoc bez limitu czasu trzymał formularz w "Zapisuję..." bez końca.
// Kontrakt: zapis/edycja/usunięcie kończą się po MEASUREMENT_WRITE_TIMEOUT_MS
// jasnym kodem błędu, a zapis podaje id, pod którym ponowienie ma pisać
// (zapis z kolejki może jeszcze dojść — ten sam dokument, zero duplikatu).

const fs = vi.hoisted(() => ({
  setDoc: vi.fn(async (_ref: unknown, _data: unknown) => undefined),
  deleteDoc: vi.fn(async (_ref: unknown) => undefined),
  doc: vi.fn((_db: unknown, col: string, id: string) => ({ col, id })),
}));

vi.mock('@/lib/firebase', () => ({ db: {}, storage: {} }));
vi.mock('firebase/storage', () => ({ ref: vi.fn(), deleteObject: vi.fn(async () => undefined) }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: fs.doc,
  getDocs: vi.fn(async () => ({ docs: [] })),
  getDoc: vi.fn(),
  getDocFromServer: vi.fn(),
  setDoc: fs.setDoc,
  updateDoc: vi.fn(),
  deleteDoc: fs.deleteDoc,
  query: vi.fn(),
  where: vi.fn(),
  runTransaction: vi.fn(),
  writeBatch: vi.fn(),
  increment: vi.fn(),
}));
vi.mock('@/contexts/LanguageContext', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { useFirebaseWorkoutActions } from '@/hooks/useFirebaseWorkouts';
import { MEASUREMENT_SAVE_TIMEOUT, MEASUREMENT_WRITE_TIMEOUT_MS } from '@/lib/measurement-write';
import { CANONICAL_UID, buildRecordedMeasurement } from '@/test/canonical-states';

const existing = buildRecordedMeasurement('2026-12-01', 8);
const HEALTH_EPOCH = 1;
const setup = () => renderHook(
  () => useFirebaseWorkoutActions(CANONICAL_UID, { workouts: [], measurements: [existing] }, HEALTH_EPOCH),
).result.current;
const hang = () => new Promise<undefined>(() => undefined);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('zapis pomiaru, gdy baza nie odpowiada', () => {
  it('addMeasurement kończy się po limicie kodem MEASUREMENT_SAVE_TIMEOUT i oddaje id do ponowienia', async () => {
    fs.setDoc.mockImplementationOnce(hang);
    const actions = setup();

    const pending = actions.addMeasurement({ date: '2026-12-15', waist: 80, abdomen: 89 });
    await vi.advanceTimersByTimeAsync(MEASUREMENT_WRITE_TIMEOUT_MS);
    const result = await pending;

    expect(result.measurement).toBeNull();
    expect(result.error).toBe(MEASUREMENT_SAVE_TIMEOUT);
    const attemptedId = (fs.setDoc.mock.calls[0][1] as { id: string }).id;
    expect(result.pending?.id).toBe(attemptedId);
    expect(result.pending?.recordedAt).toEqual(expect.any(Number));
  });

  it('ponowienie z tym samym id pisze do TEGO SAMEGO dokumentu (bez duplikatu)', async () => {
    const actions = setup();
    const result = await actions.addMeasurement(
      { date: '2026-12-15', waist: 80, abdomen: 89, recordedAt: 1797314731230 },
      { id: 'measurement-1797314731230' },
    );

    expect(result.error).toBeUndefined();
    expect(fs.doc).toHaveBeenCalledWith(expect.anything(), 'measurements', 'measurement-1797314731230');
    expect(fs.setDoc.mock.calls[0][1]).toMatchObject({
      id: 'measurement-1797314731230',
      recordedAt: 1797314731230,
      abdomen: 89,
    });
  });

  it('obcy format id jest ignorowany (zawsze measurement-<liczba>)', async () => {
    const actions = setup();
    await actions.addMeasurement({ date: '2026-12-15', weight: 80 }, { id: '../workouts/x' });
    const writtenId = (fs.setDoc.mock.calls[0][1] as { id: string }).id;
    expect(writtenId).toMatch(/^measurement-\d+$/);
  });

  it('updateMeasurement i deleteMeasurement też mają limit czasu', async () => {
    fs.setDoc.mockImplementationOnce(hang);
    fs.deleteDoc.mockImplementationOnce(hang);
    const actions = setup();

    const update = actions.updateMeasurement(existing.id, { date: existing.date, weight: 81, recordedAt: existing.recordedAt });
    const remove = actions.deleteMeasurement(existing.id);
    await vi.advanceTimersByTimeAsync(MEASUREMENT_WRITE_TIMEOUT_MS);

    await expect(update).resolves.toEqual({ measurement: null, error: MEASUREMENT_SAVE_TIMEOUT });
    await expect(remove).resolves.toEqual({ ok: false, error: MEASUREMENT_SAVE_TIMEOUT });
  });

  it('szybki zapis działa jak dotąd (zero zmian w payloadzie)', async () => {
    const actions = setup();
    const result = await actions.addMeasurement({ date: '2026-12-15', abdomen: 89 });
    expect(result.error).toBeUndefined();
    expect(result.measurement).toMatchObject({ abdomen: 89, healthEpoch: HEALTH_EPOCH });
    expect(result.pending).toBeUndefined();
  });
});
