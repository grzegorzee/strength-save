import { describe, expect, it } from 'vitest';
import {
  exerciseLibrary,
  EQUIPMENT_KEYS,
  MOVEMENT_KEYS,
  type ExerciseEquipment,
  type ExerciseMovement,
} from '@/data/exerciseLibrary';
import { translate, type TranslationKey } from '@/i18n';

// v3, etap 2 (2026-12-03): filtry „Sprzęt" i „Ruch" w oknie wyboru. Każde ćwiczenie
// biblioteki MUSI mieć oba pola, inaczej znika po włączeniu filtra.

const byName = (name: string) => {
  const exercise = exerciseLibrary.find((item) => item.name === name);
  if (!exercise) throw new Error(`brak w bibliotece: ${name}`);
  return exercise;
};

describe('biblioteka ćwiczeń: sprzęt i wzorzec ruchu', () => {
  it('każde ćwiczenie ma sprzęt i ruch z dozwolonej listy', () => {
    const equipment = new Set<string>(EQUIPMENT_KEYS);
    const movement = new Set<string>(MOVEMENT_KEYS);
    const broken = exerciseLibrary
      .filter((exercise) => !equipment.has(exercise.equipment) || !movement.has(exercise.movement))
      .map((exercise) => exercise.name);
    expect(broken).toEqual([]);
    expect(exerciseLibrary.length).toBeGreaterThanOrEqual(379);
  });

  it('każda opcja filtra ma ćwiczenia i podpis w obu językach', () => {
    for (const key of EQUIPMENT_KEYS) {
      expect(exerciseLibrary.some((exercise) => exercise.equipment === key), key).toBe(true);
      for (const lang of ['pl', 'en'] as const) {
        const label = translate(lang, `picker.equipment.${key}` as TranslationKey);
        expect(label, `${lang}:${key}`).not.toContain('picker.equipment');
      }
    }
    for (const key of MOVEMENT_KEYS) {
      expect(exerciseLibrary.some((exercise) => exercise.movement === key), key).toBe(true);
      for (const lang of ['pl', 'en'] as const) {
        const label = translate(lang, `picker.movement.${key}` as TranslationKey);
        expect(label, `${lang}:${key}`).not.toContain('picker.movement');
      }
    }
  });

  it('masa ciała: ćwiczenia bez sprzętu z flagą isBodyweight nie trafiają do sztangi ani hantli', () => {
    const wrong = exerciseLibrary
      .filter((exercise) => exercise.equipment === 'bodyweight' && !exercise.isBodyweight)
      .map((exercise) => exercise.name);
    expect(wrong).toEqual([]);
  });

  // Punkty kontrolne klasyfikacji: reprezentanci każdej grupy i pułapki w nazwach.
  it.each<[string, ExerciseEquipment, ExerciseMovement]>([
    ['Wyciskanie sztangi na ławce płaskiej', 'barbell', 'push_horizontal'],
    ['Wyciskanie hantli nad głowę (Siedząc)', 'dumbbell', 'push_vertical'],
    ['Wiosłowanie na lince siedząc', 'cable', 'pull_horizontal'],
    ['Podciąganie na drążku', 'bodyweight', 'pull_vertical'],
    ['Ściąganie drążka (Szeroki nachwyt)', 'cable', 'pull_vertical'],
    ['Przysiad w suwnicy Smitha', 'smith', 'squat'],
    // „suwnica" bez Smitha to prasa nożna, nie suwnica Smitha.
    ['Wyciskanie jednonóż na suwnicy', 'machine', 'squat'],
    ['Martwy Ciąg Rumuński (RDL)', 'barbell', 'hinge'],
    ['Wymachy kettlebell', 'kettlebell', 'hinge'],
    ['Wykroki bułgarskie', 'dumbbell', 'lunge'],
    ['Plank', 'bodyweight', 'core'],
    ['Uginanie sztangi stojąc', 'barbell', 'isolation'],
    ['Wznosy bokiem z gumą oporową', 'band', 'isolation'],
    // „maszyna wyciąg" w nazwie: to wyciąg.
    ['Uginanie ramion na maszynie wyciąg jednorącz (Single-Arm Cable Curl)', 'cable', 'isolation'],
    ['Pchanie sań (Sled Push)', 'other', 'conditioning'],
    ['Rower stacjonarny', 'machine', 'conditioning'],
    ["Spacer farmera (Farmer's Walk)", 'dumbbell', 'conditioning'],
    ['Dipy z obciążeniem (na klatkę)', 'bodyweight', 'push_horizontal'],
  ])('%s → %s / %s', (name, equipment, movement) => {
    expect(byName(name).equipment).toBe(equipment);
    expect(byName(name).movement).toBe(movement);
  });
});
