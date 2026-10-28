// The E2 templates (engine Task 23) end to end against the local Supabase, as the packs install them (packs/shared/workflows.json through
// loadAllPacks): appointment reminders (a confirmation now, a reminder 24 hours and 2 hours before, a call task when nobody replies, moved
// with the appointment), no-show rebook, the review request and its goal, the daily summary, and "Mark replied" stopping speed to lead's
// nudge. Email goes to a fake sender that records what it was given. Time is moved with the engine's `now` and by making a run due in the
// database (the claim reads the database's clock), never by sleeping. One test drives Google Calendar's mock for a move made there.
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown, redirectedTo: null as string | null }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    session.redirectedTo = url;
    throw new Error("NEXT_REDIRECT");
  },
}));

import { GET as reviewGet } from "@/app/(public)/r/[token]/route";
import { GET as googleCallback } from "@/app/api/oauth/google/callback/route";
import { startGoogleConnect } from "@/lib/actions/connections";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import type { EmailSender } from "@/lib/connectors/email";
import type { Json, TablesInsert } from "@/lib/database.types";
import { loadAllPacks } from "@/lib/packs/load";
import { addDays, localDate, wallClockToIso } from "@/lib/time";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { clockDays, publishWorkflow, tick } from "./engine-fixture";
import { type CalendarMock, startCalendarMock } from "./mocks/calendar";

const admin = localAdmin();
const APP = "http://app.example.test";
const CLIENT_ID = "integration-templates-client";
const CLIENT_SECRET = "integration-templates-secret";
const ZONE = "America/Chicago";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
let fx: Fixture;
let owner: Member;
let calendar: CalendarMock;

const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
const template = (key: string, pack = hvac) => pack.workflows![key]!.definition as WorkflowDefinition;
const roofing = loadAllPacks().find((p) => p.key === "roofing")!;
const visit = loadAllPacks().find((p) => p.key === "visit")!;
const appointmentPack = loadAllPacks().find((p) => p.key === "appointment")!;

type Sent = Parameters<EmailSender["send"]>[0];
function fakeEmail(): { sender: EmailSender; sent: Sent[] } {
  const sent: Sent[] = [];
  return {
    sent,
    sender: {
      async send(input) {
        sent.push(input);
        return { providerId: `fake-${randomUUID()}` };
      },
    },
  };
}

// A client that sends email (the fake sender stands in for Gmail), with a phone, a booking page and a review page.
async function client(name: string, values: Partial<TablesInsert<"clients">> = {}): Promise<number> {
  const id = ok(
    await admin
      .from("clients")
      .insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE, booking_url: "https://book.example.test/northside", review_url: "https://g.page/r/northside-review", ...values })
      .select("id")
      .single(),
    "make a client",
  ).id;
  ok(await admin.from("locations").insert({ client_id: id, name: "Main office", phone: "+13125550100" }).select("id"), "add the location");
  ok(await admin.from("messaging_settings").upsert({ client_id: id, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "send email through Gmail");
  return id;
}
async function contact(clientId: number, values: Partial<TablesInsert<"contacts">> = {}): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", email: "ana@example.test", ...values }).select("id").single(), "make a contact").id;
}
async function appointment(clientId: number, contactId: number, startsAt: number): Promise<number> {
  return ok(
    await admin.from("appointments").insert({ client_id: clientId, contact_id: contactId, title: "Kitchen estimate", starts_at: iso(startsAt), ends_at: iso(startsAt + HOUR) }).select("id").single(),
    "book the appointment",
  ).id;
}
const runOf = async (workflowId: number) =>
  ok(await admin.from("enrollments").select("id, status, node_id, error_code, next_run_at, wait").eq("workflow_id", workflowId).order("id").limit(1).single(), "read the run");
const tasksOf = async (clientId: number) => ok(await admin.from("tasks").select("title").eq("client_id", clientId).order("id"), "read the tasks").map((t) => t.title);
const iso = (ms: number) => new Date(ms).toISOString();
const minute = (ms: number) => Math.floor(ms / MINUTE) * MINUTE;
const when = (ms: number) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: ZONE, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]),
  );
  return `${parts.weekday}, ${parts.month} ${parts.day} at ${parts.hour}:${parts.minute} ${parts.dayPeriod}`;
};

// The run's time has come (the claim reads the database's clock). A record wait keeps its own time, which the step checks against the
// appointment and the engine's `now`; a duration or event wait's time is moved to the claim's, so it is not read as woken early.
async function due(runId: number) {
  const { wait } = ok(await admin.from("enrollments").select("wait").eq("id", runId).single(), "read the wait");
  const w = wait as Record<string, Json>;
  const past = iso(Date.now() - 1_000);
  const moved = w.event === "appointment.changed" ? w : { ...w, ...("until" in w ? { until: past } : {}), ...("timeout_at" in w ? { timeout_at: past } : {}) };
  ok(await admin.from("enrollments").update({ next_run_at: past, wait: moved }).eq("id", runId).select("id"), "make the run due");
}

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("LINK_TOKEN_SECRET", "integration-templates-link-secret-0123456789");
  vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", CLIENT_SECRET);
  calendar = await startCalendarMock({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  // events left by earlier runs or the demo seed would fill the first ticks' matching: match them now, once
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});

afterEach(async () => {
  await fx.resetClients();
});

afterAll(async () => {
  await fx?.cleanup();
  await calendar?.close();
  vi.unstubAllEnvs();
});

