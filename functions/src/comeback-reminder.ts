import { onSchedule } from "firebase-functions/v2/scheduler";
import { defineSecret } from "firebase-functions/params";
import * as admin from "firebase-admin";
import * as logger from "firebase-functions/logger";
import { forEachWithConcurrency } from "./bounded-concurrency";
import { withCostGuard } from "./cost-guard";
import { getInvalidFcmTokens, mapReminderPlanDoc, type ReminderPlan } from "./daily-reminder";
import { emailButton, emailHeading, emailLink, emailMuted, emailParagraph, esc, renderEmailLayout, type Lang } from "./email-layout";
import { writeEmailLog, type EmailLogWrite } from "./email-log";
import { deriveUnsubscribeKey, listUnsubscribeHeaders, unsubscribeUrl } from "./email-unsubscribe";
import { localizeFocusEn } from "./focus-en";
import { localDayParts, shiftDateStr } from "./local-time";
import { isPlannedDateBlocked } from "./plan-date-block";
import { resolvePlannedDayForDate } from "./plan-day-resolver";
import { SES_EMAIL_SECRETS, safeSesErrorCode, sendSesEmail, type SesEmailHeader } from "./ses-email";

// Przypomnienia po przerwie (etap 5 budowy v3). Push w dniu 4 i 8 bez
// treningu, jeden e-mail w dniu 14 (tylko ze zgodą marketingową), potem cisza.
// Warunki: aktywny plan, co najmniej jedna opuszczona zaplanowana sesja, brak
// urlopu i trybu lżejszego. Bieg co godzinę (UTC), wysyłka o 18:00 czasu
// użytkownika: poranny push w dniu treningu (07:00) zostaje osobno.
//
// Znacznik users/{uid}.comebackReminder = { anchor, sent } jest przypięty do
// daty ostatniego treningu, więc po każdym treningu zeruje się sam.

const unsubscribePepper = defineSecret("API_KEY_PEPPER");

export const COMEBACK_LOCAL_HOUR = 18;
/** Po tylu dniach bez treningu nie piszemy już nic (także spóźnionych progów). */
export const COMEBACK_SILENCE_FROM_DAY = 21;
export type ComebackStep = 4 | 8 | 14;

export const resolveComebackStep = (daysAway: number): ComebackStep | null => {
  if (daysAway >= COMEBACK_SILENCE_FROM_DAY) return null;
  if (daysAway >= 14) return 14;
  if (daysAway >= 8) return 8;
  return daysAway >= 4 ? 4 : null;
};

const APP_URL = "https://app.strengthsave.app/";
const FCM_TOKEN_REGISTRATIONS_COLLECTION = "fcm_token_registrations";
const COMEBACK_CONCURRENCY = 10;

export interface ComebackMarker { anchor: string; sent: number[] }

export interface ComebackUser {
  uid: string;
  displayName?: string;
  email?: string;
  language?: string;
  timeZone?: string;
  status?: string;
  access?: { enabled?: boolean };
  notificationPrefs?: { comebackReminder?: boolean };
  consents?: { marketingGranted?: boolean };
  comebackReminder?: ComebackMarker;
}

type DeliveryResponse = { success: boolean; error?: { code?: string } };

export interface ComebackReminderDeps {
  listUsers: () => Promise<ComebackUser[]>;
  getPlans: (userIds: string[]) => Promise<Map<string, ReminderPlan>>;
  /** Ostatni ukończony trening (1 kwerenda na kandydata po tanich filtrach). */
  getLastCompletedWorkout: (uid: string) => Promise<{ date: string; dayFocus?: string } | null>;
  getTokens: (uid: string) => Promise<Array<{ id: string; token: string }>>;
  sendMulticast: (tokens: string[], title: string, body: string) => Promise<{
    successCount: number;
    failureCount: number;
    responses: DeliveryResponse[];
  }>;
  deleteRegistrations: (registrationIds: string[]) => Promise<void>;
  sendEmail: (to: string, subject: string, html: string, headers?: SesEmailHeader[]) => Promise<{
    transport?: "ses";
    sesMessageId?: string;
    error?: { message: string };
  }>;
  unsubscribeUrl: (uid: string) => string;
  logEmail?: (entry: EmailLogWrite, html?: string) => Promise<void>;
  markSent: (uid: string, marker: ComebackMarker) => Promise<void>;
  now: Date;
}

