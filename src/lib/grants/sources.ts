// Grant intelligence Task 18 (spec §4.4, §5.3, §6, §11; F4): where a sync's records came from, and each source's sync state.
//  * originFor: a record is live only when its connector read the vendor's own origin (the test override unset, or exactly that origin);
//    any other override (a mock, a test server) makes it simulated, with the origin it came from. It reads the override the connector reads
//    (testBase), so the two never disagree; in production a foreign override throws there, as the connector does.
//  * setSourceState: the source's row on grant_sources (the service role writes it directly; owners and admins read it on the Sources page).
//  * jobErrorOf and sourceFailed: a connector's failure as the job's code, and the source shown failing with it.
// Codes only, never a URL, a key or a body.
import { PERMANENT_CODES, ProviderError } from "@/lib/automation/errors";
import { plural } from "@/lib/format";
import { isVendor, TEST_OVERRIDES, testBase } from "@/lib/connectors/test-override";
import { failureCode } from "@/lib/sync/worker";
import type { CloseDefault } from "./connectors/normalized";
import { type Admin, enqueueGrantJob, type GrantJobKind, JobError } from "./jobs/queue";

export type SourceKey = "grants_gov" | "sam_listings" | "ca_grants_portal" | "usaspending" | "nih_reporter" | "nsf_awards" | "official_documents";
type OriginVar = "GRANTS_GOV_BASE_URL" | "SIMPLER_GRANTS_BASE_URL" | "SAM_BASE_URL" | "USASPENDING_BASE_URL" | "NIH_REPORTER_BASE_URL" | "NSF_AWARDS_BASE_URL" | "CA_GRANTS_BASE_URL";
export type Origin = { data_origin: "live" | "simulated"; retrieved_from: string };

const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);

/** The data_origin and retrieved_from every upsert of this connector's records carries (F4). */
export function originFor(envVar: OriginVar): Origin {
  const base = testBase(envVar);
  if (base === null || isVendor(envVar, base)) return { data_origin: "live", retrieved_from: base ?? TEST_OVERRIDES[envVar].origins[0] };
  return { data_origin: "simulated", retrieved_from: URL.canParse(base) ? new URL(base).origin : base.slice(0, 500) };
}

/** Records the source's state now: the attempt always, the success and the record count when given; the error code is cleared when none. Fix round 4
 *  (review-fix3.md I-1): with a success, `skipped`; fix round 5 (review-fix4.md I-A): that is the listings whose id the run could not read, and `started`
 *  (epoch ms) when the run started, which grant_record_reads compares each record's last read and listing with. */
export async function setSourceState(
  admin: Admin,
  key: SourceKey,
  s: { status: "available" | "unavailable" | "failing"; reason?: string; errorCode?: string; success?: boolean; records?: number; skipped?: number; started?: number },
): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await admin
    .from("grant_sources")
    .update({
      status: s.status,
      status_reason: s.reason ?? null,
      last_error_code: s.errorCode ?? null,
      last_attempt_at: now,
      ...(s.success ? { last_success_at: now, ...(s.skipped !== undefined ? { last_run_skipped: s.skipped } : {}),
        ...(s.started !== undefined ? { last_run_started_at: new Date(s.started).toISOString() } : {}) } : {}),
      ...(s.records !== undefined ? { records: s.records } : {}),
    })
    .eq("key", key);
  if (error) throw dbError("record a grant source's state", error);
}

/** Fix round 5 (review-fix4.md I-A): marks the source's records whose ids a page listed as seen by the run that started at `started` (epoch ms), one
 *  update a page (grant_opportunities_seen, the service role's). */
export async function markSeen(admin: Admin, key: SourceKey, ids: readonly (string | null)[], started: number): Promise<void> {
  const listed = ids.filter((id): id is string => id !== null);
  if (listed.length === 0) return;
  const { error } = await admin.rpc("grant_opportunities_seen", { p_source_key: key, p_source_ids: listed, p_seen_at: new Date(started).toISOString() });
  if (error) throw dbError("mark the listings seen", error);
}

/** The run read again once, about an hour later (totalChanged); null when this run is that one. */
type Retry = { kind: GrantJobKind; payload: Record<string, unknown> } | null;

/** A whole run's end (fix round 5, review-fix4.md m-A): a run that listed nothing while records of its origin are stored is not whole, so it fails (not
 *  retried: the next daily sync reads it again; fix round 7, review-fix6.md m-3: read again once, about an hour later, as a changed total is, when the sync
 *  gives its `retry`) and no success is recorded; else the source is available with its count, its start and its listings with no id (`unnamed`). */
