import "server-only";
// Phase 3 Task 24 (spec §6.1 S6a and S6b, §6.6, §6.7, §8; ruling P3-12; task-24-carries.md): the infer_profile job writes one version of a
// grant's research profile (grant_profile_save) from what is stored. Payload { opportunity_id, final, requested_by, refresh? }; the job's
// client_id is the account that pays.
//  * While a listing of the grant has no detail_done_at and its award sync is still queued or running, the job ends with awards_pending and
//    queues itself again AWARD_WAIT_MS later: no pattern is computed over half a set, and no version is written.
//  * The published items are every section's stored answers, read through Task 23's helpers (carry 1) and sectionResult; the patterns are
//    computePatterns over every award linked to the grant. A grant with no section read yet writes nothing.
//  * The analysis is one grant_infer call over the published items and patterns, cached under their hashes (spec §6.6). A cached answer is
//    used by any job, at no cost and whatever the limit (carry 7), so an assembly whose inputs did not change says what the last one said. Only
//    a final or refresh job calls the model, in extract_section's order: the month's limit with the call's most, the no_time guard, the call,
//    ai_usage_add, the run, then the answer cached. At the limit: one cap_reached run (its writer tells owners and admins), no call, and the
//    profile written without analysis; the job ends done with cap_reached. A refusal or a bad answer is recorded and never called again
//    without a person (spec §6.7); a call with no answer is billed at its most and retried at most twice (T7-j).
// Logs hold codes and ids only.
import { neverOpened } from "@/lib/ai/statement";
import { AI_MODELS, AiError, type AiUsage, GRANT_RESEARCH_MAX_TOKENS, GRANT_RESEARCH_TIMEOUT_MS, runAiStructured } from "@/lib/ai/step";
import type { Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { computePatterns } from "../awards/patterns";
import { cacheKey } from "../research/cache-key";
import { type InferItem, inferAnswerSchema } from "../research/claims";
import { analysisRefs, assembleProfile, checkAnalysis } from "../research/profile";
import * as EXTRACT from "../research/prompts/extract";
import * as INFER from "../research/prompts/infer";
import * as SUPPORT from "../research/prompts/support";
import { capAllows, worstCaseMicrocents } from "../research/reserve";
import { JOB_MAX_ATTEMPTS } from "./backoff";
import { CALL_ROOM_MS, outcomeOf } from "./extract-document";
import { addRun, cached, type ExtractedItem, put, sectionOutputs, sectionResult, type UnclearItem, versionContext } from "./extract-section";
import { type Admin, enqueueGrantJob, type GrantJob, type GrantJobHandler, JobError } from "./queue";

export const AWARD_WAIT_MS = 5 * 60_000; // [A] how long an assembly waits before it looks at the award sync again
const BLIND_MAX = 3; // T7-j, as extract_section: a call with no answer is retried at most twice
type InferOutput = { items: InferItem[] };

const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);
const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

type Payload = { opportunity_id: number; final: boolean; requested_by: string | null; refresh: boolean };
function payloadOf(raw: Record<string, unknown>): Payload | null {
  const { opportunity_id, final } = raw;
  const requested = raw.requested_by ?? null;
  const refresh = raw.refresh ?? false;
  if (!isId(opportunity_id) || typeof final !== "boolean" || typeof refresh !== "boolean" || (requested !== null && typeof requested !== "string")) return null;
  return { opportunity_id, final, requested_by: requested, refresh };
}

/** Whether a listing of the grant has not finished its award details while its sync is still queued or running. */
async function awardsSyncing(admin: Admin, listings: readonly string[]): Promise<boolean> {
  if (listings.length === 0) return false;
  const { data: done, error } = await admin.from("grant_award_listings").select("listing").in("listing", listings).not("detail_done_at", "is", null);
  if (error) throw dbError("read a grant's award listings", error);
  const pending = listings.filter((l) => !(done ?? []).some((d) => d.listing === l));
  if (pending.length === 0) return false;
  const { data: syncing, error: syncError } = await admin.from("grant_jobs").select("id").eq("kind", "sync_awards").in("status", ["queued", "running"])
    .in("payload->>listing", pending).limit(1);
  if (syncError) throw dbError("read a grant's award sync", syncError);
  return (syncing ?? []).length > 0;
}

