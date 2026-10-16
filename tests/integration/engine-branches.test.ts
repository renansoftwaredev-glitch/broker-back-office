// If/else on the run's records (Task 73) end to end against the local Supabase: the executor reads the contact and the deal once per
// visit and takes the first path whose conditions hold; "workflow trigger is" reads the trigger the run was started by
// (enrollments.trigger_id); and a branch on contact fields agrees with the contact list's own filter (contacts_in_segment).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { type BranchWhen, branchWhenSchema, loadFacts, matchesWhen } from "@/lib/automation/conditions";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import type { Json, TablesInsert } from "@/lib/database.types";
import type { SegmentFilter } from "@/lib/segments/schema";
import { addDays, localDate, wallClockToIso } from "@/lib/time";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;
let owner: Member;

const tag = (id: string, value: string): WorkflowNode => ({ id, type: "action", kind: "add_tag", params: { tag: value } });
const flow = (triggers: WorkflowDefinition["triggers"], nodes: WorkflowNode[], subject: WorkflowDefinition["settings"]["subject"] = "contact"): WorkflowDefinition => ({
  schema: 1,
  triggers,
  settings: { subject, reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});
const ifElse = (when: BranchWhen, yes: string, no: string): WorkflowNode => ({ id: "n_if000001", type: "if_else", branches: [{ label: "Yes", when, nodes: [tag("n_yes00001", yes)] }], else: [tag("n_no000001", no)] });

async function client(name: string, timezone = "America/Chicago") {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name, timezone }).select("id").single(), "make a client");
}
async function contact(clientId: number, values: Partial<TablesInsert<"contacts">> = {}): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", ...values }).select("id").single(), "make a contact").id;
}
const tagsOf = async (contactId: number) => ok(await admin.from("contacts").select("tags").eq("id", contactId).single(), "read a contact").tags;
// A lead event as webhook_delivery adds one (EN51: `created` when the delivery made the contact)
async function lead(clientId: number, contactId: number, created: boolean) {
  const match = { source: "webhook", ...(created ? { created: true } : {}) };
  ok(await admin.rpc("engine_event_add", { p_client_id: clientId, p_kind: "lead.received", p_source: "test", p_external_id: randomUUID(), p_subject_type: "contact", p_subject_id: contactId, p_contact_id: contactId, p_payload: { match } }), "add a lead event");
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

test("a branch on deal value sends big deals one way and small deals the other", async () => {
  const c = await client("Deal sizes");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c.id, key: "sales", name: "Sales" }).select("id").single(), "make a pipeline");
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: c.id, pipeline_id: pipeline.id, key: "new", name: "New" }).select("id").single(), "make a stage");
  const bigDeal: BranchWhen = { any: [{ all: [{ field: "deal.value_cents", op: "gte", value: 500000 }] }] };
  const { workflowId } = await publishWorkflow(fx, c, flow([{ id: "t_stage001", kind: "opportunity.stage_entered", params: { pipeline_key: "sales" } }], [ifElse(bigDeal, "big", "small")], "opportunity"));
  const [bigBuyer, smallBuyer] = [await contact(c.id, { first_name: "Big" }), await contact(c.id, { first_name: "Small" })];
  const deal = (contactId: number, value_cents: number) => ({ client_id: c.id, pipeline_id: pipeline.id, stage_id: stage.id, contact_id: contactId, name: "Deal", value_cents });
  ok(await admin.from("opportunities").insert([deal(bigBuyer, 500000), deal(smallBuyer, 499999)]).select("id"), "make the deals");
  await tick();
  expect(await tagsOf(bigBuyer)).toEqual(["big"]);
  expect(await tagsOf(smallBuyer)).toEqual(["small"]);
  const runs = ok(await admin.from("enrollments").select("id, contact_id").eq("workflow_id", workflowId), "read the runs");
  const lines = ok(await admin.from("enrollment_events").select("enrollment_id, detail").in("enrollment_id", runs.map((run) => run.id)).eq("kind", "branch"), "read the branch lines");
  const lineOf = (contactId: number) => lines.find((line) => line.enrollment_id === runs.find((run) => run.contact_id === contactId)?.id)?.detail;
  expect([lineOf(bigBuyer), lineOf(smallBuyer)]).toEqual([{ branch: 0 }, { branch: "else" }]);
});

