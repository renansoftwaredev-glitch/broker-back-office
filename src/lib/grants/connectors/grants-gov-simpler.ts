// The Simpler.Grants.gov API as a second Grants.gov backend (spec §5.1, Task 16): POST /v1/opportunities/search for a page, GET
// /v1/opportunities/{legacy_opportunity_id} for one record. Field names, paths and the X-API-Key scheme are from the official OpenAPI
// document (https://api.simpler.grants.gov/openapi.json, read 2026-11-14); no live call has been made, a key is needed. Records land on the
// same row as the legacy backend's: source_id is the legacy opportunity id. Every response is parsed with zod: a search item that fails is
// skipped and counted, a detail that fails throws. The key goes only in the X-API-Key header: errors carry a code and a status, never a
// header, a body or the key (providerFetch), and raw holds the parsed record, which never contains it.
import { z } from "zod";
import { ProviderError } from "@/lib/automation/errors";
import { providerFetch } from "@/lib/connectors/http";
import { testBase } from "@/lib/connectors/test-override";
import { retryWait } from "./grants-gov-legacy";
import {
  capRaw, closeFields, parseSourceDate, type CloseDefault, type GrantsGovBackend, type Instrument, type NormalizedOpportunity, type SearchOpportunity,
} from "./normalized";

const ORIGIN = "https://api.simpler.grants.gov";
const PAGE_SIZE = 100; // the docs allow 1 to 5000 (spec §5.1 says 100); 100 matches the spec until the smoke run proves more
const TIMEOUT_MS = 15_000;
const STATUSES = ["forecasted", "posted", "closed", "archived"] as const;

/** Simpler's applicant_types names to Grants.gov's applicant codes, one to one (spec §5.1; OpportunitySummaryV1Schema.applicant_types). */
export const SIMPLER_APPLICANT_TO_CODE: Readonly<Record<string, string>> = {
  state_governments: "00",
  county_governments: "01",
  city_or_township_governments: "02",
  special_district_governments: "04",
  independent_school_districts: "05",
  public_and_state_institutions_of_higher_education: "06",
  federally_recognized_native_american_tribal_governments: "07",
  public_and_indian_housing_authorities: "08",
  other_native_american_tribal_organizations: "11",
  nonprofits_non_higher_education_with_501c3: "12",
  nonprofits_non_higher_education_without_501c3: "13",
  private_institutions_of_higher_education: "20",
  individuals: "21",
  for_profit_organizations_other_than_small_businesses: "22",
  small_businesses: "23",
  other: "25",
  unrestricted: "99",
};
// OpportunitySummaryV1Schema.funding_categories (28 values) to the description the legacy backend writes into activities. Only Health and
// Energy are confirmed (recorded fetchOpportunity responses: {"id":"HL","description":"Health"}, {"id":"EN","description":"Energy"}); the other
// categories are accepted but give no text until the smoke run confirms their legacy descriptions (search2's facet labels are a likely source).
const CATEGORY_DESCRIPTION: Readonly<Record<string, string | null>> = {
  ...Object.fromEntries(
  [
    "recovery_act", "agriculture", "arts", "business_and_commerce", "community_development", "consumer_protection", "disaster_prevention_and_relief",
    "education", "employment_labor_and_training", "environment", "food_and_nutrition", "housing", "humanities", "infrastructure_investment_and_jobs_act",
    "information_and_statistics", "income_security_and_social_services", "law_justice_and_legal_services", "natural_resources", "opportunity_zone_benefits",
    "regional_development", "science_technology_and_other_research_and_development", "transportation", "affordable_care_act", "other",
    "energy_infrastructure_and_critical_mineral_and_materials", "recreation_and_tourism",
  ].map((c) => [c, null]),
  ),
  energy: "Energy",
  health: "Health",
};

