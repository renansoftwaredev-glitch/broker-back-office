// Grant intelligence Task 18 (spec §4.4, §5.3, §6, §11; F4): where a sync's records came from, and each source's sync state.
//  * originFor: a record is live only when its connector read the vendor's own origin (the test override unset, or exactly that origin);
//    any other override (a mock, a test server) makes it simulated, with the origin it came from. It reads the override the connector reads
//    (testBase), so the two never disagree; in production a foreign override throws there, as the connector does.
//  * setSourceState: the source's row on grant_sources (the service role writes it directly; owners and admins read it on the Sources page).
//  * jobErrorOf and sourceFailed: a connector's failure as the job's code, and the source shown failing with it.
// Codes only, never a URL, a key or a body.
import { PERMANENT_CODES, ProviderError } from "@/lib/automation/errors";
import { isVendor, TEST_OVERRIDES, testBase } from "@/lib/connectors/test-override";
import { failureCode } from "@/lib/sync/worker";
import type { CloseDefault } from "./connectors/normalized";
import { type Admin, JobError } from "./jobs/queue";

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

/** Records the source's state now: the attempt always, the success and the record count when given; the error code is cleared when none. */
export async function setSourceState(
  admin: Admin,
  key: SourceKey,
  s: { status: "available" | "unavailable" | "failing"; reason?: string; errorCode?: string; success?: boolean; records?: number },
): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await admin
    .from("grant_sources")
    .update({
      status: s.status,
      status_reason: s.reason ?? null,
      last_error_code: s.errorCode ?? null,
      last_attempt_at: now,
      ...(s.success ? { last_success_at: now } : {}),
      ...(s.records !== undefined ? { records: s.records } : {}),
    })
    .eq("key", key);
  if (error) throw dbError("record a grant source's state", error);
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
  api_error: "the source answered with an error",
  timeout: "the source did not answer in time",
  network: "the source could not be reached",
  unreachable: "the source could not be reached",
  lock_expired: "the job ran out of time",
};

/** A job's or a source's error code in words, lower case ("the source refused the key"); the page shows the code beside it. */
export const errorWords = (code: string): string => (/^http_5\d\d$/.test(code) ? "the source had a server error" : (ERROR_WORDS[code] ?? "an error"));

export type SourceRow = { status: string; reason: string | null; errorCode: string | null; lastAttemptAt: string | null; retrieval: string };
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
 * How many sources the Sources page header says need attention: those shown warning or failing. Never the licensed database, a licence the
 * owner may never buy (ruling T3-a, spec §22 Q6); the Federal Audit Clearinghouse with no key counts, as SAM.gov with no key does.
 */
export const attentionCount = (sources: readonly (SourceRow & { key: string; needsKey: boolean; keyPresent: boolean })[]): number =>
  sources.filter((s) => s.key !== "licensed_database" && ["warning", "danger"].includes(sourceStateView(s, s).tone)).length;

export type FailedJobRow = { kind: string; attempts: number; last_error_code: string | null; finished_at: string | null; client_job: boolean };
export type FailureGroup = { kind: string; code: string | null; clientJob: boolean; count: number; lastAt: string | null; attempts: number };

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
