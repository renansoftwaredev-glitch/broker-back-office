import "server-only";
// Phase 3 Task 35 (spec §6.6, §6.7, §10.2, §10.3, §13.2; rulings P3-12, T29-a, T29-b; task-35-carries.md): the build_brief job writes one
// application's strategy brief in four jobs, one model call each. Payload { brief_id, call } (dedupe key brief:<brief_id>:<call>); the job's
// client_id is the account that pays. Call 0 reads the brief's inputs (gatherBriefInputs):
//  * Call 0 first holds them to the request's own record (the research, the grant's version) and asks grant_brief_reuse: a ready brief
//    of the same application built from the same inputs is the answer, and this one is gone (FR-1 fix round 1: never an approved one, which
//    is not in force at call 0, so a rebuild after Investigate further or a send-back builds). Otherwise the hash and the inputs
//    are stored (grant_brief_build_inputs, which no member reads: FR-2 L-6), code's claims are held to what the save refuses (fix round 1:
//    else save_refused, before any spend), and the most the four calls can cost is checked against the monthly limit once (spec §6.7).
//  * Final review I-1 (c), ruling T42c-d: every later job builds from the inputs call 0 stored, so a change after call 0 never ends the build.
//    Before the save the inputs are read again, and what changed (briefChanges) goes to grant_brief_save, which keeps the paid work and marks
//    the brief stale. inputs_changed is left for a change before call 0, where nothing was paid.
//  * A call already in the brief's drafts makes no model call (a job run again after its lock expired). Otherwise extract_section's order:
//    the month's limit with this call's most, the no_time guard, the call, ai_usage_add, the check (checkCall), the run row with its dropped
//    count, then the draft (grant_brief_draft_put). It then queues the next call, once.
//  * After call 3 code's claims and the four drafts are saved once (grant_brief_save), then the assessments are computed (runAssessment).
// Every failure ends the brief through grant_brief_fail, which tells the requester, the owners and the admins (carry 6): cap_reached (no
// call), inputs_changed (before call 0), save_refused, ai_off and ai_job_off (AI, or its Grants job, off for the client: FR-5, M-1), and
// job_failed (a refusal or a bad answer, which is never called again without a person, or a last try). A call with no answer is billed at
// its most and retried at most twice (T7-j). Logs hold codes and ids only.
import { aiOffCode } from "@/lib/ai/activity-words";
import { neverOpened } from "@/lib/ai/statement";
import { aiRun } from "@/lib/ai/run";
import { AI_MODELS, AiError, type AiUsage, GRANT_RESEARCH_MAX_TOKENS, GRANT_RESEARCH_TIMEOUT_MS, runAiStructured } from "@/lib/ai/step";
import type { Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { runAssessment } from "../assess/run";
import {
  assembleBrief, type BriefAnswer, briefChanges, type BriefInputs, briefInputsHash, checkCall, codeClaimFault, codeClaims, gatherBriefInputs, readDraft, toDraft,
} from "../research/brief";
import type { ProposedClaim } from "../research/check-brief";
import { briefAnswerSchema } from "../research/claims";
import * as BRIEF from "../research/prompts/brief";
import { batchReserve, type CallSize, capAllows, capCentsOf, worstCaseMicrocents } from "../research/reserve";
import { JOB_MAX_ATTEMPTS } from "./backoff";
import { CALL_ROOM_MS, outcomeOf } from "./extract-document";
import { addRun } from "./extract-section";
import { enqueueGrantJob, type GrantJobHandler, JobError } from "./queue";

const BLIND_MAX = 3; // T7-j, as extract_section: a call with no answer is retried at most twice
// shortcut: a later call's claims so far are counted at their most, each at a claim's 600 characters with its tags; count the real ones
// if the reserve proves too high
const CLAIM_LINE_MAX = 700;
// grant_brief_save's refusals, a reference key's at commit, and the sensitive-text guard's (CR020, fix round 3): this brief cannot be saved
// as it is, however often it is tried
export const REFUSED: ReadonlySet<string> = new Set(["22023", "23503", "23514", "CR020", "GR044"]);

const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);
const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
type Call = 0 | 1 | 2 | 3;
const CALLS: readonly Call[] = [0, 1, 2, 3];
function payloadOf(raw: Record<string, unknown>): { brief_id: number; call: Call } | null {
  const { brief_id, call } = raw;
  return isId(brief_id) && CALLS.includes(call as Call) ? { brief_id, call: call as Call } : null;
}

