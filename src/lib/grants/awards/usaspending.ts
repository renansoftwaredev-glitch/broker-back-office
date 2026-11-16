// USAspending, the award record (spec §5.1, Phase 3 Task 11): POST /api/v2/search/spending_by_award/ for a page of one Assistance Listing's
// grants, GET /api/v2/awards/{generated_unique_award_id}/ for one award's detail. Keyless. Field names, the type descriptions and the
// business_categories values are the live API's, recorded 2026-11-16 (tests/fixtures/grants/usaspending, LIVE CHECK 1 in the Task 11 report).
// Every response is parsed with zod: a search row that fails is skipped and counted, a detail that fails throws. 429, 5xx and network
// failures are retried at most 3 times within the caller's deadline (retryWait), never sooner than a second after the failed request.
// Requests carry no customer data and a generic client name. Pacing between calls (1 request a second) is the sync job's (Task 13).
import { z } from "zod";
import { ProviderError } from "@/lib/automation/errors";
import { providerFetch } from "@/lib/connectors/http";
import { testBase } from "@/lib/connectors/test-override";
import { parseSourceDate } from "@/lib/grants/connectors/normalized";
import { retryWait } from "@/lib/grants/connectors/grants-gov-legacy";
import { capAwardRaw, normalizeOpportunityNumber, type NormalizedAward, type RecipientClass } from "./normalized";

const ORIGIN = "https://api.usaspending.gov";
const PAGE_SIZE = 100; // the API's maximum ("Field 'limit' value '200' is above max '100'", research 2026-11-15)
const TIMEOUT_MS = 15_000;
const MIN_GAP_MS = 1_000; // a retry is a request too: at most 1 a second
const HEADERS = { "Content-Type": "application/json", "User-Agent": "TrifectaCRM-grants/1.0" };
const AWARD_TYPES = ["02", "03", "04", "05"] as const;
// A search row's "Award Type" is the type's description; the detail's type_description pairs each with its code (all four seen live)
const TYPE_CODE: Readonly<Record<string, (typeof AWARD_TYPES)[number]>> = {
  "BLOCK GRANT (A)": "02", "FORMULA GRANT (A)": "03", "PROJECT GRANT (B)": "04", "COOPERATIVE AGREEMENT (B)": "05",
};
// The fields a search asks for: what mapListRow reads, and nothing else (no Description: it is never stored)
const FIELDS = ["Award ID", "Recipient Name", "Recipient UEI", "Recipient Location", "Primary Place of Performance", "Start Date", "End Date",
  "Award Amount", "Awarding Agency", "Awarding Sub Agency", "Award Type", "Assistance Listings", "Base Obligation Date", "Last Modified Date",
  "generated_internal_id"];
const SORT = { sort: "Base Obligation Date", order: "desc" } as const; // the award date, newest first
const FIRST_FISCAL_YEAR = 2008; // searches start at 2007-10-01 (the API's own message on every search page)
const SOURCE_ID = /^ASST_[A-Z]+_[A-Za-z0-9_.-]+$/; // assistance awards only: a contract's id starts CONT_
// Bare NN.NNN, as USAspending writes every listing (157 rows, 53 details) and grant_award_listings stores one; a caller turns "84.305A" into "84.305"
const LISTING = /^\d{2}\.\d{3}$/;
const NO_NUMBER = "NOT APPLICABLE"; // funding_opportunity.number when there is none (4 of 50 live); the SQL normalizer would turn it into "APPLICABLE"

/**
 * USAspending's business_categories (display names) to our recipient classes. The values are those its award detail can carry for an
 * assistance award: the FABS branch of get_business_categories and their display names in BUSINESS_CATEGORIES_LOOKUP_DICT
 * (usaspending-api, read 2026-11-16). The first ten were seen live (business-categories.json); the other six come from that code only. A
 * value not listed gives no class.
 */
