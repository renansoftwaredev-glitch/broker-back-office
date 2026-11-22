// Usage: npx tsx --conditions=react-server scripts/grants-smoke.ts --target local [--keep] [--only ca_grants_portal]
// LOCAL ONLY. Grant intelligence Task 26 (spec §13.1; R5, F4): the live smoke run, run by hand. It checks the real Grants.gov legacy API
// against the mappers and one real sync page against this worktree's local database, then writes docs/grants/smoke/<UTC date>.md.
// (--conditions=react-server: the sync job imports "server-only", which throws outside a server build.)
//  * Refuses, before any client exists and before any request: unless NEXT_PUBLIC_SUPABASE_URL (and SUPABASE_URL when set) is a local
//    address; then while any grants base-URL override is set, even to the vendor's own origin (F4: a live run reaches only the real
//    origin); then unless localServiceClient confirms the API port of supabase/config.toml and the running stack's own key.
//  * Every request passes a guard that allows only the legacy API's search2 and fetchOpportunity, the details call grants.gov's record page
//    makes for a numeric id (Task 15 report), the record pages, Simpler's search and detail, SAM.gov's search and listing pages, and the
//    local Supabase API. An attachment file is never requested.
//  * Writes only what one syncGrantsGov page writes (live rows from https://api.grants.gov). The page-2 job that page queues is removed
//    when this run queued it, so the local worker reads no more pages.
//  * Ruling T26-a: the test suites share this database, so before the page writes, each id it names is read with its origin; after the
//    checks, the rows the page wrote (new, or replaced: their retrieved_at moved) are deleted as the local superuser, with their
//    requirements and change rows (on delete cascade), and so are the jobs this run queued. A row an application refers to is refused (restrict) and kept. The report lists each id,
//    its origin before the run and what became of it. --keep skips the deletion.
//  * Gate 3A: so are the funders the page's sync created (seedFunders: one for each Grants.gov code the page names that had none before the
//    page wrote, made after the run started), with their codes, unless another record refers to one; a funder that was already there is never
//    the run's. The report lists each with what became of it.
//  * Simpler.Grants.gov and SAM.gov run only when their key is set (SIMPLER_GRANTS_API_KEY, SAM_API_KEY, after .env.local), with at most
//    3 SAM.gov API calls (10 a day without a SAM.gov role). No model is called.
//  * Phase 3 Task 17: one small keyless query each to USAspending, NIH RePORTER and NSF Award Search through the real clients (default base
//    URLs, one client per source), mapped and field-checked. NSF is not called while nsfDown (Friday 22:00 to Sunday 12:00, New York).
//  * Phase 3 Task 45 (carry 4): the California Grants Portal check runs the real client and mapper on the page recorded live (LIVE CHECK 6),
//    served from its file: no request reaches data.ca.gov and nothing is written. --only ca_grants_portal runs that check alone (no other
//    source is called) and writes docs/grants/smoke/<UTC date>-phase-3-ca_grants_portal.md.
//  * No env value is printed or written: the report is refused if it would hold a key-like value from the environment.
// Exit: 0 when no check failed, 1 when one did (the report is written either way), 2 on a bad argument or a refusal (nothing was called).
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { mapDetail, mapSearchHit } from "@/lib/grants/connectors/grants-gov-legacy";
import { mapDetail as mapSimplerDetail, simplerBackend } from "@/lib/grants/connectors/grants-gov-simpler";
import type { NormalizedOpportunity, SearchOpportunity } from "@/lib/grants/connectors/normalized";
import { mapListing } from "@/lib/grants/connectors/sam-listings";
import { caPortal } from "@/lib/grants/discovery/ca-portal";
import { nihReporter } from "@/lib/grants/awards/nih-reporter";
import { nsfAwards, nsfDown } from "@/lib/grants/awards/nsf-awards";
import { usaspending } from "@/lib/grants/awards/usaspending";
import type { Admin } from "@/lib/grants/jobs/queue";
import { syncGrantsGov } from "@/lib/grants/jobs/sync-grants-gov";
import { isLocalUrl, localServiceClient } from "./shared";

export const COMMAND = "npx tsx --conditions=react-server scripts/grants-smoke.ts --target local";
const LEGACY = "https://api.grants.gov";
const SIMPLER = "https://api.simpler.grants.gov";
const SAM = "https://api.sam.gov";
// The call grants.gov's record page makes for a numeric id (its own script, Task 15 report): the page itself is a shell that answers 200
const DETAILS = "https://apply07.grants.gov/grantsws/rest/opportunity/details";
const UA = { "User-Agent": "TrifectaCRM-grants/1.0" };
const GRANTS_OVERRIDES = ["GRANTS_GOV_BASE_URL", "SIMPLER_GRANTS_BASE_URL", "SAM_BASE_URL", "USASPENDING_BASE_URL", "NIH_REPORTER_BASE_URL", "NSF_AWARDS_BASE_URL"] as const;
// Generic queries confirmed live 2026-11-16 (the Task 11 and 12 fixtures): Assistance Listing 47.084 (NSF), NIH core project R41AI188982, NSF award 2550729
const AWARD_QUERY = { listing: "47.084", nih: "R41AI188982", nsf: "2550729" } as const;
// Task 15 review Minors 2 and 3: a posted hit whose search closeDate was "" (tests/fixtures/grants/grants-gov/search2-posted-page2.json)
const EMPTY_CLOSE = { id: "103313", number: "NOAA-OAR-CPO-2012-2003041" };
const FIVE_MINUTES = 5 * 60_000;
const TIMEOUT_MS = 60_000;
const MIGRATION = "supabase/migrations/20261114001300_grants_opportunities.sql";
const ALLOWED: readonly (readonly [string, RegExp])[] = [
  [LEGACY, /^\/v1\/api\/(search2|fetchOpportunity)$/],
  ["https://apply07.grants.gov", /^\/grantsws\/rest\/opportunity\/details$/],
  ["https://grants.gov", /^\/search-results-detail\/\d{1,12}$/],
  [SIMPLER, /^\/v1\/opportunities\/(search|\d{1,12})$/],
  [SAM, /^\/assistance-listings\/v1\/search$/],
  ["https://sam.gov", /^\/fal\/[0-9A-Za-z-]{8,64}\/view$/],
  ["https://api.usaspending.gov", /^\/api\/v2\/(search\/spending_by_award\/|awards\/ASST_[A-Za-z0-9_.-]{1,200}\/)$/],
  ["https://api.reporter.nih.gov", /^\/v2\/projects\/search$/],
  ["https://api.nsf.gov", /^\/services\/v1\/awards\.json$/],
];

type Env = Readonly<Record<string, string | undefined>>;
export type Check = { name: string; result: "pass" | "fail" | "not run" | "owed"; detail: string };
export type Call = { step: string; method: string; endpoint: string; at: string; status: number | string };
export type Coverage = { id: string; from: string; present: string[]; missing: string[] };
export type Cleanup = { source_id: string; before: string | null; outcome: string };
export type SourceRow = {
  source: string; endpoint: string; at: string; status: number | string; present: string[]; missing: string[]; result: "pass" | "fail" | "not run"; detail: string;
};
export type Run = {
  date: string; startedAt: string; finishedAt: string; checks: Check[]; calls: Call[]; coverage: Coverage[]; notes: string[]; keep: boolean; cleanup: Cleanup[];
  sources: SourceRow[]; only?: string;
};
export type SyncRow = { source_id: string; data_origin: string; retrieved_from: string | null; retrieved_at: string };
export type RowState = { data_origin: string; retrieved_at: string };

// ---------------------------------------------------------------- pure parts (tests/unit/grants/smoke-report.test.ts)

const empty = (v: unknown): boolean => v == null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The grants base-URL overrides that are set (blank reads as unset); a live run refuses to start while any is. */
export const refusedOverrides = (env: Env): string[] => GRANTS_OVERRIDES.filter((name) => !empty(env[name]));

/** A key from the environment, trimmed; null when unset or blank. */
export const keyOf = (env: Env, name: string): string | null => env[name]?.trim() || null;

/** Every key-like value in the environment (a name with KEY, SECRET, TOKEN or PASSWORD, 8 characters or more), trimmed. */
export const secretValues = (env: Env): string[] =>
  Object.entries(env).flatMap(([name, v]) => (/KEY|SECRET|TOKEN|PASSWORD/i.test(name) && (v?.trim().length ?? 0) >= 8 ? [v!.trim()] : []));

