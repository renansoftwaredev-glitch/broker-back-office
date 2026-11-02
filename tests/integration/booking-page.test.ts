// Task R5b-2 end to end against the local Supabase: the public booking page's server side, as the page's posts call it (the request's
// headers mocked: its origin, IP and user agent). A booking from the page makes the appointment and the contact, writes a consent row per
// ticked box, and the engine's appointment.booked starts the reminders template unchanged: by text with the reminders box, by email
// without it. Two visitors racing for the last time get one booking and one "just taken" with the next times. A partial lead is a marked
// contact with a task, no event and no message, and its booking closes it. A filled honeypot and a page sent back too soon store nothing.
// The try is counted per IP before Google is asked (the mock of Google counts its freeBusy requests), and busy times switched off ask
// Google nothing. "Confirm new bookers" sends a link (its token masked in the stored copy) whose button confirms the appointment.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
  client: null as unknown,
  redirectedTo: null as string | null,
  headers: {} as Record<string, string>,
  afters: [] as (() => unknown)[],
  tokens: [] as string[],
}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => state.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    state.redirectedTo = url;
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(state.headers) }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => unknown) => void state.afters.push(run) }));
// the confirmation link's token, as the page made it (only its hash is kept, and the stored message masks the link)
vi.mock("@/lib/proposals/token", async (original) => {
  const real = await original<typeof import("@/lib/proposals/token")>();
  return { ...real, newLinkToken: () => { const made = real.newLinkToken(); state.tokens.push(made.token); return made; } };
});

import { NextRequest } from "next/server";
import { GET as googleCallback } from "@/app/api/oauth/google/callback/route";
import { saveCalendar, saveSchedule, setCalendarMembers } from "@/lib/actions/calendars";
import { startGoogleConnect } from "@/lib/actions/connections";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { bookOnPage, confirmUse, confirmView, leadOnPage, loadStamp } from "@/lib/booking/server";
import { BOOKING_WORDS } from "@/lib/booking/words";
import { normalizePhone } from "@/lib/contacts/phone";
import { loadAllPacks } from "@/lib/packs/load";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { fakeEmail, fakeSms, publishWorkflow, tick } from "./engine-fixture";
import { type CalendarMock, startCalendarMock } from "./mocks/calendar";

const admin = localAdmin();
const ZONE = "America/Chicago";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const APP = "http://app.example.test";
const GOOGLE_ID = "integration-booking-client";
const GOOGLE_SECRET = "integration-booking-secret";
let fx: Fixture;
let owner: Member;
let google: CalendarMock;

const iso = (ms: number) => new Date(ms).toISOString();
const hourAhead = (days: number) => Math.floor((Date.now() + days * DAY) / HOUR) * HOUR;
const ALL_WEEK = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opens: "00:00", closes: "24:00" }));
const must = <T>(result: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(`the action failed: ${result.error}`);
  return result.data;
};
const from = (ip: string) => (state.headers = { origin: APP, "x-forwarded-for": `${ip}, 10.0.0.1`, "user-agent": "Integration browser" });
// a page loaded `ago` ms ago, as the browser sends its stamp back
const stampFor = (calendarId: number, ago = 4_000) => loadStamp(calendarId, Date.now() - ago)!;

type Page = { clientId: number; slug: string; calendarId: number; link: { client: string; calendar: string } };
// A client with a personal calendar for the owner (60 minutes every hour, all week, no notice, at the customer's address), as Settings
// makes one; its link is /b/<client>/<calendar>.
async function bookingPage(name: string, patch: Partial<Parameters<typeof saveCalendar>[0]> = {}): Promise<Page> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE }).select("id").single(), "make a client").id;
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
      bufferAfterMin: 0, minNoticeMin: 0, maxDaysAhead: 30, locationKind: "customer_address", active: true, color: "blue", ...patch,
    }),
  );
  must(await setCalendarMembers({ calendarId: calendar.id, members: [{ userId: owner.id, scheduleId: schedule.id }] }));
  const slug = ok(await admin.from("clients").select("booking_slug").eq("id", clientId).single(), "read the link").booking_slug;
  return { clientId, slug, calendarId: calendar.id, link: { client: slug, calendar: "diagnostic-visit" } };
}
const booker = (page: Page, startsAt: number, who: { name: string; phone: string; email: string }, extra: Record<string, unknown> = {}) => ({
  ...page.link, startsAt: iso(startsAt), timeZone: "America/New_York", ...who, address: "2930 W Fenmore St, Chicago", stamp: stampFor(page.calendarId), ...extra,
});
const appointments = async (clientId: number) =>
  ok(await admin.from("appointments").select("id, starts_at, contact_id, booked_via, location_text, status, timezone").eq("client_id", clientId).order("id"), "read the appointments");
