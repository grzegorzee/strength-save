// Natywne dolne menu iOS (Liquid Glass, 2026-12-03). Czysta logika po stronie
// web: która zakładka jest aktywna, kiedy natywny pasek musi zniknąć (leży nad
// całą stroną, więc arkusz albo przewodnik zasłaniający menu z WebView chowa
// też jego) i jaki kolor przewodni dostaje.
import { describe, expect, it } from 'vitest';
import { hslTokenToRgb, isNavOccluded, NATIVE_TAB_ICONS, navCover } from '@/lib/native-tab-bar';
import { MOBILE_TABS, activeMobileTab } from '@/lib/main-navigation';

describe('natywne menu: aktywna zakładka', () => {
  it('„Dzisiaj" jest aktywne tylko na samym „/"', () => {
    expect(activeMobileTab('/')).toBe('today');
    expect(activeMobileTab('/day')).toBeNull();
  });

  it('pozostałe zakładki obejmują swoje podstrony', () => {
    expect(activeMobileTab('/plan')).toBe('plan');
    expect(activeMobileTab('/plan/edit')).toBe('plan');
    expect(activeMobileTab('/achievements')).toBe('progress');
    expect(activeMobileTab('/profile')).toBe('profile');
  });

  // 2026-12-04: Historia nie ma własnej zakładki, jest widokiem Postępów.
  it('Historia zaznacza Postępy', () => {
    expect(activeMobileTab('/history')).toBe('progress');
    expect(activeMobileTab('/history/2026-12-01')).toBe('progress');
  });

  it('trasa spoza zakładek nie zaznacza żadnej, a przycisk „Trening" nigdy nie jest zaznaczony', () => {
    expect(activeMobileTab('/workout/day-1')).toBeNull();
    expect(activeMobileTab('/exercises')).toBeNull();
    // Sam wspólny początek nazwy to nie podstrona.
    expect(activeMobileTab('/planner')).toBeNull();
    for (const path of ['/', '/plan', '/history', '/achievements', '/profile', '/workout/day-1']) {
      expect(activeMobileTab(path)).not.toBe('workout');
    }
  });

  it('każda pozycja menu ma ikonę w zasobach aplikacji', () => {
    expect(Object.keys(NATIVE_TAB_ICONS).sort()).toEqual(MOBILE_TABS.map((item) => item.id).sort());
  });
});

describe('natywne menu: zasłonięcie menu z WebView', () => {
  const makeNav = () => {
    const nav = document.createElement('nav');
    for (let index = 0; index < 5; index += 1) {
      const link = document.createElement('a');
      link.getBoundingClientRect = () => ({ left: index * 70, top: 760, width: 70, height: 60 }) as DOMRect;
      nav.appendChild(link);
    }
    nav.getBoundingClientRect = () => ({ left: 12, top: 760, width: 366, height: 64 }) as DOMRect;
    document.body.appendChild(nav);
    return nav;
  };

  it('nic nie leży nad menu: pasek natywny może być widoczny', () => {
    const nav = makeNav();
    expect(isNavOccluded(nav, (x) => nav.children[Math.floor(x / 70)])).toBe(false);
  });

  it('arkusz nad całym menu chowa pasek natywny', () => {
    const nav = makeNav();
    const sheet = document.createElement('div');
    expect(isNavOccluded(nav, () => sheet)).toBe(true);
  });

  it('wystarczy jedna zasłonięta zakładka (przewodnik podświetla pojedynczą pozycję)', () => {
    const nav = makeNav();
    const dim = document.createElement('div');
    expect(isNavOccluded(nav, (x) => (x < 70 ? nav.children[0] : dim))).toBe(true);
  });

  it('menu bez rozmiaru (układ z bocznym panelem) albo poza ekranem liczy się jako zasłonięte', () => {
    const nav = makeNav();
    expect(isNavOccluded(nav, () => null)).toBe(true);
    nav.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0 }) as DOMRect;
    expect(isNavOccluded(nav, (x) => nav.children[Math.floor(x / 70)])).toBe(true);
  });
});