// EN71: a contact's run reads the contact's most recently updated deal of any status (so "the deal is won" can hold); a deal's run its own.
test("a contact's run reads its most recently updated deal, open or closed", async () => {
  const c = await client("Open deals");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c.id, key: "sales", name: "Sales" }).select("id").single(), "make a pipeline");
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: c.id, pipeline_id: pipeline.id, key: "new", name: "New" }).select("id").single(), "make a stage");
  const ana = await contact(c.id);
  const deal = (value_cents: number, status: string, updated_at: string) => ({ client_id: c.id, pipeline_id: pipeline.id, stage_id: stage.id, contact_id: ana, name: "Deal", value_cents, status, updated_at });
  const [older] = ok(
    await admin
      .from("opportunities")
      .insert([deal(900000, "open", "2026-01-01T00:00:00Z"), deal(2500, "open", "2026-03-01T00:00:00Z"), { ...deal(1000, "lost", "2026-06-01T00:00:00Z"), closed_at: "2026-06-01T00:00:00Z" }])
      .select("id")
      .order("id"),
    "make the deals",
  );
  const facts = (subject_type: "contact" | "opportunity", subject_id: number) => loadFacts(admin, { client_id: c.id, contact_id: ana, subject_type, subject_id, trigger_id: null }, Date.now(), "America/Chicago");
  // the lost deal was updated last
  expect((await facts("contact", ana)).deal).toEqual({ pipeline_key: "sales", stage_key: "new", stage_kind: "open", first_stage: true, status: "lost", value_cents: 1000, created_at: expect.any(String), custom: {} });
  // a deal's own run reads that deal, whatever else its contact has
  expect((await facts("opportunity", older!.id)).deal).toMatchObject({ value_cents: 900000 });
  // a contact with no deal has none
  ok(await admin.from("opportunities").delete().eq("contact_id", ana).select("id"), "delete the deals");
  expect((await facts("contact", ana)).deal).toBeNull();
});

// Task 100 fix round 1 (I2): "Deal in its first stage" is whether the deal sits in its pipeline's first open stage (lowest position, then id),
// where a new deal is placed; moved on, it no longer holds.
test("a deal is in its first stage until it moves on", async () => {
  const c = await client("First stages");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c.id, key: "sales", name: "Sales" }).select("id").single(), "make a pipeline");
  const stages = ok(
    await admin
      .from("pipeline_stages")
      .insert([
        { client_id: c.id, pipeline_id: pipeline.id, key: "lost", name: "Lost", position: 0, kind: "lost" },
        { client_id: c.id, pipeline_id: pipeline.id, key: "contacted", name: "Contacted", position: 2, kind: "open" },
        { client_id: c.id, pipeline_id: pipeline.id, key: "new_lead", name: "New lead", position: 1, kind: "open" },
      ])
      .select("id, key"),
    "make the stages",
  );
  const stage = (key: string) => stages.find((s) => s.key === key)!.id;
  const ana = await contact(c.id);
  const deal = ok(await admin.from("opportunities").insert({ client_id: c.id, pipeline_id: pipeline.id, stage_id: stage("new_lead"), contact_id: ana, name: "Deal" }).select("id").single(), "make a deal");
  const facts = () => loadFacts(admin, { client_id: c.id, contact_id: ana, subject_type: "contact", subject_id: ana, trigger_id: null }, Date.now(), "America/Chicago");
  const moved: BranchWhen = { any: [{ all: [{ field: "deal.first_stage", op: "eq", value: "false" }] }] };
  expect((await facts()).deal).toMatchObject({ stage_key: "new_lead", first_stage: true });
  expect(matchesWhen(moved, await facts())).toBe(false);
  ok(await admin.from("opportunities").update({ stage_id: stage("contacted") }).eq("id", deal.id).select("id"), "move the deal");
  expect((await facts()).deal).toMatchObject({ stage_key: "contacted", first_stage: false });
  expect(matchesWhen(moved, await facts())).toBe(true);
});

