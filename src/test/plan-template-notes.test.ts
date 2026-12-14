import { describe, expect, it } from 'vitest';
import { getPlanTemplateById } from '@/data/planTemplates';
import { PLAN_TEMPLATE_NOTES, V_TAPER_NOTES } from '@/data/plan-template-notes';
import { localizeExerciseInstruction } from '@/data/exercise-i18n';
import { localizeFocus } from '@/lib/plan-i18n';
import { resolveExerciseInterval } from '@/lib/interval-timer';

// 2026-12-14: wskazówki szablonu (opcja `note`) mają EN; user EN nie widzi polskiego zdania.
describe('wskazówki gotowych planów (plan-template-notes)', () => {
  const polish = /[ąćęłńóśźż]/i;
  const tpl = getPlanTemplateById('tpl-v-taper-3');

  it('każda wskazówka ma EN bez polskich znaków i różną od PL', () => {
    for (const note of PLAN_TEMPLATE_NOTES) {
      expect(note.en, note.pl).not.toMatch(polish);
      expect(note.en).not.toBe(note.pl);
    }
  });

  it('tpl-v-taper-3: każde ćwiczenie zaczyna się od wskazówki, potem instrukcja z biblioteki', () => {
    expect(tpl).toBeTruthy();
    const pl = new Set(Object.values(V_TAPER_NOTES).map((n) => n.pl));
    for (const day of tpl!.days) for (const exercise of day.exercises) {
      expect(exercise.instructions[0]?.title, exercise.name).toBe('Wskazówka');
      expect(pl.has(exercise.instructions[0].content), exercise.name).toBe(true);
      expect(exercise.instructions.length, exercise.name).toBeGreaterThanOrEqual(2);
    }
  });

  it('tpl-v-taper-3 po EN: wskazówki i focus dni bez polskich znaków', () => {
    for (const day of tpl!.days) {
      expect(localizeFocus(day.focus, 'en'), day.focus).not.toMatch(polish);
      for (const exercise of day.exercises) {
        const en = localizeExerciseInstruction(exercise.name, exercise.instructions[0].content, 'en');
        expect(en, exercise.name).not.toMatch(polish);
      }
    }
  });

  it('PL zostaje po polsku, a wskazówki nie włączają timera interwałowego', () => {
    for (const day of tpl!.days) for (const exercise of day.exercises) {
      const first = exercise.instructions[0].content;
      expect(localizeExerciseInstruction(exercise.name, first, 'pl')).toBe(first);
      expect(resolveExerciseInterval(exercise), exercise.name).toBeNull();
    }
  });

  it('superserie: dwa ćwiczenia w grupie A w każdym dniu, obok siebie', () => {
    for (const day of tpl!.days) {
      const idx = day.exercises.map((e, i) => (e.supersetGroup === 'A' ? i : -1)).filter((i) => i >= 0);
      expect(idx, day.focus).toHaveLength(2);
      expect(idx[1] - idx[0], day.focus).toBe(1);
    }
  });
});
