// Grant writer Phase 4 Task 15 (spec §7.1 to §7.3, §12.1) against the local Supabase and the Claude mock (ANTHROPIC_BASE_URL and a
// test-only key: no test reaches the real model or spends money). The cost-share-indirect fixture is seeded into a funding client of its
// own, its writing started and its plan built through the actions as assigned staff; its first section (Project Narrative) gets three
// sentences as the database owner, so the proposal's links have text to point at. Phase 3's seeds write no AI rule (ruling T15-g), so
// beforeAll writes one approved program-level allowed rule for the fixture grant, as tests/integration/grants/write-section.test.ts does.
// The mock answers with tests/fixtures/grants/writer/model/budget-cost-share.json (hand-written to the schema): five lines, one citing the
// matching funds fact, one a fact key no research holds, one writing an amount in its words.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
// Task FW-f fix round 1 (M6): the guard's limits are frozen; this file's own copy stands in for them, so a test can lower one
const limits = vi.hoisted(() => ({}) as Record<string, number>);
vi.mock("@/lib/ai/step", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/step")>();
  Object.assign(limits, actual.GRANT_WRITER_INPUT_MAX);
  return { ...actual, GRANT_WRITER_INPUT_MAX: limits };
});

import { newBudget, requestBudgetProposal, saveBudgetLine } from "@/lib/actions/grant-budget";
import { buildPlan } from "@/lib/actions/grant-writing";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { aiCostMicrocents } from "@/lib/ai/prices";
import { buildBudget } from "@/lib/grants/jobs/build-budget";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "../db";
import { type AnthropicMock, startAnthropicMock } from "../mocks/anthropic";
import { switchesOf, whileOff } from "./ai-switches";

const admin = localAdmin();
const ANSWER = JSON.parse(readFileSync("tests/fixtures/grants/writer/model/budget-cost-share.json", "utf8")) as { recorded: string; answer: Record<string, unknown> };
const USAGE = { input_tokens: 5_000, output_tokens: 1_500 };
const COST = aiCostMicrocents("claude-opus-5-5", { input: USAGE.input_tokens, output: USAGE.output_tokens });
const QUOTE = "Applicants may use software tools to prepare any part of this application.";
const READY = "A budget structure is ready. Fill in the amounts marked for the client.";
let fx: Fixture;
let claude: AnthropicMock;
let staff: Member;
let clientId = 0;
const app = { applicationId: 0, opportunityId: 0, proposalId: 0, narrative: 0 };

const message = (body: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  status: 200,
  body: { id: "msg_budget", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(ANSWER.answer) }], stop_reason: "end_turn", stop_sequence: null, usage: USAGE, ...over },
});
const work = () => runGrantWorker({ admin, handlers: { build_budget: buildBudget } });
const as = <T>(run: () => Promise<T>) => {
  session.client = staff.client;
  return run();
};
const lines = async (budgetId: number) =>
  ok(await admin.from("grant_budget_lines").select("id, position, category, period, description, quantity_unit, quantity_hundredths, unit_cost_cents, amount_cents, funding_source, basis_kind, basis_ref_key, justification, author_kind, run_id, created_by")
    .eq("budget_id", budgetId).order("position"), "read the lines");
const runs = async () =>
  ok(await admin.from("grant_writing_runs").select("id, workflow, prompt_version, model, input_tokens, output_tokens, cost_microcents, outcome, error_code, error_type, error_message, dropped, section_id")
    .eq("proposal_id", app.proposalId).eq("workflow", "budget").order("id"), "read the runs");
const jobs = async (budgetId: number) =>
  ok(await admin.from("grant_jobs").select("id, status, last_error_code, payload, client_id, attempts").eq("kind", "build_budget")
    .eq("payload->>budgetId", String(budgetId)).order("id"), "read the jobs");
const budget = async (budgetId: number) =>
  ok(await admin.from("grant_budgets").select("proposal_requested_at, proposal_requested_by, proposal_error, status").eq("id", budgetId).single(), "read the budget");