// Task 100 fix rounds 1 and 2 (I5, R1-m3): "Agreed to marketing calls" and "Agreed to service calls" are the contact's newest call (voice)
// consent of that purpose, granted, as the send gate reads a channel and purpose; Do not disturb on calls overrides both.
test("a contact agreed to marketing or service calls by their newest call consent of that purpose, unless calls are on Do not disturb", async () => {
  const c = await client("Call consent");
  const ana = await contact(c.id);
  const all = () => loadFacts(admin, { client_id: c.id, contact_id: ana, subject_type: "contact", subject_id: ana, trigger_id: null }, Date.now(), "America/Chicago");
  const facts = async () => {
    const contact = (await all()).contact!;
    return { marketing: contact.marketing_calls, service: contact.service_calls };
  };
  const consent = (purpose: string, status: string, minutesAgo: number, channel = "voice") =>
    ({ client_id: c.id, contact_id: ana, channel, purpose, status, source: "form", captured_at: new Date(Date.now() - minutesAgo * 60_000).toISOString() });
  const record = async (row: ReturnType<typeof consent>) => ok(await admin.from("consents").insert(row).select("id"), "record a consent");
  expect(await facts()).toEqual({ marketing: false, service: false }); // none recorded
  await record(consent("marketing", "granted", 40, "sms"));
  expect(await facts()).toEqual({ marketing: false, service: false }); // a text consent is not a call consent
  await record(consent("transactional", "granted", 30));
  expect(await facts()).toEqual({ marketing: false, service: true }); // service calls only: no marketing call
  expect(matchesWhen({ any: [{ all: [{ field: "contact.marketing_calls", op: "eq", value: "true" }] }] }, await all())).toBe(false);
  await record(consent("marketing", "granted", 20));
  expect(await facts()).toEqual({ marketing: true, service: true });
  expect(matchesWhen({ any: [{ all: [{ field: "contact.marketing_calls", op: "eq", value: "true" }] }] }, await all())).toBe(true);
  ok(await admin.from("contact_dnd").insert({ client_id: c.id, contact_id: ana, channel: "voice", source: "manual" }).select("id"), "turn on Do not disturb for calls");
  expect(await facts()).toEqual({ marketing: false, service: false });
  ok(await admin.from("contact_dnd").delete().eq("contact_id", ana).select("id"), "turn it off");
  await record(consent("marketing", "revoked", 10));
  expect(await facts()).toEqual({ marketing: false, service: true }); // the newest marketing row decides; the service one stands
});

// Task 100 fix round 2 (R1-I1): "Part payment of a plan" is whether the run's invoice is one payment of a split invoice (its deposit, or a
// later part); the split invoice itself is not one.
test("an invoice is a part payment when it is one payment of a split invoice", async () => {
  const c = await client("Parts");
  const ana = await contact(c.id);
  const parent = ok(await admin.from("invoices").insert({ client_id: c.id, contact_id: ana, provider: "stripe", kind: "invoice", status: "open", total_cents: 10_000 }).select("id").single(), "make an invoice");
  const deposit = ok(
    await admin.from("invoices").insert({ client_id: c.id, contact_id: ana, provider: "stripe", kind: "invoice", status: "open", total_cents: 3_000, installment_of: parent.id, installment_seq: 1 }).select("id").single(),
    "make its deposit",
  );
  const part = async (id: number) => (await loadFacts(admin, { client_id: c.id, contact_id: ana, subject_type: "invoice", subject_id: id, trigger_id: null }, Date.now(), "America/Chicago")).invoice;
  expect(await part(deposit.id)).toMatchObject({ part_payment: true });
  expect(await part(parent.id)).toMatchObject({ part_payment: false });
});

