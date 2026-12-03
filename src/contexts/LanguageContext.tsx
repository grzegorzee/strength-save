import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import {
  LANGUAGE_STORAGE_KEY, firstLoadedLanguage, loadLocale, locales, resolveInitialLanguage, translate,
  type LanguageCode, type TranslationKey, type TParams,
} from '@/i18n';

const STORAGE_KEY = LANGUAGE_STORAGE_KEY;

interface LanguageContextValue {
  lang: LanguageCode;
  setLang: (l: LanguageCode) => void;
  /**
   * Tłumaczy klucz na tekst w bieżącym języku (fallback: PL, potem sam klucz).
   * Obsługuje interpolację: t('key.weekOf', { current: 4, total: 8 }) podstawia za {current}/{total}.
   */
  t: (key: TranslationKey, params?: TParams) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export const LanguageProvider = ({ children }: { children: ReactNode }) => {
  const [lang, setLangState] = useState<LanguageCode>(() => {
    const initial = resolveInitialLanguage();
    // Słownik startowego języka wczytuje main.tsx przed renderem. Gdyby się nie
    // pobrał, lepszy inny wczytany język niż ekran pełen surowych kluczy.
    return locales[initial] ? initial : (firstLoadedLanguage() ?? initial);
  });

  // Ostatni wybór usera: dwa szybkie przełączenia nie mogą skończyć się
  // językiem, którego słownik po prostu pobrał się później.
  const requested = useRef<LanguageCode | null>(null);
  const setLang = useCallback((l: LanguageCode) => {
    requested.current = l;
    try { localStorage.setItem(STORAGE_KEY, l); } catch { /* ignore */ }
    if (locales[l]) {
      setLangState(l);
      return;
    }
    // Przełączamy dopiero po wczytaniu słownika (bez mignięcia kluczy). Przy
    // braku sieci zostaje dotychczasowy język; wybór jest zapisany i wejdzie
    // przy następnym starcie.
    loadLocale(l)
      .then(() => { if (requested.current === l) setLangState(l); })
      .catch(() => { /* jw. */ });
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const t = useCallback(
    (key: TranslationKey, params?: TParams) => translate(lang, key, params),
    [lang],
  );

  return (
    <LanguageContext.Provider value={{ lang, setLang, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useTranslation = (): LanguageContextValue => {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useTranslation must be used within LanguageProvider');
  return ctx;
};
