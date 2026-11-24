// Phase 3 Task 35 (spec §6.6, §6.7, §10, §13.2; task-35-carries.md): the strategy brief built by four build_brief jobs, one model call each,
// against the local database and the Claude mock (ANTHROPIC_BASE_URL and a test-only key: no test reaches the real model or spends money).
// The answers are the hand-written fixtures tests/fixtures/grants/ai/brief-answer-{1,2,3,4}.json, whose placeholder ids are read from the
// request each answers. Every model call is counted through a wrapper of runAiStructured, which also records its timeoutMs. The grants,
// their research (approved by the agency) and the applications are written as the superuser, as grants_p3_briefs.test.sql writes them; the
// facts and the requests go through the members' own writers. Each grant carries this run's tag.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const record = vi.hoisted(() => ({ calls: [] as { kind: string; timeoutMs: number | undefined }[] }));
vi.mock("@/lib/ai/step", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/step")>();
  const runAiStructured = ((step: Parameters<typeof actual.runAiStructured>[0]) => {
    record.calls.push({ kind: step.kind, timeoutMs: step.timeoutMs });
    return actual.runAiStructured(step);
  }) as typeof actual.runAiStructured;
  return { ...actual, runAiStructured };
});

import { buildBrief } from "@/lib/grants/jobs/build-brief";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { type GrantJobHandler, JobError } from "@/lib/grants/jobs/queue";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { gatherBriefInputs } from "@/lib/grants/research/brief";
import { BRIEF_CALLS } from "@/lib/grants/research/prompts/brief";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "../db";
import { type AnthropicMock, startAnthropicMock } from "../mocks/anthropic";

const admin = localAdmin();
const RUN = Date.now().toString(36); // no long digit run: a text holding one would be refused as an ID number
type Answer = { claims: { refs: { id: number }[] }[]; recommendation_refs: number[] };
const FIXTURES = [1, 2, 3, 4].map((n) => JSON.parse(readFileSync(`tests/fixtures/grants/ai/brief-answer-${n}.json`, "utf8")) as { placeholders: Record<string, string>; answer: Answer });

const CRITERION = "Applications are scored on the project narrative and the budget.";
const MISSION = "The program supports small businesses in rural areas.";
const CEILING = "Awards of up to $50,000 are made to each small business selected.";
const ELIGIBLE = "Only small businesses located in the United States may apply.";
const REMOVED = "Applicants should describe the history of their firm.";
const F_MET = "Small businesses may apply; the customer is An LLC";
const F_UNKNOWN = "At least $100,000 a year; Annual revenue is on file but not confirmed";
const REVENUE = "Revenue of $900,000 in 2025";
// texts the model's answers write: none may reach a log (logs hold codes only)
const ANSWER_TEXTS = FIXTURES.flatMap((f) => (f.answer as unknown as { claims: { text: string }[] }).claims.map((c) => c.text));

let claude: AnthropicMock;
let fx: Fixture;
let clientId = 0;
let workspaceId = 0;
let staff: Member;
let owner: Member;
const known: Record<string, number> = {}; // fact ids by name
const logged: string[] = [];
const perJob: { brief: number; call: number; calls: number }[] = [];
let holdCall: number | null = null; // the call whose job waits while set

type Body = { messages?: { content?: unknown }[] };
const contentOf = (body: Record<string, unknown>) => String((body as Body).messages?.[0]?.content ?? "");
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A fixture's placeholder id, read from the request it answers (see the fixtures' recorded note). */
function resolve(content: string, placeholders: Record<string, string>, id: number): number {
  if (id >= 0) return id;
  const [kind, ...rest] = placeholders[String(id)]!.split(" ");
  const words = rest.join(" ");
  if (kind === "own") return Number(content.match(/Your first claim is number (\d+)\./)![1]) + Number(words);
  if (kind === "known") return known[words]!;
  const found = content.match(new RegExp(`\\[${kind} (\\d+)\\][^\\n]*${escapeRe(words)}`));
  if (!found) throw new Error(`the request holds no ${kind} for placeholder ${id}`);
  return Number(found[1]);
}
const callOf = (content: string) => BRIEF_CALLS.findIndex((c) => c.join(", ") === content.match(/^Sections to write: (.*)$/m)?.[1]);
function answerFor(content: string) {
  const f = FIXTURES[callOf(content)]!;
  const r = (id: number) => resolve(content, f.placeholders, id);
  return { ...f.answer, claims: f.answer.claims.map((c) => ({ ...c, refs: c.refs.map((x) => ({ ...x, id: r(x.id) })) })), recommendation_refs: f.answer.recommendation_refs.map(r) };
}
const reply = (body: Record<string, unknown>) => ({
  status: 200,
  body: {
    id: "msg_t35", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(answerFor(contentOf(body))) }],
    stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 3_000, output_tokens: 600 },
  },
});

