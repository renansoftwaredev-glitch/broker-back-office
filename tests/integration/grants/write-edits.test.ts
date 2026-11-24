// Grant writer Phase 4 Task 11 (spec §11) against the local Supabase and the Claude mock (ANTHROPIC_BASE_URL and a test-only key: no test
// reaches the real model or spends money): the guided edits and requests for missing information. The nsf-rubric-full and
// nih-review-only fixtures are seeded into a funding client of their own and their plans built through the actions as assigned staff (the
// nsf plan confirmed there, nih's as the database owner); beforeAll writes an approved program-level AI rule for each fixture grant as the database owner (allowed for nsf,
// no_substantial_ai for nih; Phase 3's seeds write none, ruling T15-g) and drafts the nsf Project Description with write-nsf-draft.json;
// afterAll removes the rules. The edits answer with tests/fixtures/grants/writer/model/edit-nsf-*.json (hand-written to the schemas).
// The tests run in order: each edit starts from the version the test before it left.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { newBudget, saveBudgetLine } from "@/lib/actions/grant-budget";
import { buildPlan, confirmPlan, requestMissingInformation, requestSectionWrite, saveSection } from "@/lib/actions/grant-writing";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { writeSection } from "@/lib/grants/jobs/write-section";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "../db";
import { type AnthropicMock, startAnthropicMock } from "../mocks/anthropic";

const admin = localAdmin();
const answerOf = (name: string) => {
  const file = JSON.parse(readFileSync(`tests/fixtures/grants/writer/model/${name}.json`, "utf8")) as { recorded: string; answer: Record<string, unknown> };
  expect(file.recorded).toBe("hand-written");
  return file.answer;
};
const USAGE = { input_tokens: 6_000, output_tokens: 2_000 };
const QUOTE = "Applicants may use software tools to prepare any part of this application.";
const UNCHANGED = "Section Project Description: This edit changed or added a fact, so it was not saved. Your text is unchanged.";
let fx: Fixture;
let claude: AnthropicMock;
let staff: Member;
let clientId = 0;
const nsf = { applicationId: 0, opportunityId: 0, proposalId: 0 };
const nih = { applicationId: 0, opportunityId: 0, proposalId: 0 };

const reply = (answer: Record<string, unknown>) => (body: Record<string, unknown>) => ({
  status: 200,
  body: { id: "msg_edit", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(answer) }], stop_reason: "end_turn", stop_sequence: null, usage: USAGE },
});
const work = () => runGrantWorker({ admin, handlers: { write_section: writeSection } });
const section = async (proposalId: number, title: string) =>
  ok(await admin.from("grant_proposal_sections").select("id, current_version_id, write_requested_at, write_error, write_error_reason").eq("proposal_id", proposalId)
    .eq("title", title).single(), `read the section ${title}`);
const versions = async (sectionId: number) =>
  ok(await admin.from("grant_section_versions").select("id, version_no, action, author_kind, ai_derived, run_id, parent_version_id, dropped, body, flags")
    .eq("section_id", sectionId).order("version_no"), "read the versions");
const runs = async (sectionId: number) =>
  ok(await admin.from("grant_writing_runs").select("id, workflow, prompt_version, outcome, error_code, dropped").eq("section_id", sectionId).order("id"), "read the runs");
const jobs = async (sectionId: number) =>
  ok(await admin.from("grant_jobs").select("id, status, last_error_code, payload").eq("kind", "write_section").eq("payload->>sectionId", String(sectionId)).order("id"), "read the jobs");
const budgetCites = async (versionId: number) =>
  ok(await admin.from("grant_section_cites").select("sentence_id, budget_line_id").eq("version_id", versionId).not("budget_line_id", "is", null), "read the budget cites");
const cites = async (versionId: number) =>
  ok(await admin.from("grant_section_cites").select("ref_key").eq("version_id", versionId), "read the cites").map((c) => c.ref_key).sort();
const told = async (sectionId: number) =>
  ok(await admin.from("notifications").select("text").eq("client_id", clientId).like("engine_key", `grant_section_write:${sectionId}:%`), "read the notices").map((n) => n.text);
