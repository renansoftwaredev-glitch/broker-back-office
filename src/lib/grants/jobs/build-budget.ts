import "server-only";
// Grant writer Phase 4 Task 15 (spec §7.1 to §7.3, §12.1; contract §8.1): the build_budget job, queued by grant_budget_proposal_request,
// one per request (payload: the proposal's and the budget's ids). It runs with the service role the worker hands it; the budget's own
// client's rows go through scopedDb, and it reads only that budget, its proposal, the proposal's input row and its sections' current text.
// The model proposes structure and words only (budget/prompt.ts): its answer has no amount field, and grant_budget_proposal_save copies an
// amount only from a cited fact's typed value. As write-section.ts:
//  1. The budget while its request is open (proposal_requested_at); a budget that is gone or has no open request is done.
//  2. The runs this request already made: one that ended (anything but a failed call to try again) makes no second call, and ends the
//     request (a re-run after the lock ran out). A budget that is no longer current or has lines ends it as changed.
//  2b. Research that is no longer current, or a budget on other research than the proposal's, makes a stale run and no call.
//  3. The AI gate (grant_ai_drafting_scope) before any spend: under any scope but full_drafting, a scope_refused run and no call.
//  4. The monthly AI limit with this call's most (every character a token, the kind's max_tokens out): over it, a cap_reached run.
//  5. The no_time guard of extract-document.ts, then one call (runAiStructured grant_budget: medium effort, 150 s, no retry); its cost
//     added with ai_usage_add first, then the run, then the checked lines (checkProposal) through grant_budget_proposal_save, which asks
//     the gate again. A refusal, a cut-off answer, a schema miss or an answer with no line left saves nothing. A failed call is tried again
//     later, unless it was the last try or the second billed call with no answer.
// Every end tells the person who asked (grant_budget_proposal_save, grant_budget_proposal_end, or the job-failed trigger for a job that
// fails before an end). Logs and codes carry no text.
// shortcut: a request's runs are found by proposal and time (grant_writing_runs has no budget id); a run of a budget replaced while its
// call was running can count for the new budget's request, which then ends without a call. The Budget page offers no new budget while a
// request is open (fix round 1, M1), so only a direct call of grant_budget_new during a running call reaches it. Add the run's budget id if
// that ever matters.
import { errorDetailOf, type RunErrorDetail } from "@/lib/ai/error-detail";
import { aiCostMicrocents } from "@/lib/ai/prices";
import { aiRun } from "@/lib/ai/run";
import { neverOpened } from "@/lib/ai/statement";
import { AI_MODELS, AiError, type AiUsage, GRANT_WRITER_INPUT_MAX, GRANT_WRITER_MAX_TOKENS, GRANT_WRITER_TIMEOUT_MS, runAiStructured } from "@/lib/ai/step";
import type { Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { capAllows, capCentsOf } from "../research/reserve";
import { BUDGET_PROMPT_VERSION, BUDGET_SYSTEM, budgetAnswerSchema, buildBudgetInput, checkProposal } from "../writer/budget/prompt";
import { type InputRow, inputCurrent } from "../writer/contract/currency";
import { parseWriterInput } from "../writer/contract/packet-v1";
import { refsOf } from "../writer/contract/refs";
import { type SectionBody, SectionBodySchema } from "../writer/draft/body";
import { JOB_MAX_ATTEMPTS } from "./backoff";
import { type GrantJobHandler, JobError } from "./queue";
import { GRANT_WORKER_BUDGET_MS } from "./worker";

const TIMEOUT_MS = GRANT_WRITER_TIMEOUT_MS.grant_budget;
// as extract-document.ts: after the run's deadline the route has 300 - 35 = 265 s; a call starts only when it can end 10 s before that
const CALL_ROOM_MS = 300_000 - GRANT_WORKER_BUDGET_MS - 10_000;
const BLIND_MAX = 2; // billed calls with no answer per request; the second ends it (extract-document.ts T7-j)

type Outcome = "ok" | "refused" | "bad_output" | "http_error" | "cap_reached" | "scope_refused" | "stale";
type EndCode = Exclude<Outcome, "ok"> | "not_saved" | "changed";
const outcomeOf = (code: string): Exclude<Outcome, "ok"> => (code === "AI_REFUSED" ? "refused" : code === "AI_BAD_OUTPUT" ? "bad_output" : "http_error");
const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);
const id = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 1 ? v : null);

type RunRow = { id: number; outcome: string; error_code: string | null; cost_microcents: number };
type BudgetRow = { workspace_id: number; proposal_id: number; input_id: number; periods: number; current: boolean; proposal_requested_at: string | null };

