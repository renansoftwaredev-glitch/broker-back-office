// Task R5b-4 end to end against the local Supabase and a mock of Google (sign-in, tokens, Calendar's events insert, patch, delete and list):
// a booking in the app is added to the connected account's Google Calendar by the engine tick's job, once, under our own id, with the
// person's and the contact's first name only; a move patches it and a cancel deletes it; Google's answers (409, 404, 403, 429, a lost
// answer) are handled as the brief says; the invite adds the person booked as a guest; the poll never takes our own event back in, as a
// booking or as busy time. Nothing reaches Google: GOOGLE_BASE_URL points at the mock for the whole file.
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown, redirectedTo: null as string | null }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    session.redirectedTo = url;
    throw new Error("NEXT_REDIRECT");
  },
}));

import { GET as googleCallback } from "@/app/api/oauth/google/callback/route";
import { bookAppointment, cancelAppointment, moveAppointment, saveCalendar, saveSchedule, setCalendarMembers } from "@/lib/actions/calendars";
import { startGoogleConnect } from "@/lib/actions/connections";
import { writtenId } from "@/lib/connectors/google/calendar";
import { GOOGLE_SCOPES } from "@/lib/connectors/google/spec";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { tick } from "./engine-fixture";
import { type CalendarMock, startCalendarMock } from "./mocks/calendar";

const admin = localAdmin();
const CLIENT_ID = "integration-write-client";
const CLIENT_SECRET = "integration-write-secret";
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
const failure = (status: number, reason: string) => ({ status, body: { error: { code: status, message: reason, errors: [{ domain: "global", reason, message: reason }] } } });

type Setup = { clientId: number; ownerCalendar: number; staffCalendar: number; ana: number };
// A client with a personal calendar for the owner ("Visit owner") and one for the staff member ("Visit staff"), 60 minutes every hour all
// week, a contact Ana (with a phone and an email that must never reach Google), and Google connected by the owner (Gmail, Calendar and busy
// times) through the app's own action, the mock's sign-in page and the callback. The Google poll is put a day off, so only the write job
// talks to Google unless a test runs the poll.
// Connect Google as the owner with these scopes (the mock grants what is asked).
async function connect(clientId: number, scopes: ("gmail" | "calendar" | "busy")[]) {
  session.client = owner.client;
  session.redirectedTo = null;
  const refused = await startGoogleConnect({ client_id: clientId, scopes }).catch((error: Error) => {
    if (error.message !== "NEXT_REDIRECT") throw error;
    return null;
  });
  if (refused) throw new Error(`Connect Google was refused: ${JSON.stringify(refused)}`);
  const back = (await fetch(session.redirectedTo!, { redirect: "manual" })).headers.get("location")!;
  await googleCallback(new NextRequest(back));
  ok(await admin.from("connections").update({ next_poll_at: iso(Date.now() + DAY) }).eq("client_id", clientId).select("id"), "put the poll off");
}
async function writeClient(name: string, scopes: ("gmail" | "calendar" | "busy")[] = ["gmail", "calendar", "busy"]): Promise<Setup> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE }).select("id").single(), "make a client").id;
  ok(await admin.from("client_assignments").insert({ agency_id: fx.agencyId, client_id: clientId, user_id: staff.id }).select("client_id"), "assign the staff member");
  const ana = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", last_name: "Lopez", phone: "+15550104455", email: "ana@example.test" }).select("id").single(), "make a contact").id;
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
  await connect(clientId, scopes);
  return { clientId, ownerCalendar, staffCalendar, ana };
}
const appointmentOf = async (id: number) =>
  ok(await admin.from("appointments").select("status, starts_at, google_event_id, google_sync, google_sync_code, google_synced_at").eq("id", id).single(), "read the appointment");
const connectionOf = async (clientId: number) =>
  ok(await admin.from("connections").select("status, scopes, last_error_code").eq("client_id", clientId).eq("provider", "google").single(), "read the connection");
// the job's next try, read as the superuser (the queue is private)
const dueOf = (id: number) => (superuserQuery(`select due_at from private.google_event_jobs where appointment_id = ${id}`) as { due_at: string }[])[0]?.due_at ?? null;
const makeDue = (id: number) => superuserQuery(`update private.google_event_jobs set due_at = now() - interval '1 second', locked_until = null where appointment_id = ${id} returning 1`);
const book = async (calendarId: number, startsAt: number, contactId: number) => must(await as(owner, () => bookAppointment({ calendarId, startsAt: iso(startsAt), contactId }))).id;

