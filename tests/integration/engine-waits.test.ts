// Recurring and condition waits (Task 74) end to end against the local Supabase: "every Tuesday at 9:00" in the workflow's time zone
// (the contact's, else the business's), and "wait until the deal is won, give up after 30 days", which re-checks quietly, wakes on any
// event for its run, and takes its own steps when it gives up.
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import type { BranchWhen } from "@/lib/automation/conditions";
import type { WorkflowDefinition, WorkflowNode, WorkflowTrigger } from "@/lib/automation/definition";
import { runEngine } from "@/lib/automation/run";
import type { Database, Json } from "@/lib/database.types";
import { Fixture, localAdmin, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;

// Task C175 (as C167): the days come from the real clock. The engine's claim compares a waiting run's time with the database's clock, so a
// fixed Tuesday that has passed wakes the run in the same tick. The Wednesday at least 1 day ahead and the Tuesday after it (YYYY-MM-DD).
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const WEDNESDAY_DAY = (() => {
  let ms = Date.parse(`${day(Date.now())}T00:00:00Z`) + 86_400_000;
  while (new Date(ms).getUTCDay() !== 3) ms += 86_400_000;
  return day(ms);
})();
const TUESDAY_DAY = day(Date.parse(`${WEDNESDAY_DAY}T00:00:00Z`) + 6 * 86_400_000);
// The instant a zone's wall clock reads `date` at `time`, found with Intl alone (not the app's own time helpers, so a bug there still fails
// these tests): the whole-hour or half-hour offset whose instant reads back as that date and time.
function wall(date: string, time: string, timeZone: string): number {
  const read = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  for (let half = -28; half <= 28; half++) {
    const ms = Date.parse(`${date}T${time}:00Z`) - half * 1_800_000;
    if (read.format(ms).replace(", ", "T") === `${date}T${time}`) return ms;
  }
  throw new Error(`no instant reads ${date} ${time} in ${timeZone}`);
}
const iso = (ms: number) => new Date(ms).toISOString();
// Wednesday 8:00 AM in Los Angeles (the contact), 10:00 AM in Chicago (the client)
const NOW = wall(WEDNESDAY_DAY, "08:00", "America/Los_Angeles");
// the next Tuesday 9:00 AM in each zone
const TUESDAY_LA = iso(wall(TUESDAY_DAY, "09:00", "America/Los_Angeles"));
const TUESDAY_CHICAGO = iso(wall(TUESDAY_DAY, "09:00", "America/Chicago"));
const MINUTE = 60_000;

const created: WorkflowTrigger = { id: "t_created1", kind: "contact.created", params: {} };
const flow = (triggers: WorkflowTrigger[], nodes: WorkflowNode[], settings: Partial<WorkflowDefinition["settings"]> = {}): WorkflowDefinition => ({
  schema: 1,
  triggers,
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false, ...settings },
  goals: [],
  nodes,
});
const tag = (id: string, value: string): WorkflowNode => ({ id, type: "action", kind: "add_tag", params: { tag: value } });
const tuesday: WorkflowNode = { id: "n_wait0001", type: "wait", wait: { kind: "recurring", weekdays: [2], at: "09:00" }, max_days: 90 };
const conditions = (when: BranchWhen, onTimeout: WorkflowNode[] = []): WorkflowNode => ({ id: "n_wait0001", type: "wait", wait: { kind: "conditions", when, recheck_minutes: 60, on_timeout: onTimeout }, max_days: 30 });
const dealWon: BranchWhen = { any: [{ all: [{ field: "deal.status", op: "eq", value: "won" }] }] };

async function client(name: string) {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name, timezone: "America/Chicago" }).select("id").single(), "make a client");
}
async function contact(clientId: number, timezone: string | null = "America/Los_Angeles") {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", timezone }).select("id").single(), "make a contact").id;
}
const runOf = async (workflowId: number) => ok(await admin.from("enrollments").select("*").eq("workflow_id", workflowId).single(), "read the run");
const tagsOf = async (contactId: number) => ok(await admin.from("contacts").select("tags").eq("id", contactId).single(), "read a contact").tags;
const history = async (runId: number) => ok(await admin.from("enrollment_events").select("kind, reason_code").eq("enrollment_id", runId).order("id"), "read the history");
const at = (iso: string | null) => (iso === null ? null : new Date(iso).toISOString());

// The run is due now (the claim reads the database's clock), with its wait's own times moved as given.
async function due(runId: number, times: Record<string, string> = {}) {
  const { wait } = ok(await admin.from("enrollments").select("wait").eq("id", runId).single(), "read the run");
  ok(await admin.from("enrollments").update({ next_run_at: new Date(Date.now() - 1_000).toISOString(), wait: { ...(wait as Record<string, Json>), ...times } }).eq("id", runId).select("id"), "make the run due");
}

