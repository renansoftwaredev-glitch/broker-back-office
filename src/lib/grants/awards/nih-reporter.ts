// NIH RePORTER v2 (spec §5.2, Phase 3 Task 12): adds the activity code and keywords (its `terms`) to an award already stored, by one search on
// the award's core project number. Keyless. The criteria, field names and value forms are the live API's, recorded 2026-11-16
// (tests/fixtures/grants/nih, LIVE CHECKs 17 and 2 in the Task 12 report). Nothing else of a record is read or returned: no abstract, no
// title, no person's name and no contact. The response is parsed with zod before mapping, and one that does not parse throws. One client
// sends at most 1 request a second (NIH's own request), and 429, 5xx and network failures are retried through callSource.
import { z } from "zod";
import { ProviderError } from "@/lib/automation/errors";
import { testBase } from "@/lib/connectors/test-override";
import { callSource, type Pace } from "./source-call";

const ORIGIN = "https://api.reporter.nih.gov";
const TIMEOUT_MS = 15_000;
const HEADERS = { "Content-Type": "application/json", "User-Agent": "TrifectaCRM-grants/1.0" };
// Activity code, institute code, serial number: USAspending's Award ID of an NIH grant ("R41AI188982") and every core number seen live
const CORE_NUMBER = /^[A-Z0-9]{3}[A-Z]{2}\d{6}$/;
const FIELDS = ["ApplId", "SubprojectId", "FiscalYear", "CoreProjectNum", "ActivityCode", "FundingMechanism", "Terms"]; // what mapSearch reads
// Sub-projects excluded, a project has a row per fiscal year (and per supplement): the newest 50 by fiscal year hold the one read
const PAGE = 50;
const CONTRACT = "R and D Contracts"; // funding_mechanism of every contract seen live (N01, N43, N44)
const CONTRACT_CODE = /^N\d{2}$/; // NIH's contract activity codes (N01, N43, N44 seen live); old rows have no funding_mechanism
const ACTIVITY_CODE_MAX = 20; // grant_awards.activity_code
const KEYWORDS_MAX = 100; // grant_award_enrich refuses more (Task 10, fix 1010)
const TERM_MAX_CHARS = 100; // and any term longer

const Row = z.object({
  appl_id: z.number().nullish(),
  subproject_id: z.string().nullish(),
  fiscal_year: z.number().nullish(),
  core_project_num: z.string().nullish(),
  activity_code: z.string().nullish(),
  funding_mechanism: z.string().nullish(),
  terms: z.string().regex(/^(<[\s\S]*>)?$/).nullish(), // "<term><term>..." on every row seen; null when the project states none
});
const Search = z.object({ results: z.array(Row) });
type Row = z.infer<typeof Row>;

export type NihFields = { activity_code: string | null; keywords: string[] };

const splitTerms = (terms: string | null | undefined): string[] => (terms ? terms.slice(1, -1).split("><") : []);
const isContract = (r: Row) => r.funding_mechanism === CONTRACT || CONTRACT_CODE.test(r.activity_code ?? "");

/**
 * The terms sent as keywords (ruling T12-a): each trimmed; blanks dropped; a term over 100 characters dropped, never cut; repeats that differ
 * only in case dropped, keeping the first spelling; the first 100 in source order.
 */
export function pickKeywords(terms: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of terms) {
    const term = raw.trim();
    // counted in code points, as Postgres's char_length counts them
    if (term === "" || [...term].length > TERM_MAX_CHARS || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    kept.push(term);
    if (kept.length === KEYWORDS_MAX) break;
  }
  return kept;
}

/**
 * What one search adds to the award `awardNumber`, read from its row of exactly that core project number which is neither a sub-project nor
 * a contract: the newest fiscal year, then the latest application, and the newest such row that states terms when one does. Null when no
 * row is that award's. Throws a shape change when the search does not parse.
 */
export function mapSearch(data: unknown, awardNumber: string): NihFields | null {
  const parsed = Search.safeParse(data);
  if (!parsed.success) throw new ProviderError("NIH_REPORTER_SHAPE", 200, true, null);
  // project_nums also matches a part of a number ("R41AI18898" found R41AI188982, live): only an exact core number counts
  const rows = parsed.data.results
    .filter((r) => r.core_project_num === awardNumber && r.subproject_id == null && !isContract(r))
    .sort((a, b) => (b.fiscal_year ?? 0) - (a.fiscal_year ?? 0) || (b.appl_id ?? 0) - (a.appl_id ?? 0));
  const row = rows.find((r) => splitTerms(r.terms).length > 0) ?? rows[0];
  if (!row) return null;
  const code = row.activity_code?.trim() ?? "";
  return { activity_code: code !== "" && code.length <= ACTIVITY_CODE_MAX ? code : null, keywords: pickKeywords(splitTerms(row.terms)) };
}

export function nihReporter(opts: { fetchImpl?: typeof fetch } = {}) {
  const pace: Pace = { next: 0 }; // shortcut: each client keeps its own second; one sync job holds one client, so share one if jobs ever run side by side
  return {
    /** The fields RePORTER adds to the award with this core project number, or null when it has no such project. `deadline` (epoch ms): no call or wait runs past it. */
    async byProjectNumber(awardNumber: string, deadline?: number): Promise<NihFields | null> {
      if (!CORE_NUMBER.test(awardNumber)) throw new RangeError("An NIH award number is a core project number such as R41AI188982.");
      const body = {
        criteria: { project_nums: [awardNumber], exclude_subprojects: true }, include_fields: FIELDS, offset: 0, limit: PAGE,
        sort_field: "fiscal_year", sort_order: "desc",
      };
      // the override is refused in production when set (Task 89)
      const data = await callSource("nih_reporter", `${testBase("NIH_REPORTER_BASE_URL") ?? ORIGIN}/v2/projects/search`,
        { method: "POST", headers: HEADERS, body: JSON.stringify(body) }, { timeoutMs: TIMEOUT_MS, deadline, fetchImpl: opts.fetchImpl, pace });
      return mapSearch(data, awardNumber);
    },
  };
}