const told = async (budgetId: number) =>
  ok(await admin.from("notifications").select("user_id, text, link").eq("client_id", clientId).like("engine_key", `grant_budget_proposal:${budgetId}:%`), "read the notices");
const used = async () => (await admin.from("ai_usage").select("cost_microcents").eq("client_id", clientId).maybeSingle()).data?.cost_microcents ?? 0;
const start = async () => {
  const started = await as(() => newBudget(clientId, app.applicationId, 1));
  if (!started.ok) throw new Error(started.error);
  return started.data.budget_id;
};

beforeAll(async () => {
  claude = await startAnthropicMock({ keepBodies: true });
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant budget ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/seed-grant-writer.ts", "--client", String(clientId)], { encoding: "utf8", stdio: "pipe", timeout: 240_000 });
  staff = await fx.member("staff", [clientId]);
  const row = ok(await admin.from("grant_applications").select("id, workspace_id, opportunity_id, grant_opportunities!inner(source_id)").eq("client_id", clientId)
    .eq("grant_opportunities.source_id", "fixture-writer-cost-share-indirect").single(), "read the cost-share-indirect application");
  app.applicationId = row.id;
  app.opportunityId = row.opportunity_id;
  superuserExec(`insert into public.grant_workspace_staff (client_id, workspace_id, user_id) values (${clientId}, ${row.workspace_id}, '${staff.id}')`);
  app.proposalId = ok(await staff.client.rpc("grant_writing_start", { p_application_id: row.id }), "start the writing");
  expect(await as(() => buildPlan(clientId, row.id))).toMatchObject({ ok: true });
  const first = ok(await admin.from("grant_proposal_sections").select("id, title").eq("proposal_id", app.proposalId).order("position").limit(1).single(), "read section 1");
  expect(first.title).toBe("Project Narrative");
  app.narrative = first.id;
  // three sentences of the narrative for the proposal's links (as the database owner; the plan's confirmation is not this test's)
  superuserExec(`do $$ declare v bigint; begin
  insert into public.grant_section_versions (client_id, workspace_id, section_id, version_no, input_id, action, author_kind, body, body_hash, word_count, char_count, ai_derived)
  select s.client_id, s.workspace_id, s.id, 1, p.input_id, 'manual_edit', 'staff',
    '{"paragraphs": [{"sentences": [{"id": 1, "text": "The engineer installs and runs the skids.", "kind": "framing", "cites": []},
                                    {"id": 2, "text": "One skid goes to each water system.", "kind": "framing", "cites": []},
                                    {"id": 3, "text": "The company pays its share in cash.", "kind": "framing", "cites": []}]}]}',
    repeat('c', 64), 22, 114, false
  from public.grant_proposal_sections s join public.grant_proposals p on p.id = s.proposal_id where s.id = ${app.narrative} returning id into v;
  update public.grant_proposal_sections set current_version_id = v where id = ${app.narrative};
end $$`);
  superuserExec(`do $$
declare v_item bigint; v_version bigint; v_section bigint;
begin
  insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label,
                                            data_origin, retrieved_from)
  values (${fx.agencyId}, 'program', ${app.opportunityId}, 'notice', 'Budget test AI notice', 'https://www.example.org/budget-test/ai',
          'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'tests') returning id into v_item;
  insert into public.grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (v_item, ${fx.agencyId}, repeat('e', 64), 'read', true, '{0}', 'tests', 'live') returning id into v_version;
  insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  values (v_version, v_item, ${fx.agencyId}, 1, 'Use of AI', 0, 80, repeat('f', 64), '${QUOTE}') returning id into v_section;
  update public.grant_knowledge_items set current_version_id = v_version where id = v_item;
  insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, approved_at)
  values (${app.opportunityId}, ${fx.agencyId}, 'allowed', v_item, v_section, '${QUOTE}', 'https://www.example.org/budget-test/ai', now());
end $$`);
}, 300_000);
afterAll(async () => {
  if (fx) {
    superuserExec(`do $$ begin
  delete from public.grant_ai_use_rules where owner_agency_id = ${fx.agencyId};
  update public.grant_knowledge_items set current_version_id = null where owner_agency_id = ${fx.agencyId} and title = 'Budget test AI notice';
  delete from public.grant_knowledge_items where owner_agency_id = ${fx.agencyId} and title = 'Budget test AI notice';
end $$`);
    await fx.cleanup();
  }
  await claude?.close();
});
beforeEach(async () => {
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-a-real-one");
  claude.reply = (body) => message(body);
  claude.requests.length = 0;
  claude.bodies.length = 0;
  superuserExec(`update public.ai_usage set cost_microcents = 0 where client_id = ${clientId}`);
  // jobs another test or run left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("proposes a budget structure: one medium-effort call and one run, every line for the client to provide but the matching funds as cost share", async () => {
  expect(grantJobHandlers.build_budget).toBe(buildBudget);
  expect(ANSWER.recorded).toBe("hand-written");
  const budgetId = await start();
  const calls = vi.spyOn(admin as unknown as { rpc: (name: string, ...rest: unknown[]) => unknown }, "rpc"); // untyped: the typed spy is too deep for tsc
  const before = await used();
  expect(await as(() => requestBudgetProposal(clientId, budgetId))).toEqual({ ok: true, data: { budget_id: budgetId } });
  expect((await jobs(budgetId)).map((j) => [j.payload, j.status, j.client_id])).toEqual([[{ proposalId: app.proposalId, budgetId }, "queued", clientId]]);
  expect(await work()).toEqual({ processed: 1 });

  expect(claude.requests).toEqual([{ model: "claude-opus-5-5" }]);
  const sent = JSON.parse(claude.bodies[0]!) as { output_config: { effort: string }; max_tokens: number; system: string; messages: { content: string }[] };
  expect([sent.output_config.effort, sent.max_tokens]).toEqual(["medium", 8_000]);
  expect(sent.system).toMatch(/untrusted/i);
  expect(sent.messages[0]!.content).toContain("Project Narrative");
  expect(sent.messages[0]!.content).toContain("One skid goes to each water system.");
  expect(sent.messages[0]!.content).toContain("fact:-4108");

  const [run, ...more] = await runs();
  expect(more).toEqual([]);
  expect(run).toMatchObject({ workflow: "budget", prompt_version: "budget-3", model: "claude-opus-5-5", input_tokens: 5_000, output_tokens: 1_500,
                              cost_microcents: COST, outcome: "ok", error_code: null, dropped: 1, section_id: null });
  const saved = await lines(budgetId);
  expect(saved.map((l) => [l.category, l.description, l.quantity_unit, l.quantity_hundredths, l.unit_cost_cents, l.amount_cents, l.funding_source, l.basis_kind, l.basis_ref_key])).toEqual([
    ["personnel", "Project engineer who installs and runs the two filter skids", "months of effort", null, null, null, "request", "client_to_provide", null],
    ["equipment", "Two solar-powered filter skids", "skids", null, null, null, "request", "client_to_provide", null],
    ["travel", "Site visits to the two demonstration systems", "trips", null, null, null, "request", "client_to_provide", null],
    ["equipment", "Cost share toward the filter skids, from the company's matching funds", "lump sum", 100, 13_500_000, 13_500_000, "cost_share", "fact", "fact:-4108"],
  ]);
  expect(saved.every((l) => l.author_kind === "model" && l.run_id === run!.id && l.created_by === staff.id)).toBe(true);
  const links = ok(await admin.from("grant_budget_links").select("line_id, section_id, sentence_id").in("line_id", saved.map((l) => l.id)).order("line_id"), "read the links");
  expect(links).toEqual([
    { line_id: saved[0]!.id, section_id: app.narrative, sentence_id: 1 },
    { line_id: saved[1]!.id, section_id: app.narrative, sentence_id: 2 },
    { line_id: saved[3]!.id, section_id: app.narrative, sentence_id: 3 },
  ]);
  expect(await budget(budgetId)).toMatchObject({ proposal_requested_at: null, proposal_error: null, status: "draft" });
  expect(await told(budgetId)).toEqual([{ user_id: staff.id, text: READY, link: `/clients/${clientId}/grants/applications/${app.applicationId}/writing/budget` }]);
  expect(await used()).toBe(before + COST);
  const order = calls.mock.calls.map((c) => c[0]).filter((name) => ["ai_usage_add", "grant_writing_run_add", "grant_budget_proposal_save"].includes(name));
  expect(order).toEqual(["ai_usage_add", "grant_writing_run_add", "grant_budget_proposal_save"]);
  expect((await jobs(budgetId)).map((j) => [j.status, j.last_error_code])).toEqual([["done", null]]);

  // a re-run after the lock ran out finds the request over and makes no second call
  const [job] = await jobs(budgetId);
  await buildBudget({ id: job!.id, kind: "build_budget", payload: job!.payload as Record<string, unknown>, client_id: clientId, attempts: 2 }, { admin, deadline: Date.now() + 35_000 });
  expect([claude.requests.length, (await runs()).length, (await lines(budgetId)).length]).toEqual([1, 1, 4]);
  // a budget that has lines takes no proposal
  expect(await as(() => requestBudgetProposal(clientId, budgetId))).toMatchObject({ ok: false });
});

