import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { MOBILE_TABS, activeMobileTab, type MobileTabId } from '@/lib/main-navigation';
import {
  getNativeTabBar,
  hslTokenToRgb,
  navCover,
  NATIVE_TAB_ICONS,
  nativeTabBarSupport,
} from '@/lib/native-tab-bar';

interface UseNativeTabBarOptions {
  /** Menu z WebView: zostaje w DOM jako rezerwa i jako wzorzec „czy coś je zasłania". */
  navRef: RefObject<HTMLElement | null>;
  items: ReadonlyArray<{ id: MobileTabId; title: string }>;
  pathname: string;
  onSelect: (id: MobileTabId) => void;
  /** `false`, gdy ekran nie rysuje menu wcale (wtedy pasek natywny też znika). */
  enabled?: boolean;
}

const ignore = () => undefined;

// Podpowiedź na następny start: telefon, który już pokazał pasek natywny, nie
// rysuje menu z WebView w pierwszych klatkach (inaczej mignęłoby przed podmianą).
const HINT_KEY = 'ss-native-tab-bar';
const PENDING_LIMIT_MS = 1500;

const readHint = (): boolean => {
  try {
    return localStorage.getItem(HINT_KEY) === '1';
  } catch {
    return false;
  }
};

const writeHint = (present: boolean): void => {
  try {
    if (present) localStorage.setItem(HINT_KEY, '1');
    else localStorage.removeItem(HINT_KEY);
  } catch {
    // pamięć niedostępna: najwyżej menu mignie przy starcie
  }
};

const readLook = () => {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  return {
    dark: !root.classList.contains('light'),
    tint: hslTokenToRgb(style.getPropertyValue('--primary')),
    onTint: hslTokenToRgb(style.getPropertyValue('--primary-foreground')),
  };
};

const isTabId = (id: string): id is MobileTabId => MOBILE_TABS.some((tab) => tab.id === id);
const isActionTab = (id: MobileTabId): boolean => MOBILE_TABS.some((tab) => tab.id === id && tab.path === null);

/**
 * Natywne dolne menu iOS 26 (Liquid Glass). Zwraca `true`, gdy menu z WebView
 * ma być niewidoczne: na ekranie jest pasek natywny (albo za chwilę będzie,
 * patrz podpowiedź startu) albo pasek natywny schował się pod oknem dialogowym
 * lub ekranem ładowania trasy. W każdej innej chwili (brak wsparcia, błąd,
 * przewodnik albo inna nakładka nad menu) zwraca `false` i użytkownik widzi
 * menu z WebView dokładnie jak dotąd.
 */
