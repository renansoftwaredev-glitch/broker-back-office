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
// cursor and counts, and lets go of the job; the next run continues it. The job is locked (180 s) while a batch runs.
//
// How long a run can take: the budget (35 s), then the call GHL is in when the deadline passes, which the GHL client cuts off 5 s
// after the deadline (it is given the deadline), then a few database writes: about 41 s, inside the route's 60 s and the 180 s lock.
//
// Every write of a job's result is guarded with status = 'running' AND the lock value this run claimed: a cancel that arrives during
// a batch is never overwritten, and neither is a job that another worker claimed after this run's lock ran out. During the batch
// the job is looked at again every 25 records (keepGoing), and the batch stops when it is no longer running or the lock is not ours.
// The GHL token is read from Vault for the batch only and is never logged or stored. Errors are logged by code, never by message
// (a message can quote a contact).

/** The most time one worker run uses for batches, shared by all the jobs it runs (see the head of this file). */
export const WORKER_BUDGET_MS = 35_000;
/** A client whose GHL requests today reached this many waits for the next UTC day (GHL's own limit is 200,000 a day). */
export const DAILY_REQUEST_CAP = 200_000;
/** More than a batch can make (35 s at the throttle's 8 a second is about 280). A batch is not started within this of the cap. */
export const BATCH_REQUEST_MARGIN = 2_000;
/** Batches in a row that stop on an unexpected error before the job is failed. */
export const MAX_FAILURES = 3;

type Admin = SupabaseClient<Database>;
type Job = Tables<"sync_jobs">;

export type WorkerDeps = {
  admin: Admin;
  /**
   * The GHL client for one batch. `throttle` is the one to give it: the worker counts the requests that pass through it.
   * `deadline` is when the batch must stop (epoch ms); the client cuts a call off 5 s after it and starts no retry past it.
   */
  createGhl: (token: string, locationId: string, hooks: { throttle: Throttle; deadline: number }) => GhlClient;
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

/**
 * Claims and runs jobs until the budget is used or there is nothing left to claim. `processed` is the number of jobs it ran a batch of:
 * a job it only paused (the daily cap, no connection, no token) is not counted.
 */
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
      await saveJob(db, job, { locked_until: null });
      break;
    }
    ran.add(job.id);
    try {
      if (await runJob({ createGhl, now }, db, job, deadline)) processed++;
    } catch (cause) {
      // The job's result could not be saved. Its lock runs out by itself and the job is claimed again.
      console.error("sync worker: could not finish a job", { jobId: job.id, code: failureCode(cause) });
    }
  }
  return { processed };
}

// ---------------------------------------------------------------- one job

type JobChanges = TablesUpdate<"sync_jobs">;

// Writes to the job only while it is still running and still locked by this run's claim: a job that was cancelled meanwhile stays
// cancelled, and one that another worker claimed after the lock ran out keeps what that worker saved.
async function saveJob(db: ScopedDb, job: Job, values: JobChanges) {
  const write = db.update("sync_jobs", values).eq("id", job.id).eq("status", "running");
  const { error } = await (job.locked_until === null ? write.is("locked_until", null) : write.eq("locked_until", job.locked_until));
  if (error) throw dbError("save a sync job", error);
}

const sameInstant = (a: string | null, b: string | null) => a !== null && b !== null && Date.parse(a) === Date.parse(b);