// Task 100c (research 4.2): a reminder 3 days before as well as the day before (S5), and a call task 5 hours after the day-before reminder
// when there is no reply.
test("reminders: confirmation now, 3 days, 24 h and 2 h before, and a moved appointment moves them", async () => {
  const c = await client("Reminders");
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("appointment_reminders"));
  const email = fakeEmail();
  const T0 = minute(Date.now());
  const start = T0 + 4 * DAY;
  const id = await appointment(c, ana, start);

  // booked: the confirmation goes at once, then the run waits for 3 days before the visit
  await tick({ now: () => T0, providers: { email: email.sender } });
  expect(email.sent.map((s) => [s.to, s.subject])).toEqual([["ana@example.test", expect.stringContaining("appointment")]]);
  expect(email.sent[0]!.body).toContain(when(start));
  let run = await runOf(workflowId);
  expect([run.status, run.node_id, Date.parse(run.next_run_at!)]).toEqual(["active", "n_wait72h1", clockDays(start, -3, ZONE)]); // C238: days on the client's clock

  // moved a day later through a real update: the reminders move with it, and nothing goes out
  const later = start + DAY;
  ok(await admin.from("appointments").update({ starts_at: iso(later), ends_at: iso(later + HOUR) }).eq("id", id).select("id"), "move the appointment");
  await tick({ now: () => T0 + MINUTE, providers: { email: email.sender } });
  run = await runOf(workflowId);
  expect([run.status, run.node_id, Date.parse(run.next_run_at!)]).toEqual(["active", "n_wait72h1", clockDays(later, -3, ZONE)]);
  expect(email.sent).toHaveLength(1);

  // 3 days before: the reminder that the time is held, with the new time
  await due(run.id);
  await tick({ now: () => clockDays(later, -3, ZONE), providers: { email: email.sender } });
  expect(email.sent).toHaveLength(2);
  expect(email.sent[1]!.body).toContain(when(later));
  expect(email.sent[1]!.body).toContain("someone else can have it");
  run = await runOf(workflowId);
  expect([run.node_id, Date.parse(run.next_run_at!)]).toEqual(["n_wait24h1", clockDays(later, -1, ZONE)]);

  // 24 hours before: the reminder; then it waits up to 5 hours for a reply
  await due(run.id);
  await tick({ now: () => clockDays(later, -1, ZONE), providers: { email: email.sender } });
  expect(email.sent).toHaveLength(3);
  expect(email.sent[2]!.body).toContain(when(later));
  run = await runOf(workflowId);
  expect([run.node_id, Date.parse(run.next_run_at!)]).toEqual(["n_reply001", clockDays(later, -1, ZONE) + 5 * HOUR]);

  // no reply in 5 hours: a task to call while the slot can still be filled, then the wait for 2 hours before
  await due(run.id);
  await tick({ now: () => clockDays(later, -1, ZONE) + 5 * HOUR, providers: { email: email.sender } });
  expect(await tasksOf(c)).toEqual(["Call Ana to confirm"]);
  run = await runOf(workflowId);
  expect([run.node_id, Date.parse(run.next_run_at!)]).toEqual(["n_wait2h01", later - 2 * HOUR]);
  expect(email.sent).toHaveLength(3);

  // 2 hours before: the last reminder, and the run is done
  await due(run.id);
  await tick({ now: () => later - 2 * HOUR, providers: { email: email.sender } });
  expect(email.sent).toHaveLength(4);
  expect(email.sent[3]!.body).toContain(when(later));
  expect((await runOf(workflowId)).status).toBe("completed");
});

// Task 100c: a customer who missed a visit before (no_show_risk) gets a call task with the day-before reminder, not after a wait.
test("reminders: a customer who missed a visit before gets a call task with the day-before reminder", async () => {
  const c = await client("Risky");
  const ana = await contact(c, { tags: ["no_show_risk"] });
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("appointment_reminders"));
  const email = fakeEmail();
  const T0 = minute(Date.now());
  const start = T0 + 2 * DAY;
  await appointment(c, ana, start);
  await tick({ now: () => T0, providers: { email: email.sender } });
  let run = await runOf(workflowId);
  expect([run.node_id, Date.parse(run.next_run_at!)]).toEqual(["n_wait24h1", clockDays(start, -1, ZONE)]); // the 3-day reminder's time had passed
  await due(run.id);
  await tick({ now: () => clockDays(start, -1, ZONE), providers: { email: email.sender } });
  expect(await tasksOf(c)).toEqual(["Call Ana to confirm: they missed a visit before"]);
  run = await runOf(workflowId);
  expect([run.node_id, Date.parse(run.next_run_at!)]).toEqual(["n_wait2h01", start - 2 * HOUR]);
  expect(email.sent).toHaveLength(2);
});

// Fix round 1 (EN116): booked 6 hours ahead, the day-before reminder has passed and the wait for a reply ends 2 hours before the visit, so
// the 2-hour reminder still goes and the call task is made before the visit, never after it.
test("reminders: a booking 6 h before the visit gets the confirmation and the 2-hour reminder, and no call task after the visit", async () => {
  const c = await client("Same day");
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("appointment_reminders"));
  const email = fakeEmail();
  const T0 = minute(Date.now());
  const start = T0 + 6 * HOUR;
  await appointment(c, ana, start);

  await tick({ now: () => T0, providers: { email: email.sender } });
  expect(email.sent).toHaveLength(1); // the confirmation; the day-before reminder's time has passed
  let run = await runOf(workflowId);
  expect([run.node_id, Date.parse(run.next_run_at!)]).toEqual(["n_reply001", start - 2 * HOUR]);

  // the wait for a reply ends 2 hours before (the tick a little after that): the call task, then the 2-hour reminder at once
  await due(run.id);
  await tick({ now: () => start - 2 * HOUR + 30_000, providers: { email: email.sender } });
  expect(email.sent).toHaveLength(2);
  expect(email.sent[1]!.body).toContain(when(start));
  const tasks = ok(await admin.from("tasks").select("title, due_at").eq("client_id", c), "read the tasks");
  expect(tasks.map((t) => t.title)).toEqual(["Call Ana to confirm"]);
  expect(Date.parse(tasks[0]!.due_at!)).toBeLessThan(start);
  run = await runOf(workflowId);
  expect(run.status).toBe("completed");
});

