// Grant writer Phase 4 Task 17 (spec §7.1 to §7.3, §13; W4) against the local Supabase and the Claude mock (ANTHROPIC_BASE_URL and a
// test-only key: no test reaches the real model or spends money). The nsf-rubric-full, nih-review-only and state-no-rubric fixtures are
// seeded into a funding client of their own, their writing started and their plans built through the actions as assigned staff. Their
// sections get text as the database owner (the drafting is not this test's): for nsf an old and a current version of the Project
// Description, a Commercialization Plan, and a Project Summary that answers no criterion; for nih an aims and a strategy section, and for
// the state program a business description and a project plan, written by hand. Strings
// are planted where the reviewer must never look: the plan notes, the old version, a section no criterion maps to, and the brief's and the
// funder's analysis in the frozen input. Phase 3's seeds write no AI rule (ruling T15-g), so beforeAll writes one approved program-level
// rule per fixture grant (allowed for nsf, no_substantial_ai for nih), as write-section.test.ts does. The mock answers each review call with
// tests/fixtures/grants/writer/model/review-nsf.json's answer for the criterion the call names, or review-nih.json's one answer.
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

import { CODE_MESSAGES } from "@/lib/actions/common";
import { applySuggestion, requestReview, setFinding } from "@/lib/actions/grant-review";
import { buildPlan } from "@/lib/actions/grant-writing";
import { aiCostMicrocents } from "@/lib/ai/prices";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { NOT_JUDGED_NO_TEXT, reviewProposal } from "@/lib/grants/jobs/review-proposal";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { practiceScore } from "@/lib/grants/writer/review/score";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "../db";
import { type AnthropicMock, startAnthropicMock } from "../mocks/anthropic";
import { switchesOf, whileOff } from "./ai-switches";

const admin = localAdmin();
type Answers = { recorded: string; answers: Record<string, unknown> };
const NSF = JSON.parse(readFileSync("tests/fixtures/grants/writer/model/review-nsf.json", "utf8")) as Answers;
const NIH = JSON.parse(readFileSync("tests/fixtures/grants/writer/model/review-nih.json", "utf8")) as Answers;
const USAGE = { input_tokens: 4_000, output_tokens: 900 };
const COST = aiCostMicrocents("claude-opus-5-5", { input: USAGE.input_tokens, output: USAGE.output_tokens });
const QUOTE = "Applicants may use software tools to prepare any part of this application.";
const PLANTED = {
  notes: "PLANTED-PLAN-NOTE-7f1",
  old: "PLANTED-OLD-VERSION-5b3",
  other: "PLANTED-OTHER-SECTION-8c2",
  brief: "PLANTED-BRIEF-ANALYSIS-9d4",
  funder: "PLANTED-FUNDER-ANALYSIS-4e8",
  member: "planted-member@example.com", // ruling M-k: who confirmed a judged finding the description cites
};
let fx: Fixture;
let claude: AnthropicMock;
let staff: Member;
let owner: Member;
let clientId = 0;
const nsf = { applicationId: 0, opportunityId: 0, proposalId: 0, description: 0 };
const nih = { applicationId: 0, opportunityId: 0, proposalId: 0 };
const state = { applicationId: 0, opportunityId: 0, proposalId: 0 };

// the answer for the criterion a call names (the input's criterion key), or nih's one answer
const message = (body: Record<string, unknown>, over: Record<string, unknown> = {}) => {
  const content = (body.messages as { content: string }[])[0]!.content;
  const key = Object.keys(NSF.answers).find((k) => content.includes(`"criterion":{"key":"${k}"`));
  const answer = key ? NSF.answers[key] : NIH.answers.any;
  return { status: 200, body: { id: "msg_review", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(answer) }], stop_reason: "end_turn", stop_sequence: null, usage: USAGE, ...over } };
};
const work = () => runGrantWorker({ admin, handlers: { review_proposal: reviewProposal } });
const as = <T>(member: Member, run: () => Promise<T>) => {
  session.client = member.client;
  return run();
};
const review = async (reviewId: number) =>
  ok(await admin.from("grant_reviews").select("round_no, status, error, scope, points, points_possible, not_judged_points, open_critical_major, requested_by")
    .eq("id", reviewId).single(), "read the round");
const results = async (reviewId: number) =>
  ok(await admin.from("grant_review_criteria").select("criterion_ref_key, weight_points, level, points, reason, run_id").eq("review_id", reviewId).order("criterion_ref_key"), "read the results");