it("cap reached: no call reaches the model, the run is cap_reached, nothing is saved and the requester is told", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const budgetId = await start();
  superuserExec(`insert into public.ai_usage (client_id, month, cost_microcents, calls) values (${clientId}, private.usage_month(${clientId}), 2000000000, 1)
                 on conflict (client_id, month) do update set cost_microcents = 2000000000`);
  expect(await as(() => requestBudgetProposal(clientId, budgetId))).toMatchObject({ ok: true });
  await work();
  expect(claude.requests).toEqual([]);
  expect((await runs()).at(-1)).toMatchObject({ outcome: "cap_reached", error_code: "cap_reached", model: null, cost_microcents: 0 });
  expect(await lines(budgetId)).toEqual([]);
  expect(await budget(budgetId)).toMatchObject({ proposal_requested_at: null, proposal_error: "cap_reached" });
  expect((await told(budgetId)).map((n) => n.text)).toEqual(["A budget structure could not be proposed: this month's AI allowance is used up. An owner or admin can raise it."]);
});

// final merge fix round 1 (review I-4, M-7; ruling M-g)
it("AI off or the Grants job off: the request names the switch and queues nothing; turned off after it, the job makes no call, its run names the switch and it ends http_error", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const before = await used();
  for (const off of switchesOf(clientId)) {
    const { code, words } = off;
    const budgetId = await start();
    expect(await whileOff(off, () => as(() => requestBudgetProposal(clientId, budgetId)))).toEqual({ ok: false, error: words });
    expect(await jobs(budgetId)).toEqual([]);
    expect(await as(() => requestBudgetProposal(clientId, budgetId))).toMatchObject({ ok: true });
    await whileOff(off, work);
    expect(claude.requests, code).toEqual([]);
    expect((await runs()).at(-1)).toMatchObject({ outcome: "http_error", error_code: code, cost_microcents: 0 });
    expect(await lines(budgetId)).toEqual([]);
    expect(await budget(budgetId)).toMatchObject({ proposal_requested_at: null, proposal_error: "http_error" });
    expect((await jobs(budgetId)).map((j) => [j.status, j.last_error_code])).toEqual([["failed", code]]);
  }
  expect(await used()).toBe(before);
});

