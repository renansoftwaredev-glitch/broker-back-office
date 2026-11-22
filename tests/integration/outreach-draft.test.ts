// Task R6b-2 (lead engine spec rev 8 "Sequences"; EN428 C3, C5, C11, C17) against the local Supabase and the Anthropic mock (no real call, a
// test-only key): a lead's email drafted and checked in at most 2 model calls (H3), the prospecting template's step 1 sending the approved
// first email with no model call, steps 2 and 3 drafted by the engine into the approval that only outreach_draft_approve decides, a person's
// edit as the next revision (H5), and a win-back started for the emailable contacts only (H17). Fix round 1 (Ruling EN450): the 2 calls are
// a draft's in all, across runs, ticks and retries (I1); step 1's guards, the retry after an unusable answer and the resume after no time
// (I2); the engine's fail-closed checks, the demo path, the system prompt kept out of the logs and a win-back started once (M4, M5, M7).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { draftOutreachForLead, reviseOutreachDraft } from "@/lib/automation/outreach-draft";
import { loadReviewQueue } from "@/lib/outreach/review";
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
let runId: number;
let main: Lead;
let logged: unknown[][] = [];
let made = 0;

type Lead = { leadId: number; contactId: number; findingId: number; email: string };
const slots = (o: Record<string, string>) => Object.entries(o).map(([name, value]) => ({ name, value }));
const valid = (lead: Lead) => ({
  subject: { phrase: "subject_site", slots: slots({ business_name: "Harbor Air" }) },
  sentences: [
    { phrase: "greet_name", slots: slots({ first_name: "Maria" }) },
    { phrase: "intro", slots: slots({ sender_first_name: "Dana", company_name: "Trifecta" }) },
    { text: "Your site has no way to book online.", facts: [`finding:${lead.findingId}`] },
    { phrase: "close_reply", slots: [] },
  ],
});
const unbound = { subject: { phrase: "subject_site", slots: slots({ business_name: "Harbor Air" }) }, sentences: [{ text: "Most homeowners book at night.", facts: [] }] };
// what the mock answers: a structure (as the structured output's text), a failed call (overloaded), or a structure that comes late
const overloaded = { fail: 529 } as const;
const slow = (structure: unknown, ms: number) => ({ slow: ms, structure });

// The mock answers each request with the next answer given (then unbound ones).
function answers(...given: unknown[]) {
  const queue = [...given];
  mock.reply = async (body) => {
    let next = queue.length ? queue.shift() : unbound;
    if (typeof next === "object" && next !== null && "fail" in next) {
      return { status: (next as { fail: number }).fail, body: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } };
    }
    if (typeof next === "object" && next !== null && "slow" in next) {
      const late = next as { slow: number; structure: unknown };
      await new Promise((resolve) => setTimeout(resolve, late.slow));
      next = late.structure;
    }
    return {
      status: 200,
      body: {
        id: `msg_${mock.requests.length}`, type: "message", role: "assistant", model: body.model,
        content: [{ type: "text", text: JSON.stringify(next) }],
        stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 2_000, output_tokens: 300 },
      },
    };
  };
}
const db = () => scopedDb(admin, own);
const checkOf = async (id: number) =>
  ok(await admin.from("outreach_checks").select("lead_id, step, enrollment_id, node_id, revision, superseded_by, rules_result, rules_problems, fact_result, passed, subject, body, content_sha256, sender_id, company_name, approved_by, edited_by")
    .eq("id", id).single(), "read the check");
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const codes = (problems: Json) => (problems as { code: string }[]).map((p) => p.code);
// sets the Fact check's result by hand (the mock's queue answers the writer; R6b-3's own tests answer the Fact check, outreach-fact-check.test.ts)
// another check of the same run, as the engine would save it, with its node or visit changed
async function copyCheck(id: number, change: { nodeId?: string; visitNo?: number }): Promise<number> {
  const c = ok(await admin.from("outreach_checks").select("*").eq("id", id).single(), "read the check");
  return ok(await admin.rpc("outreach_check_save", {
    p_client_id: c.client_id, p_lead_id: c.lead_id!, p_kind: c.kind, p_step: c.step!, p_enrollment_id: c.enrollment_id!, p_node_id: change.nodeId ?? c.node_id!,
    p_visit_no: change.visitNo ?? c.visit_no!, p_reply_message_id: null as never, p_content_sha256: c.content_sha256, p_structure: c.structure, p_company_name: c.company_name!,
    p_sender_id: c.sender_id!, p_previous_message_id: c.previous_message_id!, p_rules_result: c.rules_result, p_rules_problems: c.rules_problems,
    p_fact_result: c.fact_result!, p_fact_reasons: c.fact_reasons, p_subject: c.subject!, p_body: c.body!,
  }), "save another check") as number;
}
const supported = async (id: number) => ok(await admin.from("outreach_checks").update({ fact_result: "supported" }).eq("id", id).select("id"), "the Fact check supports it");
const runsOf = async (workflowId: number) => ok(await admin.from("enrollments").select("id, status, node_id, vars, wait, error_code, next_run_at").eq("workflow_id", workflowId).order("id"), "read the runs");
const failedLines = async (workflowId: number) =>
  ok(await admin.from("enrollment_events").select("reason_code").eq("workflow_id", workflowId).eq("kind", "step_failed"), "read the run log").map((e) => e.reason_code);
