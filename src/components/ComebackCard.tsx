import { useState } from 'react';
import { Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useTranslation } from '@/contexts/LanguageContext';
import type { TranslationKey } from '@/i18n';
import { cn } from '@/lib/utils';

// Ekran powrotu na „Dzisiaj" (v3): powitanie po co najmniej tygodniu przerwy.
// Ton bez pretensji. Powód jest opcjonalny i nigdzie się nie zapisuje: służy
// tylko do podpowiedzenia pasującej zmiany (urlop, tryb lżejszy, inny plan).

const COMEBACK_REASONS = ['time', 'illness', 'travel', 'injury', 'tooHard'] as const;
type ComebackReason = (typeof COMEBACK_REASONS)[number];
export type ComebackFollowUp = 'changePlan' | 'reducedMode' | 'vacation';

const REASON_LABEL: Record<ComebackReason, TranslationKey> = {
  time: 'comeback.reason.time',
  illness: 'comeback.reason.illness',
  travel: 'comeback.reason.travel',
  injury: 'comeback.reason.injury',
  tooHard: 'comeback.reason.tooHard',
};

const REASON_FOLLOW_UP: Record<ComebackReason, { action: ComebackFollowUp; label: TranslationKey }> = {
  time: { action: 'changePlan', label: 'comeback.follow.fewerDays' },
  illness: { action: 'reducedMode', label: 'comeback.follow.reducedMode' },
  travel: { action: 'vacation', label: 'comeback.follow.vacation' },
  injury: { action: 'reducedMode', label: 'comeback.follow.reducedMode' },
  tooHard: { action: 'changePlan', label: 'comeback.follow.changePlan' },
};

interface ComebackCardProps {
  daysAway: number;
  /** Dzień najbliższej sesji (np. „Piątek"); brak = sam przycisk „Zacznij lżej". */
  nextDayLabel: string | null;
  busy?: boolean;
  onStartLighter: () => void;
  onKeepPlan: () => void;
  onFollowUp: (action: ComebackFollowUp) => void;
}

export const ComebackCard = ({ daysAway, nextDayLabel, busy = false, onStartLighter, onKeepPlan, onFollowUp }: ComebackCardProps) => {
  const { t } = useTranslation();
  const [reason, setReason] = useState<ComebackReason | null>(null);
  const followUp = reason ? REASON_FOLLOW_UP[reason] : null;

  return (
    <div className="space-y-3" data-testid="comeback-card">
      <Card>
        <CardContent className="space-y-3 p-4">
          <p className="eyebrow-mono text-primary">{t('comeback.eyebrow', { n: daysAway })}</p>
          <h2 className="font-heading text-xl font-semibold leading-snug">{t('comeback.title')}</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">{t('comeback.body')}</p>
          <Button
            type="button"
            className="h-auto min-h-12 w-full whitespace-normal py-3"
            disabled={busy}
            data-testid="comeback-start-lighter"
            onClick={onStartLighter}
          >
            <Play aria-hidden />
            {nextDayLabel ? t('comeback.startLighterDay', { day: nextDayLabel }) : t('comeback.startLighter')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="h-auto min-h-11 w-full whitespace-normal text-muted-foreground"
            data-testid="comeback-keep-plan"
            onClick={onKeepPlan}
          >
            {t('comeback.keepPlan')}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="space-y-1">
            <h3 className="font-heading text-base font-semibold">{t('comeback.reasonTitle')}</h3>
            <p className="text-sm text-muted-foreground">{t('comeback.reasonDesc')}</p>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('comeback.reasonTitle')}>
            {COMEBACK_REASONS.map((key) => (
              <Button
                key={key}
                type="button"
                variant="outline"
                aria-pressed={reason === key}
                data-testid={`comeback-reason-${key}`}
                className={cn(
                  'eyebrow-mono h-11 rounded-full px-4',
                  reason === key && 'border-primary bg-primary/15 text-primary hover:bg-primary/15 hover:text-primary',
                )}
                onClick={() => setReason((current) => (current === key ? null : key))}
              >
                {t(REASON_LABEL[key])}
              </Button>
            ))}
          </div>
          {followUp && (
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 w-full whitespace-normal"
              data-testid="comeback-follow-up"
              onClick={() => onFollowUp(followUp.action)}
            >
              {t(followUp.label)}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            className="h-auto min-h-11 w-full whitespace-normal text-muted-foreground"
            data-testid="comeback-vacation"
            onClick={() => onFollowUp('vacation')}
          >
            {t('comeback.vacationLink')}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
};