// Task FW-f: the API's own reason is kept on the run, scrubbed; an input over the kind's limit is refused before any call
it("an HTTP 400 keeps the API's error type and message on the run, a key in it taken out, and ends the request http_error", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const limit = "You have reached your specified workspace API usage limits.";
  claude.reply = () => ({ status: 400, body: { type: "error", error: { type: "invalid_request_error", message: `${limit} Key sk-ant-api03-TESTONLY-0000.` }, request_id: "req_fwf" } });
  const budgetId = await start();
  expect(await as(() => requestBudgetProposal(clientId, budgetId))).toMatchObject({ ok: true });
  await work();
  expect(claude.requests.length).toBe(1);
  expect((await runs()).at(-1)).toMatchObject({ outcome: "http_error", error_code: "AI_HTTP_400", error_type: "invalid_request_error", error_message: `${limit} Key [key].`, cost_microcents: 0 });
  expect(await lines(budgetId)).toEqual([]);
  expect(await budget(budgetId)).toMatchObject({ proposal_requested_at: null, proposal_error: "http_error" });
});

it("an input over the budget's limit is refused before any call or run (input_too_large), and the requester is told to add the lines by hand", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const budgetId = await start();
  const before = (await runs()).length;
  expect(await as(() => requestBudgetProposal(clientId, budgetId))).toMatchObject({ ok: true });
  const saved = limits.grant_budget!;
  limits.grant_budget = 100;
  try {
    await work();
  } finally {
    limits.grant_budget = saved;
  }
  expect(claude.requests).toEqual([]);
  expect((await runs()).length).toBe(before);
  expect((await jobs(budgetId)).map((j) => [j.status, j.last_error_code])).toEqual([["failed", "input_too_large"]]);
  // FW-f-d: the requester is told why, and not to try again
  expect(await budget(budgetId)).toMatchObject({ proposal_requested_at: null, proposal_error: "too_large" });
  expect((await told(budgetId)).map((n) => n.text))
    .toEqual(["A budget structure was not proposed: the research for this budget is too large to send in one piece, and its lines can be added by hand."]);
});

