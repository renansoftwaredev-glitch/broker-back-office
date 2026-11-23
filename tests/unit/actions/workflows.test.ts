import { beforeEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
// Ruling EN970 (F2-P): no client here is one of Trifecta's own agency's (the read is the service role's, which these tests do not have)
vi.mock("@/lib/clients/own-agency", () => ({ getOwnAgencyClient: async () => false, isOwnAgencyClient: async () => false }));

import { CONFLICT_MESSAGE } from "@/components/use-auto-save";
import { CODE_MESSAGES, dbFailure } from "@/lib/actions/common";
import { parseDefinition } from "@/lib/automation/definition";
import { splitPath, splitSeed } from "@/lib/automation/split";
import {
  addTemplate, cancelBulkAdd, createDraftWorkflow, createFolder, createWorkflow, deleteFolder, deleteWorkflow, duplicateWorkflow, findContactRuns, moveFolder, moveRunsToCurrent, moveToFolder, previewBulkAdd, renameFolder, publishWorkflow, removeRuns, restoreWorkflow,
  restoreWorkflowVersion, retryRuns, runWorkflowTest, saveWorkflowDraft, setWorkflowEnabled, skipRuns, startBulkAdd, startManualRun, markReplied,
} from "@/lib/actions/workflows";
import { loadAllPacks } from "@/lib/packs/load";
import { fake } from "./fake-supabase";

const BASE = "2026-10-10T10:00:00.654321+00:00"; // the database's text, microseconds and all
const NEXT = "2026-10-10T10:00:05.000123+00:00";
const failure = (code: string, message = `raw database text for ${code}`) => ({ code, message });

const manual = { id: "t_manual01", kind: "manual", params: {} };
const draftOf = (nodes: unknown[], extra: Record<string, unknown> = {}) => ({ schema: 1, triggers: [manual], nodes, ...extra });
const task = (title?: string) => ({ id: "n_task0001", type: "action", kind: "create_task", params: title === undefined ? {} : { title } });
const email = (purpose?: string) => ({ id: "n_email001", type: "action", kind: "send_email", params: { subject: "Thanks", body: "We got your request." }, ...(purpose ? { purpose } : {}) });

// The workflow row publish and the switches read first, then the caller's role for requireClientAdmin.
function workflow(draft: unknown, packKey = "hvac", role = "owner") {
  fake.okOnce("workflows.select", { id: 5, client_id: 7, draft, updated_at: BASE, clients: { pack_key: packKey } });
  fake.ok("workflows.select", { client_id: 7, updated_at: NEXT, draft });
  fake.ok("clients.select", { agency_id: 1 });
  fake.ok("agency_members.select", { role });
}

beforeEach(() => {
  fake.reset();
});

test("creating a workflow makes a draft with one manual trigger and no steps", async () => {
  fake.ok("workflows.insert", [{ id: 12 }]);
  expect(await createWorkflow({ client_id: 7, name: " Lead follow-up " })).toEqual({ ok: true, data: { id: 12 } });
  const payload = fake.one("workflows.insert").payload as { client_id: number; name: string; draft: { triggers: { id: string }[] } };
  expect(payload).toEqual({
    client_id: 7,
    name: "Lead follow-up",
    draft: {
      schema: 1,
      triggers: [{ id: expect.stringMatching(/^t_[a-z0-9]{10}$/), kind: "manual", params: {} }],
      settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
      goals: [],
      nodes: [],
    },
  });
  expect(await createWorkflow({ client_id: 7, name: "  " })).toMatchObject({ ok: false, fieldErrors: { name: "Enter a name" } });
});

// Task 95d: "Build your own" starts from what starts it. The trigger is one of the catalog's; the name, when none is typed, is the trigger's
// sentence; who it runs for follows the trigger (fitSubject). Old callers that send a name only still get the manual trigger.
test("creating a workflow with a chosen trigger starts it from that trigger, named after it", async () => {
  fake.ok("workflows.insert", [{ id: 13 }]);
  expect(await createWorkflow({ client_id: 7, trigger_kind: "lead.received" })).toEqual({ ok: true, data: { id: 13 } });
  expect(fake.one("workflows.insert").payload).toMatchObject({
    name: "When a new lead arrives",
    draft: { triggers: [{ id: expect.stringMatching(/^t_[a-z0-9]{10}$/), kind: "lead.received", params: {} }], settings: { subject: "contact" }, nodes: [] },
  });
  fake.reset();
  fake.ok("workflows.insert", [{ id: 14 }]);
  await createWorkflow({ client_id: 7, trigger_kind: "invoice.overdue", name: "Chase invoices" });
  expect(fake.one("workflows.insert").payload).toMatchObject({ name: "Chase invoices", draft: { triggers: [{ kind: "invoice.overdue" }], settings: { subject: "invoice" } } });
  fake.reset();
  fake.ok("workflows.insert", [{ id: 15 }]);
  await createWorkflow({ client_id: 7, trigger_kind: "schedule" });
  const scheduled = fake.one("workflows.insert").payload as { draft: unknown };
  expect(scheduled).toMatchObject({ name: "On a schedule", draft: { triggers: [{ kind: "schedule", params: { daily_at: "09:00" } }], settings: { subject: "client" } } });
  expect(parseDefinition(scheduled.draft, "draft").ok).toBe(true);
  expect(scheduled).toMatchObject({ draft: { settings: { reentry: "after_end" } } });
  // Task 71 fix round 1 (I1): "A score changes" starts on every change, so a new workflow from it runs once per contact
  fake.reset();
  fake.ok("workflows.insert", [{ id: 16 }]);
  await createWorkflow({ client_id: 7, trigger_kind: "contact.score_changed" });
  expect(fake.one("workflows.insert").payload).toMatchObject({ name: "When a score changes", draft: { settings: { subject: "contact", reentry: "never" } } });
  // a kind the catalog does not have is refused before any write
  fake.reset();
  expect(await createWorkflow({ client_id: 7, trigger_kind: "contact.deleted" })).toMatchObject({ ok: false });
  expect(fake.all("workflows.insert")).toHaveLength(0);
});

test("saving a draft checks structure only and guards on updated_at", async () => {
  fake.ok("workflows.update", [{ updated_at: NEXT }]);
  // a step with nothing filled in yet is a draft that saves
  expect(await saveWorkflowDraft({ id: 5, name: "Lead follow-up", draft: draftOf([task()]), base_updated_at: BASE })).toEqual({ ok: true, data: { updated_at: NEXT } });
  const call = fake.one("workflows.update");
  expect(call.payload).toMatchObject({ name: "Lead follow-up", draft: { nodes: [{ id: "n_task0001", params: {} }] } });
  // a workflow in the trash takes no save: a stale tab cannot write into it, and trashing it never moved its stamp (Task 78)
  expect(call.filters).toEqual(expect.arrayContaining([["eq", "id", 5], ["eq", "updated_at", BASE], ["is", "deleted_at", null]]));

  // a structure the database must not keep is refused before any write, with its own words
  fake.reset();
  const until = { id: "n_wait0001", type: "wait", wait: { kind: "until", at: "" }, max_days: 90 };
  expect(await saveWorkflowDraft({ id: 5, draft: draftOf([until]), base_updated_at: BASE })).toEqual({
    ok: false,
    error: "Choose a date and time, with its time zone",
    fieldErrors: { n_wait0001: "Choose a date and time, with its time zone" },
  });
  expect(fake.calls).toEqual([]);
});

test("a changed draft is refused with the reload message", async () => {
  fake.ok("workflows.update", []);
  expect(await saveWorkflowDraft({ id: 5, draft: draftOf([]), base_updated_at: BASE })).toEqual({ ok: false, error: "Someone else changed this workflow. Reload to see their version." });
  expect(CODE_MESSAGES.WF001).toBe(CONFLICT_MESSAGE); // the auto-save stops on exactly this sentence
});

test("a draft too large for the database is refused in plain words, before and at the database", async () => {
  const note = { id: "n_note0001", type: "action", kind: "add_note", params: { text: "x".repeat(530_000) } };
  expect(await saveWorkflowDraft({ id: 5, draft: draftOf([note]), base_updated_at: BASE })).toEqual({ ok: false, error: "This workflow is too large to save. Remove some steps or shorten long messages." });
  expect(fake.calls).toEqual([]);
  // separators count: 300,000 commas are 300 KB as JSON but over 512 KB as the database writes them
  const commas = { ...note, params: { text: ",".repeat(300_000) } };
  expect(await saveWorkflowDraft({ id: 5, draft: draftOf([commas]), base_updated_at: BASE })).toMatchObject({ ok: false, error: expect.stringContaining("too large") });
  fake.fail("workflows.update", failure("23514", 'new row for relation "workflows" violates check constraint "workflows_draft_check"'));
  expect(await saveWorkflowDraft({ id: 5, draft: draftOf([]), base_updated_at: BASE })).toEqual({ ok: false, error: "This workflow is too large to save. Remove some steps or shorten long messages." });
  fake.fail("workflows.update", failure("CR020"));
  expect(await saveWorkflowDraft({ id: 5, draft: draftOf([]), base_updated_at: BASE })).toEqual({ ok: false, error: "Sensitive number: store it in the vault" });
});

test("publish returns publish errors by node and never calls workflow_publish", async () => {
  workflow(draftOf([task(""), email()]));
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({
    ok: false,
    error: "Fix 2 steps before publishing.",
    fieldErrors: { n_task0001: "Enter a title", n_email001: "Choose whether this message is marketing or transactional." },
  });
  expect(fake.all("rpc.workflow_publish")).toEqual([]);

  // a message in a workflow for the whole business has no one to go to (EN42); one step reads "1 step"
  const daily = { id: "t_daily001", kind: "schedule", params: { daily_at: "07:00" } };
  fake.reset();
  workflow(draftOf([email("marketing")], { settings: { subject: "client" }, triggers: [daily] }));
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({
    ok: false,
    error: "Fix 1 step before publishing.",
    fieldErrors: { n_email001: "A message needs a contact to send to, and this workflow runs for the whole business." },
  });

  // workflow-wide errors go under "workflow"
  fake.reset();
  workflow(draftOf([], { triggers: [manual, daily] }));
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toMatchObject({
    ok: false,
    fieldErrors: { workflow: "These triggers work on different kinds of records, so one workflow cannot use them together. Make a separate workflow for each." },
  });
  expect(fake.all("rpc.workflow_publish")).toEqual([]);
});

// Task 76 fix round 1 (M2): a calculation whose amount comes from another field is checked against the client's field types, read only
// when the draft has one
test("publish refuses a calculation whose amount comes from a field of the wrong kind", async () => {
  const calc = (amount: unknown) => ({ id: "n_calc0001", type: "action", kind: "calc", params: { object: "contact", field: "visits", op: "add", amount } });
  workflow(draftOf([calc({ field: "deposit" })]));
  fake.ok("field_definitions.select", [{ object: "contact", key: "visits", type: "number" }, { object: "contact", key: "deposit", type: "money" }]);
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({
    ok: false,
    error: "Fix 1 step before publishing.",
    fieldErrors: { n_calc0001: "The field the amount comes from must be a number field." },
  });
  expect(fake.one("field_definitions.select").filters).toContainEqual(["eq", "client_id", 7]);
  expect(fake.all("rpc.workflow_publish")).toEqual([]);

  fake.reset();
  workflow(draftOf([calc(2)]));
  fake.ok("rpc.workflow_publish", 1);
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toMatchObject({ ok: true });
  expect(fake.all("field_definitions.select")).toEqual([]); // a typed amount needs no field list
});

test("publish passes the connection providers the workflow needs", async () => {
  workflow(draftOf([email("transactional")]));
  fake.ok("messaging_settings.select", null);
  fake.ok("rpc.workflow_publish", 1);
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({ ok: true, data: { version: 1, updated_at: NEXT } });
  expect(fake.one("rpc.workflow_publish").payload).toEqual({ p_workflow_id: 5, p_expected_updated_at: BASE, p_needs: ["google"] });
});

test("publish refuses a draft changed since the builder last saved it", async () => {
  workflow(draftOf([email("transactional")]));
  expect(await publishWorkflow({ id: 5, base_updated_at: "2026-10-10T09:00:00+00:00" })).toEqual({ ok: false, error: CODE_MESSAGES.WF001 });
  expect(fake.all("rpc.workflow_publish")).toEqual([]);
});

test("a funding client's webhook cannot carry an invoice total", async () => {
  const hook = { id: "n_hook0001", type: "action", kind: "webhook.send", params: { endpoint_id: 4, fields: ["contact.first_name", "invoice.total_cents"] } };
  workflow(draftOf([hook]), "funding");
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({
    ok: false,
    error: "Fix 1 step before publishing.",
    fieldErrors: { n_hook0001: "This client's invoice amounts cannot be sent to another tool. Untick Invoice total." },
  });
  fake.reset();
  workflow(draftOf([hook]), "hvac");
  fake.ok("rpc.workflow_publish", 3);
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({ ok: true, data: { version: 3, updated_at: NEXT } });
  expect(fake.one("rpc.workflow_publish").payload).toMatchObject({ p_needs: [] });
});

test("staff publishing gets ADMIN_ONLY, the CR007 message from CODE_MESSAGES", async () => {
  workflow(draftOf([email("transactional")]), "hvac", "staff");
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  expect(fake.all("rpc.workflow_publish")).toEqual([]);
  for (const call of [() => setWorkflowEnabled({ id: 5, enabled: true }), () => moveRunsToCurrent({ id: 5, apply: true })]) {
    expect(await call()).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  }
  expect(fake.calls.filter((c) => c.key.startsWith("rpc."))).toEqual([]);
  // the database's own refusal reads the same
  fake.reset();
  workflow(draftOf([email("transactional")]));
  fake.fail("rpc.workflow_publish", failure("CR007"));
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({ ok: false, error: "Only owners and admins can do this." });
});

test("WF001, WF003 and WF004 map to their sentences", async () => {
  workflow(draftOf([email("transactional")]));
  fake.fail("rpc.workflow_publish", failure("WF001"));
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({ ok: false, error: "Someone else changed this workflow. Reload to see their version." });
  fake.fail("rpc.workflow_set_enabled", failure("WF003"));
  expect(await setWorkflowEnabled({ id: 5, enabled: true })).toEqual({ ok: false, error: "Publish the workflow before turning it on." });
  expect(dbFailure(failure("WF004"), "start the workflow").result.error).toBe("This workflow cannot be started by hand.");
  expect(dbFailure(failure("WF007"), "switch").result.error).toBe("This workflow is in Deleted. Restore it first.");
  expect(dbFailure(failure("WF002"), "publish").result.error).toMatch(/^This workflow cannot be published as it is/);
  expect(CODE_MESSAGES.NO_PHONE).toBe("This contact has no phone number, so no text can go to them.");
});

test("switching, restoring and moving runs send the workflow and hand back the new updated_at", async () => {
  workflow(draftOf([]));
  expect(await setWorkflowEnabled({ id: 5, enabled: false })).toEqual({ ok: true, data: { updated_at: NEXT } });
  expect(fake.one("rpc.workflow_set_enabled").payload).toEqual({ p_workflow_id: 5, p_enabled: false });

  const restored = draftOf([task("Call")]);
  fake.ok("workflows.select", { client_id: 7, updated_at: NEXT, draft: restored });
  expect(await restoreWorkflowVersion({ id: 5, version: 2 })).toEqual({ ok: true, data: { updated_at: NEXT, draft: restored } });
  expect(fake.one("rpc.workflow_restore_version").payload).toEqual({ p_workflow_id: 5, p_version: 2 });

  fake.ok("rpc.workflow_move_runs", 4);
  expect(await moveRunsToCurrent({ id: 5, apply: false })).toEqual({ ok: true, data: { runs: 4 } });
  expect(fake.one("rpc.workflow_move_runs").payload).toEqual({ p_workflow_id: 5, p_apply: false });

  expect(await setWorkflowEnabled({ id: 0, enabled: true })).toMatchObject({ ok: false, fieldErrors: { id: expect.any(String) } });
});

// ---- Task 14: the test run, bulk actions, manual starts and finding a contact's runs

// What runWorkflowTest reads: the workflow, the contact, then the client's facts (clientFacts in load.ts). The client's agency is the demo's
// unless `demo: false`: no email sender is built until Task 21, so only a demo agency's emails reach the gate in a test (Task 20's M1 ruling).
function testRunReads(draft: unknown, { demo = true }: { demo?: boolean } = {}) {
  fake.okOnce("workflows.select", { id: 5, client_id: 7, draft, updated_at: BASE, clients: { pack_key: "hvac" } });
  fake.ok("workflows.select", [{ id: 5, key: null, name: "Lead follow-up" }, { id: 9, key: "nurture", name: "Nurture" }]); // the names a sentence uses (Task 76)
  fake.ok("field_definitions.select", [{ object: "contact", key: "balance", label: "Balance", type: "money" }]);
  fake.ok("contacts.select", { id: 31, first_name: " Wendy ", email: "wendy@example.test", timezone: "America/Chicago" });
  // the client's sending facts: one read with its settings embedded (clientFacts, Task 99)
  fake.ok("clients.select", {
    name: "Acme Heating", timezone: "America/Chicago", booking_url: null, review_url: null, agencies: { is_demo: demo },
    locations: [], messaging_settings: { email_provider: "gmail", sms_provider: "twilio", a2p_status: "approved" },
    connections: [{ provider: "google", status: "connected", scopes: ["https://www.googleapis.com/auth/gmail.send"] }], webhook_endpoints: [], payment_settings: null,
  });
  fake.ok("rpc.send_gate_preview", { decision: "send", first_sms: false });
  fake.ok("rpc.workflow_test_log", 99);
}

test("a test run says other-workflow steps and calculations by the names their cards show (Task 76)", async () => {
  testRunReads(
    draftOf([
      { id: "n_add00001", type: "action", kind: "workflow.start", params: { workflow: { key: "nurture" } } },
      { id: "n_calc0001", type: "action", kind: "calc", params: { object: "contact", field: "balance", op: "add", amount: 5_000 } },
    ]),
  );
  const result = await runWorkflowTest({ id: 5, contact_id: 31 });
  expect(result.ok && result.data.steps.map((s) => s.text)).toEqual(['Would add them to the workflow "Nurture"', "Would add $50.00 to Balance", "The run would end here."]);
});

test("a test run walks the draft with the contact's data, asks the gate, logs codes only and sends nothing", async () => {
  const wait = { id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 60 }, max_days: 90 };
  const mail = { id: "n_email001", type: "action", kind: "send_email", params: { subject: "Thanks", body: "Hi {{contact.first_name}}" }, purpose: "transactional", send_anyway: true };
  testRunReads(draftOf([wait, mail, task("Call {{contact.first_name}}")]));
  const before = Date.now();
  const result = await runWorkflowTest({ id: 5, contact_id: 31 });
  expect(result.ok).toBe(true);
  const steps = result.ok ? result.data.steps : [];
  expect(steps.map((s) => s.kind)).toEqual(["waiting", "step_done", "step_done", "completed"]);
  expect(steps[1]).toMatchObject({ rendered: { subject: "Thanks", body: "Hi Wendy" } });
  expect(steps[2]!.text).toBe('Would create the task "Call Wendy"');
  // the test's entry in the run log, for "Open in run log" (Task 95j)
  expect(result.ok && result.data.run).toBe(99);
  // the gate is asked as the member, for the time the wait leads to, with the step's send anyway
  const gate = fake.one("rpc.send_gate_preview").payload as Record<string, unknown>;
  expect(gate).toMatchObject({ p_client_id: 7, p_contact_id: 31, p_channel: "email", p_purpose: "transactional", p_workflow_id: 5, p_send_anyway: true });
  expect(Date.parse(gate.p_at as string) - before).toBeGreaterThanOrEqual(3_600_000);
  // the log holds codes and times only: no text, no message
  const logged = fake.one("rpc.workflow_test_log").payload as { p_steps: unknown[] };
  expect(JSON.stringify(logged)).not.toMatch(/Wendy|Thanks|Call/);
  expect(logged).toMatchObject({ p_workflow_id: 5, p_contact_id: 31 });
  expect(logged.p_steps).toEqual([
    { node_id: "n_wait0001", kind: "waiting", reason_code: null, detail: { until: expect.any(String) } },
    { node_id: "n_email001", kind: "step_done", reason_code: null, detail: { channel: "email" } },
    { node_id: "n_task0001", kind: "step_done", reason_code: null, detail: {} },
    { node_id: null, kind: "completed", reason_code: null, detail: {} },
  ]);
  // no writes of any kind, and any member may test (no role read)
  expect(fake.calls.filter((c) => /\.(insert|update|upsert|delete)$/.test(c.key))).toEqual([]);
  expect(fake.all("agency_members.select")).toEqual([]);
});

