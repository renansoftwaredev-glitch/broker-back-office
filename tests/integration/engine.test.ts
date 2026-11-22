// The engine end to end against the local Supabase (Task 9): runEngine claims due runs and walks them through the step functions of
// Task 7. Each test makes its own client(s) of the fixture agency, publishes workflows as the service role, and moves time with `now`
// (the steps' clock) while making waiting runs due in the database (the claim's clock is the database's).
import type Anthropic from "@anthropic-ai/sdk";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { z } from "zod";
import { ACTIONS } from "@/lib/automation/catalog";
import type { WorkflowDefinition, WorkflowNode, WorkflowTrigger } from "@/lib/automation/definition";
import { ProviderError } from "@/lib/automation/errors";
import { EXECUTORS } from "@/lib/automation/executors";
import { defineAction } from "@/lib/automation/registry";
import { splitPath, splitSeed } from "@/lib/automation/split";
import type { SafePost } from "@/lib/automation/net";
import type { Json, TablesInsert } from "@/lib/database.types";
import { addDays, localDate } from "@/lib/time";
import { asOwnAgency, Fixture, localAdmin, type Member, ok } from "./db";
import { fakeEmail, fakeSms, publishVersion, publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;
let owner: Member;

const MINUTE = 60_000;
const later = (minutes: number) => () => Date.now() + minutes * MINUTE;

const created: WorkflowTrigger = { id: "t_created1", kind: "contact.created", params: {} };
function flow(triggers: WorkflowTrigger[], nodes: WorkflowNode[], extra: { settings?: Partial<WorkflowDefinition["settings"]>; goals?: WorkflowDefinition["goals"] } = {}): WorkflowDefinition {
  return {
    schema: 1,
    triggers,
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false, ...extra.settings },
    goals: extra.goals ?? [],
    nodes,
  };
}
const tag = (id: string, value: string): WorkflowNode => ({ id, type: "action", kind: "add_tag", params: { tag: value } });
const pause = (id: string, minutes: number): WorkflowNode => ({ id, type: "wait", wait: { kind: "duration", minutes }, max_days: 90 });
const email = (id: string, body: string, extra: Partial<Extract<WorkflowNode, { type: "action" }>> = {}): WorkflowNode => ({
  id,
  type: "action",
  kind: "send_email",
  params: { subject: "Your request", body },
  purpose: "transactional",
  ...extra,
});

async function client(name: string, values: Partial<TablesInsert<"clients">> = {}) {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name, ...values }).select("id, name").single(), "make a client");
}
async function contact(clientId: number, values: Partial<TablesInsert<"contacts">> = {}): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", ...values }).select("id").single(), "make a contact").id;
}
const contactRow = async (id: number) => ok(await admin.from("contacts").select("tags").eq("id", id).single(), "read a contact");
async function runOf(workflowId: number, contactId?: number) {
  const query = admin.from("enrollments").select("*").eq("workflow_id", workflowId);
  return ok(await (contactId === undefined ? query : query.eq("contact_id", contactId)).single(), "read a run");
}
async function history(runId: number) {
  return ok(await admin.from("enrollment_events").select("kind, reason_code, detail, node_id").eq("enrollment_id", runId).order("id"), "read the history");
}
// Time passes for a run: its wake-up time, and its wait's own time if it waits, are now in the past. The claim and a waking wait read
// the database's clock (M7), so moving `now` alone does not end a wait.
async function makeDue(runId: number) {
  const past = new Date(Date.now() - 1_000).toISOString();
  const { wait } = ok(await admin.from("enrollments").select("wait").eq("id", runId).single(), "read a run");
  const moved = { ...(wait as Record<string, Json>) };
  for (const key of ["until", "timeout_at"]) if (key in moved) moved[key] = past;
  ok(await admin.from("enrollments").update({ next_run_at: past, wait: moved }).eq("id", runId).select("id"), "make a run due");
}
// A crash after a send's provider call: the step run is still 'started', the message 'sending', the run back at the send with its lease
// gone. Returns the message id.
async function crashAfterSend(runId: number, nodeId: string): Promise<number> {
  const step = ok(await admin.from("step_runs").select("id, visit_no, message_id").eq("enrollment_id", runId).eq("node_id", nodeId).single(), "read the step");
  ok(await admin.from("step_runs").update({ status: "started", provider_ref: null }).eq("id", step.id).select("id"), "undo the record");
  ok(await admin.from("messages").update({ status: "sending", provider_id: null, sent_at: null }).eq("id", step.message_id!).select("id"), "undo the message");
  const past = new Date(Date.now() - 1_000).toISOString();
  ok(await admin.from("enrollments").update({ node_id: nodeId, visit_no: step.visit_no, wait: {}, next_run_at: past, locked_until: past }).eq("id", runId).select("id"), "rewind the run");
  return step.message_id!;
}
async function count(table: "step_runs" | "tasks" | "enrollments" | "messages", match: Record<string, Json>) {
  const { count: n, error } = await admin.from(table as "tasks").select("id", { count: "exact", head: true }).match(match);
  if (error) throw new Error(`could not count ${table}: ${error.code}`);
  return n ?? 0;
}
// For a function that returns nothing.
const done = (result: { error: { code?: string } | null }, what: string) => {
  if (result.error) throw new Error(`could not ${what}: ${result.error.code}`);
};
const emailSettings = async (clientId: number) => ok(await admin.from("messaging_settings").insert({ client_id: clientId, email_provider: "gmail" }).select("client_id"), "set the email provider");

// A zone where it is 12:00–18:59 now, so a text's quiet window (09:00–20:00, Sundays from 12:00) is open whenever the test runs. No two
// neighbours in the list are more than 3 hours apart, so one of them is always in that 7-hour span.
const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
function openZone(): string {
  const hour = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const zone = ZONES.find((z) => hour(z) >= 12 && hour(z) <= 18);
  if (!zone) throw new Error("no zone is between 12:00 and 18:59 now");
  return zone;
}

// A funding client (status-only, F rule 14) with a deal pipeline of its own; or a credit-repair one, the other status-only pack.
async function fundingClient(name: string, pack: "funding" | "credit-repair" = "funding") {
  const c = await client(name, { pack_key: pack });
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c.id, key: "business_funding", name: "Business funding", position: 0 }).select("id").single(), "make a pipeline");
  const stages = ok(
    await admin
      .from("pipeline_stages")
      .insert([
        { client_id: c.id, pipeline_id: pipeline.id, key: "applied", name: "Applied", kind: "open", position: 0 },
        { client_id: c.id, pipeline_id: pipeline.id, key: "funded", name: "Funded", kind: "won", position: 1 },
      ])
      .select("id, key"),
    "make the stages",
  );
  return { ...c, pipelineId: pipeline.id, openStage: stages.find((s) => s.key === "applied")!.id };
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  // Events left by earlier runs or the demo seed would fill the first ticks' matching (50 a tick): match them now, once.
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

test("a contact-created workflow tags the contact and completes", async () => {
  const c = await client("Tags");
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [tag("n_tag0001", "new_lead")]));
  const contactId = await contact(c.id);
  await tick();
  expect((await contactRow(contactId)).tags).toContain("new_lead");
  expect((await runOf(workflowId)).status).toBe("completed");
});

test("a lead behind 60 events that start nothing is answered in the same tick (speed to lead)", async () => {
  const c = await client("Backlog lead");
  // 60 contact.created events queued before the workflow is switched on: they start nothing (EN39), and fill more than one batch
  const backlog = Array.from({ length: 60 }, (_, i) => ({ client_id: c.id, first_name: `Old${i + 1}` }));
  ok(await admin.from("contacts").insert(backlog).select("id"), "make the backlog");
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [tag("n_tag0001", "new_lead")]));
  const lead = await contact(c.id);
  expect(await tick()).toMatchObject({ events: 1, started: 1 });
  expect((await contactRow(lead)).tags).toEqual(["new_lead"]);
  expect((await runOf(workflowId, lead)).status).toBe("completed");
});

test("two ticks at once run each step once", async () => {
  const c = await client("Twice");
  await publishWorkflow(fx, c, flow([created], [tag("n_tag0001", "lead"), { id: "n_task0001", type: "action", kind: "create_task", params: { title: "Call them" } }]));
  ok(await admin.from("contacts").insert(Array.from({ length: 20 }, (_, i) => ({ client_id: c.id, first_name: `Pat${i}` }))).select("id"), "make contacts");
  await Promise.all([tick(), tick()]);
  expect(await count("step_runs", { client_id: c.id, status: "done" })).toBe(40);
  expect(await count("tasks", { client_id: c.id, title: "Call them" })).toBe(20);
});