it("a funder rule that tightens before the request refuses it in its own words, and nothing is queued", async () => {
  const budgetId = await start();
  superuserExec(`update public.grant_ai_use_rules set rule = 'no_substantial_ai' where owner_agency_id = ${fx.agencyId}`);
  try {
    expect(await as(() => requestBudgetProposal(clientId, budgetId))).toEqual({ ok: false, error: CODE_MESSAGES.GR043 });
  } finally {
    superuserExec(`update public.grant_ai_use_rules set rule = 'allowed' where owner_agency_id = ${fx.agencyId}`);
  }
  expect(await jobs(budgetId)).toEqual([]);
  expect(claude.requests).toEqual([]);
});

// Fix round 1 (review M4): the job's own spend guards, each with no call to the model
const COULD_NOT = "A budget structure could not be proposed. Open the budget to try again, or add the lines by hand.";

it("a rule that tightens after the request ends the job scope_refused before any spend", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const budgetId = await start();
  expect(await as(() => requestBudgetProposal(clientId, budgetId))).toMatchObject({ ok: true });
  superuserExec(`update public.grant_ai_use_rules set rule = 'no_substantial_ai' where owner_agency_id = ${fx.agencyId}`);
  try {
    await work();
  } finally {
    superuserExec(`update public.grant_ai_use_rules set rule = 'allowed' where owner_agency_id = ${fx.agencyId}`);
  }
  expect(claude.requests).toEqual([]);
  expect((await runs()).at(-1)).toMatchObject({ outcome: "scope_refused", error_code: "GR043", model: null, cost_microcents: 0 });
  expect(await lines(budgetId)).toEqual([]);
  expect(await budget(budgetId)).toMatchObject({ proposal_requested_at: null, proposal_error: "scope_refused" });
  expect((await told(budgetId)).map((n) => n.text))
    .toEqual(["A budget structure was not proposed: this funder's rule does not allow AI-written text, or it is not recorded yet. Add the lines by hand."]);
  expect((await jobs(budgetId)).map((j) => [j.status, j.last_error_code])).toEqual([["failed", "GR043"]]);
});

it("research replaced after the request ends the job stale, with no call", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const budgetId = await start();
  expect(await as(() => requestBudgetProposal(clientId, budgetId))).toMatchObject({ ok: true });
  const input = `(select input_id from public.grant_proposals where id = ${app.proposalId})`;
  superuserExec(`update public.grant_writer_inputs set superseded_at = now() where id = ${input}`);
  try {
    await work();
  } finally {
    superuserExec(`update public.grant_writer_inputs set superseded_at = null where id = ${input}`);
  }
  expect(claude.requests).toEqual([]);
  expect((await runs()).at(-1)).toMatchObject({ outcome: "stale", error_code: "GR101", model: null, cost_microcents: 0 });
  expect(await budget(budgetId)).toMatchObject({ proposal_requested_at: null, proposal_error: "stale" });
  expect((await told(budgetId)).map((n) => n.text)).toEqual([COULD_NOT]);
  expect((await jobs(budgetId)).map((j) => [j.status, j.last_error_code])).toEqual([["failed", "stale"]]);
});

