import { describe, expect, it, vi } from "vitest";
import {
  buildComebackEmail,
  COMEBACK_LOCAL_HOUR,
  resolveComebackStep,
  runComebackReminder,
  type ComebackReminderDeps,
  type ComebackUser,
} from "./comeback-reminder";

// Czwartek 3 grudnia 2026, 18:00 w Warszawie (17:00 UTC).
const NOW = new Date("2026-12-03T17:00:00Z");
const DAYS = [
  { id: "day-a", weekday: "monday", focus: "Full Body A" },
  { id: "day-b", weekday: "wednesday", focus: "Full Body B" },
  { id: "day-c", weekday: "friday", focus: "Full Body C" },
];

const user = (over: Partial<ComebackUser> = {}): ComebackUser => ({
  uid: "u1", displayName: "Alex Kowalski", email: "alex@example.test", language: "pl",
  timeZone: "Europe/Warsaw", consents: { marketingGranted: true }, ...over,
});

const makeDeps = (over: Partial<ComebackReminderDeps> & { users?: ComebackUser[]; lastDate?: string | null } = {}) => {
  const deps: ComebackReminderDeps = {
    listUsers: vi.fn(async () => over.users ?? [user()]),
    getPlans: vi.fn(async (uids: string[]) => new Map(uids.map((uid) => [uid, { days: DAYS, startDate: "2026-11-02" }]))),
    getLastCompletedWorkout: vi.fn(async () => (over.lastDate === null ? null : { date: over.lastDate ?? "2026-11-29", dayFocus: "Full Body C" })),
    getTokens: vi.fn(async () => [{ id: "reg-1", token: "tok-1" }]),
    sendMulticast: vi.fn(async (tokens: string[]) => ({ successCount: tokens.length, failureCount: 0, responses: tokens.map(() => ({ success: true })) })),
    deleteRegistrations: vi.fn(async () => undefined),
    sendEmail: vi.fn(async () => ({ transport: "ses" as const, sesMessageId: "m-1" })),
    unsubscribeUrl: (uid: string) => `https://example.test/unsub?uid=${uid}`,
    markSent: vi.fn(async () => undefined),
    now: NOW,
    ...over,
  };
  return deps;
};

describe("resolveComebackStep", () => {
  it("push w dniu 4 i 8, mail w dniu 14, potem cisza", () => {
    expect([0, 3].map(resolveComebackStep)).toEqual([null, null]);
    expect([4, 7].map(resolveComebackStep)).toEqual([4, 4]);
    expect([8, 13].map(resolveComebackStep)).toEqual([8, 8]);
    expect([14, 20].map(resolveComebackStep)).toEqual([14, 14]);
    expect([21, 90].map(resolveComebackStep)).toEqual([null, null]);
  });
});

