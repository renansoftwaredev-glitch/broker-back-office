// Task R6b-2 (lead engine spec rev 8 "Sequences"; EN428 C3, C5, C11, C17) against the local Supabase and the Anthropic mock (no real call, a
// test-only key): a lead's email drafted and checked in at most 2 attempts (H3), the prospecting template's step 1 sending the approved
// first email with no model call, steps 2 and 3 drafted by the engine into the approval that only outreach_draft_approve decides, a person's
// edit as the next revision (H5), and a win-back started for the emailable contacts only (H17).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { draftOutreachForLead, reviseOutreachDraft } from "@/lib/automation/outreach-draft";
import { startWinback } from "@/lib/automation/winback-start";
import type { Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";
import { type AnthropicMock, startAnthropicMock } from "./mocks/anthropic";

const admin = localAdmin();
const DAY = 86_400_000;
let fx: Fixture;
let owner: Member;
let mock: AnthropicMock;
let ownerBefore: number | null;
let own: number;
let leadId: number;
let contactId: number;
let runId: number;
let findingId: number;
let logged: unknown[][] = [];

const slots = (o: Record<string, string>) => Object.entries(o).map(([name, value]) => ({ name, value }));
const valid = () => ({
  subject: { phrase: "subject_site", slots: slots({ business_name: "Harbor Air" }) },
  sentences: [
    { phrase: "greet_name", slots: slots({ first_name: "Maria" }) },
    { phrase: "intro", slots: slots({ sender_first_name: "Dana", company_name: "Trifecta" }) },
    { text: "Your site has no way to book online.", facts: [`finding:${findingId}`] },
    { phrase: "close_reply", slots: [] },
  ],
});
const unbound = { subject: { phrase: "subject_site", slots: slots({ business_name: "Harbor Air" }) }, sentences: [{ text: "Most homeowners book at night.", facts: [] }] };

// The mock answers each request with the next structure given, as the structured output's text.
function answers(...structures: unknown[]) {
  const queue = [...structures];
  mock.reply = (body) => ({
    status: 200,
    body: {
      id: `msg_${mock.requests.length}`, type: "message", role: "assistant", model: body.model,
      content: [{ type: "text", text: JSON.stringify(queue.shift() ?? unbound) }],
      stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 2_000, output_tokens: 300 },
    },
  });
}
const db = () => scopedDb(admin, own);
const checkOf = async (id: number) =>
  ok(await admin.from("outreach_checks").select("lead_id, step, enrollment_id, node_id, revision, superseded_by, rules_result, rules_problems, fact_result, passed, subject, body, content_sha256, sender_id, company_name, approved_by")
    .eq("id", id).single(), "read the check");
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const codes = (problems: Json) => (problems as { code: string }[]).map((p) => p.code);
// stands in for R6b-3's Fact check, which will write it
const supported = async (id: number) => ok(await admin.from("outreach_checks").update({ fact_result: "supported" }).eq("id", id).select("id"), "the Fact check supports it");
const runsOf = async (workflowId: number) => ok(await admin.from("enrollments").select("id, status, node_id, vars, wait, error_code").eq("workflow_id", workflowId).order("id"), "read the runs");
const prospecting = (): WorkflowDefinition => JSON.parse(readFileSync(join(process.cwd(), "packs/overlays/ai-agency.json"), "utf8")).workflows.prospecting_3.definition;