test("reminders: a cancelled appointment ends them", async () => {
  const c = await client("Cancelled");
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("appointment_reminders"));
  const email = fakeEmail();
  const id = await appointment(c, ana, minute(Date.now()) + 3 * DAY - 2 * HOUR); // Task 100c: inside the 3-day reminder's time (C238: by 2 hours, so a clock change leaves it passed)
  await tick({ providers: { email: email.sender } });
  expect(email.sent).toHaveLength(1);
  ok(await admin.from("appointments").update({ status: "cancelled" }).eq("id", id).select("id"), "cancel the appointment");
  await tick({ providers: { email: email.sender } });
  const run = await runOf(workflowId);
  expect([run.status, run.error_code]).toEqual(["exited", "GOAL"]);
  expect(email.sent).toHaveLength(1);
});

// Carry 2: a move made in Google Calendar (the client's own calendar, polled) moves the reminders too.
test("reminders: a move made in the calendar moves them too", async () => {
  const c = await client("Calendar moves");
  session.client = owner.client;
  session.redirectedTo = null;
  const refused = await startGoogleConnect({ client_id: c, scopes: ["gmail", "calendar"] }).catch((error: Error) => {
    if (error.message !== "NEXT_REDIRECT") throw error;
    return null;
  });
  if (refused) throw new Error(`Connect Google was refused: ${JSON.stringify(refused)}`);
  const back = (await fetch(session.redirectedTo!, { redirect: "manual" })).headers.get("location")!;
  await googleCallback(new NextRequest(back));
  await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("appointment_reminders"));
  const email = fakeEmail();
  const poll = async () => {
    ok(await admin.from("connections").update({ next_poll_at: iso(Date.now() - 1_000) }).eq("client_id", c).eq("provider", "google").select("id"), "make the poll due");
    await tick({ providers: { email: email.sender } });
  };
  const booking = (start: number) => ({
    id: "kitchen001",
    status: "confirmed",
    summary: "Kitchen estimate",
    start: { dateTime: iso(start) },
    end: { dateTime: iso(start + HOUR) },
    attendees: [{ email: "Ana@Example.test" }],
  });
  calendar.events.clear();
  await poll(); // the first poll reads the calendar quietly
  const start = minute(Date.now()) + 3 * DAY - 2 * HOUR; // Task 100c: inside the 3-day reminder's time (C238: by 2 hours, so a clock change leaves it passed)
  calendar.put(booking(start));
  await poll();
  expect(email.sent).toHaveLength(1); // the confirmation
  expect(Date.parse((await runOf(workflowId)).next_run_at!)).toBe(clockDays(start, -1, ZONE));

  calendar.put(booking(start + 2 * DAY));
  await poll();
  const run = await runOf(workflowId);
  expect([run.status, run.node_id, Date.parse(run.next_run_at!)]).toEqual(["active", "n_wait24h1", clockDays(start + 2 * DAY, -1, ZONE)]);
  expect(email.sent).toHaveLength(1);
});

// Task 100c (research 4.3): the no-show is remembered (no_show_risk); a text after an hour (its email here: no texting), a call task on day
// 1, an email on day 2, a second call task on day 3 and a last text on day 7 (fix round 1, review M4), then the end.
test("no-show rebook: the risk tag, a message within an hour, calls on days 1 and 3, an email between and a last message on day 7", async () => {
  const c = await client("No-show");
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("no_show_rebook"));
  const email = fakeEmail();
  const T0 = minute(Date.now());
  const id = await appointment(c, ana, T0 - 2 * HOUR);
  ok(await admin.from("appointments").update({ status: "no_show" }).eq("id", id).select("id"), "mark the no-show");

  await tick({ now: () => T0, providers: { email: email.sender } });
  let run = await runOf(workflowId);
  expect([run.status, run.node_id, Date.parse(run.next_run_at!)]).toEqual(["active", "n_hour0001", T0 + HOUR]);
  expect(email.sent).toEqual([]);
  expect(ok(await admin.from("contacts").select("tags").eq("id", ana).single(), "read the tags").tags).toContain("no_show_risk");

  const step = async (at: number) => {
    await due(run.id);
    await tick({ now: () => at, providers: { email: email.sender } });
    run = await runOf(workflowId);
  };
  await step(T0 + HOUR);
  expect(email.sent).toHaveLength(1);
  expect(email.sent[0]!.body).toContain("https://book.example.test/northside");
  await step(T0 + DAY);
  expect(await tasksOf(c)).toEqual(["Call Ana to rebook"]);
  await step(T0 + 2 * DAY);
  expect(email.sent).toHaveLength(2);
  await step(T0 + 3 * DAY);
  expect(await tasksOf(c)).toEqual(["Call Ana to rebook", "Call Ana once more to rebook"]);
  await step(T0 + 7 * DAY);
  expect(email.sent).toHaveLength(3);
  expect(email.sent[2]!.body).toContain("https://book.example.test/northside");
  expect(await tasksOf(c)).toEqual(["Call Ana to rebook", "Call Ana once more to rebook"]);
  expect(run.status).toBe("exited");
});

// Fix round 1 (EN117): a customer who books again after the first rebook email is not asked again.
test("no-show rebook ends when they book again", async () => {
  const c = await client("Rebooked");
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("no_show_rebook"));
  const email = fakeEmail();
  const T0 = minute(Date.now());
  const id = await appointment(c, ana, T0 - 2 * HOUR);
  ok(await admin.from("appointments").update({ status: "no_show" }).eq("id", id).select("id"), "mark the no-show");
  await tick({ now: () => T0, providers: { email: email.sender } });
  let run = await runOf(workflowId);
  await due(run.id);
  await tick({ now: () => T0 + HOUR, providers: { email: email.sender } });
  expect(email.sent).toHaveLength(1);

  // they book a new time through the booking page
  await appointment(c, ana, T0 + 3 * DAY);
  await tick({ now: () => T0 + HOUR + MINUTE, providers: { email: email.sender } });
  run = await runOf(workflowId);
  expect([run.status, run.error_code]).toEqual(["exited", "GOAL"]);
  expect(email.sent).toHaveLength(1);
  expect(await tasksOf(c)).toEqual([]);
});

