import "server-only";
// Grant writer Phase 4 Task 17 (spec §7.1 to §7.3, §13; contract §8.1): the review_proposal job, queued by grant_review_request, one per
// result the round waits for (payload: the round's id and either a published criterion's key or, with no published rubric, a section's
// id). It runs with the service role the worker hands it; the round's own client's rows go through scopedDb, and it reads only that round,
// its proposal and input, the versions the round reviews, the round before's findings and the proposal's current budget lines.
//  1. The round while it is running and this result is still to come; a round that is gone, over, or has this result is done.
//  2. The runs this result already made: one that ended (anything but a failed call to try again) makes no second call (a re-run after
//     the lock ran out); the job fails and its round with it (the job-failed trigger tells the requester).
//  2b. Research that is no longer current, or a round on other research than the proposal's, makes a stale run and no call.
//  3. No AI gate: review runs under every AI scope (spec §7.1). Replacement text is kept only on a full_drafting round.
//  4. The monthly AI limit with this call's most (every character a token, the kind's max_tokens out): over it, a cap_reached run.
//  5. The no_time guard of extract-document.ts, then one call (runAiStructured grant_review: high effort, 150 s, no retry). The model sees
//     only buildReviewInput's input (W4): the round's versions of the sections mapped to the criterion (all of them for a criterion no
//     section maps to; never one with no words, and a criterion whose sections all have none is saved cannot_judge with no call, Task 18),
//     the criterion with its weight or every instruction the section holds, the funder's
//     reviewer guidance for it, the requirements and limits, the cited refs and budget lines, and the round before's findings (Task 16 M3: a code gap finding's quote cut). Never plan
//     notes, prompts, answers, past versions or the brief. Its cost is added with ai_usage_add first, then the run, then the checked result
//     (checkReview) through grant_review_save. A refusal, a cut-off answer, a schema miss or a reason that fails the word rules saves nothing.
//     A failed call is tried again later, unless it was the last try or the second billed call with no answer.
// Logs and codes carry no text.
import { errorDetailOf, type RunErrorDetail } from "@/lib/ai/error-detail";
import { aiCostMicrocents } from "@/lib/ai/prices";
import { aiRun } from "@/lib/ai/run";
import { neverOpened } from "@/lib/ai/statement";
import { AI_MODELS, AiError, type AiUsage, GRANT_WRITER_INPUT_MAX, GRANT_WRITER_MAX_TOKENS, GRANT_WRITER_TIMEOUT_MS, runAiStructured } from "@/lib/ai/step";
import type { Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { capAllows, capCentsOf } from "../research/reserve";
import type { BudgetCategory } from "../writer/budget/lines";
import { type InputRow, inputCurrent } from "../writer/contract/currency";
import { modelView } from "../writer/contract/model-view";
import { parseWriterInput } from "../writer/contract/packet-v1";
import { refsOf } from "../writer/contract/refs";
import { SectionBodySchema } from "../writer/draft/body";
import { buildReviewInput } from "../writer/review/input";
import { sectionsToJudge } from "../writer/review/sections";
import { checkReview, previousFindingsOf, REVIEW_PROMPT_VERSION, REVIEW_SYSTEM, reviewAnswerSchema } from "../writer/review/prompt";
import { weightsOf } from "../writer/review/score";
import { JOB_MAX_ATTEMPTS } from "./backoff";
import { type GrantJobHandler, JobError } from "./queue";
import { GRANT_WORKER_BUDGET_MS } from "./worker";

const TIMEOUT_MS = GRANT_WRITER_TIMEOUT_MS.grant_review;
// as extract-document.ts: after the run's deadline the route has 300 - 35 = 265 s; a call starts only when it can end 10 s before that
const CALL_ROOM_MS = 300_000 - GRANT_WORKER_BUDGET_MS - 10_000;
const BLIND_MAX = 2; // billed calls with no answer per result; the second ends it (extract-document.ts T7-j)
/** The reason of a criterion not judged because every section that answers it has no words yet (no call is made). */
export const NOT_JUDGED_NO_TEXT = "The sections that answer this criterion have no words yet, so it was not judged.";

type Outcome = "ok" | "refused" | "bad_output" | "http_error" | "cap_reached" | "scope_refused" | "stale";
const outcomeOf = (code: string): Exclude<Outcome, "ok"> => (code === "AI_REFUSED" ? "refused" : code === "AI_BAD_OUTPUT" ? "bad_output" : "http_error");
const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);
const id = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 1 ? v : null);

type RunRow = { id: number; outcome: string; error_code: string | null; cost_microcents: number };
type ReviewRow = { workspace_id: number; proposal_id: number; round_no: number; input_id: number; version_ids: number[]; scope: string; status: string };
type SectionRow = { id: number; title: string; criterion_ref_keys: string[]; source_ref_keys: string[] };