test("a test run of a draft that does not read strictly says what to fix and calls nothing", async () => {
  testRunReads(draftOf([task()]));
  expect(await runWorkflowTest({ id: 5, contact_id: 31 })).toMatchObject({ ok: false, error: "Fix 1 step before a test run.", fieldErrors: { n_task0001: expect.any(String) } });
  expect(fake.all("rpc.workflow_test_log")).toEqual([]);
  fake.ok("contacts.select", null);
  testRunReads(draftOf([task("Call")]));
  fake.ok("contacts.select", null);
  expect(await runWorkflowTest({ id: 5, contact_id: 999 })).toEqual({ ok: false, error: "Contact not found." });
});

test("with Google connected and Gmail chosen, a test run's email goes on to the gate, as the engine's does (Task 21 built the Gmail sender)", async () => {
  testRunReads(draftOf([email("transactional")]), { demo: false });
  const result = await runWorkflowTest({ id: 5, contact_id: 31 });
  expect(result.ok && result.data.steps[0]).not.toMatchObject({ reason: "CONNECTION_MISSING" });
  expect(fake.all("rpc.send_gate_preview")).toHaveLength(1);
});

test("an email to a contact with no address is blocked in the test, as engine_begin blocks it", async () => {
  testRunReads(draftOf([email("transactional")]));
  fake.ok("contacts.select", { id: 31, first_name: "Wendy", email: null, timezone: null });
  const result = await runWorkflowTest({ id: 5, contact_id: 31 });
  expect(result.ok && result.data.steps[0]).toMatchObject({ kind: "blocked", reason: "NO_EMAIL", detail: { channel: "email", then: "task" } });
});