export const RECIPIENT_CLASS_MAP: Readonly<Record<string, RecipientClass>> = {
  "Category Business": "for_profit", // FABS sets it only with Small Business or Not Designated a Small Business ("BUSINESS (FOR-PROFIT)")
  "Small Business": "small_business",
  "Not Designated a Small Business": "for_profit",
  "Nonprofit Organization": "nonprofit",
  "Higher Education": "higher_education",
  "Higher Education (Public)": "higher_education",
  "Higher Education (Private)": "higher_education",
  "Higher Education (Minority Serving)": "higher_education",
  Government: "government",
  "U.S. Regional/State Government": "government",
  "U.S. Regional Government Organization": "government",
  "U.S. Territory Government": "government",
  "U.S. Local Government": "government",
  "U.S. Government Authorities": "government",
  "Native American Tribal Government": "tribal", // FABS adds Government beside it, which gives government too
  Individuals: "individual",
};

const opt = <T extends z.ZodType>(t: T) => t.nullish();
const Location = z.object({ state_code: opt(z.string()), city_name: opt(z.string().max(200)) });
// The bounds the table checks, so a record that would be refused is skipped instead of sticking the sync
const Row = z.object({
  generated_internal_id: z.string().max(200).regex(SOURCE_ID),
  "Award Type": z.enum(Object.keys(TYPE_CODE) as [string, ...string[]]),
  "Award ID": opt(z.string().max(200)),
  "Recipient Name": opt(z.string().max(500)),
  "Recipient UEI": opt(z.string().max(50)),
  "Recipient Location": opt(Location),
  "Primary Place of Performance": opt(Location),
  "Start Date": opt(z.string()),
  "End Date": opt(z.string()),
  "Award Amount": opt(z.number().refine((n) => Number.isSafeInteger(Math.round(n * 100)))),
  "Awarding Agency": opt(z.string().max(500)),
  "Awarding Sub Agency": opt(z.string().max(500)),
  "Assistance Listings": opt(z.array(z.object({ cfda_number: opt(z.string().max(20)) }))),
  "Base Obligation Date": opt(z.string()),
  "Last Modified Date": opt(z.string()),
});
const ListResponse = z.object({ results: z.array(z.unknown()), page_metadata: z.object({ hasNext: z.boolean() }) });
const Detail = z.object({
  generated_unique_award_id: z.string(),
  type: z.enum(AWARD_TYPES),
  recipient: z.object({ business_categories: z.array(z.string()) }),
  funding_opportunity: z.object({ number: z.string().nullable() }),
  period_of_performance: opt(z.object({ start_date: opt(z.string()), end_date: opt(z.string()) })),
  place_of_performance: opt(z.object({ state_code: opt(z.string()) })),
});
// The API's own answer for an id it does not have (404 {"detail": "No Award found with: ..."}, live 2026-11-16): any other 404 is a misrouted call
const NOT_FOUND = "USASPENDING_NOT_FOUND";
const NotFoundBody = z.object({ detail: z.string().startsWith("No Award found") });