beforeAll(async () => {
  vi.stubEnv("APP_URL", "http://app.example.test");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
  mock = await startAnthropicMock({ keepBodies: true });
  vi.stubEnv("ANTHROPIC_BASE_URL", mock.url);
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  ok(await admin.auth.admin.updateUserById(owner.id, { user_metadata: { full_name: "Dana Reyes" } }).then((r) => ({ data: r.data.user, error: r.error })), "name the sender");
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
  own = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trifecta", pack_key: "ai-agency", pack_version: 1, timezone: "America/New_York" }).select("id").single(), "make the account").id;
  await fx.ownAccount(own);
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull();
  ok(await admin.from("client_billing").upsert({ client_id: own, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "AI for the account");
  ok(await admin.from("messaging_settings").insert({ client_id: own, email_provider: "gmail" }).select("client_id"), "its email provider");
  ok(await admin.from("locations").insert({ client_id: own, name: "Office", address: "100 Example Way, Tampa, FL 33602" }).select("id"), "its postal address");

  const company = ok(await admin.from("companies").insert({ client_id: own, name: "Harbor Air", domain: "harbor-air.example" }).select("id").single(), "make the company").id;
  contactId = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Maria", email: "maria@harbor-air.example", company_id: company }).select("id").single(), "make the contact").id;
  runId = ok(await admin.from("outbound_runs").insert({
    client_id: own, kind: "prospecting", name: "Tampa HVAC", trades: ["hvac"], created_by: owner.id,
    coverage_plan: { areas: [{ key: "tampa-bay", name: "Tampa Bay", state: "FL" }], current: 0 },
  }).select("id").single(), "make the run").id;
  leadId = ok(await admin.from("outbound_leads").insert({ client_id: own, run_id: runId, company_id: company, contact_id: contactId, state: "ready" }).select("id").single(), "make the lead").id;
  ok(await admin.from("lead_facts").insert([
    { client_id: own, lead_id: leadId, kind: "trade", value: { trade: "hvac" }, source_kind: "overture" },
    { client_id: own, lead_id: leadId, kind: "location", value: { city: "Tampa", county: "Hillsborough County", state: "FL" }, source_kind: "overture" },
  ]).select("id"), "the lead's facts");
  const audit = ok(await admin.from("business_audits").insert({ client_id: own, company_id: company, url: "https://harbor-air.example/", mode: "light", status: "auto_done" })
    .select("id").single(), "make the light audit").id;
  const evidence = ok(await admin.from("business_audit_evidence").insert({
    client_id: own, audit_id: audit, check_key: "booking", kind: "pages_read", pages: ["https://harbor-air.example/"], captured_at: new Date().toISOString(),
  }).select("id").single(), "its evidence").id;
  findingId = ok(await admin.from("business_audit_findings").insert({
    client_id: own, audit_id: audit, company_id: company, check_key: "booking", key: "no_online_booking", kind: "lack", severity: 3,
    sentence: "We did not find a way to book online on the pages we read.", evidence_ids: [evidence], measured_at: new Date(Date.now() - DAY).toISOString(),
  }).select("id").single(), "its finding").id;
}, 90_000);

beforeEach(() => {
  logged = [];
  for (const level of ["error", "info", "log", "warn"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push([level, ...args]));
});

afterAll(async () => {
  vi.restoreAllMocks();
  if (ownerBefore !== undefined) expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull();
  await fx?.cleanup();
  await mock?.close();
  vi.unstubAllEnvs();
}, 60_000);

// Prompts, facts and drafts never reach a log: codes, ids, the model and token counts only
const quiet = () => {
  const text = JSON.stringify(logged).toLowerCase();
  for (const secret of ["harbor air", "maria", "book online", "homeowners", "dana"]) expect(text).not.toContain(secret);
};

test("H3: an unbound sentence twice is a refused check after exactly 2 attempts, the retry told why", async () => {
  answers(unbound, unbound);
  const before = mock.requests.length;
  const { checkId } = await draftOutreachForLead(db(), leadId, 1);
  expect(mock.requests.slice(before).map((r) => r.model)).toEqual(["claude-sonnet-5-5", "claude-sonnet-5-5"]);
  const [first, second] = mock.bodies.slice(before).map((b) => JSON.parse(b) as { system: string; messages: { content: string }[] });
  expect(first!.messages[0]!.content).not.toContain('"problems"');
  expect(second!.messages[0]!.content).toContain('"problems"');
  expect(second!.messages[0]!.content).toContain("UNBOUND");
  const check = await checkOf(checkId);
  expect([check.lead_id, check.step, check.revision, check.rules_result, check.fact_result, check.passed]).toEqual([leadId, 1, 1, "refused", null, false]);
  expect(codes(check.rules_problems)).toContain("UNBOUND");
  quiet();
});

test("H3: a valid structure is one attempt, the Rules check passed, the Fact check not run, so not passed; its text is its hash's", async () => {
  answers(valid());
  const before = mock.requests.length;
  const { checkId } = await draftOutreachForLead(db(), leadId, 1);
  expect(mock.requests.length - before).toBe(1);
  const check = await checkOf(checkId);
  expect([check.revision, check.rules_result, check.fact_result, check.passed, check.sender_id, check.company_name]).toEqual([2, "passed", null, false, owner.id, "Trifecta"]);
  expect(check.subject).toBe("About the Harbor Air website");
  expect(check.body).toBe("Hi Maria,\n\nI'm Dana at Trifecta. Your site has no way to book online.\n\nIf it would help, just reply to this email.");
  expect(check.content_sha256).toBe(sha(`${check.subject}\n\n${check.body}`));
  // the input names facts by id and offers only the phrases this lead can take
  const input = JSON.parse(JSON.parse(mock.bodies.at(-1)!).messages[0].content.replace(/^<input>\n|\n<\/input>$/g, "")) as { facts: { id: string }[]; phrases: { id: string }[] };
  expect(input.facts.map((f) => f.id)).toEqual([`finding:${findingId}`]);
  expect(input.phrases.map((p) => p.id)).toEqual(["intro", "greet_team", "greet_name", "close_reply"]); // no offer, no local intro, no follow-up yet
  quiet();
});

test("H3 fails closed with no key, and with no AI for the account", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  await expect(draftOutreachForLead(db(), leadId, 1)).rejects.toThrow("AI_NOT_CONFIGURED");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
  ok(await admin.from("client_billing").update({ ai_addon: null }).eq("client_id", own).select("client_id"), "take AI away");
  try {
    const before = mock.requests.length;
    await expect(draftOutreachForLead(db(), leadId, 1)).rejects.toThrow("AI_ADDON_NEEDED");
    expect(mock.requests.length).toBe(before);
  } finally {
    ok(await admin.from("client_billing").update({ ai_addon: "growth" }).eq("client_id", own).select("client_id"), "give AI back");
  }
});

test("step 1 of the prospecting template sends the approved first email and calls the model zero times", async () => {
  const [newest] = ok(await admin.from("outreach_checks").select("id").eq("lead_id", leadId).eq("step", 1).is("superseded_by", null), "the newest first email");
  // not passed yet: nothing can be approved
  expect((await owner.client.rpc("outreach_draft_approve", { p_client_id: own, p_check_id: newest!.id })).error?.code).toBe("OB024");
  await supported(newest!.id);
  expect((await owner.client.rpc("outreach_draft_approve", { p_client_id: own, p_check_id: newest!.id })).error).toBeNull();
  expect(ok(await admin.from("outbound_leads").select("state").eq("id", leadId).single(), "the lead").state).toBe("approved");
  const check = await checkOf(newest!.id);

  const { workflowId } = await publishWorkflow(fx, { id: own }, prospecting());
  ok(await admin.from("outbound_runs").update({ workflow_id: workflowId }).eq("id", runId).select("id"), "the run's workflow");
  // the marketing gate today (R6c-1 brings the outreach purpose, where no consent row is needed)
  ok(await admin.from("consents").insert({ client_id: own, contact_id: contactId, channel: "email", purpose: "marketing", status: "granted", source: "test" }).select("id"), "consent");
  expect((await owner.client.rpc("enrollment_start_manual", { p_workflow_id: workflowId, p_contact_id: contactId })).error).toBeNull();
  const before = mock.requests.length;
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  await tick({ providers: { email: mail.sender } });
  expect(mock.requests.length).toBe(before);
  expect(mail.sent).toHaveLength(1);
  expect(mail.sent[0]).toMatchObject({ to: "maria@harbor-air.example", subject: check.subject });
  expect(mail.sent[0]!.body.startsWith(check.body!)).toBe(true);
  const [run] = await runsOf(workflowId);
  expect([run!.status, run!.node_id]).toEqual(["active", "n_pwait001"]);
  expect((run!.vars as { approved: Record<string, string> }).approved).toEqual({ first: check.body, first_subject: check.subject });
  // the business-days wait: 3 weekdays later at the same time in the contact's zone (none: the account's, New York)
  const waitUntil = Date.parse((run!.wait as { until: string }).until);
  expect(waitUntil - Date.now()).toBeGreaterThan(3 * DAY - 60_000);
  expect(waitUntil - Date.now()).toBeLessThan(5 * DAY + 3_600_000);
});

test("steps 2 and 3: the engine drafts in at most 2 attempts into the approval; a person's edit is the next revision; only its approval sends it", async () => {
  const second: WorkflowDefinition = {
    schema: 1,
    triggers: [{ id: "t_manual01", kind: "manual", params: {} }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: true, pause_on_closed_days: false },
    goals: [],
    nodes: [
      { id: "n_pdraft02", type: "action", kind: "ai_draft", params: { name: "second", mode: "outreach", step: 2 } },
      { id: "n_pappr002", type: "approval", approver: { role: "owner_or_admin" }, reviews: ["second", "second_subject"], timeout_hours: 48, on_timeout: [] },
      { id: "n_psend002", type: "action", kind: "send_email", purpose: "marketing", params: { subject: "{{draft.second_subject}}", body: "{{draft.second}}" }, on_fail: { mode: "task" } },
    ],
  };
  const { workflowId } = await publishWorkflow(fx, { id: own }, second);
  ok(await admin.from("outbound_runs").update({ workflow_id: workflowId }).eq("id", runId).select("id"), "the run's workflow");
  answers(unbound, unbound);
  const before = mock.requests.length;
  expect((await owner.client.rpc("enrollment_start_manual", { p_workflow_id: workflowId, p_contact_id: contactId })).error).toBeNull();
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mock.requests.length - before).toBe(2);
  const [run] = await runsOf(workflowId);
  expect([run!.status, run!.node_id, (run!.wait as { event?: string }).event]).toEqual(["active", "n_pappr002", "approval.decided"]);
  const [refused] = ok(await admin.from("outreach_checks").select("id").eq("enrollment_id", run!.id), "the step's check");
  const draft = await checkOf(refused!.id);
  expect([draft.step, draft.node_id, draft.revision, draft.rules_result]).toEqual([null, "n_pdraft02", 1, "refused"]);
  expect((run!.vars as Record<string, string>).draft_second).toBe(draft.body);

  // the generic approval refuses a prospecting email, edited or not
  const since = (run!.wait as { since: string }).since;
  expect((await owner.client.rpc("enrollment_approve", { p_enrollment_id: run!.id, p_node_id: "n_pappr002", p_since: since, p_approve: true, p_edits: {} })).error?.code).toBe("OB025");
  // a person's edit: checked as the next revision of the run's draft, with the same sender
  const edited = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId: refused!.id, structure: valid() });
  expect(edited.rules).toEqual([]);
  const revision = await checkOf(edited.checkId);
  expect([revision.enrollment_id, revision.node_id, revision.revision, revision.rules_result, revision.sender_id]).toEqual([run!.id, "n_pdraft02", 2, "passed", owner.id]);
  expect((await checkOf(refused!.id)).superseded_by).toBe(edited.checkId);
  expect(mock.requests.length - before).toBe(2); // an edit calls no model
  await supported(edited.checkId);
  expect((await owner.client.rpc("outreach_draft_approve", { p_client_id: own, p_check_id: edited.checkId })).error).toBeNull();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(1);
  expect(mail.sent[0]!.subject).toBe(revision.subject);
  expect(mail.sent[0]!.body.startsWith(revision.body!)).toBe(true);
  quiet();
});

