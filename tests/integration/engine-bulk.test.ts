// Adding contacts to a workflow in bulk (Task 77) end to end against the local Supabase: an owner (signed in at aal2) adds a list now,
// at a set time or in batches; each contact's manual event waits for its batch time (not_before), the engine tick starts it, the send
// gate still decides every message, and the run log says who added the contact and from which list.
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { startReason } from "@/lib/automation/describe";
import type { Json, TablesInsert } from "@/lib/database.types";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { fakeSms, publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;
let owner: Member;

const manual = { id: "t_manual01", kind: "manual", params: {} };
const flow = (nodes: WorkflowNode[]): WorkflowDefinition => ({
  schema: 1,
  triggers: [manual],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});
const tag = (id: string, value: string): WorkflowNode => ({ id, type: "action", kind: "add_tag", params: { tag: value } });

async function client(name: string) {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name, timezone: "America/Chicago" }).select("id").single(), "make a client");
}
async function contacts(clientId: number, n: number, values: Partial<TablesInsert<"contacts">> = {}): Promise<number[]> {
  const rows = Array.from({ length: n }, (_, i) => ({ client_id: clientId, first_name: `Pat${i + 1}`, ...values }));
  return ok(await admin.from("contacts").insert(rows).select("id").order("id"), "make contacts").map((c) => c.id);
}
const runsOf = async (workflowId: number) =>
  ok(await admin.from("enrollments").select("id, contact_id, status, started_by, job_id, trigger_id, test").eq("workflow_id", workflowId).order("contact_id"), "read the runs");
const tagsOf = async (contactId: number) => ok(await admin.from("contacts").select("tags").eq("id", contactId).single(), "read a contact").tags;

type Selection = { ids: number[] } | { segment_id: number } | { filter: Json };
async function bulkAdd(workflowId: number, selection: Selection, label: string, opts: { at?: Date; batch?: [number, number] } = {}): Promise<number> {
  const { data, error } = await owner.client.rpc("enrollment_job_create", {
    p_workflow_id: workflowId,
    p_selection: selection as Json,
    p_selection_label: label,
    // null, never left out: PostgREST finds a function by the names it is given
    p_start_at: (opts.at?.toISOString() ?? null) as string,
    p_batch_size: (opts.batch?.[0] ?? null) as number,
    p_every_minutes: (opts.batch?.[1] ?? null) as number,
  });
  if (error) throw new Error(`could not add in bulk: ${error.code}`);
  return data;
}
async function status(jobId: number) {
  const { data, error } = await owner.client.rpc("enrollment_job_status", { p_job_id: jobId });
  if (error) throw new Error(`could not read the status: ${error.code}`);
  return data[0]!;
}

beforeAll(async () => {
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
});

test("a scheduled bulk add starts nothing before its time and every contact after it", async () => {
  const c = await client("Scheduled");
  const { workflowId } = await publishWorkflow(fx, c, flow([tag("n_tag00001", "reviewed")]));
  const ids = await contacts(c.id, 3);
  const at = new Date(Date.now() + 120 * 60_000);
  const job = await bulkAdd(workflowId, { ids }, "Chosen contacts", { at });

  await tick();
  expect(await runsOf(workflowId)).toEqual([]);
  const waiting = await status(job);
  expect(waiting).toMatchObject({ pending: 3, started: 0, skipped: 0 });
  expect(new Date(waiting.next_at!).getTime()).toBe(at.getTime());
  fx.advanceBulkAdd(job, 119); // a minute before its time
  await tick();
  expect(await runsOf(workflowId)).toEqual([]);

  fx.advanceBulkAdd(job, 1);
  await tick();
  const runs = await runsOf(workflowId);
  expect(runs.map((r) => [r.contact_id, r.status, r.job_id, r.started_by])).toEqual(ids.map((id) => [id, "completed", job, owner.id]));
  for (const id of ids) expect(await tagsOf(id)).toEqual(["reviewed"]);
  expect(await status(job)).toEqual({ pending: 0, started: 3, skipped: 0, next_at: null });
});

