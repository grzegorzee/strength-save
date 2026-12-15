import { Suspense, useCallback, useEffect, useState } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ShieldOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Layout } from '@/components/Layout';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AdminRoute } from '@/components/AdminRoute';
import { PaywallRouteGuard } from '@/components/PaywallRouteGuard';
import { UserProvider, useCurrentUser } from '@/contexts/UserContext';
import { UnitProvider } from '@/contexts/UnitContext';
import { useTranslation } from '@/contexts/LanguageContext';
import { WatchEventRouter } from '@/components/WatchEventRouter';
import { DeepLinkRouter } from '@/components/DeepLinkRouter';
// X35b (WP-B): /settings zniknęło — sekcje żyją w Profilu, stare ?section= mapowane na kotwice.
import { SettingsRedirect } from '@/components/SettingsRedirect';
// A5 (X70): zakładka "Postępy" żyje pod /achievements — /progress to redirect.
import { ProgressRedirect } from '@/components/ProgressRedirect';
import { ActiveWorkoutResume } from '@/components/ActiveWorkoutResume';
import { TelemetryHeartbeat } from '@/components/TelemetryHeartbeat';
import { FirestoreResumeProbe } from '@/components/FirestoreResumeProbe';
import { ProductTelemetry } from '@/components/ProductTelemetry';
import { AutoSyncOnReconnect } from '@/components/AutoSyncOnReconnect';
import { PreferenceSync } from '@/components/PreferenceSync';
import { TimeZoneSync } from '@/components/TimeZoneSync';
import { PushRegistrar } from '@/components/PushRegistrar';
import { IosSwipeBack } from '@/components/IosSwipeBack';
import { AndroidBackHandler } from '@/components/AndroidBackHandler';
import { EmailVerificationGate } from '@/components/EmailVerificationGate';
import { ConsentGate, ConsentDeferralRearm } from '@/components/ConsentGate';
import { needsConsentRefresh } from '@/lib/consent-selection';
import { lazyWithRetry } from '@/lib/lazy-with-retry';
import { initGlobalErrorTelemetry, setGlobalErrorTelemetryUid } from '@/lib/global-error-telemetry';
import { isFirestoreInternalAssertion } from '@/lib/firestore-crash-guard';
import { BootScreen } from '@/components/BootScreen';
import type { ProtectedCallableRejectionReason } from '@/lib/protected-callable';
import { addBugReportCameraRestoreListener } from '@/lib/bug-report-camera-restore';
import { LiveUpdateBridge } from '@/components/live-update/LiveUpdateBridge';

const Dashboard = lazyWithRetry(() => import('@/pages/Dashboard'), 'lazy-retry:dashboard');
const DayPlan = lazyWithRetry(() => import('@/pages/DayPlan'), 'lazy-retry:day-plan');
const TrainingPlan = lazyWithRetry(() => import('@/pages/TrainingPlan'), 'lazy-retry:training-plan');
const WorkoutDay = lazyWithRetry(() => import('@/pages/WorkoutDay'), 'lazy-retry:workout-day');
const PracticeWorkout = lazyWithRetry(() => import('@/pages/PracticeWorkout'), 'lazy-retry:practice-workout');
const Achievements = lazyWithRetry(() => import('@/pages/Achievements'), 'lazy-retry:achievements');
const PlanEditor = lazyWithRetry(() => import('@/pages/PlanEditor'), 'lazy-retry:plan-editor');
// D-T4: Analityka scalona z Postępami — /analytics zostaje jako redirect
// (kompatybilność deep-linków i zdarzeń inboxa) z zachowaniem ?tab=.
const AnalyticsRedirect = () => {
  const [params] = useSearchParams();
  const query = params.toString();
  return <Navigate to={`/achievements?view=analytics${query ? `&${query}` : ''}`} replace />;
};
const Onboarding = lazyWithRetry(() => import('@/pages/Onboarding'), 'lazy-retry:onboarding');
const ExerciseLibrary = lazyWithRetry(() => import('@/pages/ExerciseLibrary'), 'lazy-retry:exercise-library');
const NewPlan = lazyWithRetry(() => import('@/pages/NewPlan'), 'lazy-retry:new-plan');
const Cycles = lazyWithRetry(() => import('@/pages/Cycles'), 'lazy-retry:cycles');
const WorkoutHistory = lazyWithRetry(() => import('@/pages/WorkoutHistory'), 'lazy-retry:history');
const StravaCallback = lazyWithRetry(() => import('@/pages/StravaCallback'), 'lazy-retry:strava-callback');
const AdminDashboard = lazyWithRetry(() => import('@/pages/admin/AdminDashboard'), 'lazy-retry:admin-dashboard');
const UserPlanEditor = lazyWithRetry(() => import('@/pages/admin/UserPlanEditor'), 'lazy-retry:user-plan-editor');
const AdminUserDetail = lazyWithRetry(() => import('@/pages/admin/AdminUserDetail'), 'lazy-retry:admin-user-detail');
const NotFound = lazyWithRetry(() => import('@/pages/NotFound'), 'lazy-retry:not-found');
const Profile = lazyWithRetry(() => import('@/pages/Profile'), 'lazy-retry:profile');
const ExerciseDetail = lazyWithRetry(() => import('@/pages/ExerciseDetail'), 'lazy-retry:exercise-detail');
const Measurements = lazyWithRetry(() => import('@/pages/Measurements'), 'lazy-retry:measurements');
const Paywall = lazyWithRetry(() => import('@/pages/Paywall'), 'lazy-retry:paywall');

