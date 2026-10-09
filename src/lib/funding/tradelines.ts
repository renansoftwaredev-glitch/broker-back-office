// Tradelines for business credit building (Funding Task 14, spec §4.3): pure, client-safe. What a vendor says it reports and what was seen
// on a bureau file are two lists that never merge, because vendor claims and vendor pages disagree (BC §2.3); only a verified report
// (tradeline_reports) counts.
import { addDays } from "@/lib/time";
import { TIER2_MIN_VERIFIED, TRADELINE_EXPECTED_DAYS } from "./thresholds";

// The business bureaus; tradelines.claimed_bureaus and tradeline_reports.bureau check the same keys.
export const BUREAUS = ["dnb", "experian", "equifax"] as const;
export type Bureau = (typeof BUREAUS)[number];
export const BUREAU_LABELS: Record<Bureau, string> = { dnb: "D&B", experian: "Experian", equifax: "Equifax" };

// tradelines.type checks the same keys. There is no authorized-user tradeline (rule 16; CD §5.4, BC §4.3).
export const TRADELINE_TYPES = ["net_terms", "revolving", "installment", "fleet", "other"] as const;
export type TradelineType = (typeof TRADELINE_TYPES)[number];
export const TRADELINE_TYPE_LABELS: Record<TradelineType, string> = {
  net_terms: "Net terms (vendor account)",
  revolving: "Revolving (business card or line)",
  installment: "Installment",
  fleet: "Fleet (fuel card)",
  other: "Other",
};

// The funding pack's business credit pipeline and the stage whose checklist waits for verified tradelines (packs/overlays/funding.json).
export const BUSINESS_CREDIT = "business_credit";
export const TIER2_STAGE = "tier_2";

// The staff copy of the tradelines panel and its actions (the claims test reads every entry).
export const TRADELINE_WORDS = {
  intro: "What a vendor says it reports and what you saw on a bureau file stay apart. Only a file you saw counts as verified.",
  claimed: "Claimed by the vendor",
  vendorSays: "Vendor says",
  noClaim: "The vendor has not said",
  claimSource: "Source of the claim",
  claimHint: "A vendor's claim is not counted. Record a bureau as verified only once you see the tradeline on its file.",
  verified: "Verified on file",
  notSeen: "Not seen on a bureau file yet",
  expected: "Expected to appear by",
  approvedHint: `Adds a task to check the bureau files ${TRADELINE_EXPECTED_DAYS} days later.`,
  none: "No tradelines yet.",
  record: "Record as verified",
  // FR34: a verified report names its source
  sourceLabel: "Where you saw it",
  sourceHint: "For example: Experian business report, pulled by staff",
  sourceMissing: "Choose the report you saw it on, or say where you saw it",
  noDocument: "No credit report is saved on this deal yet. Upload it under Documents to link it here, or say where you saw it.",
  // FR35: owners and admins remove, and the removal is audited
  remove: (what: string) => `Remove ${what}`,
  removeReport: "This cannot be undone. The removal is recorded in the audit log.",
  removeTradeline: "Its verified reports go with it. This cannot be undone. The removal is recorded in the audit log.",
  removeButton: "Remove for good",
  removed: (what: string) => `Removed ${what}.`,
  onlyAdminsTradeline: "Only owners and admins can remove a tradeline.",
  onlyAdminsReport: "Only owners and admins can remove a verified report.",
};

// "Expected to appear by" is the approval plus TRADELINE_EXPECTED_DAYS, labelled as an estimate (Nav: 1 to 3 billing cycles, BC §2.3, 3P).
// The database dates the file-check task the same way (tradeline_check_task).
export const EXPECTED_NOTE = "(vendor-reported estimate)";
export const expectedBy = (approvedOn: string) => addDays(approvedOn, TRADELINE_EXPECTED_DAYS);

// The title tradeline_check_task gives the task.
export const checkTaskTitle = (vendor: string) => `Check the business credit files for ${vendor}`;

// The Tier 2 checklist opens once `min` tradelines of the deal have a verified report (BC §2.1 row 8; the setting is [A]). Until then, the
// line to show in its place; null once it is open.
export function tier2Lock(verified: number, min = TIER2_MIN_VERIFIED): string | null {
  return verified >= min ? null : `Tier 2 opens after ${min} verified tradelines (${verified} so far)`;
}

// The deal's tradelines that have at least one verified report.
export const verifiedCount = (tradelines: { tradeline_reports: unknown[] }[]) => tradelines.filter((t) => t.tradeline_reports.length > 0).length;