const prospecting = (): WorkflowDefinition => JSON.parse(readFileSync(join(process.cwd(), "packs/overlays/ai-agency.json"), "utf8")).workflows.prospecting_3.definition;
const bodies = (from: number) => mock.bodies.slice(from).map((b) => JSON.parse(b) as { system: string; messages: { content: string }[] });
// the draft's model calls as recorded (private.outreach_draft_calls)
const callsOf = (leadId: number) =>
  superuserQuery(`select attempt, outcome, check_id from private.outreach_draft_calls where lead_id = ${leadId} order by enrollment_id nulls first, attempt`) as
    { attempt: number; outcome: string | null; check_id: number | null }[];
const due = async (enrollmentId: number) => ok(await admin.from("enrollments").update({ next_run_at: new Date().toISOString() }).eq("id", enrollmentId).select("id"), "make the run due");

async function newRun(workflowId: number | null = null): Promise<number> {
  return ok(await admin.from("outbound_runs").insert({
    client_id: own, kind: "prospecting", name: "Tampa HVAC", trades: ["hvac"], created_by: owner.id, workflow_id: workflowId,
    coverage_plan: { areas: [{ key: "tampa-bay", name: "Tampa Bay", state: "FL" }], current: 0 },
  }).select("id").single(), "make the run").id;
}
// a lead of `run` with one site-read finding (no online booking), its contact Maria at a Harbor Air of its own
async function newLead(run: number): Promise<Lead> {
  const domain = `harbor-air-${++made}.example`;
  const email = `maria@${domain}`;
  const company = ok(await admin.from("companies").insert({ client_id: own, name: "Harbor Air", domain }).select("id").single(), "make the company").id;
  const contactId = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Maria", email, company_id: company }).select("id").single(), "make the contact").id;
  const leadId = ok(await admin.from("outbound_leads").insert({ client_id: own, run_id: run, company_id: company, contact_id: contactId, state: "ready" }).select("id").single(), "make the lead").id;
  ok(await admin.from("lead_facts").insert([
    { client_id: own, lead_id: leadId, kind: "trade", value: { trade: "hvac" }, source_kind: "overture" },
    { client_id: own, lead_id: leadId, kind: "location", value: { city: "Tampa", county: "Hillsborough County", state: "FL" }, source_kind: "overture" },
  ]).select("id"), "the lead's facts");
  const audit = ok(await admin.from("business_audits").insert({ client_id: own, company_id: company, url: `https://${domain}/`, mode: "light", status: "auto_done" })
    .select("id").single(), "make the light audit").id;
  const evidence = ok(await admin.from("business_audit_evidence").insert({
    client_id: own, audit_id: audit, check_key: "booking", kind: "pages_read", pages: [`https://${domain}/`], captured_at: new Date().toISOString(),
  }).select("id").single(), "its evidence").id;
  const findingId = ok(await admin.from("business_audit_findings").insert({
    client_id: own, audit_id: audit, company_id: company, check_key: "booking", key: "no_online_booking", kind: "lack", severity: 3,
    sentence: "We did not find a way to book online on the pages we read.", evidence_ids: [evidence], measured_at: new Date(Date.now() - DAY).toISOString(),
  }).select("id").single(), "its finding").id;
  return { leadId, contactId, findingId, email };
}

