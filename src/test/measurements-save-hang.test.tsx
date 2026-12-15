import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { UnitProvider } from '@/contexts/UnitContext';
import { uploadBytes } from 'firebase/storage';

// 2026-12-15 (zgłoszenie właściciela): na iOS zapis zdjęcia + pomiarów wisiał,
// a ekran mówił "Brak zapisanych pomiarów", choć w chmurze było 8 wpisów.
// Kontrakty ekranu:
// 1) zapis, który przekroczył czas, kończy się jasnym komunikatem z wyjściem,
// 2) ponowienie pisze do TEGO SAMEGO wpisu i nie wysyła zdjęcia drugi raz,
// 3) zanim pomiary się wczytają, ekran nie twierdzi, że ich nie ma,
// 4) gdy wczytywanie wisi, pojawia się komunikat z przyciskiem ponownego uruchomienia.

vi.mock('@/components/PhotoCropDialog', () => ({
  PhotoCropDialog: ({ open, file, onCropped }: {
    open: boolean;
    file: File | null;
    onCropped: (blob: Blob) => void;
  }) => (
    open && file ? (
      <button type="button" data-testid="mock-crop-confirm" onClick={() => onCropped(file)}>
        crop
      </button>
    ) : null
  ),
}));

const pageMocks = vi.hoisted(() => ({
  measurements: [] as unknown[],
  measurementsLoaded: true,
  measurementError: null as string | null,
  retryMeasurements: vi.fn(),
  addMeasurement: vi.fn(),
  updateMeasurement: vi.fn(),
  toast: vi.fn(),
  reload: vi.fn(),
}));

vi.mock('@/contexts/UserContext', () => ({
  useCurrentUser: () => ({ uid: 'u1', canUseBodyPhotos: true, isAdmin: false }),
}));
vi.mock('@/hooks/useFirebaseWorkouts', () => ({
  useFirebaseWorkouts: () => ({
    measurements: pageMocks.measurements,
    measurementsLoaded: pageMocks.measurementsLoaded,
    measurementError: pageMocks.measurementError,
    retryMeasurements: pageMocks.retryMeasurements,
    addMeasurement: pageMocks.addMeasurement,
    updateMeasurement: pageMocks.updateMeasurement,
    getLatestMeasurement: () => undefined,
  }),
}));
vi.mock('@/hooks/useHealthConsent', () => ({
  useHealthConsent: () => true,
  useActiveHealthGrant: () => ({ healthEpoch: 1, healthGrantId: 'grant-1' }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: pageMocks.toast }) }));
vi.mock('@/lib/firebase', () => ({ storage: {}, db: {} }));
vi.mock('firebase/storage', () => ({
  ref: vi.fn((_storage: unknown, path: string) => ({ path })),
  uploadBytes: vi.fn(async () => ({})),
  getDownloadURL: vi.fn(async () => 'https://example.test/photo.jpg?token=x'),
}));
vi.mock('@/lib/image-compress', () => ({
  compressImage: vi.fn(async (file: Blob) => file),
}));
vi.mock('@/lib/error-telemetry', () => ({ reportClientError: vi.fn(async () => undefined) }));
vi.mock('@/lib/app-reload', () => ({ reloadAppPreservingDrafts: pageMocks.reload }));
vi.mock('@/components/MeasurementTrendChart', () => ({ default: () => null }));
vi.mock('@/components/HealthWeightSuggestion', () => ({ HealthWeightSuggestion: () => null }));

import Measurements, { MEASUREMENT_READ_STALL_MS } from '@/pages/Measurements';

const renderPage = () =>
  render(
    <MemoryRouter>
      <LanguageProvider>
        <UnitProvider>
          <Measurements />
        </UnitProvider>
      </LanguageProvider>
    </MemoryRouter>,
  );

