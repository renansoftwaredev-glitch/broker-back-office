import "server-only";
// Grant intelligence Task 20 (spec §9.6; Task 18 handover): the re-check job. Two payloads:
//  * { application_id, trigger }: queued by the database when a fact, a review, a rule or a staff record changes
//    (private.grant_recheck_enqueue) and by the daily retry; one check of that application (runCheck), as the worker (no actor). One whose
//    grant closed since it was queued saves nothing and is done (ruling T23-c).
//  * { opportunity_id }: the sync's, for a record whose fields changed (saveRecord, recheck:<id>); it queues one job per open application on
//    it (grant_recheck_fanout), so each runs and fails on its own, for its own client.
// Anything else is a bad payload and fails at once. A failure retries with the backoff; the final one tells the owners and admins
// (grant_job_failed), and private.grant_rechecks_retry queues it again at the next daily sync.
// Phase 3 Task 31 (spec §4.7): each saved check is assessed again (runAssessment); until then the application reads "Being recalculated".
import { runAssessment } from "../assess/run";
import { CHECK_TRIGGERS, type CheckTrigger, runCheck } from "../check-service";
import { type GrantJobHandler, JobError } from "./queue";

const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

export const recheck: GrantJobHandler = async (job, { admin }) => {
  const { application_id: applicationId, opportunity_id: opportunityId, trigger } = job.payload;
  if (isId(opportunityId) && applicationId === undefined) {
    const { error } = await admin.rpc("grant_recheck_fanout", { p_opportunity_id: opportunityId });
    if (error) throw new Error(`Could not queue the re-checks of a grant record (database error ${error.code ?? "unknown"})`);
    return;
  }
  if (!isId(applicationId) || !CHECK_TRIGGERS.includes(trigger as CheckTrigger)) throw new JobError("bad_payload", false);
  const { checkId } = await runCheck(admin, applicationId, trigger as CheckTrigger, null);
  if (checkId !== null) await runAssessment(admin, applicationId); // a closed grant saved no check: its assessment stands
};