const daysBetween = (fromISO: string, toISO: string): number =>
  Math.round((Date.parse(`${toISO}T12:00:00Z`) - Date.parse(`${fromISO}T12:00:00Z`)) / 86_400_000);

const inWindow = (window: { startDate: string; endDate: string } | null | undefined, dateISO: string): boolean =>
  !!window && window.startDate <= dateISO && dateISO <= window.endDate;

/** Pierwsza zaplanowana i nieodpuszczona sesja między ostatnim treningiem a dziś. */
const firstMissedDate = (plan: ReminderPlan, lastDate: string, todayISO: string): string | null => {
  for (let date = shiftDateStr(lastDate, 1); date < todayISO; date = shiftDateStr(date, 1)) {
    if (plan.startDate && date < plan.startDate) continue;
    if (isPlannedDateBlocked(date, plan)) continue;
    if (resolvePlannedDayForDate(date, plan.days, plan.scheduleOverrides, plan.startDate)) return date;
  }
  return null;
};

const WEEKDAY_FROM_PL = ["niedzieli", "poniedziałku", "wtorku", "środy", "czwartku", "piątku", "soboty"];
const WEEKDAY_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekdayIndex = (dateISO: string): number => new Date(`${dateISO}T12:00:00Z`).getUTCDay();

export const buildComebackPush = (step: 4 | 8, lang: Lang, daysAway: number, missedDate: string): { title: string; body: string } => {
  if (step === 8) {
    return lang === "en"
      ? { title: "A week without training", body: "You can ease back in: a lighter start is waiting in the app. Taking a break? Turn on vacation." }
      : { title: "Tydzień bez treningu", body: "Możesz wrócić lżej: w aplikacji czeka łagodniejszy start. Masz przerwę? Włącz urlop." };
  }
  const day = weekdayIndex(missedDate);
  return lang === "en"
    ? { title: `Your workout has been waiting since ${WEEKDAY_EN[day]}`, body: `${daysAway} days off. One session today is enough to get back on track.` }
    : { title: `Trening czeka od ${WEEKDAY_FROM_PL[day]}`, body: `${daysAway} dni przerwy. Jeden trening dziś wystarczy, żeby wrócić do rytmu.` };
};

export const buildComebackEmail = (params: {
  lang: Lang;
  firstName: string;
  lastDate: string;
  focus: string;
  unsubscribeUrl: string;
}): { subject: string; html: string } => {
  const { lang, firstName, lastDate, focus } = params;
  const en = lang === "en";
  const dateLabel = new Date(`${lastDate}T12:00:00Z`).toLocaleDateString(en ? "en-US" : "pl-PL", {
    weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
  });
  const focusLabel = focus ? ` (${esc(en ? localizeFocusEn(focus) : focus)})` : "";
  const subject = en ? "Two weeks off. Ready to come back?" : "Dwa tygodnie przerwy. Wracamy?";
  const last = en
    ? `${firstName ? `${esc(firstName)}, your` : "Your"} last workout: ${dateLabel}${focusLabel}.`
    : `${firstName ? `${esc(firstName)}, ostatni` : "Ostatni"} trening: ${dateLabel}${focusLabel}.`;
  const bodyHtml = [
    emailHeading(subject),
    emailParagraph(`${last} ${en
      ? "Nothing is lost: your whole history is waiting in the app, and you can make the first sessions lighter."
      : "Nic nie przepadło: cała historia czeka w aplikacji, a pierwsze sesje możesz zrobić lżej."}`),
    emailButton(APP_URL, en ? "Come back with a lighter workout" : "Wróć lżejszym treningiem"),
    emailParagraph(en
      ? "Taking a break? You can turn on vacation on the Today screen with one tap."
      : "Masz przerwę? Na ekranie „Dzisiaj” włączysz urlop jednym dotknięciem."),
    emailMuted(`${en
      ? "This is the last reminder: we will not write again until you are back."
      : "To ostatnie przypomnienie: nie napiszemy więcej, dopóki nie wrócisz."} ${emailLink(
      params.unsubscribeUrl,
      en ? "Unsubscribe from reminders" : "Wypisz się z przypomnień",
    )}.`),
  ].join("\n");
  const html = renderEmailLayout({
    lang,
    preheader: en ? "Your history is waiting. The first sessions can be lighter." : "Historia czeka. Pierwsze sesje mogą być lżejsze.",
    reason: en
      ? "You are receiving this email because you agreed to marketing messages and reminders after a break are turned on in Strength Save."
      : "Dostajesz tę wiadomość, bo masz zgodę marketingową i włączone przypomnienia po przerwie w Strength Save.",
    replyHint: true,
    bodyHtml,
  });
  return { subject, html };
};

