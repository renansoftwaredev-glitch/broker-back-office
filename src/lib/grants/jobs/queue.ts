import "server-only";
// Grant intelligence Task 5 (spec §4.5, §11): the grant job queue's types and its TypeScript entry. Every background grant job (fact
// extraction, the Grants.gov and SAM.gov syncs, detail fetches, fact expiry, eligibility re-checks) is a grant_jobs row that the worker
// (worker.ts) claims and hands to its kind's handler (handlers.ts). A payload holds ids only, never text.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database.types";

export type Admin = SupabaseClient<Database>; // the service-role client the route hands in, as the sync worker's

export type GrantJobKind = "sync_grants_gov" | "sync_sam" | "fetch_detail" | "extract_document" | "expire_facts" | "recheck"
  | "fetch_official_document" | "extract_section" | "infer_profile" | "build_brief" | "sync_awards" | "sync_ca_portal" | "watch_page"
  // Phase 4: the writer's jobs (writer spec §7.1)
  | "write_outline" | "write_section" | "build_budget" | "review_proposal";
export type GrantJob = { id: number; kind: GrantJobKind; payload: Record<string, unknown>; client_id: number | null; attempts: number };

/** A handler's failure. `retryable` false fails the job at once; `retryAfterMs` (a 429's Retry-After) replaces the backoff. */
export class JobError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
    readonly retryAfterMs: number | null = null,
  ) {
    super(code); // the code only: a message can quote what the job read
    this.name = "JobError";
  }
}

/** `deadline` (epoch ms) is when the worker's run ends: a handler stops by then, and must be safe to run twice (a lock can run out). */
export type GrantJobHandler = (job: GrantJob, ctx: { admin: Admin; deadline: number }) => Promise<void>;

/** Queues a job and returns its id; a `dedupeKey` held by a queued or running job returns that job's id instead. */
export async function enqueueGrantJob(
  admin: Admin,
  job: { kind: GrantJobKind; payload: Record<string, unknown>; clientId?: number | null; dedupeKey?: string; runAfter?: Date },
): Promise<number> {
  const { data, error } = await admin.rpc("grant_job_enqueue", {
    p_kind: job.kind,
    p_payload: job.payload as Json,
    p_client_id: (job.clientId ?? null) as number,
    p_dedupe_key: (job.dedupeKey ?? null) as string,
    p_run_after: (job.runAfter?.toISOString() ?? null) as string,
  });
  if (error) throw new Error(`Could not queue a grant job (database error ${error.code ?? "unknown"})`);
  return data;
}