const hits = (calendarId: number) => (superuserQuery(`select count(*)::int as n from private.booking_hits where calendar_id = ${Number(calendarId)}`) as { n: number }[])[0]!.n;

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("LINK_TOKEN_SECRET", "integration-booking-secret-0123456789abcdef");
  vi.stubEnv("GOOGLE_CLIENT_ID", GOOGLE_ID);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", GOOGLE_SECRET);
  google = await startCalendarMock({ clientId: GOOGLE_ID, clientSecret: GOOGLE_SECRET });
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
  google.busy.clear();
  google.freeBusyQueries.length = 0;
  from(`198.51.100.${Math.floor(Math.random() * 200) + 1}`);
});
afterEach(async () => {
  await fx.resetClients(); // the counters go with their clients
});
afterAll(async () => {
  await fx?.cleanup();
  await google?.close();
  vi.unstubAllEnvs();
});

test("a booking from the page: the appointment and contact, a consent row per ticked box, and the reminders by text or by email", { timeout: 120_000 }, async () => {
  const page = await bookingPage("Page reminders");
  const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
  await publishWorkflow(fx, { id: page.clientId }, hvac.workflows!.appointment_reminders!.definition as WorkflowDefinition);
  const [first, second] = [hourAhead(4), hourAhead(5)];
  from("203.0.113.20");
  const texted = await bookOnPage(booker(page, first, { name: "Mara Whitfield", phone: "(773) 555-0142", email: "mara@example.test" }, { reminders: true, offers: true, notes: "Side gate" }));
  // Task R5b-3: with the booking's change token (its reschedule and cancel links) and its calendar event's id
  expect(texted).toEqual({
    ok: true,
    booked: { startsAt: iso(first), endsAt: iso(first + HOUR), timeZone: "America/New_York", reminders: "text", change: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), uid: expect.stringMatching(/^[0-9a-f]{32}@app\.example\.test$/), sequence: 0, with: null, meeting: null }, // Task R5c-3: no Meet link for an in-person visit
  });
  const emailed = await bookOnPage(booker(page, second, { name: "Bo Ray", phone: "(773) 555-0143", email: "bo@example.test" }));
  expect(emailed).toMatchObject({ ok: true, booked: { reminders: "email" } });

  const [a, b] = await appointments(page.clientId);
  expect(a).toMatchObject({ booked_via: "booking_page", location_text: "2930 W Fenmore St, Chicago", status: "booked", timezone: "America/New_York" });
  const mara = ok(await admin.from("contacts").select("first_name, last_name, phone, email, source").eq("id", a!.contact_id).single(), "read the contact");
  expect(mara).toEqual({ first_name: "Mara", last_name: "Whitfield", phone: "+17735550142", email: "mara@example.test", source: "booking" });
  const consents = ok(await admin.from("consents").select("contact_id, channel, purpose, status, source, evidence").eq("client_id", page.clientId).order("id"), "read the consents");
  expect(consents.map((c) => [c.contact_id === a!.contact_id, c.channel, c.purpose, c.status, c.source])).toEqual([
    [true, "sms", "transactional", "granted", "booking_page"],
    [true, "sms", "marketing", "granted", "booking_page"],
    [true, "email", "marketing", "granted", "booking_page"],
  ]);
  expect(JSON.parse(consents[0]!.evidence!)).toMatchObject({ ip: "203.0.113.20", user_agent: "Integration browser", wording_sha256: expect.stringMatching(/^[0-9a-f]{64}$/), appointment_id: a!.id });
  expect(fx.automationEvents({ id: page.clientId }, "appointment.booked")).toBe(2);

  // the engine answers both bookings with the template's confirmation: Bo, with no reminders box, by email only; Mara by email at once and
  // by text (Task C200, R5b-3 review m3: at night her text waits for the morning, her email does not)
  const email = fakeEmail();
  const sms = fakeSms();
  await tick({ providers: { email: email.sender, sms: sms.sender } });
  expect(email.sent.map((s) => s.to).sort()).toEqual(["bo@example.test", "mara@example.test"]);
  expect(sms.sent.every((s) => s.to === "+17735550142")).toBe(true);
  const mine = ok(await admin.from("messages").select("channel, status, contact_id").eq("client_id", page.clientId).eq("contact_id", a!.contact_id).order("id"), "read Mara's messages");
  expect(mine[0]!.channel).toBe("email");
  expect(mine.slice(1).every((m) => m.channel === "sms")).toBe(true);
  const bos = ok(await admin.from("messages").select("channel").eq("client_id", page.clientId).eq("contact_id", b!.contact_id), "read Bo's messages");
  expect(bos.map((m) => m.channel)).toEqual(["email"]);
  expect(b!.contact_id).not.toBe(a!.contact_id);
});