// The engine's step 2 (a draft, its approval, its send), as the prospecting template has it
const secondStep = (): WorkflowDefinition => ({
  schema: 1,
  triggers: [{ id: "t_manual01", kind: "manual", params: {} }],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: true, pause_on_closed_days: false },
  goals: [],
  nodes: [
    { id: "n_pdraft02", type: "action", kind: "ai_draft", params: { name: "second", mode: "outreach", step: 2 } },
    { id: "n_pappr002", type: "approval", approver: { role: "owner_or_admin" }, reviews: ["second", "second_subject"], timeout_hours: 48, on_timeout: [] },
    { id: "n_psend002", type: "action", kind: "send_email", purpose: "marketing", params: { subject: "{{draft.second_subject}}", body: "{{draft.second}}" }, on_fail: { mode: "task" } },
  ],
});
// a lead of its own whose run of a new step-2 workflow has started (no tick yet)
async function startStep2(): Promise<{ lead: Lead; workflowId: number; enrollmentId: number }> {
  const { workflowId } = await publishWorkflow(fx, { id: own }, secondStep());
  const lead = await newLead(await newRun(workflowId));
  expect((await owner.client.rpc("enrollment_start_manual", { p_workflow_id: workflowId, p_contact_id: lead.contactId })).error).toBeNull();
  for (let i = 0; i < 5 && (await runsOf(workflowId)).length === 0; i++) await admin.rpc("engine_match_events", { p_limit: 50 });
  const [run] = await runsOf(workflowId);
  return { lead, workflowId, enrollmentId: run!.id };
}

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
  // Task R6c-3: the footer's postal address is Settings → Sending's (messaging_settings.postal_address)
  ok(await admin.from("messaging_settings").insert({ client_id: own, email_provider: "gmail", postal_address: "100 Example Way, Tampa, FL 33602" }).select("client_id"), "its email provider and postal address");
  runId = await newRun();
  main = await newLead(runId);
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

// Prompts, facts and drafts never reach a log: codes, ids, the model and token counts only. Fix round 1 (M7): nor does the system prompt.
const quiet = () => {
  const text = JSON.stringify(logged).toLowerCase();
  for (const secret of ["harbor air", "maria", "book online", "homeowners", "dana", "you write one short prospecting email", "rules you always follow", "never write an amount"]) {
    expect(text).not.toContain(secret);
  }
};

test("H3: an unbound sentence twice is a refused check after exactly 2 calls, the retry told why; the draft never calls again", async () => {
  const lead = await newLead(runId);
  answers(unbound, unbound, unbound);
  const before = mock.requests.length;
  const { checkId } = await draftOutreachForLead(db(), lead.leadId, 1);
  expect(mock.requests.slice(before).map((r) => r.model)).toEqual(["claude-sonnet-5-5", "claude-sonnet-5-5"]);
  const [first, second] = bodies(before);
  expect(first!.messages[0]!.content).not.toContain('"problems"');
  expect(second!.messages[0]!.content).toContain('"problems"');
  expect(second!.messages[0]!.content).toContain("UNBOUND");
  const check = await checkOf(checkId);
  expect([check.lead_id, check.step, check.revision, check.rules_result, check.fact_result, check.passed]).toEqual([lead.leadId, 1, 2, "refused", null, false]);
  expect(codes(check.rules_problems)).toContain("UNBOUND");
  // attempt 1's paid answer is kept as revision 1 (superseded by attempt 2's)
  const calls = callsOf(lead.leadId);
  expect(calls.map((c) => [c.attempt, c.outcome])).toEqual([[1, "refused"], [2, "refused"]]);
  expect((await checkOf(calls[0]!.check_id!)).superseded_by).toBe(checkId);
  expect(calls[1]!.check_id).toBe(checkId);
  quiet();
  // EN450 I1: asked again, the draft (lead, step 1) has made its 2 calls: no third, the same refused check for a person
  expect(await draftOutreachForLead(db(), lead.leadId, 1)).toEqual({ checkId });
  expect(mock.requests.length - before).toBe(2);
});

