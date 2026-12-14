// Wskazówki gotowych planów (planTemplates, opcja `note` helpera `ex`), PL i EN w jednym
// miejscu. Szablon zapisuje w instrukcji ćwiczenia treść PL (kanoniczną, jak cała baza),
// a localizeExerciseInstruction (data/exercise-i18n) podmienia ją na EN po treści PL.
// Moduł bez importów, żeby nie tworzyć cyklu planTemplates <-> exercise-i18n.

export interface PlanTemplateNote { pl: string; en: string }

/** Plan "FBW Sylwetka V" (tpl-v-taper-3), 2026-12-14. */
export const V_TAPER_NOTES = {
  inclineBarbell: {
    pl: 'Ustaw ławkę na 30°. Przy tym kącie górna część klatki pracuje najmocniej. Przerwa 2-3 min, RIR 1-2.',
    en: 'Set the bench to 30°. At this angle the upper chest works hardest. Rest 2-3 min, RIR 1-2.',
  },
  squat: {
    pl: 'Przerwa 2-3 min, RIR 2. Pełny zakres ruchu, brzuch napięty przez całą serię.',
    en: 'Rest 2-3 min, RIR 2. Full range of motion, keep your core braced for the whole set.',
  },
  pulldown: {
    pl: 'Nachwyt, przerwa 2 min, RIR 1-2. Szerokość chwytu ma mały wpływ na rozrost najszerszego, wybierz wygodną.',
    en: 'Overhand grip, rest 2 min, RIR 1-2. Grip width barely changes lat growth, so pick what feels comfortable.',
  },
  cableLateral: {
    pl: 'Superseria z brzuchem, przerwa ok. 90 s po rundzie. Łokieć prawie prosty, unoś do linii barku, RIR 0-1.',
    en: 'Superset with the ab exercise, rest about 90 s after each round. Keep the elbow almost straight, raise to shoulder height, RIR 0-1.',
  },
  kneeRaise: {
    pl: 'Na górze podwiń miednicę, kolana do klatki. Opuszczaj powoli przez 2-3 s, bez huśtania. To mocno angażuje dolną część brzucha.',
    en: 'At the top, curl your pelvis up and bring your knees to your chest. Lower slowly over 2-3 s, no swinging. This hits the lower abs hard.',
  },
  deadlift: {
    pl: 'Przerwa 3 min, RIR 2. Plecy neutralne, sztanga blisko nóg przez cały ruch.',
    en: 'Rest 3 min, RIR 2. Neutral back, keep the bar close to your legs the whole way.',
  },
  benchPress: {
    pl: 'Przerwa 2-3 min, RIR 1-2.',
    en: 'Rest 2-3 min, RIR 1-2.',
  },
  standingPress: {
    pl: 'Przerwa 2 min, RIR 1-2. Na stojąco barki pracują mocniej niż na siedząco.',
    en: 'Rest 2 min, RIR 1-2. Standing makes your shoulders work harder than seated.',
  },
  cableRow: {
    pl: 'Przerwa 2 min, RIR 1-2. Ściągnij łopatki na końcu ruchu.',
    en: 'Rest 2 min, RIR 1-2. Squeeze your shoulder blades together at the end of each rep.',
  },
  dumbbellLateral: {
    pl: 'Superseria z tyłem barku, przerwa ok. 90 s po rundzie. Łokieć lekko ugięty, unoś do linii barków, RIR 0-1.',
    en: 'Superset with the rear delt exercise, rest about 90 s after each round. Slight bend in the elbow, raise to shoulder height, RIR 0-1.',
  },
  reversePecDeck: {
    pl: 'Tył barku domyka szerokie barki od tyłu. Ramiona prawie proste, RIR 0-1.',
    en: 'Rear delts round out wide shoulders from behind. Arms almost straight, RIR 0-1.',
  },
  reverseCrunch: {
    pl: 'Ławka pod kątem ok. 30°, głowa wyżej. Podwiń miednicę, opuszczaj nogi powoli przez 2-3 s. Przerwa ok. 90 s.',
    en: 'Bench at about 30°, head end up. Curl your pelvis up and lower your legs slowly over 2-3 s. Rest about 90 s.',
  },
  inclineDumbbell: {
    pl: 'Ławka na 30°, przerwa 2 min, RIR 1-2. Opuszczaj hantle nisko, by mocno rozciągnąć klatkę.',
    en: 'Bench at 30°, rest 2 min, RIR 1-2. Lower the dumbbells deep for a full chest stretch.',
  },
  bulgarian: {
    pl: 'Przerwa ok. 90 s między nogami, RIR 2.',
    en: 'Rest about 90 s between legs, RIR 2.',
  },
  pullUp: {
    pl: 'Przerwa 2 min, RIR 1-2. Gdy zrobisz 3 serie po 8, dodaj obciążenie.',
    en: 'Rest 2 min, RIR 1-2. Once you hit 3 sets of 8, add weight.',
  },
  pushUp: {
    pl: 'Przerwa ok. 90 s, RIR 1-2. Przy podobnym wysiłku pompki budują klatkę podobnie jak wyciskanie.',
    en: 'Rest about 90 s, RIR 1-2. At similar effort, push-ups build the chest about as well as the bench press.',
  },
  rollout: {
    pl: 'Superseria z barkami. Zacznij od krótkiego zakresu, plecy bez wygięcia, z tygodnia na tydzień wyjeżdżaj dalej.',
    en: 'Superset with the shoulder exercise. Start with a short range, no arch in your back, and roll out a bit further each week.',
  },
} satisfies Record<string, PlanTemplateNote>;

/** Wszystkie wskazówki szablonów (źródło mapy PL -> EN). */
export const PLAN_TEMPLATE_NOTES: readonly PlanTemplateNote[] = [
  ...Object.values(V_TAPER_NOTES),
];