export async function runComebackReminder(deps: ComebackReminderDeps): Promise<{
  candidates: number;
  pushes: number;
  emails: number;
  failed: number;
}> {
  let candidates = 0;
  let pushes = 0;
  let emails = 0;
  let failed = 0;

  const users = (await deps.listUsers()).filter((user) => {
    if (!(user.status === undefined || user.status === "active")) return false;
    if (user.access?.enabled === false) return false;
    if (user.notificationPrefs?.comebackReminder === false) return false;
    return localDayParts(deps.now, user.timeZone).hour === COMEBACK_LOCAL_HOUR;
  });
  if (users.length === 0) return { candidates, pushes, emails, failed };

  const plans = await deps.getPlans(users.map((user) => user.uid));

  const processUser = async (user: ComebackUser) => {
    const plan = plans.get(user.uid);
    if (!plan || plan.days.length === 0 || plan.status === "ended") return;
    const todayISO = localDayParts(deps.now, user.timeZone).dateStr;
    if (plan.startDate && plan.startDate > todayISO) return;
    // Zgłoszona przerwa (urlop albo tryb lżejszy, dowolny poziom) = cisza.
    if (inWindow(plan.vacation, todayISO) || inWindow(plan.reducedMode, todayISO)) return;

    const last = await deps.getLastCompletedWorkout(user.uid);
    if (!last || last.date >= todayISO) return;
    const daysAway = daysBetween(last.date, todayISO);
    const step = resolveComebackStep(daysAway);
    if (!step) return;
    const marker = user.comebackReminder?.anchor === last.date ? user.comebackReminder : null;
    const sent = marker ? marker.sent.filter((value) => typeof value === "number") : [];
    if (sent.some((value) => value >= step)) return;
    const missedDate = firstMissedDate(plan, last.date, todayISO);
    if (!missedDate) return;

    candidates += 1;
    const lang: Lang = user.language === "en" ? "en" : "pl";
    const firstName = (user.displayName || "").trim().split(" ")[0];
    const nextMarker: ComebackMarker = { anchor: last.date, sent: [...sent, step] };

    try {
      if (step === 14) {
        if (!user.email || user.consents?.marketingGranted !== true) return;
        const url = deps.unsubscribeUrl(user.uid);
        const { subject, html } = buildComebackEmail({ lang, firstName, lastDate: last.date, focus: last.dayFocus ?? "", unsubscribeUrl: url });
        const response = await deps.sendEmail(user.email, subject, html, listUnsubscribeHeaders(url));
        if (deps.logEmail) {
          try {
            await deps.logEmail({
              uid: user.uid, to: user.email, type: "comeback_reminder", subject, transport: "ses",
              ...(response.sesMessageId ? { sesMessageId: response.sesMessageId } : {}),
              status: response.error ? "failed" : "sent",
              ...(response.error ? { error: response.error.message } : {}),
              sentAt: new Date().toISOString(), lang,
            }, html);
          } catch (error) {
            logger.error(`[comebackReminder] email_log write failed for ${user.uid}`, error);
          }
        }
        if (response.error) {
          failed += 1;
          logger.error(`[comebackReminder] provider rejected for ${user.uid}: ${response.error.message}`);
          return;
        }
        emails += 1;
        await deps.markSent(user.uid, nextMarker);
        return;
      }

      const registrations = (await deps.getTokens(user.uid)).filter((registration) => !!registration.token);
      if (registrations.length === 0) return;
      const { title, body } = buildComebackPush(step, lang, daysAway, missedDate);
      const tokens = registrations.map((registration) => registration.token);
      let delivered = 0;
      for (let index = 0; index < tokens.length; index += 500) {
        const batch = tokens.slice(index, index + 500);
        const result = await deps.sendMulticast(batch, title, body);
        delivered += result.successCount;
        const invalid = getInvalidFcmTokens(batch, result.responses);
        if (invalid.length > 0) {
          await deps.deleteRegistrations(registrations
            .filter((registration) => invalid.includes(registration.token))
            .map((registration) => registration.id));
        }
      }
      if (delivered > 0) pushes += 1;
      else failed += 1;
      // Próg odhaczony także po nieudanej wysyłce: jedno przypomnienie na próg, bez ponawiania co dzień.
      await deps.markSent(user.uid, nextMarker);
    } catch (error) {
      failed += 1;
      logger.error(`[comebackReminder] failed for ${user.uid}`, error);
    }
  };

  await forEachWithConcurrency(users, COMEBACK_CONCURRENCY, processUser);
  return { candidates, pushes, emails, failed };
}

