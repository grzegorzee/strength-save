import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Home, Calendar, Trophy, Library, History, ScrollText, ChevronLeft, ChevronRight, Dumbbell, LogOut, Settings, Shield, User, Ruler } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn, formatLocalDate } from '@/lib/utils';
import {
  MAIN_DESTINATIONS,
  MOBILE_TABS,
  activeMobileTab,
  type MainDestinationId,
  type MobileTabId,
} from '@/lib/main-navigation';
import { maskEmail, readEmailVisible } from '@/lib/mask-email';
import { useCurrentUser } from '@/contexts/UserContext';
import { useAuth } from '@/hooks/useAuth';
import { useTranslation } from '@/contexts/LanguageContext';
import { addAppStateListener } from '@/lib/app-lifecycle';
import { useNativeTabBar } from '@/hooks/useNativeTabBar';
import { workoutDraftDb } from '@/lib/workout-draft-db';
import { isOnOngoingWorkout } from '@/lib/workout-start-target';
import appIcon from '@/assets/app-icon.png';

interface AppNavigationProps {
  hideMobileNav?: boolean;
}

const MAIN_DESTINATION_ICONS = {
  today: Home,
  plan: Calendar,
  history: ScrollText,
  progress: Trophy,
  profile: User,
} satisfies Record<MainDestinationId, typeof Home>;

const mainNavItems = MAIN_DESTINATIONS.map((item) => ({
  id: item.id,
  to: item.path,
  icon: MAIN_DESTINATION_ICONS[item.id],
  labelKey: item.labelKey,
}));

// Dolne menu telefonu: cztery zakładki i przycisk „Trening” pośrodku (`to: null`).
const MOBILE_TAB_ICONS = {
  today: Home,
  plan: Calendar,
  workout: Dumbbell,
  progress: Trophy,
  profile: User,
} satisfies Record<MobileTabId, typeof Home>;

const mobileTabs = MOBILE_TABS.map((item) => ({
  id: item.id,
  to: item.path,
  icon: MOBILE_TAB_ICONS[item.id],
  labelKey: item.labelKey,
}));

const navItems = [
  ...mainNavItems,
  // Pozostałe — sidebar (desktop)
  { to: '/exercises', icon: Library, labelKey: 'nav.exercises' as const },
  { to: '/measurements', icon: Ruler, labelKey: 'nav.measurements' as const },
  { to: '/cycles', icon: History, labelKey: 'nav.cycles' as const },
];

// Boczne menu pogrupowane w sekcje (mniej przytłaczające niż płaska lista 9 pozycji).
const NAV_GROUPS = [
  { titleKey: 'nav.group.main' as const, paths: ['/', '/plan', '/history', '/exercises'] },
  { titleKey: 'nav.group.progress' as const, paths: ['/measurements', '/achievements', '/cycles'] },
  { titleKey: 'nav.group.account' as const, paths: ['/profile'] },
];

const STORAGE_KEY = 'sidebar-collapsed';