test("H3: a valid structure is one writer call, the Rules check passed; the Fact check's two calls answer outside its schema, so unavailable, not passed; its text is its hash's", async () => {
  answers(valid(main));
  const before = mock.requests.length;
  const { checkId } = await draftOutreachForLead(db(), main.leadId, 1);
  // Task R6b-3: the Fact check runs once the Rules check passed (the queue's next answers are drafts, which its schema refuses)
  expect(mock.requests.slice(before).map((r) => r.model)).toEqual(["claude-sonnet-5-5", "claude-haiku-5-5", "claude-haiku-5-5"]);
  const check = await checkOf(checkId);
  expect([check.revision, check.rules_result, check.fact_result, check.passed, check.sender_id, check.company_name]).toEqual([1, "passed", "unavailable", false, owner.id, "Trifecta"]);
  expect(check.subject).toBe("About the Harbor Air website");
  expect(check.body).toBe("Hi Maria,\n\nI'm Dana at Trifecta. Your site has no way to book online.\n\nIf it would help, just reply to this email.");
  expect(check.content_sha256).toBe(sha(`${check.subject}\n\n${check.body}`));
  // the writer's input names facts by id and offers only the phrases this lead can take
  const input = JSON.parse(bodies(before)[0]!.messages[0]!.content.replace(/^<input>\n|\n<\/input>$/g, "")) as { facts: { id: string }[]; phrases: { id: string }[] };
  expect(input.facts.map((f) => f.id)).toEqual([`finding:${main.findingId}`]);
  expect(input.phrases.map((p) => p.id)).toEqual(["intro", "greet_team", "greet_name", "close_reply"]); // no offer, no local intro, no follow-up yet
  expect(callsOf(main.leadId).map((c) => [c.attempt, c.outcome, c.check_id])).toEqual([[1, "passed", checkId]]);
  quiet();
});

test("H3 (review T6): an answer outside the structure is retried once, told why, and the second can pass", async () => {
  const lead = await newLead(runId);
  answers({ subject: "not a structure" }, valid(lead));
  const before = mock.requests.length;
  const { checkId } = await draftOutreachForLead(db(), lead.leadId, 1);
  // 2 writer calls, then the passed draft's Fact check (Task R6b-3)
  expect(mock.requests.slice(before).map((r) => r.model)).toEqual(["claude-sonnet-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-haiku-5-5"]);
  const [first, second] = bodies(before);
  expect(first!.messages[0]!.content).not.toContain('"problems"');
  expect(second!.messages[0]!.content).toContain('"problems"');
  expect(second!.messages[0]!.content).toContain("STRUCTURE");
  const check = await checkOf(checkId);
  expect([check.revision, check.rules_result]).toEqual([1, "passed"]);
  expect(callsOf(lead.leadId).map((c) => [c.attempt, c.outcome, c.check_id])).toEqual([[1, "AI_BAD_OUTPUT", null], [2, "passed", checkId]]);
  quiet();
});

// Ruling EN970 (F2-P): prospecting runs only in Trifecta's own account (OB001), and our own agency's accounts have AI with no add-on, so the
// account without the add-on still writes the draft; the add-on rule holds for every other agency's account (aiBlocked, ai_step_facts)
test("H3 fails closed with no key; our own account needs no AI add-on (EN970)", async () => {
  const lead = await newLead(runId);
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  await expect(draftOutreachForLead(db(), lead.leadId, 1)).rejects.toThrow("AI_NOT_CONFIGURED");
  expect(callsOf(lead.leadId)).toEqual([]);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
  ok(await admin.from("client_billing").update({ ai_addon: null }).eq("client_id", own).select("client_id"), "take the add-on away");
  try {
    await expect(draftOutreachForLead(db(), lead.leadId, 1)).resolves.toMatchObject({ checkId: expect.any(Number) });
  } finally {
    ok(await admin.from("client_billing").update({ ai_addon: "growth" }).eq("client_id", own).select("client_id"), "give AI back");
  }
});

