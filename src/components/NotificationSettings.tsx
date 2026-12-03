import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Bell, BellOff, Loader2 } from 'lucide-react';
import { useCurrentUser } from '@/contexts/UserContext';
import { useToast } from '@/hooks/use-toast';
import { useTranslation } from '@/contexts/LanguageContext';
import type { TranslationKey } from '@/i18n';
import { getPushPermission, registerPushForUser, requestPushPermission, type PushPermission } from '@/lib/push-notifications';
import { subscriptionAlertRecipientStatus } from '@/lib/registration-api';
import {
  NOTIFICATION_PREF_CHANNELS,
  NOTIFICATION_PREF_KEYS,
  isNotificationPrefEnabled,
  type NotificationChannel,
  type NotificationPrefKey,
  type NotificationPrefs,
  type OwnerNotificationPrefKey,
} from '@/lib/notification-prefs';

const CHANNEL_LABEL_KEYS: Record<NotificationChannel, TranslationKey> = {
  push: 'settings.notif.channel.push',
  email: 'settings.notif.channel.email',
  inApp: 'settings.notif.channel.inApp',
};

const PREF_LABEL_KEYS: Record<NotificationPrefKey, { label: TranslationKey; desc: TranslationKey }> = {
  dailyReminder: { label: 'settings.notif.daily', desc: 'settings.notif.dailyDesc' },
  prPush: { label: 'settings.notif.prPush', desc: 'settings.notif.prPushDesc' },
  photoReminder: { label: 'settings.notif.photoReminder', desc: 'settings.notif.photoReminderDesc' },
  modeEnding: { label: 'settings.notif.modeEnding', desc: 'settings.notif.modeEndingDesc' },
  comebackReminder: { label: 'settings.notif.comeback', desc: 'settings.notif.comebackDesc' },
  announcements: { label: 'settings.notif.announcements', desc: 'settings.notif.announcementsDesc' },
  announcementEmails: { label: 'settings.notif.announcementEmails', desc: 'settings.notif.announcementEmailsDesc' },
  weeklyDigest: { label: 'settings.notif.weeklyDigest', desc: 'settings.notif.weeklyDigestDesc' },
};

const initialPrefs = (prefs: NotificationPrefs | undefined): Record<NotificationPrefKey, boolean> =>
  Object.fromEntries(
    NOTIFICATION_PREF_KEYS.map((key) => [key, isNotificationPrefEnabled(prefs, key)]),
  ) as Record<NotificationPrefKey, boolean>;