// Task C200 fix round 1 (M3): a test run mints no change token, so it shows sample change links on the app's address, and the email shows
// the lines a real send carries while each change is open
test("a test run shows the reschedule and cancel link lines, with sample links on the app's address", async () => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  const body = "See you soon.\nTo pick a new time online: {{appointment.reschedule_link}}\nTo cancel online: {{appointment.cancel_link}}";
  testRunReads(draftOf([{ id: "n_email001", type: "action", kind: "send_email", params: { subject: "Your visit", body }, purpose: "transactional" }]));
  const result = await runWorkflowTest({ id: 5, contact_id: 31 });
  vi.unstubAllEnvs();
  expect(result.ok && result.data.steps[0]).toMatchObject({
    kind: "step_done",
    rendered: { body: "See you soon.\nTo pick a new time online: https://app.example.test/b/reschedule/sample\nTo cancel online: https://app.example.test/b/cancel/sample" },
  });
});

// Task 73 fix round 1: a deal workflow's run reads its own deal, whatever its status; the test takes the contact's most recently updated deal
// (of any status), reads that deal as the run would, and names it.
test("a deal workflow's test reads the contact's most recently updated deal of any status, and names it", async () => {
  const won = { any: [{ all: [{ field: "deal.status", op: "eq", value: "won" }] }] };
  const dealFlow = draftOf([{ id: "n_if000001", type: "if_else", branches: [{ label: "Won", when: won, nodes: [task("Thank them")] }], else: [] }], {
    settings: { subject: "opportunity" },
  });
  testRunReads(dealFlow);
  fake.okOnce("opportunities.select", { id: 64, name: "Roof job" }); // the latest deal, any status
  fake.ok("opportunities.select", { status: "won", value_cents: 900000, created_at: BASE, custom: {}, pipelines: { key: "sales" }, pipeline_stages: { key: "won", kind: "won" } });
  const result = await runWorkflowTest({ id: 5, contact_id: 31 });
  expect(result.ok && result.data).toMatchObject({ deal: "Roof job", steps: [{ kind: "branch", text: "Path «Won» matches" }, { kind: "step_done" }, { kind: "completed" }] });
  const [latest, read] = fake.all("opportunities.select");
  expect(latest!.filters).toEqual([
    ["eq", "client_id", 7],
    ["eq", "contact_id", 31],
    ["order", "updated_at", { ascending: false }],
    ["order", "id", { ascending: false }],
    ["limit", 1],
    ["maybeSingle"],
  ]);
  expect(read!.filters).toContainEqual(["eq", "id", 64]);
  expect(read!.filters).not.toContainEqual(["eq", "status", "open"]);
  // the deal's name is shown, never logged
  expect(JSON.stringify(fake.one("rpc.workflow_test_log").payload)).not.toContain("Roof job");

  // a contact with no deal: said so, and the deal conditions are not met
  fake.reset();
  testRunReads(dealFlow);
  fake.ok("opportunities.select", null);
  const none = await runWorkflowTest({ id: 5, contact_id: 31 });
  expect(none.ok && none.data).toMatchObject({ deal: null, steps: [{ text: "No path matches: goes to Otherwise" }, { kind: "completed" }] });
  // a contact workflow's test names no deal
  fake.reset();
  testRunReads(draftOf([task("Call")]));
  const contactRun = await runWorkflowTest({ id: 5, contact_id: 31 });
  expect(contactRun.ok && "deal" in contactRun.data).toBe(false);
});

// Task 75: the test shows the path a live run for this contact would take: the draw is on the workflow, the step and the run's record.
test("a test run of a split takes the path this contact would really take, and logs its number and id, never a name", async () => {
  const note = (id: string) => ({ id, type: "action", kind: "add_note", params: { text: "Hello" } });
  const split = {
    id: "n_split001",
    type: "split",
    paths: [{ id: "p_shortpath", label: "Short", percent: 50, nodes: [note("n_short001")] }, { id: "p_longpath1", label: "Long", percent: 50, nodes: [note("n_long0001")] }],
  };
  testRunReads(draftOf([split]));
  const result = await runWorkflowTest({ id: 5, contact_id: 31 });
  const index = splitPath([50, 50], splitSeed(5, "n_split001", "contact", 31));
  const steps = result.ok ? result.data.steps : [];
  expect(steps.map((s) => s.nodeId)).toEqual(["n_split001", index === 0 ? "n_short001" : "n_long0001", ""]);
  const pathId = ["p_shortpath", "p_longpath1"][index];
  expect(steps[0]).toMatchObject({ kind: "branch", detail: { branch: index, path: pathId, split: true }, text: `Would take ${["Short", "Long"][index]} (50%): this contact always takes this path` });
  expect((fake.one("rpc.workflow_test_log").payload as { p_steps: unknown[] }).p_steps[0]).toEqual({ node_id: "n_split001", kind: "branch", reason_code: null, detail: { branch: index, path: pathId, split: true } });

  // a deal workflow draws on the deal it reads, as its live run does
  fake.reset();
  testRunReads(draftOf([split], { settings: { subject: "opportunity" } }));
  fake.okOnce("opportunities.select", { id: 64, name: "Roof job" });
  fake.ok("opportunities.select", { status: "open", value_cents: 1, created_at: BASE, custom: {}, pipelines: { key: "sales" }, pipeline_stages: { key: "new", kind: "open" } });
  const deal = await runWorkflowTest({ id: 5, contact_id: 31 });
  expect(deal.ok && deal.data.steps[0]).toMatchObject({
    detail: { branch: splitPath([50, 50], splitSeed(5, "n_split001", "opportunity", 64)) },
    text: expect.stringMatching(/: this deal always takes this path$/),
  });

  // a contact with no deal: the contact stands in, and the test says it is only an example
  fake.reset();
  testRunReads(draftOf([split], { settings: { subject: "opportunity" } }));
  fake.ok("opportunities.select", null);
  const none = await runWorkflowTest({ id: 5, contact_id: 31 });
  expect(none.ok && none.data.steps[0]!.text).toMatch(/ as an example: this contact has no deal, and each deal takes its own path.$/);
  expect(none.ok && none.data.steps[0]!.text).not.toMatch(/always/);
});