// A sales pipeline with an open stage "new" and a won stage, a deal workflow that starts when a deal enters "new" and waits until it is
// won (then tags its contact), and one deal for a contact.
async function dealWaits(name: string) {
  const c = await client(name);
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c.id, key: "sales", name: "Sales" }).select("id").single(), "make a pipeline");
  const stages = ok(
    await admin.from("pipeline_stages").insert([
      { client_id: c.id, pipeline_id: pipeline.id, key: "new", name: "New", kind: "open", position: 0 },
      { client_id: c.id, pipeline_id: pipeline.id, key: "won", name: "Won", kind: "won", position: 1 },
    ]).select("id, key"),
    "make the stages",
  );
  const stage = (key: string) => stages.find((s) => s.key === key)!.id;
  const entered: WorkflowTrigger = { id: "t_entered1", kind: "opportunity.stage_entered", params: { pipeline_key: "sales", stage_key: "new" } };
  const { workflowId } = await publishWorkflow(fx, c, flow([entered], [conditions(dealWon), tag("n_tag00001", "won")], { subject: "opportunity" }));
  const contactId = await contact(c.id);
  const deal = ok(await admin.from("opportunities").insert({ client_id: c.id, pipeline_id: pipeline.id, stage_id: stage("new"), contact_id: contactId, name: "Kitchen" }).select("id").single(), "make a deal");
  const win = async () =>
    void ok(await admin.from("opportunities").update({ stage_id: stage("won"), status: "won", closed_at: new Date().toISOString() }).eq("id", deal.id).select("id"), "win the deal");
  return { workflowId, contactId, win };
}

// The service role with one step-function call intercepted: `before` runs once, just before the first call of `name` that `when` picks,
// so something can happen while the executor holds the run (its lease is live) in the middle of a step.
function midStep(name: string, when: (args: Record<string, unknown>) => boolean, before: () => Promise<void>): SupabaseClient<Database> {
  let done = false;
  return new Proxy(admin, {
    get(target, prop, receiver) {
      if (prop !== "rpc") return Reflect.get(target, prop, receiver);
      return async (fn: string, args: Record<string, unknown>, ...rest: unknown[]) => {
        if (!done && fn === name && when(args)) {
          done = true;
          await before();
        }
        return (target.rpc as (...a: unknown[]) => unknown).call(target, fn, args, ...rest);
      };
    },
  });
}
const matchNow = async () => void ok(await admin.rpc("engine_match_round", { p_limit: 50 }), "match the events");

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

test("a recurring wait resumes at the next Tuesday 9:00 in the contact's zone", async () => {
  const c = await client("Tuesdays");
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [tuesday, tag("n_tag00001", "tuesday")]));
  const contactId = await contact(c.id);
  await tick({ now: () => NOW });
  const run = await runOf(workflowId);
  expect([run.status, run.node_id, at(run.next_run_at), (run.wait as { until?: string }).until]).toEqual(["active", "n_wait0001", TUESDAY_LA, TUESDAY_LA]);
  expect((await history(run.id)).map((e) => e.kind)).toEqual(["started", "step_done", "waiting"]);
  // at its time it goes on, like a duration wait
  await due(run.id, { until: new Date(Date.now() - 1_000).toISOString() });
  await tick();
  expect((await runOf(workflowId)).status).toBe("completed");
  expect(await tagsOf(contactId)).toEqual(["tuesday"]);
});

test("with the business time zone setting it uses the client's zone", async () => {
  const c = await client("Business Tuesdays");
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [tuesday], { timezone: "business" }));
  await contact(c.id);
  await tick({ now: () => NOW });
  expect(at((await runOf(workflowId)).next_run_at)).toBe(TUESDAY_CHICAGO);
  // a contact with no zone of its own follows the business's too
  const unknown = await client("No zone");
  const second = await publishWorkflow(fx, unknown, flow([created], [tuesday]));
  await contact(unknown.id, null);
  await tick({ now: () => NOW });
  expect(at((await runOf(second.workflowId)).next_run_at)).toBe(TUESDAY_CHICAGO);
});

test("a condition wait goes on at the next tick after the deal moves to won", async () => {
  const { workflowId, contactId, win } = await dealWaits("Won deals");
  await tick();
  const waiting = await runOf(workflowId);
  expect([waiting.status, waiting.node_id, (waiting.wait as { conditions?: boolean }).conditions]).toEqual(["active", "n_wait0001", true]);
  // it checks again in an hour, unless something happens to the deal first
  expect(Date.parse(waiting.next_run_at!) - Date.now()).toBeGreaterThan(55 * MINUTE);
  await win();
  await tick();
  const run = await runOf(workflowId);
  expect(run.status).toBe("completed");
  expect(await tagsOf(contactId)).toEqual(["won"]);
  expect((await history(run.id)).map((e) => `${e.kind}:${e.reason_code ?? ""}`)).toEqual(["started:", "step_done:", "waiting:CONDITION_WAIT", "step_done:", "resumed:CONDITION_WAIT", "step_done:", "completed:"]);
});