test("step 1 of the prospecting template sends only the approved first email with both checks passed, and calls the model zero times", async () => {
  const [newest] = ok(await admin.from("outreach_checks").select("id").eq("lead_id", main.leadId).eq("step", 1).is("superseded_by", null), "the newest first email");
  // not passed yet: nothing can be approved
  expect((await owner.client.rpc("outreach_draft_approve", { p_client_id: own, p_check_id: newest!.id })).error?.code).toBe("OB024");
  await supported(newest!.id);
  const before = mock.requests.length;
  const mail = fakeEmail();
  const stepOne = async () => {
    const { workflowId } = await publishWorkflow(fx, { id: own }, prospecting());
    ok(await admin.from("outbound_runs").update({ workflow_id: workflowId }).eq("id", runId).select("id"), "the run's workflow");
    expect((await owner.client.rpc("enrollment_start_manual", { p_workflow_id: workflowId, p_contact_id: main.contactId })).error).toBeNull();
    await tick({ providers: { email: mail.sender } });
    await tick({ providers: { email: mail.sender } });
    return workflowId;
  };

  // review T3: passed, but no person approved it: nothing is sent
  const unapproved = await stepOne();
  expect(await failedLines(unapproved)).toContain("OUTREACH_NOT_APPROVED");
  expect(mail.sent).toHaveLength(0);

  expect((await owner.client.rpc("outreach_draft_approve", { p_client_id: own, p_check_id: newest!.id })).error).toBeNull();
  expect(ok(await admin.from("outbound_leads").select("state").eq("id", main.leadId).single(), "the lead").state).toBe("approved");
  // review T3b: approved, then the Fact check no longer supports it: not passed, so nothing is sent
  ok(await admin.from("outreach_checks").update({ fact_result: "unsupported" }).eq("id", newest!.id).select("id"), "the Fact check no longer supports it");
  const unsupported = await stepOne();
  expect(await failedLines(unsupported)).toContain("OUTREACH_NOT_APPROVED");
  expect(mail.sent).toHaveLength(0);

  await supported(newest!.id);
  const check = await checkOf(newest!.id);
  const workflowId = await stepOne();
  expect(mock.requests.length).toBe(before);
  // Task R6c-3: the send step of a prospecting run's workflow sends only through the one gate from the lead's outreach mailbox, never the
  // account's own email; this lead has none, so nothing goes. Fix round 1 (EN457 I1): the step holds there (OB015) and tries again; it never
  // goes on to the follow-ups (outreach-send.test.ts sends one from its mailbox, then waits the 3 business days)
  expect(mail.sent).toHaveLength(0);
  const [run] = await runsOf(workflowId);
  expect([run!.status, run!.node_id, run!.error_code]).toEqual(["active", "n_psend001", "OB015"]);
  expect((run!.vars as { approved: Record<string, string> }).approved).toEqual({ first: check.body, first_subject: check.subject });
});

test("steps 2 and 3: the engine drafts in at most 2 calls into the approval; a person's edit is the next revision; only its approval sends it", async () => {
  answers(unbound, unbound);
  const before = mock.requests.length;
  const { lead, workflowId } = await startStep2();
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mock.requests.length - before).toBe(2);
  const [run] = await runsOf(workflowId);
  expect([run!.status, run!.node_id, (run!.wait as { event?: string }).event]).toEqual(["active", "n_pappr002", "approval.decided"]);
  const [refused] = ok(await admin.from("outreach_checks").select("id").eq("enrollment_id", run!.id).is("superseded_by", null), "the step's newest check");
  const draft = await checkOf(refused!.id);
  expect([draft.step, draft.node_id, draft.revision, draft.rules_result]).toEqual([null, "n_pdraft02", 2, "refused"]);
  expect((run!.vars as Record<string, string>).draft_second).toBe(draft.body);

  // the generic approval refuses a prospecting email, edited or not
  const since = (run!.wait as { since: string }).since;
  expect((await owner.client.rpc("enrollment_approve", { p_enrollment_id: run!.id, p_node_id: "n_pappr002", p_since: since, p_approve: true, p_edits: {} })).error?.code).toBe("OB025");
  // a person's edit: checked as the next revision of the run's draft, with the same sender
  const edited = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId: refused!.id, structure: valid(lead) });
  expect(edited.rules).toEqual([]);
  const revision = await checkOf(edited.checkId);
  expect([revision.enrollment_id, revision.node_id, revision.revision, revision.rules_result, revision.sender_id]).toEqual([run!.id, "n_pdraft02", 3, "passed", owner.id]);
  expect((await checkOf(refused!.id)).superseded_by).toBe(edited.checkId);
  // Task R6b-3: an edit calls no writer, but its save runs the Fact check (two calls; their answers here are drafts, so unavailable)
  expect(mock.requests.slice(before).map((r) => r.model)).toEqual(["claude-sonnet-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-haiku-5-5"]);
  expect([revision.fact_result, revision.passed]).toEqual(["unavailable", false]);
  await supported(edited.checkId);
  expect((await owner.client.rpc("outreach_draft_approve", { p_client_id: own, p_check_id: edited.checkId })).error).toBeNull();
  await tick({ providers: { email: mail.sender } });
  // Task R6c-3: the approved follow-up reaches the send step, which sends prospecting email only from the lead's outreach mailbox (none here);
  // fix round 1 (EN457 I1): it holds there
  expect(mail.sent).toHaveLength(0);
  const [held] = await runsOf(workflowId);
  expect([held!.node_id, held!.error_code]).toEqual(["n_psend002", "OB015"]);
  quiet();
});

