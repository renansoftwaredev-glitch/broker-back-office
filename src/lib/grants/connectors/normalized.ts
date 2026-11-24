// The one shape every grant source's records are mapped to (spec §4.4, Task 15). Its keys are exactly the ones
// public.grant_opportunity_upsert accepts (private.grant_opportunity_fields, plus source_key, source_id and raw); the sync adds
// data_origin, retrieved_from and detail. The database computes content_hash itself (ruling T13-a). Pure: no I/O.
import { zonedInstant } from "@/lib/grants/time";

export type Instrument = "grant" | "cooperative_agreement" | "procurement_contract" | "loan" | "direct_payment" | "insurance" | "other";
export type CloseTimeBasis = "stated" | "source_default" | "unknown";

export type NormalizedOpportunity = {
  source_key: "grants_gov" | "sam_listings" | "ca_grants_portal"; source_id: string; record_type: "opportunity" | "program"; backend: "legacy" | "simpler" | null;
  opportunity_number: string | null; simpler_id: string | null; title: string; funder_name: string | null; funder_code: string | null;
  official_url: string; additional_info_url: string | null; instruments: Instrument[]; source_status: string;
  open_date: string | null; close_date: string | null; close_date_text: string | null; rolling: boolean; archive_date: string | null;
  close_at: string | null; close_tz: string | null; close_time_basis: CloseTimeBasis;
  award_floor_cents: number | null; award_ceiling_cents: number | null; total_funding_cents: number | null; expected_awards: number | null;
  cost_sharing: boolean | null; applicant_codes: string[]; eligibility_text: string | null; locations: string[] | null;
  assistance_listings: string[]; description: string | null; activities: string | null; submission_text: string | null;
  attachments: { name: string; url: string; mime: string | null; size: number | null }[]; source_updated_at: string | null; raw: unknown;
};

// What an insert cannot do without (not null and no default in grant_opportunities).
type Required = "source_key" | "source_id" | "title" | "official_url" | "source_status";
// A search page's record: only the keys the search response carries, never a null for one it lacks. The upsert keeps the stored value of a
// key left out but clears it on an explicit null, so a daily search never blanks what a detail fetch wrote (ruling T15-b). A record that
// carries close_date carries close_at, close_tz and close_time_basis too (closeFields), or the close-day check would refuse it.
export type SearchOpportunity = Pick<NormalizedOpportunity, Required> & Partial<Omit<NormalizedOpportunity, Required>>;

/** A source's own cited default closing time (grant_sources.default_close_time and default_close_tz), or null when it states none (F2). */
export type CloseDefault = { time: string; tz: string } | null;

export type GrantsGovBackend = {
  name: "legacy" | "simpler";
  /** Page 1 first. `deadline` (epoch ms): no call or retry runs past it. */
  search(page: number, deadline?: number): Promise<{ records: SearchOpportunity[]; total: number; skipped: number; hasMore: boolean }>;
  /** null when the source has no such record; throws on a response that does not parse, so a bad answer never reads as a missing record. */
  fetch(sourceId: string, deadline?: number): Promise<NormalizedOpportunity | null>;
};

export const RAW_MAX_BYTES = 200_000;

/** The raw record when it fits the raw column's 200 KB check, else null (the normalized fields still hold its content). */
export function capRaw(raw: unknown): unknown {
  // Indented JSON is never shorter than Postgres's jsonb text (one space after each ':' and ','), so this bound never lets a raw past the check.
  return new TextEncoder().encode(JSON.stringify(raw, null, 1)).length <= RAW_MAX_BYTES ? raw : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * "MMDDYYYY", "MM/DD/YYYY", "Mon D, YYYY" (with Grants.gov's trailing " 12:00:00 AM EST", which is ignored) or "YYYY-MM-DD" as
 * "YYYY-MM-DD"; null for anything else, a date that does not exist included (Review Focus 1).
 */
export function parseSourceDate(raw: string | null | undefined): string | null {
  const s = raw?.trim() ?? "";
  let m: RegExpExecArray | null;
  let parts: [number, number, number]; // year, month, day
  if ((m = /^(\d{2})(\d{2})(\d{4})$/.exec(s)) || (m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) parts = [Number(m[3]), Number(m[1]), Number(m[2])];
  else if ((m = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})(?: \d{1,2}:\d{2}:\d{2} [AP]M [A-Z]{2,4})?$/.exec(s))) parts = [Number(m[3]), MONTHS.indexOf(m[1]!) + 1, Number(m[2])];
  else if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) parts = [Number(m[1]), Number(m[2]), Number(m[3])];
  else return null;
  const [year, month, day] = parts;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (month < 1 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * The close fields for a close date with no stated time of its own (F2): the source's cited default when it has one ("source_default",
 * close_at in that zone on that date), else "unknown" with no instant. A time in free text is never read here: the requirement review
 * records the funder's stated deadline (Task 22).
 */
export function closeFields(close_date: string | null, closeDefault: CloseDefault): Pick<NormalizedOpportunity, "close_date" | "close_at" | "close_tz" | "close_time_basis"> {
  if (!close_date || !closeDefault) return { close_date, close_at: null, close_tz: null, close_time_basis: "unknown" };
  const m = /^(\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?$/.exec(closeDefault.time); // Postgres prints a time as HH:MM:SS[.ffffff]
  if (!m) throw new RangeError(`Not a closing time: ${closeDefault.time}`);
  const at = zonedInstant(close_date, m[1]!, closeDefault.tz).getTime() + Number(m[2] ?? 0) * 1_000 + Number((m[3] ?? "").padEnd(3, "0"));
  return { close_date, close_at: new Date(at).toISOString(), close_tz: closeDefault.tz, close_time_basis: "source_default" };
}
