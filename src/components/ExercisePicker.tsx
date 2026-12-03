import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { toggleButtonClasses } from '@/components/ui/chip-button';
import { ExerciseThumb } from '@/components/exercises/ExerciseThumb';
import {
  exerciseLibrary, categoryLabels, EQUIPMENT_KEYS, MOVEMENT_KEYS,
  type LibraryExercise, type ExerciseEquipment, type ExerciseMovement,
} from '@/data/exerciseLibrary';
import type { CustomExercise, CustomExerciseInput } from '@/hooks/useCustomExercises';
import { Search, Plus, UserPlus, Loader2, ChevronDown, SlidersHorizontal, Check, X, Repeat } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@/contexts/LanguageContext';
import type { TranslationKey } from '@/i18n';
import { localizeCategory, localizeExerciseName } from '@/data/exercise-i18n';
import { matchesQuery } from '@/lib/search-utils';
import { toast } from '@/hooks/use-toast';
import { reportClientErrorWithCurrentUid } from '@/lib/global-error-telemetry';

const CUSTOM_SAVE_FEEDBACK_TIMEOUT_MS = 8_000;
/** Ile ostatnio używanych ćwiczeń pokazuje pierwsza sekcja listy. */
const RECENT_LIMIT = 5;

type Category = LibraryExercise['category'];
const CATEGORY_KEYS = Object.keys(categoryLabels) as Category[];
type FilterTab = 'muscles' | 'equipment' | 'movement';

// Własne ćwiczenia nie mają pola sprzętu; flaga masy ciała wystarcza, żeby
// filtr „Masa ciała" ich nie gubił. Reszta własnych znika przy filtrze sprzętu.
const equipmentOf = (ex: LibraryExercise): ExerciseEquipment | undefined =>
  ex.equipment ?? (ex.isBodyweight ? 'bodyweight' : undefined);

const toggleInSet = <T,>(set: ReadonlySet<T>, value: T): ReadonlySet<T> => {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
};

// Kafel filtra = ten sam wzór co dotychczasowa siatka partii (X35a WP-A).
const filterTileClasses = (on: boolean) => cn(
  'flex min-h-[38px] touch-manipulation select-none items-center justify-center rounded-xl px-1.5 py-1.5 text-center text-[11px] font-bold uppercase leading-tight tracking-wide transition-colors',
  toggleButtonClasses(on),
  on ? 'bg-primary text-primary-foreground' : 'bg-surface-highest text-muted-foreground',
);

export interface ExercisePickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Wybór pozycji (tap = wybór i zamknięcie). Przy renderFooter tap tylko zaznacza — wybór domyka footer. */
  onPick?: (exercise: LibraryExercise) => void;
  /**
   * Tryb dodawania kilku naraz (v3): tap zaznacza albo odznacza, stopka „Dodaj N"
   * oddaje całą listę w kolejności zaznaczania i zamyka okno. Zamiana ćwiczenia
   * zostaje w trybie pojedynczym (onPick / renderFooter).
   */
  onPickMany?: (exercises: LibraryExercise[]) => void;
  /**
   * Superseria (v3): przy dodawaniu kilku naraz stopka dostaje drugi przycisk,
   * który oddaje zaznaczone ćwiczenia jako jedną superserię. Wymaga co najmniej dwóch.
   */
  onPickSuperset?: (exercises: LibraryExercise[]) => void;
  /** Kanoniczne nazwy ostatnio używanych ćwiczeń, od najnowszego: pierwsza sekcja listy. */
  recentNames?: string[];
  excludeNames?: string[];
  title?: string;
  description?: string;
  /** Kategoria aktywna na starcie (np. swap w podglądzie planu proponuje tę samą partię). */
  initialCategory?: LibraryExercise['category'];
  /** Slot na własny footer po zaznaczeniu (np. zakres swapu "tylko dziś"/"na stałe" w WorkoutDay). */
  renderFooter?: (picked: LibraryExercise) => ReactNode;
  /** Własne ćwiczenia usera (Z71) — sekcja "Twoje ćwiczenia" nad biblioteką. */
  customExercises?: CustomExercise[];
  /** Zapis nowego własnego ćwiczenia; po zapisie picker od razu je wybiera. */
  onCreateCustomExercise?: (input: CustomExerciseInput) => Promise<CustomExercise>;
}