/** Throws, quoting nothing, when the text holds one of the values. */
export function assertNoSecrets(text: string, secrets: readonly string[]): void {
  if (secrets.some((s) => text.includes(s))) throw new Error("The text holds a key value from the environment, so it is not written or printed.");
}

/** Whether the smoke run may request this address: the listed endpoints and pages, and the local Supabase API (exact origin). */
export function allowedRequest(url: string, localOrigin: string): boolean {
  if (!URL.canParse(url)) return false;
  const u = new URL(url);
  return u.origin === localOrigin || ALLOWED.some(([origin, path]) => u.origin === origin && path.test(u.pathname));
}

/** private.grant_opportunity_fields() as the migration states it: the fields every source record maps to. */
export function opportunityFields(sql: string): string[] {
  const body = /create function private\.grant_opportunity_fields\(\)[\s\S]*?select array\[([\s\S]*?)\];/.exec(sql)?.[1];
  if (!body) throw new Error(`Could not read private.grant_opportunity_fields() from ${MIGRATION}`);
  return [...body.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
}

/** The fields a record states (false and 0 included) and the ones it does not (null, blank, an empty list or left out), in `fields` order. */
export function fieldCoverage(record: Readonly<Record<string, unknown>>, fields: readonly string[]): { present: string[]; missing: string[] } {
  return { present: fields.filter((f) => !empty(record[f])), missing: fields.filter((f) => empty(record[f])) };
}

/**
 * A search record against the detail of the same record, over `fields`: blanked (the search carries an empty value where the detail states
 * one: the T15-h rule says never), differs (the daily search and the detail fetch would overwrite each other) and omitted (the search
 * leaves the key out, so the stored detail value stays). A field neither states is not listed.
 */
export function compareSearchDetail(search: Readonly<Record<string, unknown>>, detail: Readonly<Record<string, unknown>>, fields: readonly string[]) {
  const out = { blanked: [] as string[], differs: [] as string[], omitted: [] as string[] };
  for (const f of fields) {
    if (!(f in search)) {
      if (!empty(detail[f])) out.omitted.push(f);
    } else if (empty(search[f])) {
      if (!empty(detail[f])) out.blanked.push(f);
    } else if (!same(search[f], detail[f])) out.differs.push(f);
  }
  return out;
}

/** What is wrong with the rows the sync page wrote: each id needs a live row from the legacy origin, retrieved within 5 minutes of `now`. */
export function checkSyncRows(ids: readonly string[], rows: readonly SyncRow[], now: number): string[] {
  if (ids.length === 0) return ["the sync page returned no record to check"];
  const byId = new Map(rows.map((r) => [r.source_id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [`${id}: no row`];
    const out: string[] = [];
    if (r.data_origin !== "live") out.push(`${id}: data_origin is ${r.data_origin}, not live`);
    if (r.retrieved_from !== LEGACY) out.push(`${id}: retrieved_from is ${r.retrieved_from}, not ${LEGACY}`);
    if (!(Math.abs(now - Date.parse(r.retrieved_at)) <= FIVE_MINUTES)) out.push(`${id}: retrieved_at ${r.retrieved_at} is not within 5 minutes of the check`);
    return out;
  });
}

/**
 * The rows this run wrote, of the ids the sync page named: new (no row before) or replaced (every upsert sets retrieved_at, so it moved). A
 * row the database refused keeps its retrieved_at and is not the run's. `before` holds each named id's state, read before the page wrote.
 */
export function writtenRows(before: ReadonlyMap<string, RowState | null>, after: readonly (RowState & { id: number; source_id: string })[]) {
  return after.flatMap((r) => {
    if (!before.has(r.source_id)) return [];
    const prior = before.get(r.source_id) ?? null;
    return prior === null || prior.retrieved_at !== r.retrieved_at ? [{ id: r.id, source_id: r.source_id, before: prior?.data_origin ?? null }] : [];
  });
}

/** The jobs this run queued: newer than the last job before it, and either the page-2 job or one for a row it wrote (a re-check). */
export function ownJobs(jobs: readonly { id: number; kind: string; dedupe_key: string | null; payload: unknown }[], lastBefore: number, rowIds: readonly number[], nextKey: string): number[] {
  const opportunity = (p: unknown): unknown => (typeof p === "object" && p !== null ? (p as { opportunity_id?: unknown }).opportunity_id : undefined);
  return jobs.filter((j) => j.id > lastBefore && (j.dedupe_key === nextKey || rowIds.some((id) => id === opportunity(j.payload)))).map((j) => j.id);
}

/** The cleanup's one statement: the written rows by id, but never one an application refers to (its foreign key restricts the delete). */
export function deleteSql(ids: readonly number[]): string {
  if (ids.length === 0 || !ids.every((id) => Number.isSafeInteger(id) && id > 0)) throw new RangeError("The cleanup deletes rows by their numeric ids only.");
  return `delete from public.grant_opportunities o where o.id = any('{${ids.join(",")}}'::bigint[]) and not exists (select 1 from public.grant_applications a where a.opportunity_id = o.id);`;
}

export type FunderCode = { code: string; funder_id: number; funder_key: string };
export type CreatedFunder = { id: number; funder_key: string };

/**
 * Gate 3A: the funders this run's sync created. `codes`: each Grants.gov code the page named, and whether a funder had it before the page
 * wrote; `lastBefore`: the newest funder id before the run. A funder is the run's when a code that was new reaches it and it is newer than
 * the run, so one that was already there (its key matched, under another code) is never deleted.
 */
export function createdFunders(codes: ReadonlyMap<string, boolean>, lastBefore: number, after: readonly FunderCode[]): CreatedFunder[] {
  const made = new Map<number, string>();
  for (const c of after) if (codes.get(c.code) === false && c.funder_id > lastBefore) made.set(c.funder_id, c.funder_key);
  return [...made].map(([id, funder_key]) => ({ id, funder_key }));
}

/**
 * The funders' delete, with their codes, as one statement: only those nothing else refers to (a knowledge item, an award, an AI rule, another
 * source's code, or a funder under it that is not the run's or is kept). shortcut: two levels, as seedFunders makes them (a code's funder
 * under its prefix's); a deeper tree needs a recursive hold.
 */
export function funderDeleteSql(ids: readonly number[]): string {
  if (ids.length === 0 || !ids.every((id) => Number.isSafeInteger(id) && id > 0)) throw new RangeError("The cleanup deletes funders by their numeric ids only.");
  const set = `'{${ids.join(",")}}'::bigint[]`;
  return `with held as (select f.id from public.grant_funders f where f.id = any(${set}) and (`
    + "exists (select 1 from public.grant_knowledge_items i where i.funder_id = f.id) or exists (select 1 from public.grant_awards a where a.funder_id = f.id) "
    + "or exists (select 1 from public.grant_ai_use_rules r where r.funder_id = f.id) "
    + "or exists (select 1 from public.grant_funder_codes c where c.funder_id = f.id and c.source_key <> 'grants_gov') "
    + `or exists (select 1 from public.grant_funders c where c.parent_funder_id = f.id and c.id <> all(${set})))), `
    + `gone as (select f.id from public.grant_funders f where f.id = any(${set}) and f.id not in (select id from held) `
    + "and not exists (select 1 from public.grant_funders c join held h on h.id = c.id where c.parent_funder_id = f.id)), "
    + "codes as (delete from public.grant_funder_codes c where c.funder_id in (select id from gone)) "
    + "delete from public.grant_funders f where f.id in (select id from gone);";
}

/**
 * Each created funder's fate, from the ids still there after the delete and those another record was found to refer to (Task 18a fix round
 * 1: a funder still there with no reference found was simply not deleted, and the check counts it as failed).
 */
export const funderOutcomes = (created: readonly CreatedFunder[], left: ReadonlySet<number>, referenced: ReadonlySet<number>): Cleanup[] =>
  created.map((f) => ({
    source_id: `funder ${f.funder_key}`, before: null,
    outcome: !left.has(f.id) ? "deleted, with its funder codes" : referenced.has(f.id) ? "kept: another record refers to it" : "not deleted",
  }));

/** Each written row's fate, from the ids still there after the delete and the ones an application refers to. */
export function cleanupOutcomes(written: readonly { id: number; source_id: string; before: string | null }[], left: ReadonlySet<number>, referenced: ReadonlySet<number>): Cleanup[] {
  return written.map((w) => ({
    source_id: w.source_id, before: w.before,
    outcome: !left.has(w.id) ? "deleted, with its requirements and change rows"
      : referenced.has(w.id) ? "kept: an application refers to it (restrict)" : "kept: still there after the delete",
  }));
}

/**
 * The keyed sources' rows (sam_listings, simpler, fac). No key: "not run: key not set", nothing called. A key is only ever tested for presence.
 * With a key, the row takes its result from the checks that ran under the source's name; fac has no connector yet, so it never runs.
 */
export function keyedSourceRows(keys: { sam: string | null; simpler: string | null; fac: string | null }, checks: readonly Check[]): SourceRow[] {
  const none = { endpoint: "none", at: "none", status: "none" as const, present: [], missing: [] };
  const from = (source: string, key: string | null, prefix: string, origin: string): SourceRow => {
    if (!key) return { source, ...none, result: "not run", detail: "key not set" };
    const own = checks.filter((c) => c.name.startsWith(prefix) && c.result !== "not run");
    return { source, ...none, endpoint: origin, at: "see Endpoints called", result: own.length === 0 ? "not run" : own.some((c) => c.result === "fail") ? "fail" : "pass",
      detail: own.length === 0 ? "no check ran" : `${own.length} checks` };
  };
  return [
    from("sam_listings", keys.sam, "SAM.gov", SAM),
    from("simpler", keys.simpler, "Simpler", SIMPLER),
    { source: "fac", ...none, result: "not run", detail: keys.fac ? "no connector yet" : "key not set" },
  ];
}

const cell = (s: string | number): string => String(s).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
const row = (cells: (string | number)[]): string => `| ${cells.map(cell).join(" | ")} |`;

/** The report as markdown: header and counts, one row per check, every endpoint called, and the fields present and missing per record. */
export function renderReport(run: Run): string {
  const count = (r: Check["result"]) => run.checks.filter((c) => c.result === r).length;
  const result = (c: Check) => (c.result === "fail" ? "FAIL" : c.result === "not run" ? `not run: ${c.detail}` : c.result);
  const deleted = run.cleanup.filter((c) => c.outcome.startsWith("deleted"));
  const replaced = deleted.filter((c) => c.before !== null).map((c) => c.source_id);
  return [
    `# Grants smoke run, ${run.date}`,
    "",
    `- Command: \`${COMMAND}${run.keep ? " --keep" : ""}${run.only ? ` --only ${run.only}` : ""}\``,
    `- Started ${run.startedAt}, finished ${run.finishedAt} (UTC).`,
    "- Database: this worktree's local Supabase stack (the local-only guard passed first).",
    `- Result: ${count("pass")} pass, ${count("fail")} fail, ${count("not run")} not run, ${count("owed")} owed.`,
    "- No key value is written here: keys are reported only as set or not set.",
    "",
    "## Checks",
    "",
    row(["#", "Check", "Result", "Detail"]),
    row(["---", "---", "---", "---"]),
    ...run.checks.map((c, i) => row([i + 1, c.name, result(c), c.result === "not run" ? "" : c.detail])),
    "",
    "## New award and listing sources",
    "",
    row(["Source", "Endpoint", "Time (UTC)", "HTTP", "Fields present", "Missing", "Result"]),
    row(["---", "---", "---", "---", "---", "---", "---"]),
    ...run.sources.map((s) => row([s.source, s.endpoint, s.at, s.status, s.present.join(", ") || "none", s.missing.join(", ") || "none",
      s.result === "fail" ? `FAIL: ${s.detail}` : s.result === "not run" ? `not run: ${s.detail}` : "pass"])),
    "",
    "## Endpoints called",
    "",
    ...(run.calls.length === 0
      ? ["No endpoint was called."]
      : [row(["Step", "Method", "Endpoint", "Time (UTC)", "HTTP"]), row(["---", "---", "---", "---", "---"]), ...run.calls.map((c) => row([c.step, c.method, c.endpoint, c.at, c.status]))]),
    "",
    "## Fields per record",
    "",
    row(["Record", "From", "Fields present", "Present", "Missing"]),
    row(["---", "---", "---", "---", "---"]),
    ...run.coverage.map((c) => row([c.id, c.from, c.present.length, c.present.join(", ") || "none", c.missing.join(", ") || "none"])),
    "",
    "## Rows this run wrote (ruling T26-a)",
    "",
    ...(run.cleanup.length === 0
      ? ["This run wrote no grant row."]
      : [row(["Source id", "Before the run", "After the checks"]), row(["---", "---", "---"]), ...run.cleanup.map((c) => row([c.source_id, c.before ?? "none (new)", c.outcome]))]),
    "",
    // fix wave C (Task 26 review Minors 4 and 5)
    ...(deleted.length > 0 ? ["The delete ran as the local database superuser through the Supabase CLI (`supabase db query --local`): the service role may only read grant rows.", ""] : []),
    ...(replaced.length > 0
      ? [`A row that was there before the run and that the sync replaced (${replaced.join(", ")}) is deleted, not restored: its earlier content, requirements and reviews are gone. A concurrent writer to the same id would be counted as this run's.`, ""]
      : []),
    ...(run.notes.length > 0 ? ["## Notes", "", ...run.notes.map((n) => `- ${n.replace(/\r?\n/g, " ")}`), ""] : []),
  ].join("\n");
}

// ---------------------------------------------------------------- the live run

class Refusal extends Error {}
class RefusedRequest extends Error {}
type Ctx = {
  run: Run; step: string; tap: string[] | null; refused: string[];
  onTap: ((text: string) => Promise<void>) | null; // runs before a tapped answer reaches the connector (the sync page's snapshot)
  touched: Map<string, RowState | null>; jobsBefore: number; nextKey: string; // for the cleanup (T26-a)
  codes: Map<string, boolean>; fundersBefore: number; // the page's Grants.gov codes (had a funder before it wrote) and the newest funder id then
};
type Answer = { status: number | string; text: string; json: unknown; headers: Headers | null };

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
// origin and path only, never the query: SAM.gov's key travels in it
const endpointOf = (url: string): string => (URL.canParse(url) ? `${new URL(url).origin}${new URL(url).pathname}` : "an address that is not a URL");
const failureOf = (error: unknown): string =>
  error instanceof RefusedRequest ? "refused by the smoke run's list"
    : error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError") ? "timeout" : "network error";
const show = (v: unknown): string => {
  const s = JSON.stringify(v) ?? "undefined";
  return s.length > 80 ? `${s.slice(0, 77)}...` : s;
};
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);

const LegacyEnvelope = z.object({ errorcode: z.number(), data: z.unknown() });
const SearchData = z.object({
  hitCount: z.number(), oppHits: z.array(z.unknown()), fundingCategories: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
});
const Categories = z.object({ fundingActivityCategories: z.array(z.object({ id: z.string(), description: z.string().optional() })).optional() });
const DetailCategories = z.object({ docType: z.string().optional(), synopsis: Categories.optional(), forecast: Categories.optional() });
const HitClose = z.object({ id: z.string(), closeDate: z.unknown() });
const SimplerSearch = z.object({ data: z.array(z.object({ summary: z.object({ funding_categories: z.array(z.string()).nullish() }).nullish() }).passthrough()) });
const SimplerRaw = z.object({
  agency_code: z.string().nullish(),
  attachments: z.array(z.object({ download_path: z.string().nullish() }).passthrough()).nullish(),
  summary: z.object({ funding_categories: z.array(z.string()).nullish() }).passthrough().nullish(),
}).passthrough();
const SamEnvelope = z.object({ totalRecords: z.number(), pageSize: z.number(), pageNumber: z.number(), assistanceListingsData: z.array(z.unknown()) });

/** Every request from here on passes allowedRequest; the ones outside the local database are logged (origin and path, time, status). */
function guardFetch(ctx: Ctx, localOrigin: string): void {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!allowedRequest(url, localOrigin)) {
      ctx.refused.push(endpointOf(url));
      throw new RefusedRequest(`Refused a request outside the smoke run's list: ${endpointOf(url)}`);
    }
    if (new URL(url).origin === localOrigin) return real(input, init);
    const call: Call = { step: ctx.step, method: init?.method ?? (input instanceof Request ? input.method : "GET"), endpoint: endpointOf(url), at: new Date().toISOString(), status: "no answer" };
    ctx.run.calls.push(call);
    let response: Response;
    try {
      response = await real(input, init);
      call.status = response.status;
    } catch (error) {
      call.status = failureOf(error);
      throw error;
    }
    if (ctx.tap) { // a connector's own call, read here as well (the sync's search2, Simpler's search)
      const text = await response.clone().text();
      ctx.tap.push(text);
      await ctx.onTap?.(text); // a throw here stops the connector before it writes: no snapshot, no write
    }
    return response;
  }) as typeof fetch;
}

