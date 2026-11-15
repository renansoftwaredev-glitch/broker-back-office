import "server-only";
// Grant intelligence Task 21 (spec §9.4; F4; ruling T21-d): opening a grant's page reads a live Grants.gov record again in full when its
// detail is older than DETAIL_MAX_AGE_HOURS (search.ts detailDue). The page calls this from after(), so its render never writes; the page
// read the record through the member's own row-level security first and passes only its id. One fetch_detail job per record per
// DETAIL_MAX_AGE_HOURS: a job with its key made in that time (queued, running, done or failed) means no new one, so a record the source no
// longer has, or a failing source, is never asked for again on every view. The queue's dedupe key covers two views at once.
// Logs hold the id and a code only.
import { createAdminSupabase } from "@/lib/supabase/admin";
import { failureCode } from "@/lib/sync/worker";
import { enqueueGrantJob } from "./jobs/queue";
import { DETAIL_MAX_AGE_HOURS } from "./search";

export async function queueDetailFetch(opportunityId: number, now = new Date()): Promise<void> {
  const key = `fetch_detail:${opportunityId}`;
  try {
    const admin = createAdminSupabase();
    const since = new Date(now.getTime() - DETAIL_MAX_AGE_HOURS * 3_600_000).toISOString();
    const { data, error } = await admin.from("grant_jobs").select("id").eq("dedupe_key", key).gte("created_at", since).limit(1);
    if (error) throw new Error(`Could not read the grant jobs (database error ${error.code ?? "unknown"})`);
    if (data.length > 0) return;
    await enqueueGrantJob(admin, { kind: "fetch_detail", payload: { opportunity_id: opportunityId }, dedupeKey: key });
  } catch (cause) {
    // the page is already shown; the next daily sync or a later view tries again
    console.error("could not queue a grant detail fetch", { opportunityId, code: failureCode(cause) });
  }
}