test("a crash between send and record leaves unknown and no resend", async () => {
  const c = await client("Crash");
  await emailSettings(c.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [email("n_mail01", "Thanks, {{contact.first_name}}."), pause("n_after1", 60)]));
  await contact(c.id, { email: "ana@example.test" });
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toEqual([{ to: "ana@example.test", subject: "Your request", body: "Thanks, Ana." }]);

  const messageId = await crashAfterSend((await runOf(workflowId)).id, "n_mail01");

  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(1);
  const message = ok(await admin.from("messages").select("status").eq("id", messageId).single(), "read the message");
  expect(message.status).toBe("unknown");
  const after = await runOf(workflowId);
  expect(after.node_id).toBe("n_after1"); // the run continued
  expect(after.status).toBe("active");
});

test("the retry ladder ends in a dead letter, and a retry resumes it", async () => {
  // A webhook-like step (Task 12 brings the real one): delivery same_id_resend, the post's status decides.
  const post = { answer: 503, ids: [] as string[] };
  const fakePost: SafePost = async (_url, _body, headers) => {
    post.ids.push(headers["webhook-id"] ?? "");
    return { status: post.answer };
  };
  ACTIONS.push(
    defineAction({
      kind: "test_hook",
      connector: "webhooks",
      group: "Hand-off",
      label: "Post a test hook",
      params: z.strictObject({}),
      delivery: "same_id_resend",
      defaultOnFail: "stop",
      fields: [],
      describe: () => "Post a test hook",
    }),
  );
  EXECUTORS.test_hook = async (ctx, _node, key) => {
    const { status } = await ctx.post("https://hooks.example.test/in", "{}", { "webhook-id": key });
    if (status >= 300) throw new ProviderError(`WEBHOOK_HTTP_${status}`, status, true, null);
    return { status: "done" };
  };
  try {
    const c = await client("Ladder");
    const { workflowId } = await publishWorkflow(fx, c, flow([created], [{ id: "n_hook0001", type: "action", kind: "test_hook", params: {} }]));
    await contact(c.id);
    const deps = { post: fakePost, random: () => 0 };
    await tick(deps);
    for (let i = 0; i < 6; i++) {
      await makeDue((await runOf(workflowId)).id);
      await tick(deps);
    }
    const run = await runOf(workflowId);
    expect(run.status).toBe("failed");
    expect(run.error_code).toBe("WEBHOOK_HTTP_503");
    const holds = (await history(run.id)).filter((e) => e.kind === "held");
    expect(holds).toHaveLength(6);
    expect(holds.every((e) => e.reason_code === "TRANSIENT")).toBe(true);
    expect(post.ids).toHaveLength(7);
    expect(new Set(post.ids).size).toBe(1); // the same step key on every attempt: the receiver can drop a repeat

    expect(ok(await owner.client.rpc("enrollment_retry", { p_ids: [run.id] }), "retry the run")).toBe(1);
    post.answer = 200;
    await tick(deps);
    expect((await runOf(workflowId)).status).toBe("completed");
  } finally {
    ACTIONS.splice(ACTIONS.findIndex((a) => a.kind === "test_hook"), 1);
    delete EXECUTORS.test_hook;
  }
});

test("a tag workflow that feeds itself pauses with a notice and stays on", async () => {
  const c = await client("Loop");
  // the wait keeps the run in flight when its own tag event is matched (a run that has already ended gets a "blocked" line instead)
  const { workflowId } = await publishWorkflow(
    fx,
    c,
    flow([{ id: "t_vipadded", kind: "contact.tag_added", params: { tag: "vip" } }], [{ id: "n_untag01", type: "action", kind: "remove_tag", params: { tag: "vip" } }, tag("n_tag0001", "vip"), pause("n_wait01", 60)]),
  );
  const contactId = await contact(c.id);
  ok(await admin.from("contacts").update({ tags: ["vip"] }).eq("id", contactId).select("id"), "tag the contact");
  await tick();
  const run = await runOf(workflowId);
  expect(run.status + ":" + run.error_code).toBe("paused:SELF_TRIGGER");
  expect((await history(run.id)).some((e) => e.kind === "paused" && e.reason_code === "SELF_TRIGGER")).toBe(true);
  expect(ok(await admin.from("workflows").select("enabled").eq("id", workflowId).single(), "read the workflow").enabled).toBe(true);
  expect(await count("enrollments", { workflow_id: workflowId })).toBe(1);
});

test("a person's Retry on a run stopped after its send went out sends nothing again (EN46)", async () => {
  const c = await client("Retry after send");
  await emailSettings(c.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [email("n_mail01", "Thanks, {{contact.first_name}}."), tag("n_tag0001", "after")]));
  const contactId = await contact(c.id, { email: "ana@example.test" });
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(1);
  // the run as a pause during the send left it (before EN46 the matcher paused a leased run): at the send, whose step run is done
  const run = await runOf(workflowId);
  const step = ok(await admin.from("step_runs").select("visit_no").eq("enrollment_id", run.id).eq("node_id", "n_mail01").single(), "read the step");
  ok(
    await admin
      .from("enrollments")
      .update({ status: "paused", error_code: "SELF_TRIGGER", node_id: "n_mail01", visit_no: step.visit_no, ended_at: null, locked_until: null })
      .eq("id", run.id)
      .select("id"),
    "rewind the run",
  );
  ok(await admin.from("contacts").update({ tags: [] }).eq("id", contactId).select("id"), "clear the tag");

  expect(ok(await owner.client.rpc("enrollment_retry", { p_ids: [run.id] }), "retry the run")).toBe(1);
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(1);
  expect(await count("messages", { enrollment_id: run.id })).toBe(1);
  expect((await runOf(workflowId)).status).toBe("completed");
  expect((await contactRow(contactId)).tags).toEqual(["after"]); // the run moved past the send and went on
});

test("version pinning: a run on v1 finishes on v1 after v2 is published", async () => {
  const c = await client("Pinned");
  const { workflowId, versionId } = await publishWorkflow(fx, c, flow([created], [pause("n_wait01", 60), tag("n_tag0001", "v1")]));
  const contactId = await contact(c.id);
  await tick();
  await publishVersion(fx, c, workflowId, flow([created], [pause("n_wait01", 60), tag("n_tag0001", "v2")]), 2);
  await makeDue((await runOf(workflowId)).id);
  await tick({ now: later(61) });
  const run = await runOf(workflowId);
  expect(run.status).toBe("completed");
  expect(run.version_id).toBe(versionId);
  expect((await contactRow(contactId)).tags).toEqual(["v1"]);
});

test("moving runs to v2 continues at the same node id", async () => {
  const c = await client("Moved");
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [pause("n_wait01", 60), tag("n_tag0001", "v1")]));
  const contactId = await contact(c.id);
  await tick();
  const v2 = await publishVersion(fx, c, workflowId, flow([created], [pause("n_wait01", 60), tag("n_tag0001", "v2")]), 2);
  expect(ok(await owner.client.rpc("workflow_move_runs", { p_workflow_id: workflowId, p_apply: true }), "move the runs")).toBe(1);
  const moved = await runOf(workflowId);
  expect([moved.version_id, moved.node_id]).toEqual([v2, "n_wait01"]);
  await makeDue(moved.id);
  await tick({ now: later(61) });
  expect((await runOf(workflowId)).status).toBe("completed");
  expect((await contactRow(contactId)).tags).toEqual(["v2"]);
});

test("an invalid connection holds steps; reconnecting resumes them", async () => {
  const c = await client("Reconnect");
  await emailSettings(c.id);
  // Gmail sends through the client's Google connection (needs.ts connectionProviders): the hold names that connection (Task 20)
  ok(await admin.from("connections").insert({ client_id: c.id, provider: "google", status: "connected" }).select("id"), "connect Google");
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [email("n_mail01", "Thanks for your request.")]));
  await contact(c.id, { email: "ana@example.test" });
  const mail = fakeEmail();
  let revoked = true;
  const sender = { send: async (input: Parameters<typeof mail.sender.send>[0]) => (revoked ? Promise.reject(new ProviderError("GMAIL_HTTP_401", 401, true, null)) : mail.sender.send(input)) };

  await tick({ providers: { email: sender } });
  const held = await runOf(workflowId);
  expect([held.status, held.error_code, (held.wait as { provider?: string }).provider]).toEqual(["active", "CONNECTION_INVALID", "google"]);
  // Gmail refusing the token takes Gmail's permission away and leaves the connection on, so Calendar goes on (carry 8b, Task 22)
  expect(ok(await admin.from("connections").select("status, last_error_code").eq("client_id", c.id).single(), "read the connection")).toEqual({ status: "connected", last_error_code: "GMAIL_HTTP_401" });
  expect(mail.sent).toHaveLength(0);

  revoked = false;
  ok(await admin.from("connections").update({ status: "connected", last_error_code: null }).eq("client_id", c.id).select("id"), "reconnect");
  expect(ok(await admin.rpc("engine_connection_restored", { p_client_id: c.id, p_provider: "google" }), "wake the held runs")).toBe(1);
  await tick({ providers: { email: sender } });
  expect(mail.sent).toHaveLength(1);
  expect((await runOf(workflowId)).status).toBe("completed");
  const messages = ok(await admin.from("messages").select("status, error_code").eq("client_id", c.id).order("id"), "read the messages");
  expect(messages).toEqual([{ status: "failed", error_code: "CONNECTION_INVALID" }, { status: "sent", error_code: null }]);
});

