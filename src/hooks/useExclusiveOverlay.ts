import * as React from 'react';
import { releaseBodyLocksAfterOverlayUnmount } from '@/lib/release-body-locks';

const EXCLUSIVE_OVERLAY_EVENT = 'strength-save:exclusive-overlay-open';

// Otwierane warstwy zapisują się w kolejności montowania. Android Back zamyka
// tylko ostatnią (najwyższą) — przy AlertDialog nad Dialogiem rodzic zostaje.
// Callback nadal należy do komponentu; rejestr nie przechowuje stanu UI.
const openOverlayStack = new Map<string, () => void>();

export const closeTopExclusiveOverlay = (): boolean => {
  // Bez .at(): stare Android WebView (Chrome < 92) go nie mają (client_errors 2026-12).
  const stack = Array.from(openOverlayStack.values());
  const top = stack[stack.length - 1];
  if (!top) return false;
  top();
  return true;
};

export interface ExclusiveOverlayOptions {
  /**
   * false = warstwa NAD bieżącą (potwierdzenia/alerty): nie ogłasza otwarcia,
   * więc nie eksmituje rodzica, w którym jest zagnieżdżona (regresja e2e cardio
   * Z112: ConfirmDialog w DialogContent zamykał własnego rodzica i odczepiał
   * przycisk "Usuń" w trakcie kliku). Nadal słucha — nowy pełnoekranowy
   * overlay zamknie także potwierdzenie.
   */
  announce?: boolean;
  /**
   * false = warstwa nie zamyka się, gdy otwiera się inna (przewodnik nowego
   * konta chowa się sam i wraca po zamknięciu obcej warstwy). Android Back
   * nadal trafia w onRequestClose przez stos otwartych warstw.
   */
  closeOnOtherOpen?: boolean;
}

/**
 * Jeden kontrakt dla pełnoekranowych warstw: otwarcie nowej prosi poprzednią
 * o zamknięcie. Stan nadal należy do wywołującego komponentu — event tylko
 * koordynuje niezależne Radix Rooty i celebracje renderowane poza nimi.
 */
export const useExclusiveOverlay = (
  open: boolean,
  onRequestClose: () => void,
  options?: ExclusiveOverlayOptions,
): void => {
  const id = React.useId();
  const closeRef = React.useRef(onRequestClose);
  closeRef.current = onRequestClose;
  const announce = options?.announce ?? true;
  const closeOnOtherOpen = options?.closeOnOtherOpen ?? true;

  React.useEffect(() => {
    if (!open) return;

    openOverlayStack.set(id, () => closeRef.current());

    const closeWhenAnotherOpens = (event: Event) => {
      if (closeOnOtherOpen && (event as CustomEvent<string>).detail !== id) closeRef.current();
    };
    window.addEventListener(EXCLUSIVE_OVERLAY_EVENT, closeWhenAnotherOpens);
    if (announce) {
      window.dispatchEvent(new CustomEvent(EXCLUSIVE_OVERLAY_EVENT, { detail: id }));
    }

    return () => {
      openOverlayStack.delete(id);
      window.removeEventListener(EXCLUSIVE_OVERLAY_EVENT, closeWhenAnotherOpens);
      releaseBodyLocksAfterOverlayUnmount();
    };
  }, [announce, closeOnOtherOpen, id, open]);
};

export const useExclusiveOverlayState = (
  controlledOpen: boolean | undefined,
  defaultOpen: boolean | undefined,
  onOpenChange: ((open: boolean) => void) | undefined,
  options?: ExclusiveOverlayOptions,
): readonly [boolean, (open: boolean) => void] => {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen ?? false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;
  const setOpen = React.useCallback((nextOpen: boolean) => {
    if (!isControlled) setUncontrolledOpen(nextOpen);
    onOpenChange?.(nextOpen);
  }, [isControlled, onOpenChange]);

  useExclusiveOverlay(open, () => setOpen(false), options);
  return [open, setOpen] as const;
};