test("EN450 I1 / review T7: no time for a second call keeps attempt 1's refused check; the next run resumes at attempt 2, and that is the last", async () => {
  answers(slow(unbound, 2_500), unbound);
  const before = mock.requests.length;
  const { lead, workflowId, enrollmentId } = await startStep2();
  // a short tick: attempt 1 ends after its deadline, so there is no time for attempt 2
  await tick({ budgetMs: 2_000 });
  expect(mock.requests.length - before).toBe(1);
  let [run] = await runsOf(workflowId);
  expect([run!.status, run!.node_id]).toEqual(["active", "n_pdraft02"]);
  expect(Date.parse(run!.next_run_at!)).toBeGreaterThan(Date.now() + 30_000); // held a minute
  const kept = ok(await admin.from("outreach_checks").select("id, revision, rules_result").eq("enrollment_id", enrollmentId), "attempt 1's check");
  expect(kept.map((c) => [c.revision, c.rules_result])).toEqual([[1, "refused"]]);
  expect(callsOf(lead.leadId).map((c) => [c.attempt, c.outcome])).toEqual([[1, "refused"]]);

  await due(enrollmentId);
  await tick();
  expect(mock.requests.length - before).toBe(2);
  expect(bodies(before)[1]!.messages[0]!.content).toContain("UNBOUND"); // attempt 2 is told attempt 1's problems
  [run] = await runsOf(workflowId);
  expect(run!.node_id).toBe("n_pappr002");
  expect(callsOf(lead.leadId).map((c) => [c.attempt, c.outcome])).toEqual([[1, "refused"], [2, "refused"]]);
  // the run waits for a person; however often the engine runs, no call is made
  for (let i = 0; i < 3; i++) await tick();
  expect(mock.requests.length - before).toBe(2);
  quiet();
}, 60_000);

// Task R6b-3: the Fact check after the writer ends by the same limit as a second writer call (the tick's claims deadline plus ROUTE_SLACK_MS),
// so a tick never runs past the platform's stop. A 1 s tick and a writer answering at 3 s leave the Fact check about 18 s; its answers at
// 19 s come too late (without the limit, the AI layer's own 20 s would have taken them): unavailable, not passed.
test("R6b-3: an engine draft's Fact check ends within the tick's limit; a later answer is unavailable and the draft is not passed", async () => {
  const { lead, enrollmentId } = await startStep2();
  mock.reply = async (raw) => {
    const body = raw as unknown as { model: string; messages: { content: string }[] };
    const checker = body.model === "claude-haiku-5-5";
    await new Promise((resolve) => setTimeout(resolve, checker ? 19_000 : 3_000));
    const input = checker ? (JSON.parse(body.messages[0]!.content.replace(/^<input>\n|\n<\/input>$/g, "")) as { items?: { item: number }[] }) : null;
    const answer = !checker ? valid(lead) : input!.items ? { verdicts: input!.items.map((i) => ({ item: i.item, verdict: "supported", reason: "Its fact says this." })) } : { verdict: "supported", reason: "Every claim is in the facts." };
    return { status: 200, body: { id: "msg_late", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(answer) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1_000, output_tokens: 100 } } };
  };
  await tick({ budgetMs: 1_000 });
  const [check] = ok(await admin.from("outreach_checks").select("rules_result, fact_result, passed").eq("enrollment_id", enrollmentId), "the step's check");
  expect([check!.rules_result, check!.fact_result, check!.passed]).toEqual(["passed", "unavailable", false]);
  quiet();
}, 60_000);

