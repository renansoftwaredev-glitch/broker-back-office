import { createHash, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Tables, TablesUpdate } from "@/lib/database.types";
import type { GhlClient } from "@/lib/ghl/client";
import { createThrottle, type Throttle } from "@/lib/ghl/throttle";
import { GhlAuthError, GhlRateLimitError, GhlRequestError } from "@/lib/ghl/types";
import { parseCursor, type SyncMode } from "./cursor";
import { interruptedProgress, runExportBatch, type ExportResult } from "./export";
import { runImportBatch } from "./import";
import { scopedDb, type ScopedDb } from "./scoped-db";
import { createSyncStore } from "./store";

// The sync worker (spec section 7): POST /api/worker calls runWorker once a minute (pg_cron, migration worker_cron).
//
// A run claims jobs one at a time (claim_sync_job: never-run jobs first, then the job that ran longest ago, so every client's job
// gets its turn) and runs one batch of each, until the shared budget is used. A job's batch stops at the run's deadline, saves its
// cursor and counts, and lets go of the job; the next run continues it. The job is locked while a batch runs.
//
// Every write of a job's result is guarded with status = 'running', so a cancel that arrives during a batch is never overwritten.
// The GHL token is read from Vault for the batch only and is never logged or stored. Errors are logged by code, never by message
// (a message can quote a contact).

/** The most time one worker run uses, shared by all the jobs it runs. */
export const WORKER_BUDGET_MS = 45_000;
/** A client whose GHL requests today reached this many waits for the next UTC day (GHL's own limit is 200,000 a day). */
export const DAILY_REQUEST_CAP = 200_000;
/** Batches in a row that stop on an unexpected error before the job is failed. */
export const MAX_FAILURES = 3;

type Admin = SupabaseClient<Database>;
type Job = Tables<"sync_jobs">;

export type WorkerDeps = {
  admin: Admin;
  /** The GHL client for one batch. `throttle` is the one to give it: the worker counts the requests that pass through it. */
  createGhl: (token: string, locationId: string, throttle: Throttle) => GhlClient;
  now?: () => number;
  budgetMs?: number;
};

// ---------------------------------------------------------------- helpers

/** Whether an Authorization header is `Bearer <secret>`. Both sides are hashed first, so the buffers compared have equal length. */
export function bearerMatches(header: string | null, secret: string): boolean {
  const token = /^Bearer (.+)$/i.exec(header ?? "")?.[1];
  if (!token || !secret) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(token), digest(secret));
}

/** The UTC calendar date of a time, as ghl_connections.requests_day holds it. */
export const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The start of the UTC day after the one `ms` is in. */
export function nextUtcMidnight(ms: number): number {
  const day = new Date(ms);
  return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1);
}

/**
 * What goes in a log or in sync_jobs.error for an unexpected failure: a code, never the message (a message can quote a contact).
 * The sync's own database errors say "(database error <code>)" and hold nothing else.
 */
export function failureCode(error: unknown): string {
  if (error instanceof GhlRequestError) return error.status ? `GHL_HTTP_${error.status}` : "GHL_UNREACHABLE";
  const database = error instanceof Error ? /\(database error (\w+)\)/.exec(error.message)?.[1] : undefined;
  return database ? `DB_${database}` : "UNEXPECTED";
}

/** A throttle that counts the requests taken through it (a retry counts too, as it does against GHL's limit). */
export function countRequests(base: Throttle): { throttle: Throttle; count: () => number } {
  let requests = 0;
  return {
    throttle: {
      async take() {
        requests++;
        await base.take();
      },
    },
    count: () => requests,
  };
}

const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);

// ---------------------------------------------------------------- the run

/** Claims and runs jobs until the budget is used or there is nothing left to claim. `processed` is the number of jobs it ran a batch of. */
export async function runWorker({ admin, createGhl, now = Date.now, budgetMs = WORKER_BUDGET_MS }: WorkerDeps): Promise<{ processed: number }> {
  const deadline = now() + budgetMs;
  const ran = new Set<number>();
  let processed = 0;

  while (now() < deadline) {
    const { data, error } = await admin.rpc("claim_sync_job");
    if (error) throw dbError("claim a sync job", error);
    const job = data?.[0];
    if (!job) break;

    const db = scopedDb(admin, job.client_id);
    if (ran.has(job.id)) {
      // Back again in the same run: its batch stopped on an error and let go of it. Retrying now would only fail again at once
      // (and use up its three failures in a second), so it is let go of and the next run tries it.
      await saveJob(db, job.id, { locked_until: null });
      break;
    }
    ran.add(job.id);
    processed++;
    try {
      await runJob({ createGhl, now }, db, job, deadline);
    } catch (cause) {
      // The job's result could not be saved. Its lock runs out by itself and the job is claimed again.
      console.error("sync worker: could not finish a job", { jobId: job.id, code: failureCode(cause) });
    }
  }
  return { processed };
}

