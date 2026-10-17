// "Add to another workflow", "Remove from a workflow" and "Calculate a value" (Task 76) end to end against the local Supabase. A start goes
// through the run_start effect: one manual event per step key, matched with the target's re-entry rule and the loop guards (a workflow that
// adds itself pauses with SELF_TRIGGER). A removal goes through runs_exit and its history names the workflow that removed the run. A
// calculation reads the field, works in whole cents or calendar days, and writes the field's stored form through field_set.
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { describeEvent, reasonText } from "@/lib/automation/describe";
import type { TablesInsert } from "@/lib/database.types";
import { Fixture, localAdmin, ok } from "./db";
import { publishVersion, publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;

const created = { id: "t_created1", kind: "contact.created", params: {} };
const manual = { id: "t_manual01", kind: "manual", params: {} };
const flow = (triggers: WorkflowDefinition["triggers"], nodes: WorkflowNode[]): WorkflowDefinition => ({
  schema: 1,
  triggers,
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});
const tag = (id: string, value: string): WorkflowNode => ({ id, type: "action", kind: "add_tag", params: { tag: value } });
const wait = (id: string): WorkflowNode => ({ id, type: "wait", wait: { kind: "duration", minutes: 1_440 }, max_days: 90 });
const start = (id: string, workflow: { id: number } | { key: string }): WorkflowNode => ({ id, type: "action", kind: "workflow.start", params: { workflow } });
const remove = (id: string, from: unknown): WorkflowNode => ({ id, type: "action", kind: "workflow.remove", params: { from } });
const calc = (id: string, params: Record<string, unknown>): Extract<WorkflowNode, { type: "action" }> => ({ id, type: "action", kind: "calc", params });

async function client(name: string, values: Partial<TablesInsert<"clients">> = {}) {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name, ...values }).select("id").single(), "make a client");
}
async function contact(clientId: number, values: Partial<TablesInsert<"contacts">> = {}): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", ...values }).select("id").single(), "make a contact").id;
}
// a published workflow with a name of its own
async function workflow(c: { id: number }, name: string, def: WorkflowDefinition, opts: { enabled?: boolean } = {}) {
  const { workflowId } = await publishWorkflow(fx, c, def, opts);
  ok(await admin.from("workflows").update({ name }).eq("id", workflowId).select("id"), "name the workflow");
  return workflowId;
}
const runsOf = async (workflowId: number, contactId: number) =>
  ok(await admin.from("enrollments").select("id, status, error_code, node_id, visit_no").eq("workflow_id", workflowId).eq("contact_id", contactId).order("id"), "read the runs");
const history = async (runId: number) =>
  ok(await admin.from("enrollment_events").select("kind, reason_code, detail, node_id, created_at, test").eq("enrollment_id", runId).order("id"), "read the history");
const contactRow = async (contactId: number) => ok(await admin.from("contacts").select("custom, tags").eq("id", contactId).single(), "read a contact");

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

test("Add to another workflow starts the target once, even when the step is retried", async () => {
  const c = await client("Hand-off");
  const reminders = await workflow(c, "Reminders", flow([manual], [tag("n_tag00001", "reminded")]));
  const booked = await workflow(c, "Booked lead", flow([created], [start("n_start001", { id: reminders }), tag("n_tag00002", "handed")]));
  const ana = await contact(c.id);
  await tick();

  const [source] = await runsOf(booked, ana);
  expect(source?.status).toBe("completed");
  const [target, ...more] = await runsOf(reminders, ana);
  expect(more).toEqual([]);
  expect(target?.status).toBe("completed"); // its own step ran: the target is a full run of its own
  expect((await contactRow(ana)).tags.sort()).toEqual(["handed", "reminded"]);
  expect((await history(source!.id)).find((line) => line.node_id === "n_start001" && line.kind === "step_done")?.detail).toEqual({ kind: "run_start", workflow_id: reminders });

  // the step is tried again at the same step key (a lost answer): no second event, no second run, though the target's last run has ended
  ok(
    await admin.from("enrollments").update({ status: "active", node_id: "n_start001", visit_no: 1, ended_at: null, next_run_at: new Date(Date.now() - 1_000).toISOString() }).eq("id", source!.id).select("id"),
    "rewind the run to the step",
  );
  await tick();
  expect((await runsOf(reminders, ana)).length).toBe(1);
  expect((await history(source!.id)).filter((line) => line.node_id === "n_start001" && line.kind === "step_done").map((line) => line.detail)).toEqual([
    { kind: "run_start", workflow_id: reminders },
    { kind: "run_start", repeat: true },
  ]);
});

