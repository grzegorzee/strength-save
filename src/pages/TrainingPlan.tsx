import { useNavigate } from 'react-router-dom';
import type { TrainingDay, Weekday } from '@/data/trainingPlan';
import { useTrainingPlan } from '@/hooks/useTrainingPlan';
import { useFirebaseWorkouts } from '@/hooks/useFirebaseWorkouts';
import { useActivities } from '@/hooks/useActivities';
import { AddCardioDialog } from '@/components/AddCardioDialog';
import { WeekReportCard } from '@/components/WeekReportCard';
import { useWeekActivitySummary } from '@/hooks/useWeekActivitySummary';
import { unifiedToManual, type ManualActivity } from '@/lib/manual-activity';
import { useRecordHistory } from '@/hooks/useRecordHistory';
import { usePlanEnd } from '@/hooks/usePlanEnd';
import { usePlanCycles } from '@/hooks/usePlanCycles';
import { useCurrentUser } from '@/contexts/UserContext';
import { TrainingDayCard } from '@/components/TrainingDayCard';
import { StravaActivityCard } from '@/components/StravaActivityCard';
import { useState, useMemo, useCallback } from 'react';
import { CalendarX2, CalendarDays, ChevronLeft, ChevronRight, Dumbbell, Pencil, CheckCircle, HeartPulse, RefreshCw, Plane, Library, Settings2 } from 'lucide-react';
import { cn, formatLocalDate, formatLocalDateLabel, parseLocalDate, parseLocalDateSafe } from '@/lib/utils';
import { buildTrainingSchedule, computePlanProgressPercent, countRemainingWorkouts, getStartOfPlanWeek, orderTimelineDayKeys, planWeekNumberForDate, startOfLocalDay } from '@/lib/plan-schedule';
import { buildWorkoutResolver } from '@/lib/exercise-name-resolver';
import { buildWorkoutRoute, findWorkoutForRoute } from '@/lib/workout-lookup';
import { useTranslation } from '@/contexts/LanguageContext';
import { displayDayNameForDate, localizeDayName, localizeFocus } from '@/lib/plan-i18n';
import { dateLocale } from '@/i18n';
import { useToast } from '@/hooks/use-toast';
import { VacationDialog } from '@/components/VacationDialog';
import { buildVacationMode, isVacationActive, type VacationActivity } from '@/lib/vacation-mode';
import { isPlannedDateBlocked } from '@/lib/plan-date-block';
import { buildReducedMode, isReducedModeActive, type ReducedModeLevel } from '@/lib/reduced-mode';
import { ReducedModeDialog } from '@/components/ReducedModeDialog';
import { PlanNextStepCard } from '@/components/PlanNextStepCard';
import { PreStartCard } from '@/components/PreStartCard';
import { buildPreStartInfo } from '@/lib/plan-prestart';
import { EmptyStateIllustration } from '@/components/EmptyState';
import { Button } from '@/components/ui/button';
import { getEmptyStateImageUrl } from '@/lib/exercise-media';
import { HybridWeekStrip } from '@/components/HybridWeekStrip';
import { DeloadBanner } from '@/components/DeloadBanner';
import { RescheduleSheet } from '@/components/RescheduleSheet';
import { weekdayOfDate } from '@/lib/plan-schedule';
import { getPreFirstWorkoutDates } from '@/lib/first-workout-schedule';
import { buildPlanNextStep } from '@/lib/plan-next-step';
import { buildDayLoadMap, findNextPlannedDate } from '@/lib/plan-day-load';
import { buildActiveCyclePreview } from '@/lib/cycle-insights';
import { repeatPlanSource, startCycleWithPlan } from '@/lib/cycle-actions';
import { buildPlanEventEmitter } from '@/lib/user-events';
import { selectCompletedWorkouts } from '@/lib/completed-workouts';
import type { LanguageCode } from '@/i18n';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

// ── Custom grid calendar matching mockup ──
const JS_DAY_TO_WEEKDAY: Record<number, Weekday> = {
  0: 'sunday',
  1: 'monday',
  2: 'tuesday',
  3: 'wednesday',
  4: 'thursday',
  5: 'friday',
  6: 'saturday',
};

interface PlanCalendarProps {
  selectedDate?: Date;
  onSelectDate: (date: Date) => void;
  completedDates: Date[];
  trainingDates: Date[];
  stravaDates: Date[];
  lang: LanguageCode;
}

