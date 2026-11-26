import "server-only";
// Grant intelligence Task 18 (spec §5.1, §6, §11; F4): the daily Grants.gov sync, one search page a job. pg_cron grants-sync-daily queues
// page 1 at 07:00 UTC (dedupe key sync_grants_gov:<date>); each page that has more queues the next under the same day's prefix
// (sync_grants_gov:<date>:<n>), carrying the run's start (`since`). The backend is Simpler.Grants.gov when its key is set, else the legacy API
// (decision D4), with the source's cited default closing time (null for Grants.gov: ruling T15-f).
//  * Each record is upserted as search() returned it, never padded (a key it lacks keeps the stored value: rulings T13-b, T15-h), with
//    originFor's data_origin and retrieved_from (F4); the database computes the content hash (T13-a). A changed record queues its re-check.
//  * The last page queues fetch_detail for up to 50 records of this run's origin, still posted or forecasted, that this run did not see
//    (spec §6, change detection 4), most recently seen first (a record the source dropped long ago and no longer has stays behind the newer
//    ones, so it never takes every slot), and records the source available with its record count of that origin.
//  * Fix wave B (F-B1, I-5): then the last page queues the records this run's search saw that were never read in full, or changed in the
//    search since their last full read, oldest first seen first, within 300 detail fetches a UTC day (grant_detail_fetches_queue), so the
//    Finder's applicant types, funding types, amounts, cost sharing and eligibility text fill in over the days.
//  * A page whose every record the database refuses is a shape change (shape, retried): the source shows failing and the run stops there.
//  * A failed search shows the source failing with its code; the job retries with the backoff, and its final failure tells the owners and
//    admins once a day (private.grant_job_failed). Stored records are never deleted or blanked.
// Safe to run twice: an upsert of the same record changes nothing, and a queued page or fetch is deduped.
import type { Json } from "@/lib/database.types";
import { grantsGovBackend } from "../connectors/grants-gov";
import { type Origin, originFor, setSourceState, sourceCloseDefault, sourceFailed, sourceRecords } from "../sources";
import { type Admin, enqueueGrantJob, type GrantJobHandler, JobError } from "./queue";

/** At most this many records missing from a day's search are fetched in detail per run [A]; the rest wait for the next day's run. */
export const DETAIL_FETCHES_PER_RUN = 50;

const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);

/**
 * Upserts one record (as its connector returned it, plus its origin; `detail` after a full record) and queues its re-check when a field
 * changed (recheck:<id>; Task 20's handler re-checks the open applications on it). A record the database refuses (22xxx, 23xxx) is skipped and
 * logged, so one odd record never sticks a sync; null then. Else the record's id (Task 45: its program details are written under it).
 */
export async function saveRecord(admin: Admin, record: Record<string, unknown> & Origin, detail = false): Promise<number | null> {
  const { data, error } = await admin.rpc("grant_opportunity_upsert", { p: (detail ? { ...record, detail: true } : record) as Json });
  if (error && /^2[23]/.test(error.code ?? "")) {
    console.error("grants sync: a record was refused", { sourceKey: record.source_key, sourceId: record.source_id, code: error.code });
    return null;
  }
  if (error) throw dbError("save a grant record", error);
  const row = data?.[0];
  if (!row) throw dbError("save a grant record", { code: "no_row" }); // the upsert always returns its row
  if (row.changed.length > 0) {
    await enqueueGrantJob(admin, { kind: "recheck", payload: { opportunity_id: row.id }, dedupeKey: `recheck:${row.id}` });
  }
  return row.id;
}

/** Saves a page's records with their origin and says how many the database refused; null when there were some and it refused every one (a shape change
 *  in our mapping). */
export async function savePage(admin: Admin, records: Record<string, unknown>[], origin: Origin, detail = false): Promise<{ refused: number } | null> {
  let saved = 0;
  for (const record of records) if ((await saveRecord(admin, { ...record, ...origin }, detail)) !== null) saved++;
  return records.length === 0 || saved > 0 ? { refused: records.length - saved } : null;
}

/**
 * Task 4 (spec §4.1): seeds a funder for each agency code a page holds that the source has no funder for yet. A code `A-B` takes the funder of
 * code `A` as its parent (a sub-agency, else a top-level federal agency), with the sync's origin. A code that cannot be a funder key is left.
 */
