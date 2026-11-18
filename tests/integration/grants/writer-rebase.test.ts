// Grant writer Phase 4 Task 12 (spec §10.6) against the local Supabase and the Claude mock (ANTHROPIC_BASE_URL and a test-only key: no test
// reaches the real model or spends money). The nsf-rubric-full fixture is seeded into a funding client of its own, its writing started and
// its plan built and confirmed through the actions as assigned staff, with an approved program-level "allowed" AI rule written as the
// database owner (as write-section.test.ts). New research is a fixture input the seed's writer (grant_writer_input_seed) adds on top of
// the current one, with fact:-1106's text changed or as it was; taking it is the takeNewResearch action.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { buildPlan, confirmPlan, requestPlanNotes, requestSectionWrite, restoreVersion, saveSection, takeNewResearch } from "@/lib/actions/grant-writing";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { writeOutline } from "@/lib/grants/jobs/write-outline";
import { writeSection } from "@/lib/grants/jobs/write-section";
import type { SectionBody } from "@/lib/grants/writer/draft/body";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "../db";
import { type AnthropicMock, startAnthropicMock } from "../mocks/anthropic";

const admin = localAdmin();
const answerOf = (name: string) =>
  (JSON.parse(readFileSync(`tests/fixtures/grants/writer/model/${name}.json`, "utf8")) as { recorded: string; answer: Record<string, unknown> });
const ANSWER = answerOf("write-nsf-draft");
const QUOTE = "Applicants may use software tools to prepare any part of this application.";
const CHANGED = "What the organization does: Designs, builds and services field sensors for agriculture.";
const RESEARCH_CHANGED = "The research changed. Take the new research to go on.";
// written by hand on the first research: fact:-1106 (its text changes with the new research) and item:-1405 (it does not)
const WRITTEN: SectionBody = {
  paragraphs: [{ sentences: [
    { id: 1, text: "Quillfeather Robotics LLC designs and builds field sensors for agriculture.", kind: "fact", cites: ["fact:-1106"] },
    { id: 2, text: "The National Science Foundation reviews the Intellectual Merit and the Broader Impacts of the proposed work.", kind: "fact", cites: ["item:-1405"] },
  ] }],
};
let fx: Fixture;
let claude: AnthropicMock;
let staff: Member;
let clientId = 0;
const nsf = { applicationId: 0, opportunityId: 0, proposalId: 0 };

const as = <T>(run: () => Promise<T>) => {
  session.client = staff.client;
  return run();
};
const reply = (answer: Record<string, unknown>): AnthropicMock["reply"] => (body) => ({
  status: 200,
  body: { id: "msg_rebase", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(answer) }],
          stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 6_000, output_tokens: 2_000 } },
});
const work = () => runGrantWorker({ admin, handlers: { write_section: writeSection, write_outline: writeOutline } });
const section = async (title: string) =>
  ok(await admin.from("grant_proposal_sections").select("id, current_version_id, write_requested_at, write_error, notes_requested_at, notes_error")
    .eq("proposal_id", nsf.proposalId).eq("title", title).single(), `read the section ${title}`);
const versions = async (sectionId: number) =>
  ok(await admin.from("grant_section_versions").select("id, version_no, action, author_kind, ai_derived, input_id, parent_version_id, body, flags")
    .eq("section_id", sectionId).order("version_no"), "read the versions");
const runs = async (sectionId: number) =>
  ok(await admin.from("grant_writing_runs").select("workflow, model, cost_microcents, outcome, error_code").eq("section_id", sectionId).order("id"), "read the runs");
const jobs = async (sectionId: number) =>
  ok(await admin.from("grant_jobs").select("id, kind, status, last_error_code, payload").in("kind", ["write_section", "write_outline"])
    .eq("payload->>sectionId", String(sectionId)).order("id"), "read the jobs");
const told = async (key: string) =>
  ok(await admin.from("notifications").select("user_id, text").eq("client_id", clientId).like("engine_key", `${key}:%`), "read the notices");
