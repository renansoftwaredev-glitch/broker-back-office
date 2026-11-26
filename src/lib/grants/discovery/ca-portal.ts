// The California Grants Portal (spec §5.6, Phase 3 Task 45): the State Library's open dataset on data.ca.gov, CKAN datastore_search on
// resource 111c8c88-21f6-453c-ae2c-b4785a0624f5, keyless, "Other (Public Domain)", updated daily. Built from one page recorded live on
// 2026-11-22 (LIVE CHECK 6, tests/fixtures/grants/ca-portal): 37 fields (the datastore's _id and 36 portal columns), paged by limit and offset
// (CKAN's own docs: limit defaults to 100, at most 32,000 unless the site sets less; the answer echoes both, so a cap shows), Status exactly
// active, closed or forecasted. The value lists of Type, ApplicantType, MatchingFunds, Status and LOI were read across the whole dataset
// (value-lists.json); the maps below hold only values from those lists, and a value they do not know maps to nothing. Every row is parsed with
// zod: a row that fails (no PortalID, an unknown status) is skipped and counted, a page none of whose rows parses throws, and so does an answer
// that is not the page asked for. Requests carry no customer data and a generic client name; one request a job, the next page queued a second
// later (sync-ca-portal.ts).
import { z } from "zod";
import { ProviderError } from "@/lib/automation/errors";
import { testBase } from "@/lib/connectors/test-override";
import { callSource } from "@/lib/grants/awards/source-call";
import { capRaw, type Instrument, type NormalizedOpportunity, parseSourceDate } from "@/lib/grants/connectors/normalized";

const ORIGIN = "https://data.ca.gov";
const RESOURCE = "111c8c88-21f6-453c-ae2c-b4785a0624f5";
/** CKAN's default page: 100 rows is about 400 KB, and 2,035 rows (the recorded total) take 21 jobs a day. */
export const CA_PAGE_SIZE = 100;
const TIMEOUT_MS = 30_000;
const HEADERS = { Accept: "application/json", "User-Agent": "TrifectaCRM-grants/1.0" };

/**
 * The recorded ApplicantType items that map to Grants.gov's applicant codes (spec §5.1): only Business, a business small or not (22, 23;
 * ruling T45-e, M-8). A row naming any other item, alone or beside Business, gets no code at all: its applicant type stays not stated, so no
 * hard applicant rule rests on a broad guess and the check says Needs verification.
 */
export const CA_APPLICANT_TO_CODE: Readonly<Record<string, readonly string[]>> = { Business: ["22", "23"] };

/** The recorded MatchingFunds values: whether a match is required. A value not listed is not stated (null). */
export const CA_MATCHING_REQUIRED: Readonly<Record<string, boolean>> = {
  "Not Required": false, "0%": false,
  ...Object.fromEntries(["1%", "5%", "8%", "10%", "11%", "12%", "15%", "20%", "24%", "25%", "30%", "33%", "35%", "40%", "47%", "50%", "90%", "100%"].map((v) => [v, true])),
};

// The recorded Type items (a row may hold both, "Grant; Loan")
const INSTRUMENT_OF: Readonly<Record<string, Instrument>> = { Grant: "grant", Loan: "loan" };

const str = z.string().nullish();
const Row = z.object({
  PortalID: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  Status: z.string().transform((s) => s.trim().toLowerCase()).pipe(z.enum(["active", "closed", "forecasted"])),
  Title: z.string().transform((s) => s.trim()).pipe(z.string().min(1).max(1000)),
  AgencyDept: str, Type: str, LOI: str, Categories: str, Purpose: str, Description: str, ApplicantType: str, ApplicantTypeNotes: str,
  Geography: str, MatchingFunds: str, EstAvailFunds: str, EstAwards: str, EstAmounts: str, OpenDate: str, ApplicationDeadline: str, GrantURL: str,
});

