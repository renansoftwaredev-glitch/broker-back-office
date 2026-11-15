// Grant intelligence Task 19 (spec §7.1, R2, R3, F1): the eligibility engine's inputs and outputs. Pure data, no I/O.
import type { FactKey } from "../facts";
import type { ProfileEntry } from "../profile";
import type { grantStatus } from "../status";

export const ENGINE_VERSION = "grants-eligibility-1";

export type RequirementKind = "applicant_type" | "small_business_size" | "for_profit" | "location" | "naics" | "max_employees" | "min_years" | "min_revenue" | "max_revenue"
  | "certification" | "registration" | "cost_share" | "request_range" | "other";

// One grant_requirements row. The caller passes only rules that are not rejected; `approved` is review_state = 'approved'.
export type Requirement = {
  id: number; kind: RequirementKind; rule: unknown; requirement_text: string; citation_url: string; citation_section: string | null;
  severity: "hard" | "adjustable"; approved: boolean;
};

// The small_business_size rule (F1). `program`: the funder's own limits on `basis`. `sba_naics`: the limit and basis come from the
// customer's confirmed, cited size_standard fact for its NAICS.
export type SizeRule = {
  standard: "program" | "sba_naics"; basis: "employees" | "receipts" | "either" | "both";
  max_employees?: number; max_receipts_cents?: number; employee_period?: string; receipts_years?: number; include_affiliates: boolean;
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
export type Judgement = { factId: number; outcome: "met" | "not_met"; note: string; confirmed: boolean; confirmedBy: string | null; confirmNote: string | null };

export type EligibilityInput = {
  requirements: readonly Requirement[]; profile: Map<FactKey, ProfileEntry>; status: ReturnType<typeof grantStatus>;
  judgements?: ReadonlyMap<number, Judgement>; // by requirement id; none: no rule is judged
  review: ReviewSummary | null;
  record: { official_url: string; eligibility_text: string | null; applicant_codes: string[] };
  today: string; // YYYY-MM-DD; a longer ISO value is cut to its date
};

// reasons is empty unless the decision is needs_verification
export type EligibilityResult = { decision: "eligible" | "ineligible" | "needs_verification"; findings: Finding[]; reasons: NvReason[] };
