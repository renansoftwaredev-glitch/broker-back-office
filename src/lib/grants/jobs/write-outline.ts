import "server-only";
// Grant writer Phase 4 Task 6 (spec §7.1 to §7.3, §9.2): the write_outline job, queued by grant_plan_notes_request, one per section
// (payload: its proposal's and section's ids). It runs with the service role the worker hands it; the section's own client's rows go
// through scopedDb, and it reads only that section, its proposal and the proposal's input row. The plan is allowed under every AI rule
// (P3 §8.4), so there is no gate call.
//  1. The section while its request is open (notes_requested_at); a section that is gone or has no open request is done.
//  2. The runs this request already made: one that ended (anything but a failed call to try again) makes no second call, and ends the
//     request with that run (a re-run after the lock ran out).
//  2b. Task 12 (spec §10.6): research that is no longer current (inputCurrent) makes a stale run and no call, and ends the request with it.
//  3. The monthly AI limit with this call's most (every character a token, the kind's max_tokens out): over it, a cap_reached run.
//  4. The no_time guard of extract-document.ts, then one call (runAiStructured grant_outline: high effort, 150 s, no retry); its cost
//     added with ai_usage_add first, then the run, then the checked notes (checkNotes) through grant_plan_notes_save. A refusal, a cut-off
//     answer or a schema miss saves no notes; a failed call is tried again later, unless it was the last try or the second billed call
//     with no answer, which end the request without notes. Research that changed while the call ran is refused at the save (GR101; delta
//     review M3): a stale run then ends the request.
// grant_plan_notes_save tells the person who asked once their last section has ended. Logs and codes carry no text.
import { errorDetailOf, type RunErrorDetail } from "@/lib/ai/error-detail";
import { aiCostMicrocents } from "@/lib/ai/prices";
import { aiRun } from "@/lib/ai/run";
import { neverOpened } from "@/lib/ai/statement";
import { AI_MODELS, AiError, type AiUsage, GRANT_WRITER_INPUT_MAX, GRANT_WRITER_MAX_TOKENS, GRANT_WRITER_TIMEOUT_MS, runAiStructured } from "@/lib/ai/step";
import type { Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { capAllows, capCentsOf } from "../research/reserve";
import { type InputRow, inputCurrent } from "../writer/contract/currency";
import { parseWriterInput } from "../writer/contract/packet-v1";
import { refsOf } from "../writer/contract/refs";
import { checkNotes, type PlanGap, type PlanNotes } from "../writer/plan/notes";
import { buildPlanInput, type PlanAnswer, PLAN_PROMPT_VERSION, PLAN_SYSTEM, planAnswerSchema } from "../writer/plan/prompt";
import type { SkeletonSection } from "../writer/plan/skeleton";
import { JOB_MAX_ATTEMPTS } from "./backoff";
import { type GrantJobHandler, JobError } from "./queue";
import { GRANT_WORKER_BUDGET_MS } from "./worker";

const TIMEOUT_MS = GRANT_WRITER_TIMEOUT_MS.grant_outline;
// as extract-document.ts: after the run's deadline the route has 300 - 35 = 265 s; a call starts only when it can end 10 s before that
const CALL_ROOM_MS = 300_000 - GRANT_WORKER_BUDGET_MS - 10_000;
const BLIND_MAX = 2; // billed calls with no answer per request; the second ends it (extract-document.ts T7-j)

type Outcome = "ok" | "refused" | "bad_output" | "http_error" | "cap_reached" | "stale";
const outcomeOf = (code: string): Outcome => (code === "AI_REFUSED" ? "refused" : code === "AI_BAD_OUTPUT" ? "bad_output" : "http_error");
const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);

type SectionRow = {
  workspace_id: number; section_key: string; title: string; required: boolean; source_ref_keys: string[]; criterion_ref_keys: string[];
  limit_kind: "words" | "characters" | "pages" | null; limit_value: number | null; limit_ref_key: string | null; word_budget: Record<string, number> | null;
  notes_requested_at: string | null;
};
type RunRow = { id: number; outcome: string; error_code: string | null; cost_microcents: number };