async function request(ctx: Ctx, step: string, url: string, init: { method?: "GET" | "POST"; body?: string; headers?: Record<string, string> } = {}): Promise<Answer> {
  ctx.step = step;
  try {
    const response = await fetch(url, { method: init.method ?? "GET", headers: { ...UA, ...init.headers }, body: init.body, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = await response.text();
    return { status: response.status, text, json: parseJson(text), headers: response.headers };
  } catch (error) {
    return { status: failureOf(error), text: "", json: undefined, headers: null };
  }
}

/** A legacy call's `data` when its own error code says it worked, else undefined. */
async function legacy(ctx: Ctx, step: string, path: "search2" | "fetchOpportunity", body: object): Promise<{ answer: Answer; data: unknown }> {
  const answer = await request(ctx, step, `${LEGACY}/v1/api/${path}`, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
  const envelope = LegacyEnvelope.safeParse(answer.json);
  return { answer, data: answer.status === 200 && envelope.success && envelope.data.errorcode === 0 ? envelope.data.data : undefined };
}

async function smoke(ctx: Ctx, admin: Admin, keys: { simpler: string | null; sam: string | null }): Promise<void> {
  const { run } = ctx;
  const check = (name: string, ok: boolean, detail: string) => run.checks.push({ name, result: ok ? "pass" : "fail", detail });
  const notRun = (name: string, reason: string) => run.checks.push({ name, result: "not run", detail: reason });
  const fields = opportunityFields(readFileSync(MIGRATION, "utf8"));
  const cover = (id: string, from: string, record: Readonly<Record<string, unknown>>) => run.coverage.push({ id, from, ...fieldCoverage(record, fields) });
  run.notes.push(`SIMPLER_GRANTS_API_KEY ${keys.simpler ? "set" : "not set"}; SAM_API_KEY ${keys.sam ? "set" : "not set"}.`);

  // 1. One real sync page into the local database, on the legacy backend (its origin is the one checked; Simpler is checked on its own below)
  ctx.step = "sync page 1";
  const since = new Date().toISOString();
  ctx.nextKey = `sync_grants_gov:${since.slice(0, 10)}:2`;
  const last = await admin.from("grant_jobs").select("id").order("id", { ascending: false }).limit(1);
  if (last.error) throw dbError("read the job queue", last.error);
  ctx.jobsBefore = last.data[0]?.id ?? 0;
  const lastFunder = await admin.from("grant_funders").select("id").order("id", { ascending: false }).limit(1);
  if (lastFunder.error) throw dbError("read the funders", lastFunder.error);
  ctx.fundersBefore = lastFunder.data[0]?.id ?? 0;
  // before the page writes: the state of every id its search names (T26-a), and whether each Grants.gov code it names has a funder (Gate 3A)
  ctx.onTap = async (text) => {
    const answer = LegacyEnvelope.safeParse(parseJson(text)).data;
    const hits = SearchData.safeParse(answer?.data).data?.oppHits ?? [];
    const named = hits.flatMap((h) => HitClose.safeParse(h).data?.id ?? []).filter((id) => !ctx.touched.has(id));
    if (named.length > 0) {
      const read = await admin.from("grant_opportunities").select("source_id, data_origin, retrieved_at").eq("source_key", "grants_gov").in("source_id", named);
      if (read.error) throw dbError("read the rows the sync page names", read.error);
      for (const id of named) ctx.touched.set(id, read.data.find((r) => r.source_id === id) ?? null);
    }
    // the codes seedFunders reads: each record's funder_code, trimmed
    const codes = [...new Set(hits.flatMap((h) => mapSearchHit(h, null)?.funder_code?.trim() || []))].filter((c) => !ctx.codes.has(c));
    if (codes.length === 0) return;
    const known = await admin.from("grant_funder_codes").select("code").eq("source_key", "grants_gov").in("code", codes);
    if (known.error) throw dbError("read the funder codes the sync page names", known.error);
    for (const c of codes) ctx.codes.set(c, known.data.some((k) => k.code === c));
  };
  const simplerKey = process.env.SIMPLER_GRANTS_API_KEY;
  delete process.env.SIMPLER_GRANTS_API_KEY;
  ctx.tap = [];
  let syncError: string | null = null;
  try {
    await syncGrantsGov({ id: 0, kind: "sync_grants_gov", payload: { page: 1, since }, client_id: null, attempts: 0 }, { admin, deadline: Date.now() + 35_000 });
  } catch (error) {
    syncError = messageOf(error);
  } finally {
    if (simplerKey !== undefined) process.env.SIMPLER_GRANTS_API_KEY = simplerKey;
  }
  const tapped = ctx.tap.at(-1); // the last search2 answer, after any retry
  ctx.tap = null;
  ctx.onTap = null;
  check("syncGrantsGov page 1 into the local database (legacy backend)", syncError === null, syncError ?? "finished");
  // a page-2 job queued before this run holds the same key with an older id and stays; this run's goes now, even with --keep
  const removed = await admin.from("grant_jobs").delete().eq("dedupe_key", ctx.nextKey).eq("status", "queued").gt("id", ctx.jobsBefore).select("id");
  if (removed.error) throw dbError("remove the page-2 job", removed.error);
  if (removed.data.length > 0) run.notes.push(`The sync page queued page 2 (${ctx.nextKey}); this run removed that job, so the local worker reads no more pages.`);

  // 2. The sync's own search2 call (posted and forecasted, 25 rows) is the run's search: the rows checked are exactly the ones it wrote
  const envelope = LegacyEnvelope.safeParse(parseJson(tapped ?? ""));
  const page = envelope.success && envelope.data.errorcode === 0 ? SearchData.safeParse(envelope.data.data).data : undefined;
  const hits = page?.oppHits ?? [];
  const searchRecords = hits.map((h) => mapSearchHit(h, null)).filter((r) => r !== null);
  check("search2, posted and forecasted, 25 rows (the sync's own call)", !!page && hits.length === Math.min(25, page.hitCount) && hits.length > 0 && searchRecords.length === hits.length,
    page ? `hitCount ${page.hitCount}, ${hits.length} hits, ${searchRecords.length} mapped, ${hits.length - searchRecords.length} skipped` : "no search2 answer was read");
  for (const r of searchRecords) cover(r.source_id, "search2 hit (sync page 1)", r);

  const ids = searchRecords.map((r) => r.source_id);
  let rows: (SyncRow & { official_url: string })[] = [];
  if (ids.length > 0) {
    const read = await admin.from("grant_opportunities").select("source_id, data_origin, retrieved_from, retrieved_at, official_url").eq("source_key", "grants_gov").in("source_id", ids);
    if (read.error) throw dbError("read the synced rows", read.error);
    rows = read.data;
  }
  const rowFailures = checkSyncRows(ids, rows, Date.now());
  check(`every synced row is live, retrieved_from ${LEGACY}, retrieved within 5 minutes`, rowFailures.length === 0,
    rowFailures.length > 0 ? rowFailures.join("; ") : `${rows.length} rows: ${ids.join(", ")}`);

  // 3. Three fetchOpportunity calls: a posted hit of the page, a closed record (T15 Minor 3) and 103313, whose search closeDate was "" (T15-h)
  const closedSearch = await legacy(ctx, "closed record: search2", "search2", { oppStatuses: "closed", rows: 1 });
  const closedHit = SearchData.safeParse(closedSearch.data).data?.oppHits[0];
  const emptySearch = await legacy(ctx, `${EMPTY_CLOSE.id}: search2`, "search2", { keyword: EMPTY_CLOSE.number, oppStatuses: "forecasted|posted|closed|archived", rows: 25 });
  const emptyHit = SearchData.safeParse(emptySearch.data).data?.oppHits.find((h) => HitClose.safeParse(h).data?.id === EMPTY_CLOSE.id);
  const closed = closedHit === undefined ? null : mapSearchHit(closedHit, null);
  const emptyRecord = emptyHit === undefined ? null : mapSearchHit(emptyHit, null);
  const posted = searchRecords.find((r) => r.source_status === "posted" && r.close_date) ?? null;
  const targets: { label: string; id: string | null; search: SearchOpportunity | null; status?: string; why: string }[] = [
    { label: "posted, from the sync page", id: posted?.source_id ?? null, search: posted, why: "no posted hit with a close date on the page" },
    { label: "closed", id: closed?.source_id ?? null, search: closed, status: "closed", why: `closed search2: HTTP ${closedSearch.answer.status}, no hit that maps` },
    { label: 'search closeDate ""', id: EMPTY_CLOSE.id, search: emptyRecord, why: `search2 for ${EMPTY_CLOSE.number} did not return ${EMPTY_CLOSE.id}` },
  ];
  const keySet = [...fields, "source_key", "source_id", "raw"].sort();
  const details: NormalizedOpportunity[] = [];
  const categoryWords: { record: string; id: string; description: string }[] = [];
  const blanked: string[] = [];
  const omissions: string[] = [];
  let compared = 0;
  for (const t of targets) {
    if (t.id === null) {
      notRun(`fetchOpportunity (${t.label})`, t.why);
      continue;
    }
    const fetched = await legacy(ctx, `${t.id}: fetchOpportunity`, "fetchOpportunity", { opportunityId: Number(t.id) });
    const detail = fetched.data === undefined ? null : mapDetail(fetched.data, null);
    const keysOk = detail !== null && same(Object.keys(detail).sort(), keySet);
    check(`fetchOpportunity ${t.id} (${t.label}) maps, with every upsert field${t.status ? `, status ${t.status}` : ""}`,
      detail?.source_id === t.id && keysOk && (!t.status || detail.source_status === t.status),
      `HTTP ${fetched.answer.status}${detail ? `, source_status ${detail.source_status}, ${fieldCoverage(detail, fields).present.length} of ${fields.length} fields stated${keysOk ? "" : ", keys differ from the upsert's"}` : ", did not map"}`);
    if (!detail) continue;
    details.push(detail);
    cover(t.id, "fetchOpportunity", detail);
    const d = DetailCategories.safeParse(fetched.data).data;
    for (const c of (d?.docType === "forecast" ? d.forecast : d?.synopsis)?.fundingActivityCategories ?? []) {
      if (c.description) categoryWords.push({ record: t.id, id: c.id, description: c.description });
    }
    if (!t.search) {
      notRun(`search and detail agree: ${t.id}`, t.why);
      continue;
    }
    compared++;
    if (t.search !== posted) cover(t.id, "search2 hit", t.search); // the page's own hits are covered above
    const c = compareSearchDetail(t.search, detail, fields);
    const differs = c.differs.map((f) => `${f}: search ${show(t.search![f as keyof SearchOpportunity])}, detail ${show(detail[f as keyof NormalizedOpportunity])}`);
    check(`search and detail agree: ${t.id} (${t.label})`, c.differs.length === 0,
      `${differs.length > 0 ? `differs: ${differs.join("; ")}; ` : ""}left out by the search: ${c.omitted.join(", ") || "none"}`);
    if (c.blanked.length > 0) blanked.push(`${t.id} blanks ${c.blanked.join(", ")}`);
    if (t.id === EMPTY_CLOSE.id) {
      omissions.push(`${t.id}: search closeDate ${show(HitClose.safeParse(emptyHit).data?.closeDate)}, the search record ${"close_date" in t.search ? `carries close_date ${show(t.search.close_date)}` : "leaves close_date out"}, the detail's close_date is ${show(detail.close_date)}`);
    }
  }
  if (compared === 0) notRun("a search never blanks a detail value (T15-h)", "no search and detail pair to compare");
  else check("a search never blanks a detail value (T15-h)", blanked.length === 0, [`${compared} pairs compared`, ...blanked, ...omissions].join("; "));

  // 4. The official pages, and the details call the record page makes (the page is a shell: a 200 alone proves little)
  const pages = [...new Set([...rows.map((r) => r.official_url), ...details.map((d) => d.official_url)])];
  const badPages: string[] = [];
  for (const url of pages) {
    const a = await request(ctx, "official pages", url);
    if (a.status !== 200) badPages.push(`${url}: HTTP ${a.status}`);
  }
  check("each record's official_url answers HTTP 200", pages.length > 0 && badPages.length === 0,
    badPages.length > 0 ? badPages.join("; ") : `${pages.length} of ${pages.length} pages answered 200`);
  for (const d of details) {
    const a = await request(ctx, `${d.source_id}: record page's details call`, DETAILS, {
      method: "POST", body: new URLSearchParams({ oppId: d.source_id }).toString(), headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    const body = z.object({ id: z.union([z.number(), z.string()]), opportunityNumber: z.string().nullish() }).safeParse(a.json).data;
    check(`the record page's details call returns record ${d.source_id}`, a.status === 200 && String(body?.id) === d.source_id,
      `HTTP ${a.status}${body ? `, id ${body.id}, number ${body.opportunityNumber ?? "none"} (fetchOpportunity: ${d.opportunity_number ?? "none"})` : ", no record id in the answer"}`);
  }

  // 5. Funding-category words: fetchOpportunity's descriptions against search2's facet labels, which name every category
  const labels = new Map((page?.fundingCategories ?? []).map((c) => [c.value, c.label]));
  if (labels.size > 0) run.notes.push(`search2's funding-category labels (code: label): ${[...labels].map(([v, l]) => `${v}: ${l}`).join("; ")}.`);
  if (categoryWords.length === 0 || labels.size === 0) notRun("fetchOpportunity's funding-category words equal search2's labels", "no category words or no facet labels this run");
  else {
    const off = categoryWords.filter((w) => labels.get(w.id) !== w.description);
    check("fetchOpportunity's funding-category words equal search2's labels", off.length === 0,
      categoryWords.map((w) => `${w.record} ${w.id} "${w.description}"${labels.get(w.id) === w.description ? "" : ` (label ${show(labels.get(w.id) ?? null)})`}`).join("; "));
  }

  // 6. Simpler.Grants.gov, only with its key
  const SIMPLER_CHECKS = ["Simpler search page", "Simpler detail", "Simpler agency_code has the legacy form", "Simpler download_path shape (read from JSON, never fetched)",
    "Simpler funding-category words", "Simpler updated_at across two days"];
  if (!keys.simpler) for (const name of SIMPLER_CHECKS) notRun(name, "key not set");
  else {
    ctx.step = "Simpler search";
    ctx.tap = [];
    let found: SearchOpportunity[] = [];
    try {
      const result = await simplerBackend(keys.simpler).search(1); // the connector's own request (page 1, 100 rows, posted and forecasted)
      found = result.records;
      check(SIMPLER_CHECKS[0]!, result.records.length > 0 && result.skipped === 0, `total ${result.total}, ${result.records.length} mapped, ${result.skipped} skipped`);
    } catch (error) {
      check(SIMPLER_CHECKS[0]!, false, messageOf(error));
    }
    const pageCodes = (SimplerSearch.safeParse(parseJson(ctx.tap.at(-1) ?? "")).data?.data ?? []).flatMap((i) => i.summary?.funding_categories ?? []);
    ctx.tap = null;
    const legacyPosted = details.find((d) => d.source_id === posted?.source_id);
    if (!legacyPosted) for (const name of SIMPLER_CHECKS.slice(1, 5)) notRun(name, "no posted record was fetched from the legacy API to compare with");
    else {
      const id = legacyPosted.source_id;
      const a = await request(ctx, `${id}: Simpler detail`, `${SIMPLER}/v1/opportunities/${id}`, { headers: { Accept: "application/json", "X-API-Key": keys.simpler } });
      const data = z.object({ data: z.unknown() }).safeParse(a.json).data?.data;
      const record = data === undefined ? null : mapSimplerDetail(data, null);
      const raw = SimplerRaw.safeParse(data).data;
      check(`${SIMPLER_CHECKS[1]} ${id}`, a.status === 200 && record?.source_id === id, `HTTP ${a.status}${record ? "" : ", did not map"}`);
      if (record) cover(id, "Simpler detail", record);
      check(SIMPLER_CHECKS[2]!, !!raw && raw.agency_code === legacyPosted.funder_code, `Simpler ${show(raw?.agency_code ?? null)}, legacy owningAgencyCode ${show(legacyPosted.funder_code)}`);
      const paths = (raw?.attachments ?? []).flatMap((x) => (x.download_path ? [x.download_path] : []));
      if (paths.length === 0) notRun(SIMPLER_CHECKS[3]!, `record ${id} has no attachments`);
      else {
        const shape = (p: string) => (URL.canParse(p) ? `${new URL(p).origin}${new URL(p).pathname}${new URL(p).search ? " with a query string" : ""}` : "not a URL");
        check(SIMPLER_CHECKS[3]!, paths.every((p) => p.startsWith("https://")), `${paths.length} attachments; ${paths.slice(0, 3).map(shape).join("; ")}`);
      }
      const codes = raw?.summary?.funding_categories ?? [];
      check(SIMPLER_CHECKS[4]!, !!record && record.activities === legacyPosted.activities,
        `${id}: Simpler codes ${codes.join(", ") || "none"} give ${show(record?.activities ?? null)}; legacy words ${show(legacyPosted.activities)}`);
      run.notes.push(`Simpler funding_categories seen on the search page and detail: ${[...new Set([...pageCodes, ...codes])].sort().join(", ") || "none"}. The connector words only health and energy.`);
    }
    run.checks.push({ name: SIMPLER_CHECKS[5]!, result: "owed", detail: `a keyed run on another day compares summary.updated_at for: ${found.slice(0, 5).map((r) => `${r.source_id} ${r.source_updated_at ?? "none"}`).join("; ") || "no record this run"}` });
  }

  // 7. SAM.gov, only with its key: at most 3 API calls, stopping at a 429 or a quota answer
  const SAM_CHECKS = ["SAM.gov paging base (pageNumber=1 against no pageNumber)", "SAM.gov pageSize 1000", "SAM.gov quota", "SAM.gov listing page"];
  if (!keys.sam) for (const name of SAM_CHECKS) notRun(name, "key not set");
  else {
    const key = keys.sam;
    const plan: { label: string; query: Record<string, string> }[] = [
      { label: "no pageNumber", query: { pageSize: "10", status: "Active" } },
      { label: "pageNumber=1", query: { pageSize: "10", pageNumber: "1", status: "Active" } },
      { label: "pageSize=1000", query: { pageSize: "1000", pageNumber: "1", status: "Active" } },
    ];
    const quota = (a: Answer) => a.status === 429 || (a.status !== 200 && /OVER_RATE_LIMIT|quota|rate limit/i.test(a.text));
    const words = (a: Answer) => a.text.replaceAll(key, "[key]").replace(/\s+/g, " ").slice(0, 300);
    const answers: Answer[] = [];
    for (const p of plan) {
      // api_key last, as the connector sends it; the URL is never logged with its query
      const a = await request(ctx, `SAM.gov search, ${p.label}`, `${SAM}/assistance-listings/v1/search?${new URLSearchParams({ ...p.query, api_key: key })}`, { headers: { Accept: "application/json" } });
      answers.push(a);
      if (quota(a)) break;
    }
    const pages3 = answers.map((a) => (a.status === 200 ? SamEnvelope.safeParse(a.json).data : undefined));
    const firstId = (n: number) => show((pages3[n]?.assistanceListingsData[0] as { assistanceListingId?: unknown } | undefined)?.assistanceListingId ?? null);
    if (answers.length < 2) notRun(SAM_CHECKS[0]!, "stopped at the quota");
    else check(SAM_CHECKS[0]!, !!pages3[0] && !!pages3[1] && firstId(0) === firstId(1) && firstId(0) !== "null",
      plan.slice(0, 2).map((p, n) => {
        const got = pages3[n];
        return `${p.label}: HTTP ${answers[n]!.status}${got ? `, pageNumber echoed ${got.pageNumber}, first ${firstId(n)}` : ""}`;
      }).join("; "));
    const big = answers[2];
    const bigPage = pages3[2];
    if (!big) notRun(SAM_CHECKS[1]!, "stopped at the quota");
    else if (bigPage) {
      const accepted = bigPage.pageSize === 1000 && bigPage.assistanceListingsData.length === Math.min(1000, bigPage.totalRecords);
      check(SAM_CHECKS[1]!, accepted, `${accepted ? "accepted" : "capped"}: pageSize echoed ${bigPage.pageSize}, ${bigPage.assistanceListingsData.length} listings of totalRecords ${bigPage.totalRecords}`);
    } else check(SAM_CHECKS[1]!, false, `refused: HTTP ${big.status}: ${words(big)}`);
    const stopped = answers.find(quota);
    const remaining = answers.at(-1)?.headers?.get("x-ratelimit-remaining");
    check(SAM_CHECKS[2]!, !stopped, stopped
      ? `HTTP ${stopped.status} on call ${answers.indexOf(stopped) + 1} (the daily quota is 10 calls without a SAM.gov role): ${words(stopped)}; no more SAM.gov calls this run`
      : `no 429 in ${answers.length} calls${remaining ? `; X-RateLimit-Remaining ${remaining}` : ""}`);
    const listing = (pages3[0] ?? pages3[1])?.assistanceListingsData.map(mapListing).find((l) => l !== null);
    if (!listing) notRun(SAM_CHECKS[3]!, "no listing that maps was read");
    else {
      cover(listing.source_id, "SAM.gov listing", listing);
      const a = await request(ctx, `${listing.source_id}: SAM.gov listing page`, listing.official_url);
      check(SAM_CHECKS[3]!, a.status === 200, `${listing.official_url}: HTTP ${a.status}`);
    }
  }

  // 7b. The keyless award sources (Phase 3 Task 17): one small query each, through the real clients, one client per source
  await awardSources(ctx);
  await caPortalSource(ctx); // 7c. Phase 3 Task 45: the recorded California page, never data.ca.gov
  run.sources.push(...keyedSourceRows({ ...keys, fac: keyOf(process.env, "FAC_API_KEY") }, run.checks));

  // 8. The guard's own record: nothing outside the list was asked for, and so no attachment file
  check("no attachment and no address outside the list was requested", ctx.refused.length === 0 && !run.calls.some((c) => c.endpoint.includes("/att/download/")),
    ctx.refused.length > 0 ? `refused: ${ctx.refused.join(", ")}` : `${run.calls.length} calls, all on the list`);
}

const CA_FIXTURE = "tests/fixtures/grants/ca-portal/page-1.json";

/**
 * Phase 3 Task 45 (carry 4): the California Grants Portal through the real client and mapper, on the page recorded live (LIVE CHECK 6) and
 * served from its file to the client's own request, so nothing reaches data.ca.gov and nothing is written. Its row says where the page came from.
 */
async function caPortalSource(ctx: Ctx): Promise<void> {
  const { run } = ctx;
  const name = "ca_grants_portal: the recorded page through the client and mapper";
  ctx.step = name;
  const file = JSON.parse(readFileSync(CA_FIXTURE, "utf8")) as { recorded: string; response: unknown };
  const asked: string[] = [];
  const served = (async (input: string | URL | Request) => {
    asked.push(endpointOf(String(input)));
    return new Response(JSON.stringify(file.response), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const keys = ["source_id", "title", "funder_name", "official_url", "instruments", "source_status", "open_date", "close_date", "close_date_text", "rolling",
    "award_floor_cents", "award_ceiling_cents", "total_funding_cents", "cost_sharing", "applicant_codes", "eligibility_text", "locations", "description"];
  let problem: string | null = null;
  let detail = "";
  let first: Record<string, unknown> = {};
  try {
    const page = await caPortal({ fetchImpl: served }).page(0);
    const rows = page.rows.map((r) => r.opportunity);
    first = (rows[0] ?? {}) as Record<string, unknown>;
    const statuses = [...new Set(rows.map((r) => r.source_status))].sort();
    const loi = page.rows.filter((r) => r.details.deadline_kind === "loi").length;
    detail = `${rows.length} rows mapped of ${rows.length + page.skipped} (${page.skipped} skipped), total ${page.total}; statuses ${statuses.join(", ")}; ${loi} may be a letter-of-intent deadline`;
    const wrong = rows.filter((r) => !r.official_url?.startsWith("https://") || r.locations?.join() !== "CA" || r.close_time_basis !== "unknown" || r.close_at !== null);
    if (rows.length === 0) problem = "no row mapped";
    else if (!statuses.every((s) => ["active", "closed", "forecasted"].includes(s))) problem = `a status outside active, closed and forecasted: ${statuses.join(", ")}`;
    else if (wrong.length > 0) problem = `${wrong.length} rows without an https official page, California, or with a deadline instant`;
    else if (asked.length !== 1 || asked[0] !== "https://data.ca.gov/api/3/action/datastore_search") problem = `the client asked for ${asked.join(", ") || "nothing"}`;
  } catch (error) {
    problem = error instanceof Error && "code" in error ? String((error as { code: unknown }).code) : messageOf(error);
  }
  const cov = fieldCoverage(first, keys);
  run.checks.push({ name, result: problem === null ? "pass" : "fail", detail: problem ?? detail });
  run.sources.push({ source: "ca_grants_portal", endpoint: `${CA_FIXTURE} (recorded ${file.recorded.slice(0, 20)}, served to the client: data.ca.gov not called)`, at: "none",
    status: "none", present: cov.present, missing: cov.missing, result: problem === null ? "pass" : "fail", detail: problem ?? "" });
  if (first.source_id) run.coverage.push({ id: String(first.source_id), from: "ca_grants_portal (recorded page)", ...cov });
}

// The federal fiscal year before this one: a closed year, so the list is stable
const lastFiscalYear = (now: Date): number => now.getUTCFullYear() + (now.getUTCMonth() >= 9 ? 1 : 0) - 1;

async function awardSources(ctx: Ctx): Promise<void> {
  const { run } = ctx;
  const deadline = () => Date.now() + TIMEOUT_MS * 2;
  // One source, one query; the guard logs the call, and `at` and the HTTP status are those of the last call the client made
  const one = async <T extends object>(source: string, label: string, query: () => Promise<T | null>, ok: (r: T) => string | null, keys: readonly string[], skip?: string) => {
    const name = `${source}: ${label}`;
    if (skip) {
      run.checks.push({ name, result: "not run", detail: skip });
      run.sources.push({ source, endpoint: "none", at: "none", status: "none", present: [], missing: [], result: "not run", detail: skip });
      return;
    }
    ctx.step = name;
    const before = run.calls.length;
    let record: T | null = null;
    let problem: string | null = null;
    try {
      record = await query();
      problem = record === null ? "no record came back" : ok(record);
    } catch (error) {
      problem = error instanceof Error && "code" in error ? String((error as { code: unknown }).code) : messageOf(error); // a ProviderError's code, never its text
    }
    const last = run.calls.slice(before).at(-1);
    const cov = fieldCoverage((record ?? {}) as Record<string, unknown>, keys);
    run.checks.push({ name, result: problem === null ? "pass" : "fail", detail: problem ?? `${cov.present.length} of ${keys.length} fields stated` });
    run.sources.push({ source, endpoint: last?.endpoint ?? "none", at: last?.at ?? "none", status: last?.status ?? "none", present: cov.present, missing: cov.missing,
      result: problem === null ? "pass" : "fail", detail: problem ?? "" });
    if (record) run.coverage.push({ id: label, from: source, ...cov });
  };
  const awardKeys = ["source_id", "award_number", "opportunity_number", "awarding_agency", "awarding_sub_agency", "assistance_listings", "recipient_name", "recipient_uei",
    "recipient_state", "recipient_city", "place_state", "recipient_classes", "title", "amount_obligated_cents", "amount_total_cents", "fiscal_year", "award_date", "start_date",
    "end_date", "award_type", "official_url", "source_updated_at"];
  const year = lastFiscalYear(new Date());
  let off = 0;
  let count = 0;
  await one("usaspending", `listing ${AWARD_QUERY.listing}, fiscal year ${year}, page 1`, async () => {
    const page = await usaspending().list(AWARD_QUERY.listing, 1, [year], deadline());
    count = page.records.length;
    off = page.records.filter((r) => !r.assistance_listings.includes(AWARD_QUERY.listing)).length;
    if (page.skipped > 0) run.notes.push(`USAspending: ${page.skipped} of ${count + page.skipped} rows did not map.`);
    return page.records[0] ?? null;
  }, (r) => (off === 0 && r.award_number ? null : `${off} of ${count} records are not on listing ${AWARD_QUERY.listing}, or the first has no award number`), awardKeys);
  await one("nih_reporter", `project ${AWARD_QUERY.nih}`, () => nihReporter().byProjectNumber(AWARD_QUERY.nih, deadline()),
    (r) => (r.activity_code ? null : "no activity_code"), ["activity_code", "keywords"]);
  await one("nsf_awards", `award ${AWARD_QUERY.nsf}`, () => nsfAwards().byId(AWARD_QUERY.nsf, deadline()),
    (r) => (r.program_element ? null : "no program_element"), ["program_element", "amount_total_cents"],
    nsfDown(new Date()) ? "NSF Award Search is down for maintenance" : undefined);
}

/**
 * A cleanup delete (deleteSql or funderDeleteSql), as the local superuser through the Supabase CLI (--local: never a linked database). A
 * failure says only a fixed sentence and the exit status: the CLI's own text can hold the local database address (fix wave C, Task 26 review
 * Minor 1).
 */
export function superuserDelete(sql: string, exec: (file: string, args: readonly string[], options: object) => unknown = execFileSync): void {
  try {
    exec(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", sql], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    const status = (error as { status?: unknown } | null)?.status;
    throw new Error(`The local superuser delete failed (exit status ${typeof status === "number" ? status : "unknown"}). Nothing else was read from it.`);
  }
}

// Gate 3A: the funders the sync page created (none when it named no code that was new)
async function createdBy(ctx: Ctx, admin: Admin): Promise<CreatedFunder[]> {
  const fresh = [...ctx.codes].filter(([, had]) => !had).map(([code]) => code);
  if (fresh.length === 0) return [];
  const read = await admin.from("grant_funder_codes").select("code, funder_id, funder:grant_funders!inner(funder_key)").eq("source_key", "grants_gov").in("code", fresh);
  if (read.error) throw dbError("read the funders the sync page made", read.error);
  return createdFunders(ctx.codes, ctx.fundersBefore, read.data.map((c) => ({ code: c.code, funder_id: c.funder_id, funder_key: c.funder.funder_key })));
}

// Task 18a fix round 1: the kept funders another record refers to, read by the same references funderDeleteSql holds them for (a knowledge
// item, an award, an AI rule, another source's code, or a funder under it: after the delete, any one left is outside the set or held)
async function funderReferences(admin: Admin, ids: readonly number[]): Promise<Set<number>> {
  if (ids.length === 0) return new Set();
  const reads = await Promise.all([
    admin.from("grant_knowledge_items").select("funder_id").in("funder_id", ids),
    admin.from("grant_awards").select("funder_id").in("funder_id", ids),
    admin.from("grant_ai_use_rules").select("funder_id").in("funder_id", ids),
    admin.from("grant_funder_codes").select("funder_id").in("funder_id", ids).neq("source_key", "grants_gov"),
    admin.from("grant_funders").select("funder_id:parent_funder_id").in("parent_funder_id", ids),
  ]);
  const found = new Set<number>();
  for (const read of reads) {
    if (read.error) throw dbError("read what refers to the funders the cleanup left", read.error);
    for (const r of read.data) if (r.funder_id !== null) found.add(r.funder_id);
  }
  return found;
}

/**
 * Ruling T26-a: deletes the rows the sync page wrote, the funders it created (Gate 3A) and the jobs this run queued (unless --keep), and
 * records each one's fate.
 */
export async function cleanup(ctx: Ctx, admin: Admin): Promise<void> {
  const { run } = ctx;
  const name = "the run removed the rows it wrote (T26-a)";
  ctx.step = "cleanup";
  run.notes.push("The fixture seed (scripts/seed-grants-fixtures.ts, run by the e2e global setup) writes only source ids starting fixture-, and this run writes only the numeric ids search2 returns, so it never writes, replaces or deletes a seed row; the seed rewrites its rows on every run.");
  const ids = [...ctx.touched.keys()];
  // fix wave C (Minor 2): never silent; a page that named no id named no funder code either
  if (ids.length === 0) return void run.checks.push({ name, result: "pass", detail: "no row was named" });
  const now = await admin.from("grant_opportunities").select("id, source_id, data_origin, retrieved_at").eq("source_key", "grants_gov").in("source_id", ids);
  if (now.error) throw dbError("read the rows the sync page wrote", now.error);
  const written = writtenRows(ctx.touched, now.data);
  const funders = await createdBy(ctx, admin);
  const jobs = await admin.from("grant_jobs").select("id, kind, dedupe_key, payload").gt("id", ctx.jobsBefore);
  if (jobs.error) throw dbError("read the jobs this run queued", jobs.error);
  const own = ownJobs(jobs.data, ctx.jobsBefore, written.map((w) => w.id), ctx.nextKey);
  if (run.keep) {
    run.cleanup = [...written.map((w) => ({ source_id: w.source_id, before: w.before, outcome: "kept (--keep)" })),
      ...funders.map((f) => ({ source_id: `funder ${f.funder_key}`, before: null, outcome: "kept (--keep)" }))];
    run.notes.push(`--keep: the ${own.length} jobs this run queued were kept${own.length > 0 ? ` (ids ${own.join(", ")})` : ""}.`);
    run.checks.push({ name, result: "not run", detail: "--keep" });
    return;
  }
  if (own.length > 0) {
    const gone = await admin.from("grant_jobs").delete().in("id", own);
    if (gone.error) throw dbError("remove the jobs this run queued", gone.error);
    run.notes.push(`Removed the ${own.length} jobs this run queued (ids ${own.join(", ")}).`);
  }
  const rowIds = written.map((w) => w.id);
  if (rowIds.length === 0 && funders.length === 0) return void run.checks.push({ name, result: "pass", detail: "the run wrote no row" });
  // The service role may only read grant rows (the app never deletes a record), so the delete runs as the local superuser through the
  // Supabase CLI, as the fixture seed writes and the e2e specs clean up (--local: never a linked database). Requirements, reviews, change
  // rows and eligibility checks cascade. Live run 1 (2026-11-15) met 42501 deleting through the service role.
  if (rowIds.length > 0) {
    superuserDelete(deleteSql(rowIds));
    const left = await admin.from("grant_opportunities").select("id").in("id", rowIds);
    if (left.error) throw dbError("read what the cleanup left", left.error);
    const referenced = await admin.from("grant_applications").select("opportunity_id").in("opportunity_id", rowIds);
    if (referenced.error) throw dbError("read the applications on the rows", referenced.error);
    run.cleanup = cleanupOutcomes(written, new Set(left.data.map((r) => r.id)), new Set(referenced.data.map((a) => a.opportunity_id)));
  }
  if (funders.length > 0) {
    superuserDelete(funderDeleteSql(funders.map((f) => f.id)));
    const left = await admin.from("grant_funders").select("id").in("id", funders.map((f) => f.id));
    if (left.error) throw dbError("read the funders the cleanup left", left.error);
    const kept = left.data.map((r) => r.id);
    run.cleanup.push(...funderOutcomes(funders, new Set(kept), await funderReferences(admin, kept)));
  }
  const failed = run.cleanup.filter((c) => c.outcome === "kept: still there after the delete" || c.outcome === "not deleted");
  const held = run.cleanup.filter((c) => c.outcome.includes("refers to it")).length;
  run.checks.push({ name, result: failed.length === 0 ? "pass" : "fail",
    detail: `${run.cleanup.length - failed.length - held} deleted, ${held} kept because another record refers to it, ${failed.length} failed${failed.length > 0 ? `: ${failed.map((c) => c.source_id).join(", ")}` : ""}` });
}

/** The run's arguments, or null for anything but --target local with optional --keep and --only ca_grants_portal (the usage is shown). */
export function smokeArgs(argv: string[]): { keep: boolean; only: "ca_grants_portal" | undefined } | null {
  let v: { target?: string; keep?: boolean; only?: string };
  try {
    v = parseArgs({ args: argv, options: { target: { type: "string" }, keep: { type: "boolean" }, only: { type: "string" } }, strict: true }).values;
  } catch {
    return null;
  }
  if (v.target !== "local" || (v.only !== undefined && v.only !== "ca_grants_portal")) return null;
  return { keep: v.keep === true, only: v.only };
}

/** The report's file: a run with --only writes its own, beside the full run's of the day and never over it. */
export const reportPath = (date: string, only: string | undefined): string => `docs/grants/smoke/${date}-phase-3${only ? `-${only}` : ""}.md`;

async function main(): Promise<number> {
  const args = smokeArgs(process.argv.slice(2));
  if (!args) throw new Refusal(`Usage: ${COMMAND} [--keep] [--only ca_grants_portal]`);
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // no .env.local: the environment only
  }
  const env = process.env;
  // 1. local only, before anything else: no client exists and no request has been made yet
  for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_URL"]) {
    if ((name === "NEXT_PUBLIC_SUPABASE_URL" || !empty(env[name])) && !isLocalUrl(env[name] ?? "")) {
      throw new Refusal(`Refusing to run: ${name} is not a local address (localhost, 127.0.0.1 or [::1]). This script runs only against this worktree's local Supabase. Nothing was called.`);
    }
  }
  // 2. F4: a live run reaches only the real origin
  const overrides = refusedOverrides(env);
  if (overrides.length > 0) {
    throw new Refusal(`Refusing to run: ${overrides.join(", ")} set. A live run must reach the real origin only: unset ${overrides.length === 1 ? "it" : "them"} in the terminal and .env.local. Nothing was called.`);
  }
  const keys = { simpler: keyOf(env, "SIMPLER_GRANTS_API_KEY"), sam: keyOf(env, "SAM_API_KEY") };
  const secrets = secretValues(env);
  const startedAt = new Date().toISOString();
  const ctx: Ctx = {
    run: { date: startedAt.slice(0, 10), startedAt, finishedAt: startedAt, checks: [], calls: [], coverage: [], notes: [], keep: args.keep, cleanup: [], sources: [], only: args.only },
    step: "start", tap: null, refused: [], onTap: null, touched: new Map(), jobsBefore: 0, nextKey: "", codes: new Map(), fundersBefore: 0,
  };
  guardFetch(ctx, new URL(env.NEXT_PUBLIC_SUPABASE_URL!).origin);
  let admin: Admin;
  try {
    admin = localServiceClient(); // the API port of supabase/config.toml and the running local stack's own key
  } catch (error) {
    throw new Refusal(messageOf(error));
  }
  try {
    if (args.only) {
      ctx.run.notes.push(`--only ${args.only}: only the California Grants Portal check ran; no other source was called.`);
      await caPortalSource(ctx); // the one source asked for: nothing else is called
    }
    else await smoke(ctx, admin, keys);
  } catch (error) {
    ctx.run.checks.push({ name: "the run finished", result: "fail", detail: `stopped at "${ctx.step}": ${messageOf(error)}` });
  }
  try {
    await cleanup(ctx, admin); // after every check, and after a stop too: the shared database is left as the suites expect
  } catch (error) {
    ctx.run.checks.push({ name: "the run removed the rows it wrote (T26-a)", result: "fail", detail: `stopped: ${messageOf(error)}` });
  }
  ctx.run.finishedAt = new Date().toISOString();
  const report = renderReport(ctx.run);
  assertNoSecrets(report, secrets);
  const file = reportPath(ctx.run.date, args.only);
  mkdirSync("docs/grants/smoke", { recursive: true });
  writeFileSync(file, report);
  const failed = ctx.run.checks.filter((c) => c.result === "fail").length;
  console.log(`Wrote ${file}: ${ctx.run.checks.length} checks, ${failed} failed.`);
  return failed > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(messageOf(error)); // the script's own words: variable names and rules, never a value
      process.exit(error instanceof Refusal ? 2 : 1);
    },
  );
}