// A field may be missing or null (not stated), but a wrong type or an unknown value is a shape change: the search skips and counts the item
// and a detail throws, so a change on Simpler's side never blanks a stored value or drops a rule (review 1, Important 1; legacy does the same).
// Only a date that does not parse reads as not stated (Review Focus 1).
const opt = <T extends z.ZodType>(t: T) => t.nullish();
const dollars = opt(z.number().int().nonnegative());
const Summary = z.object({
  additional_info_url: opt(z.string()),
  applicant_eligibility_description: opt(z.string()),
  applicant_types: opt(z.array(z.enum(Object.keys(SIMPLER_APPLICANT_TO_CODE) as [string, ...string[]]))),
  archive_date: opt(z.string()),
  award_ceiling: dollars,
  award_floor: dollars,
  estimated_total_program_funding: dollars,
  expected_number_of_awards: opt(z.number().int().min(0).max(999_999_999)),
  close_date: opt(z.string()),
  close_date_description: opt(z.string()),
  forecasted_close_date_description: opt(z.string()),
  funding_instruments: opt(z.array(z.enum(["grant", "cooperative_agreement", "procurement_contract", "other"]))),
  funding_categories: opt(z.array(z.enum(Object.keys(CATEGORY_DESCRIPTION) as [string, ...string[]]))),
  is_cost_sharing: opt(z.boolean()),
  is_forecast: opt(z.boolean()),
  post_date: opt(z.string()),
  summary_description: opt(z.string()),
  updated_at: opt(z.string()),
});
// The bounds the table checks, so a record that would be refused is skipped instead of sticking the sync
const Item = z.object({
  legacy_opportunity_id: z.number().int().positive().max(999_999_999_999),
  opportunity_id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
  opportunity_status: z.enum(STATUSES),
  opportunity_title: z.string().max(1000).refine((s) => s.trim() !== ""),
  opportunity_number: opt(z.string().max(200)),
  agency_code: opt(z.string().max(100)),
  agency_name: opt(z.string().max(500)),
  opportunity_assistance_listings: opt(z.array(z.object({ assistance_listing_number: opt(z.string()) }))),
  summary: Summary,
  attachments: z.array(z.unknown()).optional(), // the detail only; each is parsed alone (attachmentsOf)
});
const Attachment = z.object({ file_name: z.string().min(1), download_path: z.string(), mime_type: opt(z.string()), file_size_bytes: opt(z.number().int().nonnegative()) });
// The API's own not-found answer (ErrorResponseSchema with status_code 404): any other 404 is a misrouted call, not a missing record
const NOT_FOUND = "SIMPLER_GRANTS_GOV_NOT_FOUND";
const NotFoundBody = z.object({ status_code: z.literal(404) });
const SearchResponse = z.object({
  data: z.array(z.unknown()),
  pagination_info: z.object({ total_pages: z.number().int().nonnegative(), total_records: z.number().int().nonnegative() }),
});
const DetailResponse = z.object({ data: z.unknown() });

const given = (s: string | null | undefined): s is string => s != null && s.trim() !== "";
const text = (s: string | null | undefined): string | null => (given(s) ? s : null);
const https = (u: string | null | undefined): string | null => (/^https:\/\/\S+$/.test(u?.trim() ?? "") && u!.trim().length <= 2000 ? u!.trim() : null);
const cents = (n: number | null | undefined): number | null => (n == null ? null : n * 100);

function attachmentsOf(items: unknown[]): NormalizedOpportunity["attachments"] {
  return items.flatMap((item) => {
    const a = Attachment.safeParse(item).data;
    const url = https(a?.download_path);
    return a && url ? [{ name: a.file_name, url, mime: text(a.mime_type), size: a.file_size_bytes ?? null }] : [];
  });
}

