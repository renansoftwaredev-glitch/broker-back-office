// The text-first templates (engine Task 30) end to end against the local Supabase, as the packs install them: speed to lead texts first
// and emails in its place before A2P approval (spec section 7: every text fails closed into email or a task), a text held for quiet hours
// goes at the open slot, the reminder's "Reply C to confirm or R to reschedule" [A] read for every provider (C confirms the appointment,
// R asks for a new time with a task; with no visit ahead, or read a day late, it is a plain reply), and Do not disturb on texts sends the
// email only while email is not on Do not disturb too (EN130 carry 6). Fake senders record what they were given; nothing leaves. Time is
// moved with the engine's `now` and by making a run due in the database; the gate reads the database's clock, so contacts live in a zone
// where it is afternoon now (quiet hours never hold them) unless a test wants the night.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { handleInboundSms } from "@/lib/connectors/sms-inbound";
import type { Json, TablesInsert } from "@/lib/database.types";
import { loadAllPacks } from "@/lib/packs/load";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, ok } from "./db";
import { clockDays, fakeEmail, fakeSms, publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
const PHONE = "+12125550188";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
let fx: Fixture;

const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
const template = (key: string) => hvac.workflows![key]!.definition as WorkflowDefinition;

// A zone where the hour now is between `from` and `to` (connectors-twilio.test.ts's helper).
const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
function zoneWhere(from: number, to: number): string {
  const zone = ZONES.find((z) => hourIn(z) >= from && hourIn(z) <= to);
  if (!zone) throw new Error(`no zone is between ${from}:00 and ${to}:59 now`);
  return zone;
}
const openZone = () => zoneWhere(12, 18);
const nightZone = () => zoneWhere(0, 6);

// A client that texts through Twilio (A2P approved unless said otherwise) and emails through Gmail, with a phone and a sales pipeline.
async function client(name: string, settings: Partial<TablesInsert<"messaging_settings">> = {}): Promise<{ id: number; name: string }> {
  const full = `${name} ${randomUUID().slice(0, 6)}`;
  const id = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: full, timezone: "America/Chicago" }).select("id").single(), "make a client").id;
  ok(await admin.from("locations").insert({ client_id: id, name: "Main office", phone: "+13125550100" }).select("id"), "add the location");
  ok(
    await admin
      .from("messaging_settings")
      .insert({ client_id: id, sms_provider: "twilio", a2p_status: "approved", a2p_provider: "twilio", email_provider: "gmail", ...settings })
      .select("client_id"),
    "set the senders",
  );
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: id, key: "sales", name: "Sales" }).select("id").single(), "add a pipeline");
  ok(await admin.from("pipeline_stages").insert({ client_id: id, pipeline_id: pipeline.id, key: "new", name: "New" }).select("id"), "add a stage");
  return { id, name: full };
}
async function contact(clientId: number, timezone = openZone()): Promise<number> {
  const id = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", phone: PHONE, email: "ana.sms@example.test", timezone }).select("id").single(), "make a contact").id;
  ok(
    await admin
      .from("consents")
      .insert({ client_id: clientId, contact_id: id, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - MINUTE).toISOString() })
      .select("id"),
    "record consent to texts",
  );
  return id;
}
const lead = async (clientId: number, contactId: number) =>
  ok(
    await admin.rpc("engine_event_add", { p_client_id: clientId, p_kind: "lead.received", p_source: "test", p_external_id: randomUUID(), p_subject_type: "contact", p_subject_id: contactId, p_contact_id: contactId, p_payload: { match: {} } }),
    "a lead comes in",
  );
async function appointment(clientId: number, contactId: number, startsAt: number): Promise<number> {
  return ok(
    await admin.from("appointments").insert({ client_id: clientId, contact_id: contactId, title: "Furnace check", starts_at: iso(startsAt), ends_at: iso(startsAt + HOUR) }).select("id").single(),
    "book the appointment",
  ).id;
}
const iso = (ms: number) => new Date(ms).toISOString();
const minute = (ms: number) => Math.floor(ms / MINUTE) * MINUTE;
const runOf = async (workflowId: number) =>
  ok(await admin.from("enrollments").select("id, status, node_id, error_code, next_run_at").eq("workflow_id", workflowId).order("id").limit(1).single(), "read the run");
