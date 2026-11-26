// SAM.gov Assistance Listings (spec §5.2, Task 17): GET https://api.sam.gov/assistance-listings/v1/search, a page of federal assistance
// PROGRAMS (record_type "program", never open for applications: no close date, status "Program only"). Endpoint, parameters, response fields
// and the code lists are from the official docs (https://open.gsa.gov/api/assistance-listings-api/ and its OpenAPI file, read 2026-11-14); no
// live call has been made, a key is needed. Every listing is parsed with zod: a listing that fails is skipped and counted, an envelope that
// fails throws. The key is the api_key QUERY parameter (SAM.gov takes no header), so it is part of the request URL: providerFetch never lets
// a URL, header or body into an error, nothing here logs or records one, and raw is the listing, never the request.
import { z } from "zod";
import { ProviderError } from "@/lib/automation/errors";
import { providerFetch } from "@/lib/connectors/http";
import { testBase } from "@/lib/connectors/test-override";
import { retryWait } from "./grants-gov-legacy";
import { capRaw, type Instrument, type NormalizedOpportunity } from "./normalized";

const ORIGIN = "https://api.sam.gov";
// The docs' parameter table allows up to 1000; their error list says "PageSize must less than or equal to 100" (UNVERIFIED until the smoke run).
// 1000 keeps the daily sync inside the 10 calls a day a key without a SAM.gov role gets (spec §5): about 3 calls instead of about 23.
export const SAM_PAGE_SIZE = 1000;
const TIMEOUT_MS = 30_000; // a 1000-listing page is large (each listing carries its whole record)
const HEADERS = { Accept: "application/json", "User-Agent": "TrifectaCRM-grants/1.0" };

// The official assistance type codes, "Assistance Types (By Code)": Financial F001-F010, Non-Financial N001-N007. Each financial code's table
// instrument (a non-financial one states no instrument). Unknown codes are a shape change.
const INSTRUMENT_OF: Readonly<Record<string, Instrument | null>> = {
  F001: "grant", F002: "cooperative_agreement", F003: "loan", F004: "loan", F005: "insurance", F006: "direct_payment", F007: "direct_payment",
  F008: "other", F009: "other", F010: "other",
  N001: null, N002: null, N003: null, N004: null, N005: null, N006: null, N007: null,
};
/** The assistance type codes that are grants: those the mapper turns into "grant" or "cooperative_agreement" (the table's is_grant counts both), so the two never differ. */
export const SAM_GRANT_TYPES: readonly string[] = Object.keys(INSTRUMENT_OF).filter((c) => INSTRUMENT_OF[c] === "grant" || INSTRUMENT_OF[c] === "cooperative_agreement");

/**
 * The docs' "Eligible Award Applicant Types" (44 entity-type codes) to Grants.gov's two-digit applicant codes (spec §5.1). Only a clear
 * counterpart maps to a specific code; a nonprofit or a for-profit may hold either narrower Grants.gov status, so it maps to both (a nonprofit
 * may also be a private university, 20, and a state agency a public university, 06: Grants.gov's 12 and 13 exclude higher education); a type with
 * no counterpart (federal, territory, interstate, foreign, "Local", "State"...) is 25, "Others: see the eligibility text", so the hard
 * applicant rule built from these codes never rejects an applicant on a guess.
 */
export const SAM_APPLICANT_TO_CODE: Readonly<Record<string, readonly string[]>> = {
  ET11010: ["99"], ET11020: ["99"],
  ET21010: ["25"],
  ET22010: ["00"], ET22020: ["25"], ET22030: ["00", "06"], ET22040: ["25"], ET22050: ["25"],
  ET23010: ["07"], ET23020: ["11"], ET23030: ["08"],
  ET24010: ["02"], ET24020: ["01"], ET24030: ["05"], ET24040: ["05"], ET24050: ["25"],
  ET25010: ["08"], ET25020: ["04"], ET25030: ["04"], ET25040: ["04"], ET25050: ["04"], ET25060: ["04"], ET25070: ["04"],
  ET26010: ["25"], ET26020: ["25"], ET26030: ["25"], ET26040: ["25"],
  ET31010: ["25"], ET32010: ["25"], ET32020: ["25"], ET32030: ["25"], ET33010: ["25"],
  ET41010: ["12", "13", "20"], ET41020: ["12", "13", "20"], ET41030: ["22", "23"],
  ET51060: ["25"], ET51100: ["21"], ET51120: ["23"],
  ET59010: ["21"], ET59020: ["25"], ET59060: ["21"], ET59070: ["21"], ET59080: ["21"], ET59999: ["25"],
};

