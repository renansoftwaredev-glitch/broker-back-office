// Task R5b-3 end to end against the local Supabase: after a booking. The page's posts as the browser makes them (the request's headers
// mocked: origin, IP, user agent). A booking answers its change token; the engine's messages carry the same reschedule and cancel links
// (masked in the stored copy); moving through the reschedule link keeps the booker's zone, emits appointment.changed (the reminders' wait
// moves) and tells the person; cancelling through the cancel link emits appointment.cancelled (the reminders end) and tells the person;
// past the calendar's window both change nothing. A one-time link books once. Confirm new bookers' confirmation and reminders wait for the
// confirmation. {{business.booking_link}} points to the default booking page, else to the saved link.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
  client: null as unknown,
  headers: {} as Record<string, string>,
  afters: [] as (() => unknown)[],
  tokens: [] as string[],
}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => state.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(state.headers) }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => unknown) => void state.afters.push(run) }));
// the confirmation link's token, as the page made it (only its hash is kept)
vi.mock("@/lib/proposals/token", async (original) => {
  const real = await original<typeof import("@/lib/proposals/token")>();
  return { ...real, newLinkToken: () => { const made = real.newLinkToken(); state.tokens.push(made.token); return made; } };
});

import { makeOnceLink, saveCalendar, saveCalendarPreferences, saveSchedule, sendOnceLink, setCalendarMembers } from "@/lib/actions/calendars";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { bookOnPage, cancelOnPage, changeView, confirmUse, leadOnPage, loadStamp, moveOnPage, onceView } from "@/lib/booking/server";
import { BOOKING_WORDS, changePaths, isZone } from "@/lib/booking/words";
import { loadAllPacks } from "@/lib/packs/load";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { clockDays, fakeEmail, fakeSms, publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
const ZONE = "America/Chicago";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const APP = "http://app.example.test";
let fx: Fixture;
let owner: Member;

const iso = (ms: number) => new Date(ms).toISOString();
const hourAhead = (days: number) => Math.floor((Date.now() + days * DAY) / HOUR) * HOUR;
const ALL_WEEK = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opens: "00:00", closes: "24:00" }));
const must = <T>(result: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(`the action failed: ${result.error}`);
  return result.data;
};
const from = (ip: string, origin = APP) => (state.headers = { origin, "x-forwarded-for": `${ip}, 10.0.0.1`, "user-agent": "Integration browser" });

type Page = { clientId: number; slug: string; calendarId: number; link: { client: string; calendar: string } };
// A client with the owner's personal calendar (60 minutes every hour, all week, no notice, in person), as Settings makes one.
async function bookingPage(name: string, patch: Partial<Parameters<typeof saveCalendar>[0]> = {}, client: Record<string, unknown> = {}): Promise<Page> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE, ...client }).select("id").single(), "make a client").id;
  ok(await admin.from("locations").insert({ client_id: clientId, name: "Main office", phone: "+13125550100" }).select("id"), "add the location");
  ok(
    await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail", sms_provider: "twilio", a2p_status: "approved", a2p_provider: "twilio" }, { onConflict: "client_id" }).select("client_id"),
    "send texts and email",
  );
  state.client = owner.client;
  const schedule = must(await saveSchedule({ clientId, name: "Week", timeZone: ZONE, ownerUserId: owner.id, rules: ALL_WEEK }));
  const calendar = must(
    await saveCalendar({
      clientId, name: "Diagnostic visit", slug: "diagnostic-visit", type: "personal", ownerUserId: owner.id, durationMin: 60, slotIntervalMin: 60, bufferBeforeMin: 0,
      bufferAfterMin: 0, minNoticeMin: 0, maxDaysAhead: 30, locationKind: "in_person", locationText: "12 Main St", active: true, color: "blue", ...patch,
    }),
  );
  must(await setCalendarMembers({ calendarId: calendar.id, members: [{ userId: owner.id, scheduleId: schedule.id }] }));
  const slug = ok(await admin.from("clients").select("booking_slug").eq("id", clientId).single(), "read the link").booking_slug;
  return { clientId, slug, calendarId: calendar.id, link: { client: slug, calendar: "diagnostic-visit" } };
}
const booker = (page: Page, startsAt: number, who: { name: string; phone: string; email: string }, extra: Record<string, unknown> = {}) => ({
  ...page.link, startsAt: iso(startsAt), timeZone: "America/New_York", ...who, stamp: loadStamp(page.calendarId, Date.now() - 4_000)!, ...extra,
});
async function book(page: Page, startsAt: number, who: { name: string; phone: string; email: string }, extra: Record<string, unknown> = {}) {
  const answer = await bookOnPage(booker(page, startsAt, who, extra));
  if (!answer.ok) throw new Error(`the booking failed: ${answer.error}`);
  return answer.booked;
}
const appointment = async (clientId: number) =>
  ok(await admin.from("appointments").select("id, starts_at, status, timezone, cancel_reason, contact_id").eq("client_id", clientId).order("id"), "read the appointments");
