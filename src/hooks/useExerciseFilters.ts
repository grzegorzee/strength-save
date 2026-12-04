import { useCallback, useState } from 'react';
import {
  categoryLabels, EQUIPMENT_KEYS, MOVEMENT_KEYS,
  type LibraryExercise, type ExerciseEquipment, type ExerciseMovement,
} from '@/data/exerciseLibrary';
import { localizeCategory } from '@/data/exercise-i18n';
import { useTranslation } from '@/contexts/LanguageContext';
import type { TranslationKey } from '@/i18n';

// Filtry ćwiczeń (mięśnie, sprzęt, ruch): jeden stan dla okna wyboru ćwiczeń i dla
// Bazy ćwiczeń. W zakładce opcje się sumują (lub), między zakładkami zawężają (i).
// Przycisk, kafle i arkusz: src/components/exercises/ExerciseFilters.tsx.

export type ExerciseCategory = LibraryExercise['category'];
export const EXERCISE_CATEGORY_KEYS = Object.keys(categoryLabels) as ExerciseCategory[];
export type ExerciseFilterTab = 'muscles' | 'equipment' | 'movement';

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

export const useExerciseFilters = (initialCategory?: ExerciseCategory) => {
  const { t, lang } = useTranslation();
  // v3: partie jako zbiór (można łączyć); pusty zbiór = wszystkie.
  const [muscles, setMuscles] = useState<ReadonlySet<ExerciseCategory>>(() => new Set(initialCategory ? [initialCategory] : []));
  const [equipment, setEquipment] = useState<ReadonlySet<ExerciseEquipment>>(() => new Set());
  const [movement, setMovement] = useState<ReadonlySet<ExerciseMovement>>(() => new Set());
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<ExerciseFilterTab>('muscles');

  /** Świeży stan (np. przy każdym otwarciu okna wyboru). */
  const reset = useCallback((category?: ExerciseCategory) => {
    setMuscles(new Set(category ? [category] : []));
    setEquipment(new Set());
    setMovement(new Set());
    setOpen(false);
    setTab('muscles');
  }, []);
  const clear = () => {
    setMuscles(new Set());
    setEquipment(new Set());
    setMovement(new Set());
  };

  const toggleMuscle = (key: ExerciseCategory) => setMuscles((prev) => toggleInSet(prev, key));
  const toggleEquipment = (key: ExerciseEquipment) => setEquipment((prev) => toggleInSet(prev, key));
  const toggleMovement = (key: ExerciseMovement) => setMovement((prev) => toggleInSet(prev, key));
  const equipmentLabel = (key: ExerciseEquipment) => t(`picker.equipment.${key}` as TranslationKey);
  const movementLabel = (key: ExerciseMovement) => t(`picker.movement.${key}` as TranslationKey);

  const matches = (ex: LibraryExercise): boolean => {
    const matchesCategory = muscles.size === 0 || muscles.has(ex.category);
    const exEquipment = equipmentOf(ex);
    const matchesEquipment = equipment.size === 0 || (exEquipment !== undefined && equipment.has(exEquipment));
    const matchesMovement = movement.size === 0 || (ex.movement !== undefined && movement.has(ex.movement));
    return matchesCategory && matchesEquipment && matchesMovement;
  };

  // Aktywne filtry w stałej kolejności (partie, sprzęt, ruch): kafle nad listą i licznik na przycisku.
  const active: { id: string; label: string; remove: () => void }[] = [
    ...EXERCISE_CATEGORY_KEYS.filter((key) => muscles.has(key)).map((key) => ({
      id: `muscle-${key}`, label: localizeCategory(key, lang), remove: () => toggleMuscle(key),
    })),
    ...EQUIPMENT_KEYS.filter((key) => equipment.has(key)).map((key) => ({
      id: `equipment-${key}`, label: equipmentLabel(key), remove: () => toggleEquipment(key),
    })),
    ...MOVEMENT_KEYS.filter((key) => movement.has(key)).map((key) => ({
      id: `movement-${key}`, label: movementLabel(key), remove: () => toggleMovement(key),
    })),
  ];

  return {
    muscles, equipment, movement, open, setOpen, tab, setTab,
    reset, clear, toggleMuscle, toggleEquipment, toggleMovement,
    equipmentLabel, movementLabel, matches, active,
  };
};

export type ExerciseFiltersState = ReturnType<typeof useExerciseFilters>;