export const buildBudget: GrantJobHandler = async (job, { admin, deadline }) => {
  const proposalId = id(job.payload.proposalId);
  const budgetId = id(job.payload.budgetId);
  if (proposalId === null || budgetId === null || job.client_id === null) throw new JobError("bad_payload", false);
  const clientId = job.client_id;
  const db = scopedDb(admin, clientId);

  const { data: found, error: budgetError } = await db.select("grant_budgets", "workspace_id, proposal_id, input_id, periods, current, proposal_requested_at")
    .eq("id", budgetId).eq("proposal_id", proposalId).maybeSingle();
  if (budgetError) throw dbError("read a budget", budgetError);
  const budget = found as BudgetRow | null;
  if (!budget?.proposal_requested_at) return; // gone, or no request open
  const workspaceId = budget.workspace_id;

  const { data: proposal, error: proposalError } = await db.select("grant_proposals", "application_id, input_id").eq("id", proposalId).eq("workspace_id", workspaceId).single();
  if (proposalError) throw dbError("read a proposal", proposalError);
  const { application_id: applicationId, input_id: inputId } = proposal as { application_id: number; input_id: number };

  const record = async (usage: AiUsage | null, outcome: Outcome, code: string | null, dropped = 0, detail: RunErrorDetail | null = null): Promise<number> => {
    const { data, error } = await admin.rpc("grant_writing_run_add", {
      p: {
        client_id: clientId, workspace_id: workspaceId, application_id: applicationId, proposal_id: proposalId, workflow: "budget",
        prompt_version: BUDGET_PROMPT_VERSION, model: usage?.model ?? null, input_tokens: usage?.tokens.input ?? 0, output_tokens: usage?.tokens.output ?? 0,
        cost_microcents: usage?.costMicrocents ?? 0, outcome, error_code: code, error_type: detail?.type ?? null, error_message: detail?.message ?? null, dropped,
      },
    });
    if (error || data === null) throw dbError("record a writing run", error ?? {});
    return data;
  };
  const end = async (code: EndCode) => {
    const { error } = await db.rpc("grant_budget_proposal_end", { p_budget_id: budgetId, p_error: code });
    if (error) throw dbError("end a budget's proposal request", error);
  };
  const spend = async (usage: AiUsage | null) => {
    if (!usage || usage.costMicrocents <= 0) return;
    const { error } = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
    if (error) console.error("budget proposal cost not counted", { jobId: job.id, code: error.code });
  };

  // what this request already ran: an ended run makes no second call. Delta review M7 (as FW-f M1): under any prompt version, so a request
  // open across a deploy keeps its runs and its count of billed calls with no answer
  const { data: made, error: runsError } = await db.select("grant_writing_runs", "id, outcome, error_code, cost_microcents")
    .eq("workspace_id", workspaceId).eq("proposal_id", proposalId).eq("workflow", "budget")
    .gte("created_at", budget.proposal_requested_at).order("id");
  if (runsError) throw dbError("read a budget's writing runs", runsError);
  const runs = (made ?? []) as RunRow[];
  const ended = runs.find((r) => r.outcome !== "http_error");
  if (ended) return void (await end(ended.outcome === "ok" ? "not_saved" : (ended.outcome as EndCode)));
  const blindBefore = runs.filter((r) => r.error_code === "AI_NO_ANSWER" && r.cost_microcents > 0).length;
  // a newer budget, or lines staff added since the request: the proposal would not be the budget's first lines, so no call is paid for
  const { data: anyLine, error: lineError } = await db.select("grant_budget_lines", "id").eq("budget_id", budgetId).eq("workspace_id", workspaceId).limit(1);
  if (lineError) throw dbError("read a budget's lines", lineError);
  if (!budget.current || (anyLine ?? []).length > 0) {
    await end("changed");
    throw new JobError("40001", false);
  }

  // spec §10.6: research that changed since is never paid for, nor a budget on other research than the proposal's
  const { data: inputRow, error: inputError } = await db.select("grant_writer_inputs", "id, application_id, packet, origin, superseded_at").eq("id", inputId).eq("workspace_id", workspaceId).single();
  if (inputError) throw dbError("read a writer input", inputError);
  if (!(await inputCurrent(db, inputRow as InputRow)) || budget.input_id !== inputId) {
    await record(null, "stale", "GR101");
    await end("stale");
    throw new JobError("stale", false);
  }

  // the gate before any spend (the save asks it again)
  const { data: scopes, error: scopeError } = await admin.rpc("grant_ai_drafting_scope", { p_application_id: applicationId });
  if (scopeError) throw dbError("read the AI rule", scopeError);
  const scope = scopes?.[0];
  if (scope?.scope !== "full_drafting") {
    const code = scope?.rule === "prohibited" || scope?.rule === "no_substantial_ai" ? "GR043" : "GR046";
    await record(null, "scope_refused", code);
    await end("scope_refused");
    throw new JobError(code, false);
  }

  const parsed = parseWriterInput((inputRow as { packet: unknown }).packet);
  if (!parsed.ok) throw new JobError("GR100", false);
  // the sections in the plan's order with their current text (a section with none, or one that does not parse, has no sentences)
  const { data: rows, error: sectionsError } = await db.select("grant_proposal_sections", "id, title, current_version_id")
    .eq("proposal_id", proposalId).eq("workspace_id", workspaceId).order("position").order("id");
  if (sectionsError) throw dbError("read the sections", sectionsError);
  const sectionRows = (rows ?? []) as { id: number; title: string; current_version_id: number | null }[];
  const versionIds = sectionRows.flatMap((s) => s.current_version_id ?? []);
  const { data: versions, error: versionsError } = versionIds.length === 0 ? { data: [], error: null }
    : await db.select("grant_section_versions", "id, body").in("id", versionIds).eq("workspace_id", workspaceId);
  if (versionsError) throw dbError("read the sections' text", versionsError);
  const bodies = new Map(((versions ?? []) as { id: number; body: unknown }[]).map((v) => [v.id, v.body]));
  const sections = sectionRows.map((s) => {
    const body = SectionBodySchema.safeParse(s.current_version_id === null ? null : bodies.get(s.current_version_id));
    return { id: s.id, title: s.title, body: body.success ? body.data : ({ paragraphs: [] } satisfies SectionBody) };
  });
  const input = buildBudgetInput(parsed.input, budget.periods, sections);
  // Task FW-f: an input larger than the model can take is never sent (GRANT_WRITER_INPUT_MAX; the API would refuse it for its size)
  if (input.length > GRANT_WRITER_INPUT_MAX.grant_budget) throw new JobError("input_too_large", false);

  // the month's AI limit with this call's most; a call with no answer is billed at the same most
  const tokens = { input: BUDGET_SYSTEM.length + input.length, output: GRANT_WRITER_MAX_TOKENS.grant_budget };
  const most: AiUsage = { model: AI_MODELS.grant_budget, tokens, costMicrocents: aiCostMicrocents(AI_MODELS.grant_budget, tokens) };
  const { data: facts, error: factsError } = await db.rpc("ai_step_facts", {});
  if (factsError) throw dbError("read the AI limit", factsError);
  // final merge: a null cap is none (our own agency's clients, EN970), as Phase 3's jobs read it
  const limit = facts as { used_microcents?: number; cap_cents?: number | null } | null;
  if (!capAllows(limit?.used_microcents ?? 0, capCentsOf(limit), most.costMicrocents)) {
    await record(null, "cap_reached", "cap_reached");
    await end("cap_reached");
    throw new JobError("cap_reached", false);
  }
  // the call starts only when it can end inside the route's time
  if (Date.now() + TIMEOUT_MS > deadline + CALL_ROOM_MS) throw new JobError("no_time", true);

  let answered;
  try {
    // the customer's facts are a funding client's input, so the grant strip takes people's and bank numbers out first (funding)
    answered = await runAiStructured({ kind: "grant_budget", system: BUDGET_SYSTEM, input, schema: budgetAnswerSchema, effort: "medium", timeoutMs: TIMEOUT_MS, funding: true, run: aiRun(db, "grant_budget") });
  } catch (caught) {
    if (!(caught instanceof AiError)) throw caught;
    const blind = caught.code === "AI_NO_ANSWER" && !neverOpened(caught.cause);
    const usage = blind ? most : caught.usage;
    await spend(usage);
    await record(usage, outcomeOf(caught.code), caught.code, 0, errorDetailOf(caught.cause, [BUDGET_SYSTEM, input]));
    if (caught.retryable && job.attempts <= JOB_MAX_ATTEMPTS && blindBefore + (blind ? 1 : 0) < BLIND_MAX) throw new JobError(caught.code, true, caught.retryAfterMs);
    await end(outcomeOf(caught.code));
    throw new JobError(caught.code, false);
  }
  const usage: AiUsage = { model: answered.model, tokens: answered.tokens, costMicrocents: answered.costMicrocents };
  await spend(usage); // the cost first, before the run or the lines

  const { lines, dropped } = checkProposal(answered.output, { refs: refsOf(parsed.input), sections, periods: budget.periods });
  if (lines.length === 0) {
    await record(usage, "bad_output", "no_line", dropped);
    await end("bad_output");
    throw new JobError("no_line", false);
  }
  const runId = await record(usage, "ok", null, dropped);
  const { error: saveError } = await admin.rpc("grant_budget_proposal_save", { p_budget_id: budgetId, p_lines: lines as unknown as Json, p_run_id: runId });
  if (saveError) {
    // the answer is not kept, so trying again could not save it: the request ends, and the code says why
    await end(saveError.code === "GR043" || saveError.code === "GR046" ? "scope_refused" : saveError.code === "40001" ? "changed" : saveError.code === "GR101" ? "stale" : "not_saved");
    throw new JobError(saveError.code ?? "not_saved", false);
  }
};