test("a branch on which trigger started the run", async () => {
  const c = await client("Trigger paths");
  const byForm: BranchWhen = { any: [{ all: [{ field: "run.trigger", op: "eq", value: "t_form01" }] }] };
  const { workflowId } = await publishWorkflow(
    fx,
    c,
    flow(
      [
        { id: "t_form01", kind: "lead.received", params: {} },
        { id: "t_tag001", kind: "contact.tag_added", params: { tag: "vip" } },
      ],
      [ifElse(byForm, "from_form", "from_tag")],
    ),
  );
  const formLead = await contact(c.id, { first_name: "Form", imported_at: new Date().toISOString() });
  const tagged = await contact(c.id, { first_name: "Tagged" });
  await lead(c.id, formLead, false);
  ok(await admin.from("contacts").update({ tags: ["vip"] }).eq("id", tagged).select("id"), "tag a contact");
  await tick();
  expect(await tagsOf(formLead)).toEqual(["from_form"]);
  expect(await tagsOf(tagged)).toEqual(["vip", "from_tag"]);
  const runs = ok(await admin.from("enrollments").select("contact_id, trigger_id").eq("workflow_id", workflowId).order("contact_id"), "read the runs");
  expect(runs).toEqual([
    { contact_id: formLead, trigger_id: "t_form01" },
    { contact_id: tagged, trigger_id: "t_tag001" },
  ]);
});

// EN51: a lead that made its contact also starts "Contact created". One event, one run, and the run records the first of the workflow's
// triggers (in their order) that the event matches: here "Contact created", listed first, for a new contact; "New lead" for a lead that
// matched a contact the client already had.
test("a web lead that made its contact records the first matching trigger, and the branch follows it", async () => {
  const c = await client("Shared lead event");
  const byCreated: BranchWhen = { any: [{ all: [{ field: "run.trigger", op: "eq", value: "t_created1" }] }] };
  const { workflowId } = await publishWorkflow(
    fx,
    c,
    flow(
      [
        { id: "t_created1", kind: "contact.created", params: {} },
        { id: "t_form01", kind: "lead.received", params: {} },
      ],
      [ifElse(byCreated, "as_created", "as_lead")],
    ),
  );
  const fresh = await contact(c.id, { first_name: "Fresh", imported_at: new Date().toISOString() });
  const known = await contact(c.id, { first_name: "Known", imported_at: new Date().toISOString() });
  await lead(c.id, fresh, true);
  await lead(c.id, known, false);
  await tick();
  expect(await tagsOf(fresh)).toEqual(["as_created"]);
  expect(await tagsOf(known)).toEqual(["as_lead"]);
  const runs = ok(await admin.from("enrollments").select("contact_id, trigger_id").eq("workflow_id", workflowId).order("contact_id"), "read the runs");
  expect(runs).toEqual([
    { contact_id: fresh, trigger_id: "t_created1" },
    { contact_id: known, trigger_id: "t_form01" },
  ]);
});