// A field may be missing or null (not stated), but a wrong type or an unknown value is a shape change: the listing is skipped and counted, so a
// change on SAM.gov's side never blanks a stored value or drops a rule (Task 16 review 1, Important 1).
const opt = <T extends z.ZodType>(t: T) => t.nullish();
const str = (max: number) => opt(z.string().max(max));
const Listing = z.object({
  assistanceListingId: z.string().regex(/^\d{2}\.[0-9A-Za-z]{2,6}$/),
  status: z.enum(["Active", "Inactive"]),
  title: z.string().max(1000).refine((s) => s.trim() !== ""),
  programId: z.string().regex(/^[0-9A-Za-z-]{8,64}$/), // the id of the listing's own page (the docs' example: a 32-character hex id); without it there is no page to link, so the listing is skipped
  publishedDate: opt(z.string()),
  programWebPage: opt(z.string()),
  federalOrganization: opt(z.object({ department: str(500), departmentCode: str(100), agency: str(500), agencyCode: str(100) })),
  overview: opt(z.object({ objective: opt(z.string()), assistanceListingDescription: opt(z.string()) })),
  financialInformation: opt(z.object({
    obligations: opt(z.array(z.object({ assistanceType: opt(z.object({ code: z.enum(Object.keys(INSTRUMENT_OF) as [string, ...string[]]) })) }))),
  })),
  criteriaForApplying: opt(z.object({
    applicant: opt(z.object({
      types: opt(z.array(z.object({ code: z.enum(Object.keys(SAM_APPLICANT_TO_CODE) as [string, ...string[]]) }))),
      description: opt(z.string()),
    })),
  })),
  assistanceApplication: opt(z.object({
    deadlines: opt(z.object({ description: opt(z.string()) })),
    applicationProcedure: opt(z.object({ description: opt(z.string()) })),
  })),
});
const Envelope = z.object({
  totalRecords: z.number().int().nonnegative(),
  pageSize: z.number().int().nonnegative(),
  pageNumber: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
  assistanceListingsData: z.array(z.unknown()),
});

const given = (s: string | null | undefined): s is string => s != null && s.trim() !== "";
const text = (s: string | null | undefined): string | null => (given(s) ? s : null);
const https = (u: string | null | undefined): string | null => (/^https:\/\/\S+$/.test(u?.trim() ?? "") && u!.trim().length <= 2000 ? u!.trim() : null);

/** Fix round 5 (review-fix4.md I-A): a listing's number as its record stores it, read apart from the strict parse; null when it has none. */
const listingId = (data: unknown): string | null => {
  const id = (data as { assistanceListingId?: unknown } | null)?.assistanceListingId;
  return typeof id === "string" && id.trim() !== "" ? id.trim() : null;
};

/** One listing as the full normalized program record, or null when it does not parse. */
export function mapListing(data: unknown): NormalizedOpportunity | null {
  const parsed = Listing.safeParse(data);
  if (!parsed.success) return null;
  const l = parsed.data;
  const id = l.assistanceListingId;
  const org = l.federalOrganization;
  const updated = l.publishedDate ? Date.parse(l.publishedDate) : NaN;
  const instruments = [...new Set((l.financialInformation?.obligations ?? []).flatMap((o) => INSTRUMENT_OF[o.assistanceType?.code ?? ""] ?? []))].sort();
  return {
    source_key: "sam_listings", source_id: id, record_type: "program", backend: null, simpler_id: null, opportunity_number: null,
    title: l.title.trim(), funder_name: text(org?.agency) ?? text(org?.department), funder_code: text(org?.agencyCode) ?? text(org?.departmentCode),
    // The docs name no page address. SAM.gov's own listing page is /fal/<programId>/view, UNVERIFIED until a record is opened (Task 26).
    official_url: `https://sam.gov/fal/${l.programId}/view`, additional_info_url: https(l.programWebPage),
    instruments, source_status: l.status.toLowerCase(),
    open_date: null, // publishedDate is when the listing was published, not an application opening
    // a program has no deadline: the close fields travel together (T15-c)
    close_date: null, close_at: null, close_tz: null, close_time_basis: "unknown",
    close_date_text: text(l.assistanceApplication?.deadlines?.description),
    rolling: false, archive_date: null,
    // rangeAndAverageAssistance is the range of PAST awards, not an award floor or ceiling, and a rule would cite a field SAM does not have (T17-b)
    award_floor_cents: null, award_ceiling_cents: null,
    total_funding_cents: null, expected_awards: null, // obligations are per assistance type and year, not one program total
    cost_sharing: null, // the docs' matching flags are not a stated requirement (the example has isApplicable false and matching true)
    applicant_codes: [...new Set((l.criteriaForApplying?.applicant?.types ?? []).flatMap((t) => SAM_APPLICANT_TO_CODE[t.code]!))].sort(),
    eligibility_text: text(l.criteriaForApplying?.applicant?.description),
    locations: null, assistance_listings: [id],
    description: text(l.overview?.objective) ?? text(l.overview?.assistanceListingDescription),
    activities: null, submission_text: text(l.assistanceApplication?.applicationProcedure?.description),
    attachments: [],
    // outside the content hash and only describes the source, so an unparseable date is null, not a shape error (T17-a)
    source_updated_at: Number.isNaN(updated) ? null : new Date(updated).toISOString(),
    // the listing as received, without its contacts (people's names, emails and phone numbers are not needed to show a program)
    raw: capRaw(Object.fromEntries(Object.entries(data as object).filter(([k]) => k !== "contacts"))),
  };
}