const RouteCrashFallback = ({ onReset, error, code }: { onReset: () => void; error: Error | null; code: string }) => {
  const navigate = useNavigate();
  const { t } = useTranslation();
  // Po asercji Firestore SDK jest martwe do końca życia strony — nawigacja SPA
  // niczego nie naprawia, potrzebny pełny reload (draft przeżywa w IDB/localStorage).
  const isFirestoreCrash = isFirestoreInternalAssertion(error);
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border bg-card p-8 text-center">
        <h1 className="text-lg font-semibold">{t('errors.routeCrashTitle')}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t('errors.routeCrashDesc')}</p>
        {code && (
          <p className="mt-4 select-text font-mono text-xs font-bold text-destructive" data-testid="route-crash-code">
            {code}
          </p>
        )}
        <Button
          className="mt-6"
          onClick={() => {
            if (isFirestoreCrash) {
              window.location.reload();
              return;
            }
            onReset();
            navigate('/');
          }}
        >
          {isFirestoreCrash ? t('errors.restartApp') : t('errors.backToDashboard')}
        </Button>
      </div>
    </div>
  );
};

const AuthenticatedRouteRedirect = ({ isNewUser }: { isNewUser: boolean }) => {
  const location = useLocation();
  const isAuthRoute = location.pathname === '/login' || location.pathname === '/register';
  if (!isAuthRoute) return null;
  return <Navigate to={isNewUser ? '/onboarding' : '/'} replace />;
};

export const AccessRestrictedView = ({
  email,
  accessEnabled,
  suspended,
  loadError,
  blockReason,
  syncPending,
  onRetry,
  onLogout,
}: {
  email: string;
  accessEnabled: boolean;
  suspended?: boolean;
  loadError?: boolean;
  blockReason?: ProtectedCallableRejectionReason | null;
  syncPending: boolean;
  onRetry: () => Promise<void>;
  onLogout: () => Promise<void>;
}) => {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-[100dvh] justify-center overflow-y-auto bg-background pl-[max(1.5rem,env(safe-area-inset-left))] pr-[max(1.5rem,env(safe-area-inset-right))] pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="my-auto w-full max-w-md rounded-2xl border bg-card p-6 shadow-sm">
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-fitness-warning/10 text-fitness-warning">
          <ShieldOff className="h-6 w-6" />
        </div>
        <h1 className="text-2xl font-heading font-bold tracking-tight">
          {blockReason === 'app-verification-required'
            ? t('gate.appVerification.title')
            : blockReason === 'registration-closed'
              ? t('gate.registrationClosed.title')
              : loadError
            ? t('gate.profileLoadError.title')
            : suspended
              ? t('gate.suspended.title')
              : accessEnabled
                ? t('gate.loading.title')
                : t('gate.disabled.title')}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {blockReason === 'app-verification-required'
            ? t('gate.appVerification.desc')
            : blockReason === 'registration-closed'
              ? t('gate.registrationClosed.desc')
              : loadError
            ? t('gate.profileLoadError.desc')
            : suspended
              ? t('gate.suspended.desc')
              : accessEnabled
                ? t('gate.loading.desc')
                : t('gate.disabled.desc')}
        </p>
        <p className="mt-4 text-xs text-muted-foreground">
          {t('gate.account', { email: email || t('gate.noEmail') })}
        </p>
        <div className="mt-6 flex gap-2">
          <Button
            variant="outline"
            disabled={syncPending}
            onClick={() => void onRetry()}
          >
            {syncPending ? t('gate.retrying') : t('gate.retry')}
          </Button>
          <Button variant="secondary" onClick={() => void onLogout()}>{t('profile.logout')}</Button>
        </div>
      </div>
    </div>
  );
};