// One search item or detail as the full normalized record (without raw and attachments, which only a detail carries), or null when it does not parse.
function build(data: unknown, closeDefault: CloseDefault): { record: NormalizedOpportunity; item: z.infer<typeof Item> } | null {
  const parsed = Item.safeParse(data);
  if (!parsed.success) return null;
  const i = parsed.data;
  const s = i.summary;
  const forecast = i.opportunity_status === "forecasted" || s.is_forecast === true;
  const updated = s.updated_at ? Date.parse(s.updated_at) : NaN;
  const id = String(i.legacy_opportunity_id);
  const record: NormalizedOpportunity = {
    source_key: "grants_gov", source_id: id, record_type: "opportunity", backend: "simpler", simpler_id: i.opportunity_id,
    opportunity_number: text(i.opportunity_number), title: i.opportunity_title, funder_name: text(i.agency_name), funder_code: text(i.agency_code),
    official_url: `https://grants.gov/search-results-detail/${id}`, additional_info_url: https(s.additional_info_url),
    instruments: [...new Set(s.funding_instruments ?? [])].sort() as Instrument[],
    source_status: i.opportunity_status,
    open_date: given(s.post_date) ? parseSourceDate(s.post_date) : null,
    // a forecast's close date is an estimate and Simpler sets close_date only for a posted record: it stays null in both, like the legacy mapper
    ...closeFields(forecast || !given(s.close_date) ? null : parseSourceDate(s.close_date), closeDefault),
    close_date_text: text(forecast ? s.forecasted_close_date_description : s.close_date_description),
    rolling: false, // Simpler has no rolling-deadline field
    archive_date: given(s.archive_date) ? parseSourceDate(s.archive_date) : null,
    award_floor_cents: cents(s.award_floor), award_ceiling_cents: cents(s.award_ceiling), total_funding_cents: cents(s.estimated_total_program_funding),
    expected_awards: s.expected_number_of_awards ?? null, cost_sharing: s.is_cost_sharing ?? null,
    applicant_codes: [...new Set((s.applicant_types ?? []).map((t) => SIMPLER_APPLICANT_TO_CODE[t]!))].sort(),
    eligibility_text: text(s.applicant_eligibility_description),
    locations: null, // not stated by Simpler
    assistance_listings: [...new Set((i.opportunity_assistance_listings ?? []).map((l) => l.assistance_listing_number?.trim()).filter((n): n is string => !!n))].sort(),
    description: text(s.summary_description),
    activities: text((s.funding_categories ?? []).flatMap((c) => CATEGORY_DESCRIPTION[c] ?? []).join("; ")), // as the legacy backend writes it, so a switch keeps it
    submission_text: null, // not stated by Simpler
    attachments: [], raw: null,
    source_updated_at: Number.isNaN(updated) ? null : new Date(updated).toISOString(),
  };
  return { record, item: i };
}

/** One GET /v1/opportunities/{id} record (its `data`) as the full normalized record, or null when it does not parse. */
export function mapDetail(data: unknown, closeDefault: CloseDefault): NormalizedOpportunity | null {
  const built = build(data, closeDefault);
  if (!built) return null;
  return { ...built.record, attachments: attachmentsOf(built.item.attachments ?? []), raw: capRaw(built.item) };
}

// The close fields travel together (T15-c); the rest of what a search never states is left out, never sent as null (T15-b, T15-h)
const CLOSE = new Set(["close_at", "close_tz", "close_time_basis"]);
const DETAIL_ONLY = new Set(["rolling", "attachments", "raw"]);

/**
 * One search item as a search record, or null when it does not parse or has no legacy id. It holds only the keys the item carries with a
 * value: an empty field is left out, so a search never clears what a detail fetch wrote; without a close date the other close fields are
 * left out too, and with one they are all sent (close_at null when the time is unknown).
 */
export function mapSearchItem(data: unknown, closeDefault: CloseDefault): SearchOpportunity | null {
  const record = build(data, closeDefault)?.record;
  if (!record) return null;
  return Object.fromEntries(
    Object.entries(record).filter(([k, v]) => {
      if (DETAIL_ONLY.has(k)) return false;
      if (CLOSE.has(k)) return record.close_date !== null;
      return v !== null && v !== "" && !(Array.isArray(v) && v.length === 0);
    }),
  ) as SearchOpportunity;
}