test("bulk retry, skip and remove are for owners and admins, and leave runs at their step limit to Remove (carry 2)", async () => {
  fake.ok("enrollments.select", [
    { id: 1, client_id: 7, status: "failed", error_code: "TRANSIENT" },
    { id: 2, client_id: 7, status: "paused", error_code: "LOOP_NODE_VISITS" },
  ]);
  fake.ok("clients.select", { agency_id: 1 });
  fake.ok("agency_members.select", { role: "staff" });
  expect(await retryRuns({ ids: [1, 2] })).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(fake.all("rpc.enrollment_retry")).toEqual([]);

  fake.ok("agency_members.select", { role: "admin" });
  fake.ok("rpc.enrollment_retry", 1);
  expect(await retryRuns({ ids: [1, 2] })).toEqual({ ok: true, data: { count: 1 } });
  expect(fake.one("rpc.enrollment_retry").payload).toEqual({ p_ids: [1] });
  fake.ok("rpc.enrollment_skip", 1);
  expect(await skipRuns({ ids: [1, 2] })).toEqual({ ok: true, data: { count: 1 } });
  expect(fake.one("rpc.enrollment_skip").payload).toEqual({ p_ids: [1] });
  fake.ok("rpc.enrollment_remove", 2);
  expect(await removeRuns({ ids: [1, 2] })).toEqual({ ok: true, data: { count: 2 } });
  expect(fake.one("rpc.enrollment_remove").payload).toEqual({ p_ids: [1, 2] });

  expect(await retryRuns({ ids: [] })).toMatchObject({ ok: false, fieldErrors: { ids: "Choose at least one run" } });
  expect(await retryRuns({ ids: Array.from({ length: 101 }, (_, i) => i + 1) })).toMatchObject({ ok: false, fieldErrors: { ids: "Choose 100 runs or fewer" } });
  fake.fail("rpc.enrollment_remove", failure("CR007"));
  expect(await removeRuns({ ids: [1] })).toEqual({ ok: false, error: "Only owners and admins can do this." });
});

test("a manual start queues the workflow for the contact; WF004 says why it cannot", async () => {
  fake.ok("rpc.enrollment_start_manual", 501);
  expect(await startManualRun({ workflow_id: 5, contact_id: 31 })).toEqual({ ok: true, data: { id: 501 } });
  expect(fake.one("rpc.enrollment_start_manual").payload).toEqual({ p_workflow_id: 5, p_contact_id: 31 });
  fake.fail("rpc.enrollment_start_manual", failure("WF004"));
  expect(await startManualRun({ workflow_id: 5, contact_id: 31 })).toEqual({ ok: false, error: "This workflow cannot be started by hand." });
});

// Task 23: "Mark replied" (email replies land in the owner's inbox): one press, one message.replied for the contact
test("Mark replied records the contact's reply; a contact out of reach says so in words", async () => {
  fake.ok("rpc.contact_mark_replied", null);
  expect(await markReplied({ contact_id: 31 })).toEqual({ ok: true, data: null });
  expect(fake.one("rpc.contact_mark_replied").payload).toEqual({ p_contact_id: 31 });
  expect(await markReplied({ contact_id: 0 })).toMatchObject({ ok: false, fieldErrors: { contact_id: "Choose a contact" } });
  fake.fail("rpc.contact_mark_replied", failure("42501"));
  expect(await markReplied({ contact_id: 31 })).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
});

test("finding a contact's runs searches in a POST body and never puts the term in a filter", async () => {
  fake.ok("workflows.select", { client_id: 7 });
  fake.ok("rpc.search_contacts", [{ id: 31, first_name: "Wendy", last_name: "Tester", email: null, phone: null, source: null, tags: [] }]);
  fake.ok("enrollments.select", [{ id: 70, contact_id: 31, status: "failed", node_id: "n_task0001", error_code: "TRANSIENT", next_run_at: null, started_at: "2026-10-11T15:00:00Z", test: false }]);
  expect(await findContactRuns({ workflow_id: 5, q: " Wendy " })).toEqual({
    ok: true,
    data: { runs: [{ id: 70, contact_name: "Wendy Tester", status: "Failed: a short outage", node_id: "n_task0001", started_at: "2026-10-11T15:00:00Z" }], note: null },
  });
  expect(fake.one("rpc.search_contacts").payload).toEqual({ p_client_id: 7, p_q: "Wendy", p_tag: "" }); // QF-4: no offset, the first page
  expect(JSON.stringify(fake.calls.map((c) => c.filters))).not.toContain("Wendy");
  expect(await findContactRuns({ workflow_id: 5, q: "  " })).toMatchObject({ ok: false, fieldErrors: { q: "Type part of a name, an email or a phone number" } });

  // 51 answers mean more match than the page of 50 looked at: the runs of the first 50 only, and it says so
  fake.ok("rpc.search_contacts", Array.from({ length: 51 }, (_, i) => ({ id: i + 1, first_name: "Pat", last_name: String(i + 1), email: null, phone: null, source: null, tags: [] })));
  fake.ok("enrollments.select", []);
  expect(await findContactRuns({ workflow_id: 5, q: "Pat" })).toEqual({ ok: true, data: { runs: [], note: "Showing runs for the first 50 matching contacts; type more of the name." } });
  const asked = fake.all("enrollments.select").at(-1)!.filters.find((f) => f[0] === "in") as [string, string, number[]];
  expect(asked[2]).toHaveLength(50);
});

// ---- Task 18: a draft from the describe-it seam, and Duplicate (its first caller)

// The caller's role, read by requireClientAdmin.
function member(role = "owner") {
  fake.ok("clients.select", { agency_id: 1 });
  fake.ok("agency_members.select", { role });
}
const ready = draftOf([task("Call them")]);
type Inserted = { client_id: number; name: string; draft: unknown; folder_id?: number | null };

test("createDraftWorkflow creates the workflow switched off and unpublished", async () => {
  member();
  fake.ok("workflows.insert", [{ id: 21 }]);
  expect(await createDraftWorkflow({ client_id: 7, name: " Text new leads ", draft: ready })).toEqual({ ok: true, data: { id: 21 } });
  const payload = fake.one("workflows.insert").payload as Inserted;
  // the schema's own value (defaults filled in), and nothing that switches it on or publishes it: the table's defaults are off and no version
  expect(payload).toEqual({
    client_id: 7,
    name: "Text new leads",
    draft: { ...ready, settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false, timezone: "contact" }, goals: [] },
  });
  expect(Object.keys(payload).sort()).toEqual(["client_id", "draft", "name"]);
});

test("createDraftWorkflow refuses a draft that fails the strict schema", async () => {
  member();
  expect(await createDraftWorkflow({ client_id: 7, name: "Text new leads", draft: draftOf([task("")]) })).toEqual({
    ok: false,
    error: "Fix 1 step before creating this workflow.",
    fieldErrors: { n_task0001: "Enter a title" },
  });
  // a kind that is not registered, and a draft that is not a workflow at all
  expect(await createDraftWorkflow({ client_id: 7, name: "x", draft: draftOf([{ id: "n_tele0001", type: "action", kind: "teleport", params: {} }]) })).toMatchObject({ ok: false, fieldErrors: { n_tele0001: expect.any(String) } });
  expect(await createDraftWorkflow({ client_id: 7, name: "x", draft: "not a workflow" })).toMatchObject({ ok: false });
  // a generated draft can never skip the strict schema: an extra "mode" in the input (a call from the browser) changes nothing (EN66)
  expect(await createDraftWorkflow({ client_id: 7, name: "x", draft: draftOf([task("")]), mode: "draft" } as never)).toMatchObject({ ok: false, fieldErrors: { n_task0001: "Enter a title" } });
  expect(fake.all("workflows.insert")).toEqual([]);
});