const findings = async (reviewId: number) =>
  ok(await admin.from("grant_review_findings").select("id, origin, criterion_ref_key, severity, kind, section_id, sentence_ids, evidence_ref_keys, suggested_text, status, code_rule, run_id")
    .eq("review_id", reviewId).order("id"), "read the findings");
const runs = async (reviewId: number) =>
  ok(await admin.from("grant_writing_runs").select("id, workflow, prompt_version, model, input_tokens, output_tokens, cost_microcents, outcome, error_code, error_type, error_message, dropped, criterion_ref_key")
    .eq("review_id", reviewId).order("id"), "read the runs");
const jobs = async (reviewId: number) =>
  ok(await admin.from("grant_jobs").select("id, status, last_error_code, payload, client_id, attempts").eq("kind", "review_proposal")
    .eq("payload->>reviewId", String(reviewId)).order("id"), "read the jobs");
const told = async (proposalId: number) =>
  ok(await admin.from("notifications").select("user_id, text, link").eq("client_id", clientId).like("engine_key", `grant_review:${proposalId}:%`).order("user_id"), "read the notices");
const ask = async (applicationId: number) => {
  const asked = await as(staff, () => requestReview(clientId, applicationId));
  if (!asked.ok) throw new Error(asked.error);
  return asked.data.review_id;
};

// an approved program-level rule of the client's own agency for a fixture grant, citing a notice of that grant with stored text
const writeRule = (opportunityId: number, rule: string, tag: string) =>
  superuserExec(`do $$
declare v_item bigint; v_version bigint; v_section bigint;
begin
  insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label,
                                            data_origin, retrieved_from)
  values (${fx.agencyId}, 'program', ${opportunityId}, 'notice', 'Review test AI notice ${tag}', 'https://www.example.org/review-test/${tag}',
          'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'tests') returning id into v_item;
  insert into public.grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (v_item, ${fx.agencyId}, repeat('e', 64), 'read', true, '{0}', 'tests', 'live') returning id into v_version;
  insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  values (v_version, v_item, ${fx.agencyId}, 1, 'Use of AI', 0, 80, repeat('f', 64), '${QUOTE}') returning id into v_section;
  update public.grant_knowledge_items set current_version_id = v_version where id = v_item;
  insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, approved_at)
  values (${opportunityId}, ${fx.agencyId}, '${rule}', v_item, v_section, '${QUOTE}', 'https://www.example.org/review-test/${tag}', now());
end $$`);