// Task 100b (research 4.4): the ask starts once the job is paid (Delivery's Paid stage), after the split's wait (the next day or 3 days
// later); a customer asked once is never asked again (the review_requested tag); a click ends it.
test("review request: once the job is paid, one ask per customer, and a click ends it", async () => {
  const c = await client("Reviews");
  ok(await admin.from("locations").update({ address: "1 Main St, Chicago, IL 60601" }).eq("client_id", c).select("id"), "give the office an address");
  const ana = await contact(c);
  ok(
    await admin.from("consents").insert({ client_id: c, contact_id: ana, channel: "email", purpose: "marketing", status: "granted", source: "form", captured_at: iso(Date.now() - MINUTE) }).select("id"),
    "record consent",
  );
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c, key: "delivery", name: "Job delivery" }).select("id").single(), "add the delivery pipeline");
  const paid = ok(await admin.from("pipeline_stages").insert({ client_id: c, pipeline_id: pipeline.id, key: "paid", name: "Paid", kind: "won" }).select("id").single(), "add its Paid stage");
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("review_request"));
  const email = fakeEmail();
  const T0 = minute(Date.now());
  const job = async (name: string) =>
    ok(
      await admin.from("opportunities").insert({ client_id: c, contact_id: ana, pipeline_id: pipeline.id, stage_id: paid.id, name, value_cents: 120_000, status: "won", closed_at: iso(T0) }).select("id"),
      "a paid job",
    );
  await job("Furnace");

  await tick({ now: () => T0, providers: { email: email.sender } });
  let run = await runOf(workflowId);
  const wait = Date.parse(run.next_run_at!) - T0;
  expect([run.status, [DAY, 3 * DAY].includes(wait)]).toEqual(["active", true]); // the split: the next day or 3 days later

  // the ask, with the tracked review link and the postal address (no texting here: the text's email goes, marketing, CAN-SPAM)
  await due(run.id);
  await tick({ now: () => T0 + wait, providers: { email: email.sender } });
  expect(email.sent).toHaveLength(1);
  expect(email.sent[0]!.body).toContain("1 Main St, Chicago, IL 60601");
  const url = new RegExp(`(${APP}/r/\\S+?)[.]?(\\s|$)`).exec(email.sent[0]!.body)![1]!;
  run = await runOf(workflowId);
  expect(run.status).toBe("active");
  expect(ok(await admin.from("contacts").select("tags").eq("id", ana).single(), "read the tags").tags).toContain("review_requested");

  // the customer clicks it: the goal ends the request, and the email reminder never goes
  const token = url.slice(url.lastIndexOf("/") + 1);
  const response = await reviewGet(new Request(url), { params: Promise.resolve({ token }) });
  expect([response.status, response.headers.get("location")]).toEqual([302, "https://g.page/r/northside-review"]);
  await tick({ now: () => T0 + wait + MINUTE, providers: { email: email.sender } });
  run = await runOf(workflowId);
  expect([run.status, run.error_code]).toEqual(["exited", "GOAL"]);

  // a second paid job for the same customer asks nothing: she was asked already
  await job("Water heater");
  await tick({ now: () => T0 + wait + 2 * MINUTE, providers: { email: email.sender } });
  await tick({ now: () => T0 + wait + 3 * MINUTE, providers: { email: email.sender } });
  const runs = ok(await admin.from("enrollments").select("status").eq("workflow_id", workflowId).order("id"), "read the runs");
  expect(runs).toHaveLength(2);
  expect(runs[1]!.status).not.toBe("active");
  expect(email.sent).toHaveLength(1);
});

// Fix round 1 (review I1): two paid jobs for one customer, together or the second inside the wait, ask once. The asked tag is set before the
// wait, so a run that starts later stops at once; of two runs started together (both pass the check, as runs step one step at a time), the
// first to its "end their other runs" step ends the other.
test("review request: two paid jobs together, or the second inside the wait, ask once", async () => {
  const c = await client("Two jobs");
  ok(await admin.from("locations").update({ address: "1 Main St, Chicago, IL 60601" }).eq("client_id", c).select("id"), "give the office an address");
  const [ana, bo] = [await contact(c), await contact(c, { first_name: "Bo", email: "bo@example.test" })];
  for (const who of [ana, bo])
    ok(await admin.from("consents").insert({ client_id: c, contact_id: who, channel: "email", purpose: "marketing", status: "granted", source: "form", captured_at: iso(Date.now() - MINUTE) }).select("id"), "record consent");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c, key: "delivery", name: "Job delivery" }).select("id").single(), "add the delivery pipeline");
  const paid = ok(await admin.from("pipeline_stages").insert({ client_id: c, pipeline_id: pipeline.id, key: "paid", name: "Paid", kind: "won" }).select("id").single(), "add its Paid stage");
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("review_request"));
  const email = fakeEmail();
  const T0 = minute(Date.now());
  const job = (who: number, name: string) => ({ client_id: c, contact_id: who, pipeline_id: pipeline.id, stage_id: paid.id, name, value_cents: 120_000, status: "won", closed_at: iso(T0) });
  // Ana: two jobs paid together; Bo: one job, then a second while the first waits
  ok(await admin.from("opportunities").insert([job(ana, "Furnace"), job(ana, "Water heater"), job(bo, "Furnace")]).select("id"), "three paid jobs");
  await tick({ now: () => T0, providers: { email: email.sender } });
  ok(await admin.from("opportunities").insert(job(bo, "Water heater")).select("id"), "Bo's second paid job");
  await tick({ now: () => T0 + MINUTE, providers: { email: email.sender } });

  // every run to its end
  let at = T0 + MINUTE;
  for (let i = 0; i < 6; i++) {
    const live = ok(await admin.from("enrollments").select("id").eq("workflow_id", workflowId).eq("status", "active"), "read the live runs");
    if (!live.length) break;
    for (const r of live) await due(r.id);
    at += 4 * DAY;
    await tick({ now: () => at, providers: { email: email.sender } });
  }
  const runs = ok(await admin.from("enrollments").select("status, contact_id").eq("workflow_id", workflowId).order("id"), "read the runs");
  expect(runs).toHaveLength(4);
  expect(runs.filter((r) => r.status === "active")).toEqual([]);
  // each customer: one ask and its one reminder, from one run; the other run ended without a message
  for (const who of [ana, bo]) expect(runs.filter((r) => r.contact_id === who).map((r) => r.status).sort(), String(who)).toEqual(["completed", "exited"]);
  expect([email.sent.filter((s) => s.to === "ana@example.test").length, email.sent.filter((s) => s.to === "bo@example.test").length]).toEqual([2, 2]);
  expect(ok(await admin.from("contacts").select("tags").in("id", [ana, bo]), "read the tags").map((r) => r.tags)).toEqual([["review_requested"], ["review_requested"]]);
});