test("a closed-day hold, then the send", async () => {
  const zone = "America/Chicago";
  const c = await client("Closed", { timezone: zone });
  await emailSettings(c.id);
  // C306: calendar days from today's local date, never "now less 24 hours": on a 25-hour day (the autumn clock change) that is still today
  const today = localDate(new Date(), zone);
  const day = (offset: number) => addDays(today, offset);
  const closed = ok(await admin.from("client_closed_days").insert({ client_id: c.id, label: "Holiday", starts_on: day(0), ends_on: day(0) }).select("id").single(), "close today");
  const send = await publishWorkflow(fx, c, flow([created], [email("n_mail01", "Thanks for your request.")]));
  // a workflow that pauses every step on closed days, not only its messages (settings.pause_on_closed_days)
  const paused = await publishWorkflow(fx, c, flow([created], [tag("n_tag0001", "seen")], { settings: { pause_on_closed_days: true } }));
  const contactId = await contact(c.id, { email: "ana@example.test" });
  const mail = fakeEmail();

  await tick({ providers: { email: mail.sender } });
  const midnight = ok(await admin.rpc("engine_closed_until", { p_client_id: c.id, p_at: new Date().toISOString() }), "read the closed day");
  for (const { workflowId } of [send, paused]) {
    const run = await runOf(workflowId);
    expect([run.status, run.error_code]).toEqual(["active", "CLOSED_DAY"]);
    expect(Date.parse(run.next_run_at!)).toBe(Date.parse(midnight)); // local midnight in Chicago
  }
  expect(mail.sent).toHaveLength(0);
  expect((await contactRow(contactId)).tags).toEqual([]);

  // the day passes
  ok(await admin.from("client_closed_days").update({ starts_on: day(-1), ends_on: day(-1) }).eq("id", closed.id).select("id"), "move the closed day");
  for (const { workflowId } of [send, paused]) await makeDue((await runOf(workflowId)).id);
  await tick({ providers: { email: mail.sender } });
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(1);
  expect((await contactRow(contactId)).tags).toEqual(["seen"]);
  expect((await runOf(send.workflowId)).status).toBe("completed");
});

test("a wait for an event times out into its timeout path; the event pulls it forward instead", async () => {
  const c = await client("Event wait");
  const { workflowId } = await publishWorkflow(
    fx,
    c,
    flow(
      [created],
      [
        { id: "n_wait01", type: "wait", wait: { kind: "event", event: "link.clicked", timeout_minutes: 60, on_timeout: [tag("n_late0001", "timed_out")] }, max_days: 1 },
        tag("n_tag0001", "after"),
      ],
    ),
  );
  const quiet = await contact(c.id, { first_name: "Quiet" });
  const clicker = await contact(c.id, { first_name: "Clicker" });
  await tick();
  expect((await runOf(workflowId, quiet)).wait).toMatchObject({ event: "link.clicked" });

  ok(
    await admin.rpc("engine_event_add", {
      p_client_id: c.id,
      p_kind: "link.clicked",
      p_source: "test",
      p_external_id: randomUUID(),
      p_subject_type: "contact",
      p_subject_id: clicker,
      p_contact_id: clicker,
      p_payload: {},
    }),
    "add the click",
  );
  await tick();
  expect((await contactRow(clicker)).tags).toEqual(["after"]);
  expect((await runOf(workflowId, clicker)).status).toBe("completed");
  expect((await runOf(workflowId, quiet)).node_id).toBe("n_wait01"); // still waiting

  await makeDue((await runOf(workflowId, quiet)).id);
  await tick({ now: later(61) });
  expect((await contactRow(quiet)).tags).toEqual(["timed_out", "after"]);
  expect((await runOf(workflowId, quiet)).status).toBe("completed");
});

test("go_to past its max takes the next node", async () => {
  const c = await client("Loop back");
  const { workflowId } = await publishWorkflow(
    fx,
    c,
    flow([created], [tag("n_target1", "loop"), { id: "n_goto01", type: "go_to", target: "n_target1", max: 2 }, tag("n_last001", "done")]),
  );
  const contactId = await contact(c.id);
  await tick();
  const run = await runOf(workflowId);
  expect(run.status).toBe("completed");
  expect(run.goto_counts).toEqual({ n_goto01: 2 });
  // once on the way in, then once for each of the 2 jumps back
  expect(await count("step_runs", { enrollment_id: run.id, node_id: "n_target1" })).toBe(3);
  expect((await contactRow(contactId)).tags).toEqual(["loop", "done"]);
});

test("a workflow switched off pauses its runs; switched on, they continue", async () => {
  const c = await client("Switch");
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [pause("n_wait01", 60), tag("n_tag0001", "after")]));
  const contactId = await contact(c.id);
  await tick();
  done(await owner.client.rpc("workflow_set_enabled", { p_workflow_id: workflowId, p_enabled: false }), "switch it off");
  const off = await runOf(workflowId);
  expect([off.status, off.error_code]).toEqual(["paused", "WORKFLOW_OFF"]);
  await makeDue(off.id);
  await tick({ now: later(61) });
  expect((await runOf(workflowId)).status).toBe("paused");
  expect((await contactRow(contactId)).tags).toEqual([]);

  done(await owner.client.rpc("workflow_set_enabled", { p_workflow_id: workflowId, p_enabled: true }), "switch it on");
  await tick({ now: later(61) });
  expect((await runOf(workflowId)).status).toBe("completed");
  expect((await contactRow(contactId)).tags).toEqual(["after"]);
});

test("a client paused mid-run resumes at the same node", async () => {
  const c = await client("Paused client");
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [pause("n_wait01", 60), tag("n_tag0001", "after")]));
  const contactId = await contact(c.id);
  await tick();
  const waiting = await runOf(workflowId);
  expect(waiting.node_id).toBe("n_wait01");
  ok(await admin.from("messaging_settings").insert({ client_id: c.id, paused_reason: "Paused for the test" }).select("client_id"), "pause the client");
  await makeDue(waiting.id);
  await tick({ now: later(61) });
  await tick({ now: later(61) });
  const still = await runOf(workflowId);
  expect([still.status, still.node_id, still.visit_no]).toEqual(["active", "n_wait01", waiting.visit_no]); // nothing ran
  expect((await contactRow(contactId)).tags).toEqual([]);

  ok(await admin.from("messaging_settings").update({ paused_reason: null }).eq("client_id", c.id).select("client_id"), "resume the client");
  await tick({ now: later(61) });
  expect((await runOf(workflowId)).status).toBe("completed");
  expect((await contactRow(contactId)).tags).toEqual(["after"]);
});

test("a step with a missing placeholder fails permanently into its on_fail task", async () => {
  const c = await client("No booking link"); // no booking_url
  await emailSettings(c.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [email("n_mail01", "Book here: {{business.booking_link}}"), tag("n_tag0001", "after")]));
  const contactId = await contact(c.id, { email: "ana@example.test" });
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(0);
  expect(await count("messages", { client_id: c.id })).toBe(0);
  const tasks = ok(await admin.from("tasks").select("title, contact_id").eq("client_id", c.id), "read the tasks");
  expect(tasks).toEqual([{ title: "Email not sent: a value in the message is empty (business.booking_link). Contact them another way.", contact_id: contactId }]);
  const run = await runOf(workflowId);
  expect(run.status).toBe("completed"); // the task, then the next step
  expect((await history(run.id)).find((e) => e.kind === "step_failed")).toMatchObject({ reason_code: "MISSING_VALUE", detail: { key: "business.booking_link" }, node_id: "n_mail01" });
});

