import { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Download, Loader2, RefreshCw } from 'lucide-react';
import { useTranslation } from '@/contexts/LanguageContext';
import { getLiveUpdateController } from '@/lib/live-update';
import type { ManualCheckResult } from '@/lib/live-update-controller';
import { parseOtaBundleId } from '@/lib/live-update-version';

// Ręczne „Sprawdź aktualizacje” na dole Profilu (2026-12-02, prośba właściciela).
// Tylko natywnie: web aktualizuje się przez PWA/service worker. Przycisk niczego
// nie odblokowuje — pobiera ten sam podpisany pakiet tego samego kanału, który
// apka i tak wzięłaby przy najbliższym starcie; skraca tylko czekanie.
// Dwa kroki celowo: sprawdzenie + pobranie, potem jawne „Zainstaluj i uruchom
// ponownie” (przeładowanie apki nigdy nie dzieje się bez tapnięcia).

type Phase =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'result'; result: ManualCheckResult }
  | { kind: 'installing' };

export const ManualUpdateCheck = () => {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  if (!Capacitor.isNativePlatform()) return null;
  const controller = getLiveUpdateController();
  if (!controller) return null;

  const check = async () => {
    if (phase.kind === 'checking' || phase.kind === 'installing') return;
    setPhase({ kind: 'checking' });
    const result = await controller.checkForUpdate().catch((): ManualCheckResult => ({ status: 'error' }));
    if (mounted.current) setPhase({ kind: 'result', result });
  };

  const install = async () => {
    if (phase.kind !== 'result') return;
    const previous = phase.result;
    setPhase({ kind: 'installing' });
    const applied = await controller.applyUpdate().catch(() => 'error' as const);
    if (!mounted.current || applied === 'reloading') return;
    setPhase({
      kind: 'result',
      result: applied === 'training'
        ? { status: 'training', bundleId: previous.bundleId }
        : applied === 'none' ? { status: 'up-to-date' } : { status: 'error' },
    });
  };

  const busy = phase.kind === 'checking' || phase.kind === 'installing';
  const result = phase.kind === 'result' ? phase.result : null;
  const otaNumber = result?.bundleId ? parseOtaBundleId(result.bundleId)?.otaNumber : undefined;
  const readyText = otaNumber !== undefined
    ? t('liveUpdate.manual.ready', { n: otaNumber })
    : t('liveUpdate.manual.readyGeneric');
  const message = phase.kind === 'checking' ? t('liveUpdate.manual.checking')
    : phase.kind === 'installing' ? t('liveUpdate.manual.installing')
      : !result ? null
        : result.status === 'up-to-date' ? t('liveUpdate.manual.upToDate')
          : result.status === 'ready' ? readyText
            : result.status === 'training' ? t('liveUpdate.manual.training')
              : result.status === 'offline' ? t('liveUpdate.manual.offline')
                : t('liveUpdate.manual.error');

  const buttonClass = 'flex min-h-11 w-full touch-manipulation items-center justify-center gap-2 rounded-2xl px-4 text-sm font-medium transition-colors hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-60';

  return (
    <div data-testid="manual-update-check" className="space-y-2">
      {result?.status === 'ready' ? (
        <button
          type="button"
          onClick={() => { void install(); }}
          className={`${buttonClass} bg-primary text-primary-foreground`}
        >
          <Download className="h-4 w-4" aria-hidden="true" /> {t('liveUpdate.manual.install')}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => { void check(); }}
          disabled={busy}
          className={`${buttonClass} bg-surface-container text-foreground/80`}
        >
          {busy
            ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
          {t('liveUpdate.manual.check')}
        </button>
      )}
      {message && (
        <p role="status" aria-live="polite" className="text-center text-xs text-muted-foreground">
          {message}
        </p>
      )}
    </div>
  );
};
