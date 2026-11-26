// Grant intelligence Task 19 (spec §7.1, R2, R3, F1): the eligibility engine's inputs and outputs. Pure data, no I/O.
import type { FactKey } from "../facts";
import type { ProfileEntry } from "../profile";
import type { grantStatus } from "../status";

export const ENGINE_VERSION = "grants-eligibility-3"; // fix round 6 (I-1): no "Add a rule" on who may apply beside a pending one

// Fix wave A, Minor 6: the most of an eligibility text a review reads (search.ts MAX_HTML, where sourceText stops); a longer one is
// flagged as unresolved ("too long to review here"), never cut. Here so the engine stays free of the page's parser.
export const ELIGIBILITY_MAX_CHARS = 200_000;
export const eligibilityTooLong = (eligibilityText: string | null | undefined): boolean => (eligibilityText?.length ?? 0) > ELIGIBILITY_MAX_CHARS;

export type RequirementKind = "applicant_type" | "small_business_size" | "for_profit" | "location" | "naics" | "max_employees" | "min_years" | "min_revenue" | "max_revenue"
  | "certification" | "registration" | "cost_share" | "request_range" | "other";

// One grant_requirements row. The caller passes only rules that are not rejected; `approved` is review_state = 'approved'.
export type Requirement = {
  id: number; kind: RequirementKind; rule: unknown; requirement_text: string; citation_url: string; citation_section: string | null;
  severity: "hard" | "adjustable"; approved: boolean;
};

// The small_business_size rule (F1). `program`: the funder's own limits on `basis`, and whether affiliates count, which it must say (fix wave
// A, F-A7). `sba_naics`: the limit and basis come from the customer's confirmed, cited size_standard fact for its NAICS, and affiliates
// always count (13 CFR 121.103), whatever include_affiliates says.
export type SizeRule = {
  standard: "program" | "sba_naics"; basis: "employees" | "receipts" | "either" | "both";
  max_employees?: number; max_receipts_cents?: number; employee_period?: string; receipts_years?: number; include_affiliates?: boolean;
};

export type Outcome = "met" | "not_met" | "unknown";

export type Finding = {
  requirement_id: number | null; kind: RequirementKind | "review" | "eligibility_text" | "source"; outcome: Outcome;
  severity: "hard" | "adjustable"; requirement_text: string; citation_url: string; citation_section: string | null; fact_id: number | null;
  explanation: string; missing: string | null; action: string | null;
};

// Why a decision is NEEDS VERIFICATION, in the order they are listed.
export const NV_REASONS = ["not_reviewed", "missing_documents", "text_unresolved", "missing_facts", "facts_to_confirm", "source_stale", "rule_pending"] as const;
export type NvReason = (typeof NV_REASONS)[number];

// The agency's requirement review for this record: hashMatches is false when it was saved for another version (that voids it).
// missingSources counts the documents the review lists as missing plus any attachment or linked page of the record it does not cover.
export type ReviewSummary = { approved: boolean; complete: boolean; missingSources: number; textResolved: boolean; hashMatches: boolean };

// Ruling T23-e: a staff judgement of an `other` rule (spec §7.1), a grant fact linked to that requirement's id. note: what the staff member
// said it rests on; confirmedBy: who confirmed it, in words, and confirmNote what they checked it against (both null until confirmed).
// stale (fix wave A, F-A6): it was confirmed, but a confirmed fact of its workspace changed after that, so it reads as unconfirmed.
export type Judgement = {
  factId: number; outcome: "met" | "not_met"; note: string; confirmed: boolean; confirmedBy: string | null; confirmNote: string | null; stale?: boolean;
};

export type EligibilityInput = {
  requirements: readonly Requirement[]; profile: Map<FactKey, ProfileEntry>; status: ReturnType<typeof grantStatus>;
  judgements?: ReadonlyMap<number, Judgement>; // by requirement id; none: no rule is judged
  review: ReviewSummary | null;
  record: { official_url: string; eligibility_text: string | null; applicant_codes: string[] };
  today: string; // YYYY-MM-DD; a longer ISO value is cut to its date
};

// reasons is empty unless the decision is needs_verification
export type EligibilityResult = { decision: "eligible" | "ineligible" | "needs_verification"; findings: Finding[]; reasons: NvReason[] };
