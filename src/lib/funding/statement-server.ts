import "server-only";
// Task F1-3b (funding spec §16.1 step 4, §16.3, §16.5, §16.6, §18.3; C404): the bank-statement reader's worker. It runs without a user, with
// the service role the route hands it, one read a run (pg_cron calls the route every minute; runs at once take different reads):
//  1. statement_read_claim: one due read across clients, leased for 6 minutes (a run that ends with no result goes back once, then fails);
//  2. statement_read_key: the wrapped key of that read's file only, while it holds the read; the sealed file from the vault bucket, opened in
//     memory (never written to disk, Storage or a log), as signing's store does;
//  3. the checks before the call (statement-scan.ts checkPdf: a PDF, not locked, at most 60 pages, the text-layer scan), one scan at a time
//     in this process (C404: the scan's memory check may measure the whole process);
//  4. the reader's own block rule (statementReaderBlocked: the lender hub, the monthly AI limit with this file's most, the key);
//  5. one call (src/lib/ai/statement.ts readStatement, in the time this run has left), its cost added with ai_usage_add right after it,
//     before anything else (C404); a timed-out call adds its billed estimate (M8);
//  6. the summary (summarizeRead) saved through statement_read_save, or the read failed through statement_read_fail with its code, its cost
//     and the retry rule: only a retryable error, tried again 1, 5 and 15 minutes later (§16.3).
// Logs carry codes and ids only: never a file, page text, number or key (§16.3, §19). C487: a failed scan or call also logs one line with the
// read's id, the step that failed and the error's name and message (statement-scan.ts ScanFailure, callFailure below).
import type Anthropic from "@anthropic-ai/sdk";
import { APIError } from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { jobOffCode } from "@/lib/ai/activity-words";
import { readStatement, statementReaderBlocked } from "@/lib/ai/statement";
import { aiRun } from "@/lib/ai/run";
import { AiError, type AiUsage } from "@/lib/ai/step";
import type { Database, Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { fromBase64, unseal, VaultCryptoError } from "@/lib/vault/crypto";
import { documentContext, type VaultClass } from "@/lib/vault/files";
import { checkPath, openDataKey } from "@/lib/vault/server";
import { checkPdf, type PdfCheck, SCAN_DEADLINE_MS } from "./statement-scan";
import { FLAG_WORDS, type Flag, readFailureWords, type SavedPeriod, type StatementPeriod, summarizeRead, verifyPayees } from "./statements";

type Admin = SupabaseClient<Database>;
type Claimed = Database["public"]["Functions"]["statement_read_claim"]["Returns"][number];
export type WorkerResult = { read: number | null; outcome?: "read" | "retry" | "failed" | "lost" };

export const WORKER_BUDGET_MS = 290_000; // [A] inside the route's 300 s (maxDuration), under the 6-minute lease
const SAVE_MARGIN_MS = 15_000; // [A] kept after the call for the cost, the summary and the save
export const RETRY_MINUTES = [1, 5, 15] as const; // [A] §16.3: 3 tries after the first

/** When a read that failed on its `attempts`-th try is tried again: 1, 5 and 15 minutes after the first three tries; null after that. */
export function retryAt(attempts: number, now = Date.now()): string | null {
  const wait = RETRY_MINUTES[attempts - 1];
  return wait === undefined ? null : new Date(now + wait * 60_000).toISOString();
}

/** The code a failed call leaves on its read: "unreadable" (the plain words, statements.ts READ_WORDS) for a 413 or a too-dense PDF's 400. */
export const failureCode = (error: AiError): string => (readFailureWords(error) ? "unreadable" : error.code === "AI_OFF" ? "AI001" : error.code); // AIO-1: AI off keeps its words

// The run's record on the read of a call that was billed: no content, only the model, tokens and cost, and the file's facts
const record = (usage: AiUsage | null, estimated: boolean, file: { sha256: string; pageCount: number; pagesScanned: number[] }) =>
  usage && {
    model: usage.model,
    input_tokens: usage.tokens.input,
    output_tokens: usage.tokens.output,
    cost_microcents: usage.costMicrocents,
    estimated,
    file_sha256: file.sha256,
    page_count: file.pageCount,
    pages_scanned: file.pagesScanned,
  };

// One scan at a time in this process (C404): where a Node has no Worker.getHeapStatistics, the scan's memory check measures the process
let scanning: Promise<unknown> = Promise.resolve();
function scanOne(bytes: Uint8Array, deadlineMs: number): Promise<PdfCheck> {
  const run = scanning.then(() => checkPdf(bytes, { deadlineMs }));
  scanning = run.catch(() => undefined);
  return run;
}

// the code only, in the form the route's log reads (sync/worker.ts failureCode): a database message can quote a row
const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "UNKNOWN"})`);

// C487: a failed call as the log line holds it: the API's error type, and its code, request id and the API's own message (it names the
// request's fault, never the file), on one line, capped. A refusal or a bad answer has no API error: its code only.
function callFailure(error: AiError): { name: string; message: string } {
  const api = error.cause instanceof APIError ? error.cause : null;
  const body = api?.error as { error?: { message?: unknown } } | undefined;
  const said = typeof body?.error?.message === "string" ? body.error.message : "";
  const message = [error.code, api?.requestID && `request ${api.requestID}`, said].filter(Boolean).join(": ");
  return { name: api?.type ?? error.name, message: message.replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 200) };
}

/** One run: claims one due read and reads it. `started`: when the route began (the run's time is counted from it). */
export async function runStatementWorker(p: { admin: Admin; client?: Anthropic; started?: number }): Promise<WorkerResult> {
  const { data, error } = await p.admin.rpc("statement_read_claim");
  if (error) throw dbError("claim a statement read", error);
  const read = data?.[0];
  if (!read) return { read: null };
  return { read: read.id, outcome: await readOne(p.admin, read, (p.started ?? Date.now()) + WORKER_BUDGET_MS, p.client) };
}

async function readOne(admin: Admin, read: Claimed, deadline: number, client?: Anthropic): Promise<NonNullable<WorkerResult["outcome"]>> {
  const db = scopedDb(admin, read.client_id);
  const fail = async (code: string, run: object | null, retry: string | null) => {
    const { data, error } = await admin.rpc("statement_read_fail", { p_read_id: read.id, p_code: code, p_usage: run as Json, p_retry_at: retry as string });
    if (error) throw dbError("fail a statement read", error);
    return data ? (retry ? "retry" : "failed") : "lost";
  };
  const spend = async (usage: AiUsage | null) => {
    if (!usage || usage.costMicrocents <= 0) return;
    const { error } = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
    if (error) console.error("statement read cost not counted", { read: read.id, code: error.code });
  };

  // the file, in memory only
  const { data: keys, error: keyError } = await admin.rpc("statement_read_key", { p_read_id: read.id });
  if (keyError) throw dbError("take a statement's key", keyError);
  const key = keys?.[0];
  if (!key) return "lost"; // no longer held: discarded, its lease ended, or the file disposed of
  checkPath(read.client_id, key.storage_path);
  const { data: blob, error: storageError } = await admin.storage.from("vault").download(key.storage_path);
  if (storageError || !blob) return fail("STORAGE", null, retryAt(read.attempts));
  let bytes: Uint8Array;
  try {
    const dataKey = await openDataKey(fromBase64(key.wrapped_key), key.kek_version);
    bytes = await unseal(dataKey, new Uint8Array(await blob.arrayBuffer()), documentContext(read.vault_document_id, key.class as VaultClass));
  } catch (caught) {
    if (!(caught instanceof VaultCryptoError)) throw caught;
    return fail("VAULT_KEY", null, null); // a wrapped key that does not open this file: tampered with, or the wrong KEK
  }

  // the checks before the call: no spend when they fail
  const check = await scanOne(bytes, Math.max(0, Math.min(SCAN_DEADLINE_MS, deadline - Date.now() - SAVE_MARGIN_MS)));
  if (!check.ok) {
    if (check.failed) console.error("statement read failed", { read: read.id, ...check.failed }); // C487: the step, never the file
    return fail(check.refusal === "pages" ? "FN006" : check.refusal, null, null);
  }
  const scanned = check.scan.filter((page) => page.text).map((page) => page.page);
  const file = { sha256: check.sha256, pageCount: check.pageCount, pagesScanned: scanned };
  const { data: facts, error: factsError } = await db.rpc("ai_step_facts", {});
  if (factsError) throw dbError("read the AI limit", factsError);
  const limit = facts as { used_microcents?: number; cap_cents?: number | null; ai_off?: boolean; jobs_off?: string[] } | null;
  if (limit?.ai_off === true) return fail("AI001", null, null); // AIO-1 B3: AI turned off for the client (CODE_MESSAGES.AI001; the door refuses it too)
  // AIO-1 fix round 1, item 12: Bank statement reading turned off (CODE_MESSAGES names the job; the door refuses it too)
  if (limit?.jobs_off?.includes("statement")) return fail(jobOffCode("statement"), null, null);
  // Ruling EN970 (F2-P): a null cap is none (our own agency's client); a missing one is $0 (fail closed)
  const cap = limit?.cap_cents === undefined ? 0 : limit.cap_cents;
  const blocked = statementReaderBlocked({ lenderHub: read.lender_hub, pages: check.pageCount, used_microcents: limit?.used_microcents ?? 0, cap_cents: cap }, client);
  if (blocked) return fail(blocked, null, null);

  let result;
  try {
    result = await readStatement({ pdf: bytes, pageCount: check.pageCount, client, timeoutMs: deadline - Date.now() - SAVE_MARGIN_MS, run: aiRun(db, "statement") });
  } catch (caught) {
    if (!(caught instanceof AiError)) throw caught;
    console.error("statement read failed", { read: read.id, step: "call", ...callFailure(caught) }); // C487
    await spend(caught.usage);
    const estimated = caught.code === "AI_NO_ANSWER" && caught.usage !== null;
    return fail(failureCode(caught), record(caught.usage, estimated, file), caught.retryable ? retryAt(read.attempts) : null);
  }
  await spend(result.usage); // C404: the cost first, before the summary or the save

  // AIO-1 B16: a payee its page does not hold word for word is dropped, never shown (one flag names the pages)
  const verified = verifyPayees(result.answer, check.texts);
  const summary = summarizeRead(verified.answer, check);
  const { data: elsewhere, error: shaError } = await db
    .select("statement_reads", "id")
    .eq("file_sha256", `\\x${check.sha256}`)
    .eq("status", "read")
    .neq("opportunity_id", read.opportunity_id)
    .limit(1);
  if (shaError) throw dbError("look for the same file", shaError);
  const flags: Flag[] = [
    ...summary.flags,
    ...(verified.flag ? [verified.flag] : []),
    ...((elsewhere ?? []).length ? [{ kind: "same_file" as const, page: null, detail: `${FLAG_WORDS.same_file}: this file was also read on another deal of this client.` }] : []),
  ];
  const { data: saved, error: saveError } = await admin.rpc("statement_read_save", {
    p_read_id: read.id,
    p_periods: summary.periods as unknown as Json,
    p_flags: flags as unknown as Json,
    p_usage: record(result.usage, false, { ...file, pagesScanned: summary.pages_scanned }) as Json,
  });
  if (saveError) throw dbError("save a statement read", saveError);
  return saved ? "read" : "lost";
}

type ReadRow = { id: number; file_sha256: string; page_count: number; pages_scanned: number[]; vault_document_id: number };
// statement_periods' columns as StatementPeriod names them, and the read
const PERIOD_COLUMNS =
  "read_id, account_last4, period_start, period_end, beginning_cents, beginning_page, ending_cents, ending_page, deposits_cents, deposits_page, " +
  "withdrawals_cents, withdrawals_page, non_sales_cents, non_sales_pages, balance_sum_cents, balance_days, balance_pages, lowest_balance_cents, " +
  "nsf_dates, nsf_pages, negative_dates, negative_pages, positions, unread_pages";

/**
 * Every saved period of a deal with its read (proposeFigures' input: the six numbers are worked out from these each time, I5), read with
 * the caller's client: a member's session reads them only with the vault grant (G1). The file's name is the vault document's.
 */
export async function dealPeriods(db: Admin, opportunityId: number): Promise<SavedPeriod[]> {
  const { data: reads, error } = await db.from("statement_reads").select("id, file_sha256, page_count, pages_scanned, vault_document_id").eq("opportunity_id", opportunityId).eq("status", "read");
  if (error) throw dbError("read the statement reads", error);
  const list = (reads ?? []) as ReadRow[];
  if (list.length === 0) return [];
  const [periods, docs] = await Promise.all([
    db.from("statement_periods").select(PERIOD_COLUMNS).eq("opportunity_id", opportunityId).in("read_id", list.map((r) => r.id)).order("id"),
    db.from("vault_documents").select("id, file_name").in("id", list.map((r) => r.vault_document_id)),
  ]);
  if (periods.error) throw dbError("read the statement periods", periods.error);
  if (docs.error) throw dbError("read the statements' names", docs.error);
  const byRead = new Map(list.map((r) => [r.id, r]));
  const names = new Map((docs.data ?? []).map((d) => [d.id, d.file_name]));
  return ((periods.data ?? []) as unknown as (StatementPeriod & { read_id: number })[]).map((period) => {
    const r = byRead.get(period.read_id)!;
    return { ...period, file: names.get(r.vault_document_id) ?? "", file_sha256: r.file_sha256, page_count: r.page_count, pages_scanned: r.pages_scanned };
  });
}