export async function runSucceeded(admin: Admin, key: SourceKey, origin: Origin, run: { listed: number; unnamed: number; started: number }, retry?: Retry): Promise<void> {
  const records = await sourceRecords(admin, key, origin.data_origin);
  if (run.listed === 0 && records > 0) {
    const words = `The last run listed nothing while ${plural(records, "record")} from this source ${records === 1 ? "is" : "are"} stored`;
    if (retry !== undefined) throw await totalChanged(admin, key, words, retry);
    throw await sourceFailed(admin, key, new JobError("shape", false), `${words}, so it is not counted. The next daily sync reads it again.`);
  }
  // fix round 6 (review-fix5.md m-2): nor is one that listed listings but none of the records stored before it (their ids changed form, say), or every one
  // of them would read as no longer listed. Fix round 7 (review-fix6.md I-1, m-1): stored before the last successful run started (this run's start when none
  // is recorded), so the records a failed run stored in the new form never count and every later run fails the same way, with its own code (not retried),
  // until the platform team fixes the reader. Controller (fix round 7 report): up to the last success's end, not its start, so the run after a source's
  // first success (whose records were all made by that success) is compared too
  const since = new Date(run.started).toISOString();
  const { data: last, error: lastError } = await admin.from("grant_sources").select("last_success_at").eq("key", key).single();
  if (lastError) throw dbError("read a grant source", lastError);
  const stored = async (seen: boolean) => {
    const query = admin.from("grant_opportunities").select("id", { count: "exact", head: true }).eq("source_key", key).eq("data_origin", origin.data_origin)
      .lt("created_at", last.last_success_at ?? since);
    const { count, error } = await (seen ? query.gte("source_seen_at", since) : query);
    if (error) throw dbError("count a grant source's records", error);
    return count ?? 0;
  };
  const before = run.listed > 0 ? await stored(false) : 0;
  if (before > 0 && (await stored(true)) === 0) {
    const reason = `The last run listed ${plural(run.listed, "listing")} but none of the ${plural(before, "record")} from this source stored ${last.last_success_at ? "up to its last successful run" : "before it"}, so it is not counted: their ids may have changed. Ask the platform team to check this source's reader.`;
    throw await sourceFailed(admin, key, new JobError("ids_changed", false), reason);
  }
  await setSourceState(admin, key, { status: "available", success: true, skipped: run.unnamed, started: run.started, records });
}

/** Fix round 6 (task-b456-fix-6-brief.md ruling 5): a run whose source changed while it was read (`words`: how), a daily reload mid-run, say, is no success
 *  either; it is read again once, about an hour later (`retry`: the run to queue; null when this run is that one), so the reload is not a day lost. */
export async function totalChanged(admin: Admin, key: SourceKey, words: string, retry: Retry): Promise<JobError> {
  if (retry) {
    await enqueueGrantJob(admin, { ...retry, dedupeKey: `${retry.kind}:${new Date().toISOString().slice(0, 10)}:retry`, runAfter: new Date(Date.now() + 3_600_000) });
  }
  return sourceFailed(admin, key, new JobError("shape", false), `${words}, so the run is not counted. ${retry ? "It is read again in about an hour." : "The next daily sync reads it again."}`);
}

/** The source's cited default closing time (grant_sources.default_close_*), null while it states none (F2, ruling T15-f). */
export async function sourceCloseDefault(admin: Admin, key: SourceKey): Promise<CloseDefault> {
  const { data, error } = await admin.from("grant_sources").select("default_close_time, default_close_tz").eq("key", key).single();
  if (error) throw dbError("read a grant source", error);
  return data.default_close_time && data.default_close_tz ? { time: data.default_close_time, tz: data.default_close_tz } : null;
}

/** How many records of this origin the source holds now (the sync's own: seeded fixtures and test rows are not its count). */
export async function sourceRecords(admin: Admin, key: SourceKey, origin: Origin["data_origin"]): Promise<number> {
  const { count, error } = await admin.from("grant_opportunities").select("id", { count: "exact", head: true }).eq("source_key", key).eq("data_origin", origin);
  if (error) throw dbError("count a grant source's records", error);
  return count ?? 0;
}

/**
 * A connector's failure as the job's error: the provider's code without its tag, in lower case (GRANTS_GOV_HTTP_500 is http_500, and the
 * award sources' NSF_AWARDS_SHAPE is shape, Phase 3 Task 13); a
 * SAM.gov 429 is its daily quota (quota_exceeded), which no retry today can clear. A refused request (4xx but 429) and a code that never
 * succeeds on a retry (PERMANENT_CODES: a test override in production) fail the same way again, so they are not retried either; 5xx, 429,
 * timeouts, network and shape failures wait for the backoff (or the Retry-After). The sync's own JobError passes through. Anything else
 * keeps the worker's code (DB_<sqlstate>, UNEXPECTED) and retries.
 */
