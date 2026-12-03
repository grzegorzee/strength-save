import { Fragment, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  BarChart,
  Bar,
  Area,
  AreaChart,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ChipButton } from '@/components/ui/chip-button';
import { RzaMetricsCard } from '@/components/RzaMetricsCard';
import { useFirebaseWorkouts } from '@/hooks/useFirebaseWorkouts';
import { useTrainingPlan } from '@/hooks/useTrainingPlan';
import { usePlanCycles } from '@/hooks/usePlanCycles';
import { useCurrentUser } from '@/contexts/UserContext';
import { useTranslation } from '@/contexts/LanguageContext';
import { useUnit } from '@/contexts/UnitContext';
import { buildWorkoutResolver } from '@/lib/exercise-name-resolver';
import {
  calculateStreak,
  calculateLongestStreak,
  calculateTonnage,
  getWeekBounds,
} from '@/lib/summary-utils';
import { calculate1RM } from '@/lib/pr-utils';
import type { WorkoutSession } from '@/types';
import { cn, formatLocalDate, formatLocalDateLabel, parseLocalDate } from '@/lib/utils';
import { isBodyweightExercise } from '@/lib/exercise-utils';
import { tooltipStyle, axisProps } from '@/lib/chart-config';
import { getCurrentAccent } from '@/lib/accent-theme';
import { getTrainingDayForDate, startOfLocalDay } from '@/lib/plan-schedule';
import { ArrowLeft, ChevronRight, Dumbbell, Flame, Scale, Timer, TrendingUp, Trophy, type LucideIcon } from 'lucide-react';
import { GroupTile } from '@/components/exercises/GroupTile';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { MonthlyOverviewCard } from '@/components/analytics/MonthlyOverviewCard';
import { HybridLoadCard } from '@/components/analytics/HybridLoadCard';
import { getDurationTrend, getSkippedStats } from '@/lib/workout-time-stats';
import { localizeExerciseName } from '@/data/exercise-i18n';
import { dateLocale } from '@/i18n';
import type { LanguageCode, TranslationKey } from '@/i18n';
import { selectCompletedWorkouts } from '@/lib/completed-workouts';

type ChartsSubTab = 'workouts' | 'tonnage' | 'weight' | 'streak' | 'progression';
type WeightMode = 'max' | '1rm';

// X28 WP-D: rejestr kafli menu wykresów (jeden wykres na raz, deep-link ?chart=).
// Bez grafik w tym pakiecie — kafle na fallbacku gradient + ikona.
// X36: Tonaż i Progresja na początku (najczęściej oglądane, skróty w Analityce).
const CHART_MENU: { id: ChartsSubTab; labelKey: TranslationKey; descKey: TranslationKey; icon: LucideIcon }[] = [
  { id: 'tonnage', labelKey: 'analytics.subtab.tonnage', descKey: 'analytics.chart.desc.tonnage', icon: Trophy },
  { id: 'progression', labelKey: 'analytics.subtab.progression', descKey: 'analytics.chart.desc.progression', icon: TrendingUp },
  { id: 'workouts', labelKey: 'analytics.subtab.workouts', descKey: 'analytics.chart.desc.workouts', icon: Dumbbell },
  { id: 'weight', labelKey: 'analytics.subtab.weight', descKey: 'analytics.chart.desc.weight', icon: Scale },
  { id: 'streak', labelKey: 'analytics.subtab.streak', descKey: 'analytics.chart.desc.streak', icon: Flame },
];

const StatSummary = ({ items }: { items: { label: string; value: string | number }[] }) => (
  <div className="grid grid-cols-3 gap-3 mt-4">
    {items.map(item => (
      <div key={item.label} className="text-center p-3 bg-muted/30 rounded-xl">
        <p className="text-lg font-heading font-bold tracking-tight">{item.value}</p>
        <p className="text-[11px] text-muted-foreground leading-tight">{item.label}</p>
      </div>
    ))}
  </div>
);

