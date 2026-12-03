import { useState, useEffect, useMemo, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Check, ChevronRight, Timer, Flame } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@/contexts/LanguageContext';
import { localizeFocus } from '@/lib/plan-i18n';
import { FEATURE_FLAGS } from '@/lib/feature-flags';
import type { PreStartWarmupPlan, WarmupItem, WarmupPhase } from '@/lib/prestart-warmup';
import type { TranslationKey } from '@/i18n';

interface Props {
  focus: string;
  /** C-T2 + X37: plan pod PIERWSZE ćwiczenie dnia (tętno -> mobilność -> aktywacja).
   *  X38: tylko fazy; rampa i stretching poza dialogiem. */
  plan: PreStartWarmupPlan;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Odhaczone pozycje po nameKey (Z162): stan mieszka w drafcie sesji, nie w dialogu. */
  checked: ReadonlySet<string>;
  onToggle: (nameKey: string) => void;
}

const PHASES: WarmupPhase[] = ['pulse', 'mobility', 'activation'];
const PHASE_LABEL: Record<WarmupPhase, TranslationKey> = {
  pulse: 'warmup.v3.phasePulse',
  mobility: 'warmup.v3.phaseMobility',
  activation: 'warmup.v3.phaseActivation',
};

export const WarmupRoutineDialog = ({ focus, plan, open, onOpenChange, checked, onToggle }: Props) => {
  const { t, lang } = useTranslation();

  // Postęp liczony po pozycjach szablonu (stare klucze stretchingu/v2 w drafcie nie liczą się).
  const done = plan.items.filter((item) => checked.has(item.key)).length;
  const total = plan.items.length;
  const progress = total > 0 ? Math.round((done / total) * 100) : 0;
  // X37: aktywna pozycja = pierwsza nieodhaczona; "Dalej" ją odhacza.
  const active = useMemo(() => plan.items.find((item) => !checked.has(item.key)) ?? null, [plan.items, checked]);

  // X37: odliczanie pozycji czasowej TYLKO za flagą intervalTimers (default
  // OFF: setInterval milknie przy zgaszonym ekranie, dług Z10). Deadline
  // zamiast licznika tików, więc po powrocie z tła reszta jest prawdziwa.
  const [deadline, setDeadline] = useState<number | null>(null);
  const [remaining, setRemaining] = useState(0);
  const countdownEnabled = FEATURE_FLAGS.intervalTimers;

  useEffect(() => {
    if (deadline === null) return;
    const tick = () => setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [deadline]);

  useEffect(() => {
    if (deadline === null || remaining > 0 || !active || Date.now() < deadline) return;
    // Zero: pozycja zrobiona, przejście do następnej.
    setDeadline(null);
    onToggle(active.key);
  }, [deadline, remaining, active, onToggle]);

  const startCountdown = (durationSec: number) => {
    // remaining razem z deadline (jeden render), żeby efekt zera nie odpalił na starym 0.
    setRemaining(durationSec);
    setDeadline(Date.now() + durationSec * 1000);
  };

  useEffect(() => {
    if (!open) setDeadline(null);
  }, [open]);

  // Zmiana aktywnej pozycji (ręczne odhaczenie) przerywa odliczanie.
  const activeKey = active?.key ?? null;
  useEffect(() => { setDeadline(null); }, [activeKey]);

  // 2026-12-03 (zgłoszenie właściciela): lista sama podąża za aktywną pozycją.
  // Wcześniej „Dalej" przesuwało zaznaczenie w dół, a okno stało w miejscu, więc
  // po kilku tapnięciach aktywne ćwiczenie chowało się pod stopką. Stan zamiast
  // refa: treść dialogu montuje się w portalu dopiero po pierwszym renderze.
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const followedList = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!list || !activeKey) return;
    const row = list.querySelector<HTMLElement>('[data-active="true"]');
    if (!row) return;
    // Pierwsze ustawienie po otwarciu jest natychmiastowe (powrót do rozgrzewki
    // zaczyna od właściwego miejsca), kolejne płynne, żeby było widać ruch listy.
    const firstTime = followedList.current !== list;
    followedList.current = list;
    const reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const top = Math.max(0, row.offsetTop - (list.clientHeight - row.offsetHeight) / 2);
    if (typeof list.scrollTo === 'function') {
      list.scrollTo({ top, behavior: firstTime || reducedMotion ? 'auto' : 'smooth' });
    } else {
      list.scrollTop = top;
    }
  }, [list, activeKey]);

  const itemBadge = (item: WarmupItem): string => {
    if (typeof item.durationSec === 'number') return t('warmup.v3.seconds', { n: item.durationSec });
    return item.perSide
      ? t('warmup.v3.repsPerSide', { n: item.reps ?? 0 })
      : t('warmup.v3.reps', { n: item.reps ?? 0 });
  };

  const renderCheckItem = (nameKey: string, label: string, badge?: string, isActive = false) => (
    <button
      key={nameKey}
      type="button"
      role="checkbox"
      aria-checked={checked.has(nameKey)}
      data-testid="warmup-item"
      data-active={isActive ? 'true' : undefined}
      className={cn(
        'flex items-center gap-3 w-full p-3 rounded-lg transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        checked.has(nameKey)
          ? 'bg-fitness-success/10'
          : isActive ? 'bg-primary/[0.08] ring-1 ring-primary/70' : 'bg-muted/30 hover:bg-muted/50',
      )}
      onClick={() => onToggle(nameKey)}
    >
      <div className={cn(
        'h-6 w-6 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors',
        checked.has(nameKey) ? 'border-fitness-success bg-fitness-success/15' : isActive ? 'border-primary' : 'border-muted-foreground',
      )}>
        {checked.has(nameKey) && <Check className="h-4 w-4 text-fitness-success" />}
      </div>
      <span data-testid="warmup-item-content" className="flex min-w-0 flex-1 flex-col gap-1">
        <span className={cn('text-sm leading-snug', checked.has(nameKey) && 'line-through text-muted-foreground')}>{label}</span>
        {badge && (
          <Badge
            variant="outline"
            data-testid="warmup-item-dose"
            className="h-6 max-w-full self-start whitespace-normal px-2 text-[11px] leading-tight tabular-nums"
          >
            {badge}
          </Badge>
        )}
      </span>
    </button>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // Kolumna: góra (tytuł, postęp, opis aktywnej pozycji) i stopka stoją w
        // miejscu, przewija się tylko lista. Na niskich ekranach zostaje wyższy
        // limit bazowy dialogu (pełna wysokość minus bezpieczne marginesy).
        className="flex max-w-md flex-col gap-0 overflow-hidden p-0 [@media(min-height:700px)]:max-h-[85vh]"
        // Na siłowni telefon jest obsługiwany jedną ręką. Tap obok nie może po
        // cichu schować trwającej rozgrzewki; wyjście pozostaje jawne przez X
        // albo zawsze widoczny przycisk „Zakończ”.
        onInteractOutside={(event) => event.preventDefault()}
      >
        {/* Góra kurczy się (i przewija) dopiero wtedy, gdy na bardzo niskim ekranie
            zabrakłoby miejsca na choć jedną pozycję listy: lista ma dużo większy
            współczynnik kurczenia, więc to ona oddaje miejsce pierwsza. */}
        <div className="min-h-0 shrink space-y-4 overflow-y-auto border-b border-border/50 px-6 pb-4 pt-6">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Flame className="h-5 w-5 text-orange-500" />
            {t('comp.warmup.title')}
          </DialogTitle>
          <DialogDescription>
            {t('comp.warmup.progress', { focus: localizeFocus(focus, lang), done, total })}
          </DialogDescription>
        </DialogHeader>

        <Progress value={progress} className="h-2" />

        {active && (
          <div
            className="rounded-lg border border-primary/30 bg-primary/[0.06] p-3"
            data-testid="warmup-active-instruction"
          >
            <p className="text-sm font-medium">{t(active.key)}</p>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              {t(active.instructionKey)}
            </p>
          </div>
        )}

        {/* Odliczanie aktywnej pozycji czasowej (za flagą intervalTimers). */}
        {countdownEnabled && deadline !== null && (
          <div className="flex items-center justify-center gap-3 py-3 bg-muted/30 rounded-lg" data-testid="warmup-countdown">
            <Timer className="h-5 w-5 text-primary animate-pulse" />
            <span className="text-2xl font-bold tabular-nums">{remaining}s</span>
            <Button size="sm" variant="ghost" onClick={() => setDeadline(null)}>{t('comp.warmup.stop')}</Button>
          </div>
        )}
        </div>

        {/* Szablon: tętno -> mobilność -> aktywacja (X37). */}
        <div
          ref={setList}
          data-testid="warmup-list"
          className="relative min-h-[7rem] shrink-[999] space-y-4 overflow-y-auto overscroll-contain px-6 py-4"
        >
        {PHASES.map((phase) => {
          const items = plan.items.filter((item) => item.phase === phase);
          if (items.length === 0) return null;
          return (
            <div className="space-y-1" key={phase} data-testid={`warmup-phase-${phase}`}>
              <h4 className="text-sm font-medium text-muted-foreground mb-2">{t(PHASE_LABEL[phase])}</h4>
              {items.map((item) => renderCheckItem(item.key, t(item.key), itemBadge(item), active?.key === item.key))}
            </div>
          );
        })}

        </div>

        {/* X38: bez sekcji rampy (chip "Rozgrzewka" w karcie ćwiczenia) i bez stretchingu. */}

        {/* Jawne wyjście z rozgrzewki (zgłoszenie 2026-08-13: sam X nie wystarcza).
            Stopka poza przewijaną listą: zawsze widoczna. X37: "Dalej"
            odhacza aktywną pozycję; przy pozycji czasowej z włączoną flagą
            najpierw odliczanie. */}
        <div className="flex shrink-0 flex-col gap-2 border-t border-border/50 p-4">
          {active && countdownEnabled && deadline === null && typeof active.durationSec === 'number' && (
            <Button
              variant="outline"
              className="w-full"
              data-testid="warmup-countdown-start"
              onClick={() => startCountdown(active.durationSec ?? 0)}
            >
              <Timer className="h-4 w-4 mr-2" /> {t('warmup.v3.startCountdown', { n: active.durationSec })}
            </Button>
          )}
          {active ? (
            <Button className="w-full" data-testid="warmup-next" onClick={() => onToggle(active.key)}>
              {t('warmup.v3.next')}
              <ChevronRight className="h-4 w-4 ml-2" />
            </Button>
          ) : (
            <p className="text-center text-sm text-fitness-success">{t('warmup.v3.allDone')}</p>
          )}
          <Button variant={active ? 'outline' : 'default'} className="w-full" data-testid="warmup-finish" onClick={() => onOpenChange(false)}>
            <Check className="h-4 w-4 mr-2" />
            {t('comp.warmup.finish')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
