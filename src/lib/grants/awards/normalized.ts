// The one shape award records are mapped to (spec §4.3, Phase 3 Task 11). Its keys are the ones public.grant_award_upsert accepts (a list
// upsert ignores the detail keys, so a list page never blanks what the detail call wrote); the sync adds data_origin and retrieved_from, and
// the database computes content_hash. Organisations only: no person's name, email or phone, and no description or abstract text. Pure: no I/O.

/** The newest awards read per Assistance Listing (spec §5.1); more than this and the listing is capped. */
export const AWARD_LIST_MAX = 500;
/** A listing's awards are read again this many days after its last pass finished (spec §25; private.grant_research_daily holds the same 30). */
export const AWARD_REFRESH_DAYS = 30;
/** An Assistance Listing number as the award sync and grant_award_listings write it: NN.NNN. */
export const ASSISTANCE_LISTING = /^\d{2}\.\d{3}$/;

export type RecipientClass = "small_business" | "for_profit" | "nonprofit" | "higher_education" | "government" | "tribal" | "individual";

export type NormalizedAward = {
  source_id: string; award_number: string | null; opportunity_number: string | null; awarding_agency: string | null;
  awarding_sub_agency: string | null; assistance_listings: string[]; recipient_name: string | null; recipient_uei: string | null;
  recipient_state: string | null; recipient_city: string | null; place_state: string | null; recipient_classes: RecipientClass[];
  title: string | null; amount_obligated_cents: number | null; amount_total_cents: number | null; fiscal_year: number | null;
  award_date: string | null; start_date: string | null; end_date: string | null; award_type: string | null; official_url: string; raw: unknown;
  source_updated_at: string | null;
};

export const AWARD_RAW_MAX_BYTES = 50_000;

// Postgres's \s on our database (PostgreSQL 17, ICU locale en-US: u_isspace), from a scan of every code point on 2026-11-16 (Task 11 report).
// It is not JS's \s: it adds U+001C-U+001F and U+0085 and leaves out U+FEFF. NBSP (U+00A0) is whitespace on both sides.
const PG_SPACE = "\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const PREFIX = new RegExp(`^[${PG_SPACE}]*([A-Z]+)[${PG_SPACE}]+`);
const SPACES = new RegExp(`[${PG_SPACE}]`, "g");

/**
 * private.grant_normalize_opportunity_number in TypeScript (ruling T10-a): upper case, ONE leading run of letters followed by whitespace
 * dropped, every other whitespace removed, empty is null. "NSF 24-580" and " 24-580 " give "24-580"; "HHS NIH 24-580" gives "NIH24-580".
 * shortcut: Node's ICU (Unicode 16) upper-cases 55 code points Postgres's ICU does not (Garay, Kirat Rai, five Latin letters); no
 * opportunity number holds them. Re-run the Task 11 scan if either side's ICU changes.
 */
export function normalizeOpportunityNumber(s: string | null | undefined): string | null {
  if (s == null) return null;
  const out = s.toUpperCase().replace(PREFIX, "").replace(SPACES, "");
  return out === "" ? null : out;
}

/** The agency prefix normalizeOpportunityNumber drops ("NSF" of "NSF 24-580"), upper case, or null when it drops none (Task 42a, Gate 3C I-4). Twin of private.grant_opportunity_number_prefix. */
export const opportunityNumberPrefix = (s: string | null | undefined): string | null => (s == null ? null : s.toUpperCase().match(PREFIX)?.[1] ?? null);

// Removed from raw wherever they appear: postal address lines and ZIP codes (contact fields; for an individual USAspending already masks the
// street), the executive compensation block (officer names), and description text (the award description, which is often the applicant's
// abstract, the funding opportunity's goals and the Assistance Listing's own text fields).
const DROPPED = new Set([
  "address_line1", "address_line2", "address_line3", "zip4", "zip5", "foreign_postal_code",
  "executive_details", "officers",
  "description", "Description", "goals", "cfda_objectives", "applicant_eligibility", "beneficiary_eligibility", "cfda_obligations",
]);

const strip = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(strip)
  : value !== null && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).filter(([k]) => !DROPPED.has(k)).map(([k, v]) => [k, strip(v)]))
    : value;

/** The record without the dropped fields, or null when what is left is over AWARD_RAW_MAX_BYTES (refused, never cut: the fields hold the content). */
export function capAwardRaw(raw: unknown): unknown {
  const kept = strip(raw);
  // Indented JSON is never shorter than Postgres's jsonb text (one space after each ':' and ','), so this bound never lets a raw past the check.
  return new TextEncoder().encode(JSON.stringify(kept, null, 1)).length <= AWARD_RAW_MAX_BYTES ? kept : null;
}
