import { SlidersHorizontal, X } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { toggleButtonClasses } from '@/components/ui/chip-button';
import { EQUIPMENT_KEYS, MOVEMENT_KEYS } from '@/data/exerciseLibrary';
import { localizeCategory } from '@/data/exercise-i18n';
import { useTranslation } from '@/contexts/LanguageContext';
import {
  EXERCISE_CATEGORY_KEYS, type ExerciseFilterTab as FilterTab, type ExerciseFiltersState,
} from '@/hooks/useExerciseFilters';
import type { TranslationKey } from '@/i18n';
import { cn } from '@/lib/utils';

// Filtry ćwiczeń (mięśnie, sprzęt, ruch): jeden przycisk, jedne kafle i jeden arkusz
// dla okna wyboru ćwiczeń i dla Bazy ćwiczeń. Stan: src/hooks/useExerciseFilters.ts.

/** Przedrostek data-testid: okno wyboru i Baza ćwiczeń mają własne identyfikatory. */
type FilterScope = 'picker' | 'library';

// Kafel filtra = ten sam wzór co dotychczasowa siatka partii (X35a WP-A).
const filterTileClasses = (on: boolean) => cn(
  'flex min-h-[38px] touch-manipulation select-none items-center justify-center rounded-xl px-1.5 py-1.5 text-center text-[11px] font-bold uppercase leading-tight tracking-wide transition-colors',
  toggleButtonClasses(on),
  on ? 'bg-primary text-primary-foreground' : 'bg-surface-highest text-muted-foreground',
);

/** Przycisk „Filtry" z licznikiem aktywnych filtrów. */
export const ExerciseFiltersButton = ({ filters, scope }: { filters: ExerciseFiltersState; scope: FilterScope }) => {
  const { t } = useTranslation();
  return (
    // Licznik w osobnym spanie: plakietka wystaje poza przycisk, a nie może
    // powiększać jego pola dotyku ani zasłaniać ikony.
    <span className="relative shrink-0">
      <button
        type="button"
        data-testid={`${scope}-filters-button`}
        aria-label={t('picker.filters')}
        aria-haspopup="dialog"
        className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface-highest text-foreground transition-colors hover:bg-surface-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => filters.setOpen(true)}
      >
        <SlidersHorizontal className="h-5 w-5" />
      </button>
      {filters.active.length > 0 && (
        <span
          data-testid={`${scope}-filters-count`}
          className="pointer-events-none absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold leading-none text-primary-foreground"
        >
          {filters.active.length}
        </span>
      )}
    </span>
  );
};

/** Aktywne filtry jako kafle do zdjęcia jednym tapnięciem; bez filtrów nic nie rysuje. */
export const ActiveExerciseFilters = ({ filters, scope }: { filters: ExerciseFiltersState; scope: FilterScope }) => {
  const { t } = useTranslation();
  if (filters.active.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5" data-testid={`${scope}-active-filters`}>
      {filters.active.map((filter) => (
        <button
          key={filter.id}
          type="button"
          aria-label={t('picker.removeFilter', { name: filter.label })}
          onClick={filter.remove}
          className={cn(filterTileClasses(true), 'gap-1.5 px-3')}
        >
          {filter.label}
          <X className="h-3.5 w-3.5" />
        </button>
      ))}
    </div>
  );
};

/**
 * Arkusz „Filtry". Filtry działają od razu na liście pod spodem; przycisk tylko
 * zamyka arkusz. `nested`: arkusz NAD oknem dialogowym (nie zamyka rodzica,
 * warstwa wyżej).
 */
export const ExerciseFiltersSheet = ({ filters, totalResults, scope, nested = false }: {
  filters: ExerciseFiltersState;
  totalResults: number;
  scope: FilterScope;
  nested?: boolean;
}) => {
  const { t, lang } = useTranslation();
  const { muscles, equipment, movement } = filters;
  const tabLabel = (key: FilterTab, count: number) => (
    count > 0 ? `${t(`picker.filter.${key}` as TranslationKey)} · ${count}` : t(`picker.filter.${key}` as TranslationKey)
  );
  return (
    <Sheet nested={nested} open={filters.open} onOpenChange={filters.setOpen}>
      <SheetContent
        nested={nested}
        side="bottom"
        data-testid={`${scope}-filters-sheet`}
        className="max-h-[92vh] rounded-t-2xl"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <SheetHeader className="text-left">
          <p className="eyebrow-mono text-muted-foreground">{t('picker.filtersEyebrow')}</p>
          <SheetTitle className="font-heading text-2xl font-bold uppercase">{t('picker.filters')}</SheetTitle>
          <SheetDescription className="sr-only">{t('picker.filtersDescription')}</SheetDescription>
        </SheetHeader>

        {/* Zakładki z ui/tabs (jak w Postępach). Stała wysokość treści: arkusz nie
            skacze przy zmianie zakładki (najdłuższa siatka ma 5 rzędów kafli). */}
        <Tabs value={filters.tab} onValueChange={(value) => filters.setTab(value as FilterTab)} className="mt-4">
          <TabsList className="w-full">
            <TabsTrigger value="muscles" className="min-w-0 flex-1 text-xs">{tabLabel('muscles', muscles.size)}</TabsTrigger>
            <TabsTrigger value="equipment" className="min-w-0 flex-1 text-xs">{tabLabel('equipment', equipment.size)}</TabsTrigger>
            <TabsTrigger value="movement" className="min-w-0 flex-1 text-xs">{tabLabel('movement', movement.size)}</TabsTrigger>
          </TabsList>
          <TabsContent value="muscles" className="mt-3 min-h-[15.5rem]">
            <div className="grid grid-cols-3 gap-1.5" data-testid={`${scope}-category-grid`}>
              {EXERCISE_CATEGORY_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={muscles.has(key)}
                  onClick={() => filters.toggleMuscle(key)}
                  className={filterTileClasses(muscles.has(key))}
                >
                  {localizeCategory(key, lang)}
                </button>
              ))}
            </div>
          </TabsContent>
          <TabsContent value="equipment" className="mt-3 min-h-[15.5rem]">
            <div className="grid grid-cols-2 gap-1.5" data-testid={`${scope}-equipment-grid`}>
              {EQUIPMENT_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={equipment.has(key)}
                  onClick={() => filters.toggleEquipment(key)}
                  className={filterTileClasses(equipment.has(key))}
                >
                  {filters.equipmentLabel(key)}
                </button>
              ))}
            </div>
          </TabsContent>
          <TabsContent value="movement" className="mt-3 min-h-[15.5rem]">
            <div className="grid grid-cols-2 gap-1.5" data-testid={`${scope}-movement-grid`}>
              {MOVEMENT_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={movement.has(key)}
                  onClick={() => filters.toggleMovement(key)}
                  className={filterTileClasses(movement.has(key))}
                >
                  {filters.movementLabel(key)}
                </button>
              ))}
            </div>
          </TabsContent>
        </Tabs>

        <div className="mt-3 flex gap-2">
          <Button
            variant="outline"
            className="min-h-11 flex-1"
            disabled={filters.active.length === 0}
            onClick={filters.clear}
          >
            {t('picker.clearFilters')}
          </Button>
          <Button className="min-h-11 flex-[2]" onClick={() => filters.setOpen(false)}>
            {t('picker.showResults', { n: totalResults })}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
};