test("a refused effect fails into on_fail with its code", async () => {
  const c = await fundingClient("Refused");
  const { workflowId } = await publishWorkflow(
    fx,
    c,
    flow(
      [{ id: "t_entered1", kind: "opportunity.stage_entered", params: { pipeline_key: "business_funding" } }],
      [{ id: "n_move0001", type: "action", kind: "move_stage", params: { pipeline_key: "business_funding", stage_key: "funded" }, on_fail: { mode: "task" } }],
      { settings: { subject: "opportunity" } },
    ),
  );
  const contactId = await contact(c.id);
  const deal = ok(
    await admin.from("opportunities").insert({ client_id: c.id, pipeline_id: c.pipelineId, stage_id: c.openStage, contact_id: contactId, name: "Line of credit" }).select("id").single(),
    "make a deal",
  );
  await tick();
  expect(ok(await admin.from("opportunities").select("stage_id, status").eq("id", deal.id).single(), "read the deal")).toEqual({ stage_id: c.openStage, status: "open" });
  const tasks = ok(await admin.from("tasks").select("title, opportunity_id").eq("client_id", c.id), "read the tasks");
  expect(tasks).toEqual([{ title: 'Step "Move the deal to a stage" did not run: funding deals are closed with Mark funded.', opportunity_id: deal.id }]);
  const run = await runOf(workflowId);
  expect(run.status).toBe("completed");
  expect((await history(run.id)).some((e) => e.kind === "step_failed" && e.reason_code === "CR024")).toBe(true);
});

// A pipeline with one open stage that carries a checklist, and an opportunity workflow that starts when a deal enters it.
async function dealFlow(clientId: number, pipelineKey: string, stageKey: string, checklist: Json, nodes: WorkflowNode[], withContact = true) {
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: pipelineKey, name: "Pipeline", position: 0 }).select("id").single(), "make a pipeline");
  const stage = ok(
    await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline.id, key: stageKey, name: "Stage", kind: "open", position: 0, checklist }).select("id").single(),
    "make a stage",
  );
  const { workflowId } = await publishWorkflow(fx, { id: clientId }, flow([{ id: "t_entered1", kind: "opportunity.stage_entered", params: { pipeline_key: pipelineKey } }], nodes, { settings: { subject: "opportunity" } }));
  const contactId = withContact ? await contact(clientId) : null;
  const deal = ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline.id, stage_id: stage.id, contact_id: contactId, name: "Kitchen" }).select("id").single(), "make a deal");
  return { workflowId, dealId: deal.id };
}

test("record steps: a field in its stored form, the stage's checklist and a note; an unknown field fails", async () => {
  const c = await client("Records", { timezone: "America/Chicago" });
  ok(await admin.from("field_definitions").insert({ client_id: c.id, object: "opportunity", key: "budget", label: "Budget", type: "money", position: 0 }).select("id"), "define a field");
  const { workflowId, dealId } = await dealFlow(c.id, "sales", "new", [{ title: "Call the lead", due_in_days: 1 }], [
    { id: "n_field001", type: "action", kind: "set_field", params: { object: "opportunity", key: "budget", value: "1250.50" } },
    { id: "n_list0001", type: "action", kind: "add_stage_checklist", params: {} },
    { id: "n_note0001", type: "action", kind: "add_note", params: { text: "Started for {{contact.first_name}}" } },
    { id: "n_field002", type: "action", kind: "set_field", params: { object: "opportunity", key: "nope", value: "x" }, on_fail: { mode: "continue" } },
  ]);
  await tick();
  expect(ok(await admin.from("opportunities").select("custom").eq("id", dealId).single(), "read the deal").custom).toEqual({ budget: 125050 }); // money in cents
  const tasks = ok(await admin.from("tasks").select("title, checklist_item, opportunity_id, due_at").eq("client_id", c.id), "read the tasks");
  expect(tasks).toMatchObject([{ title: "Call the lead", checklist_item: 0, opportunity_id: dealId }]);
  expect(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "numeric", hourCycle: "h23" }).format(new Date(tasks[0]!.due_at!))).toBe("23:59");
  expect(ok(await admin.from("activities").select("body").eq("client_id", c.id).eq("type", "note"), "read the notes")).toEqual([{ body: { text: "Started for Ana" } }]);
  const run = await runOf(workflowId);
  expect(run.status).toBe("completed");
  expect((await history(run.id)).find((e) => e.kind === "step_failed")).toMatchObject({ reason_code: "FIELD_UNKNOWN", node_id: "n_field002" });
});

// Task 79: the hourly sweep finds a deal that has sat in its stage past the days, and the matcher starts the workflow for that deal.
test("a stale deal starts the follow-up workflow with the deal as its subject", async () => {
  const c = await client("Stale deals");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c.id, key: "sales", name: "Sales", position: 0 }).select("id").single(), "make a pipeline");
  const quote = ok(
    await admin.from("pipeline_stages").insert({ client_id: c.id, pipeline_id: pipeline.id, key: "quote_sent", name: "Quote sent", kind: "open", position: 0 }).select("id").single(),
    "make a stage",
  );
  const stale: WorkflowTrigger = { id: "t_stale001", kind: "opportunity.stale", params: { days: 14, pipeline_key: "sales", stage_key: "quote_sent" } };
  const nodes: WorkflowNode[] = [{ id: "n_task0001", type: "action", kind: "create_task", params: { title: "Follow up on the quote" } }, tag("n_tag00001", "quote_nudged")];
  const { workflowId } = await publishWorkflow(fx, c, flow([stale], nodes, { settings: { subject: "opportunity" } }));
  const contactId = await contact(c.id);
  const [old, fresh] = ok(
    await admin
      .from("opportunities")
      .insert([
        { client_id: c.id, pipeline_id: pipeline.id, stage_id: quote.id, contact_id: contactId, name: "Kitchen" },
        { client_id: c.id, pipeline_id: pipeline.id, stage_id: quote.id, contact_id: contactId, name: "Bathroom" },
      ])
      .select("id")
      .order("id"),
    "make the deals",
  );
  fx.ageDeal(old!.id, 15);
  fx.ageDeal(fresh!.id, 13);

  // this client's events, not the sweep's count: the scheduled sweep (:35) or another client's stale workflow may run in between (review M6)
  fx.staleSweep();
  expect(fx.automationEvents(c, "opportunity.stale")).toBe(1);
  await tick();
  const run = await runOf(workflowId);
  expect(run).toMatchObject({ subject_type: "opportunity", subject_id: old!.id, contact_id: contactId, trigger_id: "t_stale001", status: "completed" });
  expect(ok(await admin.from("tasks").select("title, opportunity_id").eq("client_id", c.id), "read the tasks")).toEqual([{ title: "Follow up on the quote", opportunity_id: old!.id }]);
  expect((await contactRow(contactId)).tags).toContain("quote_nudged");

  // once per stage visit: the next hourly check adds nothing, so the deal is not nudged again
  fx.staleSweep();
  expect(fx.automationEvents(c, "opportunity.stale")).toBe(1);
  await tick();
  expect(await count("enrollments", { workflow_id: workflowId })).toBe(1);
});

test("a funding deal's Tier 2 checklist waits for verified tradelines", async () => {
  const c = await client("Tier 2", { pack_key: "funding" });
  await dealFlow(c.id, "business_credit", "tier_2", [{ title: "Apply for a Tier 2 card", due_in_days: 2 }], [
    { id: "n_list0001", type: "action", kind: "add_stage_checklist", params: {}, on_fail: { mode: "task" } },
  ]);
  await tick();
  expect(ok(await admin.from("tasks").select("title").eq("client_id", c.id), "read the tasks")).toEqual([
    { title: "Step \"Add the stage's checklist\" did not run: the Tier 2 checklist opens after enough verified tradelines." },
  ]);
});

// Task F1-1 (funding spec §10): a funding client's workflow texts never go by text (below), so the copy rule (the step's own text, never
// the rendered one) is shown on the other status-only pack, whose texts are as before
test("a contact named Claude still gets a status-only client's status message", async () => {
  const c = await fundingClient("Northwind Credit", "credit-repair");
  ok(await admin.from("messaging_settings").insert({ client_id: c.id, sms_provider: "ghl", a2p_status: "approved", a2p_provider: "ghl" }).select("client_id"), "text through GHL");
  const { workflowId } = await publishWorkflow(
    fx,
    c,
    flow([created], [{ id: "n_text0001", type: "action", kind: "send_sms", params: { body: "Hi {{contact.first_name}}, your file moved to the next step." }, purpose: "transactional", content_class: "status" }]),
  );
  const contactId = await contact(c.id, { first_name: "Claude", phone: "+12125550188", timezone: openZone() });
  ok(await admin.from("consents").insert({ client_id: c.id, contact_id: contactId, channel: "sms", purpose: "transactional", status: "granted", source: "test" }).select("id"), "record consent");
  ok(await admin.from("opportunities").insert({ client_id: c.id, pipeline_id: c.pipelineId, stage_id: c.openStage, contact_id: contactId, name: "Line of credit" }).select("id"), "make a deal");
  const sms = fakeSms();
  await tick({ providers: { sms: sms.sender } });
  // the step's own text is clean; the rendered text holds "Claude" and still goes, to the number the gate checked, as a first text
  const body = "Northwind Credit: Hi Claude, your file moved to the next step. Reply STOP to opt out.";
  expect(sms.sent).toEqual([{ to: "+12125550188", body }]);
  expect(ok(await admin.from("messages").select("status, body, channel").eq("client_id", c.id).single(), "read the message")).toEqual({ status: "sent", body, channel: "sms" });
  expect((await runOf(workflowId)).status).toBe("completed");
});