const blocked = async (runId: number) =>
  ok(await admin.from("enrollment_events").select("reason_code, detail").eq("enrollment_id", runId).eq("kind", "blocked").order("id"), "read the history").map((e) => [
    e.reason_code,
    (e.detail as Record<string, Json>).then,
  ]);
const tasksOf = async (clientId: number) => ok(await admin.from("tasks").select("title").eq("client_id", clientId).order("id"), "read the tasks").map((t) => t.title);
const statusOf = async (appointmentId: number) => ok(await admin.from("appointments").select("status").eq("id", appointmentId).single(), "read the appointment").status;
const kinds = (clientId: number) => fx.automationEventRows({ id: clientId }).map((e) => e.kind);
async function due(runId: number) {
  const { wait } = ok(await admin.from("enrollments").select("wait").eq("id", runId).single(), "read the wait");
  const past = iso(Date.now() - 1_000);
  const w = wait as Record<string, Json>;
  // a record wait keeps its own time, which the step checks against the appointment and the engine's `now` (templates-e2.test.ts)
  const moved = w.event === "appointment.changed" ? w : { ...w, ...("until" in w ? { until: past } : {}), ...("timeout_at" in w ? { timeout_at: past } : {}) };
  ok(await admin.from("enrollments").update({ next_run_at: past, wait: moved }).eq("id", runId).select("id"), "make the run due");
}
// One inbound text, as every provider's route or poll hands it over (Task 28's handleInboundSms)
const inbound = (c: { id: number; name: string }, body: string, provider: "twilio" | "ghl" = "twilio", receivedAt = new Date().toISOString()) =>
  handleInboundSms(scopedDb(admin, c.id), { provider, from: PHONE, body, providerId: `SM${randomUUID().replaceAll("-", "")}`, receivedAt }, { id: c.id, name: c.name, deleted: false });

beforeAll(async () => {
  fx = await Fixture.create(admin);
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
});

// A text with its email in its place (Task 30), as a template's later text has: what the gates do when a text cannot go
const textFirst: WorkflowDefinition = {
  schema: 1,
  triggers: [{ id: "t_lead01", kind: "lead.received", params: {} }],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: true, pause_on_closed_days: false },
  goals: [],
  nodes: [
    {
      id: "n_reply01", type: "action", kind: "send_sms", purpose: "transactional",
      params: { body: "Hi {{contact.first_name}}, thanks for contacting {{business.name}}. We got your request.", email_fallback: { subject: "We got your request", body: "Hi {{contact.first_name}}, we got your request." } },
      on_fail: { mode: "task" },
    },
    { id: "n_wait01", type: "wait", wait: { kind: "event", event: "message.replied", timeout_minutes: 15, on_timeout: [] }, max_days: 1 },
  ],
};
const toContact = (sent: { to: string; subject: string }[], to = "ana.sms@example.test") => sent.filter((m) => m.to === to).map((m) => m.subject);