beforeAll(async () => {
  vi.stubEnv("APP_URL", "http://app.example.test");
  vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", CLIENT_SECRET);
  calendar = await startCalendarMock({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  staff = await fx.member("staff");
  // Task R5c-4: the calendar people's own alerts by email are off here (this file counts the customers' emails and Google's token
  // requests; staff-alerts.test.ts has the team's)
  for (const member of [owner, staff]) ok(await admin.from("user_alert_settings").upsert({ user_id: member.id, email_kinds: [] }, { onConflict: "user_id" }).select("user_id"), "no alert emails");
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
  calendar.inserts.length = 0;
  calendar.patches.length = 0;
  calendar.deletes.length = 0;
  calendar.failNext.length = 0;
  calendar.loseNextInsert = false;
  calendar.busy.clear();
  calendar.accountEmail = ownerEmail; // the owner connects their own Google account
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  // codes and ids only: no token, no address, no name
  const text = JSON.stringify(logged).toLowerCase();
  for (const secret of [...calendar.refreshTokens, ...calendar.accessTokens, CLIENT_SECRET, ownerEmail, staffEmail, "ana@example.test", "lopez"]) {
    expect(text).not.toContain(secret.toLowerCase());
  }
  await fx.resetClients();
});
afterAll(async () => {
  await fx?.cleanup();
  await calendar?.close();
  vi.unstubAllEnvs();
});

test("a booking in the app is added to Google Calendar once, under our id, with nothing of the contact but the first name", async () => {
  const { clientId, ownerCalendar, ana } = await writeClient("Write book");
  const start = hourAhead(2);
  const id = await book(ownerCalendar, start, ana);
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "pending", google_event_id: null }); // the booking did not wait on Google
  expect(calendar.inserts).toEqual([]);

  await tick();
  expect(calendar.inserts).toHaveLength(1);
  const [insert] = calendar.inserts;
  expect(insert!.query).toEqual({ sendUpdates: "none" });
  expect(insert!.body).toMatchObject({
    id: writtenId(clientId, id),
    summary: "Visit owner — Ana", // the connected account's own booking: the person is left out
    start: { dateTime: iso(start), timeZone: ZONE },
    end: { dateTime: iso(start + HOUR), timeZone: ZONE },
    attendees: [],
    extendedProperties: { private: { trifecta_appointment_id: String(id) } },
  });
  expect(String(insert!.body.description)).toContain(`http://app.example.test/clients/${clientId}/calendar?view=day&date=`);
  for (const secret of ["ana@example.test", "5550104455", "Lopez"]) expect(JSON.stringify(insert!.body)).not.toContain(secret);
  const synced = await appointmentOf(id);
  expect(synced).toMatchObject({ google_sync: "synced", google_event_id: writtenId(clientId, id), google_sync_code: null });
  expect(synced.google_synced_at).not.toBeNull();
  expect([...calendar.events.keys()]).toEqual([writtenId(clientId, id)]);

  // nothing to do on the next tick
  await tick();
  expect(calendar.inserts).toHaveLength(1);
});

test("a lost answer is tried again: the insert's 409 is our own event, so it is patched, and Google still holds one", async () => {
  const { clientId, staffCalendar, ana } = await writeClient("Write retry");
  const start = hourAhead(3);
  calendar.loseNextInsert = true; // stored at Google, the answer never arrives
  const id = await book(staffCalendar, start, ana);
  await tick();
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "pending", google_sync_code: "CALENDAR_NETWORK", google_event_id: null });
  expect(Date.parse(dueOf(id)!)).toBeGreaterThan(Date.now() - 5_000); // on the retry ladder (at most a minute)
  expect(logged.some((args) => JSON.stringify(args).includes("CALENDAR_NETWORK"))).toBe(true);

  makeDue(id);
  await tick();
  expect(calendar.inserts.map((i) => i.body.id)).toEqual([writtenId(clientId, id), writtenId(clientId, id)]);
  expect(calendar.patches.map((p) => p.id)).toEqual([writtenId(clientId, id)]);
  expect(calendar.events.size).toBe(1);
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "synced", google_event_id: writtenId(clientId, id) });
  // someone else's booking: the person booked is named (their sign-in address: no name saved)
  expect(calendar.events.get(writtenId(clientId, id))!.summary).toBe(`Visit staff — ${staffEmail} — Ana`);
});

test("a move patches the event and a cancel deletes it", async () => {
  const { clientId, ownerCalendar, ana } = await writeClient("Write move");
  const start = hourAhead(4);
  const id = await book(ownerCalendar, start, ana);
  await tick();
  const event = writtenId(clientId, id);

  must(await as(owner, () => moveAppointment({ id, startsAt: iso(start + 2 * HOUR) })));
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "pending" });
  await tick();
  expect(calendar.patches).toHaveLength(1);
  expect(calendar.patches[0]).toMatchObject({ id: event, query: { sendUpdates: "none" }, body: { start: { dateTime: iso(start + 2 * HOUR), timeZone: ZONE } } });
  expect((calendar.events.get(event)!.start as { dateTime: string }).dateTime).toBe(iso(start + 2 * HOUR));
  expect(calendar.inserts).toHaveLength(1);
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "synced", google_event_id: event });

  must(await as(owner, () => cancelAppointment({ id, reason: "Sick" })));
  await tick();
  expect(calendar.deletes).toEqual([{ id: event, query: { sendUpdates: "none" } }]);
  expect(calendar.events.get(event)!.status).toBe("cancelled");
  expect(await appointmentOf(id)).toMatchObject({ status: "cancelled", google_sync: "synced", google_event_id: null });
});

