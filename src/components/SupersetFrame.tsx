import type { ReactNode } from 'react';
import { Repeat } from 'lucide-react';
import { useTranslation } from '@/contexts/LanguageContext';
import type { TranslationKey } from '@/i18n';
import { cn } from '@/lib/utils';

const roundsKey = (count: number): TranslationKey => (
  count === 1
    ? 'superset.roundsOne'
    : (count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 10 || count % 100 >= 20))
      ? 'superset.roundsFew'
      : 'superset.roundsMany'
);

interface SupersetFrameProps {
  /** Litera superserii w dniu (A, B…). */
  letter: string;
  /** Liczba obwodów; `null`, gdy zapis serii jej nie podaje (np. AMRAP). */
  rounds: number | null;
  /** Prawa strona nagłówka: czas przerwy po obwodzie. */
  rest?: ReactNode;
  /** `workout`: szersza ramka pod karty treningu; `plan`: pod kafle edytora. */
  variant: 'plan' | 'workout';
  children: ReactNode;
}

/**
 * Ramka superserii (v3): przerywany obrys wokół ćwiczeń robionych ciągiem.
 * Wystaje poza kolumnę treści dokładnie o swój obrys i odstęp, więc karty w
 * środku mają tę samą szerokość co pojedyncze ćwiczenia obok.
 */
export const SupersetFrame = ({ letter, rounds, rest, variant, children }: SupersetFrameProps) => {
  const { t } = useTranslation();
  return (
    <section
      aria-label={t('superset.groupAria', { letter })}
      data-testid="superset-frame"
      className={cn(
        'flex flex-col border-[1.5px] border-dashed border-outline-variant',
        variant === 'plan'
          ? '-mx-[9px] gap-2 rounded-[26px] px-[7.5px] pb-2 pt-2.5'
          : '-mx-2.5 gap-2.5 rounded-[30px] px-[8.5px] py-2.5',
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 pt-0.5">
        <Repeat className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        <p className="eyebrow-mono min-w-0 flex-1 text-primary">
          {t('superset.label')}
          {/* Na wąskim ekranie łamie się przed liczbą, nie między „3" a „obwody". */}
          {rounds !== null && <>{' · '}<span className="whitespace-nowrap">{t(roundsKey(rounds), { n: rounds })}</span></>}
        </p>
        {rest}
      </div>
      {children}
    </section>
  );
};

/** Podpis między ćwiczeniami superserii: „bez przerwy". */
export const SupersetJoin = ({ children }: { children: ReactNode }) => (
  <p data-testid="superset-join" className="eyebrow-mono px-2 text-center text-muted-foreground">{children}</p>
);