// 12 filters x 6 contacts: what a branch decides for a contact equals that contact's membership of the contact list's filter, called the
// way a member calls it (an aal2 owner: the service role cannot run contacts_in_segment). Values sit far from every day boundary, so the
// client's zone (the branch) and the database's (the list) agree on them.
test("contact conditions agree with contacts_in_segment", async () => {
  const c = await client("Agreement");
  ok(
    await admin
      .from("field_definitions")
      .insert([
        { client_id: c.id, object: "contact", key: "budget", label: "Budget", type: "number" },
        { client_id: c.id, object: "contact", key: "renewal", label: "Renewal", type: "date" },
        { client_id: c.id, object: "contact", key: "colours", label: "Colours", type: "multi-select", options: ["red", "blue"] },
        { client_id: c.id, object: "contact", key: "member", label: "Member", type: "boolean" },
        { client_id: c.id, object: "contact", key: "notes", label: "Notes", type: "text" },
      ])
      .select("id"),
    "make the custom fields",
  );
  const today = localDate(new Date(), "America/Chicago");
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const rows: Partial<TablesInsert<"contacts">>[] = [
    { first_name: "One", email: "one@example.test", phone: "+13125550101", source: "web", tags: ["vip", "hot"], custom: { budget: 5000, renewal: addDays(today, -100), colours: ["red"], member: true, notes: "gold" } },
    { first_name: "Two", email: "", source: null, tags: [], custom: {} },
    { first_name: "Three", email: "three@example.test", source: "Web", tags: ["hot"], custom: { budget: 100, renewal: addDays(today, 5), colours: [], member: false } },
    { first_name: "Four", email: null, phone: null, source: "", tags: ["vip"], custom: { budget: 0, notes: "" } },
    { first_name: "Five", source: "referral", tags: ["cold"], created_at: daysAgo(40), custom: { renewal: addDays(today, -10), colours: ["blue"] } },
    { first_name: "Six", email: "six@example.test", tags: ["vip"], custom: { budget: 99999.5, member: false } },
  ];
  const ids: number[] = [];
  for (const row of rows) ids.push(await contact(c.id, { ...row, imported_at: new Date().toISOString() }));

  const filters: SegmentFilter[] = [
    { all: [{ field: "tags", op: "contains", value: "vip" }] },
    { all: [{ field: "tags", op: "is_empty" }] },
    { all: [{ field: "email", op: "is_empty" }] },
    { all: [{ field: "email", op: "eq", value: "one@example.test" }] },
    { all: [{ field: "source", op: "neq", value: "web" }] },
    { all: [{ field: "created_at", op: "older_than_days", value: 30 }] },
    { all: [{ field: "created_at", op: "newer_than_days", value: 30 }, { field: "source", op: "not_empty" }] },
    { all: [{ field: "custom.budget", op: "gte", value: 100 }] },
    { all: [{ field: "custom.budget", op: "lte", value: 0 }, { field: "tags", op: "contains", value: "vip" }] },
    { all: [{ field: "custom.renewal", op: "older_than_days", value: 30 }] },
    { all: [{ field: "custom.colours", op: "eq", value: "red" }, { field: "custom.member", op: "eq", value: true }] },
    { all: [{ field: "custom.notes", op: "is_empty" }, { field: "custom.colours", op: "neq", value: "blue" }] },
  ];
  await agree(c.id, "America/Chicago", ids, filters);
});

// For each filter: what a branch decides for each contact equals the contact list's answer, both for the whole client and asked one contact
// at a time (E1's p_contact_id, the engine's trigger-filter form). Returns the branch's answers.
async function agree(clientId: number, zone: string, ids: number[], filters: SegmentFilter[]): Promise<boolean[][]> {
  const now = Date.now();
  const facts = await Promise.all(ids.map((id) => loadFacts(owner.client, { client_id: clientId, contact_id: id, subject_type: "contact", subject_id: id, trigger_id: null }, now, zone)));
  const answers: boolean[][] = [];
  for (const filter of filters) {
    const list = async (contactId?: number) => {
      const { data, error } = await owner.client.rpc("contacts_in_segment", { p_client_id: clientId, p_filter: filter as unknown as Json, ...(contactId ? { p_contact_id: contactId } : {}) }).select("id");
      if (error) throw new Error(`contacts_in_segment: ${error.code}`);
      return new Set((data ?? []).map((row) => row.id));
    };
    const members = await list();
    const one = await Promise.all(ids.map(async (id) => (await list(id)).has(id)));
    const when = branchWhenSchema.parse(filter); // the v1 filter, every field prefixed "contact."
    const branch = facts.map((f) => matchesWhen(when, f));
    expect(branch, JSON.stringify(filter)).toEqual(ids.map((id) => members.has(id)));
    expect(one, `${JSON.stringify(filter)}, one contact at a time`).toEqual(branch);
    answers.push(branch);
  }
  return answers;
}