const text = (s: string | null | undefined): string | null => (s != null && s.trim() !== "" ? s.trim() : null);
const state = (s: string | null | undefined): string | null => (/^[A-Z]{2}$/.test(s ?? "") ? s! : null);
const date = (s: string | null | undefined): string | null => (s ? parseSourceDate(s) : null);
// The federal fiscal year: October to December belong to the next year
const fiscalYear = (d: string | null): number | null => (d ? Number(d.slice(0, 4)) + (Number(d.slice(5, 7)) >= 10 ? 1 : 0) : null);
// shortcut: "Last Modified Date" ("2026-09-21 17:21:58") states no zone; read as UTC (hours off at most), until USAspending documents one
function instant(s: string | null | undefined): string | null {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(s ?? "");
  const at = m && parseSourceDate(m[1]) ? Date.parse(`${m[1]}T${m[2]}Z`) : NaN;
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

/** One search row as an award record (the detail fields empty), or null when it does not parse or is not a grant (02 to 05). */
export function mapListRow(row: unknown): NormalizedAward | null {
  const parsed = Row.safeParse(row);
  if (!parsed.success) return null;
  const r = parsed.data;
  const awardDate = date(r["Base Obligation Date"]);
  const amount = r["Award Amount"];
  return {
    source_id: r.generated_internal_id,
    award_number: text(r["Award ID"]),
    opportunity_number: null, // the detail's
    awarding_agency: text(r["Awarding Agency"]),
    awarding_sub_agency: text(r["Awarding Sub Agency"]),
    assistance_listings: [...new Set((r["Assistance Listings"] ?? []).flatMap((l) => text(l.cfda_number) ?? []))].sort(),
    recipient_name: text(r["Recipient Name"]), // an individual comes masked as "INDIVIDUAL RECIPIENT" (live)
    recipient_uei: text(r["Recipient UEI"]),
    recipient_state: state(r["Recipient Location"]?.state_code),
    recipient_city: text(r["Recipient Location"]?.city_name),
    place_state: state(r["Primary Place of Performance"]?.state_code),
    recipient_classes: [], // the detail's
    title: null, // USAspending has no title apart from its description, which is never stored (spec §4.3)
    amount_obligated_cents: amount == null ? null : Math.round(amount * 100), // a de-obligation can make it negative: kept as given
    amount_total_cents: null, // grants state no expected total (NSF adds one, Task 12)
    fiscal_year: fiscalYear(awardDate),
    award_date: awardDate,
    start_date: date(r["Start Date"]),
    end_date: date(r["End Date"]),
    award_type: TYPE_CODE[r["Award Type"]]!,
    official_url: `https://www.usaspending.gov/award/${encodeURIComponent(r.generated_internal_id)}`,
    raw: capAwardRaw(row),
    source_updated_at: instant(r["Last Modified Date"]),
  };
}

export type AwardDetail = Pick<NormalizedAward, "opportunity_number" | "recipient_classes" | "amount_total_cents" | "place_state" | "start_date" | "end_date">;

/** One award detail as its detail fields, or null when it does not parse, is not a grant, or is not `sourceId`'s. */
export function mapDetail(data: unknown, sourceId: string): AwardDetail | null {
  const parsed = Detail.safeParse(data);
  if (!parsed.success || parsed.data.generated_unique_award_id !== sourceId) return null;
  const d = parsed.data;
  const number = text(d.funding_opportunity.number);
  const opportunity = number === null || number.toUpperCase() === NO_NUMBER ? null : normalizeOpportunityNumber(number);
  return {
    opportunity_number: opportunity !== null && opportunity.length <= 200 ? opportunity : null,
    // Object.hasOwn: a value such as "constructor" must never read the object's prototype
    recipient_classes: [...new Set(d.recipient.business_categories.flatMap((v) => (Object.hasOwn(RECIPIENT_CLASS_MAP, v) ? [RECIPIENT_CLASS_MAP[v]!] : [])))].sort(),
    amount_total_cents: null, // an assistance award states no expected total (the contract's FinancialAssistanceResponse has none)
    place_state: state(d.place_of_performance?.state_code),
    start_date: date(d.period_of_performance?.start_date),
    end_date: date(d.period_of_performance?.end_date),
  };
}

// date_signed compares both ends with the base transaction date, the sort's Base Obligation Date (ruling T11-e, spec §5.1): without it an award
// signed before the window comes back for a later action (an HHS award of 2017 did, LIVE CHECK 1a; not with it, LIVE CHECK 1l)
const period = (year: number) => ({ start_date: `${year - 1}-10-01`, end_date: `${year}-09-30`, date_type: "date_signed" });

export function usaspending(opts: { fetchImpl?: typeof fetch } = {}) {
  // The parsed JSON body of a 200 answer. providerFetch turns any other status into a ProviderError (code and status only).
  async function call(method: "GET" | "POST", path: string, body: object | undefined, deadline: number | undefined): Promise<unknown> {
    const url = `${testBase("USASPENDING_BASE_URL") ?? ORIGIN}${path}`; // refused in production when set (Task 89)
    for (let attempt = 0; ; attempt++) {
      try {
        // redirect "error": a request never follows a redirect to another origin or to http
        const response = await providerFetch("usaspending", url, { method, headers: HEADERS, body: body && JSON.stringify(body), cache: "no-store", redirect: "error" }, {
          timeoutMs: TIMEOUT_MS, deadline, fetchImpl: opts.fetchImpl,
          mapError: (status, received) => (status === 404 && NotFoundBody.safeParse(received).success ? NOT_FOUND : null),
        });
        // a body that stops part-way (a timeout or a reset connection) is a network failure like any other, never a shape change
        const received = await response.text().catch((error: unknown) => {
          const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
          throw new ProviderError(timedOut ? "USASPENDING_TIMEOUT" : "USASPENDING_NETWORK", null, true, null);
        });
        try {
          return JSON.parse(received);
        } catch {
          throw new ProviderError("USASPENDING_SHAPE", response.status, true, null); // read in full but not JSON: a shape change
        }
      } catch (error) {
        // null for a shape change (a 200) and for a 404 or any other 4xx but 429; at least a second, a Retry-After of 0 included (spec §5.1)
        const wait = retryWait(error, attempt, deadline);
        const gap = wait === null ? null : Math.max(wait, MIN_GAP_MS);
        if (gap === null || (deadline !== undefined && Date.now() + gap >= deadline)) throw error;
        await new Promise((resolve) => setTimeout(resolve, gap));
      }
    }
  }

  return {
    /** One page (from 1) of a listing's grants in the given fiscal years, newest award date first. `deadline` (epoch ms): no call or retry runs past it. */
    async list(listing: string, page: number, fiscalYears: readonly number[], deadline?: number): Promise<{ records: NormalizedAward[]; hasNext: boolean; skipped: number }> {
      if (!LISTING.test(listing)) throw new RangeError("An Assistance Listing is written NN.NNN.");
      if (!Number.isSafeInteger(page) || page < 1) throw new RangeError("Pages start at 1.");
      if (fiscalYears.length === 0 || !fiscalYears.every((y) => Number.isInteger(y) && y >= FIRST_FISCAL_YEAR && y <= 2200)) {
        throw new RangeError(`Fiscal years are whole years from ${FIRST_FISCAL_YEAR}.`);
      }
      const response = ListResponse.safeParse(await call("POST", "/api/v2/search/spending_by_award/", {
        filters: { award_type_codes: AWARD_TYPES, program_numbers: [listing], time_period: fiscalYears.map(period) },
        fields: FIELDS, limit: PAGE_SIZE, page, ...SORT,
      }, deadline));
      if (!response.success) throw new ProviderError("USASPENDING_SHAPE", 200, true, null);
      const { results, page_metadata } = response.data;
      const records = results.map(mapListRow).filter((r) => r !== null);
      return { records, hasNext: page_metadata.hasNext, skipped: results.length - records.length };
    },
    /** One award's detail fields; null when USAspending has no such award. Throws on a response that does not parse. */
    async detail(sourceId: string, deadline?: number): Promise<AwardDetail | null> {
      if (sourceId.length > 200 || !SOURCE_ID.test(sourceId)) throw new RangeError("A USAspending assistance award id starts ASST_.");
      let body: unknown;
      try {
        body = await call("GET", `/api/v2/awards/${encodeURIComponent(sourceId)}/`, undefined, deadline);
      } catch (error) {
        if (error instanceof ProviderError && error.code === NOT_FOUND) return null;
        throw error;
      }
      const detail = mapDetail(body, sourceId);
      if (!detail) throw new ProviderError("USASPENDING_SHAPE", 200, true, null);
      return detail;
    },
  };
}