// Jeden wspólny picker ćwiczeń dla buildera, edytorów planu i swapu w treningu (Z69).
export const ExercisePicker = ({
  open,
  onOpenChange,
  onPick,
  onPickMany,
  onPickSuperset,
  recentNames,
  excludeNames,
  title,
  description,
  initialCategory,
  renderFooter,
  customExercises,
  onCreateCustomExercise,
}: ExercisePickerProps) => {
  const { t, lang } = useTranslation();
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  // v3: partie jako zbiór (można łączyć); pusty zbiór = wszystkie.
  const [muscles, setMuscles] = useState<ReadonlySet<Category>>(() => new Set(initialCategory ? [initialCategory] : []));
  // Etap 2: sprzęt i wzorzec ruchu. W zakładce opcje się sumują (lub), między zakładkami zawężają (i).
  const [equipment, setEquipment] = useState<ReadonlySet<ExerciseEquipment>>(() => new Set());
  const [movement, setMovement] = useState<ReadonlySet<ExerciseMovement>>(() => new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterTab, setFilterTab] = useState<FilterTab>('muscles');
  const [picked, setPicked] = useState<LibraryExercise | null>(null);
  const multiple = Boolean(onPickMany);
  const [selected, setSelected] = useState<LibraryExercise[]>([]);
  const [customForm, setCustomForm] = useState<CustomExerciseInput | null>(null);
  const [isSavingCustom, setIsSavingCustom] = useState(false);
  const [hasPendingCustomSave, setHasPendingCustomSave] = useState(false);
  const pendingCustomSaveRef = useRef<Promise<CustomExercise> | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  // Świeży stan przy każdym otwarciu (initialCategory może się różnić między otwarciami).
  useEffect(() => {
    if (!open) return;
    setSearch('');
    setSearchFocused(false);
    setMuscles(new Set(initialCategory ? [initialCategory] : []));
    setEquipment(new Set());
    setMovement(new Set());
    setFiltersOpen(false);
    setFilterTab('muscles');
    setPicked(null);
    setSelected([]);
    // Nierozstrzygnięty zapis zachowujemy także po zamknięciu pickera. Dzięki
    // temu ponowne otwarcie nie może przypadkiem wysłać drugiego addDoc.
    if (!pendingCustomSaveRef.current) setCustomForm(null);
    setIsSavingCustom(false);
  }, [open, initialCategory]);

  const handleOpenChange = (nextOpen: boolean) => {
    onOpenChange(nextOpen);
  };

  const excluded = new Set(excludeNames ?? []);
  const matchesFilters = (ex: LibraryExercise) => {
    if (excluded.has(ex.name)) return false;
    const matchesCategory = muscles.size === 0 || muscles.has(ex.category);
    const exEquipment = equipmentOf(ex);
    const matchesEquipment = equipment.size === 0 || (exEquipment !== undefined && equipment.has(exEquipment));
    const matchesMovement = movement.size === 0 || (ex.movement !== undefined && movement.has(ex.movement));
    // Szukamy bez polskich znaków po nazwie PL, EN oraz kategorii.
    const matchesSearch = matchesQuery(search, [ex.name, localizeExerciseName(ex.name, 'en'), localizeCategory(ex.category, lang)]);
    return matchesCategory && matchesEquipment && matchesMovement && matchesSearch;
  };
  const matchingCustom = (customExercises ?? []).filter(matchesFilters);
  const matchingLibrary = exerciseLibrary.filter(matchesFilters);

  // „Ostatnio używane": tylko przy pustym wyszukiwaniu (fraza = user szuka czegoś
  // konkretnego), z tymi samymi filtrami co reszta. Pozycja z tej sekcji nie
  // powtarza się niżej, więc liczniki sekcji sumują się do liczby wyników.
  const recentKey = (recentNames ?? []).join('\u0000');
  const recentOrder = useMemo(
    () => new Map((recentKey ? recentKey.split('\u0000') : []).map((name, index) => [name, index] as const)),
    [recentKey],
  );
  const showRecent = search.trim() === '' && recentOrder.size > 0;
  const recent = showRecent
    ? [...matchingCustom, ...matchingLibrary]
      .filter((ex) => recentOrder.has(ex.name))
      .sort((a, b) => (recentOrder.get(a.name) ?? 0) - (recentOrder.get(b.name) ?? 0))
      .slice(0, RECENT_LIMIT)
    : [];
  const recentShown = new Set(recent.map((ex) => ex.name));
  const filteredCustom = matchingCustom.filter((ex) => !recentShown.has(ex.name));
  const filtered = matchingLibrary.filter((ex) => !recentShown.has(ex.name));
  const totalResults = recent.length + filteredCustom.length + filtered.length;

  const toggleMuscle = (key: Category) => setMuscles((prev) => toggleInSet(prev, key));
  const equipmentLabel = (key: ExerciseEquipment) => t(`picker.equipment.${key}` as TranslationKey);
  const movementLabel = (key: ExerciseMovement) => t(`picker.movement.${key}` as TranslationKey);
  // Aktywne filtry w stałej kolejności (partie, sprzęt, ruch): kafle nad listą i licznik na przycisku.
  const activeFilters: { id: string; label: string; remove: () => void }[] = [
    ...CATEGORY_KEYS.filter((key) => muscles.has(key)).map((key) => ({
      id: `muscle-${key}`, label: localizeCategory(key, lang), remove: () => toggleMuscle(key),
    })),
    ...EQUIPMENT_KEYS.filter((key) => equipment.has(key)).map((key) => ({
      id: `equipment-${key}`, label: equipmentLabel(key), remove: () => setEquipment((prev) => toggleInSet(prev, key)),
    })),
    ...MOVEMENT_KEYS.filter((key) => movement.has(key)).map((key) => ({
      id: `movement-${key}`, label: movementLabel(key), remove: () => setMovement((prev) => toggleInSet(prev, key)),
    })),
  ];
  const clearFilters = () => {
    setMuscles(new Set());
    setEquipment(new Set());
    setMovement(new Set());
  };
  const tabLabel = (key: FilterTab, count: number) => (
    count > 0 ? `${t(`picker.filter.${key}` as TranslationKey)} · ${count}` : t(`picker.filter.${key}` as TranslationKey)
  );

  const isSelected = (ex: LibraryExercise) => (multiple
    ? selected.some((item) => item.name === ex.name)
    : picked?.name === ex.name);

  const handleItemTap = (ex: LibraryExercise) => {
    if (multiple) {
      setSelected((prev) => (prev.some((item) => item.name === ex.name)
        ? prev.filter((item) => item.name !== ex.name)
        : [...prev, ex]));
      return;
    }
    if (renderFooter) {
      setPicked(ex);
      return;
    }
    onPick?.(ex);
    handleOpenChange(false);
  };

  const customNameValid = (customForm?.name.trim().length ?? 0) >= 2 && (customForm?.name.trim().length ?? 0) <= 80;

  const handleSaveCustom = async () => {
    if (!onCreateCustomExercise || !customForm || !customNameValid || isSavingCustom) return;
    setIsSavingCustom(true);

    let pending = pendingCustomSaveRef.current;
    if (!pending) {
      // F6: masa ciała + opcjonalne dociążenie to z definicji ćwiczenie z masą ciała.
      pending = onCreateCustomExercise(customForm.tracking === 'bodyweight_loaded'
        ? { ...customForm, isBodyweight: true }
        : customForm);
      pendingCustomSaveRef.current = pending;
      setHasPendingCustomSave(true);

      // Obsługa wyniku jest przypięta dokładnie raz do pierwotnej operacji.
      // Timeout steruje wyłącznie UX-em — nie anuluje ani nie powiela zapisu.
      void pending.then((created) => {
        if (pendingCustomSaveRef.current !== pending) return;
        pendingCustomSaveRef.current = null;
        setHasPendingCustomSave(false);
        setIsSavingCustom(false);
        setCustomForm(null);
        if (openRef.current) handleItemTap(created);
      }, (err: unknown) => {
        if (pendingCustomSaveRef.current !== pending) return;
        pendingCustomSaveRef.current = null;
        setHasPendingCustomSave(false);
        setIsSavingCustom(false);
        // Bug 54 (X30): formularz zostaje, user może ponowić lub anulować.
        toast({
          title: t('custom.toastSaveFailTitle'),
          description: t('custom.toastSaveFailDesc'),
          variant: 'destructive',
        });
        reportClientErrorWithCurrentUid({
          code: 'custom-exercise-save',
          phase: 'other',
          detail: err instanceof Error ? err.message : String(err),
        });
      });
    }

    const result = await Promise.race([
      pending.then(() => 'settled' as const, () => 'settled' as const),
      new Promise<'pending'>((resolve) => {
        window.setTimeout(() => resolve('pending'), CUSTOM_SAVE_FEEDBACK_TIMEOUT_MS);
      }),
    ]);

    if (result === 'pending' && pendingCustomSaveRef.current === pending) {
      setIsSavingCustom(false);
      toast({
        title: t('custom.toastSavePendingTitle'),
        description: t('custom.toastSavePendingDesc'),
      });
      reportClientErrorWithCurrentUid({
        code: 'custom-exercise-save-pending',
        phase: 'other',
        detail: `pending>${CUSTOM_SAVE_FEEDBACK_TIMEOUT_MS}ms`,
      });
    }
  };

  const confirmSelected = () => {
    if (selected.length === 0) return;
    onPickMany?.(selected);
    handleOpenChange(false);
  };

  const confirmSuperset = () => {
    if (selected.length < 2) return;
    onPickSuperset?.(selected);
    handleOpenChange(false);
  };

  const renderItem = (ex: LibraryExercise, key: string) => {
    const on = isSelected(ex);
    return (
      <button
        key={key}
        type="button"
        data-testid="picker-row"
        aria-pressed={multiple ? on : undefined}
        className={cn(
          'w-full text-left flex items-center gap-3 p-3 rounded-xl bg-surface-low hover:bg-surface-high transition-colors',
          on && 'ring-1 ring-primary bg-surface-high',
        )}
        onClick={() => handleItemTap(ex)}
      >
        <ExerciseThumb name={ex.name} />
        <span className="min-w-0 flex-1">
          {/* Nazwa może zająć dwie linie: przy miniaturze obcięte nazwy były nie do odróżnienia. */}
          <span className="block font-medium text-sm leading-tight line-clamp-2">{localizeExerciseName(ex.name, lang)}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground truncate">
            {localizeCategory(ex.category, lang)}
            {' · '}
            {/* Biblioteka: sprzęt. Własne ćwiczenie bez tego pola: dawny podpis (masa ciała / typ). */}
            {ex.equipment
              ? equipmentLabel(ex.equipment)
              : ex.isBodyweight
                ? t('picker.bodyweight')
                : ex.type === 'compound' ? t('planbuilder.compound') : t('planbuilder.isolation')}
          </span>
        </span>
        {multiple && on ? (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Check className="h-4 w-4" strokeWidth={3} />
          </span>
        ) : (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center">
            <Plus className="h-4 w-4 text-primary" />
          </span>
        )}
      </button>
    );
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {/* X28 WP-A: bez max-h w className — tailwind-merge nadpisywał keyboard-aware
          max-h z ui/dialog i góra dialogu wyjeżdżała poza ekran przy klawiaturze. */}
      <DialogContent
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="max-w-lg w-[calc(100vw-1.5rem)] flex flex-col gap-0 p-0 overflow-hidden"
      >
        <DialogHeader className={cn('px-5 pt-5', searchFocused ? 'pb-2' : 'pb-3')}>
          <DialogTitle className="font-heading font-bold uppercase tracking-tight">
            {title ?? t(multiple ? 'picker.titleMany' : 'picker.title')}
          </DialogTitle>
          {!searchFocused && (
            <DialogDescription>{description ?? t(multiple ? 'picker.descriptionMany' : 'picker.description')}</DialogDescription>
          )}
        </DialogHeader>

        <div className="px-5 pb-3 space-y-3">
          <div className="relative flex items-center gap-2">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder={t('exercises.search')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onFocus={() => setSearchFocused(true)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
              }}
              enterKeyHint="search"
              className="pl-9 h-11 rounded-xl bg-surface-lowest border-0"
            />
            {searchFocused ? (
              <button
                type="button"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-surface-highest text-muted-foreground"
                aria-label={t('picker.dismissKeyboard')}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  (document.activeElement as HTMLElement | null)?.blur();
                  setSearchFocused(false);
                }}
              >
                <ChevronDown className="h-5 w-5" />
              </button>
            ) : (
              // Licznik w osobnym spanie: plakietka wystaje poza przycisk, a nie może
              // powiększać jego pola dotyku ani zasłaniać ikony.
              <span className="relative shrink-0">
                <button
                  type="button"
                  data-testid="picker-filters-button"
                  aria-label={t('picker.filters')}
                  aria-haspopup="dialog"
                  className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface-highest text-foreground transition-colors hover:bg-surface-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => setFiltersOpen(true)}
                >
                  <SlidersHorizontal className="h-5 w-5" />
                </button>
                {activeFilters.length > 0 && (
                  <span
                    data-testid="picker-filters-count"
                    className="pointer-events-none absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold leading-none text-primary-foreground"
                  >
                    {activeFilters.length}
                  </span>
                )}
              </span>
            )}
          </div>

          {/* v3: siatka partii mieszka w arkuszu „Filtry"; tu zostają tylko aktywne
              filtry jako kafle do zdjęcia jednym tapnięciem. */}
          {activeFilters.length > 0 && (
            <div className="flex flex-wrap gap-1.5" data-testid="picker-active-filters">
              {activeFilters.map((filter) => (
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
          )}
          {/* X28 WP-A: przycisk NAD scrollowaną listą — widoczny bez scrollowania
              niezależnie od długości listy (wcześniej ginął nad ~200 pozycjami). */}
          {onCreateCustomExercise && !customForm && !searchFocused && (
            <Button
              variant="outline"
              size="sm"
              className="w-full gap-1.5"
              onClick={() => setCustomForm({
                name: search.trim(),
                category: CATEGORY_KEYS.find((key) => muscles.has(key)) ?? 'chest',
                isBodyweight: false,
                type: 'compound',
              })}
            >
              <UserPlus className="h-4 w-4" />
              {t('custom.addButton')}
            </Button>
          )}
        </div>

        <div data-testid="exercise-picker-scroll" className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 space-y-2">
          {customForm && (
            <div className="rounded-xl border border-border p-3 space-y-3">
              <Input
                value={customForm.name}
                onChange={(e) => setCustomForm({ ...customForm, name: e.target.value })}
                placeholder={t('custom.namePlaceholder')}
                maxLength={80}
                disabled={hasPendingCustomSave}
                autoFocus
              />
              <div className="flex gap-1.5 flex-wrap">
                {(Object.keys(categoryLabels) as LibraryExercise['category'][]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    disabled={hasPendingCustomSave}
                    onClick={() => setCustomForm({ ...customForm, category: key })}
                    aria-pressed={customForm.category === key}
                    className={cn('shrink-0 rounded-full px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition-colors',
                      toggleButtonClasses(customForm.category === key),
                      customForm.category === key ? 'bg-primary text-primary-foreground' : 'bg-surface-highest text-muted-foreground')}
                  >
                    {localizeCategory(key, lang)}
                  </button>
                ))}
              </div>
              <div className="flex gap-1.5 flex-wrap">
                <button
                  type="button"
                  disabled={hasPendingCustomSave}
                  onClick={() => setCustomForm({ ...customForm, type: 'compound' })}
                  aria-pressed={customForm.type === 'compound'}
                  className={cn('shrink-0 rounded-full px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition-colors',
                    toggleButtonClasses(customForm.type === 'compound'),
                    customForm.type === 'compound' ? 'bg-primary text-primary-foreground' : 'bg-surface-highest text-muted-foreground')}
                >
                  {t('planbuilder.compound')}
                </button>
                <button
                  type="button"
                  disabled={hasPendingCustomSave}
                  onClick={() => setCustomForm({ ...customForm, type: 'isolation' })}
                  aria-pressed={customForm.type === 'isolation'}
                  className={cn('shrink-0 rounded-full px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition-colors',
                    toggleButtonClasses(customForm.type === 'isolation'),
                    customForm.type === 'isolation' ? 'bg-primary text-primary-foreground' : 'bg-surface-highest text-muted-foreground')}
                >
                  {t('planbuilder.isolation')}
                </button>
                <button
                  type="button"
                  disabled={hasPendingCustomSave}
                  onClick={() => setCustomForm({ ...customForm, isBodyweight: !customForm.isBodyweight })}
                  aria-pressed={customForm.isBodyweight}
                  className={cn('shrink-0 rounded-full px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition-colors',
                    toggleButtonClasses(customForm.isBodyweight),
                    customForm.isBodyweight ? 'bg-primary text-primary-foreground' : 'bg-surface-highest text-muted-foreground')}
                >
                  {t('picker.bodyweight')}
                </button>
              </div>
              {/* Typ śledzenia serii (Z105): brak wyboru = standard (ciężar x powt. / masa ciała) */}
              <div className="space-y-1.5">
                <p className="text-[11px] uppercase tracking-widest text-muted-foreground">{t('custom.trackingLabel')}</p>
                <div className="flex gap-1.5 flex-wrap">
                  {([
                    [undefined, t('tracking.standard')],
                    ['duration', t('tracking.duration')],
                    ['weight_distance_duration', t('tracking.weightDistanceDuration')],
                    ['assisted_bodyweight', t('tracking.assistedBodyweight')],
                    ['bodyweight_loaded', t('tracking.bodyweightLoaded')],
                  ] as Array<[CustomExerciseInput['tracking'], string]>).map(([value, label]) => (
                    <button
                      key={label}
                      type="button"
                      disabled={hasPendingCustomSave}
                      onClick={() => setCustomForm({ ...customForm, tracking: value })}
                      aria-pressed={customForm.tracking === value}
                      className={cn('shrink-0 rounded-full px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition-colors',
                        toggleButtonClasses(customForm.tracking === value),
                        customForm.tracking === value ? 'bg-primary text-primary-foreground' : 'bg-surface-highest text-muted-foreground')}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11 flex-1"
                  onClick={() => hasPendingCustomSave ? handleOpenChange(false) : setCustomForm(null)}
                >
                  {t('common.cancel')}
                </Button>
                <Button size="sm" className="min-h-11 flex-1" disabled={!customNameValid || isSavingCustom} onClick={handleSaveCustom}>
                  {isSavingCustom && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}
                  {hasPendingCustomSave ? t('custom.checkSave') : t('custom.save')}
                </Button>
              </div>
            </div>
          )}

          {filteredCustom.length > 0 && (
            <>
              <p className="text-[11px] uppercase tracking-widest text-muted-foreground">{t('custom.section')}</p>
              {filteredCustom.map((ex) => renderItem(ex, ex.id))}
            </>
          )}

          {recent.length > 0 && (
            <div className="space-y-2" data-testid="picker-recent">
              <p className="text-[11px] uppercase tracking-widest text-muted-foreground">{t('picker.recent')}</p>
              {recent.map((ex) => renderItem(ex, `recent-${ex.name}`))}
            </div>
          )}

          <p className="text-[11px] uppercase tracking-widest text-muted-foreground">
            {recent.length > 0
              ? t('picker.rest', { n: filtered.length })
              : t('planbuilder.resultsCount', { n: filtered.length })}
          </p>
          {filtered.map((ex) => renderItem(ex, ex.name))}
          {totalResults === 0 && (
            <p className="text-center text-muted-foreground py-8 text-sm">{t('planbuilder.noExercisesFound')}</p>
          )}
        </div>

        {!multiple && renderFooter && picked && (
          <div className="border-t border-border px-5 py-4 space-y-2 bg-background">
            <p className="text-sm font-medium truncate">{localizeExerciseName(picked.name, lang)}</p>
            {renderFooter(picked)}
          </div>
        )}

        {multiple && selected.length > 0 && (
          <div className="border-t border-border px-5 py-4 space-y-2 bg-background" data-testid="picker-multi-footer">
            <p className="text-sm font-medium" aria-live="polite">{t('picker.selectedCount', { n: selected.length })}</p>
            {onPickSuperset ? (
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  className="min-h-11 flex-1 gap-1.5"
                  data-testid="picker-add-superset"
                  disabled={selected.length < 2}
                  onClick={confirmSuperset}
                >
                  <Repeat className="h-4 w-4" aria-hidden />
                  {t('picker.addSuperset')}
                </Button>
                <Button className="min-h-11 flex-1" data-testid="picker-add-selected" onClick={confirmSelected}>
                  {t('picker.addSelected', { n: selected.length })}
                </Button>
              </div>
            ) : (
              <Button className="min-h-11 w-full" data-testid="picker-add-selected" onClick={confirmSelected}>
                {t('picker.addSelected', { n: selected.length })}
              </Button>
            )}
          </div>
        )}

        {/* Arkusz NAD oknem wyboru (nested: nie zamyka rodzica, warstwa wyżej).
            Filtry działają od razu na liście pod spodem; przycisk tylko zamyka arkusz. */}
        <Sheet nested open={filtersOpen} onOpenChange={setFiltersOpen}>
          <SheetContent
            nested
            side="bottom"
            data-testid="picker-filters-sheet"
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
            <Tabs value={filterTab} onValueChange={(value) => setFilterTab(value as FilterTab)} className="mt-4">
              <TabsList className="w-full">
                <TabsTrigger value="muscles" className="min-w-0 flex-1 text-xs">{tabLabel('muscles', muscles.size)}</TabsTrigger>
                <TabsTrigger value="equipment" className="min-w-0 flex-1 text-xs">{tabLabel('equipment', equipment.size)}</TabsTrigger>
                <TabsTrigger value="movement" className="min-w-0 flex-1 text-xs">{tabLabel('movement', movement.size)}</TabsTrigger>
              </TabsList>
              <TabsContent value="muscles" className="mt-3 min-h-[15.5rem]">
                <div className="grid grid-cols-3 gap-1.5" data-testid="picker-category-grid">
                  {CATEGORY_KEYS.map((key) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={muscles.has(key)}
                      onClick={() => toggleMuscle(key)}
                      className={filterTileClasses(muscles.has(key))}
                    >
                      {localizeCategory(key, lang)}
                    </button>
                  ))}
                </div>
              </TabsContent>
              <TabsContent value="equipment" className="mt-3 min-h-[15.5rem]">
                <div className="grid grid-cols-2 gap-1.5" data-testid="picker-equipment-grid">
                  {EQUIPMENT_KEYS.map((key) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={equipment.has(key)}
                      onClick={() => setEquipment((prev) => toggleInSet(prev, key))}
                      className={filterTileClasses(equipment.has(key))}
                    >
                      {equipmentLabel(key)}
                    </button>
                  ))}
                </div>
              </TabsContent>
              <TabsContent value="movement" className="mt-3 min-h-[15.5rem]">
                <div className="grid grid-cols-2 gap-1.5" data-testid="picker-movement-grid">
                  {MOVEMENT_KEYS.map((key) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={movement.has(key)}
                      onClick={() => setMovement((prev) => toggleInSet(prev, key))}
                      className={filterTileClasses(movement.has(key))}
                    >
                      {movementLabel(key)}
                    </button>
                  ))}
                </div>
              </TabsContent>
            </Tabs>

            <div className="mt-3 flex gap-2">
              <Button
                variant="outline"
                className="min-h-11 flex-1"
                disabled={activeFilters.length === 0}
                onClick={clearFilters}
              >
                {t('picker.clearFilters')}
              </Button>
              <Button className="min-h-11 flex-[2]" onClick={() => setFiltersOpen(false)}>
                {t('picker.showResults', { n: totalResults })}
              </Button>
            </div>
          </SheetContent>
        </Sheet>
      </DialogContent>
    </Dialog>
  );
};