// Task 100b: Speed to lead emails first (email has no quiet hours) and texts at once; the text has no email of its own (the email went).
test("speed-to-lead emails and texts at once when the gates pass; a text that cannot go is skipped, and the email has gone", async () => {
  // approved: the email and the text both go, and the run waits for a reply
  const ready = await client("Speed text");
  const { workflowId } = await publishWorkflow(fx, ready, template("speed_to_lead"));
  const ana = await contact(ready.id);
  const sms = fakeSms();
  const email = fakeEmail();
  const T0 = minute(Date.now());
  await lead(ready.id, ana);
  await tick({ now: () => T0, providers: { sms: sms.sender, email: email.sender } });
  expect(sms.sent.map((s) => s.to)).toEqual([PHONE]);
  expect(sms.sent[0]!.body).toContain("What is a good time to call you today?");
  expect(sms.sent[0]!.body).toMatch(/Reply STOP to opt out\.$/); // the first text carries the opt-out line (Task 5)
  expect(toContact(email.sent)).toEqual([`${ready.name} got your request`]);
  let run = await runOf(workflowId);
  expect([run.status, run.node_id]).toEqual(["active", "n_wait01"]);
  expect(await tasksOf(ready.id)).toEqual(["Call Ana about their request. Once you reach them, move the deal on and the follow-ups stop"]);

  // no reply in 30 minutes: a second call task, no more messages
  await due(run.id);
  await tick({ now: () => T0 + 30 * MINUTE, providers: { sms: sms.sender, email: email.sender } });
  expect(sms.sent).toHaveLength(1);
  expect(toContact(email.sent)).toHaveLength(1);
  expect(await tasksOf(ready.id)).toEqual(["Call Ana about their request. Once you reach them, move the deal on and the follow-ups stop", "Call 2 of 6: Ana has not replied yet"]);

  // before A2P approval: gate 5 refuses the text, which has no email of its own, so the run goes on; the email went already
  const waiting = await client("Speed email", { a2p_status: "submitted" });
  const second = await publishWorkflow(fx, waiting, template("speed_to_lead"));
  const bea = await contact(waiting.id);
  const sms2 = fakeSms();
  const email2 = fakeEmail();
  await lead(waiting.id, bea);
  await tick({ now: () => T0, providers: { sms: sms2.sender, email: email2.sender } });
  expect(sms2.sent).toEqual([]);
  expect(toContact(email2.sent)).toEqual([`${waiting.name} got your request`]);
  run = await runOf(second.workflowId);
  expect(await blocked(run.id)).toEqual([["A2P_NOT_APPROVED", "continue"]]);
  expect([run.status, run.node_id]).toEqual(["active", "n_wait01"]);
});

test("a text that cannot go fails closed into its email: before A2P approval, and with Twilio never connected", async () => {
  const T0 = minute(Date.now());
  // before A2P approval: gate 5 refuses the text and the same reply goes by email, through the email's own gate
  const waiting = await client("Fallback email", { a2p_status: "submitted" });
  const second = await publishWorkflow(fx, waiting, textFirst);
  const bea = await contact(waiting.id);
  const sms2 = fakeSms();
  const email2 = fakeEmail();
  await lead(waiting.id, bea);
  await tick({ now: () => T0, providers: { sms: sms2.sender, email: email2.sender } });
  expect(sms2.sent).toEqual([]);
  expect(toContact(email2.sent)).toEqual(["We got your request"]);
  const run = await runOf(second.workflowId);
  expect(await blocked(run.id)).toEqual([["A2P_NOT_APPROVED", "email"]]);
  expect([run.status, run.node_id]).toEqual(["active", "n_wait01"]);
  const sent = ok(await admin.from("messages").select("channel, status").eq("client_id", waiting.id).eq("direction", "out").neq("purpose", "internal"), "read the messages");
  expect(sent).toEqual([{ channel: "email", status: "sent" }]);

  // Twilio never connected (its A2P has not started): the text fails closed into its email as well
  const none = await client("Fallback none", { a2p_status: "not_started", a2p_provider: null });
  const third = await publishWorkflow(fx, none, textFirst);
  const cy = await contact(none.id);
  const email3 = fakeEmail();
  await lead(none.id, cy);
  await tick({ now: () => T0, providers: { email: email3.sender } });
  expect(toContact(email3.sent)).toEqual(["We got your request"]);
  expect(await blocked((await runOf(third.workflowId)).id)).toEqual([["A2P_NOT_APPROVED", "email"]]);
});

test("a held quiet-hours text goes at the open slot", async () => {
  const c = await client("Speed quiet");
  const { workflowId } = await publishWorkflow(fx, c, template("speed_to_lead"));
  const ana = await contact(c.id, nightZone());
  const sms = fakeSms();
  const email = fakeEmail();
  await lead(c.id, ana);
  await tick({ providers: { sms: sms.sender, email: email.sender } });
  const held = await runOf(workflowId);
  expect(held).toMatchObject({ status: "active", node_id: "n_reply01", error_code: "QUIET_HOURS" });
  expect(sms.sent).toEqual([]);
  // Task 100b: the email went first (email has no quiet hours), so a lead at night hears back; the held text sends no email of its own
  expect(toContact(email.sent)).toEqual([`${c.name} got your request`]);

  // the slot comes (the contact's local time is now inside the window): the text goes once, and only the text
  ok(await admin.from("contacts").update({ timezone: openZone() }).eq("id", ana).select("id"), "move the contact's clock");
  await due(held.id);
  await tick({ providers: { sms: sms.sender, email: email.sender } });
  await tick({ providers: { sms: sms.sender, email: email.sender } });
  expect(sms.sent).toHaveLength(1);
  expect(toContact(email.sent)).toHaveLength(1);
  expect((await runOf(workflowId)).node_id).toBe("n_wait01");
});