const counted: GrantJobHandler = async (job, ctx) => {
  const call = Number(job.payload.call);
  if (holdCall === call) throw new JobError("held", true, 600_000);
  const start = record.calls.length;
  try {
    await buildBrief(job, ctx);
  } finally {
    perJob.push({ brief: Number(job.payload.brief_id), call, calls: record.calls.length - start });
  }
};
// a fact edit queues re-checks; a re-check saves a new check, an input change of its own, so this file runs none (check.test.ts covers them)
const handlers = { build_brief: counted, recheck: (async () => undefined) as GrantJobHandler };
const work = async () => {
  for (let i = 0; i < 30; i++) if ((await runGrantWorker({ admin, handlers })).processed === 0) return;
};
const release = () => superuserExec(`update public.grant_jobs set run_after = now() where client_id = ${clientId} and status = 'queued' and kind = 'build_brief'`);
const usage = (microcents: number) =>
  superuserExec(`insert into public.ai_usage (client_id, month, cost_microcents, calls) values (${clientId}, private.usage_month(${clientId}), ${microcents}, 1)
                 on conflict (client_id, month) do update set cost_microcents = ${microcents}`);
const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;
/** What a re-check saves (final review I-1): a new check of the application with its findings, as the latest's; `change` decides its unknown
 *  finding met, a real change. The ids are new either way. */
const landRecheck = (applicationId: number, change: boolean) => superuserExec(`do $$
declare v_old bigint; v_new bigint;
begin
  select latest_check_id into v_old from public.grant_applications where id = ${applicationId};
  insert into public.grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash, engine_version, trigger, checked_at)
    select client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash, engine_version, 'fact_change', now()
    from public.grant_eligibility_checks where id = v_old
  returning id into v_new;
  insert into public.grant_eligibility_findings (workspace_id, check_id, requirement_id, kind, outcome, severity, requirement_text, citation_url, fact_id, explanation, missing, cause)
    select workspace_id, v_new, requirement_id, kind, case when ${change} and outcome = 'unknown' then 'met' else outcome end, severity, requirement_text, citation_url,
           fact_id, explanation, missing, cause
    from public.grant_eligibility_findings where check_id = v_old order by id;
  update public.grant_applications set latest_check_id = v_new where id = ${applicationId};
end $$`);
const briefCalls = () => record.calls.filter((c) => c.kind === "grant_brief").length;

const BRIEF_COLUMNS = "id, application_id, status, fail_code, inputs_hash, facts_used, awards_used, missing_keys, dropped, section_notes, recommendation_proposed, recommendation_cap, professional_points, test_data, research_run_id, draft_claims, built_at";
const briefsOf = async (applicationId: number) =>
  ok(await admin.from("grant_strategy_briefs").select(BRIEF_COLUMNS).eq("application_id", applicationId).order("id"), "read the briefs");
const claimsOf = async (briefId: number) =>
  ok(await admin.from("grant_brief_claims").select("id, section, claim_type, origin, text, needs, needed_fact_key, computed").eq("brief_id", briefId).order("id"), "read the claims");
const refsOf = async (briefId: number) =>
  ok(await admin.from("grant_brief_claim_refs").select("claim_id, kind, fact_id, finding_id, requirement_id, profile_item_id, award_id, section_id, ref_claim_id").eq("brief_id", briefId).order("id"), "read the refs");
const jobsKeyed = async (key: string) => ok(await admin.from("grant_jobs").select("id, status").eq("dedupe_key", key), "read the jobs");
const request = async (applicationId: number) => ok(await staff.client.rpc("grant_brief_request", { p_application_id: applicationId }), "ask for a brief");
const factAdd = async (key: string, claim: string, value: unknown, confirm: boolean) =>
  ok(await staff.client.rpc("grant_fact_add", {
    p_workspace_id: workspaceId, p_field_key: key, p_claim: claim, p_value: value as never, p_source: "staff_entry", p_confirm: confirm,
    p_note: (confirm ? "Seen on the filing" : null) as unknown as string,
  }), "add a fact");