// staff versions of a section, written as the database owner, each on top of the section's current one; the last is current
const writeText = (proposalId: number, title: string, bodies: unknown[]) =>
  superuserExec(`do $$ declare s public.grant_proposal_sections; v bigint; b jsonb; begin
  select * into s from public.grant_proposal_sections where proposal_id = ${proposalId} and title = '${title}';
  v := s.current_version_id;
  foreach b in array array[${bodies.map((x) => `'${JSON.stringify(x).replaceAll("'", "''")}'::jsonb`).join(", ")}] loop
    insert into public.grant_section_versions (client_id, workspace_id, section_id, version_no, parent_version_id, input_id, action, author_kind, body, body_hash,
                                               word_count, char_count, ai_derived)
    values (s.client_id, s.workspace_id, s.id, (select coalesce(max(x.version_no), 0) + 1 from public.grant_section_versions x where x.section_id = s.id), v,
            (select p.input_id from public.grant_proposals p where p.id = s.proposal_id), 'manual_edit', 'staff', b, repeat('c', 64), 10, 60, false)
    returning id into v;
  end loop;
  update public.grant_proposal_sections set current_version_id = v where id = s.id;
end $$`);
// the text a request sent the model (the input, inside the request body)
const contentOf = (raw: string) => (JSON.parse(raw) as { messages: { content: string }[] }).messages[0]!.content;
const sentences = (...s: { id: number; text: string; kind: string; cites?: string[]; gap?: { factKey: string } }[]) => ({ paragraphs: [{ sentences: s.map((x) => ({ cites: [], ...x })) }] });

beforeAll(async () => {
  claude = await startAnthropicMock({ keepBodies: true });
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant review ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/seed-grant-writer.ts", "--client", String(clientId)], { encoding: "utf8", stdio: "pipe", timeout: 240_000 });
  staff = await fx.member("staff", [clientId]);
  owner = await fx.owner();
  for (const [app, name] of [[nsf, "nsf-rubric-full"], [nih, "nih-review-only"], [state, "state-no-rubric"]] as const) {
    const row = ok(await admin.from("grant_applications").select("id, workspace_id, opportunity_id, grant_opportunities!inner(source_id)").eq("client_id", clientId)
      .eq("grant_opportunities.source_id", `fixture-writer-${name}`).single(), `read the ${name} application`);
    app.applicationId = row.id;
    app.opportunityId = row.opportunity_id;
    superuserExec(`insert into public.grant_workspace_staff (client_id, workspace_id, user_id) values (${clientId}, ${row.workspace_id}, '${staff.id}')`);
    app.proposalId = ok(await staff.client.rpc("grant_writing_start", { p_application_id: row.id }), `start the ${name} writing`);
    expect(await as(staff, () => buildPlan(clientId, row.id))).toMatchObject({ ok: true });
  }
  writeRule(nsf.opportunityId, "allowed", "nsf");
  writeRule(nih.opportunityId, "no_substantial_ai", "nih");

  writeText(nsf.proposalId, "Project Summary", [sentences({ id: 1, text: `${PLANTED.other} This summary is answered by no criterion.`, kind: "framing" })]);
  writeText(nsf.proposalId, "Project Description", [
    sentences({ id: 1, text: `An earlier draft. ${PLANTED.old}`, kind: "framing" }),
    sentences(
      { id: 1, text: "This section describes the proposed work and why it matters.", kind: "framing" },
      { id: 2, text: "Quillfeather Robotics LLC designs and builds field sensors for agriculture.", kind: "fact", cites: ["fact:-1106"] },
      { id: 3, text: "The project will build a low-power soil sensor array that tells small farms when to irrigate.", kind: "fact", cites: ["fact:-1104", "finding:-1201"] },
    ),
  ]);
  writeText(nsf.proposalId, "Commercialization Plan", [sentences({ id: 1, text: "The team will build and field-test twenty sensor units during the project.", kind: "plan" })]);
  writeText(nih.proposalId, "Specific Aims", [sentences({ id: 1, text: "The aims are set out below.", kind: "framing" })]);
  writeText(nih.proposalId, "Research Strategy", [sentences({ id: 1, text: "Marrowbend Diagnostics Inc. makes a paper test strip that reads blood sodium.", kind: "fact", cites: ["fact:-2104"] })]);
  writeText(nih.proposalId, "Project Narrative", [{ paragraphs: [] }]); // fix round 1 (M5): started over, no words yet
  writeText(state.proposalId, "Business Description", [sentences({ id: 1, text: "The business runs a shop on Main Street.", kind: "framing" })]);
  writeText(state.proposalId, "Project Plan", [sentences({ id: 1, text: "The work replaces the storefront windows.", kind: "plan" })]);
  superuserExec(`update public.grant_proposal_sections
    set plan_notes = '{"purpose": "${PLANTED.notes}", "answers": [], "evidence": [], "carry": [], "gaps": [], "questions": []}'
    where proposal_id = ${nsf.proposalId} and title = 'Project Description'`);
  superuserExec(`update public.grant_writer_inputs i
    set packet = jsonb_set(jsonb_set(jsonb_set(i.packet, '{packet,strategy,sections,weaknesses,0,text}', to_jsonb((i.packet #>> '{packet,strategy,sections,weaknesses,0,text}') || ' ${PLANTED.brief}')),
                           '{packet,funder,analysis,0,text}', to_jsonb((i.packet #>> '{packet,funder,analysis,0,text}') || ' ${PLANTED.funder}')),
                           '{packet,eligibility,findings,0}', (i.packet #> '{packet,eligibility,findings,0}') || jsonb_build_object('kind', 'other',
                             'text', 'A staff judgement says this is met: The team fits. Confirmed by ${PLANTED.member}: Read the filing'))
    where i.id = (select input_id from public.grant_proposals where id = ${nsf.proposalId})`);
  nsf.description = ok(await admin.from("grant_proposal_sections").select("id").eq("proposal_id", nsf.proposalId).eq("title", "Project Description").single(), "read the description").id;
}, 300_000);
afterAll(async () => {
  if (fx) {
    superuserExec(`do $$ begin
  delete from public.grant_ai_use_rules where owner_agency_id = ${fx.agencyId};
  update public.grant_knowledge_items set current_version_id = null where owner_agency_id = ${fx.agencyId} and title like 'Review test AI notice %';
  delete from public.grant_knowledge_items where owner_agency_id = ${fx.agencyId} and title like 'Review test AI notice %';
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

it("a round over the criteria: one high-effort call each, results and findings saved, points as practiceScore, an unknown sentence's finding dropped, the reviewer independent", async () => {
  expect(grantJobHandlers.review_proposal).toBe(reviewProposal);
  expect([NSF.recorded, NIH.recorded]).toEqual(["hand-written", "hand-written"]);
  const reviewId = await ask(nsf.applicationId);
  expect((await jobs(reviewId)).map((j) => [j.payload, j.status, j.client_id])).toEqual(
    ["item:-1408", "item:-1409", "item:-1410"].map((k) => [{ reviewId, criterionRefKey: k, sectionId: null }, "queued", clientId]));
  // the code compliance pass: the letter of support the funder asks for is not in the workspace
  expect((await findings(reviewId)).map((f) => [f.origin, f.severity, f.code_rule])).toEqual([["code", "critical", "attachment_missing"]]);
  expect(await work()).toEqual({ processed: 3 });

  expect(claude.requests).toEqual(Array(3).fill({ model: "claude-opus-5-5" }));
  for (const raw of claude.bodies) {
    const sent = JSON.parse(raw) as { output_config: { effort: string }; max_tokens: number; system: string; messages: { content: string }[] };
    expect([sent.output_config.effort, sent.max_tokens]).toEqual(["high", 6_000]);
    expect(sent.system).toMatch(/untrusted/);
    // W4: the reviewer's request holds none of the planted strings
    for (const planted of Object.values(PLANTED)) expect(raw).not.toContain(planted);
  }
  const description = claude.bodies.find((b) => b.includes("item:-1408"))!;
  expect(description).toContain("Quillfeather Robotics LLC designs and builds field sensors for agriculture.");
  expect(description).toContain("Reviewers judge whether the technical risks"); // the criterion's own reviewer guidance
  expect(description).toContain("The team fits. Confirmed by staff: Read the filing"); // ruling M-k: the cited judged finding, without the person

  const made = await runs(reviewId);
  expect(made.map((r) => [r.criterion_ref_key, r.workflow, r.prompt_version, r.model, r.input_tokens, r.output_tokens, r.cost_microcents, r.outcome, r.dropped])).toEqual([
    ["item:-1408", "review", "review-3", "claude-opus-5-5", 4_000, 900, COST, "ok", 1],
    ["item:-1409", "review", "review-3", "claude-opus-5-5", 4_000, 900, COST, "ok", 0],
    ["item:-1410", "review", "review-3", "claude-opus-5-5", 4_000, 900, COST, "ok", 0],
  ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
  const saved = await results(reviewId);
  expect(saved.map((r) => [r.criterion_ref_key, r.weight_points, r.level, r.points])).toEqual([
    ["item:-1408", 50, "partly", 25], ["item:-1409", 30, "meets", 30], ["item:-1410", 20, "cannot_judge", null],
  ]);
  const score = practiceScore(saved.map((r) => ({ weightPoints: r.weight_points!, level: r.level as "meets" })));
  const round = await review(reviewId);
  expect(round).toMatchObject({ round_no: 1, status: "done", scope: "full_drafting", points: score.points, points_possible: score.possible, not_judged_points: score.notJudged,
                                open_critical_major: 2, requested_by: staff.id });
  expect(score).toEqual({ points: 55, possible: 80, notJudged: 20 });

  const all = await findings(reviewId);
  expect(all.filter((f) => f.origin === "model").map((f) => [f.criterion_ref_key, f.severity, f.kind, f.sentence_ids, f.suggested_text])).toEqual([
    ["item:-1408", "major", "alignment", [2], "Quillfeather Robotics LLC designs and builds field sensors for farms."],
    ["item:-1409", "minor", "clarity", [1], null],
    ["item:-1410", "human_judgement", "missing_evidence", [1], null],
  ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
  const link = `/clients/${clientId}/grants/applications/${nsf.applicationId}/writing/review`;
  expect(await told(nsf.proposalId)).toEqual([staff.id, owner.id].sort().map((u) => ({ user_id: u, text: "Review round 1 is done: 1 critical, 1 major findings.", link })));

  // a re-run after the lock ran out finds the result saved and makes no second call
  const [job] = await jobs(reviewId);
  await reviewProposal({ id: job!.id, kind: "review_proposal", payload: job!.payload as Record<string, unknown>, client_id: clientId, attempts: 2 }, { admin, deadline: Date.now() + 35_000 });
  expect([claude.requests.length, (await runs(reviewId)).length]).toEqual([3, 3]);

  // "Use this wording": a model version through the AI gate, and the finding fixed by it
  const align = all.find((f) => f.kind === "alignment")!;
  const used = await as(staff, () => applySuggestion(clientId, align.id));
  if (!used.ok) throw new Error(used.error);
  const version = ok(await admin.from("grant_section_versions").select("section_id, action, author_kind, run_id, ai_derived, body").eq("id", used.data.version_id).single(), "read the version");
  expect(version).toMatchObject({ section_id: nsf.description, action: "review_suggestion", author_kind: "model", ai_derived: true });
  expect(version.run_id).toBe(align.run_id);
  expect((version.body as { paragraphs: { sentences: { id: number; text: string; cites: string[] }[] }[] }).paragraphs[0]!.sentences[1])
    .toEqual({ id: 2, text: "Quillfeather Robotics LLC designs and builds field sensors for farms.", kind: "fact", cites: ["fact:-1106"] });
  expect((await findings(reviewId)).find((f) => f.id === align.id)).toMatchObject({ status: "fixed" });
  // a person rejects a minor finding with a note; staff cannot reject a critical one
  const clarity = all.find((f) => f.kind === "clarity")!;
  expect(await as(staff, () => setFinding(clientId, clarity.id, "rejected", "The opening sets the scene the funder asks for.", null))).toMatchObject({ ok: true });
  const letter = all.find((f) => f.code_rule === "attachment_missing")!;
  expect(await as(staff, () => setFinding(clientId, letter.id, "rejected", "The funder waived the letter for this round.", null))).toEqual({ ok: false, error: CODE_MESSAGES.GR113 });
});

it("under a rule that bars AI-written text the review still runs, the answers' replacement text is dropped, and Use this wording is refused (GR043)", async () => {
  const reviewId = await ask(nih.applicationId);
  expect((await jobs(reviewId)).length).toBe(3); // the published criteria, the unscored one too
  await work();
  expect(claude.requests.length).toBe(3);
  const round = await review(reviewId);
  // a rubric with no weights gives no score
  expect(round).toMatchObject({ status: "done", scope: "strategy_outline_review_only", points: null, points_possible: null, not_judged_points: null });
  const model = (await findings(reviewId)).filter((f) => f.origin === "model");
  expect(model.length).toBe(3);
  expect(model.every((f) => f.suggested_text === null)).toBe(true);
  expect(await as(staff, () => applySuggestion(clientId, model[0]!.id))).toEqual({ ok: false, error: CODE_MESSAGES.GR043 });
  // fix round 1 (M5): the Project Narrative was started over and has no words: no criterion job is given it, not even the unplaced
  // criterion that is judged against the whole text
  expect(claude.bodies.map(contentOf).some((c) => c.includes('"title":"Project Narrative"'))).toBe(false);
  expect(claude.bodies.map(contentOf).filter((c) => c.includes('"title":"Specific Aims"'))).toHaveLength(1);
});

it("with no published rubric: one job per section with text, each judged against its instruction, and no score", async () => {
  const reviewId = await ask(state.applicationId);
  expect((await jobs(reviewId)).map((j) => (j.payload as { criterionRefKey: unknown }).criterionRefKey)).toEqual([null, null]);
  await work();
  expect(claude.requests.length).toBe(2);
  const sent = claude.bodies.map(contentOf);
  expect(sent.every((c) => c.includes('"criterion":null'))).toBe(true);
  expect(sent[0]).toContain('"instructions":[{"key":"item:-3404"'); // Business Description's own instructions (fix round 1, M9)
  expect((await results(reviewId)).map((r) => [r.criterion_ref_key, r.weight_points, r.level, r.points])).toEqual([[null, null, "partly", null], [null, null, "partly", null]]);
  // the funder's rule is not recorded (not_stated): review runs, replacement text does not
  expect(await review(reviewId)).toMatchObject({ status: "done", scope: "strategy_outline_review_only", points: null, points_possible: null });
  expect((await findings(reviewId)).filter((f) => f.origin === "model").map((f) => f.suggested_text)).toEqual([null, null]);
});

// final merge fix round 1 (review I-4, M-7; ruling M-g)
it("AI off or the Grants job off: the request names the switch and starts no round; turned off after it, no call is made, the run and the round name the switch", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const rounds = async () => ok(await admin.from("grant_reviews").select("id").eq("proposal_id", state.proposalId), "read the rounds").length;
  for (const off of switchesOf(clientId)) {
    const { code, words } = off;
    const before = await rounds();
    expect(await whileOff(off, () => as(staff, () => requestReview(clientId, state.applicationId)))).toEqual({ ok: false, error: words });
    expect(await rounds()).toBe(before);
    const reviewId = await ask(state.applicationId);
    await whileOff(off, work);
    expect(claude.requests, code).toEqual([]);
    // the first job's end fails the round, so the other finds it over
    expect((await runs(reviewId)).map((r) => [r.outcome, r.error_code, r.cost_microcents])).toEqual([["http_error", code, 0]]);
    expect((await jobs(reviewId)).map((j) => [j.status, j.last_error_code])).toEqual([["failed", code], ["done", null]]);
    expect(await review(reviewId)).toMatchObject({ status: "failed", error: code });
  }
});

it("cap reached: no call reaches the model, the round fails and the requester is told", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  superuserExec(`insert into public.ai_usage (client_id, month, cost_microcents, calls) values (${clientId}, private.usage_month(${clientId}), 2000000000, 1)
                 on conflict (client_id, month) do update set cost_microcents = 2000000000`);
  const reviewId = await ask(nsf.applicationId);
  await work();
  expect(claude.requests).toEqual([]);
  // the first job's end fails the round, so the other two find it over and stop before any check
  expect((await runs(reviewId)).map((r) => [r.outcome, r.error_code, r.model, r.cost_microcents])).toEqual([["cap_reached", "cap_reached", null, 0]]);
  expect((await jobs(reviewId)).map((j) => [j.status, j.last_error_code])).toEqual([["failed", "cap_reached"], ["done", null], ["done", null]]);
  expect(await review(reviewId)).toMatchObject({ round_no: 2, status: "failed", error: "cap_reached" });
  // fix round 1 (M11): the owners and admins who can raise the limit are told too
  expect((await told(nsf.proposalId)).map((n) => [n.user_id, n.text])).toEqual([staff.id, owner.id].sort()
    .map((u) => [u, "Review round 2 could not be finished: this month's AI allowance is used up. An owner or admin can raise it."]));
});

// Task FW-f: the API's own reason is kept on the run, scrubbed; an input over the kind's limit is refused before any call
it("an HTTP 400 keeps the API's error type and message on the run, a key in it taken out, and fails the round", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const limit = "You have reached your specified workspace API usage limits.";
  claude.reply = () => ({ status: 400, body: { type: "error", error: { type: "invalid_request_error", message: `${limit} Key sk-ant-api03-TESTONLY-0000.` }, request_id: "req_fwf" } });
  const reviewId = await ask(nsf.applicationId);
  await work();
  expect(claude.requests.length).toBe(1); // the first job's end fails the round, so the other two find it over
  expect((await runs(reviewId)).map((r) => [r.outcome, r.error_code, r.error_type, r.error_message, r.cost_microcents]))
    .toEqual([["http_error", "AI_HTTP_400", "invalid_request_error", `${limit} Key [key].`, 0]]);
  expect(await review(reviewId)).toMatchObject({ status: "failed", error: "AI_HTTP_400" });
});

it("an input over the review's limit is refused before any call or run (input_too_large), the round fails and the requester is told why", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const reviewId = await ask(nsf.applicationId);
  const saved = limits.grant_review!;
  limits.grant_review = 100;
  try {
    await work();
  } finally {
    limits.grant_review = saved;
  }
  expect(claude.requests).toEqual([]);
  expect(await runs(reviewId)).toEqual([]);
  expect((await jobs(reviewId)).map((j) => j.last_error_code)[0]).toBe("input_too_large");
  const round = await review(reviewId);
  expect(round).toMatchObject({ status: "failed", error: "input_too_large" });
  // FW-f-d: the requester is told why, and not to ask again
  expect((await told(nsf.proposalId)).find((n) => n.user_id === staff.id)?.text)
    .toBe(`Review round ${round.round_no} was not finished: the research and text for one criterion are too large to send in one piece, and a person can judge that criterion by reading it.`);
});

it("a refused answer saves nothing and fails the round; no time left makes no call", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  claude.reply = (body) => message(body, { stop_reason: "refusal" });
  const reviewId = await ask(nsf.applicationId);
  const [first] = await jobs(reviewId);
  await expect(reviewProposal({ id: first!.id, kind: "review_proposal", payload: first!.payload as Record<string, unknown>, client_id: clientId, attempts: 1 },
    { admin, deadline: Date.now() - 200_000 })).rejects.toMatchObject({ code: "no_time", retryable: true });
  expect([claude.requests.length, (await runs(reviewId)).length]).toEqual([0, 0]);
  await work();
  expect((await runs(reviewId)).map((r) => [r.outcome, r.error_code])[0]).toEqual(["refused", "AI_REFUSED"]);
  expect((await results(reviewId)).every((r) => r.level === null)).toBe(true);
  expect(await review(reviewId)).toMatchObject({ status: "failed", error: "AI_REFUSED" });
});

// fix round 1 (M7): an answered run whose result was lost is never paid for twice
it("a run paid for whose result was never saved makes no second call: the job fails not_saved, and its round with it", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const reviewId = await ask(nsf.applicationId);
  const [first] = await jobs(reviewId);
  const run = () => reviewProposal({ id: first!.id, kind: "review_proposal", payload: first!.payload as Record<string, unknown>, client_id: clientId, attempts: 1 },
    { admin, deadline: Date.now() + 35_000 });
  const loose = admin as unknown as { rpc: (name: string, ...rest: unknown[]) => unknown }; // untyped: the typed client is too deep for tsc
  const real = loose.rpc.bind(admin);
  const spy = vi.spyOn(loose, "rpc").mockImplementation((name, ...rest) => (name === "grant_review_save" ? Promise.reject(new Error("connection lost")) : real(name, ...rest)));
  await expect(run()).rejects.toThrow("connection lost"); // the call was paid for and its run recorded, then the save was lost
  spy.mockRestore();
  expect(claude.requests.length).toBe(1);
  await expect(run()).rejects.toMatchObject({ code: "not_saved", retryable: false }); // as after the lock ran out
  await work();
  expect(claude.requests.length).toBe(1);
  expect((await runs(reviewId)).map((r) => r.outcome)).toEqual(["ok"]);
  expect((await results(reviewId)).every((r) => r.level === null)).toBe(true);
  expect(await review(reviewId)).toMatchObject({ status: "failed", error: "not_saved" });
  expect((await told(nsf.proposalId)).find((n) => n.user_id === staff.id)?.text).toMatch(/could not be finished\. Ask for a new review\.$/);
});

// delta review M3: research that changes while a call runs is refused at the save (GR101), and the round ends stale, as for the job's own
// check before the call
it("research replaced while a call runs: the save refuses it and the round ends stale, the requester told the research changed", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const input = `(select input_id from public.grant_proposals where id = ${nsf.proposalId})`;
  claude.reply = (body) => {
    superuserExec(`update public.grant_writer_inputs set superseded_at = now() where id = ${input}`);
    return message(body);
  };
  const reviewId = await ask(nsf.applicationId);
  try {
    await work();
  } finally {
    superuserExec(`update public.grant_writer_inputs set superseded_at = null where id = ${input}`);
  }
  expect(claude.requests.length).toBe(1); // the first job's end fails the round, so the others find it over
  expect((await results(reviewId)).every((r) => r.level === null)).toBe(true);
  const round = await review(reviewId);
  expect(round).toMatchObject({ status: "failed", error: "stale" });
  expect((await told(nsf.proposalId)).find((n) => n.user_id === staff.id)?.text).toBe(`Review round ${round.round_no} stopped. The research changed. Take the new research to go on.`);
});

// delta review M7 (as FW-f M1 for the plan): what a result already ran counts whatever prompt version made it (a round open across a deploy)
it("a run this result made under another prompt version ends it: no call, the job fails not_saved", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const reviewId = await ask(nsf.applicationId);
  const [first] = await jobs(reviewId);
  const { workspace_id } = ok(await admin.from("grant_reviews").select("workspace_id").eq("id", reviewId).single(), "read the round");
  const payload = first!.payload as Record<string, unknown>;
  ok(await admin.rpc("grant_writing_run_add", { p: { client_id: clientId, workspace_id, application_id: nsf.applicationId, proposal_id: nsf.proposalId, review_id: reviewId,
    section_id: (payload.sectionId ?? null) as number | null, criterion_ref_key: (payload.criterionRefKey ?? null) as string | null, workflow: "review", prompt_version: "review-0", outcome: "refused",
    error_code: "AI_REFUSED" } }), "a run under an older version");
  await expect(reviewProposal({ id: first!.id, kind: "review_proposal", payload, client_id: clientId, attempts: 1 }, { admin, deadline: Date.now() + 35_000 }))
    .rejects.toMatchObject({ code: "not_saved", retryable: false });
  expect(claude.requests).toEqual([]);
});

// fix round 1 (M8, M7): the round before's findings reach the next round's reviewer through the job; a code gap finding never brings the
// old gap sentence's words, a person's decision comes with its status; and a wording written for text that changed since is refused
it("a second round gets the first round's findings with their status, and no old sentence's words", async () => {
  const OLD_GAP = "PLANTED-OLD-GAP-3a1";
  const description = (gap: boolean) => sentences(
    { id: 1, text: "This section describes the proposed work and why it matters.", kind: "framing" },
    { id: 2, text: "Quillfeather Robotics LLC designs and builds field sensors for agriculture.", kind: "fact", cites: ["fact:-1106"] },
    ...(gap ? [{ id: 4, text: `Information needed: ${OLD_GAP} who leads the field tests.`, kind: "gap", gap: { factKey: "staff_experience" } }] : []),
  );
  writeText(nsf.proposalId, "Project Description", [description(true)]);
  const first = await ask(nsf.applicationId);
  await work();
  expect((await review(first)).status).toBe("done");
  const made = await findings(first);
  expect(made.filter((f) => f.code_rule === "gap").length).toBe(1); // the compliance pass lists the gap
  const clarity = made.find((f) => f.kind === "clarity")!;
  expect(await as(staff, () => setFinding(clientId, clarity.id, "rejected", "The opening sets the scene the funder asks for.", null))).toMatchObject({ ok: true });

  writeText(nsf.proposalId, "Project Description", [description(false)]); // the gap filled in by hand
  claude.bodies.length = 0;
  const second = await ask(nsf.applicationId);
  await work();
  expect((await review(second)).status).toBe("done");
  for (const raw of claude.bodies) expect(raw).not.toContain(OLD_GAP);
  const impacts = claude.bodies.map(contentOf).find((c) => c.includes('"criterion":{"key":"item:-1409"'))!;
  expect(impacts).toContain('"text":"A gap was listed in Project Description.","status":"open"');
  expect(impacts).toContain('"text":"The opening sentence is general.","status":"rejected"');

  // the first round's wording was written for text that has changed since
  const align = made.find((f) => f.kind === "alignment")!;
  expect(align.suggested_text).not.toBeNull();
  expect(await as(staff, () => applySuggestion(clientId, align.id)))
    .toEqual({ ok: false, error: "This section changed since the review. Ask for a new review, or change it by hand." });
});

// Task 17 re-review, carried to Task 18: a criterion whose only mapped sections have no words is not judged against the other sections;
// it comes back cannot_judge with no model call, its weight not judged
it("a criterion whose mapped sections have no words comes back cannot_judge with no call", async () => {
  writeText(nsf.proposalId, "Commercialization Plan", [{ paragraphs: [] }]); // started over by hand, no words yet; item:-1410 maps only here
  const reviewId = await ask(nsf.applicationId);
  await work();
  expect(claude.requests.length).toBe(2);
  expect(claude.bodies.map(contentOf).some((c) => c.includes('"criterion":{"key":"item:-1410"'))).toBe(false);
  expect((await results(reviewId)).find((r) => r.criterion_ref_key === "item:-1410"))
    .toMatchObject({ level: "cannot_judge", weight_points: 20, points: null, reason: NOT_JUDGED_NO_TEXT });
  expect((await runs(reviewId)).filter((r) => r.criterion_ref_key === "item:-1410").map((r) => [r.outcome, r.error_code, r.model, r.cost_microcents]))
    .toEqual([["ok", "no_text", null, 0]]);
  expect((await findings(reviewId)).filter((f) => f.criterion_ref_key === "item:-1410")).toEqual([]);
  expect(await review(reviewId)).toMatchObject({ status: "done", points: 55, points_possible: 80, not_judged_points: 20 });
});