const PlanCalendar = ({ selectedDate, onSelectDate, completedDates, trainingDates, stravaDates, lang }: PlanCalendarProps) => {
  const { t } = useTranslation();
  const [viewMonth, setViewMonth] = useState(() => selectedDate || new Date());

  const year = viewMonth.getFullYear();
  const month = viewMonth.getMonth();
  const todayStr = formatLocalDate(new Date());

  const completedSet = useMemo(() => new Set(completedDates.map(formatLocalDate)), [completedDates]);
  const trainingSet = useMemo(() => new Set(trainingDates.map(formatLocalDate)), [trainingDates]);
  const stravaSet = useMemo(() => new Set(stravaDates.map(formatLocalDate)), [stravaDates]);

  const days = useMemo(() => {
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    // Monday = 0, Sunday = 6
    const startOffset = (firstDay.getDay() + 6) % 7;
    const cells: { date: Date; dateStr: string; isCurrentMonth: boolean }[] = [];

    // Previous month fill
    for (let i = startOffset - 1; i >= 0; i--) {
      const d = new Date(year, month, -i);
      cells.push({ date: d, dateStr: formatLocalDate(d), isCurrentMonth: false });
    }
    // Current month
    for (let d = 1; d <= lastDay.getDate(); d++) {
      const date = new Date(year, month, d);
      cells.push({ date, dateStr: formatLocalDate(date), isCurrentMonth: true });
    }
    // Next month fill (to complete grid)
    while (cells.length % 7 !== 0) {
      const d = new Date(year, month + 1, cells.length - startOffset - lastDay.getDate() + 1);
      cells.push({ date: d, dateStr: formatLocalDate(d), isCurrentMonth: false });
    }
    return cells;
  }, [year, month]);

  const weekdayLabels = useMemo(() => {
    // 2024-01-01 to poniedziałek; generujemy 7 krótkich nazw dni w bieżącym locale.
    return Array.from({ length: 7 }, (_, i) =>
      new Date(2024, 0, 1 + i).toLocaleDateString(dateLocale(lang), { weekday: 'short' }),
    );
  }, [lang]);

  const prevMonth = useCallback(() => setViewMonth(new Date(year, month - 1, 1)), [year, month]);
  const nextMonth = useCallback(() => setViewMonth(new Date(year, month + 1, 1)), [year, month]);

  return (
    <div>
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <span className="text-sm font-bold capitalize">{viewMonth.toLocaleDateString(dateLocale(lang), { month: 'long' })} {year}</span>
        <div className="flex gap-1">
          <button
            type="button"
            onClick={prevMonth}
            aria-label={t('range.prevMonth')}
            className="w-7 h-7 min-w-11 min-h-11 rounded-md bg-surface-low text-muted-foreground flex items-center justify-center hover:text-primary transition-colors text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >‹</button>
          <button
            type="button"
            onClick={nextMonth}
            aria-label={t('range.nextMonth')}
            className="w-7 h-7 min-w-11 min-h-11 rounded-md bg-surface-low text-muted-foreground flex items-center justify-center hover:text-primary transition-colors text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >›</button>
        </div>
      </div>

      {/* Weekday headers */}
      <div className="grid grid-cols-7 mb-2">
        {weekdayLabels.map((label, i) => (
          <span key={i} className="text-center text-[11px] font-bold uppercase tracking-wider text-muted-foreground py-1">{label}</span>
        ))}
      </div>

      {/* Day grid */}
      <div className="grid grid-cols-7 gap-1">
        {days.map(({ date, dateStr, isCurrentMonth }) => {
          const isToday = dateStr === todayStr;
          const isSelected = selectedDate && formatLocalDate(selectedDate) === dateStr;
          const isCompleted = completedSet.has(dateStr);
          const isTraining = trainingSet.has(dateStr);
          const isStrava = stravaSet.has(dateStr);

          return (
            <button
              key={dateStr}
              onClick={() => onSelectDate(date)}
              className={cn(
                "w-full aspect-square rounded-[10px] flex items-center justify-center text-xs font-semibold transition-all duration-150 cursor-pointer",
                !isCurrentMonth && "text-muted-foreground/25",
                isCurrentMonth && !isCompleted && !isTraining && !isStrava && "text-muted-foreground/80 hover:bg-surface-high",
                isCompleted && "bg-fitness-success/15 text-fitness-success font-bold",
                !isCompleted && isTraining && "ring-2 ring-inset ring-primary/40 text-primary",
                !isCompleted && !isTraining && isStrava && "ring-2 ring-inset ring-orange-500/40 text-orange-500",
                isToday && !isCompleted && "text-primary font-extrabold",
                isSelected && "bg-primary/20 ring-2 ring-primary"
              )}
            >
              {date.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
};

const TrainingPlan = () => {
  const navigate = useNavigate();
  const { t, lang } = useTranslation();
  const { uid, canUseStrava, profile } = useCurrentUser();
  const [managePlan, setManagePlan] = useState(false);
  const reads = useFirebaseWorkouts(uid, { measurements: 'none', workouts: managePlan ? 'full' : 'recent' });
  const { getLatestWorkout, workouts, backfillHistoricalWorkouts } = reads;
  const { plan: trainingPlan, isLoaded: planIsLoaded, isCustom, planError, hasServerSnapshot: planFromServer, planStartDate, currentWeek: hookCurrentWeek, planDurationWeeks, weeksRemaining, isPlanExpired, savePlan, reducedMode, setReducedMode, vacation, setVacation, scheduleOverrides, moveScheduledDay, skippedDates, setDaySkipped, progression, saveDeloadDecision, planStatus, planName, setPlanStatus } = useTrainingPlan(uid);
  const { toast } = useToast();
  // C-T1: wejście w tryb urlopu z ekranu Planu (dotąd dialog istniał tylko na
  // Dashboardzie i to wyłącznie jako badge JUŻ aktywnego urlopu).
  const todayISOForVacation = formatLocalDate(new Date());
  const [vacationOpen, setVacationOpen] = useState(false);
  const handleVacationEnable = (startISO: string, days: number, activity: VacationActivity) => {
    setVacationOpen(false);
    const mode = buildVacationMode(startISO, days, activity);
    void (async () => {
      const result = await setVacation(mode);
      if (result.success) {
        const fmtDate = (iso: string) => formatLocalDateLabel(iso, dateLocale(lang), { day: 'numeric', month: 'long' });
        toast({ title: t('vac.toastOn', { from: fmtDate(mode.startDate), to: fmtDate(mode.endDate), weeks: mode.extendedWeeks }) });
      }
    })();
  };
  const handleVacationCancel = () => {
    setVacationOpen(false);
    void (async () => {
      const result = await setVacation(null);
      if (result.success) toast({ title: t('vac.toastOff') });
    })();
  };
  // C-T3: tryb "nie na 100%" dostępny z Planu (dotąd Dashboard/Profil).
  const [reducedOpen, setReducedOpen] = useState(false);
  const handleReducedEnable = (level: ReducedModeLevel, days: number) => {
    setReducedOpen(false);
    const mode = buildReducedMode(level, days, todayISOForVacation);
    void (async () => {
      const result = await setReducedMode(mode);
      if (result.success) {
        const endLabel = formatLocalDateLabel(mode.endDate, dateLocale(lang), { day: 'numeric', month: 'long' });
        toast({ title: t('rmode.toastOn', { date: endLabel }) });
      }
    })();
  };
  const handleReducedDisable = () => {
    setReducedOpen(false);
    void (async () => {
      const result = await setReducedMode(null);
      if (result.success) toast({ title: t('rmode.toastOff') });
    })();
  };

  const { cycles, isLoaded: cyclesLoaded, createActiveCycle, archiveCurrentPlan } = usePlanCycles(uid);

  const resolver = useMemo(() => buildWorkoutResolver(trainingPlan, cycles, lang), [trainingPlan, cycles, lang]);
  const records = useRecordHistory(uid, reads, resolver);
  const { askToEnd, isEndingPlan, endPlanDialog } = usePlanEnd({
    uid, currentPlan: trainingPlan, planStartDate, planDurationWeeks, workouts: records.sessions,
    archiveCurrentPlan, backfillHistoricalWorkouts, setPlanStatus, recordsReady: records.ready,
  });

  // C-T4: jedna karta decyzyjna końca planu — to samo źródło co Dashboard/Cykle.
  const activeCycleRaw = cycles.find((cycle) => cycle.status === 'active') || null;
  const liveActiveCycle = buildActiveCyclePreview(activeCycleRaw, workouts, undefined, { scheduleOverrides });
  const previousCompletedCycle = cycles.find((cycle) => cycle.status === 'completed') || null;
  const planNextStep = useMemo(() => buildPlanNextStep({
    hasPlan: trainingPlan.length > 0,
    isPlanExpired,
    weeksRemaining,
    currentWeek: hookCurrentWeek,
    planDurationWeeks,
    activeCycle: liveActiveCycle,
    previousCompletedCycle,
    lang,
    planStatus,
  }), [trainingPlan.length, isPlanExpired, weeksRemaining, hookCurrentWeek, planDurationWeeks, liveActiveCycle, previousCompletedCycle, lang, planStatus]);
  const [isRepeating, setIsRepeating] = useState(false);
  const handleRepeatPlan = async () => {
    const source = repeatPlanSource(trainingPlan, planDurationWeeks, activeCycleRaw);
    if (source.days.length === 0) return;
    setIsRepeating(true);
    const res = await startCycleWithPlan(source.days, source.durationWeeks, {
      lang,
      uid, currentPlan: trainingPlan, planStartDate, planDurationWeeks, workouts,
      ...(planStatus !== 'none' ? { planStatus } : {}),
      archiveCurrentPlan, savePlan, createActiveCycle, backfillHistoricalWorkouts,
      emitPlanEvent: buildPlanEventEmitter(uid),
    });
    setIsRepeating(false);
    toast(res.success
      ? { title: t('cycles.repeatStarted') }
      : { title: t('cycles.repeatFailed'), variant: 'destructive' });
  };

  // D-T3: Plan przejmuje przełożenia i pomijanie dni (dotąd tylko timeline
  // Dashboardu, który zszedł w D-T2). Sheet domykamy PRZED mutacją (lekcja b.92).
  const [rescheduleFrom, setRescheduleFrom] = useState<string | null>(null);
  const handleRescheduleSelect = async (toDateISO: string) => {
    const fromDateISO = rescheduleFrom;
    if (!fromDateISO) return;
    setRescheduleFrom(null);
    // WP-B (X28, domknięcie w batchu 2): planStartDateISO idzie do silnika —
    // cel przed startem planu odpada w buildScheduleMove (before-start), a
    // toast "ukończony trening" pokazuje się TYLKO dla powodów completed-*.
    const result = await moveScheduledDay(fromDateISO, toDateISO, { completedDates: completedDateKeys, planStartDateISO: planStartDate });
    const completedBlocked = result.reason === 'completed-source' || result.reason === 'completed-target';
    toast(result.success
      ? { title: t(result.swapped ? 'reschedule.swapped' : 'reschedule.moved') }
      : { title: t(completedBlocked ? 'reschedule.completedBlocked' : 'reschedule.failed'), variant: 'destructive' });
  };
  const handleToggleSkip = async (dateISO: string) => {
    const skipped = skippedDates.includes(dateISO);
    const result = await setDaySkipped(dateISO, !skipped);
    if (result.success) {
      toast({ title: skipped ? t('skipday.toastRestored') : t('skipday.toastSkipped') });
    }
  };
  // Z112: zunifikowane cardio (Strava + wpisy manualne) w kalendarzu.
  const {
    activities: unifiedActivities,
    connection: stravaConnection,
    addActivity,
    updateActivity,
    deleteActivity,
  } = useActivities(uid, canUseStrava);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(new Date());
  const [cardioDialog, setCardioDialog] = useState<{ open: boolean; edit: ManualActivity | null; defaultDate?: string }>({ open: false, edit: null });
  const visibleActivities = useMemo(
    () => unifiedActivities.filter(a => a.source === 'manual' || stravaConnection.connected),
    [unifiedActivities, stravaConnection.connected],
  );
  const completedWorkouts = useMemo(() => selectCompletedWorkouts(workouts), [workouts]);

  // Bug 51: safe parse nad surowymi rekordami — jedna semantycznie niemożliwa
  // data ('2026-02-30' przechodzi regex guardu) nie może położyć route'a planu.
  const completedDates = completedWorkouts
    .map(w => parseLocalDateSafe(w.date))
    .filter((d): d is Date => d !== null);

  // WP-A (X27): te same daty jako zbiór ISO — guard przełożeń (disabled targety
  // w sheecie + silnik mutacji); gate na ikonie karty (:648) zostaje bez zmian.
  const completedDateKeys = useMemo(
    () => new Set(completedWorkouts.map(w => w.date)),
    [completedWorkouts],
  );

  const stravaDates = useMemo(() =>
    // Bug 51: dokumenty Strava idą bez guarda odczytu (useStrava mapuje 1:1) —
    // safe parse zamiast RangeError na złej dacie.
    visibleActivities.map(a => parseLocalDateSafe(a.date)).filter((d): d is Date => d !== null),
    [visibleActivities]
  );

  const today = useMemo(() => new Date(), []);
  const startDate = useMemo(
    () => getStartOfPlanWeek(planStartDate ? parseLocalDate(planStartDate) : today),
    [planStartDate, today],
  );
  // WP-A (X29): overrides + start planu idą do harmonogramu — timeline, badge
  // NASTĘPNY i kropki kalendarza pokazują przełożenia tak samo jak Dashboard
  // (jeden kanoniczny resolver, koniec rozjazdu widoków z builda 116).
  const schedule = useMemo(
    () => buildTrainingSchedule(trainingPlan, startDate, planDurationWeeks, {
      overrides: scheduleOverrides,
      planStartDateISO: planStartDate,
    }),
    [trainingPlan, startDate, planDurationWeeks, scheduleOverrides, planStartDate],
  );
  const trainingDates = useMemo(() => schedule.map(s => s.date), [schedule]);

  // Plan not started yet (start date in the future) → week 0, no progress.
  const planStarted = getStartOfPlanWeek(today).getTime() >= startDate.getTime();
  // WP-F (X35a): karta pre-start (to samo wyliczenie co Dashboard).
  const preStart = useMemo(
    () => buildPreStartInfo({ planDays: trainingPlan, planStartDate, today: startOfLocalDay(today), scheduleOverrides }),
    [trainingPlan, planStartDate, today, scheduleOverrides],
  );

  // T17: te same liczby co kafle Ukończone/Pozostało (hoisting bez zmiany
  // parametrów) napędzają też procent postępu.
  const completedInPlan = useMemo(
    () => completedWorkouts.filter(w => !planStartDate || w.date >= planStartDate).length,
    [completedWorkouts, planStartDate],
  );
  const remainingWorkouts = useMemo(
    () => (planStartDate ? countRemainingWorkouts({
      planDays: trainingPlan,
      today: new Date(),
      planStartDate: parseLocalDate(planStartDate),
      durationWeeks: planDurationWeeks,
      completedDates: new Set(completedWorkouts.map(w => w.date)),
      skippedDates,
      // F2: ten sam resolver co Dashboard i push (urlop 'none' / pauza; mains_only się liczy).
      isDateBlocked: (key) => isPlannedDateBlocked(key, { vacation, reducedMode }),
      overrides: scheduleOverrides,
    }) : 0),
    [trainingPlan, planStartDate, planDurationWeeks, completedWorkouts, skippedDates, vacation, reducedMode, scheduleOverrides],
  );
  const actualCurrentWeek = planStarted ? Math.max(1, Math.min(planDurationWeeks, hookCurrentWeek)) : 0;
  const selectedOrToday = selectedDate || today;
  // Bug 12 (X30): rachunek kalendarzowy zamiast ms (DST zanizalo numer o 1).
  const selectedWeekNumber = planWeekNumberForDate(startDate, selectedOrToday);
  const isHistoricalWeek = selectedWeekNumber < 1;
  const displayWeek = isHistoricalWeek ? 0 : Math.max(1, Math.min(planDurationWeeks, selectedWeekNumber));

  const { selectedWeekStart, selectedWeekEnd } = useMemo(() => {
    if (isHistoricalWeek) {
      const weekStart = getStartOfPlanWeek(selectedOrToday);
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekStart.getDate() + 6);
      return { selectedWeekStart: weekStart, selectedWeekEnd: weekEnd };
    }

    const weekStart = new Date(startDate);
    weekStart.setDate(startDate.getDate() + (displayWeek - 1) * 7);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    return { selectedWeekStart: weekStart, selectedWeekEnd: weekEnd };
  }, [displayWeek, isHistoricalWeek, selectedOrToday, startDate]);
  const selectedWeekStartMs = selectedWeekStart.getTime();
  const selectedWeekEndMs = selectedWeekEnd.getTime();

  const selectedWeekTrainingDates = useMemo(() => {
    if (isHistoricalWeek) return [];
    return schedule.filter(s => {
      const dateMs = s.date.getTime();
      return dateMs >= selectedWeekStartMs && dateMs <= selectedWeekEndMs;
    });
  }, [isHistoricalWeek, schedule, selectedWeekEndMs, selectedWeekStartMs]);

  const getWorkoutForDate = (date: Date, dayId?: string) => {
    const dateStr = formatLocalDate(date);
    return findWorkoutForRoute(workouts, {
      dayId,
      date: dateStr,
      allowDateFallback: true,
    });
  };

  const workoutToDay = useCallback((workout: typeof workouts[number]): TrainingDay => {
    const label = resolver.resolveDayLabel(workout);
    const date = parseLocalDate(workout.date);
    return {
      id: workout.dayId,
      dayName: label.dayName,
      weekday: JS_DAY_TO_WEEKDAY[date.getDay()],
      focus: label.focus,
      exercises: workout.exercises.map(exercise => ({
        id: exercise.exerciseId,
        name: resolver.resolveExerciseName(workout, exercise.exerciseId),
        sets: t('card.setsCount', { n: exercise.sets.filter(set => !set.isWarmup).length }),
        instructions: [],
      })),
    };
  }, [resolver, t]);

  const getDayOfWeekName = (dateStr: string) => {
    const d = parseLocalDate(dateStr);
    const long = d.toLocaleDateString(dateLocale(lang), { weekday: 'long' });
    const short = d.toLocaleDateString(dateLocale(lang), { weekday: 'short' });
    return { long, short };
  };

  // T17: procent z treningów (ukończone / (ukończone + pozostałe)), nie z numeru
  // tygodnia — w trakcie tygodnia 12/12 z czekającym piątkiem pokazywał 100%.
  const progressPercent = computePlanProgressPercent({
    completedCount: completedInPlan,
    remainingCount: remainingWorkouts,
    planStarted,
    // WP-B (X29): obrona w głębi — brak daty startu = 0%, nie 100%.
    planStartDate,
  });

  // Fala 2: pasek obciążenia dnia (tonaż względem max tygodnia, tylko ukończone
  // treningi) + wyznaczenie dnia NASTĘPNY (najwyżej jeden w widocznym tygodniu).
  const selectedWeekStartISO = formatLocalDate(selectedWeekStart);
  const selectedWeekEndISO = formatLocalDate(selectedWeekEnd);
  const weekActivityRefresh = useMemo(() => JSON.stringify([
    workouts.filter(w => w.date >= selectedWeekStartISO && w.date <= selectedWeekEndISO)
      .map(w => [w.id, w.revision, w.updatedAt, w.completed, w.durationSec]),
    unifiedActivities.filter(a => a.date >= selectedWeekStartISO && a.date <= selectedWeekEndISO)
      .map(a => [a.id, a.source, a.type, a.date, a.movingTime, a.elapsedTime]),
  ]), [workouts, unifiedActivities, selectedWeekStartISO, selectedWeekEndISO]);
  const { summary: weekActivity, status: weekActivityStatus, retry: retryWeekActivity } = useWeekActivitySummary(
    planIsLoaded && cyclesLoaded ? uid : '', selectedWeekStartISO, selectedWeekEndISO,
    Boolean(canUseStrava && profile?.uid === uid && profile.stravaConnected), weekActivityRefresh,
  );
  const dayLoadMap = useMemo(
    () => buildDayLoadMap(workouts, selectedWeekStartISO, selectedWeekEndISO),
    [workouts, selectedWeekStartISO, selectedWeekEndISO],
  );
  // WP-C (X28): NASTĘPNY liczony GLOBALNIE z pełnego harmonogramu planu (nie
  // z widocznego tygodnia) — dokładnie jedna data w całym planie ma badge;
  // wcześniej każdy przyszły tydzień pokazywał "następny" na pierwszym dniu.
  // Dni sprzed pierwszego treningu (kreator wpisał je do skippedDates) nie są
  // odpuszczonymi treningami: dzień pokazuje się jak odpoczynek, bez karty.
  const preFirstWorkoutDates = useMemo(
    () => getPreFirstWorkoutDates({ planDays: trainingPlan, planStartDate, skippedDates, scheduleOverrides }),
    [trainingPlan, planStartDate, skippedDates, scheduleOverrides],
  );

  const nextPlannedDate = useMemo(() => {
    const scheduleDates = schedule.map((s) => formatLocalDate(s.date));
    // F2: urlop / pauza — dzień w przerwie nie jest "następnym" (wspólny resolver z Dashboardem i pushem).
    return findNextPlannedDate(scheduleDates, completedDateKeys, skippedDates, todayISOForVacation,
      (date) => isPlannedDateBlocked(date, { vacation, reducedMode }));
  }, [schedule, completedDateKeys, skippedDates, todayISOForVacation, vacation, reducedMode]);

  // Fala 2: linia statystyk banera decyzji — WYŁĄCZNIE realne dane aktywnego
  // cyklu (mockup "96% attendance · 24 PRs"); brak cyklu = brak linii.
  const decideStats = liveActiveCycle?.stats
    ? t('trainingplan.decideStats', { attendance: liveActiveCycle.stats.completionRate, prs: liveActiveCycle.stats.prs.length })
    : undefined;

  // WP-B (X29): gate ładowania — koniec flasha "100% -> 0%". Workouts są
  // dostępne od pierwszego frame'a (modułowy store), a plan dopiero po
  // snapshotcie; przy planStartDate=null completedInPlan łapał wszystkie
  // ukończone sesje i remainingWorkouts=0 dawało 100%. Wzorzec i klasy 1:1
  // z Dashboard.tsx. Spinner nie zawiśnie: oba isLoaded są ustawiane też w
  // error-handlerach hooków (useTrainingPlan/usePlanCycles).
  if (!planIsLoaded || !cyclesLoaded) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-pulse text-muted-foreground">{t('common.loading')}</div>
      </div>
    );
  }

  if (planError && !isCustom && !planFromServer) {
    return (
      <div role="alert" className="mx-auto flex min-h-64 max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-destructive">{t('trainingplan.loadError')}</p>
        <Button type="button" variant="outline" onClick={() => window.location.reload()}>
          {t('gate.retry')}
        </Button>
      </div>
    );
  }

  // WP-PLANS-1 (X27): plan zakończony — pusty stan z CTA zamiast timeline
  // z martwego planu (dashboard/plan/day nie planują po 'ended').
  if (planStatus === 'ended') {
    return (
      <div className="space-y-5" data-testid="plan-ended-empty">
        {/* WP-F (X28): ilustracja pustego stanu "brak aktywnego planu" (pro-look);
            dekoracyjna — błąd pliku = ekran jak dotąd (karta decyzji zostaje). */}
        <EmptyStateIllustration src={getEmptyStateImageUrl('no-plan')} />
        {planNextStep && (
          <PlanNextStepCard
            step={planNextStep}
            uid={uid}
            planStartDate={planStartDate}
            canRepeat={trainingPlan.length > 0}
            isRepeating={isRepeating}
            onRepeat={handleRepeatPlan}
            testId="plan-next-step"
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* ── S1: blok tytułu (fala 2, mockup 1b: display + mono chip + pasek + meta) ── */}
      <div className="space-y-3">
        {/* T16: na wąskich ekranach kontrolki schodzą w osobny rząd pod tytuł
            (flex-wrap łamał badge pod przyciski); jedna rodzina stylów h-9. */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2.5 min-w-0">
              <h2 className="eyebrow-mono text-primary whitespace-nowrap shrink-0">
                {/* WP-F (X35a): tydzień przed startem planu = "Przed startem", nie "Historia". */}
                {isHistoricalWeek
                  ? t(planStarted ? 'trainingplan.history' : 'trainingplan.preStart')
                  : t('trainingplan.weekOf', { current: displayWeek, total: planDurationWeeks })}
              </h2>
            </div>
            {/* WP-PLANS-2 (X27): nazwa planu usera pod tytułem (jeśli nadana). */}
            {planName && <p className="mt-0.5 truncate text-sm text-muted-foreground">{planName}</p>}
          </div>
          <DropdownMenu onOpenChange={open => { if (open) setManagePlan(true); }}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-testid="plan-manage-trigger"
                disabled={isEndingPlan}
                className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-surface-high px-3.5 text-[13px] font-medium text-foreground/80 transition-colors hover:bg-surface-highest focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Settings2 className="h-4 w-4 text-muted-foreground" aria-hidden />
                {t('trainingplan.manage')}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52 max-w-[calc(100vw-2rem)] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto">
              <DropdownMenuItem data-testid="plan-cycles-link" onSelect={() => navigate('/cycles')}>
                <RefreshCw className="mr-2 h-4 w-4" aria-hidden />
                {t('dash.cycles')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => navigate('/plan/edit')}>
                <Pencil className="mr-2 h-4 w-4" aria-hidden />
                {t('trainingplan.edit')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => navigate('/exercises')}>
                <Library className="mr-2 h-4 w-4" aria-hidden />
                {t('nav.exercises')}
              </DropdownMenuItem>
              {trainingPlan.length > 0 && planStartDate && planStatus === 'active' && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => { void askToEnd(true); }}>
                    <RefreshCw className="mr-2 h-4 w-4 shrink-0" aria-hidden />
                    {t('cycles.endPlanConfirmAction')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => { void askToEnd(false); }}>
                    <CalendarX2 className="mr-2 h-4 w-4 shrink-0" aria-hidden />
                    {t('cycles.endPlan')}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {endPlanDialog}
        </div>

        {/* Pasek postępu planu (pełna szerokość, T17: procent z treningów) */}
        <div className="w-full h-1.5 bg-surface-high rounded-full overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-primary-light to-primary transition-all duration-500"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        {/* Meta: program + postęp (dawne kafle statystyk zwinięte do jednej linii) */}
        <div className="space-y-0.5">
          <p className="text-[12.5px] text-muted-foreground">
            {t('trainingplan.programSummary', { weeks: planDurationWeeks, days: trainingPlan.map(d => localizeDayName(d.dayName, lang)).join(', ') })}
          </p>
          <p className="text-[12.5px] text-muted-foreground">
            {t('trainingplan.metaProgress', { done: completedInPlan, left: remainingWorkouts, percent: progressPercent })}
          </p>
        </div>
      </div>

      {/* C-T4: jedna karta decyzyjna końca planu (wspólna z Dashboardem/Cyklami);
          fala 2: wariant banner (mockup "Plan ends Sunday / Decide") + realne
          statystyki cyklu. Testid, emisja zdarzenia i komplet akcji bez zmian. */}
      {planNextStep && (
        <PlanNextStepCard
          step={planNextStep}
          uid={uid}
          planStartDate={planStartDate}
          canRepeat={trainingPlan.length > 0}
          isRepeating={isRepeating}
          onRepeat={handleRepeatPlan}
          testId="plan-next-step"
          variant="banner"
          statsLine={decideStats}
        />
      )}

      {/* D-T3: decyzja deload mieszka na Planie (tydzień planu = dom Planu) */}
      {planStarted && (
        <DeloadBanner
          planDays={trainingPlan}
          workouts={workouts}
          currentWeek={hookCurrentWeek}
          progression={progression}
          onDecision={saveDeloadDecision}
          vacation={vacation}
          planStartDate={planStartDate}
        />
      )}

      {/* WP-F (X35a): plan jeszcze nie ruszył, a user ogląda tydzień sprzed startu —
          ta sama karta co na Dashboardzie, CTA skacze do tygodnia 1 (selectedDate
          = poniedziałek startu, istniejący mechanizm pagera). */}
      {!planStarted && isHistoricalWeek && preStart && (
        <PreStartCard
          info={preStart}
          ctaLabel={t('trainingplan.seeFirstWeek')}
          onCta={() => setSelectedDate(new Date(startDate))}
          // B1c (X70): nagłówek strony już mówi "Przed startem" — bez drugiego eyebrow.
          showEyebrow={false}
          testId="plan-prestart-card"
        />
      )}

      <div data-testid="plan-activity-summary" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-surface-low px-4 py-3 text-sm">
        {weekActivity ? <>
        <span className="font-semibold">{t('trainingplan.activity.total', { n: weekActivity.totalSessions })}</span>
        <span className="text-muted-foreground">{t('trainingplan.activity.strength', { n: weekActivity.strengthSessions })}</span>
        <span className="text-muted-foreground">{t('trainingplan.activity.cardio', { n: weekActivity.cardioSessions })}{weekActivity.cardioMinutes > 0 && ` · ${weekActivity.cardioMinutes} min`}</span>
        </> : weekActivityStatus === 'error' ? <>
          <span role="alert" className="text-muted-foreground">{t('trainingplan.activity.error')}</span>
          <Button variant="ghost" size="sm" className="min-h-11" onClick={retryWeekActivity}>{t('history.retryLoad')}</Button>
        </> : <span role="status" className="text-muted-foreground">{t('trainingplan.activity.loading')}</span>}
      </div>

      {/* ── S4: nawigacja tygodnia (mono zakres + okrągłe strzałki, mockup) ── */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-mono text-[11px] tracking-[0.1em] text-foreground/80 whitespace-nowrap">
            {selectedWeekStart.toLocaleDateString(dateLocale(lang), { day: '2-digit', month: '2-digit' })} - {selectedWeekEnd.toLocaleDateString(dateLocale(lang), { day: '2-digit', month: '2-digit', year: 'numeric' })}
          </span>
          {/* WP-C (X28): link powrotu TYLKO gdy plan wystartował i user ogląda
              inny tydzień (przy niewystartowanym actualCurrentWeek=0 dawał
              link na KAŻDYM tygodniu); styl jawnego linku, nie znacznika. */}
          {planStarted && displayWeek !== actualCurrentWeek && (
            <button
              onClick={() => setSelectedDate(new Date())}
              className="inline-flex min-h-11 items-center whitespace-nowrap px-2 text-[11px] font-medium text-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t('trainingplan.currentWeek')}
            </button>
          )}
          {!planStarted && displayWeek === 1 && planStartDate && (
            <span className="text-[11px] text-muted-foreground whitespace-nowrap">
              {t('trainingplan.startsOn', { date: formatLocalDateLabel(planStartDate, dateLocale(lang), { day: 'numeric', month: 'long' }) })}
            </span>
          )}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              const prev = new Date(selectedWeekStart);
              prev.setDate(prev.getDate() - 7);
              setSelectedDate(prev);
            }}
            aria-label={t('trainingplan.prevWeek')}
            className="w-8 h-8 min-w-11 min-h-11 rounded-full bg-surface-high text-foreground/80 flex items-center justify-center hover:bg-surface-highest hover:text-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              const next = new Date(selectedWeekStart);
              next.setDate(next.getDate() + 7);
              setSelectedDate(next);
            }}
            aria-label={t('trainingplan.nextWeek')}
            className="w-8 h-8 min-w-11 min-h-11 rounded-full bg-surface-high text-foreground/80 flex items-center justify-center hover:bg-surface-highest hover:text-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Content grid */}
      <div className="grid lg:grid-cols-[1fr_300px] gap-6">
          {/* ── Left: Timeline ── */}
          <div className="space-y-1 min-w-0">
            {(() => {
              type TimelineItem =
                | { type: 'training'; scheduleItem: typeof selectedWeekTrainingDates[number]; dateStr: string }
                | { type: 'workout'; workout: typeof workouts[number]; dateStr: string }
                | { type: 'strava'; activity: typeof visibleActivities[number]; dateStr: string };

              const items: TimelineItem[] = [];

              selectedWeekTrainingDates.forEach(scheduleItem => {
                const dayPlan = trainingPlan.find(d => d.id === scheduleItem.dayId);
                if (dayPlan && !preFirstWorkoutDates.has(formatLocalDate(scheduleItem.date))) {
                  items.push({ type: 'training', scheduleItem, dateStr: formatLocalDate(scheduleItem.date) });
                }
              });

              const weekStartStr = formatLocalDate(selectedWeekStart);
              const weekEndStr = formatLocalDate(selectedWeekEnd);
              completedWorkouts
                .filter(w => w.date >= weekStartStr && w.date <= weekEndStr)
                .filter(w => !items.some(item => item.type === 'training' && item.dateStr === w.date))
                .forEach(workout => {
                  items.push({ type: 'workout', workout, dateStr: workout.date });
                });

              visibleActivities
                .filter(a => a.date >= weekStartStr && a.date <= weekEndStr)
                .forEach(activity => {
                  items.push({ type: 'strava', activity, dateStr: activity.date });
                });

              items.sort((a, b) => a.dateStr.localeCompare(b.dateStr));

              const groupedByDate = new Map<string, TimelineItem[]>();
              items.forEach(item => {
                const existing = groupedByDate.get(item.dateStr) || [];
                existing.push(item);
                groupedByDate.set(item.dateStr, existing);
              });

              // Jedna chronologia dla planu, wykonanych treningów i cardio:
              // faktyczna data malejąco, niezależnie od czasu dopisania wpisu.
              const orderedDayKeys = orderTimelineDayKeys(
                Array.from(groupedByDate.keys()),
                todayISOForVacation,
              );

              return orderedDayKeys.map((dateStr) => {
                const dayItems = groupedByDate.get(dateStr)!;
                const dateObj = parseLocalDate(dateStr);
                const dateLabel = dateObj.toLocaleDateString(dateLocale(lang), { day: 'numeric', month: 'short' });
                const dayName = getDayOfWeekName(dateStr);
                const trainingItem = dayItems.find(i => i.type === 'training') as Extract<TimelineItem, { type: 'training' }> | undefined;
                const workoutItem = dayItems.find(i => i.type === 'workout') as Extract<TimelineItem, { type: 'workout' }> | undefined;
                const stravaItems = dayItems.filter(i => i.type === 'strava') as Extract<TimelineItem, { type: 'strava' }>[];

                return (
                  <div key={dateStr} className="mb-3">
                    {/* Naprawa r1 (2026-08-21, sędzia funkcji): rząd akcji dnia
                        ZAWSZE z etykietą dnia (bez niej trzy identyczne rzędy
                        pływały bez informacji, którego dnia dotyczą), kolor /70
                        zamiast /40 (wyglądały jak wyłączone) i tap-target 44px. */}
                    <div className="flex items-center justify-between px-1">
                      {/* WP-C (X28): dzisiejszy dzień wyróżniony w liście
                          (text-primary + label "Dziś"); reszta bez zmian. */}
                      <span
                        data-testid={`plan-day-header-${dateStr}`}
                        className={cn(
                          'text-[11px] font-bold uppercase tracking-wider',
                          dateStr === todayISOForVacation ? 'text-primary' : 'text-muted-foreground',
                        )}
                      >
                        <span className="capitalize sm:hidden">{dayName.short}</span>
                        <span className="capitalize hidden sm:inline">{dayName.long}</span>, {dateLabel}
                        {dateStr === todayISOForVacation && <> · {t('trainingplan.today')}</>}
                      </span>
                      <div className="flex items-center gap-2">
                        {/* Z112: wpis cardio na wybranym dniu (także wstecz) */}
                        <button
                          onClick={(e) => { e.stopPropagation(); setCardioDialog({ open: true, edit: null, defaultDate: dateStr }); }}
                          className="flex min-h-11 items-center gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-primary transition-colors"
                          data-testid={`add-cardio-day-${dateStr}`}
                        >
                          <HeartPulse className="h-3.5 w-3.5" />
                          {t('cardio.addShort')}
                        </button>
                      </div>
                    </div>

                    {/* Cardio: Strava + wpisy manualne (Z112) */}
                    {stravaItems.map(({ activity }) => (
                      <div key={`activity-${activity.id}`} className="mb-2">
                        <StravaActivityCard
                          activity={activity}
                          showDate={false}
                          onEdit={activity.source === 'manual'
                            ? () => setCardioDialog({ open: true, edit: unifiedToManual(activity) })
                            : undefined}
                        />
                      </div>
                    ))}

                    {/* Training card */}
                    {trainingItem && (() => {
                      const dayPlan = trainingPlan.find(d => d.id === trainingItem.scheduleItem.dayId)!;
                      const workoutForDate = getWorkoutForDate(trainingItem.scheduleItem.date, dayPlan.id);
                      const trainingDateStr = formatLocalDate(trainingItem.scheduleItem.date);
                      return (
                        <TrainingDayCard
                          day={dayPlan}
                          latestWorkout={workoutForDate}
                          trainingDate={trainingItem.scheduleItem.date}
                          onReschedule={!workoutForDate?.completed
                            // WP-A (X29): data przed startem planu nie istnieje
                            // w resolverze — ikona dawałaby dead-click.
                            && trainingDateStr >= (planStartDate ?? '')
                            ? () => setRescheduleFrom(trainingDateStr)
                            : undefined}
                          skipped={skippedDates.includes(trainingDateStr)}
                          onToggleSkip={!workoutForDate?.completed
                            ? () => { void handleToggleSkip(trainingDateStr); }
                            : undefined}
                          onClick={() => navigate(workoutForDate?.completed
                            ? buildWorkoutRoute(workoutForDate, dayPlan.id)
                            : `/workout/${dayPlan.id}?date=${trainingDateStr}`
                          )}
                          isNext={trainingDateStr === nextPlannedDate}
                          loadPercent={dayLoadMap.get(trainingDateStr)}
                        />
                      );
                    })()}

                    {!trainingItem && workoutItem && (
                      <TrainingDayCard
                        day={workoutToDay(workoutItem.workout)}
                        latestWorkout={workoutItem.workout}
                        trainingDate={parseLocalDate(workoutItem.workout.date)}
                        onClick={() => navigate(buildWorkoutRoute(workoutItem.workout))}
                        loadPercent={dayLoadMap.get(workoutItem.workout.date)}
                      />
                    )}
                  </div>
                );
              });
            })()}

            {/* Fala 2: dawne kafle Tydzień/Ukończone/Pozostało zwinięte do chipu
                tygodnia i linii metaProgress w bloku tytułu (informacja zostaje). */}
          </div>

          {/* ── Right: Calendar ── */}
          <div className="hidden lg:block space-y-4">
            <div className="rounded-2xl p-5 border-0 bg-surface-low">
              <PlanCalendar
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
                completedDates={completedDates}
                trainingDates={trainingDates}
                stravaDates={stravaDates}
                lang={lang}
              />

              {/* Legend */}
              <div className="flex items-center justify-center gap-4 mt-4 text-[11px] font-semibold">
                <div className="flex items-center gap-1.5">
                  <div className="h-2 w-2 rounded-full bg-fitness-success" />
                  <span className="text-muted-foreground/70">{t('trainingplan.legendCompleted')}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="h-2 w-2 rounded-full ring-2 ring-primary/60 ring-inset" />
                  <span className="text-muted-foreground/70">{t('trainingplan.legendPlanned')}</span>
                </div>
                {canUseStrava && (
                  <div className="flex items-center gap-1.5">
                    <div className="h-2 w-2 rounded-full ring-2 ring-orange-500/60 ring-inset" />
                    <span className="text-muted-foreground/70">Strava</span>
                  </div>
                )}
              </div>
            </div>

            {/* Selected date info */}
            {selectedDate && (() => {
              const selectedDateStr = formatLocalDate(selectedDate);
              const scheduleEntry = schedule.find(s => formatLocalDate(s.date) === selectedDateStr);
              const stravaOnDate = visibleActivities.filter(a => a.date === selectedDateStr);
              const workoutForDate = getWorkoutForDate(selectedDate, scheduleEntry?.dayId);
              if (!scheduleEntry && !workoutForDate && stravaOnDate.length === 0) return null;

              const dayPlan = scheduleEntry ? trainingPlan.find(d => d.id === scheduleEntry.dayId) : null;
              const displayDay = dayPlan ?? (workoutForDate ? workoutToDay(workoutForDate) : null);

              return (
                <div className="rounded-2xl p-4 border border-primary/10 bg-primary/[0.04] space-y-3">
                  <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
                    <CalendarDays className="h-3.5 w-3.5" />
                    <span className="capitalize">
                      {selectedDate.toLocaleDateString(dateLocale(lang), { weekday: 'long', day: 'numeric', month: 'long' })}
                    </span>
                  </div>

                  {displayDay && (
                    <>
                      {/* WP-L (X30): domyslna nazwa weekday podaza za wybrana date. */}
                      <p className="text-sm text-muted-foreground">{displayDayNameForDate(displayDay.dayName, displayDay.weekday, selectedDate, lang)}: {localizeFocus(displayDay.focus, lang)}</p>
                      <div className="flex items-center gap-2">
                        {workoutForDate?.completed ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border border-0 bg-fitness-success/15 text-fitness-success">
                            <CheckCircle className="h-3 w-3" /> {t('trainingplan.statusCompleted')}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border-0 bg-surface-high text-muted-foreground">
                            <Dumbbell className="h-3 w-3" /> {t('trainingplan.statusPlanned')}
                          </span>
                        )}
                      </div>
                      <button
                        onClick={() => navigate(workoutForDate
                          ? buildWorkoutRoute(workoutForDate, scheduleEntry?.dayId)
                          : `/workout/${scheduleEntry!.dayId}?date=${selectedDateStr}`
                        )}
                        className="text-xs text-primary hover:underline font-medium"
                      >
                        {t('trainingplan.goToWorkout')}
                      </button>
                    </>
                  )}

                  {stravaOnDate.length > 0 && (
                    <div className="space-y-1.5">
                      {displayDay && <div className="exercise-card-divider" />}
                      {stravaOnDate.map(a => (
                        <div key={a.id} className="flex items-center gap-2 text-xs">
                          <div className="h-2 w-2 rounded-full bg-orange-500 shrink-0" />
                          <span className="text-muted-foreground truncate">{a.name}</span>
                          {a.distance && (
                            <span className="text-muted-foreground/70 shrink-0">
                              {(a.distance / 1000).toFixed(1)} km
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>

      {/* D-T3: pasek obciążenia hybrydowego tygodnia (dom: Plan, nie Dashboard) */}
      {!isHistoricalWeek && (
        <HybridWeekStrip
          workouts={workouts}
          activities={visibleActivities}
          weekStart={getStartOfPlanWeek(new Date())}
          maxHR={stravaConnection.estimatedMaxHR}
          plannedWeekdays={selectedWeekTrainingDates.map((s) => weekdayOfDate(s.date))}
        />
      )}

      {!isHistoricalWeek && (
        <WeekReportCard
          planDays={trainingPlan}
          workouts={workouts}
          currentWeek={hookCurrentWeek}
          planStartDate={planStartDate}
          progression={progression}
        />
      )}

      {/* ── S7: stopka trybów (mockup "Not at 100%? / Vacation"); stany aktywne
          zostają na kolorach semantycznych (reguła 8 CLAUDE.md). ── */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          data-testid="plan-reduced-open"
          onClick={() => setReducedOpen(true)}
          aria-pressed={Boolean(reducedMode && isReducedModeActive(reducedMode, todayISOForVacation))}
          className={cn(
            'flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
            reducedMode && isReducedModeActive(reducedMode, todayISOForVacation)
              ? 'border border-fitness-warning bg-fitness-warning/10 text-fitness-warning'
              : 'border-border/60 bg-surface-low text-foreground/80 hover:bg-surface-high',
          )}
        >
          <HeartPulse className={cn('h-4 w-4 shrink-0', !(reducedMode && isReducedModeActive(reducedMode, todayISOForVacation)) && 'text-muted-foreground')} aria-hidden />
          <span className="min-w-0 whitespace-normal text-center leading-tight">
            {reducedMode && isReducedModeActive(reducedMode, todayISOForVacation)
              ? t('rmode.badge', { date: formatLocalDateLabel(reducedMode.endDate, dateLocale(lang), { day: 'numeric', month: 'long' }) })
              : t('rmode.title')}
          </span>
        </button>
        <button
          type="button"
          data-testid="plan-vacation-open"
          onClick={() => setVacationOpen(true)}
          aria-pressed={Boolean(vacation && isVacationActive(vacation, todayISOForVacation))}
          className={cn(
            'flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
            vacation && isVacationActive(vacation, todayISOForVacation)
              ? 'border border-primary/40 bg-primary/10 text-primary'
              : 'border-border/60 bg-surface-low text-foreground/80 hover:bg-surface-high',
          )}
        >
          <Plane className={cn('h-4 w-4 shrink-0', !(vacation && isVacationActive(vacation, todayISOForVacation)) && 'text-muted-foreground')} aria-hidden />
          <span className="min-w-0 whitespace-normal text-center leading-tight">
            {vacation && isVacationActive(vacation, todayISOForVacation)
              ? t('vac.badge', { date: formatLocalDateLabel(vacation.endDate, dateLocale(lang), { day: 'numeric', month: 'long' }) })
              : t('vac.title')}
          </span>
        </button>
      </div>

      {/* Z112: dialog wpisu cardio (nowy z defaultDate albo edycja) */}
      <AddCardioDialog
        open={cardioDialog.open}
        onOpenChange={(open) => setCardioDialog((prev) => ({ ...prev, open }))}
        defaultDate={cardioDialog.defaultDate}
        editActivity={cardioDialog.edit}
        onAdd={addActivity}
        onUpdate={updateActivity}
        onDelete={deleteActivity}
      />

      {/* C-T1: tryb urlopu dostępny z Planu (spec C4 + audyt 2026-08-19) */}
      <VacationDialog
        open={vacationOpen}
        onOpenChange={setVacationOpen}
        vacation={vacation}
        reducedModeActive={isReducedModeActive(reducedMode, todayISOForVacation)}
        todayISO={todayISOForVacation}
        onEnable={handleVacationEnable}
        onCancel={handleVacationCancel}
      />

      {/* D-T3: przełożenie dnia planu (sheet wspólny z Dashboardem/MissedBanner) */}
      <RescheduleSheet
        open={rescheduleFrom !== null}
        onOpenChange={(open) => { if (!open) setRescheduleFrom(null); }}
        fromDateISO={rescheduleFrom}
        planDays={trainingPlan}
        overrides={scheduleOverrides}
        onSelect={handleRescheduleSelect}
        todayISO={formatLocalDate(new Date())}
        completedDates={completedDateKeys}
        planStartDateISO={planStartDate}
      />

      {/* C-T3: tryb "nie na 100%" dostępny z Planu (kolizja z urlopem jak na Dashboardzie) */}
      <ReducedModeDialog
        open={reducedOpen}
        onOpenChange={setReducedOpen}
        mode={reducedMode}
        todayISO={todayISOForVacation}
        onEnable={handleReducedEnable}
        onDisable={handleReducedDisable}
        blockedLabel={vacation && isVacationActive(vacation, todayISOForVacation) ? t('rmode.blockedByVacation') : undefined}
      />
    </div>
  );
};

export default TrainingPlan;
