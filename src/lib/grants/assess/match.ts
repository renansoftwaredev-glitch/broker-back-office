import type { RecipientClass } from "@/lib/grants/awards/normalized";
import type { EntityType } from "@/lib/grants/facts";
import { formatMoney } from "@/lib/money";

// Grant Match (spec §11.1). Pure: points out of the points that could be assessed, never a percentage.

export const ENTITY_TO_CLASS: Readonly<Record<EntityType, RecipientClass | null>> = {
  sole_prop: "for_profit", llc: "for_profit", s_corp: "for_profit", c_corp: "for_profit", partnership: "for_profit", cooperative: "for_profit",
  nonprofit_501c3: "nonprofit", nonprofit_other: "nonprofit",
  tribal_government: "tribal", tribal_org: "tribal",
  government: "government", school_district: "government",
  college_public: "higher_education", college_private: "higher_education",
  individual: "individual", other: null,
};

/** small_business only when a confirmed size finding is met; a type with no class gives null. */
export function recipientClassOf(entityType: EntityType, smallBusinessMet: boolean): RecipientClass | null {
  const c = ENTITY_TO_CLASS[entityType];
  return c === "for_profit" && smallBusinessMet ? "small_business" : c;
}

export type Support = "supported" | "partial" | "none";
export type Component = {
  key: "purpose" | "recipient_pattern" | "award_size_stated" | "award_size_pattern" | "place" | "cost_share";
  assessed: boolean; points: number | null; possible: number | null; reason: string; inputs: Record<string, unknown>;
};
export type MatchInput = {
  decision: "eligible" | "ineligible" | "needs_verification";
  testData: boolean;
  briefApproved: boolean;
  /** false when the stored criteria structure could not be read clearly (the quote-based rules of criteriaPoints) */
  criteriaClear: boolean;
  /** `parentItemId` set: a sub-criterion, counted only through its parent (never twice). */
  criteria: { itemId: number; points: number | null; support: Support; parentItemId?: number | null }[];
  priorities: { itemId: number; support: Support }[];
  /** likeCustomer null: the customer's own recipient class is not known (no confirmed type, or one with no class) */
  awards: { m: number; k: number; likeCustomer: number | null; p10Cents: number | null; p90Cents: number | null };
  grant: { floorCents: number | null; ceilingCents: number | null; locations: string[] | null; costSharing: boolean | null; requiredShareCents: number | null };
  customer: { desiredAmountCents: number | null; state: string | null; matchingFundsCents: number | null };
};
export type MatchResult = {
  points: number | null; possible: number | null; band: "strong" | "moderate" | "weak" | null; hiddenReason: "ineligible" | null; components: Component[];
};

const WEIGHT = { purpose: 45, criteria: 30, priorities: 15, recipient: 15, sizeStated: 10, sizePattern: 5, place: 10, costShare: 15 } as const;
const BAND_MIN_POINTS = 60;
const FACTOR = { supported: 1, partial: 0.5, none: 0 } as const;
const round1 = (n: number) => Math.round(n * 10) / 10;

const notAssessed = (key: Component["key"], reason: string, inputs: Record<string, unknown> = {}): Component =>
  ({ key, assessed: false, points: null, possible: null, reason, inputs });
const scored = (key: Component["key"], points: number, possible: number, reason: string, inputs: Record<string, unknown>): Component =>
  ({ key, assessed: true, points, possible, reason, inputs });

/** Each item's support times its weight, over the total weight. Equal weights unless every item publishes points. */
function share(items: { weight: number | null; support: Support }[]): number {
  const published = items.every((i) => i.weight !== null);
  const w = (i: { weight: number | null }) => (published ? (i.weight as number) : 1);
  const total = items.reduce((s, i) => s + w(i), 0);
  if (total <= 0) return items.reduce((s, i) => s + FACTOR[i.support], 0) / items.length;
  return items.reduce((s, i) => s + w(i) * FACTOR[i.support], 0) / total;
}

function purpose(i: MatchInput): Component {
  if (!i.briefApproved) return notAssessed("purpose", "Draft: not yet checked by a person");
  const ids = new Set(i.criteria.map((c) => c.itemId));
  const unclear = !i.criteriaClear
    || i.criteria.some((c) => c.parentItemId != null && !ids.has(c.parentItemId)) // a sub-criterion whose parent is missing
    || i.criteria.some((p) => p.points === null && i.criteria.some((c) => c.parentItemId === p.itemId && c.points !== null)); // a parent without points over sub-criteria with points
  if (unclear) return notAssessed("purpose", "The scoring criteria could not be read clearly; check them on Funder research.");
  // a sub-criterion counts only through its parent (T20, T24): two 15-point parts of a 30-point criterion stay 30
  const top = i.criteria.filter((c) => c.parentItemId == null);
  const groups: { part: "criteria" | "priorities"; share: number; max: number }[] = [];
  if (top.length) groups.push({ part: "criteria", share: share(top.map((c) => ({ weight: c.points, support: c.support }))), max: WEIGHT.criteria });
  if (i.priorities.length) groups.push({ part: "priorities", share: share(i.priorities.map((p) => ({ weight: null, support: p.support }))), max: WEIGHT.priorities });
  if (!groups.length) return notAssessed("purpose", "No scoring criteria or priorities have been recorded for this grant.");
  // when one group is absent, the other takes all 45
  const only = groups.length === 1;
  const points = groups.reduce((s, g) => s + g.share * (only ? WEIGHT.purpose : g.max), 0);
  const criteriaPoints = top.every((c) => c.points !== null) ? top.reduce((s, c) => s + (c.points as number), 0) : null;
  return scored("purpose", round1(points), WEIGHT.purpose, "Support is judged in the strategy brief and checked by a person at approval.",
    { criteria: top.length, priorities: i.priorities.length, criteriaPoints });
}

