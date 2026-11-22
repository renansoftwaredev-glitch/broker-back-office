// The link rule of spec §9.2 (Phase 3 Task 13), the TypeScript side of private.grant_award_link_level: both are tested on the same
// 14-case table (task-10-report.md). Pure: no I/O.
// The database applies the rule only to awards of a listing's latest list pass (ruling T10-e, grant_award_links_rebuild), so an award with no
// Assistance Listing is never linked, not even exact by its number alone: no pass ever holds it (carry 2). linkLevel itself does not know
// about passes and gives such a pair exact, as the table's case 1 says.
// Task 42a (Gate 3C I-4): the database stores an award's number normalized, so its prefix is unknown there; grant_award_links_rebuild offers
// an award by that number alone only to a grant whose number drops no prefix, or whose funder chain holds the award's funder.
import { normalizeOpportunityNumber, opportunityNumberPrefix } from "./normalized";

export type LinkLevel = "exact" | "program";

/**
 * `exact` when both normalized opportunity numbers are known and equal and one of these holds (Task 42a, I-4): the dropped agency prefixes
 * agree (when both numbers have one: "NSF 26-512" and "NIH 26-512" are two notices), the award's funder is among `funderIds` (the grant's
 * funder and its descendants), or the two share an Assistance Listing. Otherwise `program` when they share a listing and the award's funder
 * is among `funderIds`; otherwise null (not linked).
 */
export function linkLevel(
  award: { opportunity_number: string | null; assistance_listings: readonly string[]; funder_id: number | null },
  grant: { opportunity_number: string | null; assistance_listings: readonly string[]; funderIds: readonly number[] },
): LinkLevel | null {
  const shared = award.assistance_listings.some((l) => grant.assistance_listings.includes(l));
  const chained = award.funder_id !== null && grant.funderIds.includes(award.funder_id);
  const number = normalizeOpportunityNumber(award.opportunity_number);
  if (number !== null && number === normalizeOpportunityNumber(grant.opportunity_number)) {
    const [a, g] = [opportunityNumberPrefix(award.opportunity_number), opportunityNumberPrefix(grant.opportunity_number)];
    if (a === null || g === null || a === g || chained || shared) return "exact";
  }
  return shared && chained ? "program" : null;
}
