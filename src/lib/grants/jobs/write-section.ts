import "server-only";
// Grant writer Phase 4 Task 10 (spec §7.1 to §7.3, §10.5; contract §8.1): the write_section job, queued by grant_section_write_request,
// one per request (payload: the proposal's and section's ids, the action and the version its text goes on top of). It runs with the
// service role the worker hands it; the section's own client's rows go through scopedDb, and it reads only that section, its proposal and
// the proposal's input row. A draft and a new draft are built here; the three edits wait for Task 11 (refused with edit_not_built).
//  1. The section while its request is open (write_requested_at); a section that is gone or has no open request is done.
//  2. The runs this request already made: one that ended (anything but a failed call to try again) makes no second call, and ends the
//     request (a re-run after the lock ran out). A section whose current version is no longer the payload's parent ends it as changed.
//  3. The AI gate (grant_ai_drafting_scope) before any spend: under any scope but full_drafting, a scope_refused run and no call.
//  4. The monthly AI limit with this call's most (every character a token, the kind's max_tokens out): over it, a cap_reached run.
//  5. The no_time guard of extract-document.ts, then one call (runAiStructured grant_write: high effort, 240 s, no retry); its cost
//     added with ai_usage_add first, then the run, then the checked body (checkDraft in model mode drops and counts every sentence that
//     fails a rule) through grant_section_version_save_model, which asks the gate again. A refusal, a cut-off answer, a schema miss or an
//     answer with no sentence left saves no version; a failed call is tried again later, unless it was the last try or the second billed
//     call with no answer.
// Every end tells the person who asked (grant_section_version_save_model, grant_section_write_end, or the job-failed trigger for a job
// that fails before an end). Logs and codes carry no text.
import { aiCostMicrocents } from "@/lib/ai/prices";
import { neverOpened } from "@/lib/ai/statement";
import { AI_MODELS, AiError, type AiUsage, GRANT_WRITER_MAX_TOKENS, GRANT_WRITER_TIMEOUT_MS, runAiStructured } from "@/lib/ai/step";
import type { Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { parseWriterInput } from "../writer/contract/packet-v1";
import { namesOf, quoteLimitsOf, refsOf } from "../writer/contract/refs";
import { checkDraft } from "../writer/draft/check";
import { bodyOf, buildWriteInput, type SectionRow, WRITE_ACTIONS, WRITE_PROMPT_VERSION, WRITE_SYSTEM, type WriteAction, writeAnswerSchema } from "../writer/draft/prompts/write";
import { JOB_MAX_ATTEMPTS } from "./backoff";
import { type GrantJobHandler, JobError } from "./queue";
import { GRANT_WORKER_BUDGET_MS } from "./worker";

const TIMEOUT_MS = GRANT_WRITER_TIMEOUT_MS.grant_write;
// as extract-document.ts: after the run's deadline the route has 300 - 35 = 265 s; a call starts only when it can end 10 s before that
const CALL_ROOM_MS = 300_000 - GRANT_WORKER_BUDGET_MS - 10_000;
const BLIND_MAX = 2; // billed calls with no answer per request; the second ends it (extract-document.ts T7-j)

type Outcome = "ok" | "refused" | "bad_output" | "http_error" | "cap_reached" | "scope_refused";
type EndCode = Exclude<Outcome, "ok"> | "not_saved" | "changed";
const outcomeOf = (code: string): Exclude<Outcome, "ok"> => (code === "AI_REFUSED" ? "refused" : code === "AI_BAD_OUTPUT" ? "bad_output" : "http_error");
const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);
const id = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 1 ? v : null);

type RunRow = { id: number; outcome: string; error_code: string | null; cost_microcents: number };