const ask = async (sectionId: number, action: Parameters<typeof requestSectionWrite>[2]) => {
  session.client = staff.client;
  return requestSectionWrite(clientId, sectionId, action);
};
const sentText = () => JSON.parse(claude.bodies.at(-1)!) as { system: string; messages: { content: string }[] };

// an approved program-level rule of the client's own agency for a fixture grant, citing a notice of that grant with stored text
const writeRule = (opportunityId: number, rule: string, tag: string) =>
  superuserExec(`do $$
declare v_item bigint; v_version bigint; v_section bigint;
begin
  insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label,
                                            data_origin, retrieved_from)
  values (${fx.agencyId}, 'program', ${opportunityId}, 'notice', 'Edit test AI notice ${tag}', 'https://www.example.org/edit-test/${tag}',
          'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'tests') returning id into v_item;
  insert into public.grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (v_item, ${fx.agencyId}, repeat('e', 64), 'read', true, '{0}', 'tests', 'live') returning id into v_version;
  insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  values (v_version, v_item, ${fx.agencyId}, 1, 'Use of AI', 0, 80, repeat('f', 64), '${QUOTE}') returning id into v_section;
  update public.grant_knowledge_items set current_version_id = v_version where id = v_item;
  insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, approved_at)
  values (${opportunityId}, ${fx.agencyId}, '${rule}', v_item, v_section, '${QUOTE}', 'https://www.example.org/edit-test/${tag}', now());
end $$`);

