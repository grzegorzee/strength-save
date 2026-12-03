// Natywne dolne menu iOS (Liquid Glass, 2026-12-03). Czysta logika po stronie
// web: która zakładka jest aktywna, kiedy natywny pasek musi zniknąć (leży nad
// całą stroną, więc arkusz albo przewodnik zasłaniający menu z WebView chowa
// też jego) i jaki kolor przewodni dostaje.
import { describe, expect, it } from 'vitest';
import { activeDestinationId, hslTokenToRgb, isNavOccluded, NATIVE_TAB_ICONS } from '@/lib/native-tab-bar';
import { MAIN_DESTINATIONS } from '@/lib/main-navigation';

describe('natywne menu: aktywna zakładka', () => {
  it('„Dzisiaj" jest aktywne tylko na samym „/"', () => {
    expect(activeDestinationId('/')).toBe('today');
    expect(activeDestinationId('/day')).toBeNull();
  });

  it('pozostałe zakładki obejmują swoje podstrony', () => {
    expect(activeDestinationId('/plan')).toBe('plan');
    expect(activeDestinationId('/plan/edit')).toBe('plan');
    expect(activeDestinationId('/history')).toBe('history');
    expect(activeDestinationId('/achievements')).toBe('progress');
    expect(activeDestinationId('/profile')).toBe('profile');
  });

  it('trasa spoza pięciu zakładek nie zaznacza żadnej', () => {
    expect(activeDestinationId('/workout/day-1')).toBeNull();
    expect(activeDestinationId('/exercises')).toBeNull();
    // Sam wspólny początek nazwy to nie podstrona.
    expect(activeDestinationId('/planner')).toBeNull();
  });

  it('każda zakładka ma ikonę w zasobach aplikacji', () => {
    expect(Object.keys(NATIVE_TAB_ICONS).sort()).toEqual(MAIN_DESTINATIONS.map((item) => item.id).sort());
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
