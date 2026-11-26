import "server-only";
// Grant intelligence Phase 3 Task 45 (spec §5.6, §4.9; F4; rulings T45-a, T45-b): the daily California Grants Portal sync, one page a job.
// pg_cron grants-ca-portal-daily queues offset 0 at 09:30 UTC (dedupe key sync_ca_portal:<date>), and only while the source is approved;
// each page that has more queues the next a second later (sync_ca_portal:<date>:<offset>), so the portal gets at most one request a second.
//  * A source the platform owner has not approved is never called: the job ends failed (source_not_approved, not retried), as the award and
//    document jobs do, and grant_job_failed tells only the platform owner, as a setup step (fix round 1, M-1).
//  * Each row is upserted whole (detail: true) with originFor's data_origin and retrieved_from (F4: a mock's rows are simulated, never
//    verified); a changed one queues its re-check (saveRecord). Then its program details (grant_program_details_set, ruling T45-a): whether
//    the date may be a letter-of-intent deadline, and the coverage (state). A California record is a public record under the 72-hour rule,
//    not a staff program: no verification row, no flag.
//  * A page none of whose rows parses (ca-portal.ts), or whose every row the database refuses, is a shape change (shape, retried). A failed
//    request shows the source failing with its code; the job retries with the backoff, and its final failure tells the owners and admins once
//    a day. Stored rows are never deleted.
//  * Fix round 1 (M-7): at most CA_MAX_PAGES pages a day. The cap's last page is saved; when the portal holds more, the sync stops there with
//    too_many_pages (not retried) and the reason on the Sources page, as the SAM.gov sync does.
//  * The last page records the source available with its record count of that origin. Rows the portal no longer lists stay as they were and
//    show Unverified after 72 hours.
// Safe to run twice: an upsert of the same record and the same details change nothing, and a queued page is deduped.
import type { Json } from "@/lib/database.types";
import { CA_PAGE_SIZE, caPortal } from "../discovery/ca-portal";
import { originFor, setSourceState, sourceFailed, sourceRecords } from "../sources";
import { enqueueGrantJob, type GrantJobHandler, JobError } from "./queue";
import { saveRecord } from "./sync-grants-gov";

const GAP_MS = 1_000; // the next page's request at least a second after this one's
/** The most pages one daily sync reads (fix round 1, M-7): 5,000 rows, about 2.5 times the 2,035 recorded [A]. */
export const CA_MAX_PAGES = 50;
const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);

export const syncCaPortal: GrantJobHandler = async (job, { admin, deadline }) => {
  const offset = job.payload.offset ?? 0;
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || offset % CA_PAGE_SIZE !== 0) throw new JobError("bad_payload", false);
  // fix round 4 (review-fix3.md I-1): the rows the run's earlier pages read but did not save, carried to its last page, which records them with the success
  const before = job.payload.skipped ?? 0;
  if (typeof before !== "number" || !Number.isSafeInteger(before) || before < 0) throw new JobError("bad_payload", false);
  const { data: usable, error } = await admin.rpc("grant_source_usable", { p_key: "ca_grants_portal" });
  if (error) throw dbError("read a source's approval", error);
  if (usable !== true) throw new JobError("source_not_approved", false);

  let page: Awaited<ReturnType<ReturnType<typeof caPortal>["page"]>>;
  try {
    page = await caPortal().page(offset, deadline);
  } catch (failure) {
    throw await sourceFailed(admin, "ca_grants_portal", failure); // a test override in production fails here, as the client refuses it
  }
  const origin = originFor("CA_GRANTS_BASE_URL");
  if (page.skipped > 0) console.error("grants sync: records skipped", { source: "ca_grants_portal", offset, skipped: page.skipped });
  let saved = 0;
  for (const { opportunity, details } of page.rows) {
    const id = await saveRecord(admin, { ...opportunity, ...origin }, true);
    if (id === null) continue;
    saved++;
    const { error: detailsError } = await admin.rpc("grant_program_details_set", { p_opportunity_id: id, p: details as Json });
    if (detailsError) throw dbError("save a grant's program details", detailsError);
  }
  if (page.rows.length > 0 && saved === 0) throw await sourceFailed(admin, "ca_grants_portal", new JobError("shape", true));
  const skipped = before + page.skipped + page.rows.length - saved;

  const next = offset + CA_PAGE_SIZE;
  if (next < page.total && next >= CA_MAX_PAGES * CA_PAGE_SIZE) {
    const reason = `The California Grants Portal lists more than ${CA_MAX_PAGES} pages of grants; the daily sync reads ${CA_MAX_PAGES} (the grants on them are kept).`;
    throw await sourceFailed(admin, "ca_grants_portal", new JobError("too_many_pages", false), reason);
  }
  if (next < page.total) {
    await enqueueGrantJob(admin, {
      kind: "sync_ca_portal", payload: { offset: next, skipped }, dedupeKey: `sync_ca_portal:${new Date().toISOString().slice(0, 10)}:${next}`, runAfter: new Date(Date.now() + GAP_MS),
    });
    return;
  }
  await setSourceState(admin, "ca_grants_portal", { status: "available", success: true, skipped, records: await sourceRecords(admin, "ca_grants_portal", origin.data_origin) });
};
