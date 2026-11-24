import { matchScore, type Component, type MatchInput } from "./match";
import { packageCount, type PackageInput } from "./package";
import { researchConfidence, type ConfidenceInput, type ConfidenceLevel } from "./confidence";

export { ENTITY_TO_CLASS, bandOf, costShareRequired, matchScore, recipientClassOf, type Component, type MatchInput, type MatchResult } from "./match";
export { packageCount, type PackageInput } from "./package";
export { CONFIDENCE_REASONS, researchConfidence, type ConfidenceInput, type ConfidenceLevel, type ConfidenceReason } from "./confidence";

export const ASSESS_VERSION = "grants-assess-1";

export type Assessment = {
  match_points: number | null; match_possible: number | null; match_band: "strong" | "moderate" | "weak" | null; match_hidden_reason: "ineligible" | null;
  /** the eligibility decision the match was computed under: matchWords needs it for "Provisional" */
  match_decision: MatchInput["decision"];
  /** before_profile: the count holds only facts and registrations (spec §11.2) */
  package_scope: "before_profile" | "full";
  package_in_hand: number; package_total: number;
  research_confidence: ConfidenceLevel;
  components: Component[];
  engine_version: typeof ASSESS_VERSION;
};

const TOTAL_POINTS = 100; // the fixed weights of spec §11.1 (P3-8)

export function assess(input: { match: MatchInput; package: PackageInput; confidence: ConfidenceInput }): Assessment {
  // either test-data flag means test data everywhere: no band, and the "Test data" label (read from research_confidence)
  const testData = input.match.testData || input.confidence.testData;
  const m = matchScore(input.match);
  const p = packageCount(input.package);
  return {
    match_points: m.points, match_possible: m.possible, match_band: testData ? null : m.band, match_hidden_reason: m.hiddenReason, match_decision: input.match.decision,
    package_scope: input.package.profileApproved ? "full" : "before_profile",
    package_in_hand: p.inHand, package_total: p.total,
    research_confidence: researchConfidence({ ...input.confidence, testData }).level,
    components: m.components,
    engine_version: ASSESS_VERSION,
  };
}

export function matchWords(a: Assessment): string {
  if (a.match_hidden_reason === "ineligible" || a.match_points === null || a.match_possible === null) {
    return "No match shown: this customer does not meet a hard rule of this grant";
  }
  const base = `Match: ${a.match_points} of ${a.match_possible} points assessed. ${TOTAL_POINTS - a.match_possible} points not assessed yet.`;
  return [base, a.match_decision === "needs_verification" && "Provisional: eligibility is not confirmed.", a.research_confidence === "test_data" && "Test data."]
    .filter(Boolean).join(" ");
}

export const packageWords = (a: Assessment): string =>
  `${a.package_in_hand} of ${a.package_total} in hand` +
  (a.package_scope === "before_profile" ? ". Only customer facts and registrations count until the funder research is approved." : "");

/** FR-3 (L12): what Application Readiness still lacks, apart from the guide's count of the strategy brief's missing items. */
export const notInHandWords = (n: number): string => `${n} item${n === 1 ? "" : "s"} not in hand yet, listed in How this is calculated.`;

/** Highest match first; a row with no number next; ineligible rows always last. */
export function compareByMatch(a: Pick<Assessment, "match_points" | "match_hidden_reason">, b: Pick<Assessment, "match_points" | "match_hidden_reason">): number {
  const rank = (x: typeof a) => (x.match_hidden_reason === "ineligible" ? 2 : x.match_points === null ? 1 : 0);
  return rank(a) - rank(b) || (b.match_points ?? 0) - (a.match_points ?? 0);
}