// Task F1-1 (funding spec §10): a funding client's texts are status updates and appointment reminders from their client-message templates
// only; a workflow's status text, consent and all, goes by its email instead (FUNDING_TEXT_NOT_ALLOWED), without a footer while the broker
// profile has no address
test("a funding workflow's status text goes by its email instead", async () => {
  const c = await fundingClient("Northwind Funding");
  ok(await admin.from("messaging_settings").insert({ client_id: c.id, sms_provider: "ghl", a2p_status: "approved", a2p_provider: "ghl", email_provider: "gmail" }).select("client_id"), "text through GHL");
  const { workflowId } = await publishWorkflow(
    fx,
    c,
    flow([created], [{
      id: "n_text0001", type: "action", kind: "send_sms", purpose: "transactional", content_class: "status",
      params: { body: "Hi {{contact.first_name}}, your file moved to the next step.", email_fallback: { subject: "Your file", body: "Hi {{contact.first_name}}, your file moved to the next step." } },
    }]),
  );
  const contactId = await contact(c.id, { first_name: "Dana", phone: "+12125550189", email: "dana@example.test", timezone: openZone() });
  ok(await admin.from("consents").insert({ client_id: c.id, contact_id: contactId, channel: "sms", purpose: "transactional", status: "granted", source: "test" }).select("id"), "record consent");
  ok(await admin.from("opportunities").insert({ client_id: c.id, pipeline_id: c.pipelineId, stage_id: c.openStage, contact_id: contactId, name: "Line of credit" }).select("id"), "make a deal");
  const [sms, mail] = [fakeSms(), fakeEmail()];
  await tick({ providers: { sms: sms.sender, email: mail.sender } });
  expect(sms.sent).toEqual([]);
  expect(mail.sent).toEqual([{ to: "dana@example.test", subject: "Your file", body: "Hi Dana, your file moved to the next step." }]);
  expect(ok(await admin.from("enrollment_events").select("kind, reason_code").eq("enrollment_id", (await runOf(workflowId)).id).eq("kind", "blocked"), "read the run log"))
    .toEqual([{ kind: "blocked", reason_code: "FUNDING_TEXT_NOT_ALLOWED" }]);
  expect((await runOf(workflowId)).status).toBe("completed");
});

// Task F2-P (Ruling EN970): our own agency's funding client's workflow texts its own words to a contact with a deal and text consent; one that
// reads as an offer goes by its email instead (FUNDING_TEXT_OFFER). Its AI step runs with no add-on, on the last text with the birth date
// taken out
test("our own funding client's workflow texts its own words through the offer check, and its AI step runs on stripped input", async () => {
  const restore = asOwnAgency(fx.agencyId);
  try {
    const c = await fundingClient("Our Funding");
    ok(await admin.from("messaging_settings").insert({ client_id: c.id, sms_provider: "ghl", a2p_status: "approved", a2p_provider: "ghl", email_provider: "gmail" }).select("client_id"), "text through GHL");
    const create = vi.fn(async (params: { model: string }) => ({ model: params.model, stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ label: "question" }) }], usage: { input_tokens: 10, output_tokens: 5 } }));
    const ai = { beta: { messages: { create } } } as unknown as Anthropic;
    const { workflowId } = await publishWorkflow(
      fx,
      c,
      flow([created], [
        { id: "n_sort0001", type: "action", kind: "ai_classify", params: { labels: "question, other", source: "message.last_inbound", tag: false } },
        { id: "n_text0001", type: "action", kind: "send_sms", purpose: "transactional", content_class: "status", params: { body: "Hi {{contact.first_name}}, we got your statements." } },
        {
          id: "n_text0002", type: "action", kind: "send_sms", purpose: "transactional", content_class: "status",
          params: { body: "Your offer is ready, call us.", email_fallback: { subject: "Your file", body: "Please call us about your file." } },
        },
      ]),
    );
    const contactId = await contact(c.id, { first_name: "Dana", phone: "+12125550187", email: "dana@example.test", timezone: openZone() });
    ok(await admin.from("consents").insert({ client_id: c.id, contact_id: contactId, channel: "sms", purpose: "transactional", status: "granted", source: "test" }).select("id"), "record consent");
    ok(await admin.from("opportunities").insert({ client_id: c.id, pipeline_id: c.pipelineId, stage_id: c.openStage, contact_id: contactId, name: "Line of credit" }).select("id"), "make a deal");
    ok(await admin.from("messages").insert({ client_id: c.id, contact_id: contactId, channel: "sms", direction: "in", status: "received", body: "Any news? DOB 01/15/1980" }).select("id"), "Dana's text");
    const [sms, mail] = [fakeSms(), fakeEmail()];
    await tick({ providers: { sms: sms.sender, email: mail.sender, ai } });
    expect(create).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(create.mock.calls[0]![0])).not.toContain("1980");
    expect(sms.sent).toEqual([{ to: "+12125550187", body: "Our Funding: Hi Dana, we got your statements. Reply STOP to opt out." }]);
    expect(mail.sent).toEqual([{ to: "dana@example.test", subject: "Your file", body: "Please call us about your file." }]);
    expect(ok(await admin.from("enrollment_events").select("kind, reason_code").eq("enrollment_id", (await runOf(workflowId)).id).eq("kind", "blocked"), "read the run log"))
      .toEqual([{ kind: "blocked", reason_code: "FUNDING_TEXT_OFFER" }]);
    expect((await runOf(workflowId)).status).toBe("completed");
  } finally {
    restore();
  }
});

test("a funding step whose own text names AI becomes a task and nothing is sent", async () => {
  const c = await fundingClient("Claims");
  await emailSettings(c.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [email("n_mail01", "Our AI reviewed your file, {{contact.first_name}}.", { on_fail: { mode: "continue" } })]));
  await contact(c.id, { email: "ana@example.test" });
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(0);
  expect(await count("messages", { client_id: c.id })).toBe(0);
  const tasks = ok(await admin.from("tasks").select("title").eq("client_id", c.id), "read the tasks");
  expect(tasks).toEqual([{ title: "Email not sent: the message breaks the funding copy rules. Contact them another way." }]); // a task even with on_fail continue
  const run = await runOf(workflowId);
  expect((await history(run.id)).some((e) => e.kind === "step_failed" && e.reason_code === "CLIENT_COPY_CLAIM")).toBe(true);
});

test("a gate block makes the default task, and an opt-out goes on without one", async () => {
  const c = await client("Blocked");
  await emailSettings(c.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [email("n_mail01", "Our spring offer.", { purpose: "marketing" }), tag("n_tag0001", "after")]));
  const noConsent = await contact(c.id, { first_name: "Nora", email: "nora@example.test" });
  const optedOut = await contact(c.id, { first_name: "Otto", email: "otto@example.test" });
  ok(await admin.from("consents").insert({ client_id: c.id, contact_id: optedOut, channel: "email", purpose: "marketing", status: "revoked", source: "test" }).select("id"), "record the opt-out");
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(0);
  const tasks = ok(await admin.from("tasks").select("title, contact_id").eq("client_id", c.id), "read the tasks");
  expect(tasks).toEqual([{ title: "Email not sent: no email consent. Contact them another way.", contact_id: noConsent }]);
  for (const contactId of [noConsent, optedOut]) {
    const run = await runOf(workflowId, contactId);
    expect(run.status).toBe("completed");
    expect((await contactRow(contactId)).tags).toEqual(["after"]);
  }
  expect((await history((await runOf(workflowId, optedOut)).id)).find((e) => e.kind === "blocked")?.reason_code).toBe("OPTED_OUT");
});

test("a marketing message naming payment terms becomes a task, even when on_fail says go on", async () => {
  const c = await client("Terms");
  await emailSettings(c.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [email("n_mail01", "Plans from $99/mo, {{contact.first_name}}.", { purpose: "marketing", on_fail: { mode: "continue" } })]));
  const contactId = await contact(c.id, { email: "ana@example.test" });
  ok(await admin.from("consents").insert({ client_id: c.id, contact_id: contactId, channel: "email", purpose: "marketing", status: "granted", source: "test" }).select("id"), "record consent");
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(0);
  expect(await count("messages", { client_id: c.id })).toBe(0);
  expect(ok(await admin.from("tasks").select("title").eq("client_id", c.id), "read the tasks")).toEqual([{ title: "Email not sent: a marketing message cannot name payment terms. Contact them another way." }]);
  expect((await runOf(workflowId)).status).toBe("completed");
});

