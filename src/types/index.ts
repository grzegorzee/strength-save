// Centralne typy danych aplikacji Strength Save

export interface ExerciseReplacement {
  name: string;
  sets: string;
  videoUrl?: string;
  category?: string;
}

export interface SetData {
  reps: number;
  weight: number;
  completed: boolean;
  isWarmup?: boolean;
  /** Czas trwania serii w sekundach (typy 'duration' i 'weight_distance_duration', Z105). */
  durationSec?: number;
  /** Dystans w metrach (typ 'weight_distance_duration', Z105). */
  distanceM?: number;
  /** Odciążenie asysty w kg (typ 'assisted_bodyweight', Z105) — efektywne obciążenie = masa ciała minus asysta. */
  assistWeight?: number;
  /** Znacznik LWW per seria, wspólny dla telefonu, web, Watch i Garmin. */
  updatedAt?: number;
  /** Deterministyczny tie-break, gdy dwa eventy mają ten sam updatedAt. */
  updatedEventId?: string;
  /** Wartości wpisała apka (prefill: historia, cel, rampa), user ich nie dotknął.
   *  Żyje tylko w szkicu sesji (IDB); każda edycja usera ją zdejmuje, zapis do
   *  chmury ją odrzuca. „Zakończ” nie zalicza takiej serii automatycznie. */
  prefilled?: true;
}

// Metryki autoregulacji per ćwiczenie (Faza 2 — model RZA). Wszystkie opcjonalne:
// stare treningi bez nich działają bez zmian, a plany które ich nie używają po prostu ich nie wpisują.
export interface ExerciseMetrics {
  /** RPE najtrudniejszej serii (5-10, krok 0.5). 8 = ~2 powt. w zapasie. */
  rpe?: number;
  /** Ból stawowy 0-10. 0-2 OK, 3 obserwuj, 4+ odciąż. */
  pain?: number;
  /** Jakość techniki 1-5. 5 = pełny ROM i kontrola. */
  quality?: number;
}

export interface ExerciseProgress {
  exerciseId: string;
  sets: SetData[];
  notes?: string;
  // Snapshot nazwy ćwiczenia z momentu treningu. Dzięki temu historia wyświetla się
  // poprawnie nawet po zmianie/nadpisaniu planu (exerciseId jest niestabilne między planami).
  name?: string;
  // Metryki autoregulacji (opcjonalne, patrz ExerciseMetrics).
  rpe?: number;
  pain?: number;
  quality?: number;
}

/** Ocena sesji po treningu (kciuk gora/dol) — Runna pakiet 1. */
export type WorkoutSessionRating = 'up' | 'down';
/** Chipsy powodow przy kciuku w dol (zero pol tekstowych). */
export type WorkoutSessionRatingReason = 'too_heavy' | 'too_long' | 'weak_day';

export interface WorkoutSession {
  id: string;
  userId: string;
  dayId: string;
  date: string;
  exercises: ExerciseProgress[];
  completed: boolean;
  notes?: string;
  cycleId?: string;
  skippedExercises?: string[];
  // Snapshot etykiety dnia z momentu treningu (jak wyżej — odporność na zmianę planu).
  dayName?: string;
  dayFocus?: string;
  // Czas trwania treningu w sekundach (od startu do zakończenia) — pokazywany w podsumowaniu.
  durationSec?: number;
  // Znaczniki czasu (ms) — backup do policzenia czasu trwania niezależnie od durationSec.
  startedAt?: number;
  completedAt?: number;
  // Optimistic concurrency fields used by offline draft sync.
  updatedAt?: number;
  revision?: number;
  // Klucz idempotencji ostatniego zapisu — lost-ack retry rozpoznaje własny commit.
  lastWriteId?: string;
  /** Marker spójności prywatnego sidecara health z bieżącą rewizją bazy. */
  healthSidecarRevision?: number;
  healthSidecarPresent?: boolean;
  /** Tag wsadu importu CSV (Z110) — hash pliku; cofnięcie importu = delete wg tego pola. */
  importBatchId?: string;
  /** Ocena sesji 1 tapem po zakonczeniu treningu (spec A1). Brak = user nie ocenil. */
  sessionRating?: WorkoutSessionRating;
  /** Powody przy kciuku w dol; sygnal dla silnika progresji (spec A2). */
  sessionRatingReasons?: WorkoutSessionRatingReason[];
}

export interface BodyMeasurement {
  id: string;
  userId: string;
  date: string;
  weight?: number;
  armLeft?: number;
  armRight?: number;
  chest?: number;
  waist?: number;
  /** Obwód brzucha na wysokości pępka (2026-12-15); talia = najwęższe miejsce. */
  abdomen?: number;
  hips?: number;
  thighLeft?: number;
  thighRight?: number;
  calfLeft?: number;
  calfRight?: number;
  /** Epoch ms wykonania pomiaru (2026-08-13); brak = pomiar sprzed tej wersji. */
  recordedAt?: number;
  /** T13a: zdjęcie sylwetki — download URL z tokenem (czyta tylko owner+admin dokumentu). */
  photoUrl?: string;
  /** T13a: ścieżka pliku w Storage (body-photos/{uid}/...) — do GDPR cleanup. */
  photoPath?: string;
  /** Generacja jawnej zgody zdrowotnej, która autoryzowała zapis. */
  healthEpoch?: number;
}