// Nagłówek karty wykresu — ikona w neonowym kółku (wzorzec StatsCard) + tytuł.
const ChartHeader = ({ icon: Icon, title }: { icon: LucideIcon; title: string }) => (
  <div className="flex items-center gap-3 mb-4">
    <div className="h-9 w-9 rounded-xl bg-primary flex items-center justify-center shrink-0">
      <Icon className="h-4.5 w-4.5 text-primary-foreground" />
    </div>
    <h3 className="font-heading font-bold uppercase tracking-tight text-base">{title}</h3>
  </div>
);

// Gradient pod liniami/słupkami — <defs> musi być bezpośrednim dzieckiem wykresu
// (recharts ignoruje nieznane komponenty-wrappery w children). Kolor literalny,
// bo var() w stop-color nie parsuje się w atrybucie SVG; hex czytany w renderze
// z getCurrentAccent(), żeby wykresy podążały za kolorem przewodnim usera (F-T2).
const gradientDef = (id: string, strong?: boolean) => {
  const accentHex = getCurrentAccent().hex;
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={accentHex} stopOpacity={strong ? 1 : 0.45} />
        <stop offset="100%" stopColor={accentHex} stopOpacity={strong ? 0.35 : 0.02} />
      </linearGradient>
    </defs>
  );
};

// B-T1: kanoniczny tonaż (setTonnage obsługuje też serie czasowe/dystansowe).
const workoutTonnage = (workout: WorkoutSession): number => calculateTonnage([workout]);

const getWeekLabel = (weekIndex: number, totalWeeks: number, t: (key: TranslationKey, params?: Record<string, string | number>) => string): string => {
  if (weekIndex === totalWeeks - 1) return t('analytics.weekLabel.this');
  if (weekIndex === totalWeeks - 2) return t('analytics.weekLabel.last');
  return t('analytics.weekLabel.ago', { n: totalWeeks - weekIndex });
};

const formatDateShort = (date: string, lang: LanguageCode): string =>
  formatLocalDateLabel(date, dateLocale(lang), { day: 'numeric', month: 'short' });