// Fix round 2 (review R1-I1): the visit pack asks when an invoice is paid. A deposit (a part payment of a split invoice) is not the work
// paid for: its run ends before the asked tag, so nothing is asked and nothing is marked. The last payment pays the whole invoice, and that
// asks once. A later invoice paid asks nothing: the customer was asked.
test("review request (visit pack): a deposit asks nothing and marks nothing, the final payment asks once, a later invoice asks nothing", async () => {
  const c = await client("Deposit");
  ok(await admin.from("locations").update({ address: "1 Main St, Chicago, IL 60601" }).eq("client_id", c).select("id"), "give the shop an address");
  const ana = await contact(c);
  ok(
    await admin.from("consents").insert({ client_id: c, contact_id: ana, channel: "email", purpose: "marketing", status: "granted", source: "form", captured_at: iso(Date.now() - MINUTE) }).select("id"),
    "record consent",
  );
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("review_request", visit));
  const email = fakeEmail();
  const tagsOf = async () => ok(await admin.from("contacts").select("tags").eq("id", ana).single(), "read the tags").tags;
  const ref = () => `in_${randomUUID().slice(0, 12)}`;
  const today = localDate(new Date(), ZONE);
  // a $300 special order split into a 30% deposit and one payment, as invoice_installments_make leaves it
  const parent = ok(
    await admin
      .from("invoices")
      .insert({ client_id: c, contact_id: ana, provider: "stripe", kind: "invoice", status: "open", total_cents: 30_000, subtotal_cents: 30_000, split_plan: { deposit_bp: 3000, count: 1, first_due: today, every_days: 30 } })
      .select("id")
      .single(),
    "make the split invoice",
  );
  const part = (seq: number, cents: number) => ({ client_id: c, contact_id: ana, provider: "stripe", provider_invoice_id: ref(), kind: "invoice", status: "open", total_cents: cents, subtotal_cents: cents, installment_of: parent.id, installment_seq: seq });
  const parts = ok(await admin.from("invoices").insert([part(1, 9_000), part(2, 21_000)]).select("provider_invoice_id, installment_seq"), "make its two payments");
  const [deposit, balance] = parts.sort((a, b) => a.installment_seq! - b.installment_seq!);
  const pay = async (providerInvoiceId: string, cents: number) =>
    ok(
      await scopedDb(admin, c).rpc("payment_record", { p_event: { provider: "stripe", type: "succeeded", providerPaymentId: `pi_${randomUUID().slice(0, 12)}`, providerInvoiceId, amountCents: cents, method: "card", occurredAt: new Date().toISOString() } }),
      "record the payment",
    );
  const runs = async () => ok(await admin.from("enrollments").select("id, status, node_id").eq("workflow_id", workflowId).order("id"), "read the runs");
  let at = minute(Date.now());
  const finish = async () => {
    for (let i = 0; i < 6; i++) {
      const live = (await runs()).filter((r) => r.status === "active");
      if (!live.length) break;
      for (const r of live) await due(r.id);
      at += 4 * DAY;
      await tick({ now: () => at, providers: { email: email.sender } });
    }
  };

  // the deposit: its run ends at the part-payment check, before the asked tag
  await pay(deposit!.provider_invoice_id!, 9_000);
  await tick({ now: () => at, providers: { email: email.sender } });
  expect((await runs()).map((r) => [r.status, r.node_id])).toEqual([["exited", "n_partpay1x"]]);
  expect(await tagsOf()).toEqual([]);
  expect(email.sent).toEqual([]);

  // the last payment: its own run ends the same way, and the whole invoice, now paid, asks once (and reminds once)
  await pay(balance!.provider_invoice_id!, 21_000);
  expect(ok(await admin.from("invoices").select("status").eq("id", parent.id).single(), "read the invoice").status).toBe("paid");
  at += MINUTE;
  await tick({ now: () => at, providers: { email: email.sender } });
  await finish();
  expect((await runs()).map((r) => r.status).sort()).toEqual(["completed", "exited", "exited"]);
  expect(email.sent.map((s) => s.to)).toEqual(["ana@example.test", "ana@example.test"]);
  expect(await tagsOf()).toEqual(["review_requested"]);

  // a later visit, paid in one invoice: she was asked already
  const later = ok(
    await admin.from("invoices").insert({ client_id: c, contact_id: ana, provider: "stripe", provider_invoice_id: ref(), kind: "invoice", status: "open", total_cents: 4_500, subtotal_cents: 4_500 }).select("provider_invoice_id").single(),
    "a later invoice",
  );
  await pay(later.provider_invoice_id!, 4_500);
  at += MINUTE;
  await tick({ now: () => at, providers: { email: email.sender } });
  await finish();
  expect((await runs()).at(-1)).toMatchObject({ status: "exited", node_id: "n_asked0x" });
  expect(email.sent).toHaveLength(2);
});