test("createDraftWorkflow refuses staff, a bad name or client, and a draft too large for the database", async () => {
  member("staff");
  expect(await createDraftWorkflow({ client_id: 7, name: "x", draft: ready })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  fake.reset();
  expect(await createDraftWorkflow({ client_id: 0, name: " ", draft: ready })).toMatchObject({ ok: false, fieldErrors: { client_id: "Choose a client", name: "Enter a name" } });
  fake.reset();
  member();
  // 60 notes of 5,000 two-byte characters pass the schema (each at its limit) and are 600 KB
  const notes = Array.from({ length: 60 }, (_, i) => ({ id: `n_note${String(i).padStart(4, "0")}`, type: "action", kind: "add_note", params: { text: "é".repeat(5000) } }));
  expect(await createDraftWorkflow({ client_id: 7, name: "x", draft: draftOf(notes) })).toEqual({ ok: false, error: "This workflow is too large to save. Remove some steps or shorten long messages." });
  fake.fail("workflows.insert", failure("23514", 'violates check constraint "workflows_draft_check"'));
  expect(await createDraftWorkflow({ client_id: 7, name: "x", draft: ready })).toEqual({ ok: false, error: "This workflow is too large to save. Remove some steps or shorten long messages." });
  fake.fail("workflows.insert", failure("42501"));
  expect(await createDraftWorkflow({ client_id: 7, name: "x", draft: ready })).toMatchObject({ ok: false });
});

function source(draft: unknown, name = "Lead follow-up", folder_id: number | null = 40) {
  fake.ok("workflows.select", { id: 5, client_id: 7, name, draft, folder_id, updated_at: BASE, clients: { pack_key: "hvac" } });
}

test("Duplicate makes a copy named as one, off and unpublished, for the source's client", async () => {
  const original = draftOf([task("Call them"), email("transactional")]);
  source(original);
  member();
  fake.ok("workflows.insert", [{ id: 22 }]);
  expect(await duplicateWorkflow({ id: 5 })).toEqual({ ok: true, data: { id: 22 } });
  const read = fake.one("workflows.select");
  expect(read.filters).toEqual(expect.arrayContaining([["eq", "id", 5]]));
  // the admin check read the source row's client (7), not a client the browser named
  expect(fake.one("clients.select").filters).toEqual(expect.arrayContaining([["eq", "id", 7]]));
  const payload = fake.one("workflows.insert").payload as Inserted;
  // the client is the source row's; only the name, the client, the draft and the folder are written: no key, no enabled_at, no versions, no
  // runs. The copy lands in the original's folder, as GoHighLevel's does (EN79).
  expect(Object.keys(payload).sort()).toEqual(["client_id", "draft", "folder_id", "name"]);
  expect(payload.client_id).toBe(7);
  expect(payload.name).toBe("Lead follow-up (copy)");
  expect(payload.folder_id).toBe(40);
  // the stored draft is exactly the schema's reading of the original: nothing added, nothing dropped, defaults filled in
  const parsed = parseDefinition(original, "draft");
  expect(parsed.ok).toBe(true);
  expect(payload.draft).toEqual(parsed.ok ? parsed.def : null);
  expect(payload.draft).toEqual({ ...original, settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false, timezone: "contact" }, goals: [] });
  expect(fake.calls.filter((call) => call.key.startsWith("rpc.") || call.key.startsWith("enrollments") || call.key.startsWith("workflow_versions"))).toEqual([]);
});

test("Duplicate keeps a long name inside 120 characters, with the whole of '(copy)'", async () => {
  for (const name of ["x".repeat(120), `${"x".repeat(112)}😀😀`]) {
    fake.reset();
    source(ready, name);
    member();
    fake.ok("workflows.insert", [{ id: 22 }]);
    expect(await duplicateWorkflow({ id: 5 })).toEqual({ ok: true, data: { id: 22 } });
    const copy = (fake.one("workflows.insert").payload as Inserted).name;
    expect(copy.endsWith(" (copy)")).toBe(true);
    expect(copy.length).toBeLessThanOrEqual(120);
    expect(copy).not.toMatch(/[\uD800-\uDBFF] \(copy\)$/); // no half of an emoji left behind
  }
});

test("Duplicate refuses staff, a missing workflow, an id that is not one, and a draft that cannot be read at all", async () => {
  source(ready);
  member("staff");
  expect(await duplicateWorkflow({ id: 5 })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  fake.reset();
  expect(await duplicateWorkflow({ id: 5 })).toEqual({ ok: false, error: "Workflow not found." });
  fake.reset();
  source("not a workflow");
  member();
  expect(await duplicateWorkflow({ id: 5 })).toMatchObject({ ok: false });
  expect(await duplicateWorkflow({ id: 0 })).toMatchObject({ ok: false, fieldErrors: { id: expect.any(String) } });
  expect(fake.all("workflows.insert")).toEqual([]);
});

// EN66: work in progress copies like any draft; the copy then meets the same publish checks as the original did.
test("Duplicate copies a draft with an unfinished step, and the copy cannot be published until it is fixed", async () => {
  const unfinished = draftOf([task(""), { id: "n_task0002", type: "action", kind: "create_task", params: {} }]);
  source(unfinished);
  member();
  fake.ok("workflows.insert", [{ id: 23 }]);
  expect(await duplicateWorkflow({ id: 5 })).toEqual({ ok: true, data: { id: 23 } });
  const payload = fake.one("workflows.insert").payload as Inserted;
  expect(payload.name).toBe("Lead follow-up (copy)");
  expect(payload.draft).toMatchObject({ nodes: unfinished.nodes }); // both unfinished steps came across, as they were
  expect(Object.keys(payload).sort()).toEqual(["client_id", "draft", "folder_id", "name"]);

  // the copy, as the database now holds it, is refused by the publish checks: nothing is published
  fake.reset();
  workflow(payload.draft);
  expect(await publishWorkflow({ id: 23, base_updated_at: BASE })).toEqual({
    ok: false,
    error: "Fix 2 steps before publishing.",
    fieldErrors: { n_task0001: "Enter a title", n_task0002: "Enter a title" },
  });
  expect(fake.all("rpc.workflow_publish")).toEqual([]);
});

// ---- Task 80: the template gallery

// The packs table as members read it: every pack's newest version, with its merged definition (speed_to_lead in every base, the AI agency
// pack's two checklists), plus a version 1 of HVAC without templates that a newer version replaced (EN64).
const packRows = (extra: (rows: { key: string; version: number; name: string; definition: unknown }[]) => void = () => {}) => {
  const rows: { key: string; version: number; name: string; definition: unknown }[] = loadAllPacks().map((pack) => ({ key: pack.key, version: pack.version, name: pack.name, definition: pack }));
  rows.push({ key: "hvac", version: 1, name: "HVAC", definition: { archetype: "job-estimate" } });
  extra(rows);
  return rows;
};
// What addTemplate reads: the client's pack, the packs, then whether the client has a workflow with the template's key (the trash included).
function templateReads(packKey: string | null, taken: { id: number }[] = [], packs = packRows()) {
  fake.ok("clients.select", { pack_key: packKey });
  fake.ok("packs.select", packs);
  fake.ok("workflows.select", taken);
}
const speedToLead = () => loadAllPacks().find((pack) => pack.key === "hvac")!.workflows!.speed_to_lead!.definition;
type TemplateInsert = Inserted & { key?: string };

test("addTemplate creates an off, unpublished workflow with the template key", async () => {
  templateReads("hvac");
  fake.ok("workflows.insert", [{ id: 31 }]);
  expect(await addTemplate({ client_id: 7, template_key: "speed_to_lead" })).toEqual({ ok: true, data: { id: 31, name: "Speed to lead" } });
  const payload = fake.one("workflows.insert").payload as TemplateInsert;
  // the key, the client, the template's name and its definition as the strict schema reads it, read on the server from the packs: nothing
  // that switches it on or publishes it (the table's defaults are off and no version)
  expect(Object.keys(payload).sort()).toEqual(["client_id", "draft", "key", "name"]);
  expect(payload).toMatchObject({ client_id: 7, key: "speed_to_lead", name: "Speed to lead" });
  const strict = parseDefinition(speedToLead(), "strict");
  expect(strict.ok && payload.draft).toEqual(strict.ok ? strict.def : null);
  // the key check reads this client's workflows with that key, in the trash too (a deleted workflow keeps its key for 90 days)
  const check = fake.one("workflows.select");
  expect(check.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "key", "speed_to_lead"]]));
  expect(check.filters.some(([method, column]) => column === "deleted_at" || method === "is")).toBe(false);
  // any member who reaches the client (EN81): no role check, no publish, no runs
  expect(fake.all("agency_members.select")).toEqual([]);
  expect(fake.calls.filter((call) => call.key.startsWith("rpc.") || call.key.startsWith("enrollments") || call.key.startsWith("workflow_versions"))).toEqual([]);
  expect(fake.one("clients.select").filters).toContainEqual(["eq", "id", 7]);

  // staff add one too, under row-level security; the AI agency pack's checklists are open to every client
  fake.reset();
  member("staff");
  templateReads("plumbing");
  fake.ok("workflows.insert", [{ id: 32 }]);
  expect(await addTemplate({ client_id: 7, template_key: "agency_sales_checklists" })).toEqual({ ok: true, data: { id: 32, name: "Sales stage checklists" } });
  expect(fake.one("workflows.insert").payload).toMatchObject({ key: "agency_sales_checklists", name: "Sales stage checklists" });
});

// Task 92-10b (C111): a copy gets a key of its own, so a step can name it by key as it names the original
test("adding the same template twice makes a copy under a copy's key", async () => {
  templateReads("hvac", [{ id: 3 }]);
  fake.ok("workflows.insert", [{ id: 33 }]);
  expect(await addTemplate({ client_id: 7, template_key: "speed_to_lead" })).toEqual({ ok: true, data: { id: 33, name: "Speed to lead (copy)" } });
  const payload = fake.one("workflows.insert").payload as TemplateInsert;
  expect(Object.keys(payload).sort()).toEqual(["client_id", "draft", "key", "name"]);
  expect(payload).toMatchObject({ name: "Speed to lead (copy)", key: "speed_to_lead_copy" });
  // the copy is the template as the strict schema reads it, like the first one
  const strict = parseDefinition(speedToLead(), "strict");
  expect(strict.ok && payload.draft).toEqual(strict.ok ? strict.def : null);
});