test("C confirms the appointment and R makes a reschedule task", async () => {
  const c = await client("Reminders text");
  const { workflowId } = await publishWorkflow(fx, c, template("appointment_reminders"));
  const ana = await contact(c.id);
  const sms = fakeSms();
  const email = fakeEmail();
  const T0 = minute(Date.now());
  const start = T0 + 3 * DAY - 2 * HOUR; // Task 100c: inside the 3-day reminder's time (C238: by 2 hours, so a clock change leaves it passed)
  const dayBefore = clockDays(start, -1, "America/Chicago"); // C238: the day before on the client's clock
  const visit = await appointment(c.id, ana, start);

  // booked: the confirmation is an email and a text (Task C200); a day before, the reminder asks for C or R
  await tick({ now: () => T0, providers: { sms: sms.sender, email: email.sender } });
  expect(sms.sent).toHaveLength(1);
  expect(email.sent.map((m) => m.subject)).toEqual([expect.stringMatching(/^Your appointment with /)]);
  let run = await runOf(workflowId);
  await due(run.id);
  await tick({ now: () => dayBefore, providers: { sms: sms.sender } });
  expect(sms.sent).toHaveLength(2);
  expect(sms.sent[1]!.body).toContain("Reply C to confirm or R to reschedule.");
  run = await runOf(workflowId);
  expect(run.node_id).toBe("n_reply001");

  // C (any case, any punctuation): the appointment is confirmed once, and the reply ends the wait with no call task
  expect(await inbound(c, "c.")).toBe("reply");
  expect(await statusOf(visit)).toBe("confirmed");
  await inbound(c, "C");
  expect(kinds(c.id).filter((k) => k === "appointment.confirmed")).toHaveLength(1);
  await tick({ now: () => dayBefore + MINUTE, providers: { sms: sms.sender } });
  run = await runOf(workflowId);
  expect(run.node_id).toBe("n_wait2h01");
  expect(await tasksOf(c.id)).toEqual([]);

  // R through another provider (GoHighLevel's poll hands texts over the same way): a request to move it and a task, the status kept
  expect(await inbound(c, "R", "ghl")).toBe("reply");
  expect(await statusOf(visit)).toBe("confirmed");
  expect(await tasksOf(c.id)).toEqual(["Reschedule Ana"]);
  const asked = fx.automationEventRows({ id: c.id }).filter((e) => e.kind === "appointment.reschedule_requested");
  expect(asked).toEqual([{ kind: "appointment.reschedule_requested", source: "ghl", external_id: expect.stringMatching(/:r$/), payload: { match: {} } }]);
  // every C and R is a reply too, so a wait for a reply hears it
  expect(kinds(c.id).filter((k) => k === "message.replied")).toHaveLength(3);

  // fix round 1 (EN147): the request to move it ends the reminders, so no "see you soon" for the old time goes
  await tick({ now: () => dayBefore + 2 * MINUTE, providers: { sms: sms.sender } });
  run = await runOf(workflowId);
  expect([run.status, run.error_code]).toEqual(["exited", "GOAL"]);
  await tick({ now: () => start - 2 * HOUR, providers: { sms: sms.sender } });
  expect(sms.sent).toHaveLength(2);

  // staff move the visit: one new run, whose confirmation states the new time
  const later = start + DAY;
  ok(await admin.from("appointments").update({ starts_at: iso(later), ends_at: iso(later + HOUR) }).eq("id", visit).select("id"), "move the visit");
  await tick({ now: () => dayBefore + 3 * MINUTE, providers: { sms: sms.sender, email: email.sender } });
  const runs = ok(await admin.from("enrollments").select("status").eq("workflow_id", workflowId).order("id"), "read the runs");
  expect(runs.map((r) => r.status)).toEqual(["exited", "active"]);
  expect(sms.sent).toHaveLength(3);
  expect(sms.sent[2]!.body).toContain("is booked for");
  expect(email.sent).toHaveLength(2); // and its email
});