test("a text the gate blocks goes out as the step's email fallback", async () => {
  const c = await client("Fallback");
  await emailSettings(c.id);
  await publishWorkflow(
    fx,
    c,
    flow([created], [{ id: "n_text0001", type: "action", kind: "send_sms", params: { body: "Your visit is set.", email_fallback: { subject: "Your visit", body: "Hi {{contact.first_name}}, your visit is set." } }, purpose: "transactional" }]),
  );
  await contact(c.id, { email: "ana@example.test", phone: "+12125550177" }); // no text consent
  const mail = fakeEmail();
  const text = fakeSms();
  await tick({ providers: { email: mail.sender, sms: text.sender } });
  expect(text.sent).toHaveLength(0);
  expect(mail.sent).toEqual([{ to: "ana@example.test", subject: "Your visit", body: "Hi Ana, your visit is set." }]);
  expect(ok(await admin.from("messages").select("channel, status").eq("client_id", c.id), "read the messages")).toEqual([{ channel: "email", status: "sent" }]);
});

test("branches follow the contact's fields", async () => {
  const c = await client("Branches");
  const { workflowId } = await publishWorkflow(
    fx,
    c,
    flow(
      [created],
      [
        { id: "n_if000001", type: "if_else", branches: [{ label: "VIP", when: { any: [{ all: [{ field: "contact.tags", op: "contains", value: "vip" }] }] }, nodes: [tag("n_vip00001", "got_vip")] }], else: [tag("n_else0001", "got_else")] },
        tag("n_after001", "after"),
      ],
    ),
  );
  const vip = await contact(c.id, { tags: ["vip"] });
  const other = await contact(c.id);
  await tick();
  expect((await contactRow(vip)).tags).toEqual(["vip", "got_vip", "after"]);
  expect((await contactRow(other)).tags).toEqual(["got_else", "after"]);
  expect((await history((await runOf(workflowId, vip)).id)).find((e) => e.kind === "branch")?.detail).toEqual({ branch: 0 });
  expect((await history((await runOf(workflowId, other)).id)).find((e) => e.kind === "branch")?.detail).toEqual({ branch: "else" });
});

test("a date already passed skips the next step; a wait past its limit ends the run", async () => {
  const c = await client("Dates");
  const passed = await publishWorkflow(
    fx,
    c,
    flow([created], [{ id: "n_wait01", type: "wait", wait: { kind: "until", at: "2020-01-01T09:00:00Z" }, max_days: 90, if_passed: "skip" }, tag("n_skip0001", "too_late"), tag("n_tag0001", "after")]),
  );
  const far = await publishWorkflow(fx, c, flow([created], [{ id: "n_wait02", type: "wait", wait: { kind: "duration", minutes: 10 * 1_440 }, max_days: 5 }, tag("n_tag0002", "never")]));
  const contactId = await contact(c.id);
  await tick();
  expect((await contactRow(contactId)).tags).toEqual(["after"]);
  expect((await history((await runOf(passed.workflowId)).id)).find((e) => e.kind === "skipped")).toMatchObject({ reason_code: "WAIT_PASSED", detail: { node_id: "n_skip0001" } });
  const ended = await runOf(far.workflowId);
  expect([ended.status, ended.error_code]).toEqual(["exited", "WAIT_MAX"]);
});

test("steps the engine cannot run yet, or a version it cannot read, fail closed", async () => {
  const c = await client("Not built");
  // an invoice's due date with no invoice to read (Task 24; the appointment's start is read since Task 22) ends the run
  const record = await publishWorkflow(fx, c, flow([created], [{ id: "n_wait01", type: "wait", wait: { kind: "record", field: "invoice.due_on", offset_minutes: -60 }, max_days: 90 }]));
  const unknownGoal = await publishWorkflow(fx, c, flow([created], [tag("n_tag0001", "x")], { goals: [{ on: "not.an.event", then: { exit: true } }] }));
  await contact(c.id);
  await tick();
  for (const [{ workflowId }, status, code] of [[record, "exited", "NO_INVOICE"], [unknownGoal, "failed", "INVALID_DEFINITION"]] as const) {
    const run = await runOf(workflowId);
    expect([run.status, run.error_code]).toEqual([status, code]);
  }
});

test("a person's Skip moves the run past its step, with one skipped line", async () => {
  const c = await client("Skip");
  // an email with no sender chosen fails, and this one stops the run (the approval step stood in here until Task 32 built it)
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [email("n_mail01", "Hi", { on_fail: { mode: "stop" } }), tag("n_tag0001", "after")]));
  const contactId = await contact(c.id);
  await tick();
  const failed = await runOf(workflowId);
  expect(failed.status).toBe("failed");
  expect(ok(await owner.client.rpc("enrollment_skip", { p_ids: [failed.id] }), "skip the step")).toBe(1);
  await tick();
  expect((await runOf(workflowId)).status).toBe("completed");
  expect((await contactRow(contactId)).tags).toEqual(["after"]);
  expect((await history(failed.id)).filter((e) => e.kind === "skipped")).toHaveLength(1); // the person's, written by Task 4 (EN27)
});

test("a goal ends the run or jumps to its step, and a reply stops a run that stops on reply", async () => {
  const c = await client("Goals");
  const nodes = [pause("n_wait01", 60), tag("n_tag0001", "never"), tag("n_tag0002", "goal_hit")];
  const exit = await publishWorkflow(fx, c, flow([created], nodes.slice(0, 2), { goals: [{ on: "link.clicked", then: { exit: true } }] }));
  const jump = await publishWorkflow(fx, c, flow([created], nodes, { goals: [{ on: "link.clicked", then: { go_to: "n_tag0002" } }] }));
  const reply = await publishWorkflow(fx, c, flow([created], nodes.slice(0, 2), { settings: { stop_on_reply: true } }));
  const contactId = await contact(c.id);
  await tick();
  for (const kind of ["link.clicked", "message.replied"]) {
    const added = await admin.rpc("engine_event_add", {
      p_client_id: c.id,
      p_kind: kind,
      p_source: "test",
      p_external_id: randomUUID(),
      p_subject_type: "contact",
      p_subject_id: contactId,
      p_contact_id: contactId,
      p_payload: {},
    });
    ok(added, `add ${kind}`);
  }
  await tick();
  const ended = await runOf(exit.workflowId);
  expect([ended.status, ended.error_code]).toEqual(["exited", "GOAL"]);
  expect((await history(ended.id)).find((e) => e.kind === "goal")?.detail).toMatchObject({ event_id: expect.any(Number) });
  expect((await runOf(jump.workflowId)).status).toBe("completed");
  const stopped = await runOf(reply.workflowId);
  expect([stopped.status, stopped.error_code]).toEqual(["exited", "REPLIED"]);
  expect((await contactRow(contactId)).tags).toEqual(["goal_hit"]);
});

// A client that texts through Twilio with A2P approved, its workflow (published first: a workflow starts for events after it is on), and a
// contact who agreed to transactional texts.
async function texting(name: string, def: WorkflowDefinition, contactValues: Partial<TablesInsert<"contacts">>) {
  const c = await client(name);
  ok(await admin.from("messaging_settings").insert({ client_id: c.id, sms_provider: "twilio", a2p_status: "approved", a2p_provider: "twilio" }).select("client_id"), "text through Twilio");
  const { workflowId } = await publishWorkflow(fx, c, def);
  const contactId = await contact(c.id, contactValues);
  ok(await admin.from("consents").insert({ client_id: c.id, contact_id: contactId, channel: "sms", purpose: "transactional", status: "granted", source: "test" }).select("id"), "record consent");
  return { clientId: c.id, workflowId, contactId };
}
const text = (id: string, body: string): WorkflowNode => ({ id, type: "action", kind: "send_sms", params: { body }, purpose: "transactional" });

test("a text for a contact whose time zone is unknown waits for one, with one task to set it", async () => {
  // no zone, and a number outside the US: never a guessed window
  const { clientId, workflowId, contactId } = await texting("Zones", flow([created], [text("n_text0001", "Your visit is set.")]), { phone: "+447700900123" });
  const sms = fakeSms();
  await tick({ providers: { sms: sms.sender } });
  const held = await runOf(workflowId);
  expect([held.status, held.error_code]).toEqual(["active", "ZONE_NEEDED"]);
  await makeDue(held.id);
  await tick({ providers: { sms: sms.sender } });
  expect((await runOf(workflowId)).error_code).toBe("ZONE_NEEDED");
  expect(ok(await admin.from("tasks").select("title, contact_id").eq("client_id", clientId), "read the tasks")).toEqual([{ title: "Set this contact's time zone so texts can go out", contact_id: contactId }]);
  expect(sms.sent).toHaveLength(0);
});