export const AppNavigation = ({ hideMobileNav = false }: AppNavigationProps) => {
  const navigate = useNavigate();
  const { uid, profile, avatarSrc, isAdmin } = useCurrentUser();
  const { logout } = useAuth();
  const { t } = useTranslation();

  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, String(collapsed));
    } catch {
      // ignore
    }
  }, [collapsed]);

  // Dolny pasek rośnie z systemową skalą tekstu (etykiety zawijają się na
  // 2 linie przy 200%), więc stała rezerwa w px pod sticky CTA prędzej czy
  // później pęka. Pasek publikuje swoją realną wysokość (wraz z odsunięciem
  // od dołu i 8 px przerwy) jako --mobile-nav-clearance.
  const mobileNavRef = useRef<HTMLElement | null>(null);
  // Koło przycisku „Trening” wystaje nad taflę; rezerwa pod sticky CTA liczy też ten kawałek.
  const workoutKnobRef = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const nav = mobileNavRef.current;
    const root = document.documentElement;
    if (!nav) {
      root.style.removeProperty('--mobile-nav-clearance');
      return;
    }
    let disposed = false;
    const update = () => {
      if (disposed) return;
      const rect = nav.getBoundingClientRect();
      if (rect.height <= 0) {
        // desktop-shell chowa pasek przez CSS — wracamy do fallbacku.
        root.style.removeProperty('--mobile-nav-clearance');
        return;
      }
      // Fixed bottom i rozmiar elementu są w tym samym układzie odniesienia.
      // innerHeight - rect.top miesza je po pan/resize visualViewport w WKWebView.
      // Klawiaturę obsługuje istniejący flow; nie dodajemy jej wysokości drugi raz.
      const bottom = Number.parseFloat(window.getComputedStyle(nav).bottom);
      const knob = workoutKnobRef.current?.getBoundingClientRect();
      const overhang = knob && knob.height > 0 ? Math.max(0, rect.top - knob.top) : 0;
      const clearance = Math.ceil(rect.height + overhang + (Number.isFinite(bottom) ? Math.max(0, bottom) : 0) + 8);
      root.style.setProperty('--mobile-nav-clearance', `${clearance}px`);
    };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(nav);
    const viewport = window.visualViewport;
    const fonts = document.fonts;
    const removeAppStateListener = addAppStateListener(isActive => { if (isActive) update(); });
    window.addEventListener('resize', update);
    window.addEventListener('pageshow', update);
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    fonts?.addEventListener('loadingdone', update);
    void fonts?.ready.then(update);
    return () => {
      disposed = true;
      observer?.disconnect();
      removeAppStateListener();
      window.removeEventListener('resize', update);
      window.removeEventListener('pageshow', update);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      fonts?.removeEventListener('loadingdone', update);
      root.style.removeProperty('--mobile-nav-clearance');
    };
  }, [hideMobileNav]);

  // iOS 26+: pasek rysuje system (prawdziwy Liquid Glass), a to menu zostaje pod
  // spodem jako rezerwa i wraca, gdy tylko pasek natywny musi zniknąć.
  const location = useLocation();
  // Prośba o start treningu przechodzi przez „/": dopóki „Dzisiaj" ją rozstrzyga,
  // menu pokazuje poprzedni ekran. Inaczej zaznaczenie przejeżdżało przez cały
  // pasek do „Dzisiaj", zanim trening się otworzył (zgłoszenie właściciela 2026-12-04).
  const startPending = (location.state as { startWorkout?: unknown } | null)?.startWorkout === true;
  const settledPathRef = useRef(location.pathname);
  if (!startPending) settledPathRef.current = location.pathname;
  const navPathname = settledPathRef.current;
  const activeTab = activeMobileTab(navPathname);
  // Środkowy przycisk nie liczy celu sam: prosi ekran „Dzisiaj” o to samo, co robi
  // jego główny przycisk (trwający trening, dzisiejsza albo najbliższa sesja).
  const startWorkout = () => {
    const openFromToday = () => navigate('/', { state: { startWorkout: true } });
    if (!uid || !location.pathname.startsWith('/workout/')) {
      openFromToday();
      return;
    }
    // Na ekranie treningu najpierw sprawdzamy, czy to nie jest właśnie trwająca
    // sesja: wtedy tap niczego nie przeładowuje.
    const { pathname, search } = location;
    workoutDraftDb.loadActiveDraft(uid).catch(() => null).then((draft) => {
      if (!isOnOngoingWorkout({ draft, pathname, search, todayISO: formatLocalDate(new Date()) })) openFromToday();
    });
  };
  const nativeTabItems = useMemo(() => mobileTabs.map((item) => ({ id: item.id, title: t(item.labelKey) })), [t]);
  const nativeTabBarShown = useNativeTabBar({
    navRef: mobileNavRef,
    items: nativeTabItems,
    pathname: navPathname,
    enabled: !hideMobileNav,
    onSelect: (id) => {
      const target = mobileTabs.find((item) => item.id === id);
      if (!target) return;
      if (target.to === null) startWorkout();
      else navigate(target.to);
    },
  });

  const displayName = profile?.displayName || t('dash.defaultName');
  const initials = displayName
    .split(' ')
    .map(n => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  // Pojedynczy link sidebara (z obsługą trybu zwiniętego = tooltip na desktopie).
  const renderLink = (item: typeof navItems[number]) => {
    const link = (
      <NavLink
        key={item.to}
        to={item.to}
        className={({ isActive }) => cn(
          "flex items-center gap-3 rounded-lg transition-all duration-200 text-sm font-medium",
          collapsed ? "desktop-shell:justify-center desktop-shell:px-0 desktop-shell:py-2.5 px-3 py-2.5" : "px-3 py-2.5",
          isActive
            ? "bg-primary/15 text-primary"
            : "text-muted-foreground hover:bg-muted hover:text-foreground"
        )}
      >
        <item.icon className="h-4.5 w-4.5 shrink-0" />
        <span className={cn(collapsed && "desktop-shell:hidden")}>{t(item.labelKey)}</span>
      </NavLink>
    );

    if (collapsed) {
      return (
        <Tooltip key={item.to}>
          <TooltipTrigger asChild className="hidden desktop-shell:flex">
            {link}
          </TooltipTrigger>
          <TooltipContent side="right" className="hidden desktop-shell:block">
            {t(item.labelKey)}
          </TooltipContent>
        </Tooltip>
      );
    }

    return link;
  };

  const sidebarBody = (
    <nav aria-label={t('nav.ariaMain')} className="h-full bg-sidebar">
        <div className="flex flex-col h-full pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
          {/* Logo + collapse toggle */}
          <div className="flex items-center justify-between h-16 px-5 border-b border-sidebar-border">
            {collapsed ? (
              <div className="hidden desktop-shell:flex items-center justify-center w-full">
                <img src={appIcon} alt="Strength Save" className="h-8 w-8 rounded-lg" />
              </div>
            ) : (
              <div className="flex items-center gap-2.5">
                <img src={appIcon} alt="" className="h-8 w-8 rounded-lg" />
                <span className="font-heading font-bold text-lg text-foreground">Strength Save</span>
              </div>
            )}
            {/* Mobile: full logo + close. Desktop collapsed: just SS icon shown above */}
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setCollapsed(prev => !prev)}
                className="hidden desktop-shell:flex h-8 w-8"
                aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
              >
                {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
              </Button>
            </div>
          </div>

          {/* Nav items — pogrupowane w sekcje */}
          <div className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
            {NAV_GROUPS.map((group) => (
              <div key={group.titleKey} className="space-y-1">
                {!collapsed && (
                  <p className="px-3 pb-1 text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                    {t(group.titleKey)}
                  </p>
                )}
                {group.paths.map((path) => {
                  const item = navItems.find((i) => i.to === path);
                  return item ? renderLink(item) : null;
                })}
              </div>
            ))}
          </div>

          {/* Bottom section — user dropdown */}
          <div className="px-3 pb-4">
            <div className="pt-3 border-t border-sidebar-border">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className={cn(
                    "flex items-center gap-3 w-full rounded-lg px-3 py-2 hover:bg-muted transition-colors cursor-pointer",
                    collapsed && "desktop-shell:justify-center desktop-shell:px-0"
                  )}>
                    {avatarSrc ? (
                      <img src={avatarSrc} alt={displayName} className="h-9 w-9 rounded-full shrink-0 object-cover" />
                    ) : (
                      <div className="h-9 w-9 rounded-full bg-gradient-to-br from-primary to-accent flex items-center justify-center text-white text-xs font-bold shrink-0">
                        {initials}
                      </div>
                    )}
                    <div className={cn("flex-1 min-w-0 text-left", collapsed && "desktop-shell:hidden")}>
                      <p className="text-sm font-medium text-foreground truncate">{displayName}</p>
                      <p className="text-[11px] text-muted-foreground">v{__APP_VERSION__}</p>
                    </div>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" className="w-52 mb-2">
                  <div className="px-2 py-1.5 border-b mb-1">
                    <p className="text-sm font-medium">{displayName}</p>
                    {profile?.email && (
                      // WP-G (X29): ta sama maska co w Profilu; toggle żyje tylko
                      // w Profilu, bez title z pełnym adresem (to obejście maski).
                      <p className="text-xs text-muted-foreground truncate">
                        {readEmailVisible() ? profile.email : maskEmail(profile.email)}
                      </p>
                    )}
                    <p className="text-[11px] text-muted-foreground mt-0.5">v{__APP_VERSION__}</p>
                  </div>
                  {/* X35b: /settings zniknęło — wszystkie ustawienia żyją w Profilu. */}
                  <DropdownMenuItem onClick={() => navigate('/profile')} className="cursor-pointer">
                    <Settings className="h-4 w-4 mr-2" />
                    {t('nav.profile')}
                  </DropdownMenuItem>
                  {isAdmin && (
                    <DropdownMenuItem onClick={() => navigate('/admin')} className="cursor-pointer">
                      <Shield className="h-4 w-4 mr-2" />
                      {t('nav.admin')}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={logout} className="cursor-pointer">
                    <LogOut className="h-4 w-4 mr-2" />
                    {t('nav.logout')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>
      </nav>
  );

  return (
    <>
      <aside
        className={cn(
          "hidden bg-sidebar border-r border-sidebar-border transition-all duration-300 desktop-shell:sticky desktop-shell:top-0 desktop-shell:block desktop-shell:h-[100dvh] desktop-shell:self-start",
          collapsed ? "desktop-shell:w-16" : "desktop-shell:w-64",
        )}
      >
        {sidebarBody}
      </aside>

      {/* Tło wypełniające dół ekranu pod floating navem — żeby treść nie prześwitywała w szczelinie nad home indicatorem.
          WP-F: gradient zamiast pełnego krycia — pełny kolor tylko przy samej krawędzi,
          wyżej treść prześwituje pod glassem paska (inaczej filler dusił efekt tafli). */}
      {!hideMobileNav && <div aria-hidden className="fixed inset-x-0 bottom-0 z-30 h-[calc(1.5rem+env(safe-area-inset-bottom))] bg-gradient-to-t from-background to-background/0 desktop-shell:hidden" />}

      {!hideMobileNav && (
        <nav
          ref={mobileNavRef}
          aria-label={t('nav.ariaMobile')}
          aria-hidden={nativeTabBarShown || undefined}
          // Bez pointer-events-none: niewidoczne menu musi dalej łapać „trafienie”,
          // bo po nim hook poznaje, czy coś je zasłania (dotyk i tak bierze pasek natywny).
          className={cn("kinetic-glass-bar fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-3 right-3 z-40 grid grid-cols-[repeat(5,minmax(min-content,1fr))] items-center rounded-3xl px-2 py-2 desktop-shell:hidden", nativeTabBarShown && "opacity-0")}
        >
          {/* 2026-12-03 (zgłoszenie właściciela: ikony w dolnym menu nierówno): pięć
              RÓWNYCH kolumn, więc ikony stoją w równych odstępach. Wcześniej
              (2026-09-29) szerokość szła z treści etykiety (56-80 px), bo równy
              podział łamał „PROGRESS" przy 320 px. minmax(min-content, 1fr) łączy
              oba wymagania: kolumny są równe, a rośnie tylko ta, której słowo się
              nie mieści (wąski ekran, powiększony tekst systemowy). */}
          {/* Przewodnik nowego konta: rozdział zakładek podświetla każdą (data-tour). */}
          {mobileTabs.map((item) => item.to === null ? (
            // 2026-12-04 (decyzja właściciela, makieta „środkowy przycisk Trening”):
            // przycisk akcji w miejscu dawnej zakładki Historia. Koło wystaje nad
            // taflę; -mt trzyma wysokość wiersza, więc etykiety stoją w jednej linii.
            <button
              key="mobile-workout"
              type="button"
              onClick={startWorkout}
              aria-label={t('nav.workoutAria')}
              className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-2xl py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              data-testid="nav-workout"
              data-tour="nav-workout"
              tabIndex={nativeTabBarShown ? -1 : undefined}
            >
              <span
                ref={workoutKnobRef}
                className="kinetic-primary-button -mt-[22px] flex h-[58px] w-[58px] items-center justify-center rounded-full shadow-[0_10px_26px_hsl(var(--primary)/0.3),0_0_0_6px_hsl(var(--background))]"
              >
                <item.icon className="h-6 w-6" />
              </span>
              <span className="mobile-nav-label max-w-full break-words text-center text-[11px] font-bold uppercase leading-tight tracking-wide text-foreground">
                {t(item.labelKey)}
              </span>
            </button>
          ) : (
            <Link
              key={`mobile-${item.to}`}
              className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-2xl py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              to={item.to}
              aria-current={activeTab === item.id ? 'page' : undefined}
              data-tour={`nav-${item.id}`}
              tabIndex={nativeTabBarShown ? -1 : undefined}
            >
              {/* Pigułka stałej szerokości tylko pod ikoną — każda pozycja podświetla się tak samo. */}
              <span className={cn(
                "flex h-9 w-full max-w-14 items-center justify-center rounded-full transition-colors",
                activeTab === item.id ? "bg-primary text-primary-foreground" : "text-muted-foreground"
              )}>
                <item.icon className="h-5 w-5" />
              </span>
              <span className={cn(
                "mobile-nav-label max-w-full break-words text-center text-[11px] font-bold uppercase leading-tight tracking-wide transition-colors",
                activeTab === item.id ? "text-foreground" : "text-muted-foreground"
              )}>
                {t(item.labelKey)}
              </span>
            </Link>
          ))}
        </nav>
      )}
    </>
  );
};
