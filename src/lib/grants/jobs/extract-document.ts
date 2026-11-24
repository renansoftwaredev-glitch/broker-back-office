import "server-only";
// Grant intelligence Task 7 (spec §7.2, §9.3, §11; F3): the extract_document job, queued by every link and every "Read it anyway"
// (payload: the link's id). It runs with the service role the worker hands it; the document's own client's calls go through scopedDb.
//  1. grant_extraction_open: the link's file while it is still to be read (pending or awaiting the choice), in an active workspace, stored;
//     the vault's machine_read row (reason grant_extraction) is written before its key comes back. Nothing to read: the job is done.
//  2. The file from the vault bucket, opened in memory (never written to disk, Storage or a log), as the statement worker does.
//  3. scanFile (a throw is scan_failed): infected and scan_failed are blocked; unscanned follows the agency's rule (allow reads on, block
//     is blocked, ask waits for "Read it anyway" unless someone chose it). Only scanFile's own "clean" is ever stored as clean.
//  4. The text by page (text.ts); no_text, too_large and failed end there, before any spend.
//  5. The monthly AI limit with this call's most (statementReaderBlocked's rule): over it, a cap_reached run and the owners and admins told.
//  6. One call (runAiStructured grant_facts: Opus 5.5, high effort, 240 s, no retry); its cost added with ai_usage_add first, then the run,
//     the facts whose quotes are in the text (checkQuotes; one holding an ID number is withheld) saved unconfirmed through
//     grant_facts_save_extracted, and the document read. A refusal, a bad answer, a second billed call with no answer (since staff last
//     chose Try again, Task 11) or a failure on the last try ends the document failed; another failure is tried again later (the document
//     waits). Any error on the last try ends it too.
// grant_extraction_status (migration grants_ai_runs) sets each end and tells the people. Logs and codes carry no document text.
import { aiCostMicrocents } from "@/lib/ai/prices";
import { neverOpened } from "@/lib/ai/statement";
import { aiRun } from "@/lib/ai/run";
import { AI_MODELS, AiError, type AiUsage, GRANT_FACTS_MAX_TOKENS, runAiStructured } from "@/lib/ai/step";
import type { Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { fromBase64, unseal, VaultCryptoError } from "@/lib/vault/crypto";
import { documentContext, type VaultClass } from "@/lib/vault/files";
import { checkPath, openDataKey } from "@/lib/vault/server";
import { FACTS_SYSTEM, factsAnswerSchema, factsInput } from "../extract/facts-prompt";
import { checkQuotes } from "../extract/quote-check";
import { documentPages } from "../extract/text";
import { capAllows, capCentsOf } from "../research/reserve";
import { scanFile, scanVerdict } from "../scan";
import { JOB_MAX_ATTEMPTS } from "./backoff";
import { type GrantJobHandler, JobError } from "./queue";
import { GRANT_WORKER_BUDGET_MS } from "./worker";

export const EXTRACT_TIMEOUT_MS = 240_000; // [A] ruling T7-a: one call, never retried, inside the route's 300 s
// After the run's deadline the route has 300 - 35 = 265 s; a call is started only when it can end 10 s before that, for the saves.
// (Phase 3's model-calling jobs share this guard: extract-section.ts.)
export const CALL_ROOM_MS = 300_000 - GRANT_WORKER_BUDGET_MS - 10_000;
const BLIND_MAX = 2; // T7-j: billed calls with no answer per document; the second ends it

type Outcome = "ok" | "refused" | "bad_output" | "http_error" | "cap_reached";
export const outcomeOf = (code: string): Outcome => (code === "AI_REFUSED" ? "refused" : code === "AI_BAD_OUTPUT" ? "bad_output" : "http_error");
const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);

/**
 * The handler, with its scanner. `scan` is a test seam (the integration tests' other scan results); production registers extractDocument,
 * which uses scanFile.
 */