// Fix round 2 (N2): a move of a visit that is cancelled, done or behind us starts no reminders (the template's first step ends such a run
// quietly); a booked visit ahead moved after its run ended gets one fresh run (the C/R test above)
test("moving a cancelled, completed or past visit sends nothing", async () => {
  const c = await client("Reminders moved");
  const { workflowId } = await publishWorkflow(fx, c, template("appointment_reminders"));
  const ana = await contact(c.id);
  const sms = fakeSms();
  const email = fakeEmail();
  const providers = { sms: sms.sender, email: email.sender };
  const T0 = minute(Date.now());

  // booked ahead: the confirmation; then cancelled (its goal ends the run); then moved: nothing more
  const cancelled = await appointment(c.id, ana, T0 + 3 * DAY - 2 * HOUR); // Task 100c: inside the 3-day reminder's time (C238: by 2 hours)
  await tick({ now: () => T0, providers });
  expect(sms.sent).toHaveLength(1);
  ok(await admin.from("appointments").update({ status: "cancelled" }).eq("id", cancelled).select("id"), "cancel it");
  await tick({ now: () => T0 + MINUTE, providers });
  ok(await admin.from("appointments").update({ starts_at: iso(T0 + 4 * DAY), ends_at: iso(T0 + 4 * DAY + HOUR) }).eq("id", cancelled).select("id"), "move the cancelled visit");
  await tick({ now: () => T0 + 2 * MINUTE, providers });

  // a visit already done, and one that has passed, recorded and then moved (a calendar correction): nothing either
  const done = ok(
    await admin.from("appointments").insert({ client_id: c.id, contact_id: ana, title: "Done", status: "completed", starts_at: iso(T0 - DAY), ends_at: iso(T0 - DAY + HOUR) }).select("id").single(),
    "record a done visit",
  ).id;
  const past = await appointment(c.id, ana, T0 - 2 * HOUR);
  await tick({ now: () => T0 + 3 * MINUTE, providers });
  for (const id of [done, past]) ok(await admin.from("appointments").update({ starts_at: iso(T0 - DAY - HOUR), ends_at: iso(T0 - DAY) }).eq("id", id).select("id"), "move it");
  await tick({ now: () => T0 + 4 * MINUTE, providers });

  expect(sms.sent).toHaveLength(1);
  expect(email.sent).toHaveLength(1); // the first visit's confirmation went by email too (Task C200)
  const runs = ok(await admin.from("enrollments").select("status").eq("workflow_id", workflowId), "read the runs");
  expect(runs.filter((r) => r.status === "active")).toEqual([]);
});

// Fix round 1 (EN146): booked late at night for early the next morning, the texts would wait for 9:00 (quiet hours), after the visit has
// started: the confirmation and the 2-hour reminder go by email at once instead, and no text goes late. Task C200: the confirmation's
// email goes first anyway, so its text is just left out
test("a visit that starts before texts may go gets its confirmation and reminder by email at once, and no late text", async () => {
  const c = await client("Reminders early");
  const { workflowId } = await publishWorkflow(fx, c, template("appointment_reminders"));
  const ana = await contact(c.id, nightZone());
  const sms = fakeSms();
  const email = fakeEmail();
  const start = minute(Date.now()) + 2 * HOUR; // at most 08:59 where Ana lives; quiet hours end at 9:00 at the earliest
  await appointment(c.id, ana, start);
  for (let i = 0; i < 3; i++) await tick({ providers: { sms: sms.sender, email: email.sender } });
  expect(sms.sent).toEqual([]);
  expect(email.sent.map((m) => m.subject)).toEqual([expect.stringMatching(/^Your appointment with /), expect.stringMatching(/^Reminder: your appointment with /)]);
  const run = await runOf(workflowId);
  expect(run.status).toBe("completed");
  expect((await blocked(run.id)).filter(([reason]) => reason === "VISIT_STARTS_FIRST")).toEqual([["VISIT_STARTS_FIRST", "email"]]); // the 2-hour reminder
  const skipped = ok(await admin.from("enrollment_events").select("reason_code").eq("enrollment_id", run.id).eq("kind", "skipped"), "read the skips");
  expect(skipped.map((e) => e.reason_code)).toContain("VISIT_STARTS_FIRST"); // the confirmation's text, after its email
  // the moment passes: nothing is left waiting to text
  await tick({ providers: { sms: sms.sender, email: email.sender } });
  expect(sms.sent).toEqual([]);
});