test("EN450 I1: retryable failures count as calls: an always-failing or always-refused draft costs exactly 2 across retries", async () => {
  // a failed call, then (after the retry ladder's wait) a refused one: the refused check goes to the person
  answers(overloaded, unbound);
  let before = mock.requests.length;
  const a = await startStep2();
  await tick();
  expect(callsOf(a.lead.leadId).map((c) => c.attempt)).toEqual([1]);
  expect((await runsOf(a.workflowId))[0]!.node_id).toBe("n_pdraft02");
  await due(a.enrollmentId);
  await tick();
  expect(mock.requests.length - before).toBe(2);
  expect((await runsOf(a.workflowId))[0]!.node_id).toBe("n_pappr002");
  expect(callsOf(a.lead.leadId).map((c) => [c.attempt, c.outcome === "refused"])).toEqual([[1, false], [2, true]]);

  // a refused answer, then a failed call: no wait, the refused check goes to the person at once
  answers(unbound, overloaded);
  before = mock.requests.length;
  const b = await startStep2();
  await tick();
  expect(mock.requests.length - before).toBe(2);
  expect((await runsOf(b.workflowId))[0]!.node_id).toBe("n_pappr002");

  // two failed calls: nothing to approve, the step fails (its on_fail), and retries make no third call
  answers(overloaded, overloaded, overloaded, overloaded);
  before = mock.requests.length;
  const c = await startStep2();
  await tick();
  for (let i = 0; i < 4; i++) {
    await due(c.enrollmentId);
    await tick();
  }
  expect(mock.requests.length - before).toBe(2);
  expect(callsOf(c.lead.leadId)).toHaveLength(2);
  expect(await failedLines(c.workflowId)).toContain("OUTREACH_NO_DRAFT");
}, 60_000);

test("review T9: the engine's outreach step fails closed with no key, before any call is taken; our own account needs no add-on (EN970)", async () => {
  const before = mock.requests.length;
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  try {
    const keyless = await startStep2();
    await tick();
    expect(await failedLines(keyless.workflowId)).toContain("AI_NOT_CONFIGURED");
    expect(callsOf(keyless.lead.leadId)).toEqual([]);
  } finally {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
  }
  expect(mock.requests.length).toBe(before);
  // Ruling EN970 (F2-P): our own account has AI with no add-on, so the step never fails AI_ADDON_NEEDED here (every other account still does)
  ok(await admin.from("client_billing").update({ ai_addon: null }).eq("client_id", own).select("client_id"), "take the add-on away");
  try {
    const noAddon = await startStep2();
    await tick();
    expect(await failedLines(noAddon.workflowId)).not.toContain("AI_ADDON_NEEDED");
  } finally {
    ok(await admin.from("client_billing").update({ ai_addon: "growth" }).eq("client_id", own).select("client_id"), "give AI back");
  }
});

test("review M4: a demo agency's outreach step writes its draft without the model and goes to the approval", async () => {
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "make the agency a demo");
  try {
    const before = mock.requests.length;
    const demo = await startStep2();
    await tick();
    expect(mock.requests.length).toBe(before);
    expect(callsOf(demo.lead.leadId)).toEqual([]);
    const [run] = await runsOf(demo.workflowId);
    expect(run!.node_id).toBe("n_pappr002");
    const [check] = ok(await admin.from("outreach_checks").select("id, body, subject, fact_result, passed").eq("enrollment_id", demo.enrollmentId), "the demo draft's check");
    expect((run!.vars as Record<string, string>).draft_second).toBe(check!.body);
    expect(check!.subject).toBe("About the Harbor Air website");
    // Task R6b-3: its Fact check answers without the model too, so a demo can approve it (a demo agency's sends go nowhere)
    expect([check!.fact_result, check!.passed]).toEqual(["supported", true]);
  } finally {
    ok(await admin.from("agencies").update({ is_demo: false }).eq("id", fx.agencyId).select("id"), "the agency is not a demo again");
  }
});