test("a first text that its name and STOP line take past 1,600 characters is not sent", async () => {
  const body = `Your visit is set. ${"Details follow. ".repeat(98)}`; // 1,587 characters as written
  const { clientId, workflowId } = await texting("Long texts", flow([created], [text("n_text0001", body)]), { phone: "+12125550166", timezone: openZone() });
  const sms = fakeSms();
  await tick({ providers: { sms: sms.sender } });
  expect(sms.sent).toHaveLength(0);
  expect(ok(await admin.from("messages").select("status, error_code").eq("client_id", clientId).single(), "read the message")).toEqual({ status: "failed", error_code: "TEXT_TOO_LONG" });
  expect(ok(await admin.from("tasks").select("title").eq("client_id", clientId), "read the tasks")).toEqual([{ title: "Text not sent: the text is longer than 1,600 characters. Contact them another way." }]);
  expect((await runOf(workflowId)).status).toBe("completed");
});

test("a send on a run with no contact fails into a task and is never begun", async () => {
  const c = await client("No contact");
  await emailSettings(c.id);
  const { workflowId, dealId } = await dealFlow(c.id, "sales", "new", null, [email("n_mail01", "Thanks for your request.")], false);
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(0);
  expect(await count("messages", { client_id: c.id })).toBe(0);
  expect(ok(await admin.from("tasks").select("title, opportunity_id").eq("client_id", c.id), "read the tasks")).toEqual([
    { title: "Email not sent: the run has no contact to send it to. Contact them another way.", opportunity_id: dealId },
  ]);
  const run = await runOf(workflowId);
  expect(run.status).toBe("completed");
  expect((await history(run.id)).find((e) => e.kind === "step_failed")?.reason_code).toBe("NO_CONTACT");
});

test("a wait moves on when the database says its time has come, even with the app's clock behind", async () => {
  const c = await client("Clock");
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [pause("n_wait01", 60), tag("n_tag0001", "after")]));
  const contactId = await contact(c.id);
  // an hour behind: the wait's time is already past for the database, which claims the run again within this tick
  await tick({ now: later(-61) });
  expect((await runOf(workflowId)).status).toBe("completed");
  expect((await contactRow(contactId)).tags).toEqual(["after"]);
});

test("a reply to a run whose send was interrupted settles the send as unknown and stops the run", async () => {
  const c = await client("Interrupted");
  await emailSettings(c.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [email("n_mail01", "Thanks for your request."), pause("n_after1", 60)], { settings: { stop_on_reply: true } }));
  const contactId = await contact(c.id, { email: "ana@example.test" });
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  const messageId = await crashAfterSend((await runOf(workflowId)).id, "n_mail01");
  ok(
    await admin.rpc("engine_event_add", {
      p_client_id: c.id,
      p_kind: "message.replied",
      p_source: "test",
      p_external_id: randomUUID(),
      p_subject_type: "contact",
      p_subject_id: contactId,
      p_contact_id: contactId,
      p_payload: {},
    }),
    "add the reply",
  );
  await tick({ providers: { email: mail.sender } });
  const run = await runOf(workflowId);
  expect([run.status, run.error_code]).toEqual(["exited", "REPLIED"]);
  expect(ok(await admin.from("messages").select("status").eq("id", messageId).single(), "read the message").status).toBe("unknown"); // not "sending" forever
  expect(mail.sent).toHaveLength(1);
});

test("no log line carries the token, the phone or a body", async () => {
  const c = await client("Logs");
  await emailSettings(c.id);
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [email("n_mail01", "Hi {{contact.first_name}}, thanks.")]));
  await contact(c.id, { phone: "+12125550123", email: "ana@example.test" });
  const sender = { send: async () => Promise.reject(new Error("send failed for +12125550123 with sk_test_secret: Hi Ana, thanks.")) };
  const log = { error: vi.fn() };
  await tick({ providers: { email: sender }, log });
  expect(log.error).toHaveBeenCalled();
  for (const call of log.error.mock.calls) expect(JSON.stringify(call)).not.toMatch(/\+1212|sk_test_secret|Hi Ana/);
  // a thrown error from a send is an outcome nobody knows: never sent again, and the run goes on
  expect(ok(await admin.from("messages").select("status").eq("client_id", c.id).single(), "read the message").status).toBe("unknown");
  expect((await runOf(workflowId)).status).toBe("completed");
});

// ---- Task 75: the A/B split. The path is a hash of the workflow, the step and the contact (split.ts), decided once through engine_apply.

const SPLIT_ID = "n_split001";
// a path's id is made from its place here (and kept when the shape changes), the way a person's edit keeps it
const pathIdAt = (i: number) => `p_path${"abcde"[i]}0001`;
const splitOf = (paths: [string, number, WorkflowNode[]][], ids: string[] = []): WorkflowNode => ({
  id: SPLIT_ID,
  type: "split",
  paths: paths.map(([label, percent, nodes], i) => ({ id: ids[i] ?? pathIdAt(i), label, percent, nodes })),
});
const goTag: WorkflowTrigger = { id: "t_gotag001", kind: "contact.tag_added", params: { tag: "go" } };
// the path number the executor must take for a contact of this workflow
const pathOf = (percents: number[], workflowId: number, contactId: number, nodeId = SPLIT_ID) => splitPath(percents, splitSeed(workflowId, nodeId, "contact", contactId));
async function contacts(clientId: number, count: number, extra: Partial<TablesInsert<"contacts">> = {}): Promise<number[]> {
  return ok(await admin.from("contacts").insert(Array.from({ length: count }, (_, i) => ({ client_id: clientId, first_name: `C${i}`, ...extra }))).select("id").order("id"), "make contacts").map((row) => row.id);
}
async function branchLines(workflowId: number) {
  const lines = ok(await admin.from("enrollment_events").select("enrollment_id, node_id, version, detail, test").eq("workflow_id", workflowId).eq("kind", "branch").order("id"), "read the branch lines");
  const runs = ok(await admin.from("enrollments").select("id, contact_id").eq("workflow_id", workflowId), "read the runs");
  return lines.map((line) => ({ ...line, contactId: runs.find((run) => run.id === line.enrollment_id)!.contact_id! }));
}

test("a split sends each contact down one path, records it, and a returning contact keeps its path", async () => {
  const c = await client("Split");
  const { workflowId } = await publishWorkflow(
    fx,
    c,
    flow([goTag], [splitOf([["Path A", 50, [tag("n_patha001", "path_a")]], ["Path B", 50, [tag("n_pathb001", "path_b")]]]), tag("n_after001", "done")]),
  );
  const ids = await contacts(c.id, 20, { tags: ["go"] });
  await tick();

  // every contact took the path its hash gives, ran that path's step and the step after the split, and no other path's
  const expected = new Map(ids.map((id) => [id, pathOf([50, 50], workflowId, id)]));
  expect(new Set(expected.values())).toEqual(new Set([0, 1])); // 20 contacts use both paths
  for (const id of ids) {
    const tags = (await contactRow(id)).tags;
    expect(tags, `contact ${id}`).toEqual(["go", expected.get(id) === 0 ? "path_a" : "path_b", "done"]);
  }
  const runs = ok(await admin.from("enrollments").select("status").eq("workflow_id", workflowId), "read the runs");
  expect(runs.map((run) => run.status)).toEqual(Array(20).fill("completed"));

  // one branch line per run, at the split, saying it was a split and which path (its number and its id)
  const first = await branchLines(workflowId);
  expect(first).toHaveLength(20);
  for (const line of first) {
    const branch = expected.get(line.contactId)!;
    expect([line.node_id, line.version, line.test, line.detail], `contact ${line.contactId}`).toEqual([SPLIT_ID, 1, false, { branch, path: pathIdAt(branch), split: true }]);
  }

  // a second tick adds nothing: each split was decided once
  await tick();
  expect(await branchLines(workflowId)).toHaveLength(20);

  // the counts per path id (the card's numbers) are the runs that took each, read as a member through row-level security
  const counts = ok(await owner.client.rpc("workflow_split_counts", { p_workflow_id: workflowId, p_node_id: SPLIT_ID }), "read the split counts");
  const tally = (path: number) => ids.filter((id) => expected.get(id) === path).length;
  expect(counts.sort((a, b) => a.path_id.localeCompare(b.path_id))).toEqual([{ path_id: pathIdAt(0), runs: tally(0) }, { path_id: pathIdAt(1), runs: tally(1) }]);
  // a member who reaches no client sees none
  const stranger = await fx.member("staff");
  expect(ok(await stranger.client.rpc("workflow_split_counts", { p_workflow_id: workflowId, p_node_id: SPLIT_ID }), "read as a stranger")).toEqual([]);

  // six of them come back (the tag goes and is added again): a new run each, the same path as before
  const back = ids.slice(0, 6);
  for (const id of back) {
    const tags = (await contactRow(id)).tags.filter((t) => t !== "go");
    ok(await admin.from("contacts").update({ tags }).eq("id", id).select("id"), "remove the tag");
    ok(await admin.from("contacts").update({ tags: [...tags, "go"] }).eq("id", id).select("id"), "add the tag again");
  }
  await tick();
  const all = await branchLines(workflowId);
  expect(all).toHaveLength(26);
  for (const id of back) {
    const mine = all.filter((line) => line.contactId === id);
    expect(mine.map((line) => line.enrollment_id).length, `contact ${id}`).toBe(2);
    expect(new Set(mine.map((line) => line.enrollment_id)).size).toBe(2); // two runs
    expect(mine.map((line) => (line.detail as { branch: number }).branch)).toEqual([expected.get(id), expected.get(id)]);
    expect((await contactRow(id)).tags.filter((t) => t.startsWith("path_"))).toEqual([expected.get(id) === 0 ? "path_a" : "path_b"]); // never the other side
  }
});