// B1 (2026-09-29): onAccountDeleted = domknięcie sesji po usunięciu konta z
// paywalla/bramek (Apple 5.1.1(v)); opcjonalne, brak = zwykły onLogout.
type SessionExits = { onLogout: () => Promise<void>; onAccountDeleted?: () => Promise<void> };

const AppRoutes = ({ onLogout, onAccountDeleted }: SessionExits) => {
  const {
    uid,
    isNewUser,
    profileLoaded,
    hasAppAccess,
    profile,
    needsEmailVerification,
    isSuspended,
    profileLoadError,
    profileSyncBlockReason,
    profileSyncPending,
    retryProfileSync,
    mergeConfirmedConsentMirror,
  } = useCurrentUser();

  useEffect(() => {
    initGlobalErrorTelemetry();
    setGlobalErrorTelemetryUid(uid);
    return () => setGlobalErrorTelemetryUid(undefined);
  }, [uid]);

  useEffect(() => addBugReportCameraRestoreListener(), []);

  // B8 (2026-09-29): trening w toku omija bramkę zgód na czas samego treningu
  // (ConsentDeferralRearm przywraca ją po wyjściu z /workout/*).
  const [consentDeferredForWorkout, setConsentDeferredForWorkout] = useState(false);
  const rearmConsentGate = useCallback(() => setConsentDeferredForWorkout(false), []);
  const resumeWorkoutPastConsentGate = useCallback((target: string) => {
    // HashRouter czyta hash przy montażu, który nastąpi po zdjęciu bramki.
    window.location.hash = `#${target}`;
    setConsentDeferredForWorkout(true);
  }, []);

  if (!profileLoaded) return <BootScreen />;
  if (needsEmailVerification) {
    return <EmailVerificationGate email={profile?.email || ''} onLogout={onLogout} onAccountDeleted={onAccountDeleted} />;
  }
  if (!hasAppAccess) {
    return (
      <AccessRestrictedView
        email={profile?.email || ''}
        accessEnabled={profile?.accessEnabled ?? false}
        suspended={isSuspended}
        loadError={!!profileLoadError && !profile}
        blockReason={profileSyncBlockReason}
        syncPending={profileSyncPending}
        onRetry={retryProfileSync}
        onLogout={onLogout}
      />
    );
  }
  // Re-consent (pakiet prawny v2): komplet aktualnych zgód wymagany przed
  // trasami. Nowi userzy zbierają zgody w onboardingu (krok Welcome).
  const consentRefreshNeeded = !isNewUser && needsConsentRefresh(profile);
  if (consentRefreshNeeded && !consentDeferredForWorkout) {
    return (
      <ConsentGate
        profile={profile}
        onConfirmed={mergeConfirmedConsentMirror}
        onLogout={onLogout}
        onAccountDeleted={onAccountDeleted}
        onResumeWorkout={resumeWorkoutPastConsentGate}
      />
    );
  }

  return (
    <HashRouter useTransitions={false}>
      {consentRefreshNeeded && consentDeferredForWorkout && <ConsentDeferralRearm onRearm={rearmConsentGate} />}
      <AutoSyncOnReconnect />
      <AuthenticatedRouteRedirect isNewUser={isNewUser} />
      <ProductTelemetry />
      <AndroidBackHandler />
      {/* Z232: gest krawędziowy w onboardingu wyrzucałby z kreatora (kroki nie są trasami) i kasował wybory. */}
      {!isNewUser && <IosSwipeBack />}
      {!isNewUser && <WatchEventRouter />}
      {!isNewUser && <ActiveWorkoutResume />}
      <DeepLinkRouter enabled={!isNewUser} />
      <ErrorBoundary uid={uid} fallback={(reset, error, code) => <RouteCrashFallback onReset={reset} error={error} code={code} />}>
        <Suspense fallback={<BootScreen />}>
          <Routes>
            {isNewUser ? (
              <>
                <Route path="/login" element={<Navigate to="/onboarding" replace />} />
                <Route path="/register" element={<Navigate to="/onboarding" replace />} />
                <Route path="/onboarding" element={<Onboarding onExitBack={onLogout} onAccountDeleted={onAccountDeleted} />} />
                <Route path="*" element={<Onboarding onExitBack={onLogout} onAccountDeleted={onAccountDeleted} />} />
              </>
            ) : (
              <Route element={<PaywallRouteGuard />}>
                <Route element={<Layout />}>
                  <Route path="/login" element={<Navigate to="/" replace />} />
                  <Route path="/register" element={<Navigate to="/" replace />} />
                  <Route path="/onboarding" element={<Navigate to="/?welcome=1" replace />} />
                  <Route path="/" element={<Dashboard />} />
                  <Route path="/day" element={<DayPlan />} />
                  <Route path="/plan" element={<TrainingPlan />} />
                  <Route path="/workout/:dayId" element={<WorkoutDay />} />
                  {/* Trening próbny przewodnika: ten sam UI, zero zapisów. */}
                  <Route path="/practice" element={<PracticeWorkout />} />
                  <Route path="/achievements" element={<Achievements />} />
                  <Route path="/progress" element={<ProgressRedirect />} />
                  <Route path="/plan/edit" element={<PlanEditor />} />
                  <Route path="/analytics" element={<AnalyticsRedirect />} />
                  <Route path="/exercises" element={<ExerciseLibrary />} />
                  <Route path="/settings" element={<SettingsRedirect />} />
                  <Route path="/profile" element={<Profile />} />
                  <Route path="/exercise/:slug" element={<ExerciseDetail />} />
                  <Route path="/measurements" element={<Measurements />} />
                  <Route path="/new-plan" element={<NewPlan />} />
                  <Route path="/paywall" element={<Paywall onLogout={onLogout} onAccountDeleted={onAccountDeleted} />} />
                  <Route path="/cycles" element={<Cycles />} />
                  <Route path="/history" element={<WorkoutHistory />} />
                  <Route path="/strava/callback" element={<StravaCallback />} />
                  <Route path="/admin" element={<AdminRoute><AdminDashboard /></AdminRoute>} />
                  <Route path="/admin/users/:userId" element={<AdminRoute><AdminUserDetail /></AdminRoute>} />
                  <Route path="/admin/plans/:userId" element={<AdminRoute><UserPlanEditor /></AdminRoute>} />
                  <Route path="*" element={<NotFound />} />
                </Route>
              </Route>
            )}
          </Routes>
        </Suspense>
      </ErrorBoundary>
    </HashRouter>
  );
};

// OTA: gotowość powłoki + kanał (admin albo przypisanie admina = internal) po załadowaniu profilu.
const LiveUpdateUserBridge = () => {
  const { uid, isAdmin, profileLoaded, profile } = useCurrentUser();
  return (
    <LiveUpdateBridge
      user={profileLoaded && uid ? { uid, isAdmin, channel: profile?.liveUpdateChannel } : undefined}
    />
  );
};

export default function AuthenticatedApp({ onLogout, onAccountDeleted }: SessionExits) {
  return (
    <UnitProvider>
      <UserProvider>
        <LiveUpdateUserBridge />
        <TelemetryHeartbeat />
        <FirestoreResumeProbe />
        <PushRegistrar />
        <PreferenceSync />
        <TimeZoneSync />
        <AppRoutes onLogout={onLogout} onAccountDeleted={onAccountDeleted} />
      </UserProvider>
    </UnitProvider>
  );
}
