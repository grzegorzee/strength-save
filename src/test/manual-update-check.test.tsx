import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

// 2026-12-02: przycisk „Sprawdź aktualizacje" na dole Profilu (tylko natywnie).
const f = vi.hoisted(() => ({
  native: true,
  controller: null as null | { checkForUpdate: ReturnType<typeof vi.fn>; applyUpdate: ReturnType<typeof vi.fn> },
}));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => f.native } }));
vi.mock('@/lib/live-update', () => ({ getLiveUpdateController: () => f.controller }));
vi.mock('@/contexts/LanguageContext', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
  }),
}));

import { ManualUpdateCheck } from '@/components/live-update/ManualUpdateCheck';

beforeEach(() => {
  f.native = true;
  f.controller = { checkForUpdate: vi.fn(), applyUpdate: vi.fn() };
});

describe('ManualUpdateCheck', () => {
  it('web i brak kontrolera: nic nie renderuje (web aktualizuje się przez PWA)', () => {
    f.native = false;
    const web = render(<ManualUpdateCheck />);
    expect(web.container.firstChild).toBeNull();
    web.unmount();
    f.native = true;
    f.controller = null;
    expect(render(<ManualUpdateCheck />).container.firstChild).toBeNull();
  });

  it('sprawdzenie → „pobrana" → osobny przycisk instalacji; samo sprawdzenie nie przeładowuje', async () => {
    let finish!: (value: unknown) => void;
    f.controller!.checkForUpdate.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    f.controller!.applyUpdate.mockResolvedValue('reloading');
    render(<ManualUpdateCheck />);

    const check = screen.getByRole('button', { name: 'liveUpdate.manual.check' });
    fireEvent.click(check);
    fireEvent.click(check); // podwójny tap = jedno sprawdzenie
    expect(check).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('liveUpdate.manual.checking');
    expect(f.controller!.checkForUpdate).toHaveBeenCalledTimes(1);

    await act(async () => { finish({ status: 'ready', bundleId: '1.0.3-ota.5' }); });
    expect(screen.getByRole('status')).toHaveTextContent('liveUpdate.manual.ready:{"n":5}');
    expect(f.controller!.applyUpdate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'liveUpdate.manual.install' }));
    await waitFor(() => expect(f.controller!.applyUpdate).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('status')).toHaveTextContent('liveUpdate.manual.installing');
  });

  it.each([
    ['up-to-date', 'liveUpdate.manual.upToDate'],
    ['training', 'liveUpdate.manual.training'],
    ['offline', 'liveUpdate.manual.offline'],
    ['error', 'liveUpdate.manual.error'],
  ])('wynik %s: komunikat i ponowne sprawdzenie zamiast instalacji', async (status, text) => {
    f.controller!.checkForUpdate.mockResolvedValue({ status, bundleId: '1.0.3-ota.5' });
    render(<ManualUpdateCheck />);
    fireEvent.click(screen.getByRole('button', { name: 'liveUpdate.manual.check' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(text));
    expect(screen.queryByRole('button', { name: 'liveUpdate.manual.install' })).toBeNull();
    expect(screen.getByRole('button', { name: 'liveUpdate.manual.check' })).toBeEnabled();
  });

  it('instalacja odmówiona przez bramkę treningu: komunikat, bez przeładowania; wyjątek kontrolera = błąd, nie crash', async () => {
    f.controller!.checkForUpdate.mockResolvedValue({ status: 'ready', bundleId: null });
    f.controller!.applyUpdate.mockResolvedValue('training');
    const view = render(<ManualUpdateCheck />);
    fireEvent.click(screen.getByRole('button', { name: 'liveUpdate.manual.check' }));
    // Powrót do pakietu wbudowanego (wyłącznik kanału) nie ma numeru aktualizacji.
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('liveUpdate.manual.readyGeneric'));
    fireEvent.click(screen.getByRole('button', { name: 'liveUpdate.manual.install' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('liveUpdate.manual.training'));
    view.unmount();

    f.controller!.checkForUpdate.mockRejectedValue(new Error('boom'));
    render(<ManualUpdateCheck />);
    fireEvent.click(screen.getByRole('button', { name: 'liveUpdate.manual.check' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('liveUpdate.manual.error'));
  });
});