test("a run moved onto a split whose paths changed takes the path the new shape gives, and its history says which", async () => {
  const c = await client("Split moved");
  const v1 = flow([goTag], [pause("n_wait01", 60), splitOf([["Path A", 50, [tag("n_patha001", "path_a")]], ["Path B", 50, [tag("n_pathb001", "path_b")]]])]);
  const { workflowId } = await publishWorkflow(fx, c, v1);
  // version 2's shares: three paths with other shares, the same step id
  const shares = [10, 10, 80];
  const ids = await contacts(c.id, 20, { tags: ["go"] });
  // C116: a contact's path is a hash of the workflow's and the contact's ids, so 20 contacts all land on the 80% path once in 87 runs. One
  // more contact at a time until two paths are in use, so the spread checked below is always there.
  while (new Set(ids.map((id) => pathOf(shares, workflowId, id))).size < 2) ids.push(...(await contacts(c.id, 1, { tags: ["go"] })));
  await tick(); // every run waits at n_wait01, before the split
  const v2 = await publishVersion(
    fx,
    c,
    workflowId,
    flow([goTag], [pause("n_wait01", 60), splitOf([["Small A", 10, [tag("n_patha001", "path_a")]], ["Small B", 10, [tag("n_pathb001", "path_b")]], ["Everyone else", 80, [tag("n_pathc001", "path_c")]]])]),
    2,
  );
  expect(ok(await owner.client.rpc("workflow_move_runs", { p_workflow_id: workflowId, p_apply: true }), "move the runs")).toBe(ids.length);
  for (const run of ok(await admin.from("enrollments").select("id").eq("workflow_id", workflowId), "read the runs")) await makeDue(run.id);
  await tick({ now: later(61) });

  const lines = await branchLines(workflowId);
  expect(lines).toHaveLength(ids.length);
  for (const id of ids) {
    const index = pathOf(shares, workflowId, id);
    const line = lines.find((l) => l.contactId === id)!;
    // the new shape's path, in range, written under version 2, named by its id
    expect([line.version, line.detail], `contact ${id}`).toEqual([2, { branch: index, path: pathIdAt(index), split: true }]);
    expect((await contactRow(id)).tags, `contact ${id}`).toEqual(["go", ["path_a", "path_b", "path_c"][index]]);
  }
  // all runs ended on the new version (more than one path is in use: see the contacts above)
  const runs = ok(await admin.from("enrollments").select("status, version_id").eq("workflow_id", workflowId), "read the runs");
  expect(runs.every((run) => run.status === "completed" && run.version_id === v2)).toBe(true);
});

test("a split decides for a deal on the deal, and an empty path goes straight on", async () => {
  const c = await client("Split deals");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c.id, key: "sales", name: "Sales" }).select("id").single(), "make a pipeline");
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: c.id, pipeline_id: pipeline.id, key: "new", name: "New" }).select("id").single(), "make a stage");
  const stageEntered: WorkflowTrigger = { id: "t_stage001", kind: "opportunity.stage_entered", params: { pipeline_key: "sales" } };
  // path B is empty: the run goes straight to the step after the split
  const { workflowId } = await publishWorkflow(fx, c, flow([stageEntered], [splitOf([["Path A", 50, [tag("n_patha001", "path_a")]], ["Path B", 50, []]]), tag("n_after001", "done")], { settings: { subject: "opportunity" } }));
  const buyers = await contacts(c.id, 12);
  const deals = ok(
    await admin
      .from("opportunities")
      .insert(buyers.map((buyer, i) => ({ client_id: c.id, pipeline_id: pipeline.id, stage_id: stage.id, contact_id: buyer, name: `Deal ${i}` })))
      .select("id")
      .order("id"),
    "make the deals",
  );
  await tick();
  const runs = ok(await admin.from("enrollments").select("id, subject_type, subject_id, status").eq("workflow_id", workflowId), "read the runs");
  expect(runs).toHaveLength(12);
  expect(runs.every((run) => run.subject_type === "opportunity" && run.status === "completed")).toBe(true);
  const lines = ok(await admin.from("enrollment_events").select("enrollment_id, detail").eq("workflow_id", workflowId).eq("kind", "branch"), "read the lines");
  for (const deal of deals) {
    const run = runs.find((r) => r.subject_id === deal.id)!;
    const branch = splitPath([50, 50], splitSeed(workflowId, SPLIT_ID, "opportunity", deal.id));
    expect(lines.find((l) => l.enrollment_id === run.id)?.detail, `deal ${deal.id}`).toEqual({ branch, path: pathIdAt(branch), split: true });
  }
  // each buyer carries path A's tag only if their deal took it, and "done" from the step after the split whichever path (the empty one too)
  expect(new Set(deals.map((deal) => splitPath([50, 50], splitSeed(workflowId, SPLIT_ID, "opportunity", deal.id)))).size).toBe(2);
  for (const [i, deal] of deals.entries()) {
    const toA = splitPath([50, 50], splitSeed(workflowId, SPLIT_ID, "opportunity", deal.id)) === 0;
    expect((await contactRow(buyers[i]!)).tags, `deal ${deal.id}`).toEqual(toA ? ["path_a", "done"] : ["done"]);
  }
});

test("an older version whose paths have no id still runs, each path named by an id made from its step and its place", async () => {
  const c = await client("Split old");
  const old = flow([goTag], [splitOf([["Path A", 50, [tag("n_patha001", "path_a")]], ["Path B", 50, [tag("n_pathb001", "path_b")]]])]);
  // as a draft saved before paths had ids is stored: no id on a path
  const node = old.nodes[0] as Extract<WorkflowNode, { type: "split" }>;
  const bare = { ...old, nodes: [{ ...node, paths: node.paths.map((path) => Object.fromEntries(Object.entries(path).filter(([key]) => key !== "id"))) }] } as unknown as WorkflowDefinition;
  const { workflowId } = await publishWorkflow(fx, c, bare);
  await contacts(c.id, 16, { tags: ["go"] });
  await tick();
  const lines = await branchLines(workflowId);
  expect(lines).toHaveLength(16);
  const named = new Map<number, string>();
  for (const line of lines) {
    const { branch, path } = line.detail as { branch: number; path: string };
    expect(path).toMatch(/^p_[a-z0-9]{6,16}$/);
    expect(branch).toBe(pathOf([50, 50], workflowId, line.contactId));
    expect(named.get(branch) ?? path, `path ${branch}`).toBe(path); // every contact of a path names it the same
    named.set(branch, path);
  }
  expect(named.size).toBe(2); // 16 contacts reach both paths
  expect(new Set(named.values()).size).toBe(2); // and the two paths have different ids
});

test("a version whose split does not add up to 100 is not run", async () => {
  const c = await client("Split short");
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [splitOf([["Path A", 60, [tag("n_patha001", "path_a")]], ["Path B", 30, [tag("n_pathb001", "path_b")]]])]));
  const contactId = await contact(c.id);
  await tick();
  expect([(await runOf(workflowId)).status, (await runOf(workflowId)).error_code]).toEqual(["failed", "INVALID_DEFINITION"]);
  expect((await contactRow(contactId)).tags).toEqual([]);
  expect(await branchLines(workflowId)).toEqual([]);
});
