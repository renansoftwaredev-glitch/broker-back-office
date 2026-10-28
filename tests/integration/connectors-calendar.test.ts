// Appointments and the client's own Google Calendar, end to end against the local Supabase and a mock of Google and Calendar (engine
// Task 22): the 5-minute poll with its sync token (a booking by a contact comes in, a moved one moves its reminders, a 410 starts a quiet
// full sync, a poll stops at its deadline and the next one goes on), "Create a calendar event" (one event with the app's own id, never two;
// unknown on a lost answer), and a Calendar permission failure that leaves Gmail and the connection on (carry 8b). Nothing reaches Google:
// GOOGLE_BASE_URL points at the mock for the whole file.
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown, redirectedTo: null as string | null }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    session.redirectedTo = url;
    throw new Error("NEXT_REDIRECT");
  },
}));

import { GET as googleCallback } from "@/app/api/oauth/google/callback/route";
import { startGoogleConnect } from "@/lib/actions/connections";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { googleCalendar, readCursor } from "@/lib/connectors/google/calendar";
import { GOOGLE_SCOPES } from "@/lib/connectors/google/spec";
import type { TablesInsert } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, isoToWallClock, wallClockToIso } from "@/lib/time";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";
import { type CalendarMock, startCalendarMock } from "./mocks/calendar";

const admin = localAdmin();
const CLIENT_ID = "integration-calendar-client";
const CLIENT_SECRET = "integration-calendar-secret";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
let fx: Fixture;
let owner: Member;
let calendar: CalendarMock;
let logged: unknown[][] = [];

async function client(name: string): Promise<number> {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: "America/Chicago" }).select("id").single(), "make a client").id;
}
async function contact(clientId: number, values: Partial<TablesInsert<"contacts">> = {}): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", email: "ana@example.test", ...values }).select("id").single(), "make a contact").id;
}
// Connect Google (Gmail and Calendar) as the owner, through the app's own action, the mock's sign-in page and the callback.
async function calendarClient(name: string): Promise<number> {
  const id = await client(name);
  session.client = owner.client;
  session.redirectedTo = null;
  const refused = await startGoogleConnect({ client_id: id, scopes: ["gmail", "calendar"] }).catch((error: Error) => {
    if (error.message !== "NEXT_REDIRECT") throw error;
    return null;
  });
  if (refused) throw new Error(`Connect Google was refused: ${JSON.stringify(refused)}`);
  const back = (await fetch(session.redirectedTo!, { redirect: "manual" })).headers.get("location")!;
  const to = new URL((await googleCallback(new NextRequest(back))).headers.get("location")!);
  expect(to.pathname + to.search).toBe(`/clients/${id}/settings/connections?connected=google`);
  return id;
}
const connectionOf = async (clientId: number) =>
  ok(await admin.from("connections").select("id, status, scopes, poll_cursor, last_error_code, next_poll_at").eq("client_id", clientId).eq("provider", "google").single(), "read the connection");