test("C or R with no appointment ahead, or read a day late, is a plain reply; STOP is never read as one", async () => {
  const c = await client("Reminders plain");
  const ana = await contact(c.id);
  const past = await appointment(c.id, ana, Date.now() - DAY);
  const cancelled = await appointment(c.id, ana, Date.now() + DAY);
  ok(await admin.from("appointments").update({ status: "cancelled" }).eq("id", cancelled).select("id"), "cancel one");
  expect(await inbound(c, "C")).toBe("reply");
  expect(await inbound(c, "R")).toBe("reply");
  expect([await statusOf(past), await statusOf(cancelled)]).toEqual(["booked", "cancelled"]);
  expect(await tasksOf(c.id)).toEqual([]);

  // a visit ahead, but the C was received more than a day ago [A] (a poll catching up): a plain reply
  const ahead = await appointment(c.id, ana, Date.now() + 2 * DAY);
  expect(await inbound(c, "C", "ghl", iso(Date.now() - DAY - MINUTE))).toBe("reply");
  expect(await statusOf(ahead)).toBe("booked");
  expect(kinds(c.id).filter((k) => k.startsWith("appointment.confirmed") || k.startsWith("appointment.reschedule"))).toEqual([]);
  expect(kinds(c.id).filter((k) => k === "message.replied")).toHaveLength(3);

  // fix round 1 (M4): a C read late answers the visit that was ahead when it was sent; that visit has started now, so it is a plain reply
  // and the next visit is left alone
  const started = await appointment(c.id, ana, Date.now() - HOUR);
  expect(await inbound(c, "C", "ghl", iso(Date.now() - 2 * HOUR))).toBe("reply");
  expect([await statusOf(started), await statusOf(ahead)]).toEqual(["booked", "booked"]);

  // the opt-out is read first: a STOP stays an opt-out with a visit ahead
  expect(await inbound(c, "STOP")).toBe("opt_out");
  expect(await statusOf(ahead)).toBe("booked");
});

test("a text on Do not disturb goes by email only while email is not on Do not disturb too", async () => {
  const c = await client("DND fallback");
  const ana = await contact(c.id);
  ok(await admin.from("contact_dnd").insert({ client_id: c.id, contact_id: ana, channel: "sms", source: "manual" }).select("id"), "texts on Do not disturb");
  const first = await publishWorkflow(fx, c, textFirst);
  const sms = fakeSms();
  const email = fakeEmail();
  await lead(c.id, ana);
  await tick({ providers: { sms: sms.sender, email: email.sender } });
  expect(sms.sent).toEqual([]);
  expect(toContact(email.sent)).toEqual(["We got your request"]);
  expect(await blocked((await runOf(first.workflowId)).id)).toEqual([["DND", "email"]]);

  // email on Do not disturb too: nothing goes, and the run goes on (as for an opt-out)
  const d = await client("DND both");
  const bea = await contact(d.id);
  ok(
    await admin.from("contact_dnd").insert([{ client_id: d.id, contact_id: bea, channel: "sms", source: "manual" }, { client_id: d.id, contact_id: bea, channel: "email", source: "manual" }]).select("id"),
    "texts and email on Do not disturb",
  );
  const second = await publishWorkflow(fx, d, textFirst);
  const email2 = fakeEmail();
  await lead(d.id, bea);
  await tick({ providers: { sms: sms.sender, email: email2.sender } });
  expect(sms.sent).toEqual([]);
  expect(toContact(email2.sent)).toEqual([]);
  const run = await runOf(second.workflowId);
  expect(await blocked(run.id)).toEqual([["DND", "email"], ["DND", "none"]]);
  expect([run.status, run.node_id]).toEqual(["active", "n_wait01"]);
});