test("two visitors racing for the last time: one booking, and the other is told it was just taken, with the next times", { timeout: 60_000 }, async () => {
  const page = await bookingPage("Page race");
  const start = hourAhead(3);
  const [x, y] = await Promise.all([
    bookOnPage(booker(page, start, { name: "Ann One", phone: "(773) 555-0150", email: "ann@example.test" })),
    bookOnPage(booker(page, start, { name: "Cy Two", phone: "(773) 555-0151", email: "cy@example.test" })),
  ]);
  const answers = [x, y].sort((p, q) => Number(q.ok) - Number(p.ok));
  expect(answers[0]).toMatchObject({ ok: true });
  expect(answers[1]).toMatchObject({ ok: false, error: BOOKING_WORDS.takenTitle });
  const next = (answers[1] as { taken: string[] }).taken;
  expect(next[0]).toBe(iso(start + HOUR));
  expect(next.length).toBeGreaterThan(1);
  expect((await appointments(page.clientId)).map((r) => iso(Date.parse(r.starts_at)))).toEqual([iso(start)]);
});

test("a known contact and a new booker get the same answer; the known one is never changed and its consent row is new", { timeout: 60_000 }, async () => {
  const page = await bookingPage("Page match");
  const pat = ok(await admin.from("contacts").insert({ client_id: page.clientId, first_name: "Pat", last_name: "Lee", phone: "+17735550160", email: "pat@example.test" }).select("id").single(), "make Pat").id;
  const [one, two] = [hourAhead(3), hourAhead(4)];
  const known = await bookOnPage(booker(page, one, { name: "Someone Else", phone: "(773) 555-0160", email: "else@example.test" }, { reminders: true }));
  const fresh = await bookOnPage(booker(page, two, { name: "New Person", phone: "(773) 555-0161", email: "new@example.test" }, { reminders: true }));
  // Task R5b-3: each booking's own change token and event id, of the same shape
  const shape = (answer: typeof known) => (answer.ok ? { ...answer.booked, startsAt: "", endsAt: "", change: answer.booked.change?.length, uid: answer.booked.uid.length } : answer);
  expect(shape(known)).toEqual(shape(fresh));
  expect(ok(await admin.from("contacts").select("first_name, last_name, phone, email").eq("id", pat).single(), "read Pat")).toEqual({
    first_name: "Pat", last_name: "Lee", phone: "+17735550160", email: "pat@example.test",
  });
  const line = ok(await admin.from("activities").select("body").eq("contact_id", pat).eq("type", "system"), "read Pat's timeline");
  expect(line.map((l) => (l.body as { text: string }).text)).toEqual(["Booked with details that differ: name Someone Else, email else@example.test"]);
  expect(ok(await admin.from("consents").select("id").eq("contact_id", pat), "Pat's consents")).toHaveLength(1);
});