const AnalyticsChartsTab = () => {
  const { uid, canUseStrava } = useCurrentUser();
  const navigate = useNavigate();
  const { t, lang } = useTranslation();
  const { unit, toDisplay } = useUnit();
  const { workouts, measurements, isLoaded } = useFirebaseWorkouts(uid);
  const completedWorkouts = useMemo(() => selectCompletedWorkouts(workouts), [workouts]);
  const { plan: trainingPlan } = useTrainingPlan(uid);
  const { cycles } = usePlanCycles(uid);
  const resolver = useMemo(() => buildWorkoutResolver(trainingPlan, cycles, lang), [trainingPlan, cycles, lang]);
  // Z76: czas trwania / gęstość i najczęściej pomijane ćwiczenia.
  const durationTrend = useMemo(() => getDurationTrend(workouts), [workouts]);
  const skippedStats = useMemo(() => getSkippedStats(workouts, resolver), [workouts, resolver]);
  // X28 WP-D: wybrany wykres w searchParams (?chart=), nie w lokalnym stanie —
  // deep-linki działają, powrót z wykresu zachowuje ?tab=charts (edge case 4).
  const [searchParams, setSearchParams] = useSearchParams();
  const rawChart = searchParams.get('chart');
  const activeChart: ChartsSubTab | null = CHART_MENU.some((item) => item.id === rawChart)
    ? (rawChart as ChartsSubTab)
    : null;
  const openChart = (id: ChartsSubTab) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('chart', id);
      return next;
    });
  };
  const backToMenu = () => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('chart');
      return next;
    });
  };
  const [weightMode, setWeightMode] = useState<WeightMode>('max');
  // Zakres wykresu tonażu: przy setkach treningów oś X od początku konta robi się
  // nieczytelna. 6M zastępuje usunięty z Postępów TonnageTrendChart (X28 WP-D).
  const [tonnageRange, setTonnageRange] = useState<'8w' | '12w' | '6m' | 'all'>('12w');

  const workoutsData = useMemo(() => {
    const completed = completedWorkouts;
    const now = new Date();
    const weeks: { label: string; count: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const weekDate = new Date(now);
      weekDate.setDate(now.getDate() - i * 7);
      const { start, end } = getWeekBounds(weekDate);
      const count = completed.filter(w => { const d = parseLocalDate(w.date); return d >= start && d <= end; }).length;
      weeks.push({ label: getWeekLabel(11 - i, 12, t), count });
    }
    const totalCompleted = completed.length;
    const avgPerWeek = weeks.length > 0 ? (weeks.reduce((s, w) => s + w.count, 0) / weeks.length).toFixed(1) : '0';
    const bestWeek = Math.max(...weeks.map(w => w.count), 0);
    return { weeks, totalCompleted, avgPerWeek, bestWeek };
  }, [completedWorkouts, t]);

  const tonnageData = useMemo(() => {
    const rangeCutoff = (() => {
      if (tonnageRange === 'all') return null;
      const d = new Date();
      if (tonnageRange === '6m') {
        d.setMonth(d.getMonth() - 6);
        return d;
      }
      d.setDate(d.getDate() - (tonnageRange === '8w' ? 8 : 12) * 7);
      return d;
    })();
    const completed = completedWorkouts
      .filter(w => !rangeCutoff || parseLocalDate(w.date) >= rangeCutoff)
      .slice()
      .sort((a, b) => parseLocalDate(a.date).getTime() - parseLocalDate(b.date).getTime());
    const chartData = completed.map(w => ({ date: formatDateShort(w.date, lang), tonnage: Math.round(toDisplay(workoutTonnage(w))) }));
    const totalTonnage = chartData.reduce((s, d) => s + d.tonnage, 0);
    const avgPerWorkout = chartData.length > 0 ? Math.round(totalTonnage / chartData.length) : 0;
    const now = new Date();
    const fourWeeksAgo = new Date(now); fourWeeksAgo.setDate(now.getDate() - 28);
    const eightWeeksAgo = new Date(now); eightWeeksAgo.setDate(now.getDate() - 56);
    const recent = completed.filter(w => parseLocalDate(w.date) >= fourWeeksAgo);
    const previous = completed.filter(w => { const d = parseLocalDate(w.date); return d >= eightWeeksAgo && d < fourWeeksAgo; });
    const recentTonnage = recent.reduce((s, w) => s + workoutTonnage(w), 0);
    const previousTonnage = previous.reduce((s, w) => s + workoutTonnage(w), 0);
    let trend = '--';
    if (previousTonnage > 0) {
      const change = ((recentTonnage - previousTonnage) / previousTonnage * 100).toFixed(0);
      trend = `${Number(change) >= 0 ? '+' : ''}${change}%`;
    }
    return { chartData, totalTonnage, avgPerWorkout, trend };
  }, [completedWorkouts, lang, toDisplay, tonnageRange]);

  const weightData = useMemo(() => {
    const withWeight = measurements
      .filter(m => m.weight && m.weight > 0)
      .slice()
      .sort((a, b) => parseLocalDate(a.date).getTime() - parseLocalDate(b.date).getTime());
    const chartData = withWeight.map(m => ({ date: formatDateShort(m.date, lang), weight: Number(toDisplay(m.weight!).toFixed(1)) }));
    if (chartData.length === 0) return { chartData, current: '--', change: '--', minMax: '--' };
    const current = chartData[chartData.length - 1].weight;
    const first = chartData[0].weight;
    const diff = current - first;
    const change = `${diff >= 0 ? '+' : ''}${diff.toFixed(1)} ${unit}`;
    const weights = chartData.map(d => d.weight);
    return { chartData, current: `${current} ${unit}`, change, minMax: `${Math.min(...weights)}-${Math.max(...weights)} ${unit}` };
  }, [measurements, lang, unit, toDisplay]);

  const streakData = useMemo(() => {
    const completed = completedWorkouts;
    const completedDates = new Set(completed.map(w => w.date));
    const now = new Date();
    const { start: currentWeekStart } = getWeekBounds(now);
    const startDate = new Date(currentWeekStart);
    startDate.setDate(startDate.getDate() - 11 * 7);
    const days: { date: string; dayOfWeek: number; weekIndex: number; hasWorkout: boolean; isPlanned: boolean }[] = [];
    for (let week = 0; week < 12; week++) {
      for (let day = 0; day < 7; day++) {
        const d = new Date(startDate);
        d.setDate(startDate.getDate() + week * 7 + day);
        const localDate = startOfLocalDay(d);
        const dateStr = formatLocalDate(localDate);
        const dayOfWeek = localDate.getDay();
        const isPlanned = getTrainingDayForDate(trainingPlan, localDate) !== null;
        const isFuture = d > now;
        days.push({ date: dateStr, dayOfWeek, weekIndex: week, hasWorkout: !isFuture && completedDates.has(dateStr), isPlanned: !isFuture && isPlanned });
      }
    }
    const streak = calculateStreak(completedWorkouts);
    const longestStreak = calculateLongestStreak(completedWorkouts);
    const plannedCount = days.filter(d => d.isPlanned).length;
    const completedCount = days.filter(d => d.hasWorkout).length;
    const attendance = plannedCount > 0 ? Math.round((completedCount / plannedCount) * 100) : 0;
    return { days, streak, longestStreak, attendance };
  }, [trainingPlan, completedWorkouts]);

  const perExerciseData = useMemo(() => {
    const completed = completedWorkouts
      .filter(w => w.exercises.length > 0)
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date));
    if (completed.length === 0) return [];

    const byExercise = new Map<string, { id: string; name: string; chartData: { date: string; value: number }[]; isBodyweight: boolean }>();

    completed.forEach(w => {
      w.exercises.forEach(ex => {
        const name = byExercise.get(ex.exerciseId)?.name ?? resolver.resolveExerciseName(w, ex.exerciseId);
        const workingSets = ex.sets.filter(s => !s.isWarmup && s.completed);
        if (workingSets.length === 0) return;

        const weightedSets = workingSets.filter(s => s.weight > 0);
        const value = weightedSets.length > 0
          ? weightMode === '1rm'
            ? Math.max(...weightedSets.map(s => calculate1RM(s.weight, s.reps)))
            : Math.max(...weightedSets.map(s => s.weight))
          : Math.max(...workingSets.map(s => s.reps));

        const entry = byExercise.get(ex.exerciseId) ?? {
          id: ex.exerciseId,
          name,
          chartData: [],
          // Z156: lookup po nazwie KANONICZNEJ — zlokalizowana dawała w EN zawsze
          // false i wykresy bodyweight pokazywały kg zamiast powtórzeń.
          isBodyweight: isBodyweightExercise(resolver.resolveCanonicalExerciseName(w, ex.exerciseId)),
        };

        entry.chartData.push({
          date: formatLocalDateLabel(w.date, dateLocale(lang), { day: 'numeric', month: 'short' }),
          value: weightedSets.length > 0 ? Math.round(toDisplay(value)) : value,
        });
        byExercise.set(ex.exerciseId, entry);
      });
    });

    return Array.from(byExercise.values())
      .filter(ex => ex.chartData.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [completedWorkouts, weightMode, resolver, lang, toDisplay]);

  const requestedExerciseId = searchParams.get('exercise');
  const selectedExerciseId = perExerciseData.some((exercise) => exercise.id === requestedExerciseId)
    ? requestedExerciseId!
    : (perExerciseData[0]?.id ?? '');
  const visibleExerciseData = perExerciseData.filter((exercise) => exercise.id === selectedExerciseId);
  const selectExercise = (exerciseId: string) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('exercise', exerciseId);
      return next;
    }, { replace: true });
  };

  const dayLabels = [
    t('analytics.day.mon'), t('analytics.day.tue'), t('analytics.day.wed'),
    t('analytics.day.thu'), t('analytics.day.fri'), t('analytics.day.sat'), t('analytics.day.sun'),
  ];
  const reorderDay = (jsDay: number) => (jsDay === 0 ? 6 : jsDay - 1);

  if (!isLoaded) {
    return <div className="flex items-center justify-center h-64"><div className="animate-pulse text-muted-foreground">{t('common.loading')}</div></div>;
  }

  // X28 WP-D: bez ?chart — menu kafli (Rza tylko tutaj), z ?chart — jeden wykres.
  if (activeChart === null) {
    return (
      <div className="space-y-4">
        <RzaMetricsCard workouts={workouts} />

        <MonthlyOverviewCard workouts={workouts} />
        <HybridLoadCard />

        <div className="grid grid-cols-2 gap-2.5">
          {CHART_MENU.map((item) => (
            <GroupTile
              key={item.id}
              label={t(item.labelKey)}
              count=""
              imageUrl={null}
              icon={item.icon}
              description={t(item.descKey)}
              onClick={() => openChart(item.id)}
            />
          ))}
        </div>
        {canUseStrava && (
          <Button
            type="button"
            variant="outline"
            className="w-full justify-between rounded-xl px-4"
            data-testid="analytics-strava-link"
            onClick={() => navigate('/achievements?view=analytics&tab=strava')}
          >
            <span>Strava</span>
            <ChevronRight className="h-4 w-4" />
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Powrót do menu wykresów — glass wzorem GroupHeader */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={backToMenu}
          aria-label={t('common.back')}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <span className="eyebrow-mono font-bold text-primary">{t('analytics.tab.charts')}</span>
      </div>

      {activeChart === 'workouts' && (
        <Card>
          <CardContent className="pt-6">
            <ChartHeader icon={Dumbbell} title={t('analytics.subtab.workouts')} />
            <ResponsiveContainer width="100%" height={250}>
              <BarChart data={workoutsData.weeks}>
                {gradientDef('grad-workouts', true)}
                <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-muted" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} className="fill-muted-foreground" interval={2} {...axisProps} />
                <YAxis tick={{ fontSize: 11 }} className="fill-muted-foreground" allowDecimals={false} domain={[0, 'auto']} width={28} {...axisProps} />
                <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'hsl(var(--primary) / 0.08)' }} />
                <ReferenceLine y={3} stroke="hsl(var(--chart-2))" strokeDasharray="4 4" label={{ value: t('analytics.chart.goal3'), position: 'right', fontSize: 11, fill: 'hsl(var(--chart-2))' }} />
                <Bar dataKey="count" name={t('analytics.subtab.workouts')} fill="url(#grad-workouts)" stroke="hsl(var(--primary-line))" strokeWidth={1} radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
            <StatSummary items={[
              { label: t('analytics.stat.totalCompleted'), value: workoutsData.totalCompleted },
              { label: t('analytics.stat.avgPerWeek'), value: workoutsData.avgPerWeek },
              { label: t('analytics.stat.bestWeek'), value: workoutsData.bestWeek },
            ]} />

            {/* Czas i gęstość (Z76) — dane z durationSec, bez nowej zakładki */}
            {durationTrend.length > 0 && (
              <div className="mt-6">
                <ChartHeader icon={Timer} title={t('analytics.durationTitle')} />
                <ResponsiveContainer width="100%" height={220}>
                  <ComposedChart data={durationTrend}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-muted" />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} className="fill-muted-foreground" {...axisProps} />
                    <YAxis yAxisId="min" tick={{ fontSize: 11 }} className="fill-muted-foreground" width={30} {...axisProps} />
                    <YAxis yAxisId="density" orientation="right" tick={{ fontSize: 11 }} className="fill-muted-foreground" width={34} {...axisProps} />
                    <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'hsl(var(--primary) / 0.08)' }} />
                    <Bar yAxisId="min" dataKey="avgMinutes" name={t('analytics.avgMinutes')} fill="hsl(var(--primary) / 0.35)" stroke="hsl(var(--primary-line))" strokeWidth={1} radius={[6, 6, 0, 0]} />
                    <Line yAxisId="density" type="monotone" dataKey="densityKgPerMin" name={t('analytics.density', { unit })} stroke="hsl(var(--chart-2))" strokeWidth={2} dot={{ r: 3 }} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}

            {/* Najczęściej pomijane (Z76) — skippedExercises w akcji */}
            {skippedStats.length > 0 && (
              <div className="mt-6 space-y-2">
                <h3 className="text-sm font-medium text-muted-foreground">{t('analytics.skippedTitle')}</h3>
                {skippedStats.map((s) => (
                  <div key={s.exerciseName} className="flex items-center justify-between rounded-lg bg-muted/30 px-3 py-2">
                    <span className="text-sm font-medium truncate">{localizeExerciseName(s.exerciseName, lang)}</span>
                    <Badge variant="outline" className="shrink-0 text-xs tabular-nums">{s.count}×</Badge>
                  </div>
                ))}
                <Button variant="ghost" size="sm" className="w-full gap-1 text-muted-foreground" onClick={() => navigate('/plan/edit')}>
                  {t('analytics.skippedHint')}
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {activeChart === 'tonnage' && (
        <Card>
          <CardContent className="pt-6">
            <ChartHeader icon={Trophy} title={t('analytics.subtab.tonnage')} />
            <div className="mb-3 flex gap-1.5">
              {(['8w', '12w', '6m', 'all'] as const).map((range) => (
                <ChipButton
                  key={range}
                  variant={tonnageRange === range ? 'default' : 'outline'}
                  pressed={tonnageRange === range}
                  className="text-xs"
                  onClick={() => setTonnageRange(range)}
                >
                  {range === 'all'
                    ? t('analytics.range.all')
                    : range === '6m'
                      ? t('analytics.range.sixMonths')
                      : t('analytics.range.weeks', { n: range === '8w' ? 8 : 12 })}
                </ChipButton>
              ))}
            </div>
            {tonnageData.chartData.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">{t('analytics.noCompletedToShow')}</p>
            ) : (
              <ResponsiveContainer width="100%" height={250}>
                <AreaChart data={tonnageData.chartData}>
                  {gradientDef('grad-tonnage')}
                  <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-muted" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} className="fill-muted-foreground" interval={Math.max(0, Math.floor(tonnageData.chartData.length / 6) - 1)} {...axisProps} />
                  <YAxis tick={{ fontSize: 11 }} className="fill-muted-foreground" unit={` ${unit}`} {...axisProps} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(value: number) => [`${value} ${unit}`, t('analytics.stat.tonnage')]} />
                  <Area type="monotone" dataKey="tonnage" stroke="hsl(var(--primary-line))" fill="url(#grad-tonnage)" strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} />
                </AreaChart>
              </ResponsiveContainer>
            )}
            <StatSummary items={[
              { label: t('analytics.stat.totalTonnage'), value: `${(tonnageData.totalTonnage / 1000).toFixed(1)}${unit === 'lbs' ? ' k lbs' : 't'}` },
              { label: t('analytics.stat.avgPerWorkout'), value: `${tonnageData.avgPerWorkout} ${unit}` },
              { label: t('analytics.stat.trend4w'), value: tonnageData.trend },
            ]} />
          </CardContent>
        </Card>
      )}

      {activeChart === 'weight' && (
        weightData.chartData.length === 0 ? (
          <Card><CardContent className="py-12"><p className="text-center text-muted-foreground">{t('analytics.noWeightData')}</p></CardContent></Card>
        ) : (
          <Card>
            <CardContent className="pt-6">
              <ChartHeader icon={Scale} title={t('analytics.subtab.weight')} />
              <ResponsiveContainer width="100%" height={250}>
                <AreaChart data={weightData.chartData}>
                  {gradientDef('grad-weight')}
                  <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-muted" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} className="fill-muted-foreground" interval={Math.max(0, Math.floor(weightData.chartData.length / 6) - 1)} {...axisProps} />
                  <YAxis tick={{ fontSize: 11 }} className="fill-muted-foreground" unit={` ${unit}`} domain={['dataMin - 1', 'dataMax + 1']} {...axisProps} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(value: number) => [`${value} ${unit}`, t('analytics.subtab.weight')]} />
                  <Area type="monotone" dataKey="weight" stroke="hsl(var(--primary-line))" fill="url(#grad-weight)" strokeWidth={2.5} dot={{ r: 3, fill: 'hsl(var(--primary))', strokeWidth: 0 }} activeDot={{ r: 5 }} />
                </AreaChart>
              </ResponsiveContainer>
              <StatSummary items={[
                { label: t('analytics.stat.currentWeight'), value: weightData.current },
                { label: t('analytics.stat.changeFromStart'), value: weightData.change },
                { label: t('analytics.stat.minMax'), value: weightData.minMax },
              ]} />
            </CardContent>
          </Card>
        )
      )}

      {activeChart === 'streak' && (
        <Card>
          {/* X35a W2: siatka 12 tyg. x 7 dni bez przewijania w bok. Komorki plynne
              z limitem 24 px (max-w-6, aspect-square); na 393 px: main p-5 (353)
              - ramka karty (2) - px-3 (24) = 327 = 16 (etykiety) + 12 gap x 2 + 12 komorek
              po ~24 px (23.9). Odstep 2 px i px-3 zamiast domyslnego px-6, zeby 24 px
              sie zmiescilo; na wezszym ekranie komorki sie kurcza, nigdy nie przewijaja. */}
          <CardContent className="px-3 pt-6">
            <ChartHeader icon={Flame} title={t('analytics.subtab.streak')} />
            <div
              className="grid gap-[2px]"
              style={{ gridTemplateColumns: 'minmax(0, 1rem) repeat(12, minmax(0, 1fr))' }}
              data-testid="streak-heatmap-grid"
            >
              {dayLabels.map((label, dayIdx) => (
                <Fragment key={label}>
                  <div className="flex items-center"><span className="text-[11px] text-muted-foreground">{label}</span></div>
                  {Array.from({ length: 12 }, (_, weekIdx) => {
                    const cell = streakData.days.find(d => d.weekIndex === weekIdx && reorderDay(d.dayOfWeek) === dayIdx);
                    if (!cell) return <div key={weekIdx} className="aspect-square w-full max-w-6 rounded-sm bg-muted/10" />;
                    return (
                      <div key={weekIdx} className={cn('aspect-square w-full max-w-6 rounded-sm transition-colors',
                        cell.hasWorkout ? 'bg-fitness-success' : cell.isPlanned ? 'bg-muted/30 border-2 border-primary/30' : 'bg-muted/20'
                      )} title={`${cell.date}${cell.hasWorkout ? ` - ${t('analytics.legend.workout')}` : ''}`} />
                    );
                  })}
                </Fragment>
              ))}
            </div>
            <div className="flex items-center gap-4 mt-4 text-[11px] text-muted-foreground">
              <div className="flex items-center gap-1"><div className="h-3 w-3 rounded-sm bg-fitness-success" /><span>{t('analytics.legend.workout')}</span></div>
              <div className="flex items-center gap-1"><div className="h-3 w-3 rounded-sm bg-muted/30 border border-primary/30" /><span>{t('analytics.legend.planned')}</span></div>
              <div className="flex items-center gap-1"><div className="h-3 w-3 rounded-sm bg-muted/20" /><span>{t('analytics.legend.none')}</span></div>
            </div>
            <StatSummary items={[
              { label: t('analytics.stat.currentStreak'), value: t('analytics.weeksValue', { n: streakData.streak }) },
              { label: t('analytics.stat.longestStreak'), value: t('analytics.weeksValue', { n: streakData.longestStreak }) },
              { label: t('analytics.stat.frequency'), value: `${streakData.attendance}%` },
            ]} />
          </CardContent>
        </Card>
      )}

      {activeChart === 'progression' && (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-primary" />{t('analytics.weightProgression')}
              </CardTitle>
              <div className="flex items-center justify-between flex-wrap gap-2 pt-2">
                <Select value={selectedExerciseId} onValueChange={selectExercise} disabled={perExerciseData.length === 0}>
                  <SelectTrigger className="min-h-11 min-w-0 flex-1" aria-label={t('analytics.exercisePicker')}>
                    <SelectValue placeholder={t('analytics.exercisePicker')} />
                  </SelectTrigger>
                  <SelectContent>
                    {perExerciseData.map((exercise) => (
                      <SelectItem key={exercise.id} value={exercise.id}>{exercise.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="flex gap-1">
                  <ChipButton variant={weightMode === 'max' ? 'default' : 'outline'} pressed={weightMode === 'max'} className="text-xs" onClick={() => setWeightMode('max')}>{t('analytics.maxWeight')}</ChipButton>
                  <ChipButton variant={weightMode === '1rm' ? 'default' : 'outline'} pressed={weightMode === '1rm'} className="text-xs" onClick={() => setWeightMode('1rm')}>{t('analytics.est1rm')}</ChipButton>
                </div>
              </div>
            </CardHeader>
          </Card>

          {perExerciseData.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">{t('analytics.noCompletedToShow')}</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {visibleExerciseData.map(ex => (
                <Card key={ex.id}>
                  <CardContent className="pt-4 pb-3 px-4">
                    <p className="text-sm font-medium mb-2 truncate">{ex.name}</p>
                    {ex.chartData.length >= 2 ? (
                      <ResponsiveContainer width="100%" height={150}>
                        <AreaChart data={ex.chartData}>
                          {gradientDef(`grad-ex-${ex.id}`)}
                          <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-muted" />
                          <XAxis dataKey="date" tick={{ fontSize: 11 }} className="fill-muted-foreground" {...axisProps} />
                          <YAxis tick={{ fontSize: 11 }} className="fill-muted-foreground" unit={ex.isBodyweight ? ' rp' : ` ${unit}`} width={45} {...axisProps} />
                          <Tooltip contentStyle={tooltipStyle} />
                          <Area type="monotone" dataKey="value" stroke="hsl(var(--primary-line))" fill={`url(#grad-ex-${ex.id})`} strokeWidth={2} dot={{ r: 2, fill: 'hsl(var(--primary))', strokeWidth: 0 }} connectNulls />
                        </AreaChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="h-[150px] flex items-center justify-center text-xs text-muted-foreground">
                        {t('analytics.needMin2Sessions')}
                      </div>
                    )}
                    <div className="flex justify-between text-[11px] text-muted-foreground mt-1">
                      <span>{t('analytics.sessionsCount', { n: ex.chartData.length })}</span>
                      {ex.chartData.length > 0 && (
                        <span>{ex.chartData[ex.chartData.length - 1].value} {ex.isBodyweight ? t('analytics.unit.reps') : unit}</span>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          <Button
            variant="outline"
            size="sm"
            className="w-full gap-1"
            onClick={() => navigate('/achievements?view=records&section=records')}
          >
            <Trophy className="h-3.5 w-3.5" />
            {t('charts.allRecords')}
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}

      {/* X28 WP-D: szybkie przełączenie na pozostałe wykresy — NA DOLE (po
          przescrollowaniu wykresu nie trzeba wracać na górę do menu). */}
      <div className="flex gap-1.5 flex-wrap">
        {CHART_MENU.filter((item) => item.id !== activeChart).map((item) => (
          <ChipButton
            key={item.id}
            variant="outline"
            pressed={false}
            onClick={() => openChart(item.id)}
          >
            {t(item.labelKey)}
          </ChipButton>
        ))}
      </div>
    </div>
  );
};

export default AnalyticsChartsTab;