export function jobErrorOf(key: SourceKey, error: unknown): JobError {
  if (error instanceof JobError) return error;
  if (!(error instanceof ProviderError)) return new JobError(failureCode(error), true);
  if (key === "sam_listings" && error.status === 429) return new JobError("quota_exceeded", false);
  const code = error.code.replace(/^(SIMPLER_GRANTS_GOV|GRANTS_GOV|SAM|USASPENDING|NIH_REPORTER|NSF_AWARDS|CA_GRANTS)_/, "").toLowerCase();
  const refused = error.status !== null && error.status >= 400 && error.status < 500 && error.status !== 429;
  return new JobError(code, !refused && !PERMANENT_CODES.has(error.code), error.retryAfterMs);
}

// ---------------------------------------------------------------- Task 24: the Sources page's words (spec §10, §11)

const ERROR_WORDS: Readonly<Record<string, string>> = {
  http_401: "the source refused the key",
  http_403: "the source refused the key",
  quota_exceeded: "the daily call limit was reached",
  too_many_pages: "the source lists more pages than the daily sync reads",
  shape: "the source's answer changed shape",
  ids_changed: "the source's listings match none of its stored records", // fix round 7 (review-fix6.md m-1): runSucceeded
  api_error: "the source answered with an error",
  timeout: "the source did not answer in time",
  network: "the source could not be reached",
  unreachable: "the source could not be reached",
  lock_expired: "the job ran out of time",
  source_not_approved: "the source's terms are not approved yet", // FR-3 (L37)
  test_set_aside: "a test run set it aside",
};

/** A job's or a source's error code in words, lower case ("the source refused the key"); the page shows the code beside it. */
export const errorWords = (code: string): string => (/^http_5\d\d$/.test(code) ? "the source had a server error" : (ERROR_WORDS[code] ?? "an error"));

export type SourceRow = { status: string; reason: string | null; errorCode: string | null; lastAttemptAt: string | null; retrieval: string };

/** Fix round 4 (review-fix3.md I-1), round 5 (review-fix4.md I-A, m-B): the listings whose id the last successful run of SAM.gov or the portal could not
 *  read (grant_sources.last_run_skipped), any of which might be a grant it no longer seems to list; null: that run did not count them. */
export const skippedWords = (n: number | null): string =>
  n === null ? "Not counted at the last sync" : n === 0 ? "None: every listing it read had an id" : `${plural(n, "listing")} with no id it could read, so a grant missing from it may still be listed`;
export type StateView = { tone: "success" | "warning" | "danger" | "neutral"; words: string };

/**
 * A source's state as the Sources page shows it. A needed key that is not set wins over what the last sync left (the next one stops on it,
 * spec §5.3); a source no sync has tried yet is not called available; a key set after a sync found none is read by the next sync.
 */
export function sourceStateView(s: SourceRow, key: { needsKey: boolean; keyPresent: boolean }): StateView {
  if (s.retrieval === "staff_entry") return { tone: "neutral", words: "Entered by staff: no sync" };
  if (key.needsKey && !key.keyPresent) return { tone: "warning", words: "Unavailable: key not set" };
  if (s.status === "failing") return { tone: "danger", words: `Failing: ${s.reason ?? errorWords(s.errorCode ?? "")}` };
  if (s.status === "unavailable") {
    if (key.needsKey && s.reason === "Key not set") return { tone: "neutral", words: "Key set since the last sync: the next daily sync uses it" };
    return { tone: "warning", words: s.reason ? `Unavailable: ${s.reason.charAt(0).toLowerCase()}${s.reason.slice(1)}` : "Unavailable" };
  }
  if (s.lastAttemptAt === null) return { tone: "neutral", words: "Not synced yet" };
  return { tone: "success", words: "Available" };
}

/**
 * Whether the Sources page header names a source as needing attention (FR-3, L35: named, not only counted): one shown warning or failing.
 * Never the licensed database, a licence the owner may never buy (ruling T3-a, spec §22 Q6), nor the Federal Audit Clearinghouse, whose card
 * says there is nothing to do until its connector is built (FR-3 fix round 1, M-2).
 */
const NOTHING_TO_DO: readonly string[] = ["licensed_database", "fac"];
export const needsAttention = (s: SourceRow & { key: string; needsKey: boolean; keyPresent: boolean }): boolean =>
  !NOTHING_TO_DO.includes(s.key) && ["warning", "danger"].includes(sourceStateView(s, s).tone);

export type FailedJobRow = { kind: string; attempts: number; last_error_code: string | null; finished_at: string | null; client_job: boolean };
export type FailureGroup = { kind: string; code: string | null; clientJob: boolean; count: number; lastAt: string | null; attempts: number };

