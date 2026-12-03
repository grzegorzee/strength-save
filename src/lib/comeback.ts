// Ekran powrotu na „Dzisiaj" (etap 5 budowy v3). Czysta logika, zero Reacta.
//
// Powrót = co najmniej tydzień od ostatniego ukończonego treningu, z co
// najmniej jedną opuszczoną zaplanowaną sesją i bez zgłoszonej przerwy
// (urlop / tryb lżejszy). Lżejszy start nie ma własnego
// mechanizmu: zapisuje dni przerwy jako pauzę trybu lżejszego, więc działa
// istniejąca rampa powrotu (85% → 92% → 100%), a zaległości z tych dni znikają.
import type { ReducedMode } from '@/lib/reduced-mode';
import type { VacationMode } from '@/lib/vacation-mode';
import { formatLocalDate, parseLocalDate } from '@/lib/utils';

/** Od tylu dni bez treningu „Dzisiaj" wita ekranem powrotu. */
export const COMEBACK_MIN_DAYS = 7;

export interface Comeback {
  lastWorkoutDate: string;
  daysAway: number;
}

export interface ComebackParams {
  /** Daty ukończonych treningów (YYYY-MM-DD), dowolna kolejność. */
  completedDates: readonly string[];
  todayISO: string;
  reducedMode?: ReducedMode | null;
  vacation?: VacationMode | null;
  /** Data ostatniego treningu, dla której user zamknął ekran. */
  dismissedAnchor?: string | null;
  /**
   * Czy w danym dniu była zaplanowana (i nieodpuszczona) sesja. Podane =
   * powrót wymaga co najmniej jednej opuszczonej sesji między ostatnim
   * treningiem a dziś; kto trenuje raz w tygodniu, nie „wraca" co tydzień.
   */
  isPlannedDate?: (dateISO: string) => boolean;
}

// Math.round niweluje dzień 23 h / 25 h przy zmianie czasu.
const daysBetween = (fromISO: string, toISO: string): number =>
  Math.round((parseLocalDate(toISO).getTime() - parseLocalDate(fromISO).getTime()) / 86_400_000);

export const detectComeback = (params: ComebackParams): Comeback | null => {
  const { completedDates, todayISO, reducedMode, vacation, dismissedAnchor, isPlannedDate } = params;
  const lastWorkoutDate = completedDates.reduce<string | null>(
    (latest, date) => (date <= todayISO && (latest === null || date > latest) ? date : latest),
    null,
  );
  if (!lastWorkoutDate || lastWorkoutDate === dismissedAnchor) return null;
  const daysAway = daysBetween(lastWorkoutDate, todayISO);
  if (daysAway < COMEBACK_MIN_DAYS) return null;
  // Okno po ostatnim treningu = przerwa zgłoszona (albo lżejszy start już wybrany).
  if ((reducedMode && reducedMode.endDate > lastWorkoutDate) || (vacation && vacation.endDate > lastWorkoutDate)) return null;
  if (isPlannedDate) {
    let missed = false;
    const cursor = parseLocalDate(lastWorkoutDate);
    for (let offset = 1; offset < daysAway && !missed; offset += 1) {
      cursor.setDate(cursor.getDate() + 1);
      missed = isPlannedDate(formatLocalDate(cursor));
    }
    if (!missed) return null;
  }
  return { lastWorkoutDate, daysAway };
};

/** Dni przerwy jako pauza: od dnia po ostatnim treningu do wczoraj. */
export const buildComebackWindow = (lastWorkoutDate: string, todayISO: string): ReducedMode => {
  const start = parseLocalDate(lastWorkoutDate);
  start.setDate(start.getDate() + 1);
  const end = parseLocalDate(todayISO);
  end.setDate(end.getDate() - 1);
  return { startDate: formatLocalDate(start), endDate: formatLocalDate(end), level: 'pause' };
};
