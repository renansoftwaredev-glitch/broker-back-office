// Lead scoring (Task 71) end to end against the local Supabase: a processed event scores its contact (private.apply_scoring), a change of
// score starts "Score changed" workflows whose filter holds (contacts_in_segment's "score"), and an if/else reads contact.score.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { type BranchWhen, loadFacts } from "@/lib/automation/conditions";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { Fixture, localAdmin, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;

const tag = (id: string, value: string): WorkflowNode => ({ id, type: "action", kind: "add_tag", params: { tag: value } });
const flow = (triggers: WorkflowDefinition["triggers"], nodes: WorkflowNode[]): WorkflowDefinition => ({
  schema: 1,
  triggers,
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});

async function client(name: string) {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name, timezone: "America/Chicago" }).select("id").single(), "make a client");
}
async function contact(clientId: number, first_name: string): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name, imported_at: new Date().toISOString() }).select("id").single(), "make a contact").id;
}
const tagsOf = async (contactId: number) => ok(await admin.from("contacts").select("tags").eq("id", contactId).single(), "read a contact").tags;
async function event(clientId: number, contactId: number, kind: string) {
  ok(
    await admin.rpc("engine_event_add", { p_client_id: clientId, p_kind: kind, p_source: "test", p_external_id: randomUUID(), p_subject_type: "contact", p_subject_id: contactId, p_contact_id: contactId, p_payload: { match: {} } }),
    `add a ${kind} event`,
  );
}
const scoreOf = async (contactId: number) => (await admin.from("contact_scores").select("score").eq("contact_id", contactId).maybeSingle()).data?.score ?? 0;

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

test("a workflow filtered on score >= 30 starts when a payment lifts the score past 30", async () => {
  const c = await client("Hot leads");
  ok(
    await admin.from("scoring_rules").insert([
      { client_id: c.id, event_kind: "appointment.booked", points: 10 },
      { client_id: c.id, event_kind: "payment.received", points: 20 },
    ]).select("id"),
    "add the rules",
  );
  await publishWorkflow(fx, c, flow([{ id: "t_score001", kind: "contact.score_changed", params: {}, filter: { all: [{ field: "score", op: "gte", value: 30 }] } }], [tag("n_hot00001", "hot")]));
  const ana = await contact(c.id, "Ana");
  await event(c.id, ana, "appointment.booked");
  await tick();
  await tick(); // the "Score changed" event the first tick made
  expect(await scoreOf(ana)).toBe(10);
  expect(await tagsOf(ana)).toEqual([]); // 10 is below the filter
  await event(c.id, ana, "payment.received");
  await tick();
  await tick();
  expect(await scoreOf(ana)).toBe(30);
  expect(await tagsOf(ana)).toEqual(["hot"]);
  const reasons = ok(await admin.from("score_events").select("event_kind, points").eq("contact_id", ana).order("id"), "read the reasons");
  expect(reasons).toEqual([
    { event_kind: "appointment.booked", points: 10 },
    { event_kind: "payment.received", points: 20 },
  ]);
});

test("a branch on score at least 30 takes the hot path", async () => {
  const c = await client("Score paths");
  const hot: BranchWhen = { any: [{ all: [{ field: "contact.score", op: "gte", value: 30 }] }] };
  await publishWorkflow(
    fx,
    c,
    flow([{ id: "t_form01", kind: "lead.received", params: {} }], [{ id: "n_if000001", type: "if_else", branches: [{ label: "Hot", when: hot, nodes: [tag("n_yes00001", "hot")] }], else: [tag("n_no000001", "cold")] }]),
  );
  const [warm, cold] = [await contact(c.id, "Warm"), await contact(c.id, "Cold")];
  ok(await admin.from("contact_scores").insert({ client_id: c.id, contact_id: warm, score: 35 }).select("id"), "score a contact");
  await event(c.id, warm, "lead.received");
  await event(c.id, cold, "lead.received");
  await tick();
  expect(await tagsOf(warm)).toEqual(["hot"]);
  expect(await tagsOf(cold)).toEqual(["cold"]); // no score row reads as 0
  const facts = await loadFacts(admin, { client_id: c.id, contact_id: cold, subject_type: "contact", subject_id: cold, trigger_id: null }, Date.now(), "America/Chicago");
  expect(facts.contact).toMatchObject({ score: 0 });
});