// The job ends done with its code, then a fresh copy (its own tries, the same dedupe key, now free) waits AWARD_WAIT_MS: a job that only
// waits never spends the tries a real failure needs.
async function waitForAwards(admin: Admin, job: GrantJob): Promise<void> {
  const { data: row, error } = await admin.from("grant_jobs").select("dedupe_key").eq("id", job.id).single();
  if (error) throw dbError("read an assembly job", error);
  const { error: finishError } = await admin.rpc("grant_job_finish", { p_id: job.id, p_status: "done", p_error_code: "awards_pending", p_run_after: null as unknown as string });
  if (finishError) throw dbError("end an assembly job", finishError);
  await enqueueGrantJob(admin, { kind: "infer_profile", payload: job.payload, clientId: job.client_id, dedupeKey: row.dedupe_key ?? undefined, runAfter: new Date(Date.now() + AWARD_WAIT_MS) });
}

type Read = {
  extracted: ExtractedItem[];
  unclear: UnclearItem[];
  dropped_unsupported: number;
  read: number;
  total: number;
  versions: { id: number; text_hash: string; title: string; live: boolean }[]; // the versions with a section read
};
/** The stored answers of every section the model may read of the grant's own documents (shared, or the grant's agency's: never another agency's note). */
async function readDocuments(admin: Admin, grant: { id: number; owner_agency_id: number | null }): Promise<Read> {
  const { data: docs, error } = await admin.from("grant_knowledge_items").select("current_version_id, owner_agency_id").eq("opportunity_id", grant.id)
    .not("current_version_id", "is", null).order("id");
  if (error) throw dbError("read a grant's documents", error);
  const out: Read = { extracted: [], unclear: [], dropped_unsupported: 0, read: 0, total: 0, versions: [] };
  for (const doc of docs ?? []) {
    if (doc.owner_agency_id !== null && doc.owner_agency_id !== grant.owner_agency_id) continue;
    const ctx = await versionContext(admin, doc.current_version_id!);
    if (!ctx?.sections.length) continue;
    out.total += ctx.sections.length;
    let read = 0;
    for (const s of ctx.sections) {
      const { extract, support } = await sectionOutputs(admin, ctx, s);
      if (!extract) continue;
      read++;
      const result = sectionResult(extract, support);
      out.extracted.push(...result.kept);
      out.unclear.push(...result.unclear);
      out.dropped_unsupported += result.dropped_unsupported;
    }
    out.read += read;
    if (read > 0) out.versions.push({ id: ctx.version.id, text_hash: ctx.version.text_hash, title: ctx.doc.title, live: ctx.origin === "live" });
  }
  return out;
}