// Ustawienia powiadomień: zgoda systemowa na push + przełącznik dla KAŻDEGO
// typu powiadomienia (X35c / WP-E) z opisem kanału. Preferencje są per konto
// (users/{uid}.notificationPrefs), więc przełączniki działają też na webie:
// user ustawia z laptopa to, co dostanie na telefon.
// X36: `hideTitle` — karta żyje w zwijanej sekcji Profilu, której wiersz jest tytułem.
export const NotificationSettings = ({ hideTitle = false }: { hideTitle?: boolean } = {}) => {
  const { uid, profile, isAdmin } = useCurrentUser();
  const { toast } = useToast();
  const { t } = useTranslation();
  const isNative = Capacitor.isNativePlatform();
  const [perm, setPerm] = useState<PushPermission>('prompt');
  const [requesting, setRequesting] = useState(false);
  const [registrationFailed, setRegistrationFailed] = useState(false);
  const storedPrefs = (profile as { notificationPrefs?: NotificationPrefs } | null)?.notificationPrefs;
  const [prefs, setPrefs] = useState(() => initialPrefs(storedPrefs));
  // 2026-09-30: push o zakupach idzie tylko na konto właściciela (parametr
  // serwera), więc przełącznik pokazujemy dopiero po potwierdzeniu z backendu.
  const [alertRecipient, setAlertRecipient] = useState(false);
  const [subscriptionAlerts, setSubscriptionAlerts] = useState(() => isNotificationPrefEnabled(storedPrefs, 'subscriptionAlerts'));

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    subscriptionAlertRecipientStatus()
      .then((status) => { if (!cancelled) setAlertRecipient(status.recipient === true); })
      .catch(() => { /* brak statusu = brak przełącznika; push i tak decyduje serwer */ });
    return () => { cancelled = true; };
  }, [isAdmin]);

  useEffect(() => {
    let cancelled = false;
    void getPushPermission().then(async (permission) => {
      if (cancelled) return;
      setPerm(permission);
      if (permission !== 'granted') return;
      const result = await registerPushForUser(uid);
      if (!cancelled) setRegistrationFailed(result.status !== 'registered');
    });
    return () => { cancelled = true; };
  }, [uid]);

  const enable = async () => {
    setRequesting(true);
    const ok = await requestPushPermission(uid);
    const permission = await getPushPermission();
    setPerm(permission);
    setRegistrationFailed(!ok && permission === 'granted');
    setRequesting(false);
    toast(ok
      ? { title: t('settings.notif.enabled') }
      : permission === 'granted'
        ? { title: t('settings.notif.registrationFailed'), description: t('settings.notif.registrationFailedDesc'), variant: 'destructive' }
        : { title: t('settings.notif.denied'), description: t('settings.notif.deniedDesc'), variant: 'destructive' });
  };

  const togglePref = async (key: NotificationPrefKey, value: boolean) => {
    setPrefs((prev) => ({ ...prev, [key]: value }));
    try {
      await updateDoc(doc(db, 'users', uid), { [`notificationPrefs.${key}`]: value });
    } catch {
      setPrefs((prev) => ({ ...prev, [key]: !value }));
      toast({ title: t('admin.error'), variant: 'destructive' });
    }
  };

  const toggleOwnerPref = async (key: OwnerNotificationPrefKey, value: boolean) => {
    setSubscriptionAlerts(value);
    try {
      await updateDoc(doc(db, 'users', uid), { [`notificationPrefs.${key}`]: value });
    } catch {
      setSubscriptionAlerts(!value);
      toast({ title: t('admin.error'), variant: 'destructive' });
    }
  };

  return (
    <Card>
      <CardHeader>
        {!hideTitle && (
          <CardTitle className="flex items-center gap-2 font-heading font-bold uppercase tracking-tight">
            <Bell className="h-5 w-5 text-primary" />{t('settings.notif.title')}
          </CardTitle>
        )}
        <CardDescription>{t('settings.notif.desc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <section className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t('settings.notif.permTitle')}
          </p>
          {!isNative ? (
            <p className="text-sm text-muted-foreground">{t('settings.notif.mobileOnly')}</p>
          ) : perm === 'granted' ? (
            registrationFailed ? (
              <div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
                <p className="text-sm text-destructive">{t('settings.notif.registrationFailed')}</p>
                <Button variant="outline" size="sm" onClick={enable} disabled={requesting}>
                  {t('settings.notif.enableBtn')}
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-sm text-fitness-success">
                <Bell className="h-4 w-4" />{t('settings.notif.on')}
              </div>
            )
          ) : perm === 'denied' ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <BellOff className="h-4 w-4" />{t('settings.notif.deniedSettings')}
            </div>
          ) : (
            <Button onClick={enable} disabled={requesting} className="w-full">
              {requesting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Bell className="h-4 w-4 mr-2" />}
              {t('settings.notif.enableBtn')}
            </Button>
          )}
        </section>

        <section className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t('settings.notif.typesTitle')}
          </p>
          {NOTIFICATION_PREF_KEYS.map((key) => {
            const label = t(PREF_LABEL_KEYS[key].label);
            return (
              <div
                key={key}
                data-testid={`notif-pref-${key}`}
                className="flex items-center justify-between gap-3 rounded-lg bg-surface-low p-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium">{label}</p>
                  <p className="text-xs text-muted-foreground">{t(PREF_LABEL_KEYS[key].desc)}</p>
                  <p className="mt-1 flex flex-wrap gap-1">
                    {NOTIFICATION_PREF_CHANNELS[key].map((channel) => (
                      <span
                        key={channel}
                        className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-primary"
                      >
                        {t(CHANNEL_LABEL_KEYS[channel])}
                      </span>
                    ))}
                  </p>
                </div>
                <Switch
                  checked={prefs[key]}
                  onCheckedChange={(value) => void togglePref(key, value)}
                  aria-label={label}
                />
              </div>
            );
          })}
          {alertRecipient && (
            <div
              data-testid="notif-pref-subscriptionAlerts"
              className="flex items-center justify-between gap-3 rounded-lg bg-surface-low p-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium">{t('settings.notif.subscriptionAlerts')}</p>
                <p className="text-xs text-muted-foreground">{t('settings.notif.subscriptionAlertsDesc')}</p>
                <p className="mt-1 flex flex-wrap gap-1">
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-primary">
                    {t(CHANNEL_LABEL_KEYS.push)}
                  </span>
                </p>
              </div>
              <Switch
                checked={subscriptionAlerts}
                onCheckedChange={(value) => void toggleOwnerPref('subscriptionAlerts', value)}
                aria-label={t('settings.notif.subscriptionAlerts')}
              />
            </div>
          )}
        </section>
      </CardContent>
    </Card>
  );
};