test("H17: a win-back is its own published workflow, started once (a double submit makes one), for the contacts that can be emailed only", async () => {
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
  // review M5: two starts at once (a double submit) make one workflow
  const [started, again] = await Promise.all([
    startWinback(scopedDb(admin, shop), shop, { all: [] }, "winback_2", owner.id),
    startWinback(scopedDb(admin, shop), shop, { all: [] }, "winback_2", owner.id),
  ]);
  // R6b-4 fix round 1 (EN467, B2): the second answers the first as running, with the day it started
  expect(again.workflowId).toBe(started.workflowId);
  expect([started, again].filter((s) => s.running)).toEqual([expect.objectContaining({ workflowId: started.workflowId, enrolled: 1, startedAt: expect.any(String) })]);
  expect(started.enrolled).toBe(1);
  expect(ok(await admin.from("workflows").select("id").eq("client_id", shop), "the client's workflows")).toEqual([{ id: started.workflowId }]);
  const workflow = ok(await admin.from("workflows").select("name, enabled, trigger_kinds, current_version_id").eq("id", started.workflowId).single(), "the workflow");
  expect([workflow.name, workflow.enabled, workflow.trigger_kinds]).toEqual(["Win-back, 2 emails", true, ["manual"]]);
  await admin.rpc("engine_match_events", { p_limit: 50 });
  expect((await runsOf(started.workflowId)).length).toBe(1);
  expect(ok(await admin.from("enrollments").select("contact_id").eq("workflow_id", started.workflowId), "the run").map((r) => r.contact_id)).toEqual([id("Ann")]);
  // while it runs, a later start answers it too
  expect(await startWinback(scopedDb(admin, shop), shop, { all: [] }, "winback_2", owner.id)).toEqual({
    workflowId: started.workflowId, enrolled: 1, running: true, startedAt: expect.any(String),
  });
});

// Task R6b-4 fix round 1 (EN467, B6, B10, Q1): an engine follow-up in To review. Waiting at its approval it is listed as "step 2 of 2" (and
// never on the generic Approvals page); a person's edit is theirs; it is approved through outreach_draft_approve. Once its approval timed
// out it leaves To review.
test("R6b-4: a follow-up waiting at its approval is in To review (step 2 of 2), not on Approvals; edited and approved there; a timed-out one leaves", async () => {
  answers(unbound, unbound);
  const { lead, workflowId } = await startStep2();
  await tick({ providers: { email: fakeEmail().sender } });
  const [run] = await runsOf(workflowId);
  expect(run!.node_id).toBe("n_pappr002");
  const item = (await loadReviewQueue(owner.client, own)).items.find((q) => q.leadId === lead.leadId);
  expect(item).toMatchObject({ first: false, step: 2, steps: 2, state: "rules" });
  const approvals = ok(await owner.client.rpc("approvals_waiting", { p_client_id: own }), "the Approvals page") as { enrollment_id: number }[];
  expect(approvals.map((a) => a.enrollment_id)).not.toContain(run!.id);
  const edited = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId: item!.checkId, structure: valid(lead), editedBy: owner.id });
  expect((await checkOf(edited.checkId)).edited_by).toBe(owner.id);
  await supported(edited.checkId);
  expect((await owner.client.rpc("outreach_draft_approve", { p_client_id: own, p_check_id: edited.checkId })).error).toBeNull();
  expect((await loadReviewQueue(owner.client, own)).items.some((q) => q.leadId === lead.leadId)).toBe(false);

  answers(unbound, unbound);
  const late = await startStep2();
  await tick({ providers: { email: fakeEmail().sender } });
  const lateItem = (await loadReviewQueue(owner.client, own)).items.find((q) => q.leadId === late.lead.leadId);
  expect(lateItem).toBeDefined();
  // only the newest visit of the draft the approval reviews: a later visit's draft replaces it, and a draft of a node the approval does not
  // review (here the first email's) never joins
  const visit2 = await copyCheck(lateItem!.checkId, { visitNo: 2 });
  const other = await copyCheck(lateItem!.checkId, { nodeId: "n_pdraft01" });
  const ids = (await loadReviewQueue(owner.client, own)).items.map((q) => q.checkId);
  expect([ids.includes(lateItem!.checkId), ids.includes(visit2), ids.includes(other)]).toEqual([false, true, false]);
  const [waiting] = await runsOf(late.workflowId);
  ok(await admin.from("enrollments").update({ wait: { ...(waiting!.wait as object), timeout_at: new Date(Date.now() - 60_000).toISOString() } }).eq("id", waiting!.id).select("id"),
    "its approval timed out");
  expect((await loadReviewQueue(owner.client, own)).items.some((q) => q.leadId === late.lead.leadId)).toBe(false);
});
