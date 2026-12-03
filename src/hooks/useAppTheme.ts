import { useSyncExternalStore } from 'react';
import { getActiveAppTheme, subscribeAppTheme, type AppTheme } from '@/lib/app-theme';

/** Aktywny motyw aplikacji; komponent odświeża się przy każdej zmianie. */
export const useAppTheme = (): AppTheme =>
  useSyncExternalStore(subscribeAppTheme, getActiveAppTheme, getActiveAppTheme);