test("a template taken meanwhile lands as a copy, never as 'That already exists'", async () => {
  templateReads("hvac");
  // the first insert names the key, which another tab took a moment ago; the second is the copy
  fake.failOnce("workflows.insert", failure("23505", 'duplicate key value violates unique constraint "workflows_client_id_key_key"'));
  fake.ok("workflows.insert", [{ id: 34 }]);
  expect(await addTemplate({ client_id: 7, template_key: "speed_to_lead" })).toEqual({ ok: true, data: { id: 34, name: "Speed to lead (copy)" } });
  const [first, second] = fake.all("workflows.insert").map((call) => call.payload as TemplateInsert);
  expect(first).toMatchObject({ key: "speed_to_lead", name: "Speed to lead" });
  expect(Object.keys(second!).sort()).toEqual(["client_id", "draft", "key", "name"]);
  expect(second).toMatchObject({ name: "Speed to lead (copy)", key: "speed_to_lead_copy" });
});

// Task 92-10b (C111): a copy's key that is taken (an earlier copy, one in Deleted) moves on to the next number; a copy of a copy counts on
// from the original's key, cut to fit 40 characters; past 20 taken keys the copy lands with none
test("Duplicate gives a keyed workflow's copy the next free copy key", async () => {
  const taken = () => failure("23505", 'duplicate key value violates unique constraint "workflows_client_id_key_key"');
  const keyed = (key: string) => fake.ok("workflows.select", { id: 5, client_id: 7, key, name: "Nurture", draft: draftOf([task("Call them")]), folder_id: null, updated_at: BASE, clients: { pack_key: "hvac" } });
  const keys = () => fake.all("workflows.insert").map((call) => (call.payload as TemplateInsert).key);

  keyed("nurture");
  member();
  fake.failOnce("workflows.insert", taken());
  fake.failOnce("workflows.insert", taken());
  fake.ok("workflows.insert", [{ id: 23 }]);
  expect(await duplicateWorkflow({ id: 5 })).toEqual({ ok: true, data: { id: 23 } });
  expect(keys()).toEqual(["nurture_copy", "nurture_copy_2", "nurture_copy_3"]);

  fake.reset();
  keyed("nurture_copy_3");
  member();
  fake.ok("workflows.insert", [{ id: 24 }]);
  await duplicateWorkflow({ id: 5 });
  expect(keys()).toEqual(["nurture_copy"]);

  fake.reset();
  keyed("a_very_long_template_key_of_forty_chars1"); // 40 characters, the most a key holds
  member();
  fake.ok("workflows.insert", [{ id: 25 }]);
  await duplicateWorkflow({ id: 5 });
  expect(keys()).toEqual(["a_very_long_template_key_of_forty_c_copy"]);

  fake.reset();
  keyed("nurture");
  member();
  for (let i = 0; i < 20; i++) fake.failOnce("workflows.insert", taken());
  fake.ok("workflows.insert", [{ id: 26 }]);
  expect(await duplicateWorkflow({ id: 5 })).toEqual({ ok: true, data: { id: 26 } });
  expect(keys()).toHaveLength(21);
  expect(keys().at(-2)).toBe("nurture_copy_20");
  expect(keys().at(-1)).toBeUndefined();
});

test("addTemplate refuses an unknown template and the funding and credit repair packs' templates for other clients, in words", async () => {
  // EN82, with a template of each (neither pack has one today)
  const fixture = (tag: string, name: string) => ({
    name,
    definition: {
      schema: 1,
      triggers: [{ id: "t_fund0001", kind: "contact.tag_added", params: { tag } }],
      settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
      goals: [],
      nodes: [{ id: "n_task0001", type: "action", kind: "create_task", params: { title: "Check where the file stands" } }],
    },
  });
  const regulated = packRows((rows) => {
    for (const row of rows) {
      const definition = row.definition as { workflows?: Record<string, unknown> };
      if (row.key === "funding") row.definition = { ...definition, workflows: { ...definition.workflows, funding_status_check: fixture("funded", "Funding status check") } };
      if (row.key === "credit-repair") row.definition = { ...definition, workflows: { ...definition.workflows, dispute_check: fixture("disputed", "Dispute check") } };
    }
  });
  for (const packKey of ["hvac", "credit-repair", null]) {
    fake.reset();
    templateReads(packKey, [], regulated);
    expect(await addTemplate({ client_id: 7, template_key: "funding_status_check" })).toEqual({ ok: false, error: "This template is only for clients on the Funding brokerage pack." });
    expect(fake.all("workflows.insert")).toEqual([]);
  }
  fake.reset();
  templateReads("funding", [], regulated);
  fake.ok("workflows.insert", [{ id: 35 }]);
  expect(await addTemplate({ client_id: 7, template_key: "funding_status_check" })).toEqual({ ok: true, data: { id: 35, name: "Funding status check" } });
  fake.reset();
  templateReads("hvac", [], regulated);
  expect(await addTemplate({ client_id: 7, template_key: "dispute_check" })).toEqual({ ok: false, error: "This template is only for clients on the Credit repair pack." });

  // a key no pack has: plain words, nothing written
  fake.reset();
  templateReads("hvac");
  expect(await addTemplate({ client_id: 7, template_key: "teleport" })).toEqual({ ok: false, error: "That template is not available. Reload the page to see the templates there are." });
  expect(fake.all("workflows.insert")).toEqual([]);
  // a client the member does not reach
  fake.reset();
  fake.ok("clients.select", null);
  expect(await addTemplate({ client_id: 7, template_key: "speed_to_lead" })).toEqual({ ok: false, error: "Client not found." });
  expect(await addTemplate({ client_id: 0, template_key: "speed_to_lead" })).toMatchObject({ ok: false, fieldErrors: { client_id: "Choose a client" } });
  expect(fake.all("workflows.insert")).toEqual([]);
});

// Cleanup round 1 (M2): a key that cannot be a template's (workflows_key_check's pattern) is refused at once, before the client or any pack
// is read, in the same plain words.
test("addTemplate refuses a template key that is not one before reading anything", async () => {
  for (const template_key of ["x".repeat(10_000), "Speed to lead", "DROP TABLE", "speed-to-lead", "", "a".repeat(41)]) {
    fake.reset();
    templateReads("hvac");
    expect(await addTemplate({ client_id: 7, template_key })).toEqual({ ok: false, error: "That template is not available. Reload the page to see the templates there are." });
    expect(fake.calls).toEqual([]); // no client, pack or workflow read, no insert
  }
});