export const writeSection: GrantJobHandler = async (job, { admin, deadline }) => {
  const proposalId = id(job.payload.proposalId);
  const sectionId = id(job.payload.sectionId);
  const action = job.payload.action as WriteAction;
  const parentVersionId = job.payload.parentVersionId === null ? null : id(job.payload.parentVersionId);
  if (proposalId === null || sectionId === null || !WRITE_ACTIONS.includes(action) || job.client_id === null || (job.payload.parentVersionId !== null && parentVersionId === null))
    throw new JobError("bad_payload", false);
  if (action !== "draft" && action !== "regenerate") throw new JobError("edit_not_built", false); // Task 11
  const clientId = job.client_id;
  const db = scopedDb(admin, clientId);

  const { data: found, error: sectionError } = await db
    .select("grant_proposal_sections", "workspace_id, title, required, source_ref_keys, criterion_ref_keys, limit_kind, limit_value, word_budget, plan_notes, current_version_id, write_requested_at")
    .eq("id", sectionId).eq("proposal_id", proposalId).maybeSingle();
  if (sectionError) throw dbError("read a section", sectionError);
  const section = found as (SectionRow & { workspace_id: number; current_version_id: number | null; write_requested_at: string | null }) | null;
  if (!section?.write_requested_at) return; // gone (the plan was built again), or no request open
  const workspaceId = section.workspace_id;

  const { data: proposal, error: proposalError } = await db.select("grant_proposals", "application_id, input_id").eq("id", proposalId).eq("workspace_id", workspaceId).single();
  if (proposalError) throw dbError("read a proposal", proposalError);
  const { application_id: applicationId, input_id: inputId } = proposal as { application_id: number; input_id: number };

  const record = async (usage: AiUsage | null, outcome: Outcome, code: string | null, dropped = 0): Promise<number> => {
    const { data, error } = await admin.rpc("grant_writing_run_add", {
      p: {
        client_id: clientId, workspace_id: workspaceId, application_id: applicationId, proposal_id: proposalId, section_id: sectionId, workflow: "section_write",
        prompt_version: WRITE_PROMPT_VERSION, model: usage?.model ?? null, input_tokens: usage?.tokens.input ?? 0, output_tokens: usage?.tokens.output ?? 0,
        cost_microcents: usage?.costMicrocents ?? 0, outcome, error_code: code, dropped,
      },
    });
    if (error || data === null) throw dbError("record a writing run", error ?? {});
    return data;
  };
  const end = async (code: EndCode) => {
    const { error } = await db.rpc("grant_section_write_end", { p_section_id: sectionId, p_error: code });
    if (error) throw dbError("end a section's write request", error);
  };
  const spend = async (usage: AiUsage | null) => {
    if (!usage || usage.costMicrocents <= 0) return;
    const { error } = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
    if (error) console.error("section draft cost not counted", { jobId: job.id, code: error.code });
  };

  // what this request already ran: an ended run makes no second call
  const { data: made, error: runsError } = await db.select("grant_writing_runs", "id, outcome, error_code, cost_microcents")
    .eq("workspace_id", workspaceId).eq("section_id", sectionId).eq("workflow", "section_write").eq("prompt_version", WRITE_PROMPT_VERSION)
    .gte("created_at", section.write_requested_at).order("id");
  if (runsError) throw dbError("read a section's writing runs", runsError);
  const runs = (made ?? []) as RunRow[];
  const ended = runs.find((r) => r.outcome !== "http_error");
  if (ended) return void (await end(ended.outcome === "ok" ? "not_saved" : (ended.outcome as EndCode)));
  const blindBefore = runs.filter((r) => r.error_code === "AI_NO_ANSWER" && r.cost_microcents > 0).length;
  // staff saved the section since the request: the text would not go on top of it, so no call is paid for
  if (section.current_version_id !== parentVersionId) {
    await end("changed");
    throw new JobError("40001", false);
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

  const { data: inputRow, error: inputError } = await db.select("grant_writer_inputs", "packet").eq("id", inputId).eq("workspace_id", workspaceId).single();
  if (inputError) throw dbError("read a writer input", inputError);
  const parsed = parseWriterInput((inputRow as { packet: unknown }).packet);
  if (!parsed.ok) throw new JobError("GR100", false);
  const input = buildWriteInput({ packet: parsed.input }, section, action, null);

  // the month's AI limit with this call's most; a call with no answer is billed at the same most
  const tokens = { input: WRITE_SYSTEM.length + input.length, output: GRANT_WRITER_MAX_TOKENS.grant_write };
  const most: AiUsage = { model: AI_MODELS.grant_write, tokens, costMicrocents: aiCostMicrocents(AI_MODELS.grant_write, tokens) };
  const { data: facts, error: factsError } = await db.rpc("ai_step_facts", {});
  if (factsError) throw dbError("read the AI limit", factsError);
  const limit = facts as { used_microcents?: number; cap_cents?: number } | null;
  if ((limit?.used_microcents ?? 0) + most.costMicrocents > (limit?.cap_cents ?? 0) * 1_000_000) {
    await record(null, "cap_reached", "cap_reached");
    await end("cap_reached");
    throw new JobError("cap_reached", false);
  }
  // the call starts only when it can end inside the route's time
  if (Date.now() + TIMEOUT_MS > deadline + CALL_ROOM_MS) throw new JobError("no_time", true);

  let answered;
  try {
    answered = await runAiStructured({ kind: "grant_write", system: WRITE_SYSTEM, input, schema: writeAnswerSchema, effort: "high", timeoutMs: TIMEOUT_MS });
  } catch (caught) {
    if (!(caught instanceof AiError)) throw caught;
    const blind = caught.code === "AI_NO_ANSWER" && !neverOpened(caught.cause);
    const usage = blind ? most : caught.usage;
    await spend(usage);
    await record(usage, outcomeOf(caught.code), caught.code);
    if (caught.retryable && job.attempts <= JOB_MAX_ATTEMPTS && blindBefore + (blind ? 1 : 0) < BLIND_MAX) throw new JobError(caught.code, true, caught.retryAfterMs);
    await end(outcomeOf(caught.code));
    throw new JobError(caught.code, false);
  }
  const usage: AiUsage = { model: answered.model, tokens: answered.tokens, costMicrocents: answered.costMicrocents };
  await spend(usage); // the cost first, before the run or the version

  const { body, dropped: unformed } = bodyOf(answered.output);
  const { kept, dropped } = checkDraft(body, refsOf(parsed.input),
    { mode: "model", names: namesOf(parsed.input), budgetLines: [], budgetTotals: [], maxQuoteWords: quoteLimitsOf(parsed.input) }); // no budget until Task 14
  const removed = unformed + dropped.length;
  if (kept.paragraphs.length === 0) {
    await record(usage, "bad_output", "no_sentence", removed);
    await end("bad_output");
    throw new JobError("no_sentence", false);
  }
  const runId = await record(usage, "ok", null, removed);
  const { error: saveError } = await admin.rpc("grant_section_version_save_model", {
    p_section_id: sectionId, p_body: kept as unknown as Json, p_action: action, p_run_id: runId, p_parent_version_id: parentVersionId as number,
    p_trace_flags: [], p_dropped: removed,
  });
  if (saveError) {
    // the answer is not kept, so trying again could not save it: the request ends, and the code says why
    await end(saveError.code === "GR043" || saveError.code === "GR046" ? "scope_refused" : saveError.code === "40001" ? "changed" : "not_saved");
    throw new JobError(saveError.code ?? "not_saved", false);
  }
};