// The client's calendar poll is due now; one engine tick runs it (and matches, starts and steps whatever it queued).
async function poll(clientId: number) {
  ok(await admin.from("connections").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", clientId).select("id"), "make the poll due");
  await tick();
}
const appointmentsOf = async (clientId: number) =>
  ok(await admin.from("appointments").select("id, contact_id, title, starts_at, ends_at, status, source, external_id").eq("client_id", clientId).order("id"), "read the appointments");
const runOf = async (workflowId: number) => ok(await admin.from("enrollments").select("id, status, node_id, next_run_at, wait").eq("workflow_id", workflowId).order("id"), "read the runs");
const iso = (ms: number) => new Date(ms).toISOString();
const minute = (ms: number) => Math.floor(ms / MINUTE) * MINUTE;
// C238: a day before on the client's clock (its zone, America/Chicago), as the engine counts a wait's days, whatever daylight-saving change
// lies between (24 hours is an hour off across one)
const dayBefore = (ms: number) => {
  const wall = isoToWallClock(iso(ms), "America/Chicago");
  return Date.parse(wallClockToIso(`${addDays(wall.slice(0, 10), -1)}T${wall.slice(11)}`, "America/Chicago")!);
};
const booking = (id: string, start: number, extra: Record<string, unknown> = {}) => ({
  id,
  status: "confirmed",
  summary: "Kitchen estimate",
  start: { dateTime: iso(start) },
  end: { dateTime: iso(start + HOUR) },
  attendees: [{ email: "owner@client.example.test", self: true }, { email: "Ana@Example.test" }],
  ...extra,
});
const flow = (nodes: WorkflowNode[]): WorkflowDefinition => ({
  schema: 1,
  triggers: [{ id: "t_booked01", kind: "appointment.booked", params: {} }],
  settings: { subject: "appointment", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});
const tag = (id: string, value: string): WorkflowNode => ({ id, type: "action", kind: "add_tag", params: { tag: value } });

beforeAll(async () => {
  vi.stubEnv("APP_URL", "http://app.example.test");
  vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", CLIENT_SECRET);
  calendar = await startCalendarMock({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(() => {
  calendar.events.clear();
  calendar.lists.length = 0;
  calendar.inserts.length = 0;
  calendar.failNext.length = 0;
  calendar.pageSize = 250;
  calendar.listDelayMs = 0;
  calendar.loseNextInsert = false;
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  // codes and ids only: no token, no title, no guest's address (carry 7)
  const text = JSON.stringify(logged);
  for (const secret of [...calendar.refreshTokens, ...calendar.accessTokens, CLIENT_SECRET, "ana@example.test", "Kitchen estimate"]) expect(text.toLowerCase()).not.toContain(secret.toLowerCase());
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await calendar.close();
  vi.unstubAllEnvs();
});

test("a moved appointment moves its reminders", async () => {
  const c = await calendarClient("Moves");
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([
    { id: "n_wait0001", type: "wait", wait: { kind: "record", field: "appointment.starts_at", offset_minutes: -1440 }, max_days: 30 },
    tag("n_tag00001", "reminded"),
  ]));
  calendar.put(booking("dentist001", Date.now() + DAY, { attendees: [{ email: "friend@example.test" }], summary: "Dentist" })); // personal
  await poll(c); // the first poll is a full sync: what is already booked is recorded quietly
  expect(calendar.lists[0]).toMatchObject({ singleEvents: "true", showDeleted: "true" });
  expect(calendar.lists[0]).not.toHaveProperty("syncToken");
  expect(readCursor((await connectionOf(c)).poll_cursor)).toEqual({ s: expect.any(String) });
  expect(await appointmentsOf(c)).toEqual([]); // a personal event is never read into the CRM

  const start = minute(Date.now() + 3 * DAY);
  calendar.put(booking("kitchen001", start));
  await poll(c);
  expect(calendar.lists.at(-1)).toMatchObject({ syncToken: expect.any(String) });
  expect(calendar.lists.at(-1)).not.toHaveProperty("timeMin");
  const [appointment] = await appointmentsOf(c);
  expect(appointment).toMatchObject({ contact_id: ana, title: "Kitchen estimate", source: "google", external_id: "kitchen001", status: "booked" });
  let [run] = await runOf(workflowId);
  expect(run).toMatchObject({ status: "active", node_id: "n_wait0001" });
  expect(Date.parse(run!.next_run_at!)).toBe(dayBefore(start));

  // moved two days later in Google Calendar: the next poll moves the appointment, and the reminder with it
  const later = start + 2 * DAY;
  calendar.put(booking("kitchen001", later));
  await poll(c);
  expect(Date.parse((await appointmentsOf(c))[0]!.starts_at)).toBe(later);
  [run] = await runOf(workflowId);
  expect(run).toMatchObject({ status: "active", node_id: "n_wait0001" });
  expect(Date.parse(run!.next_run_at!)).toBe(dayBefore(later));
});

test("a 410 resets to a full sync", async () => {
  const c = await calendarClient("Resync");
  await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([tag("n_tag00001", "booked")]));
  await poll(c);
  calendar.put(booking("missed0001", Date.now() + 2 * DAY));
  calendar.expireSyncTokens();
  calendar.lists.length = 0;
  await poll(c);
  // the token Google no longer takes, then a full sync from the start in the same poll
  expect(calendar.lists.map((query) => "syncToken" in query)).toEqual([true, false]);
  expect(readCursor((await connectionOf(c)).poll_cursor)).toEqual({ s: expect.any(String) });
  expect((await connectionOf(c)).last_error_code).toBeNull();
  // what the full sync found is recorded, and starts nothing (it may be old)
  expect(await appointmentsOf(c)).toMatchObject([{ external_id: "missed0001", status: "booked" }]);
  expect(fx.automationEvents({ id: c }, "appointment.booked")).toBe(0);
  expect(await runOf(workflowId)).toEqual([]);

  // a booking after that is a change again: it starts the workflow
  calendar.put(booking("fresh00001", Date.now() + 3 * DAY));
  await poll(c);
  expect(fx.automationEvents({ id: c }, "appointment.booked")).toBe(1);
  expect(await runOf(workflowId)).toMatchObject([{ status: "completed" }]);
});

test("create event makes one event and is unknown on a lost outcome", async () => {
  const c = await calendarClient("Creates");
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([{ id: "n_event001", type: "action", kind: "calendar.create_event", params: {} }, tag("n_tag00001", "after")]));
  // Task R5b-4 fix round 1 (concern 1): a booking tool's appointment, which the step still adds (write-back adds the app's own bookings,
  // and the step leaves those alone: the next test)
  const book = async (title: string) =>
    ok(
      await admin
        .from("appointments")
        .insert({ client_id: c, contact_id: ana, title, starts_at: iso(minute(Date.now() + 2 * DAY)), ends_at: iso(minute(Date.now() + 2 * DAY) + HOUR), source: "calendly", external_id: randomUUID() })
        .select("id")
        .single(),
      "book an appointment",
    ).id;
  const stepOf = async (runId: number) => ok(await admin.from("step_runs").select("status, provider_ref, error_code").eq("enrollment_id", runId).eq("node_id", "n_event001").single(), "read the step");

  const first = await book("Estimate");
  await tick();
  const id = `trc${c}a${first}`;
  expect([...calendar.events.keys()]).toEqual([id]);
  expect(calendar.inserts).toHaveLength(1);
  expect(calendar.inserts[0]!.query).toEqual({ sendUpdates: "none" }); // EN106: no Google invite email
  expect(calendar.inserts[0]!.body).toMatchObject({
    id,
    summary: "Estimate",
    attendees: [{ email: "ana@example.test" }],
    extendedProperties: { private: { trifecta: `${c}.${first}` } },
  });
  const [run] = await runOf(workflowId);
  expect(run!.status).toBe("completed");
  expect(await stepOf(run!.id)).toEqual({ status: "done", provider_ref: id, error_code: null });

  // the answer is lost after Google stored it: unknown, the run goes on, and nothing is sent again
  calendar.loseNextInsert = true;
  const second = await book("Follow-up");
  await tick();
  const runs = await runOf(workflowId);
  expect(runs).toHaveLength(2);
  expect(runs[1]!.status).toBe("completed");
  expect(await stepOf(runs[1]!.id)).toMatchObject({ status: "unknown", error_code: "CALENDAR_NETWORK" });
  await tick();
  expect(calendar.inserts).toHaveLength(2);
  expect([...calendar.events.keys()]).toEqual([id, `trc${c}a${second}`]);

  // a person's retry is safe: the same id is refused by Google (409) and read back, never a second event
  const again = await googleCalendar(scopedDb(admin, c)).createEvent({ clientId: c, appointmentId: second, title: "Follow-up", startsAt: iso(Date.now() + DAY), endsAt: iso(Date.now() + DAY + HOUR), attendeeEmail: null });
  expect(again).toEqual({ providerId: `trc${c}a${second}` });
  expect(calendar.events.size).toBe(2);
});

// Task R5b-4 fix round 1 (concern 1, EN433): while write-back is on for the client, the app's own booking is added by write-back, so the
// step adds nothing (it would be a second event) and the run log says why
test("while bookings go to Google Calendar, Create a calendar event adds nothing for a booking made here", async () => {
  const c = await calendarClient("Step and write-back");
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([{ id: "n_event001", type: "action", kind: "calendar.create_event", params: {} }, tag("n_tag00001", "after")]));
  const id = ok(
    await admin.from("appointments").insert({ client_id: c, contact_id: ana, title: "Estimate", starts_at: iso(minute(Date.now() + 2 * DAY)), ends_at: iso(minute(Date.now() + 2 * DAY) + HOUR) }).select("id").single(),
    "book an appointment",
  ).id;
  await tick();
  const [run] = await runOf(workflowId);
  expect(run!.status).toBe("completed");
  expect(ok(await admin.from("step_runs").select("status, provider_ref, error_code").eq("enrollment_id", run!.id).eq("node_id", "n_event001").single(), "read the step")).toEqual({
    status: "done",
    provider_ref: null,
    error_code: "BOOKINGS_IN_CALENDAR",
  });
  expect(calendar.inserts.map((insert) => insert.body.id)).toEqual([`trb${c}a${id}`]); // write-back's only
});

test("a poll stops at its deadline and the next one goes on from where it got to (carry 3)", async () => {
  const c = await calendarClient("Paged");
  await contact(c);
  for (const n of [1, 2, 3]) calendar.put(booking(`paged0000${n}`, Date.now() + n * DAY));
  calendar.pageSize = 1;
  calendar.listDelayMs = 400;
  const provider = googleCalendar(scopedDb(admin, c));
  const part = await provider.poll({ clientId: c, cursor: null, deadline: Date.now() + 600 });
  expect(calendar.lists).toHaveLength(2);
  expect(readCursor(part.cursor)).toEqual({ p: expect.any(String) }); // still in the full sync
  expect(await appointmentsOf(c)).toHaveLength(2);
  const done = await provider.poll({ clientId: c, cursor: part.cursor, deadline: Date.now() + 10_000 });
  expect(readCursor(done.cursor)).toEqual({ s: expect.any(String) });
  expect(await appointmentsOf(c)).toHaveLength(3);
  expect(fx.automationEvents({ id: c }, "appointment.booked")).toBe(0); // the whole full sync was quiet
});

test("a Calendar permission failure leaves the connection and Gmail on (carry 8b)", async () => {
  const c = await calendarClient("Scoped");
  calendar.failNext.push({ status: 401, body: { error: { code: 401, message: "Request had invalid authentication credentials.", errors: [{ reason: "authError" }] } } });
  await poll(c);
  const row = await connectionOf(c);
  expect(row.status).toBe("connected");
  expect(row.scopes).toContain(GOOGLE_SCOPES.gmail);
  expect(row.scopes).not.toContain(GOOGLE_SCOPES.calendar);
  // without the Calendar permission the poll asks Google nothing
  const asked = calendar.lists.length;
  await poll(c);
  expect(calendar.lists).toHaveLength(asked);
});

// Review I1: a move the wait never heard about (recorded by a quiet full sync after a 410, so no appointment.changed) is read again when
// the wait's time comes: the reminder moves to the new time instead of going out at the old one.
test("a move a quiet full sync records still moves the reminder (review I1)", async () => {
  const c = await calendarClient("Quiet move");
  await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([
    { id: "n_wait0001", type: "wait", wait: { kind: "record", field: "appointment.starts_at", offset_minutes: -1440 }, max_days: 30 },
    tag("n_tag00001", "reminded"),
  ]));
  await poll(c);
  const start = minute(Date.now() + 3 * DAY);
  calendar.put(booking("quiet00001", start));
  await poll(c);
  let [run] = await runOf(workflowId);
  expect(Date.parse(run!.next_run_at!)).toBe(dayBefore(start));

  // moved in Google while the sync token expired: the full sync records the move quietly, and the run is not woken
  const later = start + 2 * DAY;
  calendar.put(booking("quiet00001", later));
  calendar.expireSyncTokens();
  await poll(c);
  expect(Date.parse((await appointmentsOf(c))[0]!.starts_at)).toBe(later);
  expect(fx.automationEvents({ id: c }, "appointment.changed")).toBe(0);
  [run] = await runOf(workflowId);
  expect(Date.parse(run!.next_run_at!)).toBe(dayBefore(start));

  // the old time comes: the wait reads the appointment again and waits for the new time; nothing goes out
  const due = async (at: number) =>
    ok(
      await admin.from("enrollments").update({ next_run_at: iso(Date.now() - 1_000), wait: { ...(run!.wait as Record<string, string>), timeout_at: iso(at) } }).eq("id", run!.id).select("id"),
      "make the wait due",
    );
  await due(dayBefore(start));
  await tick();
  [run] = await runOf(workflowId);
  expect(run).toMatchObject({ status: "active", node_id: "n_wait0001" });
  expect(Date.parse(run!.next_run_at!)).toBe(dayBefore(later));
  // moved quietly once more, to tomorrow less a minute: when the wait's time comes it is the appointment's own (a day before), so it goes on
  const soon = minute(Date.now()) + DAY - MINUTE;
  calendar.put(booking("quiet00001", soon));
  calendar.expireSyncTokens();
  await poll(c);
  [run] = await runOf(workflowId);
  await due(dayBefore(soon));
  await tick();
  expect((await runOf(workflowId))[0]!.status).toBe("completed");
});

// Review I2: a booking that came from Google Calendar is in the calendar already, so the step adds nothing; a cancelled or finished
// appointment gets no event.
test("Create a calendar event leaves Google's own bookings alone and refuses a closed appointment (review I2)", async () => {
  const c = await calendarClient("No duplicates");
  const ana = await contact(c);
  const step: WorkflowNode = { id: "n_event001", type: "action", kind: "calendar.create_event", params: {} };
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([step, tag("n_tag00001", "after")]));
  await poll(c);
  calendar.put(booking("fromgoogle", Date.now() + 2 * DAY));
  await poll(c);
  const [run] = await runOf(workflowId);
  expect(run!.status).toBe("completed");
  expect(calendar.inserts).toEqual([]);
  expect(ok(await admin.from("step_runs").select("status, provider_ref, error_code").eq("enrollment_id", run!.id).eq("node_id", "n_event001").single(), "read the step")).toEqual({
    status: "done",
    provider_ref: "fromgoogle",
    error_code: "ALREADY_IN_CALENDAR",
  });

  // re-review N3: only a booking that came from Google is "in the calendar already"; one from another booking tool still gets its event
  const jobber = ok(
    await admin
      .from("appointments")
      .insert({ client_id: c, contact_id: ana, title: "From Jobber", starts_at: iso(Date.now() + 3 * DAY), ends_at: iso(Date.now() + 3 * DAY + HOUR), source: "jobber", external_id: "job-1", status: "booked" })
      .select("id")
      .single(),
    "book from Jobber",
  ).id;
  await tick();
  expect(calendar.inserts.map((insert) => insert.body.id)).toEqual([`trc${c}a${jobber}`]);

  // a closed appointment: the step fails with its code and adds nothing
  const closed = await publishWorkflow(fx, { id: c }, { ...flow([step]), triggers: [{ id: "t_noshow01", kind: "appointment.no_show", params: {} }] });
  const id = ok(
    await admin.from("appointments").insert({ client_id: c, contact_id: ana, title: "Visit", starts_at: iso(Date.now() + DAY), ends_at: iso(Date.now() + DAY + HOUR), status: "booked" }).select("id").single(),
    "book",
  ).id;
  ok(await admin.from("appointments").update({ status: "no_show" }).eq("id", id).select("id"), "mark a no-show");
  await tick();
  const [failed] = await runOf(closed.workflowId);
  expect(failed!.status).toBe("failed");
  expect(ok(await admin.from("enrollments").select("error_code").eq("id", failed!.id).single(), "read the run").error_code).toBe("APPOINTMENT_CLOSED");
  expect(calendar.inserts.filter((insert) => insert.body.id === `trc${c}a${id}`)).toEqual([]);
});