function recipientPattern(i: MatchInput): Component {
  const { m, k, likeCustomer: n } = i.awards;
  const inputs = { m, k, likeCustomer: n };
  if (k < 10 || k < m / 2) return notAssessed("recipient_pattern", `Not assessed: ${k} of ${m} award records retrieved have a known recipient type.`, inputs);
  if (n === null) return notAssessed("recipient_pattern", "Not assessed: the customer's organisation type is not confirmed.", inputs);
  const points = n * 4 >= k ? 15 : n * 20 >= k ? 8 : 0; // 25% or more, 5% to under 25%, under 5%
  return scored("recipient_pattern", points, WEIGHT.recipient,
    `Historical pattern: ${n} of ${k} award records with a known recipient type went to organisations like this one (${m} retrieved; ${m - k} with no type recorded).`, inputs);
}

function awardSize(i: MatchInput): Component[] {
  const d = i.customer.desiredAmountCents;
  const { floorCents: lo, ceilingCents: hi } = i.grant;
  const stated = (): Component => {
    const inputs = { desiredAmountCents: d, floorCents: lo, ceilingCents: hi };
    if (lo === null && hi === null) return notAssessed("award_size_stated", "Not assessed: the grant states no floor or ceiling.", inputs);
    if (d === null) return notAssessed("award_size_stated", "Not assessed: the customer's desired amount is not confirmed.", inputs);
    const inside = (lo === null || d >= lo) && (hi === null || d <= hi);
    return scored("award_size_stated", inside ? WEIGHT.sizeStated : 0, WEIGHT.sizeStated,
      inside ? "The desired amount is inside the stated award range." : "The desired amount is outside the stated award range.", inputs);
  };
  const pattern = (): Component => {
    const { m, p10Cents: p10, p90Cents: p90 } = i.awards;
    const inputs = { desiredAmountCents: d, m, p10Cents: p10, p90Cents: p90 };
    if (m < 10 || p10 === null || p90 === null) return notAssessed("award_size_pattern", `Not assessed: ${m} award records retrieved; at least 10 are needed.`, inputs);
    if (d === null) return notAssessed("award_size_pattern", "Not assessed: the customer's desired amount is not confirmed.", inputs);
    const inside = d >= p10 && d <= p90;
    return scored("award_size_pattern", inside ? WEIGHT.sizePattern : 0, WEIGHT.sizePattern,
      `Most of the award records retrieved were between ${formatMoney(p10)} and ${formatMoney(p90)}; the desired amount is ${inside ? "inside" : "outside"} that range.`, inputs);
  };
  return [stated(), pattern()];
}

function place(i: MatchInput): Component {
  const { locations } = i.grant;
  const state = i.customer.state;
  const inputs = { locations, state };
  if (!locations?.length) return notAssessed("place", "Not assessed: the grant states no place.", inputs);
  if (state === null) return notAssessed("place", "Not assessed: the customer's state is not confirmed.", inputs);
  const inside = locations.some((l) => l.toUpperCase() === state.toUpperCase());
  return scored("place", inside ? WEIGHT.place : 0, WEIGHT.place, inside ? "The customer's state is one the grant lists." : "The customer's state is not one the grant lists.", inputs);
}

/**
 * FR-3 (L14): whether the grant requires cost share, the one fact the match's cost share part and the brief's point for a grant professional
 * read: an approved cost_share rule of the grant as it is now (the caller passes only those), else the grant's own field (null: not stated).
 */
export const costShareRequired = (approvedRules: readonly { kind: string }[], recordCostSharing: boolean | null): boolean | null =>
  approvedRules.some((r) => r.kind === "cost_share") ? true : recordCostSharing;

function costShare(i: MatchInput): Component {
  const { costSharing: req, requiredShareCents: need } = i.grant;
  const have = i.customer.matchingFundsCents;
  const inputs = { costSharing: req, requiredShareCents: need, matchingFundsCents: have };
  if (req === null) return notAssessed("cost_share", "Not assessed: it is not known whether the grant requires cost sharing.", inputs);
  if (!req) return scored("cost_share", WEIGHT.costShare, WEIGHT.costShare, "The grant requires no cost share.", inputs);
  if (need === null || have === null) return notAssessed("cost_share", "Not assessed: the required share or the customer's matching funds are not known.", inputs);
  const covered = have >= need;
  return scored("cost_share", covered ? WEIGHT.costShare : 0, WEIGHT.costShare, covered ? "Confirmed matching funds cover the required share." : "Confirmed matching funds fall short of the required share.", inputs);
}

/** A band only from 60 assessed points: strong from three quarters of them, moderate from half. */
export function bandOf(points: number, possible: number): MatchResult["band"] {
  if (possible < BAND_MIN_POINTS) return null;
  return points * 4 >= possible * 3 ? "strong" : points * 2 >= possible ? "moderate" : "weak";
}

export function matchScore(i: MatchInput): MatchResult {
  if (i.decision === "ineligible") return { points: null, possible: null, band: null, hiddenReason: "ineligible", components: [] };
  const components = [purpose(i), recipientPattern(i), ...awardSize(i), place(i), costShare(i)];
  const done = components.filter((c) => c.assessed);
  const points = round1(done.reduce((s, c) => s + (c.points as number), 0));
  const possible = done.reduce((s, c) => s + (c.possible as number), 0);
  return { points, possible, band: i.testData ? null : bandOf(points, possible), hiddenReason: null, components };
}