test("Google's answers: a 404 on a patch clears the id, a 429 waits, a 403 takes away calendar events only", async () => {
  const { clientId, ownerCalendar, staffCalendar, ana } = await writeClient("Write errors");
  const start = hourAhead(5);
  const id = await book(ownerCalendar, start, ana);
  await tick();

  // gone from Google (another account, or removed for good): the patch is a 404 and the id goes; written again, which fails this time
  must(await as(owner, () => moveAppointment({ id, startsAt: iso(start + HOUR) })));
  calendar.failNext.push(failure(404, "notFound"), failure(503, "backendError"));
  await tick();
  expect(calendar.patches).toHaveLength(1);
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "pending", google_event_id: null, google_sync_code: "CALENDAR_HTTP_503" });
  makeDue(id);
  calendar.events.clear();
  await tick();
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "synced", google_event_id: writtenId(clientId, id) });

  // slow down: tried again later, nothing taken away
  const second = await book(staffCalendar, start, ana);
  calendar.failNext.push(failure(429, "rateLimitExceeded"));
  await tick();
  expect(await appointmentOf(second)).toMatchObject({ google_sync: "pending", google_sync_code: "CALENDAR_RATE_LIMIT" });
  expect((await connectionOf(clientId)).scopes).toContain(GOOGLE_SCOPES.calendar);

  // refused: calendar events go from the connection (carry 8b), Gmail and busy times stay, the connection stays connected
  makeDue(second);
  calendar.failNext.push(failure(403, "requiredAccessLevel"));
  await tick();
  expect(await appointmentOf(second)).toMatchObject({ google_sync: "failed", google_sync_code: "CALENDAR_WRITE_403" });
  const connection = await connectionOf(clientId);
  expect(connection).toMatchObject({ status: "connected", last_error_code: "CALENDAR_WRITE_403" });
  expect(connection.scopes).not.toContain(GOOGLE_SCOPES.calendar);
  expect(connection.scopes).toEqual(expect.arrayContaining([GOOGLE_SCOPES.gmail, GOOGLE_SCOPES.busy]));
  // the next booking is not written: off, and why
  const third = await book(ownerCalendar, start + 3 * HOUR, ana);
  expect(await appointmentOf(third)).toMatchObject({ google_sync: "off", google_sync_code: "NO_SCOPE" });
  const asked = calendar.inserts.length;
  await tick();
  expect(calendar.inserts).toHaveLength(asked);
});

test("the invite on: the person booked is a guest and Google emails them (sendUpdates all)", async () => {
  const { clientId, staffCalendar, ana } = await writeClient("Write invite");
  ok(await admin.from("clients").update({ calendar_google_invite: true }).eq("id", clientId).select("id"), "turn the invite on");
  const id = await book(staffCalendar, hourAhead(6), ana);
  await tick();
  expect(calendar.inserts).toHaveLength(1);
  expect(calendar.inserts[0]!.query).toEqual({ sendUpdates: "all" });
  expect(calendar.inserts[0]!.body.attendees).toEqual([{ email: staffEmail }]);
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "synced" });
});

test("the poll never takes our own event back in: not as a booking, not as a cancel, not as busy time", async () => {
  const { clientId, ownerCalendar, ana } = await writeClient("Write poll");
  const start = hourAhead(7);
  const id = await book(ownerCalendar, start, ana);
  await tick();
  const event = writtenId(clientId, id);
  // a guest who is one of the client's contacts would bring any other event in as a booking
  calendar.put({ ...calendar.events.get(event)!, attendees: [{ email: "ana@example.test" }] });
  ok(await admin.from("connections").update({ next_poll_at: iso(Date.now() - 1_000) }).eq("client_id", clientId).select("id"), "make the poll due");
  await tick();
  expect(calendar.lists.length).toBeGreaterThan(0);
  const appointments = ok(await admin.from("appointments").select("id, source, status").eq("client_id", clientId), "read the appointments");
  expect(appointments).toEqual([{ id, source: "manual", status: "booked" }]);
  // busy times: the owner's own calendar was read event by event, and our event is not busy time
  const busy = ok(await admin.from("calendar_busy").select("user_id, seen, busy").eq("client_id", clientId).eq("user_id", owner.id), "read the busy times");
  expect(busy).toEqual([{ user_id: owner.id, seen: true, busy: "{}" }]);

  // deleted in Google: the appointment stays booked here
  calendar.remove(event);
  ok(await admin.from("connections").update({ next_poll_at: iso(Date.now() - 1_000) }).eq("client_id", clientId).select("id"), "make the poll due");
  await tick();
  expect((await appointmentOf(id)).status).toBe("booked");
});