const given = (s: string | null | undefined): s is string => s != null && s.trim() !== "";
const text = (s: string | null | undefined): string | null => (given(s) ? s.trim() : null);
const joined = (...parts: (string | null | undefined)[]): string | null => parts.filter(given).map((p) => p.trim()).join("\n\n") || null;
const https = (u: string | null | undefined): string | null => (/^https:\/\/\S+$/.test(u?.trim() ?? "") && u!.trim().length <= 2000 ? u!.trim() : null);
const items = (s: string | null | undefined): string[] => (given(s) ? s.split(";").map((t) => t.trim()).filter(Boolean) : []);
// "$2,114,203.00" in cents; anything else (words, a range) is null
function cents(s: string | null | undefined): number | null {
  const m = /^\$(\d{1,3}(?:,\d{3})*|\d+)\.(\d{2})$/.exec(s?.trim() ?? "");
  const n = m ? Number(m[1]!.replaceAll(",", "")) * 100 + Number(m[2]) : NaN;
  return Number.isSafeInteger(n) ? n : null;
}
// "2026-12-18 16:00:00" (the portal's form, a time with no zone) or any form parseSourceDate reads, as the date; else null
const dayOf = (s: string | null | undefined): string | null => parseSourceDate(/^(\d{4}-\d{2}-\d{2}) \d{2}:\d{2}(?::\d{2})?$/.exec(s?.trim() ?? "")?.[1] ?? s);

export type CaOpportunity = Omit<NormalizedOpportunity, "official_url"> & { official_url: string | null };
export type CaRow = { opportunity: CaOpportunity; details: { deadline_kind: "loi" | "not_stated"; coverage: "state" } };

/**
 * One portal row as a normalized opportunity and its program details, or null when it does not parse. A GrantURL that is not https gives
 * official_url null: such a row cannot be stored (grant_opportunities.official_url is an https address), and page() counts it skipped.
 */
export function mapCaRow(row: unknown): CaRow | null {
  const parsed = Row.safeParse(row);
  if (!parsed.success) return null;
  const r = parsed.data;
  const deadline = text(r.ApplicationDeadline);
  const rolling = deadline?.toLowerCase() === "ongoing";
  const applicants = items(r.ApplicantType);
  const known = applicants.length > 0 && applicants.every((a) => Object.hasOwn(CA_APPLICANT_TO_CODE, a));
  const range = /^Between (\S+) and (\S+)$/.exec(r.EstAmounts?.trim() ?? "");
  const exactly = /^Exactly (\d{1,9})$/.exec(r.EstAwards?.trim() ?? "");
  return {
    opportunity: {
      source_key: "ca_grants_portal", source_id: String(r.PortalID), record_type: "opportunity", backend: null, opportunity_number: null, simpler_id: null,
      title: r.Title, funder_name: text(r.AgencyDept)?.slice(0, 500) ?? null, funder_code: null,
      official_url: https(r.GrantURL), additional_info_url: null,
      instruments: [...new Set(items(r.Type).flatMap((t) => INSTRUMENT_OF[t] ?? []))].sort(),
      source_status: r.Status,
      open_date: dayOf(r.OpenDate),
      // F2: the portal gives a time with no zone, so no instant is made; the deadline's words are kept as given
      close_date: rolling ? null : dayOf(deadline), close_date_text: deadline, rolling, close_at: null, close_tz: null, close_time_basis: "unknown",
      archive_date: null,
      award_floor_cents: range ? cents(range[1]) : null, award_ceiling_cents: range ? cents(range[2]) : null, // a single amount may be exact or a cap: not read
      total_funding_cents: cents(r.EstAvailFunds), expected_awards: exactly ? Number(exactly[1]) : null,
      cost_sharing: given(r.MatchingFunds) && Object.hasOwn(CA_MATCHING_REQUIRED, r.MatchingFunds.trim()) ? CA_MATCHING_REQUIRED[r.MatchingFunds.trim()]! : null,
      applicant_codes: known ? [...new Set(applicants.flatMap((a) => CA_APPLICANT_TO_CODE[a]!))].sort() : [],
      eligibility_text: joined(r.ApplicantTypeNotes, r.Geography), locations: ["CA"], assistance_listings: [],
      description: joined(r.Purpose, r.Description), activities: text(r.Categories), submission_text: null, attachments: [],
      source_updated_at: null, // LastUpdated is a time with no zone
      // the row as received, without its contact fields (ElecSubmission can hold a person's email too)
      raw: capRaw(Object.fromEntries(Object.entries(row as object).filter(([k]) => k !== "ContactInfo" && k !== "ElecSubmission"))),
    },
    details: { deadline_kind: r.LOI?.trim() === "Yes" ? "loi" : "not_stated", coverage: "state" },
  };
}

