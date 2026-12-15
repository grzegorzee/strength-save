import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { UnitProvider } from '@/contexts/UnitContext';
import { MeasurementsForm } from '@/components/MeasurementsForm';
import { MEASUREMENT_FIELDS, MEASUREMENT_FIELD_GOALS } from '@/lib/measurement-stats';
import { MEASUREMENT_LIMITS, validateMeasurement } from '@/lib/measurement-validation';
import { sanitizeMeasurementDoc } from '@/lib/firestore-doc-guards';

// 2026-12-15: obwód brzucha (na wysokości pępka) jako osobne pole obok talii.
// Niezmiennik: dotychczasowe pola zostają, brzuch tylko dochodzi.

const renderForm = (onSave = vi.fn().mockReturnValue({ ok: true }), latest?: Parameters<typeof MeasurementsForm>[0]['latestMeasurement']) => {
  render(
    <LanguageProvider>
      <UnitProvider>
        <MeasurementsForm latestMeasurement={latest} onSave={onSave} />
      </UnitProvider>
    </LanguageProvider>,
  );
  return onSave;
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('app-language', 'pl');
});

describe('Pomiary: pole Brzuch', () => {
  it('zapisuje sam brzuch (cm) jako pełnoprawny wpis', async () => {
    const onSave = renderForm();
    fireEvent.change(screen.getByLabelText(/Brzuch/i), { target: { value: '89' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Zapisz/i })); });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].abdomen).toBe(89);
    expect(onSave.mock.calls[0][0].waist).toBeUndefined();
  });

  it('talia i brzuch to dwa osobne pola', async () => {
    const onSave = renderForm();
    fireEvent.change(screen.getByLabelText(/Talia/i), { target: { value: '80' } });
    fireEvent.change(screen.getByLabelText(/Brzuch/i), { target: { value: '89,5' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Zapisz/i })); });

    expect(onSave.mock.calls[0][0]).toMatchObject({ waist: 80, abdomen: 89.5 });
  });

  it('podpowiada ostatni brzuch z poprzedniego wpisu', () => {
    renderForm(undefined, { id: 'm1', userId: 'u', date: '2026-12-15', abdomen: 89 });
    expect((screen.getByLabelText(/Brzuch/i) as HTMLInputElement).value).toBe('89');
  });

  it('wartość spoza zakresu blokuje zapis', async () => {
    const onSave = renderForm();
    fireEvent.change(screen.getByLabelText(/Brzuch/i), { target: { value: '5' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Zapisz/i })); });

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('brzuch jest w seriach, celach i limitach; stare pola zostają', () => {
    expect(MEASUREMENT_FIELDS).toEqual([
      'weight', 'chest', 'waist', 'abdomen', 'hips',
      'armLeft', 'armRight', 'thighLeft', 'thighRight', 'calfLeft', 'calfRight',
    ]);
    expect(MEASUREMENT_FIELD_GOALS.abdomen).toBe('down');
    expect(MEASUREMENT_LIMITS.abdomen).toEqual([30, 250]);
    expect(validateMeasurement({ date: '2026-12-15', abdomen: 89 })).toEqual({ valid: true });
  });

  it('odczyt z bazy zachowuje brzuch', () => {
    expect(sanitizeMeasurementDoc('m1', { userId: 'u', date: '2026-12-15', abdomen: 89 })?.abdomen).toBe(89);
  });

  it('reguły Firestore przyjmują brzuch jako liczbę', () => {
    const rules = readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8');
    const shape = rules.slice(rules.indexOf('function validMeasurementShape'), rules.indexOf('match /measurements/'));
    expect(shape).toContain("'abdomen'");
    expect(shape).toContain("request.resource.data.abdomen is number");
  });
});