// ---------------------------------------------------------------- fix round 1 (task-r5b-4-review.md, EN433)

test("fix round 1 (I1): cancelled after an insert whose answer was lost, the event Google stored is deleted by our id", async () => {
  const { clientId, ownerCalendar, ana } = await writeClient("Write lost cancel");
  const event = (id: number) => writtenId(clientId, id);
  calendar.loseNextInsert = true; // stored at Google, the answer never arrives
  const id = await book(ownerCalendar, hourAhead(8), ana);
  await tick();
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "pending", google_event_id: null });
  expect(calendar.events.get(event(id))?.status).toBe("confirmed");
  must(await as(owner, () => cancelAppointment({ id })));
  await tick();
  expect(calendar.deletes).toEqual([{ id: event(id), query: { sendUpdates: "none" } }]);
  expect(calendar.events.get(event(id))!.status).toBe("cancelled");
  expect(await appointmentOf(id)).toMatchObject({ status: "cancelled", google_sync: "synced", google_event_id: null });
});

test("fix round 1 (M3): a delete Google answers 404 (not there) or 410 (deleted already) is done", async () => {
  const { clientId, ownerCalendar, staffCalendar, ana } = await writeClient("Write delete gone");
  const first = await book(ownerCalendar, hourAhead(9), ana);
  const second = await book(staffCalendar, hourAhead(9), ana);
  await tick();
  calendar.events.delete(writtenId(clientId, first)); // gone from Google: 404
  calendar.remove(writtenId(clientId, second)); // deleted in Google already: 410
  must(await as(owner, () => cancelAppointment({ id: first })));
  must(await as(owner, () => cancelAppointment({ id: second })));
  await tick();
  expect(calendar.deletes.map((d) => d.id).sort()).toEqual([writtenId(clientId, first), writtenId(clientId, second)].sort());
  for (const id of [first, second]) expect(await appointmentOf(id)).toMatchObject({ google_sync: "synced", google_event_id: null, google_sync_code: null });
});

test("fix round 1 (concern 4): an appointment deleted with its contact has its event deleted from Google", async () => {
  const { clientId, ownerCalendar, ana } = await writeClient("Write contact gone");
  const id = await book(ownerCalendar, hourAhead(10), ana);
  await tick();
  ok(await admin.from("contacts").delete().eq("id", ana).select("id"), "delete the contact (and its appointment)");
  await tick();
  expect(calendar.deletes.map((d) => d.id)).toEqual([writtenId(clientId, id)]);
  expect(calendar.events.get(writtenId(clientId, id))!.status).toBe("cancelled");
  expect(superuserQuery(`select appointment_id from private.google_event_jobs where appointment_id = ${id}`)).toEqual([]);
});

test("fix round 1 (concern 2): Google connected again with calendar access writes the bookings made while it had none", async () => {
  calendar.newAccount(); // an account that never allowed calendar events before (include_granted_scopes adds nothing)
  const { clientId, ownerCalendar, ana } = await writeClient("Write granted later", ["gmail", "busy"]);
  const id = await book(ownerCalendar, hourAhead(11), ana);
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "off", google_sync_code: "NO_SCOPE" });
  await tick();
  expect(calendar.inserts).toEqual([]);
  await connect(clientId, ["gmail", "calendar", "busy"]);
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "pending" });
  await tick();
  expect(calendar.inserts.map((i) => i.body.id)).toEqual([writtenId(clientId, id)]);
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "synced", google_event_id: writtenId(clientId, id) });
});

test("fix round 1 (M4): Google's Retry-After is honoured, and one access token serves a client's writes in a tick", async () => {
  const { ownerCalendar, staffCalendar, ana } = await writeClient("Write slow");
  const id = await book(ownerCalendar, hourAhead(12), ana);
  calendar.failNext.push({ ...failure(429, "rateLimitExceeded"), headers: { "retry-after": "3600" } });
  await tick();
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "pending", google_sync_code: "CALENDAR_RATE_LIMIT" });
  expect(Date.parse(dueOf(id)!)).toBeGreaterThan(Date.now() + 59 * 60_000); // not the ladder's first minute

  makeDue(id);
  await book(staffCalendar, hourAhead(12), ana);
  const refreshes = () => calendar.tokenRequests.filter((r) => r.grant_type === "refresh_token").length;
  const before = refreshes();
  await tick();
  expect(calendar.inserts).toHaveLength(3); // the try Google slowed down, then both written
  expect(refreshes() - before).toBe(1);
});