// True when a batch ran. A job that was only paused or failed before a batch (daily cap, no connection, no token) did not run one.
async function runJob({ createGhl, now }: Required<Pick<WorkerDeps, "createGhl" | "now">>, db: ScopedDb, job: Job, deadline: number): Promise<boolean> {
  const at = (ms: number) => new Date(ms).toISOString();
  const { data: connection, error } = await db.select("ghl_connections", "ghl_location_id, requests_today, requests_day, last_checked_at").maybeSingle();
  if (error) throw dbError("read the GoHighLevel connection", error);
  if (!connection) {
    await saveJob(db, job, { locked_until: null }); // deleted since the claim; no claim finds the job again
    return false;
  }

  // A job that did not run a batch keeps its last_batch_at: it must not go to the back of the queue for a turn it did not take.
  const today = now();
  if (connection.requests_day === utcDay(today) && connection.requests_today + BATCH_REQUEST_MARGIN >= DAILY_REQUEST_CAP) {
    await saveJob(db, job, { locked_until: at(nextUtcMidnight(today)) }); // stays running; waits for the next UTC day
    return false;
  }

  const { data: token, error: tokenError } = await db.rpc("ghl_token_read", {});
  if (tokenError) throw dbError("read the GoHighLevel token", tokenError);
  if (!token) {
    await rejected(db, job, connection.last_checked_at, "No GoHighLevel token is saved for this client", at(now()));
    return false;
  }

  // ---- the batch
  const { throttle, count } = countRequests(createThrottle());
  let outcome: { result: ExportResult } | { failure: unknown };
  try {
    const ghl = createGhl(token, connection.ghl_location_id, { throttle, deadline });
    const store = createSyncStore(db, job.id);
    const input = { mode: job.mode as SyncMode, cursor: parseCursor(job.cursor), counts: job.counts };
    // Asked every 25 records: is the job still running, and still under the lock this run claimed?
    const keepGoing = async () => {
      const { data, error: readError } = await db.select("sync_jobs", "status, locked_until").eq("id", job.id).maybeSingle();
      if (readError) throw dbError("check the sync job", readError);
      return data?.status === "running" && sameInstant(data.locked_until, job.locked_until);
    };
    const batch = { ghl, store, keepGoing };
    outcome = { result: job.direction === "import" ? await runImportBatch(batch, input, deadline) : await runExportBatch(batch, input, deadline) };
  } catch (failure) {
    outcome = { failure };
  }
  const finished = now();

  // The requests are counted whatever the batch did. A count that cannot be saved is logged and lost; the job goes on.
  if (count() > 0) {
    const { error: countError } = await db.rpc("ghl_requests_add", { p_count: count() });
    if (countError) console.error("sync worker: could not count the GoHighLevel requests", { jobId: job.id, code: countError.code });
  }

  // ---- what the batch left
  if ("result" in outcome) {
    const { result } = outcome;
    const saved = { cursor: result.cursor, counts: result.counts as unknown as NonNullable<Json>, last_batch_at: at(finished), locked_until: null, failures: 0, error: null };
    await saveJob(db, job, result.done ? { ...saved, status: "done", finished_at: at(finished) } : saved);
    return true;
  }

  const { failure } = outcome;
  const progress = interruptedProgress(failure); // how far a batch got before GHL stopped it
  const where = progress ? { cursor: progress.cursor, counts: progress.counts as unknown as NonNullable<Json> } : {};
  if (failure instanceof GhlRateLimitError) {
    // Still running: the next run after the wait continues from the saved cursor.
    await saveJob(db, job, { ...where, last_batch_at: at(finished), locked_until: at(finished + failure.retryAfterMs) });
    return true;
  }
  if (failure instanceof GhlAuthError) {
    await rejected(db, job, connection.last_checked_at, "GoHighLevel rejected the token", at(finished), where);
    return true;
  }

  const code = failureCode(failure);
  console.error("sync worker: a batch stopped on an error", { jobId: job.id, code });
  const failures = job.failures + 1;
  const stopped = { ...where, failures, error: `Stopped by an error (${code})`, last_batch_at: at(finished), locked_until: null };
  await saveJob(db, job, failures >= MAX_FAILURES ? { ...stopped, status: "failed", finished_at: at(finished) } : stopped);
  return true;
}

// The token does not work (or is gone): the job fails and the connection is marked invalid. Saving the connection again
// (saveGhlConnection) makes it usable; a new job then continues from what the failed one exported or imported.
// `checkedAt` is the connection's last_checked_at from before the batch. If the token was saved again meanwhile it has changed, and
// the new token is not the one that was rejected: the connection is left as it is (the job still fails; start a new one).
async function rejected(db: ScopedDb, job: Job, checkedAt: string | null, message: string, when: string, where: JobChanges = {}) {
  await saveJob(db, job, { ...where, status: "failed", error: message, finished_at: when, locked_until: null });
  const invalidate = db.update("ghl_connections", { status: "invalid" });
  const { error } = await (checkedAt === null ? invalidate.is("last_checked_at", null) : invalidate.eq("last_checked_at", checkedAt));
  if (error) throw dbError("mark the GoHighLevel connection invalid", error);
}