// Fix round 3 (review R2-I1): the asked tag is set only as the ask goes. A reply during the wait ends the run with nothing marked, so the next
// paid invoice asks.
test("review request (visit pack): a reply during the wait marks nothing, and the next paid invoice asks", async () => {
  const c = await client("Replied");
  ok(await admin.from("locations").update({ address: "1 Main St, Chicago, IL 60601" }).eq("client_id", c).select("id"), "give the shop an address");
  const ana = await contact(c);
  ok(
    await admin.from("consents").insert({ client_id: c, contact_id: ana, channel: "email", purpose: "marketing", status: "granted", source: "form", captured_at: iso(Date.now() - MINUTE) }).select("id"),
    "record consent",
  );
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("review_request", visit));
  const email = fakeEmail();
  const tagsOf = async () => ok(await admin.from("contacts").select("tags").eq("id", ana).single(), "read the tags").tags;
  const runs = async () => ok(await admin.from("enrollments").select("id, status, error_code").eq("workflow_id", workflowId).order("id"), "read the runs");
  const paid = async () => {
    const ref = `in_${randomUUID().slice(0, 12)}`;
    ok(await admin.from("invoices").insert({ client_id: c, contact_id: ana, provider: "stripe", provider_invoice_id: ref, kind: "invoice", status: "open", total_cents: 4_500, subtotal_cents: 4_500 }).select("id"), "an invoice");
    ok(
      await scopedDb(admin, c).rpc("payment_record", { p_event: { provider: "stripe", type: "succeeded", providerPaymentId: `pi_${randomUUID().slice(0, 12)}`, providerInvoiceId: ref, amountCents: 4_500, method: "card", occurredAt: new Date().toISOString() } }),
      "pay it",
    );
  };
  let at = minute(Date.now());

  // paid: the run waits, with nothing marked yet
  await paid();
  await tick({ now: () => at, providers: { email: email.sender } });
  expect((await runs()).map((r) => r.status)).toEqual(["active"]);
  expect(await tagsOf()).toEqual([]);
  // she answers (a "C" to a reminder counts): the run ends, nothing asked and nothing marked
  expect((await owner.client.rpc("contact_mark_replied", { p_contact_id: ana })).error).toBeNull();
  at += MINUTE;
  await tick({ now: () => at, providers: { email: email.sender } });
  expect((await runs()).map((r) => [r.status, r.error_code])).toEqual([["exited", "REPLIED"]]);
  expect(await tagsOf()).toEqual([]);
  expect(email.sent).toEqual([]);

  // the next paid invoice asks, once, and reminds once
  await paid();
  at += MINUTE;
  await tick({ now: () => at, providers: { email: email.sender } });
  for (let i = 0; i < 6; i++) {
    const live = (await runs()).filter((r) => r.status === "active");
    if (!live.length) break;
    for (const r of live) await due(r.id);
    at += 4 * DAY;
    await tick({ now: () => at, providers: { email: email.sender } });
  }
  expect((await runs()).map((r) => r.status)).toEqual(["exited", "completed"]);
  expect(email.sent.map((m) => m.to)).toEqual(["ana@example.test", "ana@example.test"]);
  expect(await tagsOf()).toEqual(["review_requested"]);
});

// Task 92-8 (EN245 a, Task 100 re-review 3 R3-m1): the ask sets its tag only as it goes. Held for a closed day at the ask itself, a reply
// ends the run with nothing sent and nothing marked, so the person can still be asked.
test("review request (visit pack): a reply while the ask is held for a closed day marks nothing", async () => {
  const c = await client("Held ask");
  ok(await admin.from("locations").update({ address: "1 Main St, Chicago, IL 60601" }).eq("client_id", c).select("id"), "give the shop an address");
  const ana = await contact(c);
  ok(
    await admin.from("consents").insert({ client_id: c, contact_id: ana, channel: "email", purpose: "marketing", status: "granted", source: "form", captured_at: iso(Date.now() - MINUTE) }).select("id"),
    "record consent",
  );
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("review_request", visit));
  const email = fakeEmail();
  const tagsOf = async () => ok(await admin.from("contacts").select("tags").eq("id", ana).single(), "read the tags").tags;
  const ref = `in_${randomUUID().slice(0, 12)}`;
  ok(await admin.from("invoices").insert({ client_id: c, contact_id: ana, provider: "stripe", provider_invoice_id: ref, kind: "invoice", status: "open", total_cents: 4_500, subtotal_cents: 4_500 }).select("id"), "an invoice");
  ok(
    await scopedDb(admin, c).rpc("payment_record", { p_event: { provider: "stripe", type: "succeeded", providerPaymentId: `pi_${randomUUID().slice(0, 12)}`, providerInvoiceId: ref, amountCents: 4_500, method: "card", occurredAt: new Date().toISOString() } }),
    "pay it",
  );
  let at = minute(Date.now());
  await tick({ now: () => at, providers: { email: email.sender } });
  const run = await runOf(workflowId);
  // the business is closed today: after the wait the ask is held at its own step, with no tag yet
  const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
  ok(await admin.from("client_closed_days").insert({ client_id: c, label: "Closed", starts_on: day(-1), ends_on: day(1) }).select("id"), "close the business");
  await due(run.id);
  at += 4 * DAY;
  await tick({ now: () => at, providers: { email: email.sender } });
  expect(await runOf(workflowId)).toMatchObject({ status: "active", node_id: "n_review01", error_code: "CLOSED_DAY" });
  expect(await tagsOf()).toEqual([]);
  // she answers while it is held: the run ends, nothing sent and nothing marked
  expect((await owner.client.rpc("contact_mark_replied", { p_contact_id: ana })).error).toBeNull();
  at += MINUTE;
  await tick({ now: () => at, providers: { email: email.sender } });
  expect(await runOf(workflowId)).toMatchObject({ status: "exited", error_code: "REPLIED" });
  expect(await tagsOf()).toEqual([]);
  expect(email.sent).toEqual([]);
});