export const inferProfile: GrantJobHandler = async (job, { admin, deadline }) => {
  const p = payloadOf(job.payload);
  if (!p || job.client_id === null) throw new JobError("bad_payload", false);
  const clientId = job.client_id;
  const db = scopedDb(admin, clientId); // the paying account's own rows and meter
  const { data: grant, error: grantError } = await admin.from("grant_opportunities").select("id, owner_agency_id, assistance_listings").eq("id", p.opportunity_id).maybeSingle();
  if (grantError) throw dbError("read a grant", grantError);
  if (!grant) return; // gone
  if (await awardsSyncing(admin, grant.assistance_listings)) return await waitForAwards(admin, job);

  const docs = await readDocuments(admin, grant);
  if (docs.read === 0) return; // nothing read yet: no statement can be written
  const patterns = await computePatterns(admin, grant.id);
  let live = docs.versions.every((v) => v.live);
  if (live && patterns.length > 0) {
    const { data: test, error } = await admin.from("grant_awards").select("id").in("id", patterns[0]!.award_ids).neq("data_origin", "live").limit(1);
    if (error) throw dbError("read the award records' origin", error);
    live = (test ?? []).length === 0;
  }
  const origin = live ? "live" : "simulated";
  let asOf: string | null = null; // the oldest listing read: every award number is at least this fresh
  if (grant.assistance_listings.length > 0) {
    const { data: listed, error } = await admin.from("grant_award_listings").select("listed_at").in("listing", grant.assistance_listings).not("listed_at", "is", null);
    if (error) throw dbError("read the award listings' dates", error);
    asOf = (listed ?? []).map((l) => l.listed_at!.slice(0, 10)).sort()[0] ?? null;
  }

  // ---------------------------------------------------------------- the analysis: cached, or one call by a final or refresh job
  const refs = analysisRefs(docs.extracted, patterns);
  const key = cacheKey({
    step: "infer", prompt_version: INFER.PROMPT_VERSION, schema_version: INFER.SCHEMA_VERSION, model: AI_MODELS.grant_infer, effort: INFER.EFFORT,
    item_hashes: refs.items.map((r) => r.hash), pattern_hashes: refs.patterns.map((r) => r.hash), origin,
  });
  const run = (usage: AiUsage | null, outcome: string, code: string | null, extra: Record<string, number> = {}) =>
    addRun(admin, {
      client_id: clientId, workflow: "profile_infer", step: "infer", prompt_version: INFER.PROMPT_VERSION, source_hash: key, opportunity_id: grant.id,
      model: usage?.model ?? null, input_tokens: usage?.tokens.input ?? 0, output_tokens: usage?.tokens.output ?? 0, cost_microcents: usage?.costMicrocents ?? 0,
      outcome, error_code: code, ...extra,
    });
  const spend = async (usage: AiUsage | null) => {
    if (!usage || usage.costMicrocents <= 0) return;
    const { error } = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
    if (error) console.error("grant research cost not counted", { jobId: job.id, code: error.code });
  };
  const queuedAt = async () => {
    const { data: row, error } = await admin.from("grant_jobs").select("created_at").eq("id", job.id).single();
    if (error) throw dbError("read an assembly job", error);
    return row.created_at;
  };
  // spec §6.7 (T23 I-2): the last call for these inputs under this prompt gave no answer, before this job was queued
  const lastFailed = async () => {
    const { data, error } = await admin.from("grant_research_runs").select("outcome").eq("step", "infer").eq("source_hash", key).eq("prompt_version", INFER.PROMPT_VERSION)
      .neq("outcome", "cap_reached").lt("created_at", await queuedAt()).order("id", { ascending: false }).limit(1);
    if (error) throw dbError("read the last analysis run", error);
    return (data?.[0]?.outcome ?? "ok") !== "ok";
  };
  const blindRuns = async () => {
    const { data, error } = await db.select("grant_research_runs", "id").eq("step", "infer").eq("source_hash", key).eq("error_code", "AI_NO_ANSWER").gt("cost_microcents", 0).gte("created_at", await queuedAt());
    if (error) throw dbError("count the analysis runs", error);
    return (data ?? []).length;
  };

  let ended: string | null = null; // the code the job ends done with
  let failed: JobError | null = null; // thrown once the profile is saved
  let answer: InferOutput | null = refs.items.length + refs.patterns.length > 0 ? await cached<InferOutput>(admin, key) : null;
  if (!answer && refs.items.length + refs.patterns.length > 0 && (p.final || p.refresh)) {
    const system = INFER.SYSTEM;
    const input = INFER.inferInput(refs.items.map(({ id, part, text }) => ({ id, part, text })), refs.patterns.map(({ id, text }) => ({ id, text })));
    const timeoutMs = GRANT_RESEARCH_TIMEOUT_MS.grant_infer;
    const size = { systemChars: system.length, inputChars: input.length, maxTokens: GRANT_RESEARCH_MAX_TOKENS.grant_infer };
    const most = worstCaseMicrocents(size, AI_MODELS.grant_infer);
    const limit = async () => {
      const { data: facts, error } = await db.rpc("ai_step_facts", {});
      if (error) throw dbError("read the AI limit", error);
      return facts as { used_microcents?: number; cap_cents?: number } | null;
    };
    if (p.requested_by === null && (await lastFailed())) ended = "not_retried"; // waits for a person
    else if (!(await limit().then((l) => capAllows(l?.used_microcents ?? 0, l?.cap_cents ?? 0, most)))) {
      await run(null, "cap_reached", "cap_reached", { reserve_microcents: most });
      ended = "cap_reached";
    } else {
      if (Date.now() + timeoutMs > deadline + CALL_ROOM_MS) throw new JobError("no_time", true);
      try {
        const answered = await runAiStructured({ kind: "grant_infer", system, input, schema: inferAnswerSchema, effort: INFER.EFFORT, timeoutMs });
        const usage: AiUsage = { model: answered.model, tokens: answered.tokens, costMicrocents: answered.costMicrocents };
        await spend(usage);
        answer = answered.output;
        // the run, then the answer in the cache; an answer whose run cannot be recorded is cached all the same (as extract_section)
        let runId: number;
        try {
          runId = await run(usage, "ok", null, { dropped_unsupported: checkAnalysis(answer.items, refs.context).dropped });
        } catch (error) {
          await put(admin, key, "infer", answer, null);
          throw error;
        }
        await put(admin, key, "infer", answer, runId).catch(() => put(admin, key, "infer", answer, runId));
      } catch (caught) {
        if (!(caught instanceof AiError)) throw caught;
        // T7-j: a call with no answer (a timeout) is billed but reports no usage, so it counts its most; one whose connection never opened counts nothing
        const blind = caught.code === "AI_NO_ANSWER" && !neverOpened(caught.cause);
        const usage: AiUsage | null = blind
          ? { model: AI_MODELS.grant_infer, tokens: { input: size.systemChars + size.inputChars, output: size.maxTokens }, costMicrocents: most }
          : caught.usage;
        await spend(usage);
        await run(usage, outcomeOf(caught.code), caught.code);
        if (caught.retryable && job.attempts <= JOB_MAX_ATTEMPTS && (!blind || (await blindRuns()) < BLIND_MAX)) throw new JobError(caught.code, true, caught.retryAfterMs);
        failed = new JobError(caught.code, false); // the profile is still written, without analysis
      }
    }
  }
  const analysis = answer ? checkAnalysis(answer.items, refs.context) : { kept: [], dropped: 0 };

  // ---------------------------------------------------------------- the version
  const built = assembleProfile({ extracted: docs.extracted, unclear: docs.unclear, patterns, analysis: analysis.kept, documents: docs.versions.map((v) => v.title) });
  const { error: saveError } = await admin.rpc("grant_profile_save", {
    p: {
      opportunity_id: grant.id, data_origin: origin, items: built.items, source_version_ids: docs.versions.map((v) => v.id),
      source_text_hashes: docs.versions.map((v) => v.text_hash),
      prompt_versions: { extract: EXTRACT.PROMPT_VERSION, support: SUPPORT.PROMPT_VERSION, ...(answer ? { infer: INFER.PROMPT_VERSION } : {}) },
      sections_read: docs.read, sections_total: docs.total, as_of: asOf, published_count: built.published_count, inferred_count: built.inferred_count,
      dropped_unsupported: docs.dropped_unsupported + analysis.dropped, dropped_unclear: docs.unclear.length, unclear_items: docs.unclear,
      client_id: clientId, requested_by: p.requested_by,
    } as unknown as Json,
  });
  if (saveError) throw dbError("save a grant's research", saveError);
  if (failed) throw failed;
  if (ended) {
    const { error } = await admin.rpc("grant_job_finish", { p_id: job.id, p_status: "done", p_error_code: ended, p_run_after: null as unknown as string });
    if (error) throw dbError("end an assembly job", error);
  }
};
