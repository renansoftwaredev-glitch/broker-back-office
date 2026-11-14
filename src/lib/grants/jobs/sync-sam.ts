import "server-only";
// Grant intelligence Task 18 (spec §5.2, §5.3, §11; F4): the daily SAM.gov Assistance Listings sync, every page in one job. pg_cron
// grants-sam-daily queues it at 07:30 UTC (dedupe key sync_sam:<date>).
//  * No SAM_API_KEY: the source is unavailable ("Key not set") and no request is made (spec §5.3).
//  * A key without a SAM.gov role allows 10 calls a day; at 1,000 listings a page the sync is about 3 calls, and one page() makes at most 4
//    (1 and 3 retries on a 5xx, timeout or network error). Pages are read in order; a 429 (the quota) is never retried: the job stops at once,
//    the source shows failing with quota_exceeded, and every listing already written is kept. There is no cursor across days: a run that
//    cannot finish within the quota shows failing on the Sources page (the fix is a SAM.gov role, Renan's step).
//  * Each listing is a whole record (detail: true), upserted with originFor's origin; a changed one queues its re-check (saveRecord).
// Its pages are large, so the job may run past the worker's 35 s budget, inside the route's 300 s (ruling T7-a), as the extraction does.
import { samListings } from "../connectors/sam-listings";
import { originFor, setSourceState, sourceFailed, sourceRecords } from "../sources";
import type { GrantJobHandler } from "./queue";
import { saveRecord } from "./sync-grants-gov";

// After the run's deadline the route has 300 - 35 = 265 s; calls stop 35 s before that, for the last page's saves and the job's end.
const SAM_ROOM_MS = 230_000;

export const syncSam: GrantJobHandler = async (_job, { admin, deadline }) => {
  const sam = samListings(process.env.SAM_API_KEY ?? null);
  if (!sam.available) return setSourceState(admin, "sam_listings", { status: "unavailable", reason: "Key not set" });
  const origin = originFor("SAM_BASE_URL");
  for (let n = 1, pages = 1; n <= pages; n++) {
    let page: Awaited<ReturnType<typeof sam.page>>;
    try {
      page = await sam.page(n, deadline + SAM_ROOM_MS);
    } catch (error) {
      throw await sourceFailed(admin, "sam_listings", error);
    }
    pages = page.totalPages;
    if (page.skipped > 0) console.error("grants sync: records skipped", { source: "sam_listings", page: n, skipped: page.skipped });
    for (const record of page.records) await saveRecord(admin, { ...record, ...origin }, true);
  }
  await setSourceState(admin, "sam_listings", { status: "available", success: true, records: await sourceRecords(admin, "sam_listings") });
};
