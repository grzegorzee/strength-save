// Sam typ: słowniki NIE są importowane statycznie (patrz `loaders` niżej).
import type { pl } from './locales/pl';

// Rejestr języków. Aby dodać kolejny język: utwórz ./locales/<code>.ts z tymi
// samymi kluczami co pl.ts i dopisz wpis tutaj oraz w `loaders`. Reszta apki
// (przełącznik w Profilu, t()) zadziała automatycznie.
export const LANGUAGES = [
  { code: 'pl', label: 'Polski' },
  { code: 'en', label: 'English' },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]['code'];
export type TranslationKey = keyof typeof pl;

// Z239: domyślnie angielski dla całego świata; polski dostaje tylko urządzenie
// z polskim locale (detectLanguage). Zapisany wybór usera (localStorage/chmura)
// zawsze wygrywa nad detekcją.
export const DEFAULT_LANGUAGE: LanguageCode = 'en';

export type Dictionary = Record<TranslationKey, string>;

// 2026-12-03: słowniki ładowane na żądanie. Oba razem ważyły ok. 340 KB i
// siedziały w paczce startowej, choć user widzi jeden język. Aktywny język
// wczytuje main.tsx przed pierwszym renderem, drugi dopiero przy zmianie.
const loaders: Record<LanguageCode, () => Promise<Dictionary>> = {
  pl: () => import('./locales/pl').then((module) => module.pl),
  en: () => import('./locales/en').then((module) => module.en),
};

// Rejestr na globalThis, żeby wczytane słowniki przeżyły ponowne wykonanie
// tego modułu (HMR w dev, vi.resetModules w testach).
const registryHost = globalThis as typeof globalThis & {
  __strengthSaveLocales?: Partial<Record<LanguageCode, Dictionary>>;
};

/** Wczytane słowniki. Brak wpisu = język jeszcze nie pobrany (loadLocale). */
export const locales: Partial<Record<LanguageCode, Dictionary>> = (registryHost.__strengthSaveLocales ??= {});

export const isLanguageCode = (value: unknown): value is LanguageCode =>
  LANGUAGES.some((language) => language.code === value);

export const registerLocale = (code: LanguageCode, dictionary: Dictionary): void => {
  locales[code] = dictionary;
};

const pendingLoads = new Map<LanguageCode, Promise<void>>();

/** Pobiera słownik języka, jeśli jeszcze go nie ma. Równoległe wywołania dzielą jedno pobranie. */
export const loadLocale = (code: LanguageCode): Promise<void> => {
  if (locales[code]) return Promise.resolve();
  let pending = pendingLoads.get(code);
  if (!pending) {
    pending = loaders[code]()
      .then((dictionary) => { locales[code] = dictionary; })
      .finally(() => { pendingLoads.delete(code); });
    pendingLoads.set(code, pending);
  }
  return pending;
};

/** Pierwszy wczytany język: zapas, gdy słownika żądanego języka nie udało się pobrać. */
export const firstLoadedLanguage = (): LanguageCode | null =>
  LANGUAGES.find((language) => locales[language.code])?.code ?? null;

/** Wartości podstawiane za {placeholder} w tłumaczeniu. */
export type TParams = Record<string, string | number>;

/**
 * Czysta funkcja tłumacząca (bez Reacta) — używana zarówno przez LanguageContext.t,
 * jak i przez warstwę lib/ (która nie ma dostępu do hooka). Obsługuje interpolację {placeholder}.
 */
export const translate = (lang: LanguageCode, key: TranslationKey, params?: TParams): string => {
  const fallback = firstLoadedLanguage();
  const template = locales[lang]?.[key]
    ?? locales[DEFAULT_LANGUAGE]?.[key]
    ?? (fallback ? locales[fallback]?.[key] : undefined)
    ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) =>
    params[name] != null ? String(params[name]) : `{${name}}`,
  );
};

/** Locale do formatowania dat/liczb wg języka UI (rejestr = źródło prawdy, Z168). */
const DATE_LOCALES: Record<LanguageCode, string> = { pl: 'pl-PL', en: 'en-US' };

export const dateLocale = (lang: LanguageCode): string =>
  DATE_LOCALES[lang] ?? DATE_LOCALES[DEFAULT_LANGUAGE];

/** Wykrywa język urządzenia, jeśli wspierany; inaczej domyślny. */
export const detectLanguage = (): LanguageCode => {
  if (typeof navigator === 'undefined') return DEFAULT_LANGUAGE;
  const nav = navigator.language.slice(0, 2).toLowerCase();
  return LANGUAGES.some((l) => l.code === nav) ? (nav as LanguageCode) : DEFAULT_LANGUAGE;
};

export const LANGUAGE_STORAGE_KEY = 'app-language';

/** Język na start: zapisany wybór usera, a bez niego język urządzenia. */
export const resolveInitialLanguage = (): LanguageCode => {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isLanguageCode(saved)) return saved;
  } catch { /* prywatny tryb */ }
  return detectLanguage();
};