test("a workflow named by its key is found in the run's own client only", async () => {
  const c = await client("Keys");
  const other = await client("Other client");
  const reminders = await workflow(c, "Reminders", flow([manual], [tag("n_tag00001", "reminded")]));
  ok(await admin.from("workflows").update({ key: "appointment_reminders" }).eq("id", reminders).select("id"), "give it a key");
  const elsewhere = await workflow(other, "Theirs", flow([manual], [tag("n_tag00001", "theirs")]));
  ok(await admin.from("workflows").update({ key: "theirs" }).eq("id", elsewhere).select("id"), "give it a key");
  await workflow(c, "Booked lead", flow([created], [start("n_start001", { key: "appointment_reminders" }), start("n_start002", { id: elsewhere })]));
  const ana = await contact(c.id);
  await tick();
  expect((await runsOf(reminders, ana)).map((r) => r.status)).toEqual(["completed"]);
  // another client's workflow is never started, by id or otherwise: the step fails into its task, worded as one that no longer exists (Task
  // 92-10b, C105: the same words as a gone one, so nothing tells whether it exists elsewhere)
  expect(ok(await admin.from("enrollments").select("id").eq("workflow_id", elsewhere), "read their runs")).toEqual([]);
  const tasks = ok(await admin.from("tasks").select("title").eq("client_id", c.id), "read the tasks");
  expect(tasks).toEqual([{ title: "Could not add them to the other workflow: it no longer exists. Choose another in this step" }]);
});

test("a workflow that adds itself is stopped by the self-trigger guard", async () => {
  const c = await client("Loop");
  const loop = await workflow(c, "Loop", flow([manual], [wait("n_wait0001")]));
  // version 2's step names its own workflow (its id is known only now)
  await publishVersion(fx, c, loop, flow([created, manual], [start("n_start001", { id: loop }), wait("n_wait0001")]), 2);
  const ana = await contact(c.id);
  await tick();
  const runs = await runsOf(loop, ana);
  expect(runs.map((r) => `${r.status}:${r.error_code}`)).toEqual(["paused:SELF_TRIGGER"]);
  expect((await history(runs[0]!.id)).map((line) => `${line.kind}:${line.reason_code ?? ""}`)).toContain("paused:SELF_TRIGGER");
});

test("two workflows that add each other stop at 10 runs a day each (the runs-per-day guard)", async () => {
  const c = await client("Ping pong");
  const ping = await workflow(c, "Ping", flow([created, manual], [tag("n_tag00001", "ping")]));
  const pong = await workflow(c, "Pong", flow([manual], [start("n_start002", { id: ping })]));
  await publishVersion(fx, c, ping, flow([created, manual], [start("n_start001", { id: pong })]), 2);
  const ana = await contact(c.id);
  await tick();
  expect((await runsOf(ping, ana)).length).toBe(10);
  expect((await runsOf(pong, ana)).length).toBe(10);
  const blocked = ok(await admin.from("enrollment_events").select("workflow_id, reason_code").eq("client_id", c.id).eq("kind", "blocked"), "read the refusals");
  expect(blocked.map((line) => line.reason_code)).toContain("RUNS_PER_DAY");
});

test("Remove from a workflow ends the contact's run in the other workflow and says which workflow removed it", async () => {
  const c = await client("Booked");
  const nurture = await workflow(c, "Nurture", flow([created], [wait("n_wait0001"), tag("n_tag00001", "nurtured")]));
  const booked = await workflow(c, "Booked lead", flow([created], [wait("n_wait0002"), remove("n_remove01", { id: nurture }), tag("n_tag00002", "booked")]));
  const ana = await contact(c.id);
  await tick();
  const [nurtureRun] = await runsOf(nurture, ana);
  const [bookedRun] = await runsOf(booked, ana);
  expect([nurtureRun?.status, bookedRun?.status]).toEqual(["active", "active"]); // both wait a day

  // the booked lead's wait ends: it removes them from the nurture workflow and goes on
  const past = new Date(Date.now() - 1_000).toISOString();
  ok(await admin.from("enrollments").update({ next_run_at: past, wait: { node: "n_wait0002", until: past } }).eq("id", bookedRun!.id).select("id"), "end the wait");
  await tick();
  expect((await runsOf(nurture, ana)).map((r) => `${r.status}:${r.error_code}`)).toEqual(["exited:REMOVED_BY_WORKFLOW"]);
  expect((await runsOf(booked, ana)).map((r) => r.status)).toEqual(["completed"]);
  expect((await contactRow(ana)).tags).toEqual(["booked"]);
  const removed = (await history(nurtureRun!.id)).find((line) => line.kind === "removed");
  expect(removed).toMatchObject({ reason_code: "REMOVED_BY_WORKFLOW", detail: { by_workflow: booked } });
  // the run log names it at render time
  const names = new Map([[booked, "Booked lead"]]);
  expect(describeEvent({ ...removed!, detail: removed!.detail as Record<string, unknown> }, { stepLabel: () => "Wait", zone: null, workflowName: (id) => names.get(id) })).toBe(
    "Removed by the workflow «Booked lead»",
  );
});

