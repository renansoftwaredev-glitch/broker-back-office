import "server-only";
// Grant intelligence Task 18 (spec §6, change detection 4; F4): one Grants.gov record read again in full (payload: its opportunity id). The
// daily sync's last page queues it for a record that left the posted and forecasted search, to learn its new status; later tasks queue it
// when a detail is older than DETAIL_MAX_AGE_HOURS (dedupe key fetch_detail:<id> either way).
//  * The full record is upserted with detail: true and originFor's origin; a changed one queues its re-check (saveRecord).
//  * The source has no such record any more: the row is kept as it is, with when the source said so (grant_opportunity_source_missing, fix round 3,
//    I-A: the guide of an application written on it then says the grant is no longer listed), and shows Unverified after 72 hours.
//  * A SAM.gov listing comes whole with its sync, and a staff row is typed in: neither is fetched, and the job is done.
//  * A failure retries with the backoff (the source's state is the sync's); the final one tells the owners and admins (grant_job_failed).
import { grantsGovBackend } from "../connectors/grants-gov";
import { jobErrorOf, originFor, sourceCloseDefault } from "../sources";
import { type GrantJobHandler, JobError } from "./queue";
import { saveRecord } from "./sync-grants-gov";

export const fetchDetail: GrantJobHandler = async (job, { admin, deadline }) => {
  const id = job.payload.opportunity_id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) throw new JobError("bad_payload", false);
  const { data: row, error } = await admin.from("grant_opportunities").select("source_key, source_id").eq("id", id).maybeSingle();
  if (error) throw new Error(`Could not read a grant record (database error ${error.code ?? "unknown"})`);
  if (!row || row.source_key !== "grants_gov") return;

  const backend = grantsGovBackend(undefined, { closeDefault: await sourceCloseDefault(admin, "grants_gov") });
  let record: Awaited<ReturnType<typeof backend.fetch>>;
  try {
    record = await backend.fetch(row.source_id, deadline);
  } catch (caught) {
    throw jobErrorOf("grants_gov", caught);
  }
  if (!record) {
    const { error: missing } = await admin.rpc("grant_opportunity_source_missing", { p_id: id });
    if (missing) throw new Error(`Could not record that the source has no such grant record (database error ${missing.code ?? "unknown"})`);
    return;
  }
  await saveRecord(admin, { ...record, ...originFor(backend.name === "simpler" ? "SIMPLER_GRANTS_BASE_URL" : "GRANTS_GOV_BASE_URL") }, true);
};
