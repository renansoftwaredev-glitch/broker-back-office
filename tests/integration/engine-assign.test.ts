// "Assign an owner" by turns (Task 68) end to end against the local Supabase: the engine picks the next person of the step's split and
// makes them the owner in the step's own engine_apply, under the run's lease, so a retried step never picks twice and two ticks at once
// keep the split exact. Nobody in the step who still reaches the client fails the step with NO_ASSIGNEE into its on_fail (a task).
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import type { TablesInsert } from "@/lib/database.types";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;
let owner: Member;
let adminMember: Member;

const OWN = "n_own0001";
const created = { id: "t_created1", kind: "contact.created", params: {} };
const flow = (nodes: WorkflowNode[]): WorkflowDefinition => ({
  schema: 1,
  triggers: [created],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});
const rotate = (userIds: string[], onlyUnassigned = true): WorkflowNode => ({
  id: OWN,
  type: "action",
  kind: "assign_owner",
  params: { mode: "rotate", users: userIds.map((user_id) => ({ user_id, weight: 1 })), only_unassigned: onlyUnassigned },
});
const tag = (id: string, value: string): WorkflowNode => ({ id, type: "action", kind: "add_tag", params: { tag: value } });

async function client(name: string) {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name }).select("id").single(), "make a client");
}
async function contact(clientId: number, values: Partial<TablesInsert<"contacts">> = {}): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", ...values }).select("id").single(), "make a contact").id;
}
const ownerOf = async (contactId: number) => ok(await admin.from("contacts").select("owner_user_id, tags").eq("id", contactId).single(), "read a contact");
async function runOf(workflowId: number, contactId: number) {
  return ok(await admin.from("enrollments").select("id, status").eq("workflow_id", workflowId).eq("contact_id", contactId).single(), "read a run");
}
async function history(runId: number) {
  return ok(await admin.from("enrollment_events").select("kind, reason_code, detail, node_id").eq("enrollment_id", runId).order("id"), "read the history");
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  // an owner and an admin of the agency reach every client of it
  owner = await fx.owner();
  adminMember = await fx.member("admin");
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

test("only unassigned skips a contact that already has an owner", async () => {
  const c = await client("Only new");
  const { workflowId } = await publishWorkflow(fx, c, flow([rotate([owner.id, adminMember.id])]));
  const had = await contact(c.id, { first_name: "Had", owner_user_id: adminMember.id });
  const fresh = await contact(c.id, { first_name: "Fresh" });
  await tick();
  expect((await ownerOf(had)).owner_user_id).toBe(adminMember.id);
  // the skip picked no one, so the first pick of the split went to the first person in the step
  expect((await ownerOf(fresh)).owner_user_id).toBe(owner.id);
  const skipped = await runOf(workflowId, had);
  expect(skipped.status).toBe("completed");
  expect((await history(skipped.id)).find((line) => line.kind === "step_done" && line.node_id === OWN)?.detail).toEqual({ kind: "owner_rotate", skipped: "has_owner" });
});

test("two ticks at once give 10 leads 5 and 5 to two people", async () => {
  const c = await client("Split");
  await publishWorkflow(fx, c, flow([rotate([owner.id, adminMember.id])]));
  ok(await admin.from("contacts").insert(Array.from({ length: 10 }, (_, i) => ({ client_id: c.id, first_name: `Lead${i}` }))).select("id"), "make contacts");
  await Promise.all([tick(), tick()]);
  const rows = ok(await admin.from("contacts").select("owner_user_id").eq("client_id", c.id), "read the owners");
  const per = (id: string) => rows.filter((row) => row.owner_user_id === id).length;
  expect([per(owner.id), per(adminMember.id)]).toEqual([5, 5]);
  expect(ok(await admin.from("enrollments").select("status").eq("client_id", c.id), "read the runs").map((run) => run.status)).toEqual(Array(10).fill("completed"));
});

test("nobody left to assign makes the on_fail task", async () => {
  const c = await client("Nobody");
  const first = await fx.member("staff", [c.id]);
  const second = await fx.member("staff", [c.id]);
  const { workflowId } = await publishWorkflow(fx, c, flow([rotate([first.id, second.id]), tag("n_tag0001", "after_owner")]));
  // both people in the step are taken off the client before a lead comes in
  ok(await admin.from("client_assignments").delete().eq("client_id", c.id).select("id"), "unassign the staff");
  const lead = await contact(c.id);
  await tick();
  const row = await ownerOf(lead);
  expect(row.owner_user_id).toBeNull();
  const tasks = ok(await admin.from("tasks").select("title, contact_id").eq("client_id", c.id), "read the tasks");
  expect(tasks).toEqual([{ title: "Nobody to assign: check the people in this step", contact_id: lead }]);
  // the default on_fail makes the task and goes on: the lead still gets the rest of the workflow
  expect(row.tags).toContain("after_owner");
  const run = await runOf(workflowId, lead);
  expect(run.status).toBe("completed");
  expect((await history(run.id)).filter((line) => line.kind === "step_failed").map((line) => line.reason_code)).toEqual(["NO_ASSIGNEE"]);
});

test("an older { user_id } step still makes that one person the owner", async () => {
  const c = await client("Older");
  await publishWorkflow(fx, c, flow([{ id: OWN, type: "action", kind: "assign_owner", params: { user_id: adminMember.id } }]));
  const lead = await contact(c.id);
  await tick();
  expect((await ownerOf(lead)).owner_user_id).toBe(adminMember.id);
});