export { sectionsToJudge }; // lives in writer/review/sections.ts (pure, usable by scripts)

export const reviewProposal: GrantJobHandler = async (job, { admin, deadline }) => {
  const reviewId = id(job.payload.reviewId);
  const key = job.payload.criterionRefKey;
  const criterionRefKey = typeof key === "string" && /^item:-?\d{1,19}$/.test(key) ? key : null;
  const sectionId = job.payload.sectionId === null ? null : id(job.payload.sectionId);
  if (reviewId === null || job.client_id === null || (criterionRefKey === null) === (sectionId === null) || (key !== null && criterionRefKey === null))
    throw new JobError("bad_payload", false);
  const clientId = job.client_id;
  const db = scopedDb(admin, clientId);

  const { data: found, error: reviewError } = await db.select("grant_reviews", "workspace_id, proposal_id, round_no, input_id, version_ids, scope, status")
    .eq("id", reviewId).maybeSingle();
  if (reviewError) throw dbError("read a review round", reviewError);
  const review = found as ReviewRow | null;
  if (review?.status !== "running") return; // gone, or over (done, or failed by another of its jobs)
  const workspaceId = review.workspace_id;
  const { data: result, error: resultError } = await (criterionRefKey === null
    ? db.select("grant_review_criteria", "level").eq("review_id", reviewId).eq("section_id", sectionId!)
    : db.select("grant_review_criteria", "level").eq("review_id", reviewId).eq("criterion_ref_key", criterionRefKey)).maybeSingle();
  if (resultError) throw dbError("read a review result", resultError);
  if (!result || (result as { level: string | null }).level !== null) return; // not this round's, or saved already

  const { data: proposal, error: proposalError } = await db.select("grant_proposals", "application_id, input_id").eq("id", review.proposal_id).eq("workspace_id", workspaceId).single();
  if (proposalError) throw dbError("read a proposal", proposalError);
  const { application_id: applicationId, input_id: inputId } = proposal as { application_id: number; input_id: number };

  const record = async (usage: AiUsage | null, outcome: Outcome, code: string | null, dropped = 0, detail: RunErrorDetail | null = null): Promise<number> => {
    const { data, error } = await admin.rpc("grant_writing_run_add", {
      p: {
        client_id: clientId, workspace_id: workspaceId, application_id: applicationId, proposal_id: review.proposal_id, review_id: reviewId, section_id: sectionId,
        criterion_ref_key: criterionRefKey, workflow: "review", prompt_version: REVIEW_PROMPT_VERSION, model: usage?.model ?? null,
        input_tokens: usage?.tokens.input ?? 0, output_tokens: usage?.tokens.output ?? 0, cost_microcents: usage?.costMicrocents ?? 0, outcome, error_code: code, error_type: detail?.type ?? null, error_message: detail?.message ?? null, dropped,
      },
    });
    if (error || data === null) throw dbError("record a writing run", error ?? {});
    return data;
  };
  // one result and its findings through grant_review_save (the one service-role call of it); the answer is not kept, so trying again could
  // not save it: the job fails, and its round with it. Delta review M3: research that changed since the check below (the save's GR101) ends
  // the round stale, as that check does
  const save = async (p: Record<string, unknown>) => {
    const { error } = await admin.rpc("grant_review_save", { p_review_id: reviewId, p: p as unknown as Json });
    if (error) throw new JobError(error.code === "GR101" ? "stale" : (error.code ?? "not_saved"), false);
  };
  const spend = async (usage: AiUsage | null) => {
    if (!usage || usage.costMicrocents <= 0) return;
    const { error } = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
    if (error) console.error("review cost not counted", { jobId: job.id, code: error.code });
  };

  // what this result already ran: an ended run makes no second call. Delta review M7 (as FW-f M1): under any prompt version, so a round open
  // across a deploy keeps its runs and its count of billed calls with no answer
  const made = db.select("grant_writing_runs", "id, outcome, error_code, cost_microcents").eq("workspace_id", workspaceId).eq("review_id", reviewId)
    .eq("workflow", "review");
  const { data: ran, error: runsError } = await (criterionRefKey === null ? made.eq("section_id", sectionId!) : made.eq("criterion_ref_key", criterionRefKey)).order("id");
  if (runsError) throw dbError("read a review's runs", runsError);
  const runs = (ran ?? []) as RunRow[];
  if (runs.some((r) => r.outcome !== "http_error")) throw new JobError("not_saved", false);
  const blindBefore = runs.filter((r) => r.error_code === "AI_NO_ANSWER" && r.cost_microcents > 0).length;

  // spec §10.6: research that changed since is never paid for
  const { data: inputRow, error: inputError } = await db.select("grant_writer_inputs", "id, application_id, packet, origin, superseded_at").eq("id", inputId).eq("workspace_id", workspaceId).single();
  if (inputError) throw dbError("read a writer input", inputError);
  if (!(await inputCurrent(db, inputRow as InputRow)) || review.input_id !== inputId) {
    await record(null, "stale", "GR101");
    throw new JobError("stale", false);
  }
  const parsed = parseWriterInput((inputRow as { packet: unknown }).packet);
  if (!parsed.ok) throw new JobError("GR100", false);
  const packet = parsed.input.packet;

  // the round's versions of the proposal's sections, in the plan's order
  const { data: sectionRows, error: sectionsError } = await db.select("grant_proposal_sections", "id, title, criterion_ref_keys, source_ref_keys")
    .eq("proposal_id", review.proposal_id).eq("workspace_id", workspaceId).order("position").order("id");
  if (sectionsError) throw dbError("read the sections", sectionsError);
  const { data: versionRows, error: versionsError } = await db.select("grant_section_versions", "section_id, body").in("id", review.version_ids).eq("workspace_id", workspaceId);
  if (versionsError) throw dbError("read the reviewed text", versionsError);
  const bodies = new Map(((versionRows ?? []) as { section_id: number; body: unknown }[]).flatMap((v) => {
    const body = SectionBodySchema.safeParse(v.body);
    // fix round 1 (M5): a version with no words (started over by hand) is not reviewed; the compliance pass lists it if it is required
    return body.success && body.data.paragraphs.length > 0 ? [[v.section_id, body.data] as const] : [];
  }));
  const all = (sectionRows ?? []) as SectionRow[];
  const reviewed = all.flatMap((s) => (bodies.has(s.id) ? [{ ...s, body: bodies.get(s.id)! }] : []));
  const chosen = sectionsToJudge(all, reviewed, criterionRefKey, sectionId);

  const criterion = criterionRefKey === null || !packet.rubric.published ? null : (packet.rubric.criteria.find((c) => `item:${c.id}` === criterionRefKey) ?? null);
  if (criterionRefKey !== null && criterion === null) throw new JobError("bad_payload", false);
  const weight = criterionRefKey === null ? null : (weightsOf(packet.rubric)?.find((w) => w.refKey === criterionRefKey)?.weightPoints ?? null);

  if (chosen === "not_judged") {
    const runId = await record(null, "ok", "no_text"); // grant_review_save takes a result only with its ok run; this one made no call
    await save({ criterionRefKey, sectionId: null, weightPoints: weight, level: "cannot_judge", reason: NOT_JUDGED_NO_TEXT, runId, findings: [] });
    return;
  }
  const given = chosen;
  if (given.length === 0) throw new JobError("no_text", false);
  // fix round 1 (M9): with no rubric, every instruction the section holds, so a section written to several is judged against each
  const instructions = criterionRefKey !== null ? [] : packet.requirements.instructions.filter((i) => given[0]!.source_ref_keys.includes(`item:${i.id}`));

  // ruling T14-a / Task 16 M2: the proposal's current budget lines a sentence may cite
  const { data: current, error: budgetError } = await db.select("grant_budgets", "id").eq("proposal_id", review.proposal_id).eq("workspace_id", workspaceId).eq("current", true).maybeSingle();
  if (budgetError) throw dbError("read the budget", budgetError);
  const { data: lineRows, error: linesError } = current === null ? { data: [], error: null }
    : await db.select("grant_budget_lines", "id, category, period, amount_cents, description").eq("budget_id", (current as { id: number }).id).eq("workspace_id", workspaceId);
  if (linesError) throw dbError("read the budget's lines", linesError);
  const budgetLines = ((lineRows ?? []) as { id: number; category: BudgetCategory; period: number; amount_cents: number | null; description: string }[])
    .map((l) => ({ id: l.id, category: l.category, period: l.period, amountCents: l.amount_cents, description: l.description }));

  // the round before's findings for what this job judges (its criterion's, or its section's) and the code findings on what it is given
  const { data: before, error: beforeError } = await db.select("grant_reviews", "id").eq("proposal_id", review.proposal_id).eq("workspace_id", workspaceId)
    .eq("round_no", review.round_no - 1).maybeSingle();
  if (beforeError) throw dbError("read the round before", beforeError);
  const { data: earlier, error: earlierError } = before === null ? { data: [], error: null }
    : await db.select("grant_review_findings", "origin, kind, criterion_ref_key, section_id, text, status").eq("review_id", (before as { id: number }).id)
      .eq("workspace_id", workspaceId).order("id");
  if (earlierError) throw dbError("read the round before's findings", earlierError);
  const givenIds = new Set(given.map((s) => s.id));
  const previous = ((earlier ?? []) as { origin: string; kind: string; criterion_ref_key: string | null; section_id: number | null; text: string; status: string }[])
    .filter((f) => (f.origin === "code" ? f.section_id === null || givenIds.has(f.section_id)
      : criterionRefKey === null ? f.criterion_ref_key === null && f.section_id === sectionId : f.criterion_ref_key === criterionRefKey))
    .map((f) => ({ origin: f.origin, kind: f.kind, sectionId: f.section_id, text: f.text, status: f.status }));

  const suggestions = review.scope === "full_drafting";
  const input = buildReviewInput({
    criterion,
    instructions,
    sections: given.map((s, i) => ({ id: i + 1, title: s.title, body: s.body })), // numbered from 1, no record id
    refs: refsOf(modelView(parsed.input)), // ruling M-k
    guidance: criterion === null ? packet.funder.reviewerGuidance.filter((g) => g.value === null)
      : packet.funder.reviewerGuidance.filter((g) => g.value === null || g.value.criterion_item_id === criterion.id),
    requirements: packet.requirements.submission,
    previousFindings: previousFindingsOf(previous, new Map(reviewed.map((s) => [s.id, s.title]))),
    budgetLines,
    suggestions,
  });
  // Task FW-f: an input larger than the model can take is never sent (GRANT_WRITER_INPUT_MAX; the API would refuse it for its size)
  if (input.length > GRANT_WRITER_INPUT_MAX.grant_review) throw new JobError("input_too_large", false);

  // the month's AI limit with this call's most; a call with no answer is billed at the same most
  const tokens = { input: REVIEW_SYSTEM.length + input.length, output: GRANT_WRITER_MAX_TOKENS.grant_review };
  const most: AiUsage = { model: AI_MODELS.grant_review, tokens, costMicrocents: aiCostMicrocents(AI_MODELS.grant_review, tokens) };
  const { data: facts, error: factsError } = await db.rpc("ai_step_facts", {});
  if (factsError) throw dbError("read the AI limit", factsError);
  // final merge: a null cap is none (our own agency's clients, EN970), as Phase 3's jobs read it
  const limit = facts as { used_microcents?: number; cap_cents?: number | null } | null;
  if (!capAllows(limit?.used_microcents ?? 0, capCentsOf(limit), most.costMicrocents)) {
    await record(null, "cap_reached", "cap_reached");
    throw new JobError("cap_reached", false);
  }
  // the call starts only when it can end inside the route's time
  if (Date.now() + TIMEOUT_MS > deadline + CALL_ROOM_MS) throw new JobError("no_time", true);

  let answered;
  try {
    // the customer's facts are a funding client's input, so the grant strip takes people's and bank numbers out first (funding)
    answered = await runAiStructured({ kind: "grant_review", system: REVIEW_SYSTEM, input, schema: reviewAnswerSchema, effort: "high", timeoutMs: TIMEOUT_MS, funding: true, run: aiRun(db, "grant_review") });
  } catch (caught) {
    if (!(caught instanceof AiError)) throw caught;
    const blind = caught.code === "AI_NO_ANSWER" && !neverOpened(caught.cause);
    const usage = blind ? most : caught.usage;
    await spend(usage);
    await record(usage, outcomeOf(caught.code), caught.code, 0, errorDetailOf(caught.cause, [REVIEW_SYSTEM, input]));
    if (caught.retryable && job.attempts <= JOB_MAX_ATTEMPTS && blindBefore + (blind ? 1 : 0) < BLIND_MAX) throw new JobError(caught.code, true, caught.retryAfterMs);
    throw new JobError(caught.code, false);
  }
  const usage: AiUsage = { model: answered.model, tokens: answered.tokens, costMicrocents: answered.costMicrocents };
  await spend(usage); // the cost first, before the run or the result

  const keys = new Set([...refsOf(parsed.input).map((r) => r.key), ...budgetLines.map((l) => `budget:${l.id}`)]);
  const checked = checkReview(answered.output, { sections: given.map((s) => ({ id: s.id, body: s.body })), keys, suggestions });
  if (checked.reason === null) {
    await record(usage, "bad_output", "reason_refused", checked.dropped);
    throw new JobError("reason_refused", false);
  }
  const runId = await record(usage, "ok", null, checked.dropped);
  await save({ criterionRefKey, sectionId, weightPoints: weight, level: answered.output.level, reason: checked.reason, runId, findings: checked.findings });
};