// EN70: a day is the client's, in the contact list as in a branch. The client's zone is one whose date differs from UTC's right now
// (Kiritimati is UTC+14, Pago Pago UTC-11: one of them always does), and each value sits on the client's own day boundary, so counting in
// UTC would put some contacts on the other side.
test("contact conditions agree with contacts_in_segment across the client's midnight (EN70)", async () => {
  const now = new Date();
  const zone = localDate(now, "Pacific/Kiritimati") !== now.toISOString().slice(0, 10) ? "Pacific/Kiritimati" : "Pacific/Pago_Pago";
  const c = await client("Client day", zone);
  ok(await admin.from("field_definitions").insert({ client_id: c.id, object: "contact", key: "renewal", label: "Renewal", type: "date" }).select("id"), "make the custom field");
  const today = localDate(now, zone);
  const midnight = Date.parse(wallClockToIso(`${addDays(today, -30)}T00:00`, zone)!); // the client's midnight 30 days back
  const rows: Partial<TablesInsert<"contacts">>[] = [
    { first_name: "Renews30", custom: { renewal: addDays(today, -30) } },
    { first_name: "Renews31", custom: { renewal: addDays(today, -31) } },
    { first_name: "MadeBefore", created_at: new Date(midnight - 60_000).toISOString() }, // 11:59 PM there, 31 days back
    { first_name: "MadeAfter", created_at: new Date(midnight + 60_000).toISOString() }, // 12:01 AM there, 30 days back
  ];
  const ids: number[] = [];
  for (const row of rows) ids.push(await contact(c.id, { ...row, imported_at: now.toISOString() }));
  const answers = await agree(c.id, zone, ids, [
    { all: [{ field: "custom.renewal", op: "older_than_days", value: 30 }] },
    { all: [{ field: "custom.renewal", op: "newer_than_days", value: 30 }] },
    { all: [{ field: "created_at", op: "older_than_days", value: 30 }] },
    { all: [{ field: "created_at", op: "newer_than_days", value: 30 }] },
    { all: [{ field: "created_at", op: "gte", value: addDays(today, -30) }] }, // a date alone: its midnight there
  ]);
  expect(answers).toEqual([
    [false, true, false, false],
    [true, false, false, false],
    [false, false, true, false],
    [true, true, false, true],
    [true, true, false, true],
  ]);
});

// Task 22: the run's appointment (its subject) is a record a branch reads, with the five statuses as its choices.
test('a branch on "appointment status is confirmed" takes the confirmed path', async () => {
  const c = await client("Appointment paths");
  const confirmed: BranchWhen = { any: [{ all: [{ field: "appointment.status", op: "eq", value: "confirmed" }] }] };
  await publishWorkflow(fx, c, flow([{ id: "t_booked01", kind: "appointment.booked", params: {} }], [ifElse(confirmed, "confirmed", "unconfirmed")], "appointment"));
  const [sure, unsure] = [await contact(c.id, { first_name: "Sure" }), await contact(c.id, { first_name: "Unsure" })];
  const start = new Date(Date.now() + 86_400_000).toISOString();
  const end = new Date(Date.now() + 90_000_000).toISOString();
  ok(
    await admin.from("appointments").insert([
      { client_id: c.id, contact_id: sure, title: "Visit", starts_at: start, ends_at: end, status: "confirmed" },
      { client_id: c.id, contact_id: unsure, title: "Visit", starts_at: start, ends_at: end, status: "booked" },
    ]).select("id"),
    "book the appointments",
  );
  await tick();
  expect(await tagsOf(sure)).toEqual(["confirmed"]);
  expect(await tagsOf(unsure)).toEqual(["unconfirmed"]);
  // a contact's run reads the contact's next booked or confirmed appointment [A]
  const facts = await loadFacts(admin, { client_id: c.id, contact_id: sure, subject_type: "contact", subject_id: sure, trigger_id: null }, Date.now(), "America/Chicago");
  expect(facts.appointment).toEqual({ status: "confirmed", starts_at: expect.any(String), title: "Visit" });
  expect(matchesWhen(confirmed, facts)).toBe(true);
});
