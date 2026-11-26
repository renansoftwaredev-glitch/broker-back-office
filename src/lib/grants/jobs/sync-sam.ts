import "server-only";
// Grant intelligence Task 18 (spec §5.2, §5.3, §11; F4): the daily SAM.gov Assistance Listings sync, every page in one job. pg_cron
// grants-sam-daily queues it at 07:30 UTC (dedupe key sync_sam:<date>).
//  * No SAM_API_KEY: the source is unavailable ("Key not set") and no request is made (spec §5.3).
//  * A key without a SAM.gov role allows 10 calls a day; at 1,000 listings a page the sync is about 3 calls, and one page() makes at most 4
//    (1 and 3 retries on a 5xx, timeout or network error). Pages are read in order, at most SAM_MAX_PAGES (the brief's 3 calls); a sync that
//    needs more stops with too_many_pages (not retried), with the reason on the Sources page. A 429 (the quota) is never retried: the job
//    stops at once and the source shows failing with quota_exceeded. Every listing already written is kept. There is no cursor across days:
//    a run that cannot finish within the quota shows failing on the Sources page (the fix is a SAM.gov role, Renan's step).
//  * Each listing is a whole record (detail: true), upserted with originFor's origin; a changed one queues its re-check (saveRecord). A page
//    whose every listing the database refuses is a shape change (shape, retried).
// Its pages are large, so the job may run past the worker's 35 s budget, inside the route's 300 s (ruling T7-a), as the extraction does.
import { samListings } from "../connectors/sam-listings";
import { originFor, setSourceState, sourceFailed, sourceRecords } from "../sources";
import { type GrantJobHandler, JobError } from "./queue";
import { savePage } from "./sync-grants-gov";

/** The most pages one daily sync reads: about 3,000 programs, inside the 10 calls a day a key without a SAM.gov role allows [A]. */
export const SAM_MAX_PAGES = 3;

// After the run's deadline the route has 300 - 35 = 265 s; calls stop 35 s before that, for the last page's saves and the job's end.
const SAM_ROOM_MS = 230_000;

export const syncSam: GrantJobHandler = async (_job, { admin, deadline }) => {
  const sam = samListings(process.env.SAM_API_KEY ?? null);
  if (!sam.available) return setSourceState(admin, "sam_listings", { status: "unavailable", reason: "Key not set" });
  let skipped = 0; // fix round 4 (review-fix3.md I-1): listings read but not saved, recorded with the success
  for (let n = 1, pages = 1; n <= pages; n++) {
    if (n > SAM_MAX_PAGES) {
      const reason = `SAM.gov lists more than ${SAM_MAX_PAGES} pages of programs; the daily sync reads ${SAM_MAX_PAGES} (the programs on them are kept).`;
      throw await sourceFailed(admin, "sam_listings", new JobError("too_many_pages", false), reason);
    }
    let page: Awaited<ReturnType<typeof sam.page>>;
    try {
      page = await sam.page(n, deadline + SAM_ROOM_MS);
    } catch (error) {
      throw await sourceFailed(admin, "sam_listings", error);
    }
    pages = page.totalPages;
    const origin = originFor("SAM_BASE_URL"); // after the call: in production a test override is refused there, as a source failure
    if (page.skipped > 0) console.error("grants sync: records skipped", { source: "sam_listings", page: n, skipped: page.skipped });
    const saved = await savePage(admin, page.records, origin, true);
    if (!saved) throw await sourceFailed(admin, "sam_listings", new JobError("shape", true));
    skipped += page.skipped + saved.refused;
  }
  await setSourceState(admin, "sam_listings", { status: "available", success: true, skipped,
    records: await sourceRecords(admin, "sam_listings", originFor("SAM_BASE_URL").data_origin) });
};
