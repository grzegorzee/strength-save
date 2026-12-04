import { describe, expect, it } from 'vitest';
import { translate } from '@/i18n';
import {
  MAIN_DESTINATIONS,
  MOBILE_TABS,
  isMainDestinationPath,
} from '@/lib/main-navigation';

describe('centralny kontrakt głównej nawigacji', () => {
  it('ma dokładnie pięć stabilnych destynacji bez zmiany URL-i', () => {
    expect(MAIN_DESTINATIONS.map(({ id, path }) => ({ id, path }))).toEqual([
      { id: 'today', path: '/' },
      { id: 'plan', path: '/plan' },
      { id: 'history', path: '/history' },
      { id: 'progress', path: '/achievements' },
      { id: 'profile', path: '/profile' },
    ]);
  });

  it('daje pełne, jawne etykiety w obu językach', () => {
    expect(MAIN_DESTINATIONS.map((item) => translate('pl', item.labelKey))).toEqual([
      'Dzisiaj',
      'Plan',
      'Historia',
      'Postępy',
      'Profil',
    ]);
    expect(MAIN_DESTINATIONS.map((item) => translate('en', item.labelKey))).toEqual([
      'Today',
      'Plan',
      'History',
      'Progress',
      'Profile',
    ]);
  });

  it('rozpoznaje wyłącznie rooty pięciu głównych destynacji', () => {
    for (const { path } of MAIN_DESTINATIONS) {
      expect(isMainDestinationPath(path)).toBe(true);
    }
    expect(isMainDestinationPath('/profile')).toBe(true);
    expect(isMainDestinationPath('/exercises')).toBe(false);
    expect(isMainDestinationPath('/plan/edit')).toBe(false);
  });

  it('nazywa ekran startowy tak samo jak zakładkę Dzisiaj/Today', () => {
    expect(translate('pl', 'layout.title.dashboard')).toBe('Dzisiaj');
    expect(translate('en', 'layout.title.dashboard')).toBe('Today');
  });

  // 2026-12-04 (decyzja właściciela): dolne menu telefonu to cztery zakładki
  // i przycisk „Trening" pośrodku. Trasy zostają; Historia jest widokiem Postępów.
  it('dolne menu telefonu: cztery zakładki i przycisk akcji pośrodku', () => {
    expect(MOBILE_TABS.map(({ id, path }) => ({ id, path }))).toEqual([
      { id: 'today', path: '/' },
      { id: 'plan', path: '/plan' },
      { id: 'workout', path: null },
      { id: 'progress', path: '/achievements' },
      { id: 'profile', path: '/profile' },
    ]);
    expect(MOBILE_TABS.map((item) => translate('pl', item.labelKey))).toEqual(['Dzisiaj', 'Plan', 'Trening', 'Postępy', 'Profil']);
    expect(MOBILE_TABS.map((item) => translate('en', item.labelKey))).toEqual(['Today', 'Plan', 'Workout', 'Progress', 'Profile']);
    // Historia zostaje głównym ekranem (nagłówek aplikacji, boczne menu), choć nie ma zakładki.
    expect(isMainDestinationPath('/history')).toBe(true);
  });
});
