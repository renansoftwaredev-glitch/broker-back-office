import "server-only";
// Grant writer Phase 4 Task 10 (spec §7.1 to §7.3, §10.5; contract §8.1): the write_section job, queued by grant_section_write_request,
// one per request (payload: the proposal's and section's ids, the action and the version its text goes on top of). It runs with the
// service role the worker hands it; the section's own client's rows go through scopedDb, and it reads only that section, its proposal and
// the proposal's input row. A draft and a new draft are section_write runs; the three guided edits (Task 11, spec §11) are section_edit
// runs, each with its own prompt, given the parent version's text, and their checked answer must pass editAllowed (edits.ts) against it.
//  1. The section while its request is open (write_requested_at); a section that is gone or has no open request is done.
//  2. The runs this request already made: one that ended (anything but a failed call to try again) makes no second call, and ends the
//     request (a re-run after the lock ran out). A section whose current version is no longer the payload's parent ends it as changed.
//  2b. Task 12 (spec §10.6): research that is no longer current (inputCurrent), or a parent version written on other research than the
//     proposal's (not yet rebased), makes a stale run and no call, and the request ends stale with the research-changed words.
//  3. The AI gate (grant_ai_drafting_scope) before any spend: under any scope but full_drafting, a scope_refused run and no call.
//  4. The monthly AI limit with this call's most (every character a token, the kind's max_tokens out): over it, a cap_reached run.
//  5. The no_time guard of extract-document.ts, then one call (runAiStructured grant_write: high effort, 240 s, no retry); its cost
//     added with ai_usage_add first, then the run, then the checked body (checkAnswer: checkDraft in model mode drops and counts every
//     sentence that fails a rule, except that an edit keeps a sentence of the current version repeated word for word, with its number and
//     name flags, ruling T11-d) through grant_section_version_save_model, which asks the gate again. A refusal, a cut-off answer, a schema
//     miss, an answer with no sentence left or an edit editAllowed refuses saves no version; the last is a bad_output run with the reason
//     as its code, and the request ends edit_refused with the reason (ruling T11-c). A failed call is tried again later, unless it was
//     the last try or the second billed call with no answer.
// Every end tells the person who asked (grant_section_version_save_model, grant_section_write_end, or the job-failed trigger for a job
// that fails before an end). Logs and codes carry no text.
import type { z } from "zod";
import { errorDetailOf, type RunErrorDetail } from "@/lib/ai/error-detail";
import { aiCostMicrocents } from "@/lib/ai/prices";
import { aiRun } from "@/lib/ai/run";
import { neverOpened } from "@/lib/ai/statement";
import { AI_MODELS, AiError, type AiUsage, GRANT_WRITER_INPUT_MAX, GRANT_WRITER_MAX_TOKENS, GRANT_WRITER_TIMEOUT_MS, runAiStructured } from "@/lib/ai/step";
import type { Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { capAllows, capCentsOf } from "../research/reserve";
import { budgetCheckOf } from "../writer/budget/reconcile";
import { type InputRow, inputCurrent } from "../writer/contract/currency";
import { parseWriterInput } from "../writer/contract/packet-v1";
import { namesOf, quoteLimitsOf, refsOf } from "../writer/contract/refs";
import { type SectionBody, SectionBodySchema } from "../writer/draft/body";
import { asStored, checkAnswer, EDIT_REFUSALS, type EditRefusal, editAllowed } from "../writer/draft/edits";
import { ALIGN_PROMPT_VERSION, ALIGN_SYSTEM, type AlignAnswer, alignAnswerSchema, answersIn } from "../writer/draft/prompts/align";
import { CLARITY_PROMPT_VERSION, CLARITY_SYSTEM } from "../writer/draft/prompts/clarity";
import { EVIDENCE_PROMPT_VERSION, EVIDENCE_SYSTEM } from "../writer/draft/prompts/evidence";
import {
  bodyOf, buildWriteInput, criteriaOf, type SectionRow, WRITE_ACTIONS, WRITE_PROMPT_VERSION, WRITE_SYSTEM, type WriteAction, type WriteAnswer, writeAnswerSchema,
} from "../writer/draft/prompts/write";
import { JOB_MAX_ATTEMPTS } from "./backoff";
import { type GrantJobHandler, JobError } from "./queue";
import { GRANT_WORKER_BUDGET_MS } from "./worker";

const TIMEOUT_MS = GRANT_WRITER_TIMEOUT_MS.grant_write;
// as extract-document.ts: after the run's deadline the route has 300 - 35 = 265 s; a call starts only when it can end 10 s before that
const CALL_ROOM_MS = 300_000 - GRANT_WORKER_BUDGET_MS - 10_000;
const BLIND_MAX = 2; // billed calls with no answer per request; the second ends it (extract-document.ts T7-j)
// each action's prompt: its system text, and the version its runs record
const PROMPTS: Record<WriteAction, { version: string; system: string }> = {
  draft: { version: WRITE_PROMPT_VERSION, system: WRITE_SYSTEM },
  regenerate: { version: WRITE_PROMPT_VERSION, system: WRITE_SYSTEM },
  improve_clarity: { version: CLARITY_PROMPT_VERSION, system: CLARITY_SYSTEM },
  strengthen_evidence: { version: EVIDENCE_PROMPT_VERSION, system: EVIDENCE_SYSTEM },
  align_criteria: { version: ALIGN_PROMPT_VERSION, system: ALIGN_SYSTEM },
};

type Outcome = "ok" | "refused" | "bad_output" | "http_error" | "cap_reached" | "scope_refused" | "stale";
type EndCode = Exclude<Outcome, "ok"> | "not_saved" | "changed" | "edit_refused";
const refusal = (code: string | null): EditRefusal | null => (EDIT_REFUSALS as readonly (string | null)[]).includes(code) ? (code as EditRefusal) : null;
const outcomeOf = (code: string): Exclude<Outcome, "ok"> => (code === "AI_REFUSED" ? "refused" : code === "AI_BAD_OUTPUT" ? "bad_output" : "http_error");
const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);
const id = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 1 ? v : null);