it("a line added after the request ends the job changed, with no call and no run", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const budgetId = await start();
  expect(await as(() => requestBudgetProposal(clientId, budgetId))).toMatchObject({ ok: true });
  const before = (await runs()).length;
  expect(await as(() => saveBudgetLine(clientId, budgetId, {
    period: 1, category: "supplies", description: "Test kits", quantityUnit: null, quantityHundredths: null, unitCostCents: null, fundingSource: "request",
    basisKind: "client_to_provide", basisRefKey: null, indirectBaseCategories: null, indirectRateBp: null, justification: null,
  }))).toMatchObject({ ok: true });
  await work();
  expect(claude.requests).toEqual([]);
  expect((await runs()).length).toBe(before);
  expect((await lines(budgetId)).map((l) => [l.description, l.author_kind])).toEqual([["Test kits", "staff"]]);
  expect(await budget(budgetId)).toMatchObject({ proposal_requested_at: null, proposal_error: "changed" });
  expect((await jobs(budgetId)).map((j) => [j.status, j.last_error_code])).toEqual([["failed", "40001"]]);
});

// delta review M7 (as FW-f M1 for the plan): what a request already ran counts whatever prompt version made it (a request open across a deploy)
it("a run this request made under another prompt version ends it: no second call", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const budgetId = await start();
  expect(await as(() => requestBudgetProposal(clientId, budgetId))).toMatchObject({ ok: true });
  const { workspace_id } = ok(await admin.from("grant_budgets").select("workspace_id").eq("id", budgetId).single(), "read the budget");
  ok(await admin.rpc("grant_writing_run_add", { p: { client_id: clientId, workspace_id, application_id: app.applicationId, proposal_id: app.proposalId,
    workflow: "budget", prompt_version: "budget-0", outcome: "refused", error_code: "AI_REFUSED" } }), "a run under an older version");
  await work();
  expect(claude.requests).toEqual([]);
  expect(await lines(budgetId)).toEqual([]);
  expect(await budget(budgetId)).toMatchObject({ proposal_requested_at: null, proposal_error: "refused" });
});

it("an answered run whose lines were never saved makes no second call when the job runs again", async () => {
  const budgetId = await start();
  expect(await as(() => requestBudgetProposal(clientId, budgetId))).toMatchObject({ ok: true });
  const [job] = await jobs(budgetId);
  const run = () => buildBudget({ id: job!.id, kind: "build_budget", payload: job!.payload as Record<string, unknown>, client_id: clientId, attempts: 1 },
    { admin, deadline: Date.now() + 35_000 });
  const loose = admin as unknown as { rpc: (name: string, ...rest: unknown[]) => unknown }; // untyped: the typed client is too deep for tsc
  const real = loose.rpc.bind(admin);
  const spy = vi.spyOn(loose, "rpc")
    .mockImplementation((name, ...rest) => (name === "grant_budget_proposal_save" ? Promise.reject(new Error("connection lost")) : real(name, ...rest)));
  await expect(run()).rejects.toThrow("connection lost"); // the call was paid for and its run recorded, then the save was lost
  spy.mockRestore();
  expect(claude.requests.length).toBe(1);
  expect((await budget(budgetId)).proposal_requested_at).not.toBeNull();
  await run(); // as after the lock ran out
  expect(claude.requests.length).toBe(1);
  expect(await lines(budgetId)).toEqual([]);
  expect(await budget(budgetId)).toMatchObject({ proposal_requested_at: null, proposal_error: "not_saved" });
  expect((await told(budgetId)).map((n) => n.text)).toEqual([COULD_NOT]);
});