// Fix round 3 (review R2-I1): a booking during the rebook wait is the goal: the run ends with no text and no tag, so a later visit can ask.
test("book the next visit: a booking during the wait ends it with nothing sent and nothing marked", async () => {
  const c = await client("Rebooked visit");
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("second_visit_rebook", appointmentPack));
  const email = fakeEmail();
  const T0 = minute(Date.now());
  const visitId = await appointment(c, ana, T0 - 2 * HOUR);
  ok(await admin.from("appointments").update({ status: "completed" }).eq("id", visitId).select("id"), "the visit is completed");
  await tick({ now: () => T0, providers: { email: email.sender } });
  let run = await runOf(workflowId);
  expect([run.status, run.node_id]).toEqual(["active", "n_rbwait01"]);
  expect(ok(await admin.from("contacts").select("tags").eq("id", ana).single(), "read the tags").tags).toEqual([]);

  // she books her next visit herself
  await appointment(c, ana, T0 + 7 * DAY);
  await tick({ now: () => T0 + MINUTE, providers: { email: email.sender } });
  run = await runOf(workflowId);
  expect([run.status, run.error_code]).toEqual(["exited", "GOAL"]);
  expect(ok(await admin.from("contacts").select("tags").eq("id", ana).single(), "read the tags").tags).toEqual([]);
  expect(email.sent).toEqual([]);
});

// Fix round 1 (review I5): the storm check-in makes a call task only for a contact whose newest call consent is granted, never for the rest
// of an imported storm list. Fix round 2 (R1-m3): a marketing call consent; one for service calls only does not allow it.
test("storm check-in: a call task only for a contact who agreed to calls", async () => {
  const c = await client("Storm");
  ok(await admin.from("locations").update({ address: "1 Main St, Chicago, IL 60601" }).eq("client_id", c).select("id"), "give the office an address");
  const [ana, bo] = [await contact(c), await contact(c, { first_name: "Bo", email: "bo@example.test" })];
  ok(await admin.from("consents").insert({ client_id: c, contact_id: ana, channel: "voice", purpose: "marketing", status: "granted", source: "form", captured_at: iso(Date.now() - MINUTE) }).select("id"), "Ana agreed to marketing calls");
  ok(await admin.from("consents").insert({ client_id: c, contact_id: bo, channel: "voice", purpose: "transactional", status: "granted", source: "form", captured_at: iso(Date.now() - MINUTE) }).select("id"), "Bo agreed to service calls only");
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("storm_check_in", roofing));
  const email = fakeEmail();
  const T0 = minute(Date.now());
  ok(await admin.from("contacts").update({ tags: ["storm_lead"] }).in("id", [ana, bo]).select("id"), "tag both as storm leads");
  await tick({ now: () => T0, providers: { email: email.sender } });
  let at = T0;
  for (let i = 0; i < 6; i++) {
    const live = ok(await admin.from("enrollments").select("id").eq("workflow_id", workflowId).eq("status", "active"), "read the live runs");
    if (!live.length) break;
    for (const r of live) await due(r.id);
    at += 4 * DAY;
    await tick({ now: () => at, providers: { email: email.sender } });
  }
  // fix round 3 (R2-m1): both are tagged in one statement, so their runs start in either order; each contact's outcome is what counts
  const runs = ok(await admin.from("enrollments").select("status, contact_id").eq("workflow_id", workflowId), "read the runs");
  expect(runs).toHaveLength(2);
  expect(Object.fromEntries(runs.map((r) => [r.contact_id, r.status]))).toEqual({ [ana]: "completed", [bo]: "exited" });
  expect((await tasksOf(c)).filter((t) => t.includes("roof check"))).toEqual(["Call Ana about a roof check after the storm: they agreed to marketing calls; check the do-not-call list first"]);
});

test("the daily summary skips a day with nothing and sends the sentence otherwise", async () => {
  const c = await client("Summary");
  const ownerEmail = (await admin.auth.admin.getUserById(owner.id)).data.user!.email!;
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("daily_digest"));
  const email = fakeEmail();
  const fire = async () => {
    ok(await admin.from("workflows").update({ next_fire_at: iso(Date.now() - MINUTE) }).eq("id", workflowId).select("id"), "the schedule comes due");
    await tick({ providers: { email: email.sender } });
  };
  const steps = async () => ok(await admin.from("step_runs").select("status, error_code").eq("client_id", c).order("id"), "read the steps");

  // nothing happened yesterday and nothing is due: no email, and the step says why
  await fire();
  expect(email.sent).toEqual([]);
  expect(await steps()).toEqual([{ status: "done", error_code: "DIGEST_EMPTY" }]);

  // yesterday: three leads (an imported contact is not one) and a deal won; today: two tasks due and one already late
  const today = localDate(new Date(), ZONE);
  const at = (date: string, time: string) => wallClockToIso(`${date}T${time}`, ZONE)!;
  const yesterday = addDays(today, -1);
  const leads = ok(
    await admin
      .from("contacts")
      .insert([
        { client_id: c, first_name: "Lead 1", created_at: at(yesterday, "08:00") },
        { client_id: c, first_name: "Lead 2", created_at: at(yesterday, "12:00") },
        { client_id: c, first_name: "Lead 3", created_at: at(yesterday, "23:30") },
        { client_id: c, first_name: "Imported", created_at: at(yesterday, "12:00"), imported_at: at(yesterday, "12:00") },
      ])
      .select("id"),
    "add yesterday's contacts",
  );
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c, key: "sales", name: "Sales" }).select("id").single(), "add a pipeline");
  const won = ok(await admin.from("pipeline_stages").insert({ client_id: c, pipeline_id: pipeline.id, key: "won", name: "Won", kind: "won" }).select("id").single(), "add a won stage");
  ok(
    await admin.from("opportunities").insert({ client_id: c, pipeline_id: pipeline.id, stage_id: won.id, name: "Furnace", value_cents: 120_000, status: "won", closed_at: at(yesterday, "15:00") }).select("id"),
    "win a deal",
  );
  ok(
    await admin
      .from("tasks")
      .insert([
        { client_id: c, title: "Call back", due_at: at(today, "00:30") },
        { client_id: c, title: "Send the quote", due_at: at(today, "23:30") },
        { client_id: c, title: "Late", due_at: at(addDays(today, -3), "09:00") },
      ])
      .select("id"),
    "add the tasks",
  );
  // Task 101: money in yesterday and a reply waiting for an answer
  ok(await admin.from("payments").insert({ client_id: c, provider: "manual", provider_payment_id: "digest-1", amount_cents: 45_050, status: "succeeded", paid_at: at(yesterday, "10:00") }).select("id"), "a payment yesterday");
  ok(await admin.from("conversations").insert({ client_id: c, contact_id: leads[0]!.id, last_at: new Date().toISOString(), last_direction: "in", last_channel: "sms" }).select("id"), "a reply waiting");

  await fire();
  expect(email.sent.map((s) => [s.to, s.subject, s.body])).toEqual([
    [ownerEmail, expect.stringContaining("Daily summary"), "Yesterday: 3 new leads, 1 deal won ($1,200.00), $450.50 came in.\nWaiting for an answer: 1 reply.\nToday: 2 tasks due, 1 overdue."],
  ]);
  expect((await steps()).at(-1)).toEqual({ status: "done", error_code: null });
  expect(ok(await admin.from("messages").select("purpose, contact_id").eq("client_id", c), "read the messages")).toEqual([{ purpose: "internal", contact_id: null }]);
});

