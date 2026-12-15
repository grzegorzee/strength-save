import { useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { useCurrentUser } from '@/contexts/UserContext';
import { addAppStateListener } from '@/lib/app-lifecycle';
import { reportClientError } from '@/lib/error-telemetry';
import {
  consumeResumeReloadMark,
  installFirestoreResumeProbe,
  probeUserDocFromCache,
} from '@/lib/firestore-resume-probe';

// Tylko natywnie: tam WKWebView/WebView zawiesza JS w tle i gubi IndexedDB.
// Raport o restarcie idzie dopiero po nim, bo martwy klient nie wyśle niczego.
export const FirestoreResumeProbe = () => {
  const { uid } = useCurrentUser();

  useEffect(() => {
    if (!uid || !Capacitor.isNativePlatform()) return;

    const mark = consumeResumeReloadMark();
    if (mark) {
      void reportClientError(uid, {
        code: 'firestore-resume-reload',
        phase: 'other',
        detail: `background ${Math.round(mark.backgroundMs / 1000)}s`,
      });
    }

    return installFirestoreResumeProbe({
      addAppStateListener,
      probe: () => probeUserDocFromCache(uid),
      reload: () => window.location.reload(),
    });
  }, [uid]);

  return null;
};
