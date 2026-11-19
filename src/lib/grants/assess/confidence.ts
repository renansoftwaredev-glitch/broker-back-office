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

export function researchConfidence(i: ConfidenceInput): { level: ConfidenceLevel; reasons: ConfidenceReason[] } {
  const pick = (level: ConfidenceLevel, rows: [boolean, ConfidenceReason][]) => {
    const reasons = rows.filter(([on]) => on).map(([, x]) => x);
    return reasons.length ? { level, reasons } : null;
  };
  return (
    pick("test_data", [[i.testData, r("This grant or one of its sources is test data.", "Use live research before relying on this.")]]) ??
    pick("insufficient", [
      [i.documentsRead === 0, r("No official document of this grant has been read.", FUNDER)],
      [i.unverified, r("This grant has not been verified on its official page.", "Check it on the official page and record what you saw.")],
    ]) ??
    pick("low", [
      [!i.reviewApproved, r("The requirement review for the current version is not approved.", FUNDER)],
      [!i.profileApproved, r("The research profile is not approved.", FUNDER)],
      [i.sourcePastFreshness, r("A source is older than its freshness window.", "Read the source again from Funder research.")],
    ]) ??
    pick("medium", [
      [!i.criteriaPresent, r("The scoring criteria have not been reviewed.", FUNDER)],
      [!i.awardDataPresent, r("No award records are linked and no reason is recorded.", "Link award records or record why there are none.")],
      [i.sectionsRead < i.sectionsTotal, r("Not every section of the grant's documents has been read.", "Read the remaining sections from Funder research.")],
      [i.droppedShare > 0.1, r("More than a tenth of the brief's statements were removed because they could not be traced to a source.", "Build the brief again.")],
    ]) ?? { level: "high", reasons: [] }
  );
}