test("removing them from this workflow, or from all of them, ends this run too", async () => {
  const c = await client("Everything");
  const nurture = await workflow(c, "Nurture", flow([created], [wait("n_wait0001")]));
  const quits = await workflow(c, "Quits", flow([created], [remove("n_remove01", "this"), tag("n_tag00001", "never")]));
  const ana = await contact(c.id);
  await tick();
  // "this workflow" ends its own run at once; the next step never runs, and the other workflow keeps its run
  expect((await runsOf(quits, ana)).map((r) => `${r.status}:${r.error_code}`)).toEqual(["exited:REMOVED_BY_STEP"]);
  expect((await runsOf(nurture, ana)).map((r) => r.status)).toEqual(["active"]);

  const all = await workflow(c, "Stop everything", flow([manual], [remove("n_remove02", "all"), tag("n_tag00002", "never")]));
  const owner = await fx.owner();
  ok(await owner.client.rpc("enrollment_start_manual", { p_workflow_id: all, p_contact_id: ana }), "start it by hand");
  await tick();
  expect((await runsOf(nurture, ana)).map((r) => `${r.status}:${r.error_code}`)).toEqual(["exited:REMOVED_BY_WORKFLOW"]);
  expect((await runsOf(all, ana)).map((r) => `${r.status}:${r.error_code}`)).toEqual(["exited:REMOVED_BY_STEP"]);
  expect((await contactRow(ana)).tags).toEqual([]);
  expect(reasonText("REMOVED_BY_STEP")).toBe("a step removed it from this workflow");
});

test("a target that is off fails into the on_fail task with the reason in words", async () => {
  const c = await client("Off target");
  await workflow(c, "Reminders", flow([manual], [tag("n_tag00001", "reminded")]), { enabled: false });
  const noManual = await workflow(c, "Tag only", flow([created], [tag("n_tag00003", "tagged")]));
  const reminders = ok(await admin.from("workflows").select("id").eq("client_id", c.id).eq("name", "Reminders").single(), "find the workflow").id;
  const booked = await workflow(c, "Booked lead", flow([created], [start("n_start001", { id: reminders }), start("n_start002", { id: noManual }), tag("n_tag00002", "went on")]));
  const ana = await contact(c.id);
  await tick();

  const [run] = await runsOf(booked, ana);
  expect(run?.status).toBe("completed"); // a task, then on
  const tasks = ok(await admin.from("tasks").select("title, contact_id").eq("client_id", c.id).order("id"), "read the tasks");
  expect(tasks).toEqual([
    { title: "Could not add them to Reminders: turn it on and give it a 'Started from a contact' trigger", contact_id: ana },
    { title: "Could not add them to Tag only: turn it on and give it a 'Started from a contact' trigger", contact_id: ana },
  ]);
  const failed = (await history(run!.id)).filter((line) => line.kind === "step_failed");
  expect(failed.map((line) => line.reason_code)).toEqual(["TARGET_NOT_STARTABLE", "TARGET_NOT_STARTABLE"]);
  expect(reasonText("TARGET_NOT_STARTABLE")).toBe("the other workflow is off or cannot be started by hand");
  expect((await runsOf(reminders, ana)).length).toBe(0);
  expect((await contactRow(ana)).tags.sort()).toEqual(["tagged", "went on"]);
});