// the answer as plan notes: a gap keeps only the need it names
const notesOf = (a: PlanAnswer): PlanNotes => ({
  purpose: a.purpose.trim(),
  answers: a.answers,
  evidence: a.evidence,
  carry: a.carry,
  gaps: a.gaps.map((g) => Object.fromEntries(Object.entries(g).filter(([, v]) => v !== null)) as PlanGap),
  questions: a.questions,
});

export const writeOutline: GrantJobHandler = async (job, { admin, deadline }) => {
  const proposalId = Number(job.payload.proposalId);
  const sectionId = Number(job.payload.sectionId);
  if (!Number.isSafeInteger(proposalId) || proposalId < 1 || !Number.isSafeInteger(sectionId) || sectionId < 1 || job.client_id === null)
    throw new JobError("bad_payload", false);
  const clientId = job.client_id;
  const db = scopedDb(admin, clientId);

  const { data: found, error: sectionError } = await db
    .select("grant_proposal_sections", "workspace_id, section_key, title, required, source_ref_keys, criterion_ref_keys, limit_kind, limit_value, limit_ref_key, word_budget, notes_requested_at")
    .eq("id", sectionId).eq("proposal_id", proposalId).maybeSingle();
  if (sectionError) throw dbError("read a plan section", sectionError);
  const section = found as SectionRow | null;
  if (!section?.notes_requested_at) return; // gone (the plan was built again), or no request open
  const workspaceId = section.workspace_id;

  const { data: proposal, error: proposalError } = await db.select("grant_proposals", "application_id, input_id").eq("id", proposalId).eq("workspace_id", workspaceId).single();
  if (proposalError) throw dbError("read a proposal", proposalError);
  const { application_id: applicationId, input_id: inputId } = proposal as { application_id: number; input_id: number };

  const record = async (usage: AiUsage | null, outcome: Outcome, code: string | null, dropped = 0, detail: RunErrorDetail | null = null): Promise<number> => {
    const { data, error } = await admin.rpc("grant_writing_run_add", {
      p: {
        client_id: clientId, workspace_id: workspaceId, application_id: applicationId, proposal_id: proposalId, section_id: sectionId, workflow: "plan",
        prompt_version: PLAN_PROMPT_VERSION, model: usage?.model ?? null, input_tokens: usage?.tokens.input ?? 0, output_tokens: usage?.tokens.output ?? 0,
        cost_microcents: usage?.costMicrocents ?? 0, outcome, error_code: code, error_type: detail?.type ?? null, error_message: detail?.message ?? null, dropped,
      },
    });
    if (error || data === null) throw dbError("record a writing run", error ?? {});
    return data;
  };
  const end = async (notes: PlanNotes | null, runId: number): Promise<void> => {
    const { error } = await admin.rpc("grant_plan_notes_save", { p_section_id: sectionId, p_notes: notes as Json, p_run_id: runId });
    // delta review M3: research that changed while the call ran (the save's GR101) ends the request stale, as the check before the call does
    if (error?.code === "GR101" && notes !== null) {
      await end(null, await record(null, "stale", "GR101"));
      throw new JobError("stale", false);
    }
    if (error) throw dbError("save a section's plan notes", error);
  };
  const spend = async (usage: AiUsage | null) => {
    if (!usage || usage.costMicrocents <= 0) return;
    const { error } = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
    if (error) console.error("plan notes cost not counted", { jobId: job.id, code: error.code });
  };

  // what this request already ran: an ended run makes no second call. FW-f fix round 1 (M1): under any prompt version, as these checks are
  // about the request (one open across a deploy keeps its runs and its count of billed calls with no answer)
  const { data: made, error: runsError } = await db.select("grant_writing_runs", "id, outcome, error_code, cost_microcents")
    .eq("workspace_id", workspaceId).eq("section_id", sectionId).eq("workflow", "plan")
    .gte("created_at", section.notes_requested_at).order("id");
  if (runsError) throw dbError("read a section's writing runs", runsError);
  const runs = (made ?? []) as RunRow[];
  const ended = runs.find((r) => r.outcome !== "http_error");
  if (ended) return void (await end(null, ended.id));
  const blindBefore = runs.filter((r) => r.error_code === "AI_NO_ANSWER" && r.cost_microcents > 0).length;

  const { data: inputRow, error: inputError } = await db.select("grant_writer_inputs", "id, application_id, packet, origin, superseded_at").eq("id", inputId).eq("workspace_id", workspaceId).single();
  if (inputError) throw dbError("read a writer input", inputError);
  // spec §10.6: notes on research that changed since are never paid for
  if (!(await inputCurrent(db, inputRow as InputRow))) {
    await end(null, await record(null, "stale", "GR101"));
    throw new JobError("stale", false);
  }
  const parsed = parseWriterInput((inputRow as { packet: unknown }).packet);
  if (!parsed.ok) throw new JobError("GR100", false);
  const view: SkeletonSection = {
    sectionKey: section.section_key, title: section.title, required: section.required, sourceRefKeys: section.source_ref_keys,
    criterionRefKeys: section.criterion_ref_keys, wordBudget: section.word_budget,
    limit: section.limit_kind === null ? null : { kind: section.limit_kind, value: section.limit_value!, refKey: section.limit_ref_key! },
  };
  const input = buildPlanInput(parsed.input, view);
  // Task FW-f: an input larger than the model can take is never sent (GRANT_WRITER_INPUT_MAX; the API would refuse it for its size)
  if (input.length > GRANT_WRITER_INPUT_MAX.grant_outline) throw new JobError("input_too_large", false);

  // the month's AI limit with this call's most; a call with no answer is billed at the same most
  const tokens = { input: PLAN_SYSTEM.length + input.length, output: GRANT_WRITER_MAX_TOKENS.grant_outline };
  const most: AiUsage = { model: AI_MODELS.grant_outline, tokens, costMicrocents: aiCostMicrocents(AI_MODELS.grant_outline, tokens) };
  const { data: facts, error: factsError } = await db.rpc("ai_step_facts", {});
  if (factsError) throw dbError("read the AI limit", factsError);
  // final merge: a null cap is none (our own agency's clients, EN970), as Phase 3's jobs read it
  const limit = facts as { used_microcents?: number; cap_cents?: number | null } | null;
  if (!capAllows(limit?.used_microcents ?? 0, capCentsOf(limit), most.costMicrocents)) {
    await end(null, await record(null, "cap_reached", "cap_reached"));
    throw new JobError("cap_reached", false);
  }
  // the call starts only when it can end inside the route's time
  if (Date.now() + TIMEOUT_MS > deadline + CALL_ROOM_MS) throw new JobError("no_time", true);

  let answered;
  try {
    // the customer's facts are a funding client's input, so the grant strip takes people's and bank numbers out first (funding)
    answered = await runAiStructured({ kind: "grant_outline", system: PLAN_SYSTEM, input, schema: planAnswerSchema, effort: "high", timeoutMs: TIMEOUT_MS, funding: true, run: aiRun(db, "grant_outline") });
  } catch (caught) {
    if (!(caught instanceof AiError)) throw caught;
    const blind = caught.code === "AI_NO_ANSWER" && !neverOpened(caught.cause);
    const usage = blind ? most : caught.usage;
    await spend(usage);
    const runId = await record(usage, outcomeOf(caught.code), caught.code, 0, errorDetailOf(caught.cause, [PLAN_SYSTEM, input]));
    if (caught.retryable && job.attempts <= JOB_MAX_ATTEMPTS && blindBefore + (blind ? 1 : 0) < BLIND_MAX) throw new JobError(caught.code, true, caught.retryAfterMs);
    await end(null, runId);
    throw new JobError(caught.code, false);
  }
  const usage: AiUsage = { model: answered.model, tokens: answered.tokens, costMicrocents: answered.costMicrocents };
  await spend(usage); // the cost first, before the run or the notes
  const { kept, dropped } = checkNotes(notesOf(answered.output), refsOf(parsed.input));
  await end(kept, await record(usage, "ok", null, dropped));
};
