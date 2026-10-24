// Task R5b-1 end to end against the local Supabase and a mock of Google (sign-in, tokens, Calendar's events.list and freeBusy.query): the
// 5-minute Google poll saves each person's busy times and the free times leave them out; the connected account's own calendar is read
// event by event and the app's own events never block; a booking reads the person's day again, so a time that became busy in Google a
// minute ago is refused with the next times still offered; Google down at booking books on the busy times already saved and tells the
// booker nothing; a token without the busy permission takes only that permission away (carry 8b); a revoked token raises the Health
// problem and one email a day to the owners. Nothing reaches Google: GOOGLE_BASE_URL points at the mock for the whole file.
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown, redirectedTo: null as string | null }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined })); // the page refresh; no page here
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    session.redirectedTo = url;
    throw new Error("NEXT_REDIRECT");
  },
}));

import { GET as googleCallback } from "@/app/api/oauth/google/callback/route";
import { bookAppointment, calendarSlots, moveAppointment, saveCalendar, saveSchedule, setCalendarMembers } from "@/lib/actions/calendars";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { startGoogleConnect } from "@/lib/actions/connections";
import { busyBeforeBooking } from "@/lib/connectors/google/busy";
import { eventId } from "@/lib/connectors/google/calendar";
import { GOOGLE_SCOPES } from "@/lib/connectors/google/spec";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { fakeEmail, tick } from "./engine-fixture";
import { type CalendarMock, startCalendarMock } from "./mocks/calendar";

const admin = localAdmin();
const CLIENT_ID = "integration-busy-client";
const CLIENT_SECRET = "integration-busy-secret";
const ZONE = "America/Chicago";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let fx: Fixture;
let owner: Member;
let staff: Member;
let ownerEmail: string;
let staffEmail: string;
let calendar: CalendarMock;
let logged: unknown[][] = [];

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const must = <T>(result: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(`the action failed: ${result.error}`);
  return result.data;
};
const iso = (ms: number) => new Date(ms).toISOString();
const hourAhead = (days: number) => Math.floor((Date.now() + days * DAY) / HOUR) * HOUR;
const ALL_WEEK = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opens: "00:00", closes: "24:00" }));
const emailOf = async (member: Member) => (await admin.auth.admin.getUserById(member.id)).data.user!.email!.toLowerCase();

type Setup = { clientId: number; ownerCalendar: number; staffCalendar: number; ana: number };
// A client with a personal calendar (60 minutes every hour, all week, no notice) for the owner and one for the staff member, and Google
// connected by the owner (Gmail, Calendar and busy times) through the app's own action, the mock's sign-in page and the callback.
async function busyClient(name: string): Promise<Setup> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE }).select("id").single(), "make a client").id;
  ok(await admin.from("client_assignments").insert({ agency_id: fx.agencyId, client_id: clientId, user_id: staff.id }).select("client_id"), "assign the staff member");
  const ana = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", email: "ana@example.test" }).select("id").single(), "make a contact").id;
  const personal = (person: Member, slug: string) =>
    as(owner, async () => {
      const schedule = must(await saveSchedule({ clientId, name: `Week ${slug}`, timeZone: ZONE, ownerUserId: person.id, rules: ALL_WEEK }));
      const made = must(
        await saveCalendar({
          clientId, name: `Visit ${slug}`, slug, type: "personal", ownerUserId: person.id, durationMin: 60, slotIntervalMin: 60, bufferBeforeMin: 0,
          bufferAfterMin: 0, minNoticeMin: 0, maxDaysAhead: 30, locationKind: "in_person", active: true, color: "blue",
        }),
      );
      must(await setCalendarMembers({ calendarId: made.id, members: [{ userId: person.id, scheduleId: schedule.id }] }));
      return made.id;
    });
  const ownerCalendar = await personal(owner, "owner");
  const staffCalendar = await personal(staff, "staff");
  session.client = owner.client;
  session.redirectedTo = null;
  const refused = await startGoogleConnect({ client_id: clientId, scopes: ["gmail", "calendar", "busy"] }).catch((error: Error) => {
    if (error.message !== "NEXT_REDIRECT") throw error;
    return null;
  });
  if (refused) throw new Error(`Connect Google was refused: ${JSON.stringify(refused)}`);
  const back = (await fetch(session.redirectedTo!, { redirect: "manual" })).headers.get("location")!;
  const to = new URL((await googleCallback(new NextRequest(back))).headers.get("location")!);
  expect(to.pathname + to.search).toBe(`/clients/${clientId}/settings/connections?connected=google`);
  return { clientId, ownerCalendar, staffCalendar, ana };
}
const connectionOf = async (clientId: number) =>
  ok(await admin.from("connections").select("status, scopes, last_error_code, account_ref").eq("client_id", clientId).eq("provider", "google").single(), "read the connection");
