// Research Confidence (spec §11.3): a level with reasons, never a number. The first level that applies wins.

export type ConfidenceInput = {
  testData: boolean; documentsRead: number; unverified: boolean; reviewApproved: boolean; profileApproved: boolean; sourcePastFreshness: boolean;
  criteriaPresent: boolean; awardDataPresent: boolean; sectionsRead: number; sectionsTotal: number;
  /** share of the brief's model claims that were dropped, 0 to 1 */
  droppedShare: number;
};
export type ConfidenceLevel = "high" | "medium" | "low" | "insufficient" | "test_data";
export type ConfidenceReason = { text: string; fix: string };

const FUNDER = "Open Funder research.";
const r = (text: string, fix: string): ConfidenceReason => ({ text, fix });
/** Each reason in words, named once: the brief's low-confidence risk cites the row each one rests on (Task 42b fix round 1, M-2). */
export const CONFIDENCE_REASONS = {
  test_data: r("This grant or one of its sources is test data.", "Use live research before relying on this."),
  no_documents: r("No official document of this grant has been read.", FUNDER),
  unverified: r("This grant has not been verified on its official page.", "Check it on the official page and record what you saw."),
  review_not_approved: r("The requirement review for the current version is not approved.", FUNDER),
  profile_not_approved: r("The research profile is not approved.", FUNDER),
  stale_source: r("A source is older than its freshness window.", "Read the source again from Funder research."),
  no_criteria: r("The scoring criteria have not been reviewed.", FUNDER),
  no_awards: r("No award records are linked and no reason is recorded.", "Link award records or record why there are none."),
  sections_unread: r("Not every section of the grant's documents has been read.", "Read the remaining sections from Funder research."),
  claims_dropped: r("More than a tenth of the brief's statements were removed because they could not be traced to a source.", "Build the brief again."),
} as const;

export function researchConfidence(i: ConfidenceInput): { level: ConfidenceLevel; reasons: ConfidenceReason[] } {
  const R = CONFIDENCE_REASONS;
  const pick = (level: ConfidenceLevel, rows: [boolean, ConfidenceReason][]) => {
    const reasons = rows.filter(([on]) => on).map(([, x]) => x);
    return reasons.length ? { level, reasons } : null;
  };
  return (
    pick("test_data", [[i.testData, R.test_data]]) ??
    pick("insufficient", [[i.documentsRead === 0, R.no_documents], [i.unverified, R.unverified]]) ??
    pick("low", [[!i.reviewApproved, R.review_not_approved], [!i.profileApproved, R.profile_not_approved], [i.sourcePastFreshness, R.stale_source]]) ??
    pick("medium", [
      [!i.criteriaPresent, R.no_criteria], [!i.awardDataPresent, R.no_awards], [i.sectionsRead < i.sectionsTotal, R.sections_unread], [i.droppedShare > 0.1, R.claims_dropped],
    ]) ?? { level: "high", reasons: [] }
  );
}