const currentInput = async () =>
  ok(await admin.from("grant_writer_inputs").select("id").eq("application_id", nsf.applicationId).is("superseded_at", null).single(), "read the current input").id;
const proposalInput = async () =>
  ok(await admin.from("grant_proposals").select("input_id").eq("id", nsf.proposalId).single(), "read the proposal").input_id;

// new research: the current input again, fact:-1106's claim changed when `activities` is given, written by the seed's writer
const seedNext = (activities: string | null) =>
  superuserExec(`do $$
begin
  perform set_config('app.grants_seed', 'on', true);
  perform public.grant_writer_input_seed(${nsf.applicationId}, (
    select ${activities === null ? "i.packet" : `jsonb_set(i.packet, '{packet,client,facts}', (
      select jsonb_agg(case when f ->> 'id' = '-1106' then jsonb_set(f, '{claim}', to_jsonb('${activities}'::text)) else f end order by n)
      from jsonb_array_elements(i.packet #> '{packet,client,facts}') with ordinality x (f, n)))`}
    from public.grant_writer_inputs i where i.application_id = ${nsf.applicationId} and i.superseded_at is null));
end $$`);
const setRule = (rule: string) =>
  superuserExec(`update public.grant_ai_use_rules set rule = '${rule}' where owner_agency_id = ${fx.agencyId} and opportunity_id = ${nsf.opportunityId}`);

beforeAll(async () => {
  claude = await startAnthropicMock();
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant rebase ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/seed-grant-writer.ts", "--client", String(clientId)], { encoding: "utf8", stdio: "pipe", timeout: 240_000 });
  staff = await fx.member("staff", [clientId]);
  const row = ok(await admin.from("grant_applications").select("id, workspace_id, opportunity_id, grant_opportunities!inner(source_id)").eq("client_id", clientId)
    .eq("grant_opportunities.source_id", "fixture-writer-nsf-rubric-full").single(), "read the nsf application");
  nsf.applicationId = row.id;
  nsf.opportunityId = row.opportunity_id;
  superuserExec(`insert into public.grant_workspace_staff (client_id, workspace_id, user_id) values (${clientId}, ${row.workspace_id}, '${staff.id}')`);
  nsf.proposalId = ok(await staff.client.rpc("grant_writing_start", { p_application_id: row.id }), "start the nsf writing");
  expect(await as(() => buildPlan(clientId, row.id))).toMatchObject({ ok: true });
  expect(await as(() => confirmPlan(clientId, row.id))).toMatchObject({ ok: true });
  // an approved program-level rule of the client's own agency for the grant, citing a notice of it with stored text (write-section.test.ts)
  superuserExec(`do $$
declare v_item bigint; v_version bigint; v_section bigint;
begin
  insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label,
                                            data_origin, retrieved_from)
  values (${fx.agencyId}, 'program', ${nsf.opportunityId}, 'notice', 'Rebase test AI notice', 'https://www.example.org/rebase-test',
          'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'tests') returning id into v_item;
  insert into public.grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (v_item, ${fx.agencyId}, repeat('e', 64), 'read', true, '{0}', 'tests', 'live') returning id into v_version;
  insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  values (v_version, v_item, ${fx.agencyId}, 1, 'Use of AI', 0, 80, repeat('f', 64), '${QUOTE}') returning id into v_section;
  update public.grant_knowledge_items set current_version_id = v_version where id = v_item;
  insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, approved_at)
  values (${nsf.opportunityId}, ${fx.agencyId}, 'allowed', v_item, v_section, '${QUOTE}', 'https://www.example.org/rebase-test', now());
end $$`);
}, 300_000);
afterAll(async () => {
  if (fx) {
    superuserExec(`do $$ begin
  delete from public.grant_ai_use_rules where owner_agency_id = ${fx.agencyId};
  update public.grant_knowledge_items set current_version_id = null where owner_agency_id = ${fx.agencyId} and title = 'Rebase test AI notice';
  delete from public.grant_knowledge_items where owner_agency_id = ${fx.agencyId} and title = 'Rebase test AI notice';
end $$`);
    await fx.cleanup();
  }
  await claude?.close();
});
beforeEach(async () => {
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-a-real-one");
  claude.reply = reply(ANSWER.answer);
  claude.requests.length = 0;
  superuserExec(`update public.ai_usage set cost_microcents = 0 where client_id = ${clientId}`);
  // jobs another test or run left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"),
    "set aside");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("a job queued on research that newer research superseded ends stale with no call, and the requester is told the research changed", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const written = await section("Project Description");
  expect(await as(() => saveSection(clientId, written.id, WRITTEN, null))).toMatchObject({ ok: true });
  const summary = await section("Project Summary");
  const plan = await section("Commercialization Plan");
  expect(await as(() => requestSectionWrite(clientId, summary.id, "draft"))).toEqual({ ok: true, data: { section_id: summary.id } });
  expect(await as(() => requestPlanNotes(clientId, nsf.applicationId, [plan.id]))).toEqual({ ok: true, data: { asked: 1 } });
  const first = await currentInput();
  seedNext(CHANGED);
  expect(await currentInput()).not.toBe(first);
  expect(await proposalInput()).toBe(first); // the writing stays on the first research until it is taken
  // Task 13 fix round 1 (review I2): nothing is restored while the new research waits to be taken
  const [v1] = await versions(written.id);
  expect(await as(() => restoreVersion(clientId, v1!.id))).toEqual({ ok: false, error: "The research changed. Take the new research to go on." });
  expect(await versions(written.id)).toHaveLength(1);

  await work();
  expect(claude.requests).toEqual([]);
  expect(await runs(summary.id)).toEqual([{ workflow: "section_write", model: null, cost_microcents: 0, outcome: "stale", error_code: "GR101" }]);
  expect(await runs(plan.id)).toEqual([{ workflow: "plan", model: null, cost_microcents: 0, outcome: "stale", error_code: "GR101" }]);
  expect(await section("Project Summary")).toMatchObject({ current_version_id: null, write_requested_at: null, write_error: "stale" });
  expect(await section("Commercialization Plan")).toMatchObject({ notes_requested_at: null, notes_error: "stale" });
  expect((await jobs(summary.id)).map((j) => [j.kind, j.status, j.last_error_code])).toEqual([["write_section", "failed", "stale"]]);
  expect((await jobs(plan.id)).map((j) => [j.kind, j.status, j.last_error_code])).toEqual([["write_outline", "failed", "stale"]]);
  expect(await told(`grant_section_write:${summary.id}`)).toEqual([{ user_id: staff.id, text: `Section Project Summary was not written. ${RESEARCH_CHANGED}` }]);
  expect((await told(`grant_plan_notes:${nsf.proposalId}`)).map((n) => n.text))
    .toEqual([`Some plan notes for TEST DATA: Advanced Sensing Small Business Research, Phase I were not written. ${RESEARCH_CHANGED}`]);

  // a re-run after the lock ran out finds the request over and makes no call
  const [job] = await jobs(summary.id);
  await writeSection({ id: job!.id, kind: "write_section", payload: job!.payload as Record<string, unknown>, client_id: clientId, attempts: 2 }, { admin, deadline: Date.now() + 35_000 });
  expect([claude.requests.length, (await runs(summary.id)).length]).toEqual([0, 1]);
  // until the new research is taken, model work is refused before anything is queued
  expect(await as(() => requestSectionWrite(clientId, summary.id, "draft"))).toEqual({ ok: false, error: CODE_MESSAGES.GR101 });
  expect(await as(() => requestPlanNotes(clientId, nsf.applicationId, [plan.id]))).toEqual({ ok: false, error: CODE_MESSAGES.GR101 });
  expect(await jobs(summary.id)).toHaveLength(1);
});

it("taking the new research rebases each section with text: a cite whose text changed is removed and its sentence flagged, the rest carries", async () => {
  const written = await section("Project Description");
  const [v1] = await versions(written.id);
  const next = await currentInput();
  expect(await as(() => takeNewResearch(clientId, nsf.applicationId))).toEqual({ ok: true, data: { input_id: next, rebased: 1, refused: [] } });
  expect(await proposalInput()).toBe(next);

  const [, v2, ...more] = await versions(written.id);
  expect(more).toEqual([]);
  expect(v2).toMatchObject({ version_no: 2, action: "rebase", author_kind: "staff", ai_derived: false, input_id: next, parent_version_id: v1!.id });
  expect(v2!.body).toEqual({ paragraphs: [{ sentences: [{ ...WRITTEN.paragraphs[0]!.sentences[0]!, cites: [] }, WRITTEN.paragraphs[0]!.sentences[1]!] }] });
  // the sentence that lost its source is flagged (and, a fact with no source now, cite_missing); item:-1405 carried, its sentence untouched
  expect(v2!.flags).toEqual([
    { sentenceId: 1, rule: "cite_missing", detail: "A fact sentence needs a verified source or a budget line." },
    { sentenceId: 1, rule: "source_changed", detail: "The research changed: fact:-1106 changed." },
  ]);
  expect(ok(await admin.from("grant_section_cites").select("sentence_id, ref_key, input_id").eq("version_id", v2!.id), "read the cites"))
    .toEqual([{ sentence_id: 2, ref_key: "item:-1405", input_id: next }]);
  expect((await section("Project Description")).current_version_id).toBe(v2!.id);
  expect(ok(await admin.from("audit_log").select("action").eq("client_id", clientId).in("action", ["grant_writing.input_move", "grant_section.rebase"]).order("id"),
    "read the audit")).toEqual([{ action: "grant_writing.input_move" }, { action: "grant_section.rebase" }]);
  expect((await told(`grant_writing_input:${nsf.proposalId}`)).map((n) => n.text))
    .toEqual(["The writing for TEST DATA: Advanced Sensing Small Business Research, Phase I now uses new research. Sentences whose source changed are marked."]);
  // ruling T12-b: no key of the plan changed with fact:-1106, so the plan keeps its confirmation and lists nothing
  expect(ok(await admin.from("grant_proposals").select("plan_changed_refs, plan_confirmed_at").eq("id", nsf.proposalId).single(), "read the plan"))
    .toMatchObject({ plan_changed_refs: [], plan_confirmed_at: expect.any(String) });

  // ruling T12-c: a hand save that leaves the flagged sentence as it is keeps its source_changed flag; rewording the sentence takes it away
  const [first, second] = (v2!.body as unknown as SectionBody).paragraphs[0]!.sentences;
  const reworded = { ...second!, text: "The National Science Foundation reviews the Intellectual Merit and the Broader Impacts of the work." };
  const sourceFlags = async () => ((await versions(written.id)).at(-1)!.flags as unknown as { rule: string }[]).filter((f) => f.rule === "source_changed");
  expect(await as(() => saveSection(clientId, written.id, { paragraphs: [{ sentences: [first!, reworded] }] }, v2!.id))).toMatchObject({ ok: true });
  expect(await sourceFlags()).toEqual([{ sentenceId: 1, rule: "source_changed", detail: "The research changed: fact:-1106 changed." }]);
  const v3 = (await versions(written.id)).at(-1)!;
  const rewritten = { ...first!, text: "Quillfeather Robotics LLC designs field sensors for agriculture." };
  expect(await as(() => saveSection(clientId, written.id, { paragraphs: [{ sentences: [rewritten, reworded] }] }, v3.id))).toMatchObject({ ok: true });
  expect(await sourceFlags()).toEqual([]);

  // ruling T12-a: restoring the version written on the first research brings it back on the new one, as the rebase moved it
  expect(await as(() => restoreVersion(clientId, v1!.id))).toMatchObject({ ok: true });
  expect((await versions(written.id)).at(-1)).toMatchObject({ action: "revert", input_id: next, parent_version_id: v1!.id, body: v2!.body, flags: v2!.flags });
  expect(await sourceFlags()).toEqual([{ sentenceId: 1, rule: "source_changed", detail: "The research changed: fact:-1106 changed." }]);

  // the research is current again: a draft is written on it
  const summary = await section("Project Summary");
  expect(await as(() => requestSectionWrite(clientId, summary.id, "draft"))).toMatchObject({ ok: true });
  await work();
  expect(claude.requests).toHaveLength(1);
  expect((await versions(summary.id)).map((v) => [v.action, v.ai_derived, v.input_id])).toEqual([["draft", true, next]]);
});

it("AI-derived text under a funder rule that now bars it is not rebased: the section keeps its text and the action names the gate's code", async () => {
  const written = await section("Project Description");
  const summary = await section("Project Summary");
  const before = await versions(written.id);
  seedNext(null);
  const next = await currentInput();
  setRule("no_substantial_ai");
  try {
    expect(await as(() => takeNewResearch(clientId, nsf.applicationId)))
      .toEqual({ ok: true, data: { input_id: next, rebased: 1, refused: [{ section_id: summary.id, code: "GR043" }] } });
  } finally {
    setRule("allowed");
  }
  expect((await versions(written.id)).map((v) => [v.action, v.input_id === next])).toEqual([...before.map((v) => [v.action, false]), ["rebase", true]]);
  expect(await section("Project Summary")).toMatchObject({ current_version_id: summary.current_version_id });
  expect((await versions(summary.id)).map((v) => [v.action, v.input_id === next])).toEqual([["draft", false]]);
  expect(CODE_MESSAGES.GR043).toBe("This funder does not accept applications written by AI. Strategy, outlines and review are available; drafting sections is not.");

  // taken again once the rule allows it: only the section left behind is rebased
  expect(await as(() => takeNewResearch(clientId, nsf.applicationId))).toEqual({ ok: true, data: { input_id: next, rebased: 1, refused: [] } });
  expect((await versions(summary.id)).map((v) => [v.action, v.ai_derived, v.input_id === next])).toEqual([["draft", true, false], ["rebase", true, true]]);
});

it("a guided edit that puts a sentence before a flagged one keeps its source_changed flag on that sentence, under its new id (review I1)", async () => {
  const written = await section("Project Description");
  const [flagged] = ((await versions(written.id)).at(-1)!.flags as unknown as { sentenceId: number; rule: string }[]).filter((f) => f.rule === "source_changed");
  expect(flagged).toEqual({ sentenceId: 1, rule: "source_changed", detail: "The research changed: fact:-1106 changed." });
  const edit = answerOf("edit-nsf-evidence-rebased");
  expect(edit.recorded).toBe("hand-written");
  claude.reply = reply(edit.answer);
  expect(await as(() => requestSectionWrite(clientId, written.id, "strengthen_evidence"))).toMatchObject({ ok: true });
  await work();
  expect(claude.requests).toHaveLength(1);
  const saved = (await versions(written.id)).at(-1)!;
  expect(saved).toMatchObject({ action: "strengthen_evidence", author_kind: "model" });
  const sentences = (saved.body as unknown as SectionBody).paragraphs[0]!.sentences;
  expect(sentences[1]).toMatchObject({ id: 2, text: "Quillfeather Robotics LLC designs and builds field sensors for agriculture.", cites: [] });
  expect((saved.flags as unknown as { rule: string }[]).filter((f) => f.rule === "source_changed"))
    .toEqual([{ sentenceId: 2, rule: "source_changed", detail: "The research changed: fact:-1106 changed." }]);
});