test("a condition wait re-checks without writing history and takes its timeout path at max_days", async () => {
  const c = await client("Give up");
  const vip: BranchWhen = { any: [{ all: [{ field: "contact.tags", op: "contains", value: "vip" }] }] };
  const ask: WorkflowNode = { id: "n_task0001", type: "action", kind: "create_task", params: { title: "Ask why they did not upgrade" } };
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [conditions(vip, [ask])]));
  await contact(c.id);
  await tick();
  const run = await runOf(workflowId);
  const timeout = (run.wait as { timeout_at: string }).timeout_at;
  expect(Date.parse(timeout) - Date.now()).toBeGreaterThan(30 * 1_440 * MINUTE - 5 * MINUTE); // max_days 30
  for (let i = 0; i < 3; i++) {
    await due(run.id);
    await tick();
    const held = await runOf(workflowId);
    expect([held.status, held.node_id, held.visit_no, held.error_code, (held.wait as { timeout_at?: string }).timeout_at]).toEqual(["active", "n_wait0001", run.visit_no, "CONDITION_WAIT", timeout]);
    expect(Date.parse(held.next_run_at!) - Date.now()).toBeGreaterThan(55 * MINUTE);
  }
  // three re-checks: one waiting line, no held line
  const kinds = (await history(run.id)).map((e) => e.kind);
  expect(kinds.filter((k) => k === "waiting")).toHaveLength(1);
  expect(kinds).not.toContain("held");
  // at its give-up time: its own steps, then on
  await due(run.id, { timeout_at: new Date(Date.now() - 2_000).toISOString() });
  await tick();
  expect((await runOf(workflowId)).status).toBe("completed");
  expect(ok(await admin.from("tasks").select("title").eq("client_id", c.id), "read the tasks")).toEqual([{ title: "Ask why they did not upgrade" }]);
  expect((await history(run.id)).map((e) => `${e.kind}:${e.reason_code ?? ""}`)).toEqual([
    "started:",
    "step_done:",
    "waiting:CONDITION_WAIT",
    "step_done:",
    "resumed:WAIT_TIMEOUT",
    "step_done:",
    "completed:",
  ]);
});

// EN71: a contact workflow's deal facts read the contact's most recently updated deal, open or closed, so it can wait for the deal to be won.
test("a contact workflow waiting for the deal to be won finishes when the contact's deal is won", async () => {
  const c = await client("Contact waits for a win");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c.id, key: "sales", name: "Sales" }).select("id").single(), "make a pipeline");
  const stages = ok(
    await admin.from("pipeline_stages").insert([
      { client_id: c.id, pipeline_id: pipeline.id, key: "new", name: "New", kind: "open", position: 0 },
      { client_id: c.id, pipeline_id: pipeline.id, key: "won", name: "Won", kind: "won", position: 1 },
    ]).select("id, key"),
    "make the stages",
  );
  const { workflowId } = await publishWorkflow(fx, c, flow([created], [conditions(dealWon), tag("n_tag00001", "won")]));
  const contactId = await contact(c.id);
  const deal = ok(
    await admin.from("opportunities").insert({ client_id: c.id, pipeline_id: pipeline.id, stage_id: stages.find((s) => s.key === "new")!.id, contact_id: contactId, name: "Kitchen" }).select("id").single(),
    "make a deal",
  );
  await tick();
  expect([(await runOf(workflowId)).status, (await runOf(workflowId)).node_id]).toEqual(["active", "n_wait0001"]);
  ok(await admin.from("opportunities").update({ stage_id: stages.find((s) => s.key === "won")!.id, status: "won", closed_at: new Date().toISOString() }).eq("id", deal.id).select("id"), "win the deal");
  await tick();
  expect((await runOf(workflowId)).status).toBe("completed");
  expect(await tagsOf(contactId)).toEqual(["won"]);
});

// Carry 1: an event that arrives while the executor holds the run is not lost to the step's own write. The worst case is one tick after
// the step that held the run ends: the matcher marks the leased run late, so its quiet hold (or its arrival) makes it due at once.
test("a deal won while its re-check is running is seen within the same tick", async () => {
  const { workflowId, contactId, win } = await dealWaits("Won mid-check");
  await tick();
  await due((await runOf(workflowId)).id);
  // the re-check reads the deal (still open), then the deal is won and matched before its quiet hold is written
  const engine = midStep("engine_hold", (args) => args.p_reason === "CONDITION_WAIT", async () => {
    await win();
    await matchNow();
  });
  await runEngine({ admin: engine });
  expect((await runOf(workflowId)).status).toBe("completed");
  expect(await tagsOf(contactId)).toEqual(["won"]);
});

test("a deal won while the run is arriving at its condition wait is seen within the same tick", async () => {
  const { workflowId, contactId, win } = await dealWaits("Won on arrival");
  // the arrival reads the deal (still open), then the deal is won and matched before the wait is set
  const engine = midStep("engine_apply", (args) => (args.p_next as { wait?: { conditions?: boolean } }).wait?.conditions === true, async () => {
    await win();
    await matchNow();
  });
  await runEngine({ admin: engine });
  expect((await runOf(workflowId)).status).toBe("completed");
  expect(await tagsOf(contactId)).toEqual(["won"]);
});