test("a drip of 3 batches starts one batch per interval", async () => {
  const c = await client("Drip");
  const { workflowId } = await publishWorkflow(fx, c, flow([tag("n_tag00001", "dripped")]));
  const ids = await contacts(c.id, 6);
  const job = await bulkAdd(workflowId, { ids }, "Chosen contacts", { batch: [2, 60 * 24] }); // 2 a day, from now

  await tick();
  expect((await runsOf(workflowId)).map((r) => r.contact_id)).toEqual(ids.slice(0, 2));
  expect(await status(job)).toMatchObject({ pending: 4, started: 2, skipped: 0 });
  fx.advanceBulkAdd(job, 60 * 24 - 1); // a minute short of the second day: nothing more
  await tick();
  expect(await runsOf(workflowId)).toHaveLength(2);
  fx.advanceBulkAdd(job, 1);
  await tick();
  expect((await runsOf(workflowId)).map((r) => r.contact_id)).toEqual(ids.slice(0, 4));
  fx.advanceBulkAdd(job, 60 * 24);
  await tick();
  const runs = await runsOf(workflowId);
  expect(runs.map((r) => [r.contact_id, r.status])).toEqual(ids.map((id) => [id, "completed"]));
  expect(await status(job)).toEqual({ pending: 0, started: 6, skipped: 0, next_at: null });
});

// A zone where it is 12:00–18:59 now, so a text's quiet window is open whenever the test runs (as engine.test.ts picks one).
const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
function openZone(): string {
  const hour = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const zone = ZONES.find((z) => hour(z) >= 12 && hour(z) <= 18);
  if (!zone) throw new Error("no zone is between 12:00 and 18:59 now");
  return zone;
}

test("the send gate still applies: a contact without consent gets no text and the run goes on", async () => {
  const c = await client("Consent");
  ok(await admin.from("messaging_settings").insert({ client_id: c.id, sms_provider: "twilio", a2p_status: "approved", a2p_provider: "twilio" }).select("client_id"), "text through Twilio");
  const offer: WorkflowNode = { id: "n_text0001", type: "action", kind: "send_sms", params: { body: "Our spring tune-up is open for booking." }, purpose: "marketing" };
  const { workflowId } = await publishWorkflow(fx, c, flow([offer, tag("n_tag00001", "after")]));
  const timezone = openZone();
  const [agreed, notAgreed] = [
    ...(await contacts(c.id, 1, { first_name: "Ana", phone: "+12125550101", timezone })),
    ...(await contacts(c.id, 1, { first_name: "Bo", phone: "+12125550102", timezone })),
  ] as [number, number];
  ok(await admin.from("consents").insert({ client_id: c.id, contact_id: agreed, channel: "sms", purpose: "marketing", status: "granted", source: "test" }).select("id"), "record consent");

  // the preview says so first; it holds nothing back itself
  const { data: preview } = await owner.client.rpc("enrollment_job_preview", { p_workflow_id: workflowId, p_selection: { ids: [agreed, notAgreed] } });
  expect(preview?.[0]).toEqual({ total: 2, already_in: 0, filtered_out: 0, no_marketing_sms: 1, no_marketing_email: 2, reentry: "after_end" });
  await bulkAdd(workflowId, { ids: [agreed, notAgreed] }, "Chosen contacts");
  const sms = fakeSms();
  await tick({ providers: { sms: sms.sender } });

  expect(sms.sent.map((m) => m.to)).toEqual(["+12125550101"]);
  const runs = await runsOf(workflowId);
  expect(runs.map((r) => [r.contact_id, r.status])).toEqual([
    [agreed, "completed"],
    [notAgreed, "completed"],
  ]);
  expect(await tagsOf(notAgreed)).toEqual(["after"]);
  const blocked = ok(await admin.from("enrollment_events").select("kind, reason_code").eq("enrollment_id", runs[1]!.id).eq("kind", "blocked"), "read the history");
  expect(blocked).toEqual([{ kind: "blocked", reason_code: "NO_CONSENT" }]);
});

test("the run log says Added in bulk by the owner, with the list's name", async () => {
  const c = await client("Run log");
  const def = flow([tag("n_tag00001", "reviewed")]);
  const { workflowId } = await publishWorkflow(fx, c, def);
  await contacts(c.id, 2, { tags: ["last-year"] });
  await contacts(c.id, 1);
  const segment = ok(
    await admin.from("segments").insert({ client_id: c.id, name: "Last year's customers", filter: { all: [{ field: "tags", op: "contains", value: "last-year" }] } }).select("id").single(),
    "save a list",
  );
  const job = await bulkAdd(workflowId, { segment_id: segment.id }, "Last year's customers");
  await tick();

  const runs = await runsOf(workflowId);
  expect(runs).toHaveLength(2);
  const { data: user } = await admin.auth.admin.getUserById(owner.id);
  const email = user.user!.email!;
  const label = ok(await owner.client.from("enrollment_jobs").select("selection_label").eq("id", job).single(), "read the job").selection_label;
  const names = (id: string) => (id === owner.id ? email : "a former team member");
  for (const run of runs) expect(startReason(run, def, names, (id) => (id === job ? label : undefined))).toBe(`Added in bulk by ${email} (Last year's customers)`);
});