const alerts = async (clientId: number) => ok(await admin.from("notifications").select("text").eq("client_id", clientId).order("id"), "read the alerts").map((n) => n.text);
const changeHits = (clientId: number) => (superuserQuery(`select count(*)::int as n from private.booking_hits where client_id = ${Number(clientId)} and kind = 'change'`) as { n: number }[])[0]!.n;

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("LINK_TOKEN_SECRET", "integration-booking-after-secret-0123456789");
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  // Task R5c-4: the calendar person's own alerts by email are off here (these tests count the customers' emails; staff-alerts.test.ts has the team's)
  ok(await admin.from("user_alert_settings").upsert({ user_id: owner.id, email_kinds: [] }, { onConflict: "user_id" }).select("user_id"), "no alert emails");
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(() => {
  state.afters = [];
  state.tokens = [];
  from(`198.51.100.${Math.floor(Math.random() * 200) + 1}`);
});
afterEach(async () => {
  await fx.resetClients();
});
afterAll(async () => {
  await fx?.cleanup();
  vi.unstubAllEnvs();
});

test("the booking's change links: in the engine's messages (masked when kept), a move and a cancel with events, alerts and the reminders following", { timeout: 120_000 }, async () => {
  const page = await bookingPage("After change");
  const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
  const reminders = await publishWorkflow(fx, { id: page.clientId }, hvac.workflows!.appointment_reminders!.definition as WorkflowDefinition);
  // a workflow of the business's own that sends the links
  const links: WorkflowDefinition = {
    schema: 1, triggers: [{ id: "t_booked02", kind: "appointment.booked", params: {} }],
    settings: { subject: "appointment", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false }, goals: [],
    nodes: [{ id: "n_links001", type: "action", kind: "send_email", purpose: "transactional", params: { subject: "Your links", body: "Move it: {{appointment.reschedule_link}} or cancel: {{appointment.cancel_link}}" } }],
  } as unknown as WorkflowDefinition;
  await publishWorkflow(fx, { id: page.clientId }, links);
  const start = hourAhead(5);
  const booked = await book(page, start, { name: "Bo Ray", phone: "(773) 555-0143", email: "bo@example.test" });
  expect(booked.change).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const token = booked.change!;
  const [ap] = await appointment(page.clientId);

  const email = fakeEmail();
  const T0 = Date.now();
  await tick({ now: () => T0, providers: { email: email.sender, sms: fakeSms().sender } });
  // the reminders' confirmation (by email: no reminders box) and the business's own email with the booked step's very links
  expect(email.sent.map((s) => s.to).sort()).toEqual(["bo@example.test", "bo@example.test"]);
  const mail = email.sent.find((s) => s.subject === "Your links")!;
  expect(mail.body).toBe(`Move it: ${APP}${changePaths(token).reschedule} or cancel: ${APP}${changePaths(token).cancel}`);
  const kept = ok(await admin.from("messages").select("body").eq("client_id", page.clientId).eq("subject", "Your links"), "read the stored copy");
  expect(kept.map((m) => m.body)).toEqual(["Move it: [reschedule link] or cancel: [cancel link]"]);
  const runOf = async () =>
    ok(await admin.from("enrollments").select("status, node_id, next_run_at").eq("workflow_id", reminders.workflowId).eq("subject_id", ap!.id).single(), "read the run");
  expect(await runOf()).toMatchObject({ status: "active", node_id: "n_wait72h1" });
  expect(Date.parse((await runOf()).next_run_at!)).toBe(clockDays(start, -3, ZONE));

  // the reschedule link's page reads the booking in the booker's zone; opening it changed nothing
  expect(await changeView(token)).toMatchObject({ cancel: "open", reschedule: "open", hours: 24, timeZone: "America/New_York", startsAt: iso(start) });
  // a post from another site changes nothing and is not counted
  from("203.0.113.30", "https://elsewhere.example");
  expect(await moveOnPage({ token, startsAt: iso(start + DAY), timeZone: "America/New_York" })).toEqual({ ok: false, error: BOOKING_WORDS.moveFailed });
  expect(await cancelOnPage(token)).toBe("failed");
  expect(changeHits(page.clientId)).toBe(0);

  // moved a day later: the length and the booker's zone kept, appointment.changed, the person told, and the reminders' wait moves
  from("203.0.113.30");
  const later = start + DAY;
  expect(await moveOnPage({ token, startsAt: iso(later), timeZone: "America/New_York" })).toEqual({
    ok: true, booked: { startsAt: iso(later), endsAt: iso(later + HOUR), timeZone: "America/New_York", reminders: null, change: token, uid: booked.uid, sequence: expect.any(Number), with: null, meeting: null },
  });
  expect((await appointment(page.clientId))[0]).toMatchObject({ id: ap!.id, starts_at: expect.any(String), timezone: "America/New_York", status: "booked" });
  expect(Date.parse((await appointment(page.clientId))[0]!.starts_at)).toBe(later);
  expect(fx.automationEvents({ id: page.clientId }, "appointment.changed")).toBe(1);
  expect(await alerts(page.clientId)).toEqual([expect.stringMatching(/^New booking: /), expect.stringMatching(/^Appointment moved: Diagnostic visit, Bo Ray, now /)]);
  expect(changeHits(page.clientId)).toBe(1); // counted per IP
  await tick({ now: () => T0 + 60_000, providers: { email: email.sender } });
  expect(Date.parse((await runOf()).next_run_at!)).toBe(clockDays(later, -3, ZONE));

  // a time taken since: the next free ones, and nothing moves
  await book(page, later + 2 * HOUR, { name: "Cy Fox", phone: "(773) 555-0144", email: "cy@example.test" });
  const taken = await moveOnPage({ token, startsAt: iso(later + 2 * HOUR), timeZone: "America/New_York" });
  expect(taken).toMatchObject({ ok: false, error: BOOKING_WORDS.takenTitle });
  expect((taken as { taken: string[] }).taken[0]).toBe(iso(later + 3 * HOUR));
  expect(Date.parse((await appointment(page.clientId))[0]!.starts_at)).toBe(later);

  // cancelled by the customer: appointment.cancelled, the person told, and the reminders end
  expect(await cancelOnPage(token)).toBe("cancelled");
  expect((await appointment(page.clientId))[0]).toMatchObject({ status: "cancelled", cancel_reason: "Cancelled by the customer" });
  expect(fx.automationEvents({ id: page.clientId }, "appointment.cancelled")).toBe(1);
  expect((await alerts(page.clientId)).at(-1)).toMatch(/^Appointment cancelled: Diagnostic visit, Bo Ray, /);
  await tick({ now: () => T0 + 120_000, providers: { email: email.sender } });
  expect((await runOf()).status).not.toBe("active");
  // its links have expired: they read the same as a token nobody holds, and do nothing
  expect(await changeView(token)).toMatchObject({ cancel: "expired", reschedule: "expired" });
  expect(await cancelOnPage(token)).toBe("gone");
  expect(await moveOnPage({ token, startsAt: iso(later + 5 * HOUR), timeZone: "America/New_York" })).toMatchObject({ ok: false, gone: true });
  expect(await changeView("x".repeat(43))).toBeNull();
});