/** One call's size; the claims so far of a call not yet reached counted at their most (the claims the calls before it can keep). */
const callSize = (call: Call, inputs: BriefInputs, earlier: readonly ProposedClaim[], unknownEarlier = 0): CallSize => ({
  systemChars: BRIEF.SYSTEM.length, inputChars: BRIEF.briefInput(call, inputs, earlier).length + unknownEarlier * CLAIM_LINE_MAX, maxTokens: GRANT_RESEARCH_MAX_TOKENS.grant_brief,
});
const keptMost = (call: Call) => BRIEF.BRIEF_CALLS.slice(0, call).reduce((n, sections) => n + sections.length * BRIEF.BRIEF_MAX_CLAIMS_PER_SECTION, 0);

export const buildBrief: GrantJobHandler = async (job, { admin, deadline }) => {
  const p = payloadOf(job.payload);
  if (!p || job.client_id === null) throw new JobError("bad_payload", false);
  const clientId = job.client_id;
  const db = scopedDb(admin, clientId); // the paying account's own meter
  const { data: brief, error } = await admin.from("grant_strategy_briefs")
    .select("id, client_id, workspace_id, application_id, opportunity_id, status, inputs_hash, profile_id, profile_inputs_hash, opportunity_hash, draft_claims, test_data, build:grant_brief_build_inputs(inputs)")
    .eq("id", p.brief_id).maybeSingle();
  if (error) throw dbError("read a brief", error);
  if (!brief || brief.status !== "building") return; // reused, built or ended: nothing to do
  if (brief.client_id !== clientId) throw new JobError("bad_payload", false);

  let ended = false;
  const fail = async (code: "inputs_changed" | "cap_reached" | "save_refused" | "job_failed" | "ai_off" | "ai_job_off") => {
    ended = true;
    const { error: failError } = await admin.rpc("grant_brief_fail", { p_brief_id: brief.id, p_code: code });
    if (failError) throw dbError("end a brief", failError);
  };
  const step = `brief_${p.call}`;
  try {
    // final review I-1 (c), ruling T42c-d: the inputs call 0 read, kept on the brief, are what every later call and the save build from
    const first = brief.inputs_hash === null;
    let inputs = first || !brief.build ? await gatherBriefInputs(admin, brief.application_id) : (brief.build.inputs as unknown as BriefInputs);
    const hash = brief.inputs_hash ?? briefInputsHash(inputs);
    const run = (usage: AiUsage | null, outcome: string, code: string | null, extra: Record<string, number> = {}) =>
      addRun(admin, {
        client_id: clientId, workspace_id: brief.workspace_id, workflow: "strategy_brief", step, prompt_version: BRIEF.PROMPT_VERSION, source_hash: hash,
        opportunity_id: brief.opportunity_id, application_id: brief.application_id, brief_id: brief.id, model: usage?.model ?? null,
        input_tokens: usage?.tokens.input ?? 0, output_tokens: usage?.tokens.output ?? 0, cost_microcents: usage?.costMicrocents ?? 0, outcome, error_code: code, ...extra,
      });
    const spend = async (usage: AiUsage | null) => {
      if (!usage || usage.costMicrocents <= 0) return;
      const { error: spendError } = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
      if (spendError) console.error("grant brief cost not counted", { jobId: job.id, code: spendError.code });
    };
    const allows = async (most: number) => {
      const { data: facts, error: factsError } = await db.rpc("ai_step_facts", {});
      if (factsError) throw dbError("read the AI limit", factsError);
      const limit = facts as { used_microcents?: number; cap_cents?: number | null } | null;
      return capAllows(limit?.used_microcents ?? 0, capCentsOf(limit), most);
    };

    if (first) {
      // before any spend: the inputs the request recorded, the research the agency approved and the grant's version (final review I-1 (a):
      // the check is held by its content, in the key, so a re-check since the request builds from the newest check)
      const asked = [brief.profile_id, brief.profile_inputs_hash, brief.opportunity_hash];
      if (p.call !== 0 || [inputs.profileId, inputs.profileInputsHash, inputs.opportunityHash].some((v, i) => v !== asked[i])) return await fail("inputs_changed");
      const { data: earlier, error: reuseError } = await admin.rpc("grant_brief_reuse", { p_brief_id: brief.id, p_inputs_hash: hash, p_inputs: inputs as unknown as Json });
      if (reuseError) throw dbError("look for a brief built from the same inputs", reuseError);
      if (earlier !== null) return; // that brief is the answer; its requester is told, and this row is gone
    }

    const drafts = { ...(brief.draft_claims as Record<string, { claims: unknown; dropped: number }>) };
    const draftOf = (call: Call) => readDraft(drafts[call]?.claims, drafts[call]?.dropped ?? 0);
    if (!Object.hasOwn(drafts, String(p.call))) {
      const codes = codeClaims(inputs);
      if (p.call === 0) {
        // fix round 1 (I-1): a code claim the save would refuse ends the brief before any spend, not after four paid calls
        const fault = codeClaimFault(codes);
        if (fault !== null) {
          console.error("grant brief code claim refused", { briefId: brief.id, code: fault });
          return await fail("save_refused");
        }
        // the four calls at their most, once (spec §6.7): at the limit no call is made
        const reserve = batchReserve(CALLS.map((c) => callSize(c, inputs, codes, keptMost(c))), AI_MODELS.grant_brief);
        if (!(await allows(reserve))) {
          await run(null, "cap_reached", "cap_reached", { reserve_microcents: reserve });
          return await fail("cap_reached");
        }
      }
      const earlier = [...codes, ...CALLS.filter((c) => c < p.call).flatMap((c) => draftOf(c).claims)];
      const input = BRIEF.briefInput(p.call, inputs, earlier);
      const timeoutMs = GRANT_RESEARCH_TIMEOUT_MS.grant_brief;
      const size = { systemChars: BRIEF.SYSTEM.length, inputChars: input.length, maxTokens: GRANT_RESEARCH_MAX_TOKENS.grant_brief };
      const most = worstCaseMicrocents(size, AI_MODELS.grant_brief);
      // T23-a: the limit again before each call, since other work spends between the jobs
      if (!(await allows(most))) {
        await run(null, "cap_reached", "cap_reached", { reserve_microcents: most });
        return await fail("cap_reached");
      }
      if (Date.now() + timeoutMs > deadline + CALL_ROOM_MS) throw new JobError("no_time", true);
      let answered: { output: BriefAnswer; usage: AiUsage };
      try {
        // the customer's facts are a funding client's input, so what EN970 never sends is taken out first (funding)
        const a = await runAiStructured({ kind: "grant_brief", system: BRIEF.SYSTEM, input, schema: briefAnswerSchema, effort: BRIEF.EFFORT, timeoutMs, funding: true, run: aiRun(db, "grant_brief") });
        answered = { output: a.output, usage: { model: a.model, tokens: a.tokens, costMicrocents: a.costMicrocents } };
      } catch (caught) {
        if (!(caught instanceof AiError)) throw caught;
        // T7-j: a call with no answer (a timeout) is billed but reports no usage, so it counts its most; one whose connection never opened counts nothing
        const blind = caught.code === "AI_NO_ANSWER" && !neverOpened(caught.cause);
        const usage: AiUsage | null = blind
          ? { model: AI_MODELS.grant_brief, tokens: { input: size.systemChars + size.inputChars, output: size.maxTokens }, costMicrocents: most }
          : caught.usage;
        await spend(usage);
        await run(usage, outcomeOf(caught.code), caught.code);
        const blindRuns = async () => {
          const { data, error: runsError } = await admin.from("grant_research_runs").select("id").eq("brief_id", brief.id).eq("step", step)
            .eq("error_code", "AI_NO_ANSWER").gt("cost_microcents", 0);
          if (runsError) throw dbError("count a brief's runs", runsError);
          return (data ?? []).length;
        };
        if (caught.retryable && job.attempts <= JOB_MAX_ATTEMPTS && (!blind || (await blindRuns()) < BLIND_MAX)) throw new JobError(caught.code, true, caught.retryAfterMs);
        // FR-5 (merge review M-1): AI or its Grants job off has its own words (who can turn it back on), never "ask for it again"
        await fail(caught.code === "AI_OFF" ? "ai_off" : aiOffCode(caught.code) ? "ai_job_off" : "job_failed");
        throw new JobError(caught.code, false);
      }
      const { usage } = answered;
      await spend(usage);
      const draft = toDraft(checkCall(p.call, answered.output, inputs, earlier));
      const put = async () => {
        const { error: putError } = await admin.rpc("grant_brief_draft_put", { p_brief_id: brief.id, p_call: p.call, p_claims: draft.claims as unknown as Json, p_dropped: draft.dropped });
        if (putError) throw dbError("store a brief's draft", putError);
      };
      // the run, then the draft; a draft whose run cannot be recorded is stored all the same, so a retry never pays for the call twice
      try {
        await run(usage, "ok", null, { dropped_unsupported: draft.dropped });
      } catch (runError) {
        await put();
        throw runError;
      }
      await put();
      drafts[p.call] = draft;
    }

    if (p.call < 3) {
      // once: a job run again after its lock expired finds the next one queued (or already run) and queues no second
      const next = `brief:${brief.id}:${p.call + 1}`;
      const { data: queued, error: queuedError } = await admin.from("grant_jobs").select("id").eq("dedupe_key", next).limit(1);
      if (queuedError) throw dbError("read a brief's next job", queuedError);
      if ((queued ?? []).length === 0) await enqueueGrantJob(admin, { kind: "build_brief", payload: { brief_id: brief.id, call: p.call + 1 }, clientId, dedupeKey: next });
      return;
    }

    // the save: the risks and the cap read Research Confidence, so an application with no assessment under its check gets one first
    if (inputs.risks.confidence === null) await runAssessment(admin, brief.application_id);
    // final review I-1 (c): the inputs now, to name what changed since call 0 read them; the save keeps the paid work and marks it stale. A
    // check that now refuses a brief (ineligible, or none) is a change of the check, never a failure after the paid calls
    const now = await gatherBriefInputs(admin, brief.application_id).catch((cause: unknown) => {
      if (cause instanceof JobError && (cause.code === "ineligible" || cause.code === "not_checked")) return null;
      throw cause;
    });
    if (inputs.risks.confidence === null && now) inputs = { ...inputs, risks: { ...inputs.risks, confidence: now.risks.confidence, confidenceReasons: now.risks.confidenceReasons } };
    const save = assembleBrief({ ...inputs, testData: inputs.testData || brief.test_data }, CALLS.map(draftOf));
    const { data: last, error: lastError } = await admin.from("grant_research_runs").select("id").eq("brief_id", brief.id).eq("outcome", "ok")
      .order("id", { ascending: false }).limit(1);
    if (lastError) throw dbError("read a brief's runs", lastError);
    const { error: saveError } = await admin.rpc("grant_brief_save", {
      p_brief_id: brief.id, p: { ...save, research_run_id: last?.[0]?.id ?? null, changed: briefChanges(inputs, now) } as unknown as Json,
    });
    if (saveError) {
      if (!REFUSED.has(saveError.code ?? "")) throw dbError("save a brief", saveError);
      console.error("grant brief save refused", { briefId: brief.id, code: saveError.code });
      return await fail("save_refused");
    }
    try {
      await runAssessment(admin, brief.application_id);
    } catch (cause) {
      // the application's re-check assesses too, as startApplication does (T31-a)
      console.error("could not assess a grant application", { applicationId: brief.application_id, code: failureCode(cause) });
      await enqueueGrantJob(admin, { kind: "recheck", payload: { application_id: brief.application_id, trigger: "manual" }, clientId, dedupeKey: `recheck:application:${brief.application_id}` })
        .catch((queueCause) => console.error("could not queue a grant re-check", { applicationId: brief.application_id, code: failureCode(queueCause) }));
    }
  } catch (caught) {
    // a failure that ends the job (no retry left, or one that is never retried) ends the brief, best effort, so nobody waits for it
    const last = job.attempts > JOB_MAX_ATTEMPTS || (caught instanceof JobError && !caught.retryable);
    if (last && !ended) await fail("job_failed").catch(() => undefined);
    throw caught;
  }
};