export const useNativeTabBar = ({ navRef, items, pathname, onSelect, enabled = true }: UseNativeTabBarOptions): boolean => {
  const [supported, setSupported] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [shown, setShown] = useState(false);
  // Pasek natywny znika, ale menu z WebView nie wraca: nad menu jest okno
  // dialogowe albo ekran ładowania trasy schował menu razem z układem strony.
  // Menu z WebView ma inny kształt (wyższa tafla, większe koło „Trening") i przy
  // powrocie migało przez klatkę przed paskiem natywnym.
  const [fallbackHidden, setFallbackHidden] = useState(false);
  // Start z podpowiedzią: menu z WebView czeka w ukryciu, aż pasek natywny się
  // rozstrzygnie. Każda droga, na której pasek nie przychodzi, kończy czekanie.
  const [pending, setPending] = useState(readHint);

  const selectedId = activeMobileTab(pathname);
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const recheckRef = useRef<(() => void) | null>(null);
  const resetRef = useRef<(() => void) | null>(null);

  const itemsKey = JSON.stringify(items.map((item) => [item.id, item.title]));
  const nativeItems = useMemo(() => items.map((item) => ({
    id: item.id,
    title: item.title,
    icon: NATIVE_TAB_ICONS[item.id],
    ...(isActionTab(item.id) ? { prominent: true } : {}),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- treść listy, nie jej tożsamość
  })), [itemsKey]);

  useEffect(() => {
    let alive = true;
    void nativeTabBarSupport().then((ok) => {
      if (!alive) return;
      setSupported(ok);
      if (!ok) {
        writeHint(false);
        setPending(false);
      }
    });
    const limit = window.setTimeout(() => setPending(false), PENDING_LIMIT_MS);
    return () => {
      alive = false;
      window.clearTimeout(limit);
    };
  }, []);

  // Wygląd paska: zakładki, język, motyw i kolor przewodni.
  useEffect(() => {
    if (!supported) return undefined;
    let alive = true;
    let lastLook = '';
    const configure = (force: boolean) => {
      const look = readLook();
      const lookKey = JSON.stringify(look);
      if (!force && lookKey === lastLook) return;
      lastLook = lookKey;
      getNativeTabBar().configure({ items: nativeItems, selectedId: selectedRef.current, ...look })
        .then(() => { if (alive) setConfigured(true); })
        .catch(() => {
          if (!alive) return;
          setConfigured(false);
          setPending(false);
        });
    };
    configure(true);
    // Motyw siedzi w klasie i data-theme na <html>, kolor przewodni w jego stylu.
    const observer = new MutationObserver(() => configure(false));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [supported, nativeItems]);

  useEffect(() => {
    if (!configured) return;
    getNativeTabBar().setSelected({ id: selectedId }).catch(ignore);
  }, [configured, selectedId]);

  useEffect(() => {
    if (!supported) return undefined;
    let disposed = false;
    const handles: Array<{ remove: () => Promise<void> | void }> = [];
    const keep = (created: { remove: () => Promise<void> | void }) => {
      if (disposed) void created.remove();
      else handles.push(created);
    };
    getNativeTabBar().addListener('select', (event) => {
      if (!isTabId(event.id)) return;
      onSelectRef.current(event.id);
      // Przycisk akcji nie jest zakładką: zaznaczenie zostaje przy bieżącym ekranie
      // (gdy akcja zmieni trasę, zaznaczenie pójdzie za nią jak zwykle).
      if (isActionTab(event.id)) getNativeTabBar().setSelected({ id: selectedRef.current }).catch(ignore);
    }).then(keep).catch(ignore);
    // Natywna strona chowa pasek, gdy WebView zaczyna ładować nową stronę. Jeśli
    // ta strona jednak została (pobieranie pliku, anulowane przejście), pasek wraca.
    getNativeTabBar().addListener('reset', () => resetRef.current?.()).then(keep).catch(ignore);
    return () => {
      disposed = true;
      handles.forEach((created) => { void created.remove(); });
    };
  }, [supported]);

  // Widoczność: pasek natywny leży nad całą stroną, więc znika, gdy cokolwiek
  // zasłania menu z WebView. Portale Radix (arkusze, dialogi) dochodzą jako
  // dzieci <body>; nakładki rysowane w miejscu łapie start animacji i rzadki zegar.
  useEffect(() => {
    const nav = navRef.current;
    if (!configured || !enabled || !nav) return undefined;
    let visible: boolean | null = null;
    let frame = 0;
    const apply = () => {
      frame = 0;
      const cover = navCover(nav);
      const next = cover === 'none';
      setFallbackHidden(cover === 'modal' || cover === 'gone');
      if (next === visible) return;
      // Pierwsze pokazanie bez animacji: menu z WebView znika w tej samej chwili.
      const first = visible === null;
      visible = next;
      setShown(next);
      setPending(false);
      if (next) writeHint(true);
      if (first && !next) return;
      getNativeTabBar().setVisible({ visible: next, animated: !first }).catch(ignore);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(apply);
    };
    apply();
    recheckRef.current = schedule;
    resetRef.current = () => {
      visible = null;
      apply();
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true });
    const timer = window.setInterval(schedule, 400);
    document.addEventListener('animationstart', schedule, true);
    document.addEventListener('transitionrun', schedule, true);
    window.addEventListener('resize', schedule);
    return () => {
      recheckRef.current = null;
      resetRef.current = null;
      observer.disconnect();
      window.clearInterval(timer);
      if (frame) window.cancelAnimationFrame(frame);
      document.removeEventListener('animationstart', schedule, true);
      document.removeEventListener('transitionrun', schedule, true);
      window.removeEventListener('resize', schedule);
      setShown(false);
      setFallbackHidden(false);
      getNativeTabBar().setVisible({ visible: false, animated: false }).catch(ignore);
    };
  }, [configured, enabled, navRef]);

  // Każda zmiana trasy może odsłonić albo zasłonić menu (pełnoekranowe widoki).
  useEffect(() => {
    recheckRef.current?.();
  }, [pathname]);

  return enabled && (shown || pending || fallbackHidden);
};