export const buildFirestoreComebackDeps = (
  db: admin.firestore.Firestore,
  now: Date,
  unsubscribeKey: Buffer,
  sendMulticast: ComebackReminderDeps["sendMulticast"],
  emailSender: typeof sendSesEmail = sendSesEmail,
): ComebackReminderDeps => ({
  listUsers: async () => {
    const users: ComebackUser[] = [];
    let last: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    for (;;) {
      let query = db.collection("users")
        .select("email", "status", "access", "notificationPrefs", "language", "displayName", "timeZone", "consents", "comebackReminder")
        .orderBy("__name__")
        .limit(1000);
      if (last) query = query.startAfter(last);
      const page = await query.get();
      page.docs.forEach((doc) => users.push({ uid: doc.id, ...(doc.data() as Omit<ComebackUser, "uid">) }));
      if (page.docs.length < 1000) break;
      last = page.docs[page.docs.length - 1];
    }
    return users;
  },
  getPlans: async (userIds) => {
    const plans = new Map<string, ReminderPlan>();
    for (let index = 0; index < userIds.length; index += 300) {
      const snapshots = await db.getAll(...userIds.slice(index, index + 300).map((uid) => db.collection("training_plans").doc(uid)));
      snapshots.forEach((snap) => {
        if (snap.exists) plans.set(snap.id, mapReminderPlanDoc(snap.data() ?? {}));
      });
    }
    return plans;
  },
  getLastCompletedWorkout: async (uid) => {
    // Indeks złożony userId + completed + date (desc) istnieje w firestore.indexes.json.
    const snap = await db.collection("workouts")
      .where("userId", "==", uid)
      .where("completed", "==", true)
      .orderBy("date", "desc")
      .limit(1)
      .get();
    if (snap.empty) return null;
    const data = snap.docs[0].data();
    if (typeof data.date !== "string") return null;
    return { date: data.date, ...(typeof data.dayFocus === "string" ? { dayFocus: data.dayFocus } : {}) };
  },
  getTokens: async (uid) => {
    const snap = await db.collection(FCM_TOKEN_REGISTRATIONS_COLLECTION).where("userId", "==", uid).get();
    return snap.docs.map((doc) => ({ id: doc.id, token: typeof doc.data().token === "string" ? doc.data().token as string : "" }));
  },
  sendMulticast,
  deleteRegistrations: async (registrationIds) => {
    await Promise.all(registrationIds.map((id) => db.collection(FCM_TOKEN_REGISTRATIONS_COLLECTION).doc(id).delete()));
  },
  sendEmail: async (to, subject, html, headers) => {
    try {
      return await emailSender({ to, subject, html, ...(headers ? { headers } : {}) });
    } catch (error) {
      return { transport: "ses", error: { message: safeSesErrorCode(error) } };
    }
  },
  unsubscribeUrl: (uid) => unsubscribeUrl(uid, unsubscribeKey, "comebackReminder"),
  logEmail: (entry, html) => writeEmailLog(db, entry, html),
  markSent: async (uid, marker) => {
    await db.collection("users").doc(uid).update({ comebackReminder: marker });
  },
  now,
});

export const comebackReminder = onSchedule(
  {
    schedule: "0 * * * *",
    timeZone: "UTC",
    timeoutSeconds: 300,
    secrets: [...SES_EMAIL_SECRETS, unsubscribePepper],
  },
  withCostGuard("comebackReminder", async () => {
    const db = admin.firestore();
    const now = new Date();
    const result = await runComebackReminder(buildFirestoreComebackDeps(
      db,
      now,
      deriveUnsubscribeKey(unsubscribePepper.value()),
      (tokens, title, body) => admin.messaging().sendEachForMulticast({
        tokens,
        notification: { title, body },
        data: { type: "comeback-reminder" },
        apns: { payload: { aps: { sound: "default" } } },
      }),
    ));
    logger.info("[comebackReminder] done", result);
  }),
);