test("Duplicate and describe-it drafts stay for owners and admins and take no key, now that the insert path is open to members", async () => {
  source(ready);
  member("staff");
  expect(await duplicateWorkflow({ id: 5 })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  expect(fake.all("workflows.insert")).toEqual([]);
  fake.reset();
  member("staff");
  expect(await createDraftWorkflow({ client_id: 7, name: "x", draft: ready })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  // an extra key in the input of the other paths writes nothing more: no key reaches a duplicate or a describe-it draft
  fake.reset();
  member();
  fake.ok("workflows.insert", [{ id: 36 }]);
  expect(await createDraftWorkflow({ client_id: 7, name: "x", draft: ready, key: "speed_to_lead" } as never)).toEqual({ ok: true, data: { id: 36 } });
  expect(Object.keys(fake.one("workflows.insert").payload as object).sort()).toEqual(["client_id", "draft", "name"]);
});

// ---- Task 77: adding contacts in bulk

// What startBulkAdd reads first: the workflow's client and its zone, then the caller's role (requireClientAdmin).
function bulkReads(role = "owner") {
  fake.ok("workflows.select", { client_id: 7, clients: { timezone: "America/Chicago" } });
  fake.ok("clients.select", { agency_id: 1 });
  fake.ok("agency_members.select", { role });
  fake.ok("segments.select", { name: "Last year" });
  fake.ok("rpc.enrollment_job_create", 42);
  fake.ok("enrollment_jobs.select", { total: 312 });
}
const NOW_77 = new Date("2026-10-11T12:00:00Z");
async function at(now: Date, run: () => Promise<void>) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  try {
    await run();
  } finally {
    vi.useRealTimers();
  }
}

test("a bulk add at a set time reads it in the client's zone, a time in the spring-forward gap as the change, and spreads 50 a day", async () => {
  await at(NOW_77, async () => {
    bulkReads();
    // 2:30 AM on 2027-03-14 never happens in Chicago (clocks go from 2:00 to 3:00): it is 3:00 CDT, the moment they change, the engine's
    // rule (private.local_instant, ruling EN80)
    expect(await startBulkAdd({ workflow_id: 5, selection: { segment_id: 3 }, at: "2027-03-14T02:30", batch: { size: 50, every: 1, unit: "days" } })).toEqual({
      ok: true,
      data: { id: 42, total: 312 },
    });
    expect(fake.one("rpc.enrollment_job_create").payload).toEqual({
      p_workflow_id: 5,
      p_selection: { segment_id: 3 },
      p_selection_label: "Last year",
      p_start_at: "2027-03-14T08:00:00.000Z",
      p_batch_size: 50,
      p_every_minutes: 1440,
    });
    // now, all at once: no time and no batches go to the database
    fake.reset();
    bulkReads();
    expect(await startBulkAdd({ workflow_id: 5, selection: { segment_id: 3 }, at: null, batch: null })).toMatchObject({ ok: true });
    expect(fake.one("rpc.enrollment_job_create").payload).toMatchObject({ p_start_at: null, p_batch_size: null, p_every_minutes: null });
  });
});

test("a filter is named by its conditions with sensitive numbers removed, and chosen contacts by how many are this client's", async () => {
  bulkReads();
  fake.ok("field_definitions.select", [{ key: "plan", label: "Service plan" }, { key: "ref", label: "Reference" }]);
  const filter = {
    all: [
      { field: "tags", op: "contains" as const, value: "vip" },
      { field: "custom.plan", op: "eq" as const, value: "Gold" },
      { field: "custom.ref", op: "eq" as const, value: "123-45-6789" },
    ],
  };
  expect(await startBulkAdd({ workflow_id: 5, selection: { filter }, at: null, batch: null })).toMatchObject({ ok: true });
  expect(fake.one("rpc.enrollment_job_create").payload).toMatchObject({
    p_selection: { filter },
    p_selection_label: "Everyone who matches: Tags include vip and Service plan is Gold and Reference is [removed]", // M9
  });
  // M6: 3 ids sent, one of them another client's (or gone): the label counts the 2 the database resolves, as the job's total will
  fake.reset();
  bulkReads();
  fake.ok("rpc.enrollment_job_preview", [{ total: 2, already_in: 0, no_marketing_sms: 0, no_marketing_email: 0, reentry: "after_end" }]);
  expect(await startBulkAdd({ workflow_id: 5, selection: { ids: [3, 4, 3, 99] }, at: null, batch: null })).toMatchObject({ ok: true });
  expect(fake.one("rpc.enrollment_job_preview").payload).toEqual({ p_workflow_id: 5, p_selection: { ids: [3, 4, 99] } });
  expect(fake.one("rpc.enrollment_job_create").payload).toMatchObject({ p_selection: { ids: [3, 4, 99] }, p_selection_label: "2 chosen contacts" });
});

test("a bulk add refuses a past or far time and a gap outside 5 minutes to 7 days at the field, and staff, before the database", async () => {
  await at(NOW_77, async () => {
    const refusals: [Parameters<typeof startBulkAdd>[0], Record<string, string>][] = [
      [{ workflow_id: 5, selection: { segment_id: 3 }, at: "2026-10-11T06:58", batch: null }, { at: "Pick a time that has not passed yet." }], // 11:58 UTC
      [{ workflow_id: 5, selection: { segment_id: 3 }, at: "2027-10-12T09:00", batch: null }, { at: "Pick a time within the next year." }],
      [{ workflow_id: 5, selection: { segment_id: 3 }, at: "2026-02-30T09:00", batch: null }, { at: "Enter a date and time." }],
      [{ workflow_id: 5, selection: { segment_id: 3 }, at: null, batch: { size: 50, every: 4, unit: "minutes" } }, { "batch.every": "Leave at least 5 minutes between batches." }],
      [{ workflow_id: 5, selection: { segment_id: 3 }, at: null, batch: { size: 50, every: 8, unit: "days" } }, { "batch.every": "Leave 7 days or less between batches." }],
      [{ workflow_id: 5, selection: { segment_id: 3 }, at: null, batch: { size: 1001, every: 1, unit: "days" } }, { "batch.size": "Use 1 to 1,000 contacts per batch." }],
      // the cap under its own key, not "Invalid input" under selection (zod 4.6.7, EN385)
      [{ workflow_id: 5, selection: { ids: Array.from({ length: 10_001 }, (_, i) => i + 1) }, at: null, batch: null }, { "selection.ids": CODE_MESSAGES.WF005! }],
    ];
    for (const [input, fieldErrors] of refusals) {
      fake.reset();
      bulkReads();
      expect(await startBulkAdd(input)).toMatchObject({ ok: false, fieldErrors });
      expect(fake.all("rpc.enrollment_job_create")).toEqual([]);
    }
    fake.reset();
    bulkReads("staff");
    expect(await startBulkAdd({ workflow_id: 5, selection: { segment_id: 3 }, at: null, batch: null })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
    expect(fake.all("rpc.enrollment_job_create")).toEqual([]);
  });
});

test("the database's refusals of a bulk add read in plain words", async () => {
  for (const [code, words] of [
    ["WF004", "This workflow cannot be started by hand."],
    ["WF005", "Pick 10,000 contacts or fewer."],
    ["WF006", "The last batch would start more than a year from now. Use bigger batches or a shorter gap."],
    ["WF008", "No contacts match, so nothing was started."],
    ["CR007", "Only owners and admins can do this."],
  ]) {
    fake.reset();
    bulkReads();
    fake.fail("rpc.enrollment_job_create", failure(code!));
    expect(await startBulkAdd({ workflow_id: 5, selection: { segment_id: 3 }, at: null, batch: null })).toEqual({ ok: false, error: words });
  }
});

test("the preview sends the selection in the request body, and Cancel the rest is for owners and admins", async () => {
  fake.ok("rpc.enrollment_job_preview", [{ total: 312, already_in: 40, no_marketing_sms: 25, no_marketing_email: 30, reentry: "queue" }]);
  expect(await previewBulkAdd({ workflow_id: 5, selection: { segment_id: 3 } })).toEqual({
    ok: true,
    data: { total: 312, already_in: 40, no_marketing_sms: 25, no_marketing_email: 30, reentry: "queue" },
  });
  expect(fake.one("rpc.enrollment_job_preview").payload).toEqual({ p_workflow_id: 5, p_selection: { segment_id: 3 } });
  expect(await previewBulkAdd({ workflow_id: 5, selection: { segment_id: 3, ids: [1] } as never })).toMatchObject({ ok: false });

  fake.reset();
  fake.ok("enrollment_jobs.select", { client_id: 7 });
  fake.ok("clients.select", { agency_id: 1 });
  fake.ok("agency_members.select", { role: "admin" });
  fake.ok("rpc.enrollment_job_cancel", 3);
  expect(await cancelBulkAdd({ id: 42 })).toEqual({ ok: true, data: { count: 3 } });
  expect(fake.one("rpc.enrollment_job_cancel").payload).toEqual({ p_job_id: 42 });
  fake.reset();
  fake.ok("enrollment_jobs.select", { client_id: 7 });
  fake.ok("clients.select", { agency_id: 1 });
  fake.ok("agency_members.select", { role: "staff" });
  expect(await cancelBulkAdd({ id: 42 })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  expect(fake.all("rpc.enrollment_job_cancel")).toEqual([]);
});

// ---- Task 78: delete with a 90-day restore, folders

test("delete is for owners and admins, of a workflow that is off (WF009); restore brings one back from the trash", async () => {
  workflow(draftOf([]));
  fake.ok("rpc.workflow_delete", null);
  expect(await deleteWorkflow({ id: 5 })).toEqual({ ok: true, data: null });
  expect(fake.one("rpc.workflow_delete").payload).toEqual({ p_workflow_id: 5 });
  expect(fake.all("workflows.select")[0]!.filters).toContainEqual(["is", "deleted_at", null]); // a workflow already in the trash is not found
  fake.fail("rpc.workflow_delete", failure("WF009"));
  expect(await deleteWorkflow({ id: 5 })).toEqual({ ok: false, error: "Turn the workflow off before deleting it." });
  expect(CODE_MESSAGES.WF006).toMatch(/^The last batch/); // EN77: WF006 stays the bulk add's

  // restore reads the workflow in the trash (the list's Deleted view), then asks the database
  fake.reset();
  fake.ok("workflows.select", { client_id: 7 });
  member();
  fake.ok("rpc.workflow_restore", null);
  expect(await restoreWorkflow({ id: 5 })).toEqual({ ok: true, data: null });
  expect(fake.one("rpc.workflow_restore").payload).toEqual({ p_workflow_id: 5 });
  expect(fake.one("workflows.select").filters).toEqual([["eq", "id", 5], ["maybeSingle"]]);
  fake.ok("workflows.select", null);
  expect(await restoreWorkflow({ id: 5 })).toEqual({ ok: false, error: "Workflow not found." });

  // staff are refused before the database is asked
  fake.reset();
  workflow(draftOf([]), "hvac", "staff");
  expect(await deleteWorkflow({ id: 5 })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  fake.ok("workflows.select", { client_id: 7 });
  expect(await restoreWorkflow({ id: 5 })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  expect(fake.calls.filter((c) => c.key.startsWith("rpc."))).toEqual([]);
});

// Fix round 1 (I1): a workflow in the trash takes no version into its draft, no publish and no move of runs (WF007 in the database), in words
test("restoring a version into a deleted workflow's draft says to restore the workflow first", async () => {
  fake.fail("rpc.workflow_restore_version", failure("WF007"));
  expect(await restoreWorkflowVersion({ id: 5, version: 1 })).toEqual({ ok: false, error: "This workflow is in Deleted. Restore it first." });
  expect(fake.all("workflows.select")).toEqual([]); // nothing read after the refusal
});

// Task 97: workflows move by folder id, one or many at once; folders are records owners and admins manage
test("moving workflows to a folder writes the folder and nothing else; row-level security decides who may", async () => {
  fake.ok("workflows.update", [{ id: 5 }, { id: 6 }]);
  expect(await moveToFolder({ client_id: 7, ids: [5, 6], folder_id: 40 })).toEqual({ ok: true, data: { count: 2 } });
  const call = fake.one("workflows.update");
  expect(call.payload).toEqual({ folder_id: 40 });
  expect(call.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["in", "id", [5, 6]], ["is", "deleted_at", null]]));
  expect(fake.calls.map((c) => c.key)).toEqual(["workflows.update"]); // no admin check: whoever may edit the workflow may move it
  // out of its folder
  fake.reset();
  fake.ok("workflows.update", [{ id: 5 }]);
  expect(await moveToFolder({ client_id: 7, ids: [5], folder_id: null })).toEqual({ ok: true, data: { count: 1 } });
  expect(fake.one("workflows.update").payload).toEqual({ folder_id: null });
  // ids are checked, the client too, and a list repeats no id
  expect(await moveToFolder({ client_id: 0, ids: [5], folder_id: 40 })).toMatchObject({ ok: false });
  expect(await moveToFolder({ client_id: 7, ids: [], folder_id: 40 })).toMatchObject({ ok: false });
  expect(await moveToFolder({ client_id: 7, ids: [0], folder_id: 40 })).toMatchObject({ ok: false });
  expect(await moveToFolder({ client_id: 7, ids: Array.from({ length: 501 }, (_, i) => i + 1), folder_id: 40 })).toMatchObject({ ok: false });
  fake.reset();
  fake.ok("workflows.update", [{ id: 5 }]);
  await moveToFolder({ client_id: 7, ids: [5, 5], folder_id: 40 });
  expect(fake.one("workflows.update").filters).toContainEqual(["in", "id", [5]]);
  // none moved (in the trash, not the member's to edit, or of another client: C64, a drag from another client's tab): not found; a folder
  // of another client or gone, in words
  fake.reset();
  fake.ok("workflows.update", []);
  expect(await moveToFolder({ client_id: 7, ids: [5], folder_id: 40 })).toEqual({ ok: false, error: "Workflow not found." });
  fake.fail("workflows.update", failure("23503"));
  expect(await moveToFolder({ client_id: 7, ids: [5], folder_id: 99 })).toEqual({ ok: false, error: "That folder is not there any more. Reload the page." });
});

test("owners and admins create, rename and move folders; a taken name and a fourth level are said in words", async () => {
  member();
  fake.ok("workflow_folders.insert", [{ id: 41 }]);
  expect(await createFolder({ client_id: 7, name: "  Facebook ads ", parent_id: 40 })).toEqual({ ok: true, data: { id: 41 } });
  expect(fake.one("workflow_folders.insert").payload).toEqual({ client_id: 7, name: "Facebook ads", parent_id: 40 });
  expect(await createFolder({ client_id: 7, name: " ", parent_id: null })).toMatchObject({ ok: false, fieldErrors: { name: "Enter a folder name" } });
  expect(await createFolder({ client_id: 7, name: "x".repeat(61), parent_id: null })).toMatchObject({ ok: false, fieldErrors: { name: "Use 60 characters or fewer" } });
  expect(await createFolder({ client_id: 7, name: "😀".repeat(60), parent_id: null })).toMatchObject({ ok: true });
  fake.fail("workflow_folders.insert", failure("23505"));
  expect(await createFolder({ client_id: 7, name: "Leads", parent_id: null })).toEqual({
    ok: false,
    error: "A folder with this name is already there. Choose another name.",
    fieldErrors: { name: "A folder with this name is already there. Choose another name." },
  });
  fake.fail("workflow_folders.insert", failure("WF010"));
  expect(await createFolder({ client_id: 7, name: "Deep", parent_id: 43 })).toEqual({ ok: false, error: "Folders go 3 levels deep at most. Choose a folder higher up." });

  // rename and move read the folder's client first, then check the role
  fake.reset();
  fake.ok("workflow_folders.select", { client_id: 7 });
  member("admin");
  fake.ok("workflow_folders.update", [{ id: 41 }]);
  expect(await renameFolder({ id: 41, name: " Ads " })).toEqual({ ok: true, data: { id: 41 } });
  expect(fake.one("workflow_folders.update").payload).toEqual({ name: "Ads" });
  expect(fake.one("clients.select").filters).toContainEqual(["eq", "id", 7]);
  fake.fail("workflow_folders.update", failure("23505"));
  expect(await renameFolder({ id: 41, name: "Leads" })).toMatchObject({ ok: false, fieldErrors: { name: "A folder with this name is already there. Choose another name." } });
  fake.reset();
  fake.ok("workflow_folders.select", { client_id: 7 });
  member();
  fake.ok("workflow_folders.update", [{ id: 41 }]);
  expect(await moveFolder({ client_id: 7, id: 41, parent_id: null })).toEqual({ ok: true, data: { id: 41 } });
  expect(fake.one("workflow_folders.update").payload).toEqual({ parent_id: null });
  // C64: the folder is read and moved within the client of the tab it was dropped in, so another client's folder is not there
  expect(fake.one("workflow_folders.select").filters).toEqual(expect.arrayContaining([["eq", "id", 41], ["eq", "client_id", 7]]));
  expect(fake.one("workflow_folders.update").filters).toEqual(expect.arrayContaining([["eq", "id", 41], ["eq", "client_id", 7]]));
  expect(await moveFolder({ client_id: 0, id: 41, parent_id: null })).toMatchObject({ ok: false });
  fake.fail("workflow_folders.update", failure("WF011"));
  expect(await moveFolder({ client_id: 7, id: 41, parent_id: 42 })).toEqual({ ok: false, error: "A folder cannot go inside itself or one of its own subfolders." });
  fake.fail("workflow_folders.update", failure("23505"));
  expect(await moveFolder({ client_id: 7, id: 41, parent_id: 42 })).toEqual({ ok: false, error: "A folder with this name is already there. Rename one of them first." });
  fake.reset();
  fake.ok("workflow_folders.select", null);
  expect(await renameFolder({ id: 41, name: "Ads" })).toEqual({ ok: false, error: "That folder is not there any more. Reload the page." });

  // staff are refused before anything is written
  fake.reset();
  member("staff");
  expect(await createFolder({ client_id: 7, name: "Mine", parent_id: null })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  fake.ok("workflow_folders.select", { client_id: 7 });
  expect(await renameFolder({ id: 41, name: "Mine" })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  expect(await moveFolder({ client_id: 7, id: 41, parent_id: null })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  expect(fake.calls.filter((c) => c.key.endsWith(".insert") || c.key.endsWith(".update"))).toEqual([]);
});

test("deleting a folder asks the database, which moves its contents up one level; no workflow is deleted", async () => {
  fake.ok("rpc.workflow_folder_delete", null);
  expect(await deleteFolder({ id: 41 })).toEqual({ ok: true, data: null });
  expect(fake.one("rpc.workflow_folder_delete").payload).toEqual({ p_folder_id: 41 });
  expect(fake.calls.filter((c) => c.key.startsWith("workflows."))).toEqual([]);
  fake.fail("rpc.workflow_folder_delete", failure("CR007"));
  expect(await deleteFolder({ id: 41 })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  fake.fail("rpc.workflow_folder_delete", failure("23505"));
  expect(await deleteFolder({ id: 41 })).toEqual({ ok: false, error: "A subfolder has the same name as a folder one level up. Rename one of them first." });
  expect(await deleteFolder({ id: 0 })).toMatchObject({ ok: false });
});

// Task 97: the start page saves a new workflow in the folder it came from; Duplicate keeps the original's (above)
test("a new workflow or an added template can go straight into a folder", async () => {
  fake.ok("workflows.insert", [{ id: 12 }]);
  await createWorkflow({ client_id: 7, trigger_kind: "lead.received", folder_id: 40 });
  expect(fake.one("workflows.insert").payload).toMatchObject({ folder_id: 40 });
  fake.reset();
  fake.ok("workflows.insert", [{ id: 12 }]);
  await createWorkflow({ client_id: 7, trigger_kind: "lead.received" });
  expect(Object.keys(fake.one("workflows.insert").payload as object)).not.toContain("folder_id");
  fake.reset();
  templateReads("hvac");
  fake.ok("workflows.insert", [{ id: 31 }]);
  expect(await addTemplate({ client_id: 7, template_key: "speed_to_lead", folder_id: 40 })).toMatchObject({ ok: true });
  expect(fake.one("workflows.insert").payload).toMatchObject({ key: "speed_to_lead", folder_id: 40 });
  fake.reset();
  templateReads("hvac");
  fake.fail("workflows.insert", failure("23503"));
  expect(await addTemplate({ client_id: 7, template_key: "speed_to_lead", folder_id: 99 })).toEqual({ ok: false, error: "That folder is not there any more. Reload the page." });
  expect(await createWorkflow({ client_id: 7, folder_id: 0 })).toMatchObject({ ok: false });
});

test("Retry and Skip refuse the runs of a deleted workflow in words; Remove still ends them (EN78)", async () => {
  fake.ok("enrollments.select", [{ id: 1, client_id: 7, workflow_id: 5, status: "paused", error_code: "SELF_TRIGGER" }]);
  member("admin");
  fake.ok("workflows.select", [{ id: 5 }]); // the one in the trash
  const refused = { ok: false, error: "This workflow was deleted. Restore it before you retry or skip its runs." };
  expect(await retryRuns({ ids: [1] })).toEqual(refused);
  expect(await skipRuns({ ids: [1] })).toEqual(refused);
  expect(fake.all("workflows.select")[0]!.filters).toEqual(expect.arrayContaining([["in", "id", [5]], ["not", "deleted_at", "is", null]]));
  expect(fake.calls.filter((c) => c.key.startsWith("rpc."))).toEqual([]);
  fake.ok("rpc.enrollment_remove", 1);
  expect(await removeRuns({ ids: [1] })).toEqual({ ok: true, data: { count: 1 } });
});