export async function seedFunders(admin: Admin, records: Record<string, unknown>[], origin: Origin, sourceKey = "grants_gov"): Promise<void> {
  const names = new Map<string, string>();
  for (const r of records) {
    const code = typeof r.funder_code === "string" ? r.funder_code.trim() : "";
    if (code && !names.has(code)) names.set(code, typeof r.funder_name === "string" && r.funder_name.trim() ? r.funder_name.trim().slice(0, 300) : code);
  }
  if (names.size === 0) return;
  const prefixOf = (code: string) => (code.includes("-") ? code.split("-")[0] : null);
  const lookup = [...new Set([...names.keys(), ...[...names.keys()].map(prefixOf).filter((c): c is string => c !== null)])];
  const { data, error } = await admin.from("grant_funder_codes").select("code, funder_id").eq("source_key", sourceKey).in("code", lookup);
  if (error) throw dbError("read the funder codes", error);
  const known = new Map(data.map((c) => [c.code, c.funder_id]));
  // a code without a hyphen first, so a parent made on this page is known when its sub-agency is made (a page's order never decides)
  for (const [code, name] of [...names].sort(([a], [b]) => Number(a.includes("-")) - Number(b.includes("-")))) {
    if (known.has(code)) continue;
    const slug = code.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    if (slug.length < 2 || slug.length > 60) continue;
    const parent = prefixOf(code) === null ? undefined : known.get(prefixOf(code) as string);
    const { data: id, error: upsertError } = await admin.rpc("grant_funder_upsert", {
      p: { funder_key: `us:${slug}`, name, kind: parent === undefined ? "federal_agency" : "federal_subagency", ...(parent === undefined ? {} : { parent_funder_id: parent }), ...origin },
    });
    if (upsertError) throw dbError("save a funder", upsertError);
    const { error: setError } = await admin.rpc("grant_funder_code_set", { p_source_key: sourceKey, p_code: code, p_funder_id: id });
    if (setError) throw dbError("save a funder code", setError);
    known.set(code, id);
  }
}

export const syncGrantsGov: GrantJobHandler = async (job, { admin, deadline }) => {
  const page = job.payload.page ?? 1;
  if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1) throw new JobError("bad_payload", false);
  // the run's start: page 1 takes it, later pages carry it. shortcut: the worker's clock, not the database's; a skew only adds a few
  // detail fetches on the last page (a record upserted just after `since` by a slower clock), bounded by DETAIL_FETCHES_PER_RUN
  const since = typeof job.payload.since === "string" && !Number.isNaN(Date.parse(job.payload.since)) ? job.payload.since : new Date().toISOString();

  const backend = grantsGovBackend(undefined, { closeDefault: await sourceCloseDefault(admin, "grants_gov") });
  let result: Awaited<ReturnType<typeof backend.search>>;
  try {
    result = await backend.search(page, deadline);
  } catch (error) {
    throw await sourceFailed(admin, "grants_gov", error); // a test override in production fails here, as the connector refuses it
  }
  const origin = originFor(backend.name === "simpler" ? "SIMPLER_GRANTS_BASE_URL" : "GRANTS_GOV_BASE_URL");
  if (result.skipped > 0) console.error("grants sync: records skipped", { source: "grants_gov", page, skipped: result.skipped });
  if (!(await savePage(admin, result.records, origin))) throw await sourceFailed(admin, "grants_gov", new JobError("shape", true));
  try {
    await seedFunders(admin, result.records, origin);
  } catch {
    // a funder problem never stalls the sync: the page is saved, the next page is queued, and the codes are tried again on the next run
    console.error("grants sync: funders not seeded", { source: "grants_gov", page, code: "funder_seed_failed" });
  }

  if (result.hasMore) {
    await enqueueGrantJob(admin, { kind: "sync_grants_gov", payload: { page: page + 1, since }, dedupeKey: `sync_grants_gov:${since.slice(0, 10)}:${page + 1}` });
    return;
  }
  const { data: unseen, error } = await admin
    .from("grant_opportunities")
    .select("id")
    .eq("source_key", "grants_gov")
    .eq("data_origin", origin.data_origin)
    .in("source_status", ["posted", "forecasted"])
    .lt("retrieved_at", since)
    .order("retrieved_at", { ascending: false })
    .limit(DETAIL_FETCHES_PER_RUN);
  if (error) throw dbError("list the records the search no longer returns", error);
  for (const { id } of unseen) await enqueueGrantJob(admin, { kind: "fetch_detail", payload: { opportunity_id: id }, dedupeKey: `fetch_detail:${id}` });
  const { error: backfill } = await admin.rpc("grant_detail_fetches_queue", { p_data_origin: origin.data_origin, p_since: since });
  if (backfill) throw dbError("queue the records to read in full", backfill);
  await setSourceState(admin, "grants_gov", { status: "available", success: true, records: await sourceRecords(admin, "grants_gov", origin.data_origin) });
};