type RunRow = { id: number; outcome: string; error_code: string | null; cost_microcents: number };

export const writeSection: GrantJobHandler = async (job, { admin, deadline }) => {
  const proposalId = id(job.payload.proposalId);
  const sectionId = id(job.payload.sectionId);
  const action = job.payload.action as WriteAction;
  const parentVersionId = job.payload.parentVersionId === null ? null : id(job.payload.parentVersionId);
  const edit = action === "draft" || action === "regenerate" ? null : action;
  if (proposalId === null || sectionId === null || !WRITE_ACTIONS.includes(action) || job.client_id === null || (job.payload.parentVersionId !== null && parentVersionId === null) ||
      (edit !== null && parentVersionId === null)) // an edit goes on top of text (grant_section_write_request)
    throw new JobError("bad_payload", false);
  const prompt = PROMPTS[action];
  const workflow = edit === null ? "section_write" : "section_edit";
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

  const record = async (usage: AiUsage | null, outcome: Outcome, code: string | null, dropped = 0, detail: RunErrorDetail | null = null): Promise<number> => {
    const { data, error } = await admin.rpc("grant_writing_run_add", {
      p: {
        client_id: clientId, workspace_id: workspaceId, application_id: applicationId, proposal_id: proposalId, section_id: sectionId, workflow,
        prompt_version: prompt.version, model: usage?.model ?? null, input_tokens: usage?.tokens.input ?? 0, output_tokens: usage?.tokens.output ?? 0,
        cost_microcents: usage?.costMicrocents ?? 0, outcome, error_code: code, error_type: detail?.type ?? null, error_message: detail?.message ?? null, dropped,
      },
    });
    if (error || data === null) throw dbError("record a writing run", error ?? {});
    return data;
  };
  const end = async (code: EndCode, reason?: EditRefusal) => {
    const { error } = await db.rpc("grant_section_write_end", { p_section_id: sectionId, p_error: code, p_reason: reason });
    if (error) throw dbError("end a section's write request", error);
  };
  const spend = async (usage: AiUsage | null) => {
    if (!usage || usage.costMicrocents <= 0) return;
    const { error } = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
    if (error) console.error("section draft cost not counted", { jobId: job.id, code: error.code });
  };

  // what this request already ran: an ended run makes no second call. Delta review M7 (as FW-f M1): under any prompt version, so a request
  // open across a deploy keeps its runs and its count of billed calls with no answer
  const { data: made, error: runsError } = await db.select("grant_writing_runs", "id, outcome, error_code, cost_microcents")
    .eq("workspace_id", workspaceId).eq("section_id", sectionId).eq("workflow", workflow)
    .gte("created_at", section.write_requested_at).order("id");
  if (runsError) throw dbError("read a section's writing runs", runsError);
  const runs = (made ?? []) as RunRow[];
  const ended = runs.find((r) => r.outcome !== "http_error");
  const refused = refusal(ended?.error_code ?? null);
  if (ended) return void (await (refused ? end("edit_refused", refused) : end(ended.outcome === "ok" ? "not_saved" : (ended.outcome as EndCode))));
  const blindBefore = runs.filter((r) => r.error_code === "AI_NO_ANSWER" && r.cost_microcents > 0).length;
  // staff saved the section since the request: the text would not go on top of it, so no call is paid for
  if (section.current_version_id !== parentVersionId) {
    await end("changed");
    throw new JobError("40001", false);
  }

  // spec §10.6: research that changed since is never paid for, nor text written on other research than the proposal's
  const { data: inputRow, error: inputError } = await db.select("grant_writer_inputs", "id, application_id, packet, origin, superseded_at").eq("id", inputId).eq("workspace_id", workspaceId).single();
  if (inputError) throw dbError("read a writer input", inputError);
  let parent: { body: unknown; input_id: number } | null = null;
  if (parentVersionId !== null) {
    const { data: version, error: versionError } = await db.select("grant_section_versions", "body, input_id").eq("id", parentVersionId).eq("workspace_id", workspaceId).single();
    if (versionError) throw dbError("read a section version", versionError);
    parent = version as { body: unknown; input_id: number };
  }
  if (!(await inputCurrent(db, inputRow as InputRow)) || (parent !== null && parent.input_id !== inputId)) {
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
  // ruling T14-a: the proposal's current budget, so a sentence citing one of its lines passes the model check (an edit's staff sentence
  // citing a line is never dropped as an unknown cite); the model itself is never given the lines (spec §10.5)
  const { data: current, error: budgetError } = await db.select("grant_budgets", "id").eq("proposal_id", proposalId).eq("workspace_id", workspaceId).eq("current", true).maybeSingle();
  if (budgetError) throw dbError("read the budget", budgetError);
  const { data: lines, error: linesError } = current === null ? { data: [], error: null }
    : await db.select("grant_budget_lines", "id, period, category, funding_source, amount_cents").eq("budget_id", (current as { id: number }).id).eq("workspace_id", workspaceId);
  if (linesError) throw dbError("read the budget's lines", linesError);
  const budget = budgetCheckOf((lines ?? []) as Parameters<typeof budgetCheckOf>[0]);
  // an edit's starting text: the parent version, which is the section's current one (checked above)
  let before: SectionBody | null = null;
  if (edit !== null) {
    const stored = SectionBodySchema.safeParse(parent!.body);
    if (!stored.success) throw new JobError("bad_version", false);
    before = stored.data;
  }
  const input = buildWriteInput({ packet: parsed.input }, section, action, before);
  // Task FW-f: an input larger than the model can take is never sent (GRANT_WRITER_INPUT_MAX; the API would refuse it for its size)
  if (input.length > GRANT_WRITER_INPUT_MAX.grant_write) throw new JobError("input_too_large", false);

  // the month's AI limit with this call's most; a call with no answer is billed at the same most
  const tokens = { input: prompt.system.length + input.length, output: GRANT_WRITER_MAX_TOKENS.grant_write };
  const most: AiUsage = { model: AI_MODELS.grant_write, tokens, costMicrocents: aiCostMicrocents(AI_MODELS.grant_write, tokens) };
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
    const schema: z.ZodType<WriteAnswer & Partial<Pick<AlignAnswer, "answers">>> = edit === "align_criteria" ? alignAnswerSchema : writeAnswerSchema;
    // the customer's facts are a funding client's input, so the grant strip takes people's and bank numbers out first (funding)
    answered = await runAiStructured({ kind: "grant_write", system: prompt.system, input, schema, effort: "high", timeoutMs: TIMEOUT_MS, funding: true, run: aiRun(db, "grant_write") });
  } catch (caught) {
    if (!(caught instanceof AiError)) throw caught;
    const blind = caught.code === "AI_NO_ANSWER" && !neverOpened(caught.cause);
    const usage = blind ? most : caught.usage;
    await spend(usage);
    await record(usage, outcomeOf(caught.code), caught.code, 0, errorDetailOf(caught.cause, [prompt.system, input]));
    if (caught.retryable && job.attempts <= JOB_MAX_ATTEMPTS && blindBefore + (blind ? 1 : 0) < BLIND_MAX) throw new JobError(caught.code, true, caught.retryAfterMs);
    await end(outcomeOf(caught.code));
    throw new JobError(caught.code, false);
  }
  const usage: AiUsage = { model: answered.model, tokens: answered.tokens, costMicrocents: answered.costMicrocents };
  await spend(usage); // the cost first, before the run or the version

  const { body: written, dropped: unformed, paragraphIds } = bodyOf(answered.output);
  const body = before === null ? written : asStored(written, before); // ruling M-f: the stored text, where the strip changed or hid it
  const { kept, dropped, trace } = checkAnswer(body, before, refsOf(parsed.input),
    { names: namesOf(parsed.input), ...budget, maxQuoteWords: quoteLimitsOf(parsed.input) });
  const removed = unformed + dropped;
  // spec §11, ruling T11-e: an edit that changes or adds a fact (or, aligning, leaves a criterion unanswered) is refused whole, and the
  // text stays as it was; it is asked before the empty-answer end, so an edit the check emptied still says what it lost (review M3)
  if (edit !== null && before !== null) {
    const criteria = edit === "align_criteria"
      ? { criterionRefKeys: criteriaOf(parsed.input, section).map((c) => `item:${c.id}`), answers: answersIn(answered.output.answers ?? [], paragraphIds, kept) }
      : undefined;
    const allowed = editAllowed(edit, before, kept, criteria);
    if (!allowed.ok) {
      await record(usage, "bad_output", allowed.reason, removed);
      await end("edit_refused", allowed.reason);
      throw new JobError(allowed.reason, false);
    }
  }
  if (written.paragraphs.length === 0 || kept.paragraphs.length === 0) { // R-M2: asStored fills an empty answer with the sentences the strip hid
    await record(usage, "bad_output", "no_sentence", removed);
    await end("bad_output");
    throw new JobError("no_sentence", false);
  }
  const runId = await record(usage, "ok", null, removed);
  const { error: saveError } = await admin.rpc("grant_section_version_save_model", {
    p_section_id: sectionId, p_body: kept as unknown as Json, p_action: action, p_run_id: runId, p_parent_version_id: parentVersionId as number,
    p_trace_flags: trace as unknown as Json, p_dropped: removed,
  });
  if (saveError) {
    // the answer is not kept, so trying again could not save it: the request ends, and the code says why
    await end(saveError.code === "GR043" || saveError.code === "GR046" ? "scope_refused" : saveError.code === "40001" ? "changed" : "not_saved");
    throw new JobError(saveError.code ?? "not_saved", false);
  }
};