test("a partial lead: a marked contact with a task and no event or message; booking closes it", { timeout: 60_000 }, async () => {
  const page = await bookingPage("Page lead");
  const lead = { ...page.link, stamp: stampFor(page.calendarId), name: "Mara Whitfield", phone: "(773) 555-0170" };
  await leadOnPage(lead);
  await leadOnPage({ ...lead, email: "mara.lead@example.test" }); // the email typed next: the same lead
  const made = ok(await admin.from("contacts").select("id, tags, email, source").eq("client_id", page.clientId), "read the lead");
  expect(made).toEqual([{ id: expect.any(Number), tags: ["Started a booking"], email: "mara.lead@example.test", source: "booking" }]);
  const contactId = made[0]!.id;
  const tasks = async () => ok(await admin.from("tasks").select("title, assignee_user_id, done_at").eq("contact_id", contactId), "read the task");
  expect(await tasks()).toEqual([{ title: "Started a booking on Diagnostic visit: follow up if they do not book", assignee_user_id: owner.id, done_at: null }]);
  expect(fx.automationEvents({ id: page.clientId }, "contact.created")).toBe(0);
  expect(ok(await admin.from("messages").select("id").eq("contact_id", contactId), "messages")).toEqual([]);
  expect(ok(await admin.from("consents").select("id").eq("contact_id", contactId), "consents")).toEqual([]);

  expect(await bookOnPage(booker(page, hourAhead(3), { name: "Mara Whitfield", phone: "(773) 555-0170", email: "mara.lead@example.test" }))).toMatchObject({ ok: true });
  expect(ok(await admin.from("contacts").select("id, tags").eq("client_id", page.clientId), "read the contact")).toEqual([{ id: contactId, tags: [] }]);
  expect((await tasks())[0]!.done_at).not.toBeNull();
  expect(fx.automationEvents({ id: page.clientId }, "contact.created")).toBe(1);

  // the calendar's switch off: nothing is saved
  const quiet = await bookingPage("Page no leads", { startedLeads: false });
  await leadOnPage({ ...quiet.link, stamp: stampFor(quiet.calendarId), phone: "(773) 555-0171" });
  expect(ok(await admin.from("contacts").select("id").eq("client_id", quiet.clientId), "no lead")).toEqual([]);
});

// Fix round 1 (I1): a card or SSN shape typed in is refused the same way for a booker who matches a contact and one who does not, before
// anything is matched or counted; nothing of it is kept, and a partial lead with one saves nothing.
test("a card number typed in: the same refusal for a known and a new booker, nothing kept, nothing counted", { timeout: 60_000 }, async () => {
  const page = await bookingPage("Page sensitive");
  ok(await admin.from("contacts").insert({ client_id: page.clientId, first_name: "Pat", phone: "+17735550210", email: "pat@example.test" }).select("id"), "make Pat");
  const card = "4111 1111 1111 1111";
  const known = await bookOnPage(booker(page, hourAhead(3), { name: `Pat ${card}`, phone: "(773) 555-0210", email: "pat@example.test" }));
  const fresh = await bookOnPage(booker(page, hourAhead(3), { name: `Nia ${card}`, phone: "(773) 555-0211", email: "nia@example.test" }));
  const notes = await bookOnPage(booker(page, hourAhead(3), { name: "Nia Moss", phone: "(773) 555-0211", email: "nia@example.test" }, { notes: "SSN 123-45-6789" }));
  for (const answer of [known, fresh, notes]) expect(answer).toEqual({ ok: false, error: BOOKING_WORDS.sensitive });
  await leadOnPage({ ...page.link, stamp: stampFor(page.calendarId), name: `Lou ${card}`, phone: "(773) 555-0212" });
  expect(ok(await admin.from("contacts").select("first_name").eq("client_id", page.clientId), "the contacts")).toEqual([{ first_name: "Pat" }]);
  expect(await appointments(page.clientId)).toEqual([]);
  expect(hits(page.calendarId)).toBe(0);
});

test("a filled honeypot gets the booked answer and nothing is kept; a page sent back too soon, a forged stamp or another site's post is refused", { timeout: 60_000 }, async () => {
  const page = await bookingPage("Page spam");
  const start = hourAhead(3);
  const who = { name: "Bot Person", phone: "(773) 555-0180", email: "bot@example.test" };
  expect(await bookOnPage(booker(page, start, who, { trap: "https://spam.example" }))).toMatchObject({ ok: true });
  expect(await bookOnPage(booker(page, start, who, { stamp: stampFor(page.calendarId, 1_000) }))).toEqual({ ok: false, error: BOOKING_WORDS.stale });
  expect(await bookOnPage(booker(page, start, who, { stamp: `${Date.now() - 10_000}.${"A".repeat(43)}` }))).toEqual({ ok: false, error: BOOKING_WORDS.stale });
  state.headers = { ...state.headers, origin: "https://elsewhere.example" };
  expect(await bookOnPage(booker(page, start, who))).toEqual({ ok: false, error: BOOKING_WORDS.failed });
  expect(await appointments(page.clientId)).toEqual([]);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", page.clientId), "no contact")).toEqual([]);
  expect(hits(page.calendarId)).toBe(0); // nothing above was counted
});

