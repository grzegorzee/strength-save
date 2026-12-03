import "@testing-library/jest-dom";
import { registerLocale } from "@/i18n";
import { pl } from "@/i18n/locales/pl";
import { en } from "@/i18n/locales/en";

// Aplikacja doładowuje słownik aktywnego języka przed renderem (main.tsx).
// Testy renderują komponenty od razu, więc dostają oba słowniki z góry.
registerLocale("pl", pl);
registerLocale("en", en);

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});

// jsdom nie implementuje PointerEvent ani API przechwytywania wskaźnika. Radix
// (DropdownMenu, Select) buduje na nich otwieranie menu, więc bez tego żaden test
// nie kliknie w menu ⋯ karty ćwiczenia. Polyfill, nie obejście asercji.
if (typeof window.PointerEvent === "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    readonly pointerId: number;
    readonly pointerType: string;
    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 0;
      this.pointerType = params.pointerType ?? "mouse";
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

if (!window.HTMLElement.prototype.hasPointerCapture) {
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.setPointerCapture = () => {};
  window.HTMLElement.prototype.releasePointerCapture = () => {};
}

if (!window.HTMLElement.prototype.scrollIntoView) {
  window.HTMLElement.prototype.scrollIntoView = () => {};
}

// WP-G (route sweep): jsdom nie implementuje ResizeObserver (recharts
// ResponsiveContainer) ani window.scrollTo (scroll na wejsciu w widok grupy
// /exercises). Polyfill, nie obejście asercji — na realnej przegladarce oba
// API istnieja.
if (typeof window.ResizeObserver === "undefined") {
  class ResizeObserverPolyfill {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = ResizeObserverPolyfill as unknown as typeof ResizeObserver;
}

// jsdom rzuca "Not implemented: window.scrollTo" do console.error.
window.scrollTo = () => {};