// The client's Google poll is due now; one engine tick runs it.
async function poll(clientId: number, deps: Parameters<typeof tick>[0] = {}) {
  ok(await admin.from("connections").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", clientId).select("id"), "make the poll due");
  await tick(deps);
}
const busyOf = async (clientId: number) =>
  ok(await admin.from("calendar_busy").select("user_id, seen, busy").eq("client_id", clientId).order("user_id"), "read the busy times");
const freeStarts = async (calendarId: number, from: number, to: number) =>
  must(await as(owner, () => calendarSlots({ calendarId, from: iso(from), to: iso(to), timeZone: ZONE }))).slots.map((s) => s.startsAt);

beforeAll(async () => {
  vi.stubEnv("APP_URL", "http://app.example.test");
  vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", CLIENT_SECRET);
  calendar = await startCalendarMock({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  staff = await fx.member("staff");
  ownerEmail = await emailOf(owner);
  staffEmail = await emailOf(staff);
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(() => {
  calendar.events.clear();
  calendar.lists.length = 0;
  calendar.busy.clear();
  calendar.freeBusyQueries.length = 0;
  calendar.freeBusyFail.length = 0;
  calendar.accountEmail = "owner@client.example.test";
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  // codes and ids only: no token, no address, no event
  const text = JSON.stringify(logged).toLowerCase();
  for (const secret of [...calendar.refreshTokens, ...calendar.accessTokens, CLIENT_SECRET, ownerEmail, staffEmail]) expect(text).not.toContain(secret.toLowerCase());
  await fx.resetClients();
});
afterAll(async () => {
  await fx?.cleanup();
  superuserQuery("select private.health_check()"); // the problem a test opened closes with its client gone
  await calendar?.close();
  vi.unstubAllEnvs();
});

test("the poll saves each person's busy times from Google, and the free times leave them out", async () => {
  const { clientId, ownerCalendar, staffCalendar } = await busyClient("Busy poll");
  const start = hourAhead(3);
  calendar.busy.set(ownerEmail, [{ start: iso(start), end: iso(start + HOUR) }]);
  // the staff member's calendar is one the connected account cannot see: Google answers notFound for it
  await poll(clientId);
  expect(calendar.freeBusyQueries).toHaveLength(1);
  const asked = calendar.freeBusyQueries[0] as { timeMin: string; timeMax: string; items: { id: string }[] };
  expect(asked.items.map((i) => i.id).sort()).toEqual([ownerEmail, staffEmail].sort());
  expect(Date.parse(asked.timeMax) - Date.parse(asked.timeMin)).toBe(31 * DAY); // a day past the calendars' days ahead (fix round 1, m2)
  const saved = await busyOf(clientId);
  expect(saved.find((r) => r.user_id === owner.id)).toMatchObject({ seen: true });
  expect(String(saved.find((r) => r.user_id === owner.id)!.busy)).toContain(iso(start).slice(0, 13).replace("T", " "));
  expect(saved.find((r) => r.user_id === staff.id)).toMatchObject({ seen: false, busy: "{}" });
  expect(await freeStarts(ownerCalendar, start - HOUR, start + 2 * HOUR)).toEqual([iso(start - HOUR), iso(start + HOUR)]);
  expect(await freeStarts(staffCalendar, start - HOUR, start + 2 * HOUR)).toEqual([iso(start - HOUR), iso(start), iso(start + HOUR)]);
  // a day it fills reads why, for the team
  calendar.busy.set(ownerEmail, [{ start: iso(start - 5 * DAY), end: iso(start + 5 * DAY) }]);
  await poll(clientId);
  const day = must(await as(owner, () => calendarSlots({ calendarId: ownerCalendar, from: iso(start), to: iso(start + HOUR), timeZone: ZONE })));
  expect(day.slots).toEqual([]);
  expect(day.reasons.map((r) => r.reason)).toEqual(["Busy in Google Calendar"]);
  expect((await connectionOf(clientId)).last_error_code).toBeNull();
});

test("fix round 1, m2: a calendar that books 100 days ahead is read to day 101, at most 62 days a request", async () => {
  const { clientId, ownerCalendar } = await busyClient("Busy far");
  ok(await admin.from("calendars").update({ max_days_ahead: 100 }).eq("id", ownerCalendar).select("id"), "book 100 days ahead");
  const start = hourAhead(80);
  calendar.busy.set(ownerEmail, [{ start: iso(start), end: iso(start + HOUR) }]);
  await poll(clientId);
  const windows = (calendar.freeBusyQueries as { timeMin: string; timeMax: string }[]).map((q) => [Date.parse(q.timeMin), Date.parse(q.timeMax)] as const);
  expect(windows).toHaveLength(2);
  expect(windows[0]![1] - windows[0]![0]).toBe(62 * DAY);
  expect(windows[1]![0]).toBe(windows[0]![1]); // back to back
  expect(windows[1]![1] - windows[0]![0]).toBe(101 * DAY);
  expect(await freeStarts(ownerCalendar, start - HOUR, start + 2 * HOUR)).toEqual([iso(start - HOUR), iso(start + HOUR)]); // day 80 blocks
});

test("the connected account's own calendar is read event by event: free, declined and the app's own events never block", async () => {
  calendar.accountEmail = ownerEmail; // the owner connects their own Google account
  const { clientId, ownerCalendar, ana } = await busyClient("Busy own");
  expect((await connectionOf(clientId)).account_ref?.toLowerCase()).toBe(ownerEmail);
  const start = hourAhead(4);
  // an appointment booked here, whose event a workflow added to Google (EN105's id; the calendar sync's own handling of it is Task 22's)
  const { id } = must(await as(owner, () => bookAppointment({ calendarId: ownerCalendar, startsAt: iso(start + 4 * HOUR), contactId: ana })));
  const event = (eventIdOf: string, at: number, extra: Record<string, unknown> = {}) =>
    calendar.put({ id: eventIdOf, status: "confirmed", summary: "Private", start: { dateTime: iso(at) }, end: { dateTime: iso(at + HOUR) }, ...extra });
  event("dentist001", start);
  event("lunch00001", start + 2 * HOUR, { transparency: "transparent" });
  event(eventId(clientId, id), start + 4 * HOUR);
  event("declined01", start + 6 * HOUR, { attendees: [{ email: ownerEmail, self: true, responseStatus: "declined" }] });
  calendar.lists.length = 0; // the booking read the owner's day already
  calendar.freeBusyQueries.length = 0;
  await poll(clientId);
  const windowed = calendar.lists.filter((q) => q.timeMin !== undefined);
  expect(windowed).toHaveLength(1);
  expect(windowed[0]).toMatchObject({ singleEvents: "true", orderBy: "startTime", fields: expect.stringContaining("transparency") });
  expect(windowed[0]!.fields).not.toMatch(/summary|description|email/); // times and status only
  // the owner is read event by event, so free/busy is asked about the staff member only
  expect((calendar.freeBusyQueries[0] as { items: { id: string }[] }).items).toEqual([{ id: staffEmail }]);
  const hours = (...h: number[]) => h.map((n) => iso(start + n * HOUR));
  // the dentist blocks; the appointment holds its own hour once; free time, a declined event and the app's own event take nothing
  expect(await freeStarts(ownerCalendar, start, start + 9 * HOUR)).toEqual(hours(1, 2, 3, 5, 6, 7, 8));
  // moved here, the appointment leaves its event behind in Google at the old hour: that hour is free again, never blocked twice
  must(await as(owner, () => moveAppointment({ id, startsAt: iso(start + 8 * HOUR) })));
  await poll(clientId);
  expect(await freeStarts(ownerCalendar, start, start + 9 * HOUR)).toEqual(hours(1, 2, 3, 4, 5, 6, 7));
  // and it moves back onto its own event's hour
  must(await as(owner, () => moveAppointment({ id, startsAt: iso(start + 4 * HOUR) })));
});

test("fix round 1, m3: past the cap, the account's own calendar keeps its soonest events, and the log says so", async () => {
  calendar.accountEmail = ownerEmail;
  const { clientId, ownerCalendar } = await busyClient("Busy capped");
  const start = hourAhead(2);
  // 11 events, added furthest first; 10 pages of 1 is the read's cap here
  for (let n = 10; n >= 0; n--) calendar.put({ id: `ev${n}aaaaa`, status: "confirmed", start: { dateTime: iso(start + n * DAY) }, end: { dateTime: iso(start + n * DAY + HOUR) } });
  calendar.pageSize = 1;
  try {
    await poll(clientId);
  } finally {
    calendar.pageSize = 250;
  }
  expect(await freeStarts(ownerCalendar, start, start + HOUR)).toEqual([]); // the soonest is read
  expect(await freeStarts(ownerCalendar, start + 10 * DAY, start + 10 * DAY + HOUR)).toEqual([iso(start + 10 * DAY)]); // the furthest is past the cap
  expect(logged.map((args) => [args[0], (args[1] as { code?: string }).code])).toEqual([["google busy: the account's own calendar has more events than one read takes", "BUSY_EVENTS_CAPPED"]]);
});

test("a booking reads the day again: a time busy in Google a minute ago is refused, and the next times are still offered", async () => {
  const { clientId, ownerCalendar, ana } = await busyClient("Busy booking");
  await poll(clientId); // nothing busy yet
  const start = hourAhead(5);
  expect(await freeStarts(ownerCalendar, start, start + HOUR)).toEqual([iso(start)]);
  calendar.busy.set(ownerEmail, [{ start: iso(start), end: iso(start + HOUR) }]); // booked in Google just now, no poll since
  calendar.freeBusyQueries.length = 0;
  expect(await as(owner, () => bookAppointment({ calendarId: ownerCalendar, startsAt: iso(start), contactId: ana }))).toEqual({ ok: false, error: CODE_MESSAGES.BK023 });
  // the day around the booking, for the calendar's people only
  const asked = calendar.freeBusyQueries[0] as { timeMin: string; timeMax: string; items: { id: string }[] };
  expect([asked.timeMin, asked.timeMax, asked.items]).toEqual([iso(start - DAY), iso(start + DAY), [{ id: ownerEmail }]]);
  expect(await freeStarts(ownerCalendar, start - HOUR, start + 2 * HOUR)).toEqual([iso(start - HOUR), iso(start + HOUR)]);
  // the booking page's way (the service role, R5b-2): the same read, then SLOT_TAKEN, never the reason
  await busyBeforeBooking(scopedDb(admin, clientId), clientId, ownerCalendar, iso(start));
  const page = await admin.rpc("appointment_book", { p_calendar: ownerCalendar, p_starts_at: iso(start), p_contact: ana, p_booked_via: "booking_page" });
  expect(page.error?.code).toBe("BK001");
  expect(must(await as(owner, () => bookAppointment({ calendarId: ownerCalendar, startsAt: iso(start + HOUR), contactId: ana }))).id).toBeGreaterThan(0);
  expect(logged).toEqual([]);
});

test("fix round 1, m6: only someone who may book the calendar makes Google answer before a booking", async () => {
  const { clientId, ownerCalendar, staffCalendar, ana } = await busyClient("Busy who");
  await poll(clientId);
  const start = hourAhead(5);
  calendar.freeBusyQueries.length = 0;
  // staff are not on the owner's calendar: refused by the database, and Google is never asked
  expect(await as(staff, () => bookAppointment({ calendarId: ownerCalendar, startsAt: iso(start), contactId: ana }))).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  expect(calendar.freeBusyQueries).toEqual([]);
  // on their own calendar they are: the day is read again first
  must(await as(staff, () => bookAppointment({ calendarId: staffCalendar, startsAt: iso(start), contactId: ana })));
  expect((calendar.freeBusyQueries as { items: { id: string }[] }[]).map((q) => q.items)).toEqual([[{ id: staffEmail }]]);
});

test("Google down at booking: it books on the busy times already saved, and the booker is told nothing", async () => {
  const { clientId, ownerCalendar, ana } = await busyClient("Busy down");
  const start = hourAhead(6);
  calendar.busy.set(ownerEmail, [{ start: iso(start), end: iso(start + HOUR) }]);
  await poll(clientId);
  calendar.busy.clear(); // Google would now say the hour is free, but it does not answer
  const down = { status: 503, body: { error: { code: 503, message: "Backend Error", errors: [{ domain: "global", reason: "backendError" }] } } };
  calendar.freeBusyFail.push(down, down);
  expect(await as(owner, () => bookAppointment({ calendarId: ownerCalendar, startsAt: iso(start), contactId: ana }))).toEqual({ ok: false, error: CODE_MESSAGES.BK023 });
  const booked = must(await as(owner, () => bookAppointment({ calendarId: ownerCalendar, startsAt: iso(start + HOUR), contactId: ana })));
  expect(booked.id).toBeGreaterThan(0);
  expect(logged.map((args) => (args[1] as { code?: string }).code)).toEqual(["BUSY_HTTP_503", "BUSY_HTTP_503"]);
  expect(logged[0]![1]).toEqual({ code: "BUSY_HTTP_503", clientId, calendarId: ownerCalendar });
});

test("fix round 1, I1: a Google answer that fails for a person, or does not read, keeps the busy times already saved", async () => {
  const { clientId, ownerCalendar, ana } = await busyClient("Busy kept");
  const start = hourAhead(6);
  calendar.busy.set(ownerEmail, [{ start: iso(start), end: iso(start + HOUR) }]);
  await poll(clientId);
  calendar.busy.clear(); // were it read, the hour would now be free
  // Google answers 200 with an internalError for the owner's calendar (and notFound for the staff member's)
  calendar.freeBusyFail.push({
    status: 200,
    body: { kind: "calendar#freeBusy", calendars: { [ownerEmail]: { errors: [{ domain: "global", reason: "internalError" }], busy: [] }, [staffEmail]: { errors: [{ domain: "global", reason: "notFound" }], busy: [] } } },
  });
  expect(await as(owner, () => bookAppointment({ calendarId: ownerCalendar, startsAt: iso(start), contactId: ana }))).toEqual({ ok: false, error: CODE_MESSAGES.BK023 });
  expect((await busyOf(clientId)).find((r) => r.user_id === owner.id)).toMatchObject({ seen: true });
  // a 200 that does not read: refused (BUSY_ANSWER_INVALID), logged, and the saved hour still refuses the booking
  calendar.freeBusyFail.push({ status: 200, body: "<html>Service Unavailable</html>" });
  expect(await as(owner, () => bookAppointment({ calendarId: ownerCalendar, startsAt: iso(start), contactId: ana }))).toEqual({ ok: false, error: CODE_MESSAGES.BK023 });
  expect(logged.map((args) => (args[1] as { code?: string }).code)).toEqual(["BUSY_ANSWER_INVALID"]);
  // and the poll keeps it too
  calendar.freeBusyFail.push({ status: 200, body: { kind: "calendar#freeBusy" } });
  await poll(clientId);
  expect(await freeStarts(ownerCalendar, start, start + HOUR)).toEqual([]);
  expect((await connectionOf(clientId)).last_error_code).toBe("BUSY_ANSWER_INVALID");
});

test("a token without the busy permission takes only that permission away; booking times use in-app hours until Google is connected again", async () => {
  const { clientId, ownerCalendar } = await busyClient("Busy scope");
  const start = hourAhead(3);
  calendar.busy.set(ownerEmail, [{ start: iso(start), end: iso(start + HOUR) }]);
  await poll(clientId);
  expect(await freeStarts(ownerCalendar, start, start + HOUR)).toEqual([]);
  calendar.freeBusyFail.push({ status: 403, body: { error: { code: 403, message: "Request had insufficient authentication scopes.", errors: [{ domain: "global", reason: "insufficientPermissions" }] } } });
  await poll(clientId);
  const connection = await connectionOf(clientId);
  expect(connection).toMatchObject({ status: "connected", last_error_code: "BUSY_SCOPE_MISSING" });
  expect(connection.scopes).toContain(GOOGLE_SCOPES.calendar);
  expect(connection.scopes).not.toContain(GOOGLE_SCOPES.busy);
  expect(await freeStarts(ownerCalendar, start, start + HOUR)).toEqual([iso(start)]); // the saved busy time no longer counts
  // fix round 1, m1: a real refusal of the permission raises the Health problem
  superuserQuery("select private.health_check()");
  expect(ok(await admin.from("health_problems").select("key").eq("key", `google_busy:${clientId}`).is("resolved_at", null), "read Health")).toHaveLength(1);
});

test("fix round 1, m1: Google's usage limits and its own failures never take the busy permission away", async () => {
  const { clientId, ownerCalendar } = await busyClient("Busy limits");
  const start = hourAhead(3);
  calendar.busy.set(ownerEmail, [{ start: iso(start), end: iso(start + HOUR) }]);
  await poll(clientId);
  const limit = (reason: string) => ({ status: 403, body: { error: { code: 403, message: "Limit", errors: [{ domain: "usageLimits", reason }] } } });
  for (const fail of [limit("dailyLimitExceeded"), limit("quotaExceeded"), limit("rateLimitExceeded"), { status: 429, body: {} }, { status: 503, body: {} }]) {
    calendar.freeBusyFail.push(fail);
    await poll(clientId);
    const connection = await connectionOf(clientId);
    expect(connection.status).toBe("connected");
    expect(connection.scopes, JSON.stringify(fail)).toContain(GOOGLE_SCOPES.busy);
    expect(await freeStarts(ownerCalendar, start, start + HOUR)).toEqual([]); // the saved busy hour still counts
  }
  // each is the poll's failure, logged by code; none is a permission refusal
  expect(logged.map((args) => (args[1] as { code?: string }).code)).toEqual(["CALENDAR_RATE_LIMIT", "CALENDAR_RATE_LIMIT", "CALENDAR_RATE_LIMIT", "CALENDAR_RATE_LIMIT", "BUSY_HTTP_503"]);
});

test("fix round 2, R2: unticking busy times on a reconnect turns the business's switch off: no reads, no Health problem", async () => {
  const { clientId, ownerCalendar } = await busyClient("Busy untick");
  const start = hourAhead(3);
  calendar.busy.set(ownerEmail, [{ start: iso(start), end: iso(start + HOUR) }]);
  await poll(clientId);
  expect(await freeStarts(ownerCalendar, start, start + HOUR)).toEqual([]);
  // the same account connects again and leaves busy times unticked on Google's page (a new grant: nothing kept from before)
  calendar.newAccount();
  calendar.grant = ["https://www.googleapis.com/auth/gmail.send", GOOGLE_SCOPES.calendar, "openid", "email"];
  try {
    session.client = owner.client;
    session.redirectedTo = null;
    await startGoogleConnect({ client_id: clientId, scopes: ["gmail", "calendar", "busy"] }).catch((error: Error) => {
      if (error.message !== "NEXT_REDIRECT") throw error;
    });
    const back = (await fetch(session.redirectedTo!, { redirect: "manual" })).headers.get("location")!;
    expect(new URL((await googleCallback(new NextRequest(back))).headers.get("location")!).search).toBe("?connected=google");
  } finally {
    calendar.grant = null;
  }
  expect(ok(await admin.from("clients").select("calendar_google_busy").eq("id", clientId).single(), "read the switch").calendar_google_busy).toBe(false);
  expect((await connectionOf(clientId)).scopes).not.toContain(GOOGLE_SCOPES.busy);
  calendar.freeBusyQueries.length = 0;
  await poll(clientId);
  expect(calendar.freeBusyQueries).toEqual([]); // nothing is read while it is off
  expect(await freeStarts(ownerCalendar, start, start + HOUR)).toEqual([iso(start)]);
  superuserQuery("select private.health_check()");
  expect(ok(await admin.from("health_problems").select("key").eq("key", `google_busy:${clientId}`).is("resolved_at", null), "read Health")).toEqual([]);
});

test("a revoked token: the Health problem, and one email a day to the owners", async () => {
  const { clientId } = await busyClient("Busy revoked");
  // the owner chooses this client (Gmail, from the connect) for the agency's alerts
  expect((await owner.client.rpc("agency_set_alert_client", { p_client_id: clientId })).error).toBeNull();
  for (const refresh of calendar.refreshTokens) calendar.revoke(refresh);
  await poll(clientId);
  expect(await connectionOf(clientId)).toMatchObject({ status: "invalid", last_error_code: "GOOGLE_AUTH_REVOKED" });
  superuserQuery("select private.health_check()");
  const problem = ok(await admin.from("health_problems").select("words").eq("key", `google_busy:${clientId}`).is("resolved_at", null), "read Health");
  expect(problem).toEqual([{ words: expect.stringMatching(/^Google busy times for Busy revoked \w+ stopped: its Google connection needs to be connected again\.$/) }]);

  const mail = fakeEmail();
  const alertEmails = async (ids: string[]) => Promise.all(ids.map(async (id) => (await admin.auth.admin.getUserById(id)).data.user!.email!));
  await tick({ alertEmails, providers: { email: mail.sender } });
  await tick({ alertEmails, providers: { email: mail.sender } });
  const ours = mail.sent.filter((s) => s.subject.startsWith("Google Calendar needs connecting again"));
  expect(ours).toHaveLength(1); // at most one a day
  expect(ours[0]!.to.toLowerCase()).toBe(ownerEmail); // the agency's owner, never staff
  expect(ours[0]!.subject).toMatch(/^Google Calendar needs connecting again for Busy revoked \w+$/);
  expect(ours[0]!.body).toContain("booking times come from each person's hours in the app only");
  expect(ours[0]!.body).toContain(`Connect Google again: http://app.example.test/clients/${clientId}/settings/connections`);
  ok(await admin.from("agencies").update({ alert_client_id: null }).eq("id", fx.agencyId).select("id"), "clear the alert client");
});