/** The Simpler backend. `closeDefault` is grant_sources.default_close_* for grants_gov (null when Grants.gov states none). */
export function simplerBackend(apiKey: string, opts: { fetchImpl?: typeof fetch; closeDefault?: CloseDefault } = {}): GrantsGovBackend {
  const key = apiKey.trim();
  // visible ASCII only, so the runtime never refuses it as a header (which would read as a retryable network failure); the message never quotes it
  if (!/^[!-~]+$/.test(key)) throw new RangeError("A Simpler.Grants.gov key is required, in visible ASCII.");
  const closeDefault = opts.closeDefault ?? null;
  const headers = { "Content-Type": "application/json", "User-Agent": "TrifectaCRM-grants/1.0", "X-API-Key": key };

  // The parsed JSON body of a 200 answer. providerFetch turns any other status into a ProviderError (code and status only).
  async function call(method: "GET" | "POST", path: string, body: object | undefined, deadline: number | undefined): Promise<unknown> {
    const url = `${testBase("SIMPLER_GRANTS_BASE_URL") ?? ORIGIN}${path}`; // refused in production when set (Task 89)
    for (let attempt = 0; ; attempt++) {
      try {
        // redirect "error" (fix wave C, L2): the X-API-Key header never follows a redirect to another origin or to http
        const response = await providerFetch("simpler.grants.gov", url, { method, headers, body: body && JSON.stringify(body), cache: "no-store", redirect: "error" }, { timeoutMs: TIMEOUT_MS, deadline, fetchImpl: opts.fetchImpl, mapError: (status, body) => (status === 404 && NotFoundBody.safeParse(body).success ? NOT_FOUND : null) });
        // a body that stops part-way (a timeout or a reset connection) is a network failure like any other, never a shape change
        const received = await response.text().catch((error: unknown) => {
          const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
          throw new ProviderError(timedOut ? "SIMPLER_GRANTS_GOV_TIMEOUT" : "SIMPLER_GRANTS_GOV_NETWORK", null, true, null);
        });
        try {
          return JSON.parse(received);
        } catch {
          throw new ProviderError("SIMPLER_GRANTS_GOV_SHAPE", response.status, true, null); // read in full but not JSON: a shape change
        }
      } catch (error) {
        const wait = error instanceof ProviderError && error.code.endsWith("_SHAPE") ? null : retryWait(error, attempt, deadline);
        if (wait === null) throw error;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  }

  return {
    name: "simpler",
    async search(page, deadline) {
      if (!Number.isSafeInteger(page) || page < 1) throw new RangeError("Pages start at 1.");
      const response = SearchResponse.safeParse(await call("POST", "/v1/opportunities/search", {
        filters: { opportunity_status: { one_of: ["forecasted", "posted"] } },
        // sorted by id so a page boundary never moves between two calls of one sync
        pagination: { page_offset: page, page_size: PAGE_SIZE, sort_order: [{ order_by: "opportunity_id", sort_direction: "ascending" }] },
      }, deadline));
      if (!response.success) throw new ProviderError("SIMPLER_GRANTS_GOV_SHAPE", 200, true, null);
      const { data, pagination_info } = response.data;
      const records = data.map((item) => mapSearchItem(item, closeDefault)).filter((r) => r !== null);
      return { records, total: pagination_info.total_records, skipped: data.length - records.length, hasMore: data.length > 0 && page < pagination_info.total_pages };
    },
    async fetch(sourceId, deadline) {
      if (!/^\d{1,12}$/.test(sourceId)) throw new RangeError("A Grants.gov id is a number.");
      let body: unknown;
      try {
        body = await call("GET", `/v1/opportunities/${Number(sourceId)}`, undefined, deadline);
      } catch (error) {
        if (error instanceof ProviderError && error.code === NOT_FOUND) return null; // the docs' answer for an id Simpler does not have
        throw error;
      }
      const response = DetailResponse.safeParse(body);
      const record = response.success ? mapDetail(response.data.data, closeDefault) : null;
      if (!record || record.source_id !== String(Number(sourceId))) throw new ProviderError("SIMPLER_GRANTS_GOV_SHAPE", 200, true, null);
      return record;
    },
  };
}