// Fix round 1 (review I2, research 4.1 item 4): a call that reached the lead moves the deal on; the next follow-up then ends the run, with no
// task, text or email.
test("a deal moved out of its first stage ends speed-to-lead's follow-ups", async () => {
  const c = await client("Speed moved");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c, key: "sales", name: "Sales" }).select("id").single(), "add a pipeline");
  const stages = ok(
    await admin
      .from("pipeline_stages")
      .insert([
        { client_id: c, pipeline_id: pipeline.id, key: "new_lead", name: "New lead", position: 0 },
        { client_id: c, pipeline_id: pipeline.id, key: "contacted", name: "Contacted", position: 1 },
      ])
      .select("id, key"),
    "add the stages",
  );
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("speed_to_lead"));
  const ana = await contact(c);
  const email = fakeEmail();
  const T0 = minute(Date.now());
  ok(
    await admin.rpc("engine_event_add", { p_client_id: c, p_kind: "lead.received", p_source: "test", p_external_id: randomUUID(), p_subject_type: "contact", p_subject_id: ana, p_contact_id: ana, p_payload: { match: {} } }),
    "a lead comes in",
  );
  await tick({ now: () => T0, providers: { email: email.sender } });
  let run = await runOf(workflowId);
  expect([run.status, run.node_id]).toEqual(["active", "n_wait01"]);

  // still new after 30 minutes: the second call task
  await due(run.id);
  await tick({ now: () => T0 + 30 * MINUTE, providers: { email: email.sender } });
  expect(await tasksOf(c)).toHaveLength(2);
  run = await runOf(workflowId);
  expect([run.status, run.node_id]).toEqual(["active", "n_wait02"]);

  // the team reached them by phone and moved the deal on: the next follow-up ends the run
  ok(await admin.from("opportunities").update({ stage_id: stages.find((s) => s.key === "contacted")!.id }).eq("contact_id", ana).select("id"), "move the deal on");
  await due(run.id);
  await tick({ now: () => T0 + 2 * HOUR, providers: { email: email.sender } });
  run = await runOf(workflowId);
  expect([run.status, run.node_id]).toEqual(["exited", "n_still002x"]);
  expect(await tasksOf(c)).toHaveLength(2);
  expect(email.sent.filter((s) => s.to === "ana@example.test")).toHaveLength(1);
});

test("Mark replied stops speed-to-lead's follow-ups", async () => {
  const c = await client("Speed");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c, key: "sales", name: "Sales" }).select("id").single(), "add a pipeline");
  ok(await admin.from("pipeline_stages").insert({ client_id: c, pipeline_id: pipeline.id, key: "new", name: "New" }).select("id"), "add a stage");
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("speed_to_lead"));
  const ana = await contact(c);
  const email = fakeEmail();
  const T0 = minute(Date.now());
  ok(
    await admin.rpc("engine_event_add", { p_client_id: c, p_kind: "lead.received", p_source: "test", p_external_id: randomUUID(), p_subject_type: "contact", p_subject_id: ana, p_contact_id: ana, p_payload: { match: {} } }),
    "a lead comes in",
  );
  await tick({ now: () => T0, providers: { email: email.sender } });
  // Task 100b: the email goes at once, the team gets a call task due now (and an alert), and the run waits for a reply
  const toAna = () => email.sent.filter((s) => s.to === "ana@example.test").map((s) => s.subject);
  expect(toAna()).toEqual([expect.stringMatching(/ got your request$/)]);
  expect(await tasksOf(c)).toEqual(["Call Ana about their request. Once you reach them, move the deal on and the follow-ups stop"]);
  let run = await runOf(workflowId);
  expect([run.status, run.node_id]).toEqual(["active", "n_wait01"]);

  // they answered in the owner's inbox: a person presses "Mark replied" on the contact
  const { error } = await owner.client.rpc("contact_mark_replied", { p_contact_id: ana });
  expect(error).toBeNull();
  await tick({ now: () => T0 + MINUTE, providers: { email: email.sender } });
  run = await runOf(workflowId);
  expect([run.status, run.error_code]).toEqual(["exited", "REPLIED"]);

  // the 30 minutes pass: no second call task, no more email
  await tick({ now: () => T0 + 31 * MINUTE, providers: { email: email.sender } });
  expect(toAna()).toHaveLength(1);
  expect(await tasksOf(c)).toEqual(["Call Ana about their request. Once you reach them, move the deal on and the follow-ups stop"]);
});