// Google connected by the owner (Calendar and busy times) through the app's own action, the mock's sign-in page and the callback.
async function connectGoogle(clientId: number) {
  state.client = owner.client;
  state.redirectedTo = null;
  await startGoogleConnect({ client_id: clientId, scopes: ["calendar", "busy"] }).catch((error: Error) => {
    if (error.message !== "NEXT_REDIRECT") throw error;
  });
  const back = (await fetch(state.redirectedTo!, { redirect: "manual" })).headers.get("location")!;
  await googleCallback(new NextRequest(back));
}

test("the try is counted per IP before Google is asked; busy times switched off ask Google nothing", { timeout: 60_000 }, async () => {
  const page = await bookingPage("Page limit");
  await connectGoogle(page.clientId);
  const ownerEmail = (await admin.auth.admin.getUserById(owner.id)).data.user!.email!.toLowerCase();
  google.busy.set(ownerEmail, []);
  // an IP with 10 tries this hour: refused before any Google request
  from("203.0.113.50");
  superuserQuery(`insert into private.booking_hits (client_id, calendar_id, kind, ip_hash)
                  select ${page.clientId}, ${page.calendarId}, 'book', sha256(convert_to('203.0.113.50', 'UTF8')) from generate_series(1, 10) returning 1`);
  expect(await bookOnPage(booker(page, hourAhead(3), { name: "Too Many", phone: "(773) 555-0190", email: "many@example.test" }))).toEqual({ ok: false, error: BOOKING_WORDS.tooMany });
  expect(google.freeBusyQueries).toHaveLength(0);
  // another IP: its try is counted, then Google is asked about the day, then it books
  from("203.0.113.51");
  expect(await bookOnPage(booker(page, hourAhead(3), { name: "Fine Person", phone: "(773) 555-0191", email: "fine@example.test" }))).toMatchObject({ ok: true });
  expect(google.freeBusyQueries).toHaveLength(1);
  expect(hits(page.calendarId)).toBe(11);
  // the business turned busy times from Google off (R5b-1 round 2): the booking asks Google nothing
  ok(await admin.from("clients").update({ calendar_google_busy: false }).eq("id", page.clientId).select("id"), "busy times off");
  expect(await bookOnPage(booker(page, hourAhead(4), { name: "Off Person", phone: "(773) 555-0192", email: "off@example.test" }))).toMatchObject({ ok: true });
  expect(google.freeBusyQueries).toHaveLength(1);
});

test("Confirm new bookers: a first-time booker's link, masked in the stored copy, confirms the appointment with its button only", { timeout: 60_000 }, async () => {
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "a demo agency: messages are recorded, never sent");
  try {
    const page = await bookingPage("Page confirm", { confirmNewBookers: true });
    expect(await bookOnPage(booker(page, hourAhead(3), { name: "Ed Moss", phone: "(773) 555-0195", email: "ed@example.test" }))).toMatchObject({ ok: true });
    expect(state.afters).toHaveLength(1);
    await state.afters[0]!();
    const sent = ok(await admin.from("messages").select("channel, status, body").eq("client_id", page.clientId), "read the message");
    expect(sent).toEqual([{ channel: "email", status: "demo", body: expect.stringContaining("Confirm it here: [confirmation link]") }]);
    expect(sent[0]!.body).not.toContain("/b/confirm/");
    const token = state.tokens.at(-1)!;
    expect(await confirmView(token)).toMatchObject({ state: "open", business: expect.stringMatching(/^Page confirm /) });
    expect((await appointments(page.clientId))[0]!.status).toBe("booked"); // opening the link changed nothing
    from("198.51.100.9");
    expect(await confirmUse(token)).toBe(true);
    expect((await appointments(page.clientId))[0]!.status).toBe("confirmed");
    expect(await confirmView(token)).toMatchObject({ state: "done" });
    expect(await confirmView("x".repeat(43))).toBeNull();
    // a booker the business already knows (an appointment before) gets no link
    expect(await bookOnPage(booker(page, hourAhead(5), { name: "Ed Moss", phone: "(773) 555-0195", email: "ed@example.test" }))).toMatchObject({ ok: true });
    expect(state.afters).toHaveLength(1);
  } finally {
    ok(await admin.from("agencies").update({ is_demo: false }).eq("id", fx.agencyId).select("id"), "the agency as it was");
  }
});

