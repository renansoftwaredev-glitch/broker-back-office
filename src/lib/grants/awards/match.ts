// The link rule of spec §9.2 (Phase 3 Task 13), the TypeScript side of private.grant_award_link_level: both are tested on the same
// 14-case table (task-10-report.md). Pure: no I/O.
// The database applies the rule only to awards of a listing's latest list pass (ruling T10-e, grant_award_links_rebuild), so an award with no
// Assistance Listing is never linked, not even exact by its number alone: no pass ever holds it (carry 2). linkLevel itself does not know
// about passes and gives such a pair exact, as the table's case 1 says.
import { normalizeOpportunityNumber } from "./normalized";

export type LinkLevel = "exact" | "program";

/**
 * `exact` when both normalized opportunity numbers are known and equal; otherwise `program` when the award shares an Assistance Listing
 * with the grant and the award's funder is among `funderIds` (the grant's funder and its descendants); otherwise null (not linked).
 */
export function linkLevel(
  award: { opportunity_number: string | null; assistance_listings: readonly string[]; funder_id: number | null },
  grant: { opportunity_number: string | null; assistance_listings: readonly string[]; funderIds: readonly number[] },
): LinkLevel | null {
  const number = normalizeOpportunityNumber(award.opportunity_number);
  if (number !== null && number === normalizeOpportunityNumber(grant.opportunity_number)) return "exact";
  const shared = award.assistance_listings.some((l) => grant.assistance_listings.includes(l));
  return shared && award.funder_id !== null && grant.funderIds.includes(award.funder_id) ? "program" : null;
}