const TIMED_OUT = {
  measurement: null,
  error: 'MEASUREMENT_SAVE_TIMEOUT',
  pending: { id: 'measurement-111', userId: 'u1', date: '2026-12-15', abdomen: 89, recordedAt: 111 },
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('app-language', 'pl');
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
  pageMocks.measurements = [];
  pageMocks.measurementsLoaded = true;
  pageMocks.measurementError = null;
  pageMocks.retryMeasurements.mockReset();
  pageMocks.addMeasurement.mockReset();
  pageMocks.updateMeasurement.mockReset();
  pageMocks.toast.mockReset();
  pageMocks.reload.mockReset();
  vi.mocked(uploadBytes).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Pomiary: zapis, który wisi', () => {
  it('przekroczony czas: komunikat z wyjściem, ponowienie pod tym samym id i bez drugiego wysyłania zdjęcia', async () => {
    pageMocks.addMeasurement
      .mockResolvedValueOnce(TIMED_OUT)
      .mockImplementationOnce(async (m: Record<string, unknown>, options?: { id?: string }) => ({
        measurement: { id: options?.id ?? 'fresh', userId: 'u1', ...m },
      }));
    renderPage();

    fireEvent.change(screen.getByLabelText(/Brzuch/), { target: { value: '89' } });
    fireEvent.change(screen.getByTestId('measurement-photo-input'), {
      target: { files: [new File(['photo'], 'body.jpg', { type: 'image/jpeg' })] },
    });
    fireEvent.click(screen.getByTestId('mock-crop-confirm'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Zapisz pomiary/ })); });

    expect(await screen.findByRole('alert')).toHaveTextContent(/zamknij i otwórz aplikację/i);
    expect(pageMocks.toast).toHaveBeenCalledWith(expect.objectContaining({
      variant: 'destructive',
      description: expect.stringMatching(/zamknij i otwórz aplikację/i),
    }));
    expect(uploadBytes).toHaveBeenCalledTimes(1);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Zapisz pomiary/ })); });

    await waitFor(() => expect(pageMocks.addMeasurement).toHaveBeenCalledTimes(2));
    const [values, options] = pageMocks.addMeasurement.mock.calls[1];
    expect(options).toEqual({ id: 'measurement-111' });
    expect(values).toMatchObject({ abdomen: 89, recordedAt: 111, photoUrl: 'https://example.test/photo.jpg?token=x' });
    // To samo zdjęcie z pierwszej próby — zero osieroconych plików w Storage.
    expect(uploadBytes).toHaveBeenCalledTimes(1);
    expect(pageMocks.updateMeasurement).not.toHaveBeenCalled();
  });

  it('po udanym ponowieniu kolejny wpis jest nowy (bez sklejania z poprzednim)', async () => {
    pageMocks.addMeasurement
      .mockResolvedValueOnce(TIMED_OUT)
      .mockImplementation(async (m: Record<string, unknown>, options?: { id?: string }) => ({
        measurement: { id: options?.id ?? 'fresh', userId: 'u1', ...m },
      }));
    renderPage();

    fireEvent.change(screen.getByLabelText(/Brzuch/), { target: { value: '89' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Zapisz pomiary/ })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Zapisz pomiary/ })); });
    fireEvent.change(screen.getByLabelText(/Brzuch/), { target: { value: '88' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Zapisz pomiary/ })); });

    await waitFor(() => expect(pageMocks.addMeasurement).toHaveBeenCalledTimes(3));
    expect(pageMocks.addMeasurement.mock.calls[1][1]).toEqual({ id: 'measurement-111' });
    expect(pageMocks.addMeasurement.mock.calls[2][1]).toBeUndefined();
  });
});

describe('Pomiary: wczytywanie', () => {
  it('przed pierwszym odczytem ekran nie twierdzi, że pomiarów nie ma', () => {
    pageMocks.measurementsLoaded = false;
    renderPage();

    expect(screen.queryByText(/Brak zapisanych pomiarów/)).toBeNull();
    expect(screen.getByTestId('measurements-loading')).toBeInTheDocument();
  });

  it('wczytywanie wisi: komunikat z przyciskiem, który uruchamia aplikację ponownie', async () => {
    vi.useFakeTimers();
    pageMocks.measurementsLoaded = false;
    renderPage();

    expect(screen.queryByTestId('measurement-read-error')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(MEASUREMENT_READ_STALL_MS); });

    expect(screen.getByTestId('measurement-read-error')).toBeInTheDocument();
    expect(screen.queryByTestId('measurements-loading')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Spróbuj ponownie/i }));
    expect(pageMocks.reload).toHaveBeenCalledTimes(1);
    expect(pageMocks.retryMeasurements).not.toHaveBeenCalled();
  });

  it('wczytane i puste: zaproszenie do pierwszego pomiaru jak dotąd', () => {
    renderPage();
    expect(screen.getByText('Brak zapisanych pomiarów.')).toBeInTheDocument();
    expect(screen.getByText('Brak zapisanych pomiarów')).toBeInTheDocument();
    expect(screen.queryByTestId('measurements-loading')).toBeNull();
  });
});
