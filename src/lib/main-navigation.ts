import type { TranslationKey } from '@/i18n';

export const MAIN_DESTINATIONS = [
  { id: 'today', path: '/', labelKey: 'nav.today' },
  { id: 'plan', path: '/plan', labelKey: 'nav.plan' },
  { id: 'history', path: '/history', labelKey: 'nav.history' },
  { id: 'progress', path: '/achievements', labelKey: 'nav.progress' },
  { id: 'profile', path: '/profile', labelKey: 'nav.profile' },
] as const satisfies ReadonlyArray<{
  id: string;
  path: string;
  labelKey: TranslationKey;
}>;

export type MainDestinationId = (typeof MAIN_DESTINATIONS)[number]['id'];

// Dolne menu telefonu (decyzja właściciela 2026-12-04, makieta „środkowy przycisk
// Trening”): cztery zakładki i przycisk akcji pośrodku. Historia nie ma już
// własnej zakładki: jest widokiem Postępów (`alsoActive`), a jej trasa zostaje.
// Boczne menu na dużym ekranie dalej korzysta z MAIN_DESTINATIONS.
export const MOBILE_TABS = [
  { id: 'today', path: '/', labelKey: 'nav.today' },
  { id: 'plan', path: '/plan', labelKey: 'nav.plan' },
  { id: 'workout', path: null, labelKey: 'nav.workout' },
  { id: 'progress', path: '/achievements', labelKey: 'nav.progress', alsoActive: ['/history'] },
  { id: 'profile', path: '/profile', labelKey: 'nav.profile' },
] as const satisfies ReadonlyArray<{
  id: string;
  /** `null` = przycisk akcji (start treningu), nie zakładka. */
  path: string | null;
  labelKey: TranslationKey;
  alsoActive?: readonly string[];
}>;

export type MobileTabId = (typeof MOBILE_TABS)[number]['id'];

const underPath = (pathname: string, path: string): boolean =>
  path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(`${path}/`);

/** Zakładka dolnego menu aktywna dla trasy; przycisk akcji nigdy nie jest aktywny. */
export const activeMobileTab = (pathname: string): MobileTabId | null => {
  for (const tab of MOBILE_TABS) {
    if (tab.path === null) continue;
    const extra: readonly string[] = 'alsoActive' in tab ? tab.alsoActive : [];
    if ([tab.path, ...extra].some((path) => underPath(pathname, path))) return tab.id;
  }
  return null;
};

export const MAIN_DESTINATION_PATHS: ReadonlySet<string> = new Set(
  MAIN_DESTINATIONS.map((item) => item.path),
);

// Analytics zachowuje dotychczasowy chrome głównego ekranu i deep link,
// choć nie zajmuje miejsca w pięcioelementowym bottom navie.
export const APP_CHROME_ROOT_PATHS: ReadonlySet<string> = new Set([
  ...MAIN_DESTINATION_PATHS,
  '/analytics',
]);

export const isMainDestinationPath = (path: string): boolean =>
  MAIN_DESTINATION_PATHS.has(path);