test("adding 6 months to a service date and $50.00 to a balance", async () => {
  const c = await client("Service");
  ok(
    await admin
      .from("field_definitions")
      .insert([
        { client_id: c.id, object: "contact", key: "next_service_date", label: "Next service date", type: "date", position: 0 },
        { client_id: c.id, object: "contact", key: "balance", label: "Balance", type: "money", position: 1 },
        { client_id: c.id, object: "contact", key: "visits", label: "Visits", type: "number", position: 2 },
      ])
      .select("id"),
    "define the fields",
  );
  await workflow(
    c,
    "Service due",
    flow(
      [created],
      [
        calc("n_calc0001", { object: "contact", field: "next_service_date", op: "add_months", amount: 6 }),
        calc("n_calc0002", { object: "contact", field: "balance", op: "add", amount: 5_000 }),
        calc("n_calc0003", { object: "contact", field: "visits", op: "divide", amount: 4 }),
      ],
    ),
  );
  const ana = await contact(c.id, { custom: { next_service_date: "2026-08-31", balance: 12_500, visits: 10 } });
  await tick();
  // the 31st plus 6 months is the last day of February; $125.00 + $50.00; 10 / 4
  expect((await contactRow(ana)).custom).toEqual({ next_service_date: "2027-02-28", balance: 17_500, visits: 2.5 });
});

test("a calculation on an empty field or one that divides by 0 fails with a plain reason, and nothing is stored", async () => {
  const c = await client("Empty");
  ok(
    await admin
      .from("field_definitions")
      .insert([
        { client_id: c.id, object: "contact", key: "balance", label: "Balance", type: "money", position: 0 },
        { client_id: c.id, object: "contact", key: "visits", label: "Visits", type: "number", position: 1 },
        { client_id: c.id, object: "contact", key: "notes_text", label: "Notes", type: "text", position: 2 },
      ])
      .select("id"),
    "define the fields",
  );
  const def = flow(
    [created],
    [
      { ...calc("n_calc0001", { object: "contact", field: "balance", op: "divide", amount: { field: "visits" } }), on_fail: { mode: "continue" } },
      { ...calc("n_calc0002", { object: "contact", field: "visits", op: "add", amount: 1 }), on_fail: { mode: "continue" } },
      { ...calc("n_calc0003", { object: "contact", field: "notes_text", op: "add", amount: 1 }), on_fail: { mode: "continue" } },
    ],
  );
  const empty = await workflow(c, "Divide", def);
  const ana = await contact(c.id, { custom: { balance: 1_000, visits: 0 } });
  const bo = await contact(c.id, { first_name: "Bo", custom: { balance: 1_000 } });
  await tick();
  expect((await contactRow(ana)).custom).toEqual({ balance: 1_000, visits: 1 });
  const reasons = async (contactId: number) => (await history((await runsOf(empty, contactId))[0]!.id)).filter((line) => line.kind === "step_failed").map((line) => line.reason_code);
  expect(await reasons(ana)).toEqual(["CALC_DIVIDE_BY_ZERO", "CALC_TYPE"]);
  expect(await reasons(bo)).toEqual(["CALC_EMPTY", "CALC_EMPTY", "CALC_TYPE"]);
  expect((await contactRow(bo)).custom).toEqual({ balance: 1_000 });
  expect([reasonText("CALC_DIVIDE_BY_ZERO"), reasonText("CALC_TYPE"), reasonText("CALC_EMPTY")]).toEqual([
    "a calculation divided by zero",
    "the calculation does not fit the field's type",
    "a field it calculates with is empty",
  ]);
});

test("a funding client's calculation keeps no amount in the run's values or history (EN10)", async () => {
  const c = await client("Funding calc", { pack_key: "funding" });
  ok(await admin.from("field_definitions").insert({ client_id: c.id, object: "contact", key: "fee_due", label: "Fee due", type: "money", position: 0 }).select("id"), "define the field");
  const id = await workflow(c, "Fee", flow([created], [calc("n_calc0001", { object: "contact", field: "fee_due", op: "multiply", amount: 1.5 })]));
  const ana = await contact(c.id, { custom: { fee_due: 99_999 } });
  await tick();
  expect((await contactRow(ana)).custom).toEqual({ fee_due: 149_999 }); // 1499.985 dollars, half away from zero
  const [run] = await runsOf(id, ana);
  const full = ok(await admin.from("enrollments").select("vars").eq("id", run!.id).single(), "read the run");
  expect(full.vars).toEqual({});
  const details = (await history(run!.id)).map((line) => line.detail as Record<string, unknown>);
  expect(details.flatMap((detail) => Object.keys(detail))).not.toContain("value");
  expect(JSON.stringify(details)).not.toMatch(/149999|99999|1499\.99/);
});