describe("runComebackReminder", () => {
  it("dzień 4: push z dniem pierwszej opuszczonej sesji i znacznik progu", async () => {
    const deps = makeDeps(); // ostatni trening 29.11 (niedziela) → 4 dni; opuszczone: pon 30.11, śr 2.12
    const result = await runComebackReminder(deps);
    expect(result).toMatchObject({ pushes: 1, emails: 0 });
    expect(deps.sendMulticast).toHaveBeenCalledWith(
      ["tok-1"],
      "Trening czeka od poniedziałku",
      "4 dni przerwy. Jeden trening dziś wystarczy, żeby wrócić do rytmu.",
    );
    expect(deps.markSent).toHaveBeenCalledWith("u1", { anchor: "2026-11-29", sent: [4] });
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it("ten sam próg nie wychodzi drugi raz dla tej samej przerwy", async () => {
    const deps = makeDeps({ users: [user({ comebackReminder: { anchor: "2026-11-29", sent: [4] } })] });
    expect(await runComebackReminder(deps)).toMatchObject({ pushes: 0, emails: 0 });
    expect(deps.sendMulticast).not.toHaveBeenCalled();
  });

  it("po treningu znacznik się zeruje: nowa przerwa dostaje swoje przypomnienia", async () => {
    const deps = makeDeps({ users: [user({ comebackReminder: { anchor: "2026-11-10", sent: [4, 8, 14] } })] });
    expect(await runComebackReminder(deps)).toMatchObject({ pushes: 1 });
    expect(deps.markSent).toHaveBeenCalledWith("u1", { anchor: "2026-11-29", sent: [4] });
  });

  it("dzień 8: drugi push, po angielsku dla konta EN", async () => {
    const deps = makeDeps({ lastDate: "2026-11-25", users: [user({ language: "en", comebackReminder: { anchor: "2026-11-25", sent: [4] } })] });
    await runComebackReminder(deps);
    expect(deps.sendMulticast).toHaveBeenCalledWith(["tok-1"], "A week without training", expect.stringContaining("lighter start"));
    expect(deps.markSent).toHaveBeenCalledWith("u1", { anchor: "2026-11-25", sent: [4, 8] });
  });

  it("dzień 14: jeden e-mail z linkiem wypisu, tylko ze zgodą marketingową", async () => {
    const deps = makeDeps({ lastDate: "2026-11-19" });
    expect(await runComebackReminder(deps)).toMatchObject({ pushes: 0, emails: 1 });
    const [to, subject, html, headers] = (deps.sendEmail as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(to).toBe("alex@example.test");
    expect(subject).toBe("Dwa tygodnie przerwy. Wracamy?");
    expect(html).toContain("https://example.test/unsub?uid=u1");
    expect(html).toContain("Alex, ostatni trening: czwartek, 19 listopada (Full Body C).");
    expect(headers).toEqual(expect.arrayContaining([{ name: "List-Unsubscribe", value: "<https://example.test/unsub?uid=u1>" }]));
    expect(deps.markSent).toHaveBeenCalledWith("u1", { anchor: "2026-11-19", sent: [14] });
    expect(deps.sendMulticast).not.toHaveBeenCalled();

    const noConsent = makeDeps({ lastDate: "2026-11-19", users: [user({ consents: { marketingGranted: false } })] });
    expect(await runComebackReminder(noConsent)).toMatchObject({ pushes: 0, emails: 0 });
    expect(noConsent.sendEmail).not.toHaveBeenCalled();
    expect(noConsent.markSent).not.toHaveBeenCalled();
  });

  it("nieudany e-mail nie stawia znacznika (ponowienie następnego dnia)", async () => {
    const deps = makeDeps({ lastDate: "2026-11-19", sendEmail: vi.fn(async () => ({ transport: "ses" as const, error: { message: "Throttling" } })) });
    expect(await runComebackReminder(deps)).toMatchObject({ emails: 0, failed: 1 });
    expect(deps.markSent).not.toHaveBeenCalled();
  });

  it("po trzech tygodniach cisza, także dla konta, które nie dostało wcześniejszych progów", async () => {
    const deps = makeDeps({ lastDate: "2026-11-01" });
    expect(await runComebackReminder(deps)).toMatchObject({ pushes: 0, emails: 0 });
    expect(deps.getTokens).not.toHaveBeenCalled();
  });

  it("milczy poza lokalną godziną wysyłki i przy wyłączonym przełączniku", async () => {
    expect(COMEBACK_LOCAL_HOUR).toBe(18);
    const early = makeDeps({ now: new Date("2026-12-03T12:00:00Z") });
    expect(await runComebackReminder(early)).toMatchObject({ candidates: 0 });
    expect(early.getPlans).not.toHaveBeenCalled();

    const optedOut = makeDeps({ users: [user({ notificationPrefs: { comebackReminder: false } })] });
    expect(await runComebackReminder(optedOut)).toMatchObject({ candidates: 0 });
    const suspended = makeDeps({ users: [user({ status: "suspended" })] });
    expect(await runComebackReminder(suspended)).toMatchObject({ candidates: 0 });
  });

  it("milczy bez aktywnego planu, bez historii treningów i przy zgłoszonej przerwie", async () => {
    const plan = (extra: Record<string, unknown>) => vi.fn(async (uids: string[]) => new Map(uids.map((uid) => [uid, { days: DAYS, startDate: "2026-11-02", ...extra }])));
    const cases = [
      makeDeps({ getPlans: vi.fn(async () => new Map()) }),
      makeDeps({ getPlans: plan({ status: "ended" }) }),
      makeDeps({ getPlans: plan({ vacation: { startDate: "2026-12-01", endDate: "2026-12-10", activity: "mains_only" } }) }),
      makeDeps({ getPlans: plan({ reducedMode: { startDate: "2026-12-02", endDate: "2026-12-05", level: "lighter" } }) }),
      makeDeps({ lastDate: null }),
    ];
    for (const deps of cases) {
      expect(await runComebackReminder(deps)).toMatchObject({ pushes: 0, emails: 0 });
      expect(deps.sendMulticast).not.toHaveBeenCalled();
    }
  });

  it("bez opuszczonej zaplanowanej sesji nie przypomina (plan raz w tygodniu, pauza po lżejszym starcie)", async () => {
    const weekly = makeDeps({ getPlans: vi.fn(async (uids: string[]) => new Map(uids.map((uid) => [uid, { days: [{ id: "d", weekday: "sunday" }], startDate: "2026-11-02" }]))) });
    expect(await runComebackReminder(weekly)).toMatchObject({ pushes: 0 });

    const paused = makeDeps({ getPlans: vi.fn(async (uids: string[]) => new Map(uids.map((uid) => [uid, {
      days: DAYS, startDate: "2026-11-02", reducedMode: { startDate: "2026-11-30", endDate: "2026-12-02", level: "pause" },
    }]))) });
    expect(await runComebackReminder(paused)).toMatchObject({ pushes: 0 });
  });

  it("bez tokenu push nie stawia znacznika; martwe tokeny są sprzątane", async () => {
    const noTokens = makeDeps({ getTokens: vi.fn(async () => []) });
    expect(await runComebackReminder(noTokens)).toMatchObject({ pushes: 0 });
    expect(noTokens.markSent).not.toHaveBeenCalled();

    const dead = makeDeps({
      sendMulticast: vi.fn(async () => ({ successCount: 0, failureCount: 1, responses: [{ success: false, error: { code: "messaging/registration-token-not-registered" } }] })),
    });
    await runComebackReminder(dead);
    expect(dead.deleteRegistrations).toHaveBeenCalledWith(["reg-1"]);
  });
});

describe("buildComebackEmail", () => {
  it("wersja angielska i brak imienia", () => {
    const { subject, html } = buildComebackEmail({ lang: "en", firstName: "", lastDate: "2026-11-19", focus: "", unsubscribeUrl: "https://example.test/u" });
    expect(subject).toBe("Two weeks off. Ready to come back?");
    expect(html).toContain("Your last workout: Thursday, November 19.");
    expect(html).toContain("This is the last reminder");
  });

  it("escapuje dane z konta", () => {
    const { html } = buildComebackEmail({ lang: "pl", firstName: "<b>X</b>", lastDate: "2026-11-19", focus: "A & B", unsubscribeUrl: "https://example.test/u" });
    expect(html).not.toContain("<b>X</b>");
    expect(html).toContain("A &amp; B");
  });
});

describe("wypis jednym kliknięciem", () => {
  it("link z maila ma własny zakres i wyłącza tylko przypomnienia po przerwie", async () => {
    const { deriveUnsubscribeKey, handleUnsubscribeRequest, scopeFromQuery, unsubscribeToken, unsubscribeUrl } = await import("./email-unsubscribe");
    const key = deriveUnsubscribeKey("pepper-for-tests");
    const url = new URL(unsubscribeUrl("u1", key, "comebackReminder"));
    expect(scopeFromQuery(url.searchParams.get("scope") ?? url.searchParams.get("type") ?? [...url.searchParams.values()].find((value) => value === "comeback"))).toBe("comebackReminder");
    expect(scopeFromQuery(undefined)).toBe("weeklyDigest");
    expect(scopeFromQuery("announcements")).toBe("announcementEmails");

    const optOut = vi.fn(async () => undefined);
    const token = unsubscribeToken("u1", key, "comebackReminder");
    const done = await handleUnsubscribeRequest({ key, optOut }, { method: "POST", uid: "u1", token, scope: "comebackReminder" });
    expect(done.status).toBe(200);
    expect(optOut).toHaveBeenCalledWith("u1", "comebackReminder");
    // Token innego zakresu nie wyłącza przypomnień.
    const wrong = await handleUnsubscribeRequest({ key, optOut }, { method: "POST", uid: "u1", token: unsubscribeToken("u1", key), scope: "comebackReminder" });
    expect(wrong.status).not.toBe(200);
  });
});
