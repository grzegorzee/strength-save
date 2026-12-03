import type { KeyboardEvent } from 'react';
import { APP_THEMES, type AppThemeId } from '@/lib/app-theme';
import { useTranslation } from '@/contexts/LanguageContext';
import { cn } from '@/lib/utils';

interface ThemeTilesProps {
  value: AppThemeId;
  onChange: (id: AppThemeId) => void;
}

// Strzałki przenoszą wybór jak w natywnej grupie radio (ten sam wzorzec co
// kolory przewodnie pod spodem).
const moveWithArrows = (event: KeyboardEvent<HTMLButtonElement>) => {
  if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const radios = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? []);
  if (!radios.length) return;
  const current = radios.indexOf(event.currentTarget);
  const next = event.key === 'Home'
    ? 0
    : event.key === 'End'
      ? radios.length - 1
      : (current + (event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1) + radios.length) % radios.length;
  radios[next]?.focus();
  radios[next]?.click();
};

/**
 * Wybór motywu (tło i karty). Podgląd na kaflu rysują prawdziwe tokeny motywu:
 * kafel ma własny `data-theme`, więc pokazuje dokładnie te kolory, które wejdą
 * po tapnięciu, razem z aktualnym kolorem przewodnim usera.
 */
export const ThemeTiles = ({ value, onChange }: ThemeTilesProps) => {
  const { t } = useTranslation();
  return (
    <div
      role="radiogroup"
      aria-label={t('profile.appearance.theme')}
      data-testid="theme-tiles"
      className="grid grid-cols-3 gap-2 [@media(min-width:360px)]:grid-cols-5"
    >
      {APP_THEMES.map((theme) => {
        const selected = value === theme.id;
        return (
          <button
            key={theme.id}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            data-testid={`theme-${theme.id}`}
            onClick={() => onChange(theme.id)}
            onKeyDown={moveWithArrows}
            className="group flex min-w-0 touch-manipulation flex-col items-center gap-1.5 rounded-xl pb-0.5 transition-transform active:scale-95 focus-visible:outline-none"
          >
            <span
              aria-hidden="true"
              data-theme={theme.id}
              className={cn(
                theme.light ? 'light' : 'dark',
                'flex h-14 w-full flex-col justify-between rounded-xl border border-border bg-background p-2',
                'group-focus-visible:ring-2 group-focus-visible:ring-ring',
                selected && 'ring-2 ring-ring',
              )}
            >
              <span className="h-1.5 w-3/5 rounded-full bg-surface-highest" />
              <span className="h-2.5 w-full rounded bg-card" />
              <span className="h-2 w-full rounded-full bg-primary" />
            </span>
            <span className={cn('w-full truncate text-center text-xs', selected ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
              {t(`theme.${theme.id}`)}
            </span>
          </button>
        );
      })}
    </div>
  );
};