/**
 * The SAM.gov Assistance Listings source. Without a key (null, empty or blank) it is unavailable and no request is ever made. `page(n)` is
 * 1-based like the Grants.gov backends, and `deadline` (epoch ms) stops any call or retry past it. `ids`: every listing's number (listingId), one a
 * listing in its order, also of those skipped (fix round 5). `total`: the answer's totalRecords, which the sync holds the run's pages to (fix round 6). The
 * docs and the recorded answer name no sort parameter, so none is sent (UNVERIFIED until the smoke run whether SAM.gov keeps its order between pages).
 */
export function samListings(apiKey: string | null, opts: { fetchImpl?: typeof fetch } = {}):
  { available: false; reason: "key_not_set" } |
  { available: true; page(n: number, deadline?: number): Promise<{ records: NormalizedOpportunity[]; total: number; totalPages: number; skipped: number; ids: (string | null)[] }> } {
  const key = apiKey?.trim() ?? "";
  if (key === "") return { available: false, reason: "key_not_set" };
  // visible ASCII only, so the runtime never refuses it and a bad value never reads as a retryable network failure; the message never quotes it
  if (!/^[!-~]+$/.test(key)) throw new RangeError("A SAM.gov API key is required, in visible ASCII.");

  // The parsed JSON body of a 200 answer. providerFetch turns any other status into a ProviderError (code and status only).
  async function call(n: number, deadline: number | undefined): Promise<unknown> {
    // URLSearchParams percent-encodes the key; the URL lives only in this frame and is never passed to anything that logs or throws it
    // api_key last: a log that truncates the URL would then cut the key off, not print its start
    const query = new URLSearchParams({ pageSize: String(SAM_PAGE_SIZE), pageNumber: String(n), status: "Active", api_key: key });
    const url = `${testBase("SAM_BASE_URL") ?? ORIGIN}/assistance-listings/v1/search?${query}`; // refused in production when set (Task 89)
    for (let attempt = 0; ; attempt++) {
      try {
        // redirect "error" (fix wave C, L2): the api_key in the query never follows a redirect to another origin or to http
        const response = await providerFetch("sam", url, { method: "GET", headers: HEADERS, cache: "no-store", redirect: "error" }, { timeoutMs: TIMEOUT_MS, deadline, fetchImpl: opts.fetchImpl });
        // a body that stops part-way (a timeout or a reset connection) is a network failure like any other, never a shape change
        const received = await response.text().catch((error: unknown) => {
          const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
          throw new ProviderError(timedOut ? "SAM_TIMEOUT" : "SAM_NETWORK", null, true, null);
        });
        try {
          return JSON.parse(received);
        } catch {
          throw new ProviderError("SAM_SHAPE", response.status, true, null); // read in full but not JSON: a shape change
        }
      } catch (error) {
        // never a 429 (a daily quota does not clear in seconds) and never a shape error; anything else retries at most 3 times, so one page() makes at most 4 calls
        const wait = error instanceof ProviderError && (error.code.endsWith("_SHAPE") || error.status === 429) ? null : retryWait(error, attempt, deadline);
        if (wait === null) throw error;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  }

  return {
    available: true,
    async page(n, deadline) {
      if (!Number.isSafeInteger(n) || n < 1) throw new RangeError("Pages start at 1.");
      const envelope = Envelope.safeParse(await call(n, deadline));
      if (!envelope.success) throw new ProviderError("SAM_SHAPE", 200, true, null);
      const { assistanceListingsData: data, totalPages, totalRecords, pageSize } = envelope.data;
      // The docs disagree on whether pageNumber starts at 0 or 1 (table: 0; OpenAPI file and examples: 1), and an API that is 0-based echoes the
      // number it was sent. So the answer must echo the page asked for, state the size asked for (no silent cap), and hold exactly the records
      // that page holds in a 1-based list (a full page before the last, the rest on the last): a 0-based API serves a short page 2 and fails here.
      const expected = Math.min(pageSize, Math.max(0, totalRecords - (n - 1) * pageSize));
      if (envelope.data.pageNumber !== n || pageSize !== SAM_PAGE_SIZE || (n <= totalPages && data.length !== expected)) throw new ProviderError("SAM_SHAPE", 200, true, null);
      const records = data.map(mapListing).filter((r) => r !== null);
      return { records, total: totalRecords, totalPages, skipped: data.length - records.length, ids: data.map(listingId) };
    },
  };
}