/** Fix round 5 (review-fix4.md I-A): a row's PortalID as its record stores it (String of a positive whole number), read apart from the strict parse, so a
 *  number sent as text still counts; null when it has none. */
const portalId = (row: unknown): string | null => {
  const id = (row as { PortalID?: unknown } | null)?.PortalID;
  const s = typeof id === "number" ? String(id) : typeof id === "string" ? id.trim() : "";
  return /^[1-9]\d{0,15}$/.test(s) && Number.isSafeInteger(Number(s)) ? s : null;
};

const Envelope = z.object({
  success: z.literal(true),
  result: z.object({ limit: z.number(), offset: z.number(), total: z.number().int().nonnegative(), records: z.array(z.unknown()) }),
});

/** The portal's dataset. `page(offset)`: one page of CA_PAGE_SIZE rows from offset (0, 100, ...); `deadline` (epoch ms): no call or retry runs past it.
 *  `ids`: every row's PortalID (portalId), one a row in its order, also of those skipped (fix round 5). */
export function caPortal(opts: { fetchImpl?: typeof fetch } = {}) {
  return {
    async page(offset: number, deadline?: number): Promise<{ rows: CaRow[]; total: number; skipped: number; ids: (string | null)[] }> {
      if (!Number.isSafeInteger(offset) || offset < 0 || offset % CA_PAGE_SIZE !== 0) throw new RangeError("Offsets are whole pages from 0.");
      // M-3: sorted, so a page's boundary never depends on the store's order; fix round 6 (review-fix5.md m-1): by PortalID (CKAN's sort takes field
      // names), which a daily reload that renumbers _id keeps, so a run's pages never pass a row over; _id orders only rows that share a PortalID
      const query = new URLSearchParams({ resource_id: RESOURCE, limit: String(CA_PAGE_SIZE), offset: String(offset), sort: "PortalID, _id" });
      // the override is refused in production when set (Task 89)
      const body = await callSource("ca_grants", `${testBase("CA_GRANTS_BASE_URL") ?? ORIGIN}/api/3/action/datastore_search?${query}`, { method: "GET", headers: HEADERS }, {
        timeoutMs: TIMEOUT_MS, deadline, fetchImpl: opts.fetchImpl,
      });
      const envelope = Envelope.safeParse(body);
      if (!envelope.success) throw new ProviderError("CA_GRANTS_SHAPE", 200, true, null);
      const { limit, offset: echoed, total, records } = envelope.data.result;
      // the page asked for, at the size asked for (no silent cap), full before the last
      if (limit !== CA_PAGE_SIZE || echoed !== offset || records.length !== Math.min(CA_PAGE_SIZE, Math.max(0, total - offset))) {
        throw new ProviderError("CA_GRANTS_SHAPE", 200, true, null);
      }
      const mapped = records.map(mapCaRow);
      // M-2: rows none of which parses are a changed shape (a status word, the id's type), never an empty page that leaves the source available
      if (records.length > 0 && mapped.every((m) => m === null)) throw new ProviderError("CA_GRANTS_SHAPE", 200, true, null);
      const rows = mapped.filter((m): m is CaRow => m !== null && m.opportunity.official_url !== null);
      return { rows, total, skipped: records.length - rows.length, ids: records.map(portalId) };
    },
  };
}