// 2026-12-04: pod oknem dialogowym menu z WebView nie wraca. Ma inny kształt niż
// pasek natywny (wyższa tafla, większe koło „Trening"), więc przy zamykaniu okna
// migało przez klatkę, zanim pasek natywny wrócił. Przewodnik i każda inna
// nakładka dalej pokazują menu z WebView (przewodnik podświetla jego pozycje).
describe('natywne menu: co zasłania menu z WebView', () => {
  const makeNav = () => {
    const nav = document.createElement('nav');
    for (let index = 0; index < 5; index += 1) {
      const link = document.createElement('a');
      link.getBoundingClientRect = () => ({ left: index * 70, top: 760, width: 70, height: 60 }) as DOMRect;
      nav.appendChild(link);
    }
    nav.getBoundingClientRect = () => ({ left: 12, top: 760, width: 366, height: 64 }) as DOMRect;
    document.body.appendChild(nav);
    return nav;
  };
  const modalLayer = () => {
    const layer = document.createElement('div');
    layer.setAttribute('data-modal-layer', '');
    document.body.appendChild(layer);
    return layer;
  };

  it('nic nie leży nad menu', () => {
    const nav = makeNav();
    expect(navCover(nav, (x) => nav.children[Math.floor(x / 70)])).toBe('none');
  });

  it('przyciemnienie okna dialogowego albo sam arkusz nad menu to okno', () => {
    const nav = makeNav();
    const overlay = modalLayer();
    expect(navCover(nav, () => overlay)).toBe('modal');
    const button = document.createElement('button');
    modalLayer().appendChild(button);
    expect(navCover(nav, () => button)).toBe('modal');
    // Arkusz zasłania tylko część menu, reszta jest pod przyciemnieniem.
    expect(navCover(nav, (x) => (x < 140 ? button : overlay))).toBe('modal');
  });

  it('przewodnik, komunikat i każda nieznana nakładka to nie okno', () => {
    const nav = makeNav();
    const dim = document.createElement('div');
    expect(navCover(nav, () => dim)).toBe('other');
    expect(navCover(nav, (x) => (x < 70 ? nav.children[0] : dim))).toBe('other');
    // Okno i obca nakładka naraz: bezpieczniej pokazać menu z WebView.
    const overlay = modalLayer();
    expect(navCover(nav, (x) => (x < 70 ? dim : overlay))).toBe('other');
  });

  it('menu poza ekranem to nie okno', () => {
    const nav = makeNav();
    expect(navCover(nav, () => null)).toBe('other');
  });

  // Ekran ładowania trasy chowa cały układ strony razem z menu. Gdy układ wraca,
  // menu z WebView nie może mignąć przed paskiem natywnym.
  it('menu bez rozmiaru (ekran ładowania trasy, układ z bocznym panelem) jest schowane', () => {
    const nav = makeNav();
    nav.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0 }) as DOMRect;
    expect(navCover(nav, (x) => nav.children[Math.floor(x / 70)])).toBe('gone');
  });
});

describe('natywne menu: kolor przewodni', () => {
  it('zamienia token HSL motywu na RGB dla UIKit', () => {
    expect(hslTokenToRgb('0 0% 100%')).toEqual({ r: 255, g: 255, b: 255 });
    expect(hslTokenToRgb(' 120 100% 50% ')).toEqual({ r: 0, g: 255, b: 0 });
    expect(hslTokenToRgb('240 100% 50%')).toEqual({ r: 0, g: 0, b: 255 });
  });

  it('nieczytelny token nie zgaduje koloru', () => {
    expect(hslTokenToRgb('')).toBeNull();
    expect(hslTokenToRgb('#ccfc22')).toBeNull();
  });
});
