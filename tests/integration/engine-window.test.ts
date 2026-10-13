// A workflow's sending hours (Task 81) end to end against the local Supabase: "send only Mon–Fri 9 to 5" holds a message (never an
// internal step) until the window opens, in the workflow's zone (the contact's, else the business's), then sends it once; the default
// from-name and reply-to reach the sender. The email sender is a fake that records what it was given.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import type { EmailSender } from "@/lib/connectors/email";
import { Fixture, localAdmin, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;

// Saturday 2026-10-17 15:00 UTC: 10:00 AM in Chicago (the client), 8:00 AM in Los Angeles
const SATURDAY = Date.parse("2026-10-17T15:00:00Z");
// Monday 2026-10-19 9:01 AM in Chicago
const MONDAY = Date.parse("2026-10-19T14:01:00Z");
const WEEKDAYS = { weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" };

const flow = (nodes: WorkflowNode[], settings: Partial<WorkflowDefinition["settings"]> = {}): WorkflowDefinition => ({
  schema: 1,
  triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false, send_window: WEEKDAYS, ...settings },
  goals: [],
  nodes,
});
const mail: WorkflowNode = { id: "n_mail0001", type: "action", kind: "send_email", params: { subject: "Your visit", body: "See you soon." }, purpose: "transactional" };
const tag: WorkflowNode = { id: "n_tag00001", type: "action", kind: "add_tag", params: { tag: "new" } };
const notice: WorkflowNode = { id: "n_note0001", type: "action", kind: "internal_notice", params: { to: "owners_and_admins" } };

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

async function client(name: string) {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name, timezone: "America/Chicago" }).select("id").single(), "make a client");
  ok(await admin.from("messaging_settings").insert({ client_id: c.id, email_provider: "gmail" }).select("client_id"), "set the email provider");
  return c;
}
async function contact(clientId: number, timezone: string | null) {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", email: "ana@example.test", timezone }).select("id").single(), "make a contact").id;
}
const runOf = async (workflowId: number) => ok(await admin.from("enrollments").select("*").eq("workflow_id", workflowId).single(), "read the run");
const history = async (runId: number) => ok(await admin.from("enrollment_events").select("kind, reason_code, node_id, detail").eq("enrollment_id", runId).order("id"), "read the history");
const at = (iso: string | null) => (iso === null ? null : new Date(iso).toISOString());
const toContact = (sent: Sent[]) => sent.filter((s) => s.to === "ana@example.test");

// The run is due now (the claim reads the database's clock).
async function due(runId: number) {
  ok(await admin.from("enrollments").update({ next_run_at: new Date(Date.now() - 1_000).toISOString() }).eq("id", runId).select("id"), "make the run due");
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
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
});

test("an email outside the send window waits for it, then sends once", async () => {
  const c = await client("Weekdays");
  const sender = { from_name: "Ana at Northside", reply_to: "office@northside.example" };
  const { workflowId } = await publishWorkflow(fx, c, flow([mail], { sender }));
  await contact(c.id, "America/Chicago");
  const email = fakeEmail();
  await tick({ now: () => SATURDAY, providers: { email: email.sender } });

  const held = await runOf(workflowId);
  expect([held.status, held.node_id, held.error_code, at(held.next_run_at)]).toEqual(["active", "n_mail0001", "SEND_WINDOW", "2026-10-19T14:00:00.000Z"]);
  expect((await history(held.id)).filter((e) => e.kind === "held")).toEqual([{ kind: "held", reason_code: "SEND_WINDOW", node_id: "n_mail0001", detail: { until: "2026-10-19T14:00:00.000Z" } }]);
  expect(email.sent).toEqual([]);
  expect(ok(await admin.from("messages").select("id").eq("client_id", c.id), "read the messages")).toEqual([]);

  // Monday 9:01: it goes, once, with the workflow's from-name and reply-to
  await due(held.id);
  await tick({ now: () => MONDAY, providers: { email: email.sender } });
  await tick({ now: () => MONDAY + 60_000, providers: { email: email.sender } });
  // every send carries the step's idempotency key (Task 58; Gmail ignores it)
  expect(email.sent).toEqual([
    { clientId: c.id, to: "ana@example.test", subject: "Your visit", body: "See you soon.", fromName: "Ana at Northside", replyTo: "office@northside.example", idempotencyKey: expect.stringMatching(/^trifecta-step-\d+-n_\w+-\d+$/) },
  ]);
  const done = await runOf(workflowId);
  expect(done.status).toBe("completed");
  expect(ok(await admin.from("messages").select("status").eq("client_id", c.id), "read the messages")).toEqual([{ status: "sent" }]);
});