// The booker's own time of day: texts go 9 AM to 8 PM (Sunday from noon) in the contact's zone, by the default sending rules. Task C200's
// gate: only the zones the page offers (this runtime lists India as Asia/Calcutta, so Asia/Kolkata was refused from about 11:00 to 13:30 UTC,
// when it was the first zone in its afternoon)
const ZONES = ["Pacific/Kiritimati", "Pacific/Auckland", "Australia/Sydney", "Asia/Tokyo", "Asia/Shanghai", "Asia/Kolkata", "Asia/Dubai", "Europe/Moscow", "Europe/Berlin",
  "Europe/London", "Atlantic/Azores", "America/Sao_Paulo", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"].filter(isZone);
const hourIn = (zone: string) => Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: zone }).format(new Date()));
const zoneWhere = (night: boolean) => ZONES.find((z) => (night ? hourIn(z) >= 1 && hourIn(z) < 7 : hourIn(z) >= 13 && hourIn(z) < 19))!;
const localAt = (zone: string, ms: number) =>
  Object.fromEntries(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", weekday: "short", timeZone: zone }).formatToParts(ms).map((p) => [p.type, p.value]));

// Fix round 1 (m6): each booker's zone is the one they booked in, stored on the contact the booking made (never set by hand here): one
// booker's night holds her text to her morning, another's day sends his at once. Task C200 (R5b-3 review m3, EN408): the email
// confirmation goes to both at once as well (quiet hours are for texts), and the text still waits for her morning.
test("the confirmation: an email at once to both, and the text in each booker's own hours, in the zone they booked in: held through her night, at once in his day", { timeout: 90_000 }, async () => {
  const page = await bookingPage("After quiet");
  const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
  const { workflowId } = await publishWorkflow(fx, { id: page.clientId }, hvac.workflows!.appointment_reminders!.definition as WorkflowDefinition);
  const night = zoneWhere(true);
  const day = zoneWhere(false);
  const mara = { name: "Mara Whitfield", phone: "(773) 555-0142", email: "mara.quiet@example.test" };
  const lee = { name: "Lee Park", phone: "(773) 555-0150", email: "lee.quiet@example.test" };
  // fix round 2 (n1): as the browser does, the page saves each as a Started a booking lead first, when the phone is typed
  for (const who of [mara, lee]) await leadOnPage({ ...page.link, stamp: loadStamp(page.calendarId, Date.now() - 4_000)!, name: who.name, phone: who.phone });
  expect(ok(await admin.from("contacts").select("tags").eq("client_id", page.clientId), "read the leads").map((c) => c.tags)).toEqual([["Started a booking"], ["Started a booking"]]);
  await book(page, hourAhead(5), mara, { reminders: true, timeZone: night });
  await book(page, hourAhead(5) + HOUR, lee, { reminders: true, timeZone: day });
  const [maraAt, leeAt] = await appointment(page.clientId);
  const zoneOf = async (contactId: number) => ok(await admin.from("contacts").select("timezone").eq("id", contactId).single(), "read the contact").timezone;
  expect([await zoneOf(maraAt!.contact_id), await zoneOf(leeAt!.contact_id)]).toEqual([night, day]); // the leads' contacts, booked
  const email = fakeEmail();
  const sms = fakeSms();
  await tick({ providers: { email: email.sender, sms: sms.sender } });
  expect(sms.sent.map((s) => s.to)).toEqual(["+17735550150"]); // his day: at once
  expect(sms.sent[0]!.body).toMatch(/^Hi Lee, your appointment with After quiet \w+ is booked for /);
  // the email confirmation, at once to both, whatever the hour where they are
  expect(email.sent.map((s) => s.to).sort()).toEqual(["lee.quiet@example.test", "mara.quiet@example.test"]);
  expect(email.sent.map((s) => s.subject)).toEqual([expect.stringMatching(/^Your appointment with After quiet /), expect.stringMatching(/^Your appointment with After quiet /)]);
  const run = ok(await admin.from("enrollments").select("status, node_id, next_run_at").eq("workflow_id", workflowId).eq("subject_id", maraAt!.id).single(), "read her run");
  expect(run).toMatchObject({ status: "active", node_id: "n_conftext" }); // her text, after her email
  const morning = Date.parse(run.next_run_at!);
  expect(morning).toBeGreaterThan(Date.now()); // held until her morning: 9 AM in her stored zone (noon on a Sunday)
  const local = localAt(night, morning);
  expect(Number(local.hour)).toBe(local.weekday === "Sun" ? 12 : 9);
});

// Task C200 (EN408): the pack's confirmation and 3-day reminder emails carry each change link while that change is open for the
// appointment, and leave its line out when it is not: a switch off, both off, past the calendar's window, or a visit made by the team (no
// calendar of ours: Calendly, Google and staff-made ones alike). The texts never carry them.
test("the pack's confirmation and 3-day reminder emails carry each change link while it is open, and leave its line out otherwise", { timeout: 180_000 }, async () => {
  const reminders = loadAllPacks().find((p) => p.key === "hvac")!.workflows!.appointment_reminders!.definition as WorkflowDefinition;
  const email = fakeEmail();
  const sms = fakeSms();
  const RESCHEDULE = "\nTo pick a new time online: ";
  const CANCEL = "\nTo cancel online: ";
  const cases = [
    { name: "Links open", patch: {}, reschedule: true, cancel: true },
    { name: "Links one", patch: { allowCancel: false }, reschedule: true, cancel: false },
    { name: "Links other", patch: { allowReschedule: false }, reschedule: false, cancel: true },
    { name: "Links none", patch: { allowCancel: false, allowReschedule: false }, reschedule: false, cancel: false },
    { name: "Links late", patch: { changeHours: 720 }, reschedule: false, cancel: false },
  ];
  let staffMade: { clientId: number; workflowId: number } | null = null;
  for (const c of cases) {
    const page = await bookingPage(c.name, c.patch);
    const { workflowId } = await publishWorkflow(fx, { id: page.clientId }, reminders);
    staffMade ??= { clientId: page.clientId, workflowId };
    const to = `bo.${c.name.split(" ")[1]!.toLowerCase()}@example.test`;
    const start = hourAhead(5);
    const { change } = await book(page, start, { name: "Bo Ray", phone: "(773) 555-0143", email: to }); // no texts box: email only
    const T0 = Date.now();
    await tick({ now: () => T0, providers: { email: email.sender, sms: sms.sender } });
    const reschedule = `${RESCHEDULE}${APP}${changePaths(change!).reschedule}`;
    const cancel = `${CANCEL}${APP}${changePaths(change!).cancel}`;
    const lines = (body: string) => [body.includes(reschedule), body.includes(cancel), body.includes(RESCHEDULE), body.includes(CANCEL)];
    const confirmation = email.sent.filter((s) => s.to === to);
    expect(confirmation.map((s) => s.subject), c.name).toEqual([expect.stringMatching(/^Your appointment with /)]);
    expect(lines(confirmation[0]!.body), c.name).toEqual([c.reschedule, c.cancel, c.reschedule, c.cancel]);
    if (!c.reschedule && !c.cancel) expect(confirmation[0]!.body, c.name).toMatch(/call us at \+13125550100\.$/); // as it read before the links
    // 3 days before: the reminder's email (no texts box) carries the same lines
    const run = ok(await admin.from("enrollments").select("id, node_id").eq("workflow_id", workflowId).single(), "read the run");
    expect(run.node_id, c.name).toBe("n_wait72h1");
    ok(await admin.from("enrollments").update({ next_run_at: iso(Date.now() - 1_000) }).eq("id", run.id).select("id"), "make the run due");
    await tick({ now: () => clockDays(start, -3, ZONE), providers: { email: email.sender, sms: sms.sender } });
    const reminder = email.sent.filter((s) => s.to === to).slice(1);
    expect(reminder.map((s) => s.subject), c.name).toEqual([expect.stringMatching(/ is in 3 days$/)]);
    expect(lines(reminder[0]!.body), c.name).toEqual([c.reschedule, c.cancel, c.reschedule, c.cancel]);
    if (c.reschedule && c.cancel) {
      // the stored copies keep no token
      const kept = ok(await admin.from("messages").select("body").eq("client_id", page.clientId).eq("channel", "email").order("id"), "read the stored copies");
      expect(kept.map((m) => [m.body?.includes("To pick a new time online: [reschedule link]"), m.body?.includes("To cancel online: [cancel link]"), m.body?.includes(change!)])).toEqual([
        [true, true, false],
        [true, true, false],
      ]);
    }
  }
  expect(sms.sent).toEqual([]); // nobody ticked the texts box

  // a visit the team made (no calendar of ours), on the business whose calendar allows both: no line at all
  const zoe = ok(await admin.from("contacts").insert({ client_id: staffMade!.clientId, first_name: "Zoe", email: "zoe.staff@example.test" }).select("id").single(), "make Zoe").id;
  const at = hourAhead(6);
  ok(await admin.from("appointments").insert({ client_id: staffMade!.clientId, contact_id: zoe, title: "Diagnostic visit", starts_at: iso(at), ends_at: iso(at + HOUR) }).select("id"), "the team books Zoe");
  await tick({ providers: { email: email.sender, sms: sms.sender } });
  const hers = email.sent.filter((s) => s.to === "zoe.staff@example.test");
  expect(hers.map((s) => s.subject)).toEqual([expect.stringMatching(/^Your appointment with /)]);
  expect([hers[0]!.body.includes(RESCHEDULE), hers[0]!.body.includes(CANCEL)]).toEqual([false, false]);
  expect(hers[0]!.body).toMatch(/call us at \+13125550100\.$/);
});

test("the calendar's policy: past its window the links change nothing; a switch turned off closes its link only", { timeout: 60_000 }, async () => {
  const page = await bookingPage("After policy", { changeHours: 720, changeMessage: "Changes this close: please call us." });
  const { change: token } = await book(page, hourAhead(4), { name: "Di Lo", phone: "(773) 555-0145", email: "di@example.test" });
  expect(await changeView(token!)).toMatchObject({ cancel: "closed", reschedule: "closed", message: "Changes this close: please call us.", phone: "+13125550100" });
  expect(await cancelOnPage(token!)).toBe("gone");
  expect(await moveOnPage({ token, startsAt: iso(hourAhead(6)), timeZone: "America/New_York" })).toMatchObject({ ok: false, gone: true });
  expect((await appointment(page.clientId))[0]!.status).toBe("booked");
  expect(changeHits(page.clientId)).toBe(0);

  const second = await bookingPage("After switch", { allowCancel: false });
  const { change: other } = await book(second, hourAhead(4), { name: "Ed Moss", phone: "(773) 555-0146", email: "ed@example.test" });
  expect(await changeView(other!)).toMatchObject({ cancel: "closed", reschedule: "open" });
  expect(await cancelOnPage(other!)).toBe("gone");
  expect((await appointment(second.clientId))[0]!.status).toBe("booked");
});

test("a one-time link books once, then reads expired; sent from a record by email, its link is masked in the stored copy", { timeout: 60_000 }, async () => {
  const page = await bookingPage("After once");
  state.client = owner.client;
  const made = must(await makeOnceLink({ clientId: page.clientId, calendarId: page.calendarId }));
  expect(made.url).toMatch(new RegExp(`^${APP}/b/t/[A-Za-z0-9_-]{43}$`));
  expect(Date.parse(made.expiresAt) - Date.now()).toBeGreaterThan(7 * DAY - 60_000);
  const token = made.url.split("/").at(-1)!;
  expect(await onceView(token)).toMatchObject({ state: "open", client: page.slug, calendar: "diagnostic-visit" });
  const first = await bookOnPage(booker(page, hourAhead(3), { name: "Flo Kim", phone: "(773) 555-0147", email: "flo@example.test" }, { once: token }));
  expect(first).toMatchObject({ ok: true });
  // the second booking on it: the link has expired (as one nobody holds), nothing is booked
  const second = await bookOnPage(booker(page, hourAhead(4), { name: "Gus Lee", phone: "(773) 555-0148", email: "gus@example.test" }, { once: token }));
  expect(second).toMatchObject({ ok: false, gone: true });
  expect(await onceView(token)).toMatchObject({ state: "expired" });
  expect(await appointment(page.clientId)).toHaveLength(1);
  // the same token on another business's calendar link books nothing either
  const elsewhere = await bookingPage("After once elsewhere");
  const token2 = must(await makeOnceLink({ clientId: page.clientId, calendarId: page.calendarId })).url.split("/").at(-1)!;
  expect(await bookOnPage(booker(elsewhere, hourAhead(6), { name: "Hal Moe", phone: "(773) 555-0149", email: "hal@example.test" }, { once: token2, stamp: loadStamp(page.calendarId, Date.now() - 4_000) }))).toMatchObject({ ok: true });
  expect(await appointment(elsewhere.clientId)).toHaveLength(0); // the link books its own calendar, whatever the link parts say
  expect(await appointment(page.clientId)).toHaveLength(2);

  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "a demo agency: messages are recorded, never sent");
  try {
    const pat = ok(await admin.from("contacts").insert({ client_id: page.clientId, first_name: "Pat", last_name: "Lee", email: "pat@example.test" }).select("id").single(), "make Pat").id;
    const sent = await sendOnceLink({ clientId: page.clientId, calendarId: page.calendarId, contactId: pat, channel: "email", requestId: randomUUID() });
    expect(sent).toMatchObject({ ok: true });
    const kept = ok(await admin.from("messages").select("channel, status, body").eq("contact_id", pat), "read the message");
    expect(kept).toEqual([{ channel: "email", status: "demo", body: expect.stringContaining("pick a time that suits you here: [booking link]") }]);
    expect(kept[0]!.body).not.toContain("/b/t/");
    const links = superuserQuery(`select count(*)::int as n from private.booking_once where contact_id = ${Number(pat)} and used_at is null`) as { n: number }[];
    expect(links[0]!.n).toBe(1);
  } finally {
    ok(await admin.from("agencies").update({ is_demo: false }).eq("id", fx.agencyId).select("id"), "the agency as it was");
  }
});