// ---------------------------------------------------------------- one job

type JobChanges = TablesUpdate<"sync_jobs">;

// Writes to the job only while it is still running: a job that was cancelled meanwhile stays cancelled.
async function saveJob(db: ScopedDb, jobId: number, values: JobChanges) {
  const { error } = await db.update("sync_jobs", values).eq("id", jobId).eq("status", "running");
  if (error) throw dbError("save a sync job", error);
}

async function runJob({ createGhl, now }: Required<Pick<WorkerDeps, "createGhl" | "now">>, db: ScopedDb, job: Job, deadline: number) {
  const at = (ms: number) => new Date(ms).toISOString();
  const { data: connection, error } = await db.select("ghl_connections", "ghl_location_id, requests_today, requests_day").maybeSingle();
  if (error) throw dbError("read the GHL connection", error);
  if (!connection) return void (await saveJob(db, job.id, { locked_until: null })); // deleted since the claim; no claim finds the job again

  const today = now();
  if (connection.requests_day === utcDay(today) && connection.requests_today >= DAILY_REQUEST_CAP) {
    await saveJob(db, job.id, { locked_until: at(nextUtcMidnight(today)), last_batch_at: at(today) }); // stays running; waits for the next UTC day
    return;
  }

  const { data: token, error: tokenError } = await db.rpc("ghl_token_read", {});
  if (tokenError) throw dbError("read the GHL token", tokenError);
  if (!token) return rejected(db, job.id, "No GHL token is saved for this client", at(now()));

  // ---- the batch
  const { throttle, count } = countRequests(createThrottle());
  let outcome: { result: ExportResult } | { failure: unknown };
  try {
    const ghl = createGhl(token, connection.ghl_location_id, throttle);
    const store = createSyncStore(db, job.id);
    const input = { mode: job.mode as SyncMode, cursor: parseCursor(job.cursor), counts: job.counts };
    outcome = { result: job.direction === "import" ? await runImportBatch({ ghl, store }, input, deadline) : await runExportBatch({ ghl, store }, input, deadline) };
  } catch (failure) {
    outcome = { failure };
  }
  const finished = now();

  // The requests are counted whatever the batch did. A count that cannot be saved is logged and lost; the job goes on.
  if (count() > 0) {
    const { error: countError } = await db.rpc("ghl_requests_add", { p_count: count() });
    if (countError) console.error("sync worker: could not count the GHL requests", { jobId: job.id, code: countError.code });
  }

  // ---- what the batch left
  if ("result" in outcome) {
    const { result } = outcome;
    const saved = { cursor: result.cursor, counts: result.counts as unknown as NonNullable<Json>, last_batch_at: at(finished), locked_until: null, failures: 0, error: null };
    return saveJob(db, job.id, result.done ? { ...saved, status: "done", finished_at: at(finished) } : saved);
  }

  const { failure } = outcome;
  const progress = interruptedProgress(failure); // how far a batch got before GHL stopped it
  const where = progress ? { cursor: progress.cursor, counts: progress.counts as unknown as NonNullable<Json> } : {};
  if (failure instanceof GhlRateLimitError) {
    // Still running: the next run after the wait continues from the saved cursor.
    return saveJob(db, job.id, { ...where, last_batch_at: at(finished), locked_until: at(finished + failure.retryAfterMs) });
  }
  if (failure instanceof GhlAuthError) return rejected(db, job.id, "GHL rejected the token", at(finished), where);

  const code = failureCode(failure);
  console.error("sync worker: a batch stopped on an error", { jobId: job.id, code });
  const failures = job.failures + 1;
  const stopped = { ...where, failures, error: `Stopped by an error (${code})`, last_batch_at: at(finished), locked_until: null };
  await saveJob(db, job.id, failures >= MAX_FAILURES ? { ...stopped, status: "failed", finished_at: at(finished) } : stopped);
}

// The token does not work (or is gone): the job fails and the connection is marked invalid. Saving the connection again
// (saveGhlConnection) makes it usable; a new job then continues from what the failed one exported or imported.
async function rejected(db: ScopedDb, jobId: number, message: string, when: string, where: JobChanges = {}) {
  await saveJob(db, jobId, { ...where, status: "failed", error: message, finished_at: when, locked_until: null });
  const { error } = await db.update("ghl_connections", { status: "invalid" });
  if (error) throw dbError("mark the GHL connection invalid", error);
}