export function extractDocumentWith(deps: { scan?: typeof scanFile } = {}): GrantJobHandler {
  const scan = deps.scan ?? scanFile;
  return async (job, { admin, deadline }) => {
    const id = Number(job.payload.grant_document_id);
    if (!Number.isSafeInteger(id) || id < 1 || job.client_id === null) throw new JobError("bad_payload", false);
    const clientId = job.client_id;
    const db = scopedDb(admin, clientId);

    const end = async (scanned: string | null, text: string, more: { pages?: number; facts?: number; code?: string } = {}) => {
      const { data, error } = await db.rpc("grant_extraction_status", {
        p_grant_document_id: id,
        p_scan_status: scanned as string,
        p_text_status: text,
        p_pages: (more.pages ?? null) as number,
        p_facts: (more.facts ?? null) as number,
        p_code: (more.code ?? null) as string,
      });
      if (error) throw dbError("save a grant document's status", error);
      return data;
    };
    const spend = async (usage: AiUsage | null) => {
      if (!usage || usage.costMicrocents <= 0) return;
      const { error } = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
      if (error) console.error("grant extraction cost not counted", { jobId: job.id, code: error.code });
    };
    const record = async (usage: AiUsage | null, outcome: Outcome, code: string | null, counts = { unsupported: 0, withheld: 0 }) => {
      const { data, error } = await db.rpc("grant_ai_run_add", {
        p_grant_document_id: id,
        p_model: (usage?.model ?? null) as string,
        p_input_tokens: usage?.tokens.input ?? 0,
        p_output_tokens: usage?.tokens.output ?? 0,
        p_cost_microcents: usage?.costMicrocents ?? 0,
        p_outcome: outcome,
        p_error_code: code as string,
        p_unsupported: counts.unsupported,
        p_withheld: counts.withheld,
      });
      if (error || data === null) throw dbError("record a grant extraction run", error ?? {});
      return data;
    };

    try {
      const { data: files, error: openError } = await db.rpc("grant_extraction_open", { p_grant_document_id: id });
      if (openError) throw dbError("open a grant document", openError);
      const file = files?.[0];
      if (!file) return; // nothing to read: unlinked, archived, disposed, or read already

      // the file, in memory only
      checkPath(clientId, file.storage_path);
      const { data: blob, error: storageError } = await admin.storage.from("vault").download(file.storage_path);
      if (storageError || !blob) throw new JobError("storage", true);
      let bytes: Uint8Array;
      try {
        const dataKey = await openDataKey(fromBase64(file.wrapped_key), file.kek_version);
        bytes = await unseal(dataKey, new Uint8Array(await blob.arrayBuffer()), documentContext(file.vault_document_id, file.class as VaultClass));
      } catch (caught) {
        if (!(caught instanceof VaultCryptoError)) throw caught;
        await end(null, "failed", { code: "vault_key" }); // a wrapped key that does not open this file: tampered with, or the wrong KEK
        throw new JobError("vault_key", false);
      }

      // the malware check, then the agency's rule for a file no scanner has checked (F3)
      const scanned = await scan(bytes).catch(() => "scan_failed" as const);
      const verdict = scanVerdict(scanned, file.policy, file.acked);
      if (verdict === "blocked") return void (await end(scanned, "blocked", { code: scanned === "unscanned" ? "GR010" : scanned }));
      // a click that lands while this job runs finds it running and queues no other: the status says so ("pending"), and the job reads on
      if (verdict === "ask" && (await end(scanned, "awaiting_ack")) !== "pending") return;

      const read = await documentPages(bytes, file.mime);
      if (read.status !== "read") return void (await end(scanned, read.status, { code: read.code }));

      // the month's AI limit with this call's most: every character a token [A, never under] and the whole answer. A call with no answer
      // is billed at the same most (T7-j).
      const input = factsInput(read.pages);
      const tokens = { input: FACTS_SYSTEM.length + input.length, output: GRANT_FACTS_MAX_TOKENS };
      const most: AiUsage = { model: AI_MODELS.grant_facts, tokens, costMicrocents: aiCostMicrocents(AI_MODELS.grant_facts, tokens) };
      const { data: facts, error: factsError } = await db.rpc("ai_step_facts", {});
      if (factsError) throw dbError("read the AI limit", factsError);
      const limit = facts as { used_microcents?: number; cap_cents?: number | null } | null;
      if (!capAllows(limit?.used_microcents ?? 0, capCentsOf(limit), most.costMicrocents)) {
        await record(null, "cap_reached", "cap_reached");
        await end(scanned, "failed", { code: "cap_reached" });
        throw new JobError("cap_reached", false);
      }
      // the call starts only when it can end inside the route's time (one cut off there is billed and never counted)
      if (Date.now() + EXTRACT_TIMEOUT_MS > deadline + CALL_ROOM_MS) throw new JobError("no_time", true);

      let answered;
      try {
        // a customer's own document: a funding client's input, so what EN970 never sends is taken out first (funding)
        answered = await runAiStructured({ kind: "grant_facts", system: FACTS_SYSTEM, input, schema: factsAnswerSchema, effort: "high", timeoutMs: EXTRACT_TIMEOUT_MS, funding: true, run: aiRun(db, "grant_documents") });
      } catch (caught) {
        if (!(caught instanceof AiError)) throw caught;
        // T7-j: a call with no answer (a timeout, a dropped connection) is billed but reports no usage, so it counts its most, as the
        // statement reader's does; one whose connection never opened reached no one and counts nothing
        const blind = caught.code === "AI_NO_ANSWER" && !neverOpened(caught.cause);
        const usage = blind ? most : caught.usage;
        await spend(usage);
        await record(usage, outcomeOf(caught.code), caught.code);
        let blindRuns = 0;
        if (blind) {
          // Task 11 (T11-f): only the runs since staff last chose Try again count
          const { data: link, error: linkError } = await db.select("grant_documents", "retried_at").eq("id", id).maybeSingle();
          if (linkError) throw dbError("read a grant document's last retry", linkError);
          const since = (link as { retried_at: string | null } | null)?.retried_at ?? null;
          let counted = db
            .select("grant_ai_runs", "id")
            .eq("workspace_id", file.workspace_id)
            .eq("document_id", file.vault_document_id)
            .eq("error_code", "AI_NO_ANSWER")
            .gt("cost_microcents", 0);
          if (since) counted = counted.gt("created_at", since);
          const { data: runs, error: runsError } = await counted;
          if (runsError) throw dbError("count a grant document's runs", runsError);
          blindRuns = (runs ?? []).length;
        }
        if (caught.retryable && job.attempts <= JOB_MAX_ATTEMPTS && blindRuns < BLIND_MAX) throw new JobError(caught.code, true, caught.retryAfterMs);
        await end(scanned, "failed", { code: caught.code });
        throw new JobError(caught.code, false);
      }
      const usage: AiUsage = { model: answered.model, tokens: answered.tokens, costMicrocents: answered.costMicrocents };
      await spend(usage); // the cost first, before the facts or the status

      const { kept, unsupported, withheld } = checkQuotes(answered.output.facts, read.pages);
      const runId = await record(usage, "ok", null, { unsupported, withheld });
      const { data: saved, error: saveError } = await admin.rpc("grant_facts_save_extracted", {
        p_run_id: runId,
        p_facts: kept.map((fact) => ({
          field_key: fact.field_key,
          claim: fact.claim,
          value: fact.value,
          location: `page ${fact.page}`,
          quote: fact.quote,
          extraction_confidence: fact.confidence,
        })) as Json,
      });
      if (saveError) throw dbError("save a grant document's facts", saveError);
      await end(scanned, "read", { pages: read.pages.length, facts: saved ?? 0 });
    } catch (error) {
      // T7-m: on the last try whatever failed ends the document (best effort), so it never waits for a job that will not run again; one
      // that already ended stays as it is (grant_extraction_status changes only a document still to be read)
      if (job.attempts > JOB_MAX_ATTEMPTS) await end(null, "failed", { code: error instanceof JobError ? error.code : failureCode(error) }).catch(() => undefined);
      throw error;
    }
  };
}

export const extractDocument: GrantJobHandler = extractDocumentWith();