test("Confirm new bookers: the confirmation and reminders go only once the booking is confirmed", { timeout: 90_000 }, async () => {
  const page = await bookingPage("After confirm", { confirmNewBookers: true });
  const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
  await publishWorkflow(fx, { id: page.clientId }, hvac.workflows!.appointment_reminders!.definition as WorkflowDefinition);
  await book(page, hourAhead(5), { name: "Ivy Ng", phone: "(773) 555-0150", email: "ivy@example.test" });
  const token = state.tokens.at(-1)!; // the confirmation link's (the page sends it after the answer)
  expect(fx.automationEvents({ id: page.clientId }, "appointment.booked")).toBe(0);
  const email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(email.sent.filter((s) => s.to === "ivy@example.test")).toEqual([]); // nothing from the reminders before the confirmation
  expect(await confirmUse(token)).toBe(true);
  expect(fx.automationEvents({ id: page.clientId }, "appointment.booked")).toBe(1);
  await tick({ providers: { email: email.sender } });
  expect(email.sent.filter((s) => s.to === "ivy@example.test").map((s) => s.subject)).toEqual([expect.stringMatching(/^Your appointment with /)]);
});

test("{{business.booking_link}}: a saved link until a calendar is picked (EN410), the picked one while it takes bookings, else the first that does", { timeout: 60_000 }, async () => {
  const page = await bookingPage("After link", {}, { booking_url: "https://book.example.test/old" });
  const second = must(
    await saveCalendar({
      clientId: page.clientId, name: "Second", slug: "second", type: "personal", ownerUserId: owner.id, durationMin: 30, slotIntervalMin: 30, bufferBeforeMin: 0,
      bufferAfterMin: 0, minNoticeMin: 0, maxDaysAhead: 30, locationKind: "phone", active: true, color: "green",
    }),
  );
  const schedule = ok(await admin.from("availability_schedules").select("id").eq("client_id", page.clientId).single(), "read the schedule").id;
  must(await setCalendarMembers({ calendarId: second.id, members: [{ userId: owner.id, scheduleId: schedule }] }));
  const flow = (body: string): WorkflowDefinition =>
    ({
      schema: 1, triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
      settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false }, goals: [],
      nodes: [{ id: "n_mail0001", type: "action", kind: "send_email", purpose: "transactional", params: { subject: "Book", body } }],
    }) as unknown as WorkflowDefinition;
  const { workflowId } = await publishWorkflow(fx, { id: page.clientId }, flow("Book here: {{business.booking_link}}"));
  expect(workflowId).toBeGreaterThan(0);
  const email = fakeEmail();
  // a new contact each time starts the workflow (contact.created)
  const send = async () => {
    const n = email.sent.length;
    ok(await admin.from("contacts").insert({ client_id: page.clientId, first_name: "Zoe", email: `zoe.${randomUUID().slice(0, 6)}@example.test` }).select("id"), "make a contact");
    await tick({ providers: { email: email.sender } });
    expect(email.sent).toHaveLength(n + 1);
    return email.sent.at(-1)!.body;
  };
  // fix round 1 (m5, EN410): the saved link stays the booking link until the owner picks a calendar
  expect(await send()).toBe("Book here: https://book.example.test/old");
  const prefs = { clientId: page.clientId, timeZone: null, weekStart: 0 as const, slotIntervalMin: 30 };
  must(await saveCalendarPreferences({ ...prefs, defaultCalendarId: second.id }));
  expect(await send()).toBe(`Book here: ${APP}/b/${page.slug}/second`); // picked: it takes over
  ok(await admin.from("calendars").update({ active: false }).eq("id", second.id).select("id"), "turn the picked one off");
  expect(await send()).toBe("Book here: https://book.example.test/old"); // the saved link again, never another calendar
  ok(await admin.from("clients").update({ booking_url: null }).eq("id", page.clientId).select("id"), "no saved link");
  must(await saveCalendarPreferences({ ...prefs, defaultCalendarId: null }));
  expect(await send()).toBe(`Book here: ${APP}/b/${page.slug}/diagnostic-visit`); // no saved link, none picked: the oldest that takes bookings
});