// Fix round 1 (m3), Task R5c-4 (C204, EN423): the link by email whenever the contact has an address, and by text too when the booker ticked
// the reminders box; by text alone for a contact with no address, by email alone when texting is not approved; one that cannot go anywhere
// is recorded with a line on the timeline. The contact's zone is set to one where it is now 1 to 7 PM, inside the texting window every day
// of the week (Monday to Saturday 9 to 8, Sunday 12 to 8), so quiet hours never decide it.
const ZONES_AROUND = ["Pacific/Kiritimati", "Pacific/Auckland", "Australia/Sydney", "Asia/Tokyo", "Asia/Shanghai", "Asia/Kolkata", "Asia/Dubai", "Europe/Moscow",
  "Europe/Berlin", "Europe/London", "Atlantic/Azores", "America/Sao_Paulo", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles",
  "America/Anchorage", "Pacific/Honolulu"];
const daytimeZone = () =>
  ZONES_AROUND.find((zone) => {
    const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: zone }).format(new Date()));
    return hour >= 13 && hour < 19;
  })!;
const normal = (phone: string) => normalizePhone(phone)!;
const confirmRows = (clientId: number) =>
  superuserQuery(`select sent_via, send_code from private.booking_confirms where client_id = ${Number(clientId)} order by appointment_id`) as { sent_via: string | null; send_code: string | null }[];

test("C204: Confirm new bookers by email and by text, by each alone, and recorded when it cannot go", { timeout: 90_000 }, async () => {
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "a demo agency: messages are recorded, never sent");
  try {
    const page = await bookingPage("Page confirm text", { confirmNewBookers: true });
    const book = async (who: { name: string; phone: string; email: string }, at: number, reminders = true) => {
      state.afters = [];
      expect(await bookOnPage(booker(page, at, who, { reminders }))).toMatchObject({ ok: true });
      const contact = ok(await admin.from("contacts").select("id").eq("client_id", page.clientId).eq("phone", normal(who.phone)).single(), "the booker").id;
      ok(await admin.from("contacts").update({ timezone: daytimeZone() }).eq("id", contact).select("id"), "a daytime zone");
      expect(state.afters).toHaveLength(1);
      await state.afters[0]!();
      return ok(await admin.from("messages").select("channel, status, body").eq("contact_id", contact).order("id"), "the messages");
    };
    // the reminders box ticked and texting approved: by email and by text, the same link
    const both = await book({ name: "Tex Ann", phone: "(773) 555-0220", email: "tex@example.test" }, hourAhead(3));
    expect(both.map((m) => [m.channel, m.status])).toEqual([["email", "demo"], ["sms", "demo"]]);
    for (const m of both) expect(m.body).toContain("[confirmation link]");
    // no box: by email alone
    const emailOnly = await book({ name: "Ed Box", phone: "(773) 555-0223", email: "edbox@example.test" }, hourAhead(4), false);
    expect(emailOnly.map((m) => [m.channel, m.status])).toEqual([["email", "demo"]]);
    // a contact the business has with a phone and no address (nothing else of theirs): by text alone
    ok(await admin.from("contacts").insert({ client_id: page.clientId, first_name: "Phil", phone: "+17735550224" }).select("id"), "a contact with a phone only");
    const textOnly = await book({ name: "Phil Only", phone: "(773) 555-0224", email: "phil@example.test" }, hourAhead(5));
    expect(textOnly.map((m) => [m.channel, m.status])).toEqual([["sms", "demo"]]);
    // texting not approved: the email goes, the text cannot
    ok(await admin.from("messaging_settings").update({ a2p_status: "submitted" }).eq("client_id", page.clientId).select("client_id"), "texting not approved");
    const emailed = await book({ name: "Em Bee", phone: "(773) 555-0221", email: "em@example.test" }, hourAhead(6));
    expect(emailed.map((m) => [m.channel, m.status])).toEqual([["email", "demo"]]);
    // the email bounced for good before and no text can go: nowhere to go, recorded, and a line for the team
    superuserQuery(`insert into private.email_suppressions (client_id, email_sha256, source) values (${page.clientId}, private.email_hash('no@example.test'), 'bounce') returning client_id`);
    const nowhere = await book({ name: "No Way", phone: "(773) 555-0222", email: "no@example.test" }, hourAhead(7));
    expect(nowhere).toEqual([]);
    expect(confirmRows(page.clientId)).toEqual([
      { sent_via: "both", send_code: null },
      { sent_via: "email", send_code: null },
      { sent_via: "sms", send_code: null },
      { sent_via: "email", send_code: null },
      { sent_via: null, send_code: "EMAIL_BOUNCED" },
    ]);
    const lines = ok(await admin.from("activities").select("body").eq("client_id", page.clientId).eq("type", "system"), "the timeline");
    expect(lines.map((l) => (l.body as { text: string }).text).filter((text) => text.startsWith("The link to confirm"))).toEqual([
      "The link to confirm the booking \"Diagnostic visit\" could not be sent. Confirm it with the customer.",
    ]);
  } finally {
    ok(await admin.from("agencies").update({ is_demo: false }).eq("id", fx.agencyId).select("id"), "the agency as it was");
  }
});

