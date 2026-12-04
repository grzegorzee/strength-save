import type { ActiveWorkoutDraft } from '@/lib/workout-draft-db';
import { continuableDraftTarget, isDraftContinuableToday, shouldResumeWorkoutDraft } from '@/lib/workout-resume';

// Środkowy przycisk „Trening" w dolnym menu (decyzja właściciela 2026-12-04):
// „otwiera dzisiejszy albo trwający trening". Kolejność jak na karcie dnia
// na „Dzisiaj": szkic dzisiejszego dnia planu, potem inny trwający trening,
// potem start dzisiejszej sesji, na końcu najbliższa sesja. `null` = nie ma
// czego otworzyć i użytkownik zostaje na „Dzisiaj", gdzie karta mówi dlaczego.

interface NextSession {
  day: { id: string };
  dateKey: string;
}

export type WorkoutStartDay =
  | { type: 'training'; dayId: string; dateStr: string }
  | { type: 'completed' | 'rest' | 'break'; next?: NextSession | null }
  | { type: 'preStart' };

export interface WorkoutStartInput {
  today: WorkoutStartDay;
  todayISO: string;
  now: number;
  /** Globalny wybór szkicu (`loadActiveDraft`). */
  activeDraft: ActiveWorkoutDraft | null;
  /** Szkic dzisiejszego dnia planu (`loadDraftForDay`), gdy globalny wskazuje inną sesję. */
  todayPlanDraft: ActiveWorkoutDraft | null;
  /** Ekran powrotu po przerwie czeka na wybór „lżej” albo „jak w planie”. */
  comebackPending: boolean;
}

export const resolveWorkoutStartTarget = ({
  today, todayISO, now, activeDraft, todayPlanDraft, comebackPending,
}: WorkoutStartInput): string | null => {
  if (today.type === 'training') {
    const own = [activeDraft, todayPlanDraft].find((draft) => (
      isDraftContinuableToday(draft, today.dateStr) && draft.dayId === today.dayId
    ));
    if (own) return continuableDraftTarget(own);
  }
  const other = shouldResumeWorkoutDraft(activeDraft, todayISO, now);
  if (other.resume) return other.target;
  if (comebackPending) return null;
  if (today.type === 'training') return `/workout/${today.dayId}?date=${today.dateStr}&autostart=true`;
  if ((today.type === 'completed' || today.type === 'rest') && today.next) {
    return `/workout/${today.next.day.id}?date=${today.next.dateKey}`;
  }
  return null;
};

/**
 * Dolne menu jest widoczne także w sesji. Na ekranie trwającego treningu przycisk
 * „Trening" prowadzi tam, gdzie użytkownik już jest, więc nie rusza nawigacji
 * (przeładowanie ekranu zgubiłoby pozycję przewijania i otwarte okna).
 */
export const isOnOngoingWorkout = ({
  draft, pathname, search, todayISO,
}: { draft: ActiveWorkoutDraft | null; pathname: string; search: string; todayISO: string }): boolean => {
  if (!draft || draft.completedLocally || draft.finalSyncPending) return false;
  if (pathname !== `/workout/${draft.dayId}`) return false;
  return (new URLSearchParams(search).get('date') ?? todayISO) === draft.date;
};