test("an internal step is not held by the send window", async () => {
  const c = await client("Internal");
  const { workflowId } = await publishWorkflow(fx, c, flow([tag, notice, { ...mail, params: { subject: "Hi", body: "x", from_name: "Bea" } }]));
  const contactId = await contact(c.id, "America/Chicago");
  const email = fakeEmail();
  await tick({ now: () => SATURDAY, providers: { email: email.sender } });

  const run = await runOf(workflowId);
  expect([run.node_id, run.error_code]).toEqual(["n_mail0001", "SEND_WINDOW"]);
  expect(ok(await admin.from("contacts").select("tags").eq("id", contactId).single(), "read the contact").tags).toEqual(["new"]);
  // the staff notice (an internal step that emails the team) went: its task is made and its step is done
  expect(ok(await admin.from("step_runs").select("node_id, status").eq("enrollment_id", run.id).order("id"), "read the steps")).toEqual([
    { node_id: "n_tag00001", status: "done" },
    { node_id: "n_note0001", status: "done" },
  ]);
  expect(ok(await admin.from("tasks").select("id").eq("client_id", c.id), "read the tasks")).toHaveLength(1);
  expect(toContact(email.sent)).toEqual([]);

  // when it opens, the step's own from-name wins over none at all on the workflow
  await due(run.id);
  await tick({ now: () => MONDAY, providers: { email: email.sender } });
  expect(toContact(email.sent).map((s) => [s.fromName, s.replyTo])).toEqual([["Bea", undefined]]);
});

test("the window uses the contact's zone and falls back to the client's", async () => {
  const opening = async (name: string, zone: string | null, settings: Partial<WorkflowDefinition["settings"]> = {}) => {
    const c = await client(name);
    const { workflowId } = await publishWorkflow(fx, c, flow([mail], settings));
    await contact(c.id, zone);
    await tick({ now: () => SATURDAY, providers: { email: fakeEmail().sender } });
    return at((await runOf(workflowId)).next_run_at);
  };
  expect(await opening("Los Angeles", "America/Los_Angeles")).toBe("2026-10-19T16:00:00.000Z"); // Monday 9:00 AM in Los Angeles
  expect(await opening("No zone", null)).toBe("2026-10-19T14:00:00.000Z"); // the client's: Monday 9:00 AM in Chicago
  expect(await opening("Business", "America/Los_Angeles", { timezone: "business" })).toBe("2026-10-19T14:00:00.000Z");
});

// a window always only narrows sending: inside it, the message goes at once
test("inside the window an email goes at once", async () => {
  const c = await client("Open");
  const { workflowId } = await publishWorkflow(fx, c, flow([mail]));
  await contact(c.id, "America/Chicago");
  const email = fakeEmail();
  await tick({ now: () => MONDAY, providers: { email: email.sender } });
  expect(toContact(email.sent)).toHaveLength(1);
  expect((await runOf(workflowId)).status).toBe("completed");
  expect((await history((await runOf(workflowId)).id)).some((e) => e.reason_code === "SEND_WINDOW")).toBe(false);
});

// Review M1: the from-name shows in the inbox, so a funding client's from-name passes the copy rules the subject and body pass
test("a funding client's from-name with a claim is refused like the same words in the subject", async () => {
  const c = await client("Funding sender");
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", c.id).select("id"), "make it a funding client");
  const { workflowId } = await publishWorkflow(fx, c, flow([{ ...mail, on_fail: { mode: "continue" } }], { send_window: undefined, sender: { from_name: "Guaranteed Approval Team" } }));
  await contact(c.id, "America/Chicago");
  const email = fakeEmail();
  await tick({ now: () => MONDAY, providers: { email: email.sender } });
  expect(email.sent).toEqual([]);
  expect(ok(await admin.from("messages").select("id").eq("client_id", c.id), "read the messages")).toEqual([]);
  expect(ok(await admin.from("tasks").select("title").eq("client_id", c.id), "read the tasks")).toEqual([
    { title: "Email not sent: the message breaks the funding copy rules. Contact them another way." },
  ]);
  expect((await history((await runOf(workflowId)).id)).some((e) => e.kind === "step_failed" && e.reason_code === "CLIENT_COPY_CLAIM")).toBe(true);
});