/** A grant with its approved research (one NOFO section, five statements, one removed by the agency), three award records and an approved
 *  rule, and the customer's application on it at strategy_in_progress with a NEEDS VERIFICATION check of two findings. */
async function world(tag: string, origin: "live" | "fixture"): Promise<{ grantId: number; applicationId: number; removedItemId: number }> {
  const src = `t35-${RUN}-${tag}`;
  const text = [CRITERION, MISSION, CEILING, ELIGIBLE, REMOVED].join(" ");
  superuserExec(`do $$
declare
  v_grant bigint; v_item bigint; v_version bigint; v_section bigint; v_profile bigint; v_app bigint; v_check bigint; v_req bigint;
  v_text text := ${lit(text)};
  v_hash text := encode(sha256(convert_to(${lit(src)}, 'UTF8')), 'hex');
begin
  perform set_config('app.grants_seed', 'on', true);
  insert into public.grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, assistance_listings)
  values ('grants_gov', ${lit(src)}, '${origin}', 'https://api.grants.gov', ${lit(`Rural Business Grant ${tag}`)}, ${lit(`https://www.grants.gov/search-results-detail/${src}`)},
          'posted', ${lit(`h-${src}`)}, '{10.351}')
  returning id into v_grant;
  insert into public.grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  values ('program', v_grant, 'nofo', ${lit(`Rural Business NOFO ${tag}`)}, ${lit(`https://www.grants.gov/${src}/nofo`)}, 'public_domain_us_gov', '17 U.S.C. 105', 'verified',
          '${origin}', 'https://www.grants.gov')
  returning id into v_item;
  insert into public.grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (v_item, encode(sha256(convert_to(v_text, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://www.grants.gov', '${origin}')
  returning id into v_version;
  insert into public.grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  values (v_version, v_item, 1, 'Section E. Application Review Information', 0, char_length(v_text), encode(sha256(convert_to(v_text, 'UTF8')), 'hex'), v_text)
  returning id into v_section;
  update public.grant_knowledge_items set current_version_id = v_version where id = v_item;
  insert into public.grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
  values (v_grant, 1, 'ready', v_hash, array[v_version], '${origin}')
  returning id into v_profile;
  insert into public.grant_profile_items (profile_id, position, origin, part, claim_type, text, section_id, quote, char_start, char_end, page, value)
  select v_profile, x.pos, 'extract', x.part, 'official_requirement', x.t, v_section, x.t, strpos(v_text, x.t) - 1, strpos(v_text, x.t) - 1 + char_length(x.t), 1, x.v
  from (values (0, 'criterion', ${lit(CRITERION)}, '{"points": null, "weight_pct": null, "parent_item_id": null, "scored": true}'::jsonb),
               (1, 'mission', ${lit(MISSION)}, null), (2, 'budget_rule', ${lit(CEILING)}, '{"kind": "award_ceiling", "amount_cents": 5000000, "pct": null}'),
               (3, 'eligibility', ${lit(ELIGIBLE)}, null), (4, 'application_instruction', ${lit(REMOVED)}, null)) x (pos, part, t, v);
  insert into public.grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, removed_item_ids, licence_checked, reviewed_at, approved_at)
  values (${fx.agencyId}, v_profile, v_hash, array(select id from public.grant_profile_items where profile_id = v_profile and position = 4), true, now(), now());
  insert into public.grant_awards (source_id, official_url, content_hash, retrieved_from, data_origin, recipient_name, recipient_classes, amount_obligated_cents,
                                   fiscal_year, assistance_listings, recipient_state, award_date)
  select ${lit(src)} || '-aw-' || g, 'https://www.usaspending.gov/award/' || ${lit(src)} || '-aw-' || g, 'x', 'https://api.usaspending.gov', '${origin}', 'Rural Firm ' || g,
         '{small_business}', 1500000 * g + 1500000, 2025, '{10.351}', 'TX', date '2025-03-01' + g
  from generate_series(1, 3) g;
  insert into public.grant_award_links (award_id, opportunity_id, match_level)
  select id, v_grant, 'program' from public.grant_awards where source_id like ${lit(src)} || '-aw-%';
  insert into public.grant_requirements (opportunity_id, kind, requirement_text, citation_url, origin, review_state, derived_from_hash)
  values (v_grant, 'applicant_type', 'Small businesses may apply', ${lit(`https://www.grants.gov/${src}`)}, 'source_field', 'approved', ${lit(`h-${src}`)})
  returning id into v_req;
  insert into public.grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  values (${clientId}, ${workspaceId}, v_grant, 'strategy_in_progress', 'needs_verification')
  returning id into v_app;
  insert into public.grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash, engine_version,
                                               trigger, checked_at)
  values (${clientId}, ${workspaceId}, v_app, v_grant, 'needs_verification', 'open', ${lit(`h-${src}`)}, 'grants-eligibility-1', 'manual', now())
  returning id into v_check;
  update public.grant_applications set latest_check_id = v_check where id = v_app;
  insert into public.grant_eligibility_findings (workspace_id, check_id, requirement_id, kind, outcome, severity, requirement_text, citation_url, fact_id, explanation)
  values (${workspaceId}, v_check, v_req, 'applicant_type', 'met', 'hard', 'Small businesses may apply', ${lit(`https://www.grants.gov/${src}`)}, ${known.entity}, ${lit(F_MET)}),
         (${workspaceId}, v_check, null, 'min_revenue', 'unknown', 'hard', 'At least $100,000 a year', ${lit(`https://www.grants.gov/${src}`)}, ${known.revenue}, ${lit(F_UNKNOWN)});
end $$`);
  const grantId = ok(await admin.from("grant_opportunities").select("id").eq("source_id", src).single(), "read the grant").id;
  const applicationId = ok(await admin.from("grant_applications").select("id").eq("opportunity_id", grantId).single(), "read the application").id;
  const profileId = ok(await admin.from("grant_funder_profiles").select("id").eq("opportunity_id", grantId).single(), "read the research").id;
  const removedItemId = ok(await admin.from("grant_profile_items").select("id").eq("profile_id", profileId).eq("position", 4).single(), "read the removed statement").id;
  return { grantId, applicationId, removedItemId };
}

let one: Awaited<ReturnType<typeof world>>;
let two: Awaited<ReturnType<typeof world>>;
let briefId = 0;

beforeAll(async () => {
  for (const method of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a) ?? String(a))).join(" ")));
  }
  claude = await startAnthropicMock({ keepBodies: true });
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-a-real-one");
  claude.reply = reply;
  // jobs another file left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");

  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant brief ${RUN}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  owner = await fx.owner();
  staff = await fx.member("staff", [clientId]);
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: `Harbor Rural Co ${RUN}` }).select("id").single(), "make the company").id;
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ines", company_id: company }).select("id").single(), "make the contact").id;
  workspaceId = ok(await owner.client.rpc("grant_workspace_create", { p_client_id: clientId, p_company_id: company, p_primary_contact_id: contact, p_staff: [staff.id] }), "make the workspace");
  known.entity = await factAdd("entity_type", "An LLC", "llc", true);
  known.amount = await factAdd("desired_amount", "The customer asks for $40,000.", 4_000_000, true);
  known.state = await factAdd("state", "Located in Texas", "TX", true);
  known.revenue = await factAdd("annual_revenue", REVENUE, { cents: 90_000_000, fiscal_year: 2026 }, false);
  one = await world("one", "live");
  two = await world("two", "live");
  usage(0);
}, 120_000);
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await claude?.close();
  if (clientId) superuserExec(`delete from public.grant_jobs where client_id = ${clientId}`);
  // the agency takes its client's applications, briefs, claims and references with it; then the grants (their research goes with them) and
  // the award records the claims cited
  await fx?.cleanup();
  superuserExec(`do $$ begin perform set_config('app.grants_seed', 'on', true);
    delete from public.grant_opportunities where source_id like 't35-${RUN}-%';
    delete from public.grant_awards where source_id like 't35-${RUN}-%'; end $$`);
}, 120_000);

it("is the handler the worker runs for build_brief", () => {
  expect(grantJobHandlers.build_brief).toBe(buildBrief);
});

it("gathers the inputs for the application's agency: a statement the agency removed is not among them", async () => {
  const inputs = await gatherBriefInputs(admin, one.applicationId);
  expect(inputs.items.map((i) => i.text).sort()).toEqual([CEILING, CRITERION, ELIGIBLE, MISSION].sort());
  expect(inputs.items.some((i) => i.id === one.removedItemId)).toBe(false);
  expect(inputs.facts.map((f) => f.id).sort()).toEqual([known.entity, known.amount, known.state].sort());
  expect(inputs.unconfirmed.map((f) => f.id)).toEqual([known.revenue]);
  expect(inputs.findings.map((f) => f.outcome).sort()).toEqual(["met", "unknown"]);
  expect(inputs.patterns.length).toBeGreaterThan(0);
  expect(inputs).toMatchObject({ applicationId: one.applicationId, workspaceId, agencyId: fx.agencyId, opportunityId: one.grantId, decision: "needs_verification", testData: false });
});

it("builds a brief in four jobs, one model call each in the order of BRIEF_CALLS; a reclaimed job calls nothing and queues nothing again", async () => {
  briefId = await request(one.applicationId);
  holdCall = 3;
  await work();
  // calls 0, 1 and 2 ran, each with its one call; call 3 waits
  expect(perJob.filter((j) => j.brief === briefId)).toEqual([0, 1, 2].map((call) => ({ brief: briefId, call, calls: 1 })));
  expect(record.calls).toEqual([0, 1, 2].map(() => ({ kind: "grant_brief", timeoutMs: 240_000 })));
  const [building] = await briefsOf(one.applicationId);
  expect(building).toMatchObject({ status: "building" });
  expect(Object.keys(building!.draft_claims as object).sort()).toEqual(["0", "1", "2"]);

  // the call 2 job run a second time after its lock expired: no model call, and no second job for call 3
  const [job2] = await jobsKeyed(`brief:${briefId}:2`);
  superuserExec(`update public.grant_jobs set status = 'running', locked_until = now() - interval '1 minute' where id = ${job2!.id}`);
  await work();
  expect(perJob.at(-1)).toEqual({ brief: briefId, call: 2, calls: 0 });
  expect(await jobsKeyed(`brief:${briefId}:3`)).toHaveLength(1);
  // and the call 1 job, whose next job has already run: the dedupe key is free, so only the job's own check keeps a second call 2 job out
  const [job1] = await jobsKeyed(`brief:${briefId}:1`);
  superuserExec(`update public.grant_jobs set status = 'running', locked_until = now() - interval '1 minute' where id = ${job1!.id}`);
  await work();
  expect(perJob.at(-1)).toEqual({ brief: briefId, call: 1, calls: 0 });
  expect(await jobsKeyed(`brief:${briefId}:2`)).toHaveLength(1);

  holdCall = null;
  release();
  await work();
  expect(perJob.filter((j) => j.brief === briefId).map((j) => [j.call, j.calls])).toEqual([[0, 1], [1, 1], [2, 1], [2, 0], [1, 0], [3, 1]]);
  expect(briefCalls()).toBe(4);
  // the four requests asked for the sections of BRIEF_CALLS, in that order
  expect(claude.bodies.map((b) => callOf(contentOf(JSON.parse(b) as Record<string, unknown>)))).toEqual([0, 1, 2, 3]);
});

it("saves the brief ready once, with its hash, the facts and awards used, the missing keys, the dropped count, the recommendation, its cap and the point keys", async () => {
  const [brief] = await briefsOf(one.applicationId);
  expect(brief).toMatchObject({
    id: briefId, status: "ready", missing_keys: ["annual_revenue"], dropped: 4, section_notes: { objectives: "all_claims_dropped" },
    recommendation_proposed: "investigate", recommendation_cap: "investigate", test_data: false, draft_claims: {},
    professional_points: ["budget_rule", "federal_award", "ai_rule_not_allowed"],
  });
  expect(brief!.inputs_hash).toMatch(/^[0-9a-f]{64}$/);
  expect((brief!.facts_used as { id: number }[]).map((f) => f.id).sort()).toEqual([known.entity, known.amount, known.state, known.revenue].sort());
  const linked = ok(await admin.from("grant_award_links").select("award_id").eq("opportunity_id", one.grantId), "read the links").map((l) => l.award_id);
  expect((brief!.awards_used as { award_id: number; rule: string }[]).map((a) => a.award_id).sort()).toEqual([...linked].sort());
  for (const a of brief!.awards_used as { rule: string }[]) expect(a.rule).toMatch(/^same program/);
  // one run a call, bound to the brief and its workspace (carry 8); the brief names its last
  const runs = ok(await admin.from("grant_research_runs").select("id, workflow, workspace_id, brief_id, application_id, model, outcome, cost_microcents").eq("brief_id", briefId).order("id"), "read the runs");
  expect(runs).toHaveLength(4);
  for (const r of runs) expect(r).toMatchObject({ workflow: "strategy_brief", workspace_id: workspaceId, brief_id: briefId, application_id: one.applicationId, model: "claude-opus-5-5", outcome: "ok" });
  expect(runs.every((r) => r.cost_microcents > 0)).toBe(true);
  expect(brief!.research_run_id).toBe(runs.at(-1)!.id);
  // the assessments were computed after the save, reading this brief
  const assessed = ok(await admin.from("grant_assessments").select("id, brief_id").eq("application_id", one.applicationId).order("id"), "read the assessments");
  expect(assessed.at(-1)).toMatchObject({ brief_id: briefId });
});

it("keeps the claims that fit, with code's own, and offers each call the claims kept before it with their ids", async () => {
  const claims = await claimsOf(briefId);
  const refs = await refsOf(briefId);
  const byText = (t: string) => claims.find((c) => c.text === t)!;
  // the planted claims are gone: an invented number, a pattern given a number, a promise, an unconfirmed fact cited
  for (const t of ["The customer has 40 employees.", "Most of the 3 award records went to small businesses.", "This project will win support from the funder.", `${REVENUE} is a strength.`]) {
    expect(claims.some((c) => c.text === t)).toBe(false);
  }
  // call 1 built on call 0's kept claim: its request offered it by its number, and the saved reference points at the saved claim
  const second = JSON.parse(claude.bodies[1]!) as Record<string, unknown>;
  expect(contentOf(second)).toMatch(/\[claim \d+\] criteria, Analysis, not a published rule: The budget is scored, so the budget section needs care\./);
  const built = byText("The narrative must also be strong, since it is scored beside the budget.");
  expect(refs.filter((r) => r.claim_id === built.id && r.kind === "claim").map((r) => r.ref_claim_id)).toContain(byText("The budget is scored, so the budget section needs care.").id);
  // code's claims: one per decided finding (Gate 3C M-5: the unknown one is no verified fact, only a missing item), the criterion, the patterns
  // with their computation, the budget beside the amount range
  const eligibility = claims.filter((c) => c.section === "eligibility");
  expect(eligibility.map((c) => c.claim_type)).toEqual(["verified_fact"]);
  expect(eligibility[0]!.text.startsWith("Not yet known")).toBe(false);
  expect(claims.filter((c) => c.section === "criteria" && c.origin === "code").map((c) => c.text)).toEqual([CRITERION]);
  const patterns = claims.filter((c) => c.claim_type === "historical_pattern");
  expect(patterns.length).toBeGreaterThan(0);
  for (const p of patterns) expect(p).toMatchObject({ origin: "code" });
  expect(claims.filter((c) => c.section === "budget").every((c) => c.needs === "grant_professional")).toBe(true);
  // fix round 1 (M-1): the request as a verified fact, the amount range as code's pattern, each on its own sources
  expect(claims.filter((c) => c.section === "budget" && c.origin === "code").map((c) => c.claim_type)).toEqual(["verified_fact", "historical_pattern"]);
  // the unconfirmed fact appears only in missing-evidence claims, by its key, and its words in none
  const onRevenue = new Set(refs.filter((r) => r.fact_id === known.revenue).map((r) => r.claim_id));
  expect(onRevenue.size).toBeGreaterThan(0);
  for (const c of claims) {
    if (onRevenue.has(c.id) || c.needed_fact_key === "annual_revenue") expect(c.claim_type).toBe("missing_evidence");
    expect(c.text).not.toContain(REVENUE);
  }
  // logs hold codes only
  for (const t of [...ANSWER_TEXTS, REVENUE]) expect(logged.some((l) => l.includes(t))).toBe(false);
});

it("returns the same brief for a second request with unchanged inputs, with no model call", async () => {
  const calls = briefCalls();
  const again = await request(one.applicationId);
  expect(again).not.toBe(briefId);
  await work();
  expect(briefCalls()).toBe(calls);
  const briefs = await briefsOf(one.applicationId);
  expect(briefs.map((b) => [b.id, b.status])).toEqual([[briefId, "ready"]]); // the request's building row gave way to the brief it matched
});

it("builds the same customer's second application, on another grant, a brief of its own", async () => {
  const calls = briefCalls();
  const own = await request(two.applicationId);
  await work();
  expect(briefCalls()).toBe(calls + 4);
  const [brief] = await briefsOf(two.applicationId);
  expect(brief).toMatchObject({ id: own, application_id: two.applicationId, status: "ready" });
  expect(own).not.toBe(briefId);
});

it("marks the brief stale when a fact it used is edited after the build", async () => {
  ok(await staff.client.rpc("grant_fact_edit", { p_fact_id: known.state!, p_claim: "Located in Oklahoma", p_value: "OK" as never, p_note: "The new filing" }), "edit a fact");
  const [brief] = await briefsOf(one.applicationId);
  expect(brief).toMatchObject({ id: briefId, status: "stale" });
});

// final review I-1 (b): a fact edit queues a re-check of each open application, and no brief is asked for while one waits
it("refuses a brief while a re-check of the application waits, in GR058's words, and builds once it has run", async () => {
  const { error } = await staff.client.rpc("grant_brief_request", { p_application_id: one.applicationId });
  expect(error).toMatchObject({ code: "GR058", message: "Being recalculated. Try again in a minute." });
  await work(); // this file's re-check handler saves nothing (see handlers)
  expect(await request(one.applicationId)).toBeGreaterThan(0); // the next case builds it
});

// final review I-1 (c), ruling T42c-d: a change after call 0 never throws the paid calls away. The build goes on from what call 0 read, and
// the save keeps it, marked stale with what changed
it("keeps building when a fact is edited between call 1 and call 2: the brief is saved, then marked stale", async () => {
  const id = await request(one.applicationId);
  holdCall = 2;
  const calls = briefCalls();
  await work();
  expect(briefCalls()).toBe(calls + 2);
  const state = ok(await admin.from("grant_facts").select("id").eq("workspace_id", workspaceId).eq("claim", "Located in Oklahoma").single(), "read the edited fact").id;
  ok(await staff.client.rpc("grant_fact_edit", { p_fact_id: state, p_claim: "Located in Kansas", p_value: "KS" as never, p_note: "Another filing" }), "edit the fact again");
  holdCall = null;
  release();
  await work();
  expect(briefCalls()).toBe(calls + 4); // calls 2 and 3 were made, on what call 0 read
  const brief = (await briefsOf(one.applicationId)).find((b) => b.id === id)!;
  expect(brief).toMatchObject({ status: "stale", fail_code: null, draft_claims: {} });
  // FR-2 L-6: the copy of the inputs lives beside the brief (grant_brief_build_inputs) and goes at the save
  expect(ok(await admin.from("grant_strategy_briefs").select("stale_reason, build:grant_brief_build_inputs(inputs)").eq("id", id).single(), "read the reason"))
    .toEqual({ stale_reason: "The facts it read changed while it was built.", build: null });
  expect((await claimsOf(id)).length).toBeGreaterThan(0);
});

it("keeps a brief whose application was re-checked between call 1 and call 2 with another result: saved, then stale", async () => {
  const id = await request(one.applicationId);
  holdCall = 2;
  const calls = briefCalls();
  await work();
  landRecheck(one.applicationId, true);
  holdCall = null;
  release();
  await work();
  expect(briefCalls()).toBe(calls + 4);
  const brief = ok(await admin.from("grant_strategy_briefs").select("status, fail_code, stale_reason").eq("id", id).single(), "read the brief");
  expect(brief).toEqual({ status: "stale", fail_code: null, stale_reason: "The eligibility check changed while it was built." });
});

it("builds a ready brief though its application was re-checked between calls, when the re-check changed nothing", async () => {
  await work();
  const id = await request(two.applicationId);
  holdCall = 2;
  const calls = briefCalls();
  await work();
  landRecheck(two.applicationId, false);
  holdCall = null;
  release();
  await work();
  expect(briefCalls()).toBe(calls + 4);
  const brief = ok(await admin.from("grant_strategy_briefs").select("status, fail_code, stale_reason").eq("id", id).single(), "read the brief");
  expect(brief).toEqual({ status: "ready", fail_code: null, stale_reason: null });
});

// FR-1 fix round 1 (fr1-re-review.md New Breakage 1): after Investigate further and a re-check that changes nothing, building the brief again
// builds a new one; the approved brief is never handed back (it is not in force at call 0), so the guide never loops
it("builds the brief again after it was approved as Investigate further and re-checked with no change: a new build, ready", async () => {
  const approved = (await briefsOf(two.applicationId)).find((b) => b.status === "ready")!; // the one the case above built
  expect((await staff.client.rpc("grant_brief_submit", { p_brief_id: approved.id })).error).toBeNull();
  expect((await owner.client.rpc("grant_brief_approve", { p_brief_id: approved.id, p_recommendation: "investigate", p_note: null as unknown as string })).error).toBeNull();
  await work(); // the approval's re-check (this file's handler saves nothing)
  landRecheck(two.applicationId, false);
  const calls = briefCalls();
  const id = await request(two.applicationId);
  await work();
  expect(briefCalls()).toBe(calls + 4);
  const briefs = await briefsOf(two.applicationId);
  expect(briefs.find((b) => b.id === id)).toMatchObject({ status: "ready" });
  expect(briefs.find((b) => b.id === approved.id)).toMatchObject({ status: "approved" });
});

it("over the monthly AI limit, call 0 makes no call, records cap_reached and ends the brief failed", async () => {
  // $1 left: one call's most (about $0.30) fits, the four calls' (about $2) does not, so only the reserve checked once stops it (spec §6.7)
  const facts = ok(await admin.rpc("ai_step_facts", { p_client_id: clientId }), "read the AI limit") as { cap_cents: number };
  usage((facts.cap_cents - 100) * 1_000_000);
  const calls = briefCalls();
  const id = await request(one.applicationId);
  await work();
  usage(0);
  expect(briefCalls()).toBe(calls);
  const brief = (await briefsOf(one.applicationId)).find((b) => b.id === id)!;
  expect(brief).toMatchObject({ status: "failed", fail_code: "cap_reached" });
  const runs = ok(await admin.from("grant_research_runs").select("outcome, error_code, model, cost_microcents, workflow").eq("brief_id", id), "read the runs");
  expect(runs).toEqual([{ outcome: "cap_reached", error_code: "cap_reached", model: null, cost_microcents: 0, workflow: "strategy_brief" }]);
  // its requester, the owners and the admins are told once each, in the brief's words (carry 6); no research notice (fix round 1, I-2)
  const told = ok(await admin.from("notifications").select("user_id, engine_key, repeats").eq("client_id", clientId)
    .or(`engine_key.like.grant_brief_failed:${id}:*,engine_key.like.grant_research:*`), "read the notices");
  expect(told.every((n) => (n.engine_key ?? "").startsWith(`grant_brief_failed:${id}:`) && n.repeats === 1)).toBe(true);
  expect(told.map((n) => n.user_id).sort()).toEqual([owner.id, staff.id].sort());
});

// FR-5 (merge review M-1): AI off, or its Grants job off: no call, the brief ends failed with its own code, and the people read which switch
it("AI off or the Grants job off: no call, the brief ends ai_off or ai_job_off, and who asked, the owners and the admins are told which switch", async () => {
  const off = await world("off", "live");
  const switches = [
    [`insert into public.client_ai_off (client_id) values (${clientId})`, `delete from public.client_ai_off where client_id = ${clientId}`, "ai_off", "AI is off for this client."],
    [`insert into public.client_ai_jobs_off (client_id, job) values (${clientId}, 'grants')`, `delete from public.client_ai_jobs_off where client_id = ${clientId}`, "ai_job_off", 'The AI job "Grants" is off for this client.'],
  ] as const;
  for (const [turnOff, turnOn, code, words] of switches) {
    superuserExec(turnOff);
    try {
      const calls = briefCalls();
      const requests = claude.requests.length;
      const id = await request(off.applicationId);
      await work();
      expect(claude.requests.length).toBe(requests); // nothing reached the model
      expect(briefCalls()).toBe(calls + 1); // the door was asked, and refused before any call
      expect((await briefsOf(off.applicationId)).find((b) => b.id === id)).toMatchObject({ status: "failed", fail_code: code });
      const told = ok(await admin.from("notifications").select("user_id, text").eq("client_id", clientId).like("engine_key", `grant_brief_failed:${id}:%`), "read the notices");
      expect(told.map((n) => n.user_id).sort()).toEqual([owner.id, staff.id].sort());
      for (const n of told) expect(n.text).toBe(`The strategy brief for Rural Business Grant off could not be built. ${words} An owner or admin can turn it back on in Settings, AI.`);
    } finally {
      superuserExec(turnOn);
    }
  }
});

it("marks a brief on a fixture grant test data, with the cap investigate", async () => {
  const fixture = await world("fixture", "fixture");
  const id = await request(fixture.applicationId);
  await work();
  const [brief] = await briefsOf(fixture.applicationId);
  expect(brief).toMatchObject({ id, status: "ready", test_data: true, recommendation_cap: "investigate" });
});
