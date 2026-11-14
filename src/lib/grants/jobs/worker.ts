import "server-only";
// Grant intelligence Task 5 (spec §11): the grant job worker. POST /api/grants/worker runs it once a minute (pg_cron grants-worker). A run
// claims one due job at a time (grant_jobs_claim: skip locked, a 6-minute lock) and runs its kind's handler, until less than 10 s of the
// 35-second budget is left or nothing is due. The job then ends through grant_job_finish: done; queued again at nextRunAt (a retryable JobError, or any other
// error, with the backoff or the JobError's Retry-After); or failed (a JobError that is not retryable, no retry left, or no handler).
// How long a run can take: the budget, then the handler that is running when it ends (it is given the deadline), then one write: inside
// the route's 300 s (a fact extraction's call takes up to 240 s, Task 7 ruling T7-a) and the 6-minute lock. A job whose lock runs out (a
// crashed run) is claimed again; handlers must be safe to run twice.
// Logs hold codes and ids only, never a payload.
import type { Database } from "@/lib/database.types";
import { failureCode } from "@/lib/sync/worker";
import { nextRunAt } from "./backoff";
import { type Admin, type GrantJob, type GrantJobHandler, type GrantJobKind, JobError } from "./queue";

/** The most time one worker run spends claiming and running jobs (spec §16). */
export const GRANT_WORKER_BUDGET_MS = 35_000;
/** No job is started with less than this of the budget left, so none begins with almost no time. */
export const GRANT_WORKER_MIN_START_MS = 10_000;

type Claimed = Database["public"]["Functions"]["grant_jobs_claim"]["Returns"][number];
type Handlers = Partial<Record<GrantJobKind, GrantJobHandler>>;

const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);

/** Claims and runs due jobs while at least 10 s of the budget is left; `started` is when the route began. `processed`: the jobs it claimed and ran. */
export async function runGrantWorker(p: { admin: Admin; started?: number; handlers: Handlers }): Promise<{ processed: number }> {
  const deadline = (p.started ?? Date.now()) + GRANT_WORKER_BUDGET_MS;
  let processed = 0;
  while (deadline - Date.now() >= GRANT_WORKER_MIN_START_MS) {
    const { data, error } = await p.admin.rpc("grant_jobs_claim", { p_limit: 1 });
    if (error) throw dbError("claim a grant job", error);
    const job = data?.[0];
    if (!job) break;
    try {
      await runOne(p.admin, p.handlers, job, deadline);
    } catch (cause) {
      // The end could not be saved: the lock runs out by itself and the job is claimed again.
      console.error("grants worker: could not finish a job", { jobId: job.id, code: failureCode(cause) });
    }
    processed++;
  }
  return { processed };
}

async function runOne(admin: Admin, handlers: Handlers, row: Claimed, deadline: number) {
  const finish = async (status: "done" | "queued" | "failed", code: string | null, runAfter: Date | null) => {
    const { error } = await admin.rpc("grant_job_finish", {
      p_id: row.id,
      p_status: status,
      p_error_code: code as string,
      p_run_after: (runAfter?.toISOString() ?? null) as string,
    });
    if (error) throw dbError("finish a grant job", error);
  };
  const job: GrantJob = { id: row.id, kind: row.kind as GrantJobKind, payload: row.payload as Record<string, unknown>, client_id: row.client_id, attempts: row.attempts };
  const handler = handlers[job.kind];
  if (!handler) {
    console.error("grants worker: no handler", { jobId: job.id, kind: job.kind });
    return finish("failed", "no_handler", null);
  }
  try {
    await handler(job, { admin, deadline });
  } catch (error) {
    const known = error instanceof JobError;
    const code = known ? error.code : failureCode(error);
    const retry = known && !error.retryable ? null : nextRunAt(job.attempts, Date.now(), known ? error.retryAfterMs : null);
    console.error("grants worker: a job failed", { jobId: job.id, kind: job.kind, code, retry: retry !== null });
    return finish(retry ? "queued" : "failed", code, retry);
  }
  return finish("done", null, null);
}