// FR-3 (L37): a failed job as what it was, why it stopped and what to do. The research kinds' next steps are FR-1 M-1's notice words; a code
// that only the setup or the terms can clear says so, and one that clears on its own says nothing is to be done.
const JOB_WORDS: Readonly<Record<string, string>> = {
  sync_grants_gov: "Grants.gov sync", sync_sam: "SAM.gov sync", sync_ca_portal: "California Grants Portal sync", sync_awards: "Award records sync",
  fetch_detail: "Grants.gov record read again", extract_document: "Document fact reading", expire_facts: "Marking expired facts", recheck: "Eligibility re-check",
  fetch_official_document: "Official document fetch", extract_section: "Reading a section of a grant's documents", infer_profile: "Finishing the funder research",
  build_brief: "Strategy brief build", watch_page: "Official page check",
};
const DAILY = "Nothing to do: the next daily sync tries again.";
const KIND_NEXT: Readonly<Record<string, string>> = {
  sync_grants_gov: DAILY, sync_sam: DAILY, sync_ca_portal: DAILY, fetch_detail: "Nothing to do: the record is read again at the next daily sync.",
  sync_awards: "Nothing to do: funder research reads the award records again when it next runs.",
  fetch_official_document: "Open the grant's Funder research page to check its documents, and add what a document says by hand from the official page.",
  extract_section: "Open the grant's Funder research page to try again, or add the items by hand.",
  infer_profile: "Open the grant's Funder research page to start it again.",
  build_brief: "Build the brief again on its Strategy page.", recheck: "Choose Check eligibility again on the application.",
  extract_document: "Open the customer's Documents page and choose Try again.", watch_page: "Nothing to do: the page is checked again at its next check.",
};
const CODE_NEXT: Readonly<Record<string, string>> = {
  http_401: "The source's key needs checking: see its card above.", http_403: "The source's key needs checking: see its card above.",
  quota_exceeded: DAILY, // a page cap is each sync's own, so its next step is keyed by kind and code
  "sync_sam:too_many_pages": "A SAM.gov role raises the number of pages read: see SAM.gov's setup above.",
  "sync_ca_portal:too_many_pages": "The grants on the pages read are kept. Reading more pages is a change to the sync: contact support.",
  source_not_approved: "The platform owner approves its terms on its card above. Nothing is read from it until then.", test_set_aside: "Nothing to do: it was test data.",
  ids_changed: "Ask the platform team to check this source's reader.", // fix round 7 (m-1): the next daily sync fails the same way until then
  // review of fix round 7 (m-A): a changed total or an empty portal page is read again within the hour; the card says so
  "sync_sam:shape": "Nothing to do: it is read again within the hour or at the next daily sync.",
  "sync_ca_portal:shape": "Nothing to do: it is read again within the hour or at the next daily sync.",
};
const SUPPORT = "If it keeps failing, contact support.";
export function failureWords(kind: string, code: string | null): { job: string; cause: string; next: string } {
  const known = code !== null && (/^http_5\d\d$/.test(code) || Object.hasOwn(ERROR_WORDS, code));
  const cause = code === null ? "It stopped with no error code." : known ? `${errorWords(code)}.` : "It stopped on an error with no plain words yet.";
  const next = (code !== null && (CODE_NEXT[`${kind}:${code}`] ?? CODE_NEXT[code])) || [KIND_NEXT[kind], !known && !KIND_NEXT[kind]?.startsWith("Nothing") ? SUPPORT : null].filter(Boolean).join(" ") || SUPPORT;
  return { job: JOB_WORDS[kind] ?? "A grant job", cause: cause.charAt(0).toUpperCase() + cause.slice(1), next };
}

/** Failed jobs (newest first) grouped by kind, code and whose they are, each with how many and the newest one's time and tries. Pure. */
export function groupFailures(jobs: readonly FailedJobRow[]): FailureGroup[] {
  const groups = new Map<string, FailureGroup>();
  for (const j of jobs) {
    const key = `${j.kind}|${j.last_error_code ?? ""}|${j.client_job}`;
    const g = groups.get(key);
    if (g) g.count += 1;
    else groups.set(key, { kind: j.kind, code: j.last_error_code, clientJob: j.client_job, count: 1, lastAt: j.finished_at, attempts: j.attempts });
  }
  return [...groups.values()];
}

/** A sync's failure: the source shows failing with its code (and `reason`, the words the Sources page shows); the returned JobError is the job's. */
export async function sourceFailed(admin: Admin, key: SourceKey, error: unknown, reason?: string): Promise<JobError> {
  const failure = jobErrorOf(key, error);
  await setSourceState(admin, key, { status: "failing", errorCode: failure.code, reason });
  return failure;
}