test("H17: a win-back is its own published workflow, started for the contacts that can be emailed only", async () => {
  const shop = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Main St Plumbing", timezone: "America/Chicago" }).select("id").single(), "a client").id;
  await fx.ownAccount(shop); // the campaigns module
  const people = ok(await admin.from("contacts").insert([
    { client_id: shop, first_name: "Ann", email: "ann@example.test" },
    { client_id: shop, first_name: "Bo", email: "bo@example.test" },
    { client_id: shop, first_name: "Cy" },
  ]).select("id, first_name"), "its contacts");
  const id = (name: string) => people.find((p) => p.first_name === name)!.id;
  ok(await admin.from("consents").insert([
    { client_id: shop, contact_id: id("Ann"), channel: "email", purpose: "marketing", status: "granted", source: "test" },
    { client_id: shop, contact_id: id("Cy"), channel: "email", purpose: "marketing", status: "granted", source: "test" },
  ]).select("id"), "consents");
  const started = await startWinback(scopedDb(admin, shop), shop, { all: [] }, "winback_2", owner.id);
  expect(started.enrolled).toBe(1);
  const workflow = ok(await admin.from("workflows").select("name, enabled, trigger_kinds, current_version_id").eq("id", started.workflowId).single(), "the workflow");
  expect([workflow.name, workflow.enabled, workflow.trigger_kinds]).toEqual(["Win-back, 2 emails", true, ["manual"]]);
  await admin.rpc("engine_match_events", { p_limit: 50 });
  expect((await runsOf(started.workflowId)).length).toBe(1);
  expect(ok(await admin.from("enrollments").select("contact_id").eq("workflow_id", started.workflowId), "the run").map((r) => r.contact_id)).toEqual([id("Ann")]);
});