beforeAll(async () => {
  claude = await startAnthropicMock({ keepBodies: true });
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-a-real-one");
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant edits ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/seed-grant-writer.ts", "--client", String(clientId)], { encoding: "utf8", stdio: "pipe", timeout: 240_000 });
  staff = await fx.member("staff", [clientId]);
  for (const [app, name] of [[nsf, "nsf-rubric-full"], [nih, "nih-review-only"]] as const) {
    const row = ok(await admin.from("grant_applications").select("id, workspace_id, opportunity_id, grant_opportunities!inner(source_id)").eq("client_id", clientId)
      .eq("grant_opportunities.source_id", `fixture-writer-${name}`).single(), `read the ${name} application`);
    app.applicationId = row.id;
    app.opportunityId = row.opportunity_id;
    superuserExec(`insert into public.grant_workspace_staff (client_id, workspace_id, user_id) values (${clientId}, ${row.workspace_id}, '${staff.id}')`);
    app.proposalId = ok(await staff.client.rpc("grant_writing_start", { p_application_id: row.id }), `start the ${name} writing`);
    session.client = staff.client;
    expect(await buildPlan(clientId, row.id)).toMatchObject({ ok: true });
  }
  expect(await confirmPlan(clientId, nsf.applicationId)).toMatchObject({ ok: true });
  // nih's plan leaves a criterion to place by hand; confirmed as the database owner, so a hand-written section can be saved
  superuserExec(`update public.grant_proposals set plan_confirmed_at = now(), plan_confirmed_by = '${staff.id}', plan_hash = private.grant_plan_hash(id) where id = ${nih.proposalId}`);
  writeRule(nsf.opportunityId, "allowed", "nsf");
  writeRule(nih.opportunityId, "no_substantial_ai", "nih");
  // the nsf Project Description's draft, as Task 10 writes it
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
  claude.reply = reply(answerOf("write-nsf-draft"));
  const target = await section(nsf.proposalId, "Project Description");
  expect(await ask(target.id, "draft")).toMatchObject({ ok: true });
  expect(await work()).toEqual({ processed: 1 });
  expect(await versions(target.id)).toHaveLength(1);
}, 300_000);
afterAll(async () => {
  if (fx) {
    superuserExec(`do $$ begin
  delete from public.grant_ai_use_rules where owner_agency_id = ${fx.agencyId};
  update public.grant_knowledge_items set current_version_id = null where owner_agency_id = ${fx.agencyId} and title like 'Edit test AI notice %';
  delete from public.grant_knowledge_items where owner_agency_id = ${fx.agencyId} and title like 'Edit test AI notice %';
end $$`);
    await fx.cleanup();
  }
  vi.unstubAllEnvs();
  await claude?.close();
});
beforeEach(async () => {
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-a-real-one");
  claude.requests.length = 0;
  claude.bodies.length = 0;
  superuserExec(`update public.ai_usage set cost_microcents = 0 where client_id = ${clientId}`);
  // jobs another test or run left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
  superuserExec(`delete from public.notifications where client_id = ${clientId} and engine_key like 'grant_section_write:%'`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("a good strengthen answer saves a version on top of the draft with its new cite: one section_edit run, the requester told", async () => {
  const target = await section(nsf.proposalId, "Project Description");
  claude.reply = reply(answerOf("edit-nsf-evidence"));
  expect(await ask(target.id, "strengthen_evidence")).toEqual({ ok: true, data: { section_id: target.id } });
  expect(await work()).toEqual({ processed: 1 });

  expect(claude.requests).toEqual([{ model: "claude-opus-5-5" }]);
  const sent = sentText();
  expect(sent.system).toMatch(/Keep every sentence of the current version word for word/);
  expect(sent.messages[0]!.content).toContain("draft"); // the current version goes in with the request
  const [draft, edit] = await versions(target.id);
  const run = (await runs(target.id)).at(-1)!;
  expect(run).toMatchObject({ workflow: "section_edit", prompt_version: "evidence-3", outcome: "ok", error_code: null, dropped: 0 });
  expect(edit).toMatchObject({ version_no: 2, action: "strengthen_evidence", author_kind: "model", ai_derived: true, run_id: run.id, parent_version_id: draft!.id, dropped: 0 });
  expect(await cites(edit!.id)).toEqual([...await cites(draft!.id), "fact:-1105"].sort());
  expect(await section(nsf.proposalId, "Project Description")).toMatchObject({ current_version_id: edit!.id, write_requested_at: null, write_error: null });
  expect(await told(target.id)).toEqual(["Section Project Description is ready to review."]);
});

it("a clarity answer that changes a number saves no version and ends edit_refused with its reason, and the requester is told the text is unchanged", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const target = await section(nsf.proposalId, "Project Description");
  const before = await versions(target.id);
  claude.reply = reply(answerOf("edit-nsf-clarity"));
  expect(await ask(target.id, "improve_clarity")).toMatchObject({ ok: true });
  await work();

  expect(claude.requests.length).toBe(1);
  expect(sentText().system).toMatch(/about, approximately, up to, at least, nearly, over, under, more than, less than/);
  expect(await versions(target.id)).toEqual(before);
  // the check dropped the sentence with twelve (claim:-1507 says twenty), so the old plan sentence has nothing left to have become
  // (ruling T11-f: sentence_lost)
  expect((await runs(target.id)).at(-1)).toMatchObject({ workflow: "section_edit", prompt_version: "clarity-4", outcome: "bad_output", error_code: "sentence_lost", dropped: 1 });
  // ruling T11-c: the run stays bad_output; the section says edit_refused and why, for the editor
  expect(await section(nsf.proposalId, "Project Description"))
    .toMatchObject({ current_version_id: target.current_version_id, write_requested_at: null, write_error: "edit_refused", write_error_reason: "sentence_lost" });
  expect(await told(target.id)).toEqual([UNCHANGED]);
  const [job] = (await jobs(target.id)).slice(-1);
  expect([job!.status, job!.last_error_code]).toEqual(["failed", "sentence_lost"]);

  // a re-run after the lock ran out finds the edit's run ended and makes no second call
  await writeSection({ id: job!.id, kind: "write_section", payload: job!.payload as Record<string, unknown>, client_id: clientId, attempts: 2 }, { admin, deadline: Date.now() + 35_000 });
  expect([claude.requests.length, (await versions(target.id)).length]).toEqual([1, before.length]);
});

it("an align answer that maps every criterion to a paragraph, keeping every fact and adding a cited one, saves a version", async () => {
  const target = await section(nsf.proposalId, "Project Description");
  claude.reply = reply(answerOf("edit-nsf-align"));
  expect(await ask(target.id, "align_criteria")).toMatchObject({ ok: true });
  await work();
  expect(sentText().system).toMatch(/In answers, give each paragraph/);
  expect((await runs(target.id)).at(-1)).toMatchObject({ workflow: "section_edit", prompt_version: "align-4", outcome: "ok", dropped: 0 });
  const edit = (await versions(target.id)).at(-1)!;
  expect(edit).toMatchObject({ action: "align_criteria", parent_version_id: target.current_version_id });
  expect((edit.body as { paragraphs: unknown[] }).paragraphs).toHaveLength(2);
  expect(await cites(edit.id)).toContain("fact:-1107"); // ruling T11-a: a sentence the check passed, from a source the section did not cite
});

it("an align answer that leaves a criterion unanswered saves nothing and says so (rulings T11-b, T11-c)", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const target = await section(nsf.proposalId, "Project Description");
  const before = await versions(target.id);
  claude.reply = reply({ ...answerOf("edit-nsf-align"), answers: [{ paragraph: 1, criterionRefKeys: ["item:-1408"] }] });
  expect(await ask(target.id, "align_criteria")).toMatchObject({ ok: true });
  await work();
  expect(await versions(target.id)).toEqual(before);
  expect((await runs(target.id)).at(-1)).toMatchObject({ outcome: "bad_output", error_code: "criterion_unanswered" });
  expect(await section(nsf.proposalId, "Project Description")).toMatchObject({ write_error: "edit_refused", write_error_reason: "criterion_unanswered" });
  expect(await told(target.id)).toEqual(["Section Project Description: This edit left a criterion unanswered, so it was not saved. Your text is unchanged."]);
});

// final merge fix round 1 (ruling M-f): the model reads the staff's text through the grant strip, which folds its dashes and hides its phone number
it("a strengthen answer that copies the text as it was shown, its hidden sentence left out, saves the staff's own text and the new sentence", async () => {
  const target = await section(nsf.proposalId, "Project Summary");
  session.client = staff.client;
  const [lead, phone] = ["This part \u2014 the summary \u2014 describes the work.", "The line 217-555-0199 is open all week."];
  const sentence = (id: number, text: string) => ({ id, text, kind: "framing" as const, cites: [] });
  expect(await saveSection(clientId, target.id, { paragraphs: [{ sentences: [sentence(1, lead!), sentence(2, phone!)] }] }, null)).toMatchObject({ ok: true });
  const staffVersion = (await versions(target.id)).at(-1)!;
  expect(staffVersion.flags).not.toEqual([]); // a framing sentence with digits is flagged

  const fact = "Quillfeather Robotics LLC designs and builds field sensors for agriculture.";
  claude.reply = reply({ paragraphs: [{ sentences: [
    { text: lead!.replaceAll("\u2014", "-"), kind: "framing", cites: [], gap: null }, { text: fact, kind: "fact", cites: ["fact:-1106"], gap: null },
  ] }] });
  expect(await ask(target.id, "strengthen_evidence")).toMatchObject({ ok: true });
  await work();
  const sent = sentText().messages[0]!.content;
  expect(sent).toContain("This part - the summary - describes the work.");
  expect(sent).not.toContain("555-0199");
  expect((await runs(target.id)).at(-1)).toMatchObject({ outcome: "ok", error_code: null, dropped: 0 });
  const edit = (await versions(target.id)).at(-1)!;
  expect(edit).toMatchObject({ action: "strengthen_evidence", author_kind: "model", parent_version_id: staffVersion.id, dropped: 0, flags: (staffVersion.flags as { sentenceId: number }[]).map((f) => ({ ...f, sentenceId: expect.any(Number) })) });
  expect((edit.body as { paragraphs: { sentences: { text: string }[] }[] }).paragraphs.map((p) => p.sentences.map((x) => x.text))).toEqual([[lead, phone, fact]]);
});

// final merge fix round 2 (R-M2): with every sentence hidden, the stored text alone passed the edit and was saved as a model version
it("an answer with no sentence on a section whose every sentence is hidden ends bad_output and saves nothing", async () => {
  const target = await section(nsf.proposalId, "Project Summary");
  session.client = staff.client;
  const body = { paragraphs: [{ sentences: [{ id: 1, text: "The line 217-555-0199 is open all week.", kind: "framing" as const, cites: [] }] }] };
  expect(await saveSection(clientId, target.id, body, (await versions(target.id)).at(-1)!.id)).toMatchObject({ ok: true });
  const before = await versions(target.id);
  claude.reply = reply({ paragraphs: [] });
  expect(await ask(target.id, "improve_clarity")).toMatchObject({ ok: true });
  await work();
  expect(await versions(target.id)).toEqual(before);
  expect((await runs(target.id)).at(-1)).toMatchObject({ outcome: "bad_output", error_code: "no_sentence" });
});

it("every edit under the review-only rule (nih-review-only) is refused GR043 before anything is queued, and no call is made", async () => {
  const target = await section(nih.proposalId, "Specific Aims");
  session.client = staff.client;
  // hand-written text may be saved under the rule
  expect(await saveSection(clientId, target.id, { paragraphs: [{ sentences: [{ id: 1, text: "This section sets out the aims.", kind: "framing", cites: [] }] }] }, null))
    .toMatchObject({ ok: true });
  for (const action of ["improve_clarity", "strengthen_evidence", "align_criteria"] as const) expect(await ask(target.id, action)).toEqual({ ok: false, error: CODE_MESSAGES.GR043 });
  expect(await jobs(target.id)).toEqual([]);
  expect(await work()).toEqual({ processed: 0 });
  expect(claude.requests).toEqual([]);
});

it("requesting missing information saves a gap sentence after the cursor's sentence and opens its request", async () => {
  const target = await section(nsf.proposalId, "Project Description");
  session.client = staff.client;
  const need = { other: "the farms that host the field tests" };
  expect(await requestMissingInformation(clientId, target.id, need, "Which farms host the field tests?", 999))
    .toEqual({ ok: false, error: "This section changed while you were editing. Open it again." });
  const [current] = (await versions(target.id)).slice(-1);
  const firstId = (current!.body as { paragraphs: { sentences: { id: number }[] }[] }).paragraphs[0]!.sentences[0]!.id;
  const saved = await requestMissingInformation(clientId, target.id, need, "Which farms host the field tests?", firstId);
  expect(saved).toMatchObject({ ok: true });

  const added = (await versions(target.id)).at(-1)!;
  expect(added).toMatchObject({ action: "manual_edit", author_kind: "staff", ai_derived: true, parent_version_id: current!.id });
  const sentences = (added.body as { paragraphs: { sentences: { id: number; text: string; kind: string; gap?: unknown }[] }[] }).paragraphs[0]!.sentences;
  expect(sentences[1]).toEqual({ id: expect.any(Number), text: "Information needed: Which farms host the field tests?", kind: "gap", cites: [], gap: need });
  expect(ok(await admin.from("grant_writer_requests").select("needed_other, question, status, created_by").eq("section_id", target.id).eq("needed_other", need.other), "read the request"))
    .toEqual([{ needed_other: need.other, question: "Information needed: Which farms host the field tests?", status: "open", created_by: staff.id }]);
  expect(await requestMissingInformation(clientId, target.id, { other: "x", factKey: "employees" }, "Who?")).toMatchObject({ ok: false });
});

it("a flagged staff sentence an edit repeats word for word is kept with its flag, not dropped (ruling T11-d)", async () => {
  type Stored = { paragraphs: { sentences: { id: number; text: string; kind: "fact" | "plan" | "framing" | "gap"; cites: string[]; gap?: Record<string, string> }[] }[] };
  const target = await section(nsf.proposalId, "Project Description");
  const current = (await versions(target.id)).at(-1)!;
  const body = current.body as Stored;
  // staff add a sentence its cite does not hold (fact:-1105 says 14): kept and flagged
  const untraced = { id: 1_000, text: "Quillfeather Robotics LLC has 41 employees.", kind: "fact" as const, cites: ["fact:-1105"] };
  session.client = staff.client;
  expect(await saveSection(clientId, target.id, { paragraphs: [...body.paragraphs, { sentences: [untraced] }] }, current.id)).toMatchObject({ ok: true });
  const flagged = (await versions(target.id)).at(-1)!;
  expect(flagged.flags).toContainEqual(expect.objectContaining({ sentenceId: 1_000, rule: "number_untraced" }));

  // a clarity answer that rewords one framing sentence and repeats every other sentence, the flagged one included
  const answer = {
    paragraphs: (flagged.body as Stored).paragraphs.map((p) => ({
      sentences: p.sentences.map((s) => ({
        text: s.text === "This section describes the proposed work and why it matters." ? "This section sets out the proposed work and why it matters." : s.text,
        kind: s.kind, cites: s.cites, gap: s.gap ? { factKey: s.gap.factKey ?? null, docKind: s.gap.docKind ?? null, other: s.gap.other ?? null } : null,
      })),
    })),
  };
  claude.reply = reply(answer);
  expect(await ask(target.id, "improve_clarity")).toMatchObject({ ok: true });
  await work();
  const edit = (await versions(target.id)).at(-1)!;
  expect(edit).toMatchObject({ action: "improve_clarity", author_kind: "model", parent_version_id: flagged.id, dropped: 0 });
  const kept = (edit.body as Stored).paragraphs.flatMap((p) => p.sentences);
  expect(kept.map((s) => s.text)).toContain("This section sets out the proposed work and why it matters.");
  const again = kept.find((s) => s.text === untraced.text)!;
  expect(edit.flags).toContainEqual(expect.objectContaining({ sentenceId: again.id, rule: "number_untraced" }));
  expect(await section(nsf.proposalId, "Project Description")).toMatchObject({ current_version_id: edit.id, write_error: null, write_error_reason: null });
});

// Task 14 fix round 1 (ruling T14-a): a sentence may cite a line of the proposal's current budget. A staff save keeps it unflagged and
// stores the cite; a clarity edit that rewords it keeps it, because the job's model check reads the same budget (not sentence_lost).
it("a staff sentence citing a budget line is saved with its cite and survives a clarity edit (ruling T14-a)", async () => {
  type Stored = { paragraphs: { sentences: { id: number; text: string; kind: "fact" | "plan" | "framing" | "gap"; cites: string[]; gap?: Record<string, string> }[] }[] };
  const target = await section(nsf.proposalId, "Project Description");
  session.client = staff.client;
  const budget = await newBudget(clientId, nsf.applicationId, 1);
  if (!budget.ok) throw new Error(budget.error);
  const saved = await saveBudgetLine(clientId, budget.data.budget_id, {
    period: 1, category: "personnel", description: "Outreach staff", quantityHundredths: 100, unitCostCents: 5_000_000, fundingSource: "request",
    basisKind: "staff_entry", basisRefKey: null, indirectBaseCategories: null, indirectRateBp: null, justification: null,
  });
  if (!saved.ok) throw new Error(saved.error);
  const lineId = saved.data.line_id;
  const current = (await versions(target.id)).at(-1)!;
  const request = { id: 2_000, text: "We request $50,000 for the outreach staff.", kind: "fact" as const, cites: [`budget:${lineId}`] };
  expect(await saveSection(clientId, target.id, { paragraphs: [...(current.body as Stored).paragraphs, { sentences: [request] }] }, current.id)).toMatchObject({ ok: true });
  const staffVersion = (await versions(target.id)).at(-1)!;
  expect((staffVersion.flags as { sentenceId: number }[]).filter((f) => f.sentenceId === request.id)).toEqual([]);
  expect(await budgetCites(staffVersion.id)).toEqual([{ sentence_id: request.id, budget_line_id: lineId }]);

  // a clarity answer that drops one article from the budget sentence and repeats every other sentence
  const answer = {
    paragraphs: (staffVersion.body as Stored).paragraphs.map((p) => ({
      sentences: p.sentences.map((s) => ({
        text: s.id === request.id ? "We request $50,000 for outreach staff." : s.text,
        kind: s.kind, cites: s.cites, gap: s.gap ? { factKey: s.gap.factKey ?? null, docKind: s.gap.docKind ?? null, other: s.gap.other ?? null } : null,
      })),
    })),
  };
  claude.reply = reply(answer);
  expect(await ask(target.id, "improve_clarity")).toMatchObject({ ok: true });
  await work();
  const edit = (await versions(target.id)).at(-1)!;
  expect(edit).toMatchObject({ action: "improve_clarity", author_kind: "model", parent_version_id: staffVersion.id, dropped: 0 });
  expect(await section(nsf.proposalId, "Project Description")).toMatchObject({ current_version_id: edit.id, write_error: null, write_error_reason: null });
  const reworded = (edit.body as Stored).paragraphs.flatMap((p) => p.sentences).find((s) => s.text === "We request $50,000 for outreach staff.")!;
  expect(await budgetCites(edit.id)).toEqual([{ sentence_id: reworded.id, budget_line_id: lineId }]);
});