// Fix round 1 (m6): two clients of one name made at the same moment (one held open in its own session, the other through the API) both get
// a link part, the second with its id: no conflict reaches whoever made it. (The trigger and its lock are the same whoever inserts.)
test("two clients of one name made at once: both made, the second's link part with its id", { timeout: 60_000 }, async () => {
  const name = `Page Race ${randomUUID().slice(0, 6)}`;
  const marker = `slug-race-${randomUUID().slice(0, 8)}`;
  const held = promisify(execFile)(process.execPath, [
    "node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "--output-format", "json",
    `do $$ begin insert into public.clients (agency_id, name) values (${Number(fx.agencyId)}, '${name}'); perform pg_sleep(4); end $$ /* ${marker} */`,
  ]);
  for (let i = 0; i < 60; i++) {
    const asleep = superuserQuery(`select 1 from pg_stat_activity where wait_event = 'PgSleep' and query like '%${marker}%' and query not like '%pg_stat_activity%'`);
    if (asleep.length > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const second = await admin.from("clients").insert({ agency_id: fx.agencyId, name }).select("id, booking_slug").single();
  await held;
  expect(second.error).toBeNull();
  const slugs = ok(await admin.from("clients").select("id, booking_slug").eq("name", name).order("id"), "the two clients");
  const plain = name.toLowerCase().replaceAll(" ", "-");
  expect(slugs.map((c) => c.booking_slug)).toEqual([plain, `${plain}-${slugs[1]!.id}`]);
});

// Task R5d-2 fix 1 (M4): a booker who chose to repeat is refused in words when the calendar turned repeating off before Book (never one
// visit unasked); with it on, the page books the series and answers its visits.
test("a repeat the calendar no longer takes is refused in words; one it takes is booked as a series", { timeout: 60_000 }, async () => {
  const page = await bookingPage("Page repeat");
  const start = hourAhead(5);
  const who = { name: "Rae Repeat", phone: "(773) 555-0177", email: "rae@example.test" };
  const repeat = { freq: "weekly", every: 2, count: 3 };
  expect(await bookOnPage(booker(page, start, who, { repeat }))).toEqual({ ok: false, error: BOOKING_WORDS.repeatOff });
  expect(await appointments(page.clientId)).toHaveLength(0);
  ok(await admin.from("calendars").update({ repeat_booking: true }).eq("id", page.calendarId).select("id"), "turn repeating on");
  const booked = await bookOnPage(booker(page, start, who, { repeat }));
  expect(booked).toMatchObject({ ok: true, booked: { series: { left: [] } } });
  expect((booked as { booked: { series: { visits: string[] } } }).booked.series.visits).toHaveLength(2);
  expect(await appointments(page.clientId)).toHaveLength(3);
});
