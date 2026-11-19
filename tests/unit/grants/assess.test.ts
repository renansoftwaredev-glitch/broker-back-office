import { describe, expect, it } from "vitest";
import { ENTITY_TYPES } from "@/lib/grants/facts";
import {
  ASSESS_VERSION, ENTITY_TO_CLASS, assess, bandOf, compareByMatch, matchScore, matchWords, packageCount, packageWords, recipientClassOf,
  researchConfidence, type Assessment, type MatchInput,
} from "@/lib/grants/assess";

const base = (over: Partial<MatchInput> = {}): MatchInput => ({
  decision: "eligible", testData: false, briefApproved: true, criteria: [], priorities: [],
  awards: { m: 0, k: 0, likeCustomer: 0, p10Cents: null, p90Cents: null },
  grant: { floorCents: null, ceilingCents: null, locations: null, costSharing: null, requiredShareCents: null },
  customer: { desiredAmountCents: null, state: null, matchingFundsCents: null },
  ...over,
});
const comp = (i: MatchInput, key: string) => matchScore(i).components.find((c) => c.key === key)!;
const cs = (costSharing: boolean | null, requiredShareCents: number | null, matchingFundsCents: number | null) =>
  base({ grant: { ...base().grant, costSharing, requiredShareCents }, customer: { ...base().customer, matchingFundsCents } });

// An Assessment built by hand for the wording tests.
function assessOf(o: { points: number | null; possible: number | null; hiddenReason?: "ineligible" | null; decision?: MatchInput["decision"]; testData?: boolean }): Assessment {
  return {
    match_points: o.points, match_possible: o.possible, match_band: null, match_hidden_reason: o.hiddenReason ?? null,
    match_decision: o.decision ?? "eligible", package_in_hand: 0, package_total: 0,
    research_confidence: o.testData ? "test_data" : "high", components: [], engine_version: ASSESS_VERSION,
  };
}

describe("recipientClassOf", () => {
  it("maps every entity type to a class or null", () => {
    expect(Object.keys(ENTITY_TO_CLASS).sort()).toEqual([...ENTITY_TYPES].sort());
    for (const t of ENTITY_TYPES) {
      const c = recipientClassOf(t, false);
      expect(c === null || typeof c === "string").toBe(true);
    }
    expect(recipientClassOf("other", false)).toBeNull();
  });
  it("small_business only for a for-profit type with a met size finding", () => {
    expect(recipientClassOf("llc", true)).toBe("small_business");
    expect(recipientClassOf("llc", false)).toBe("for_profit");
    expect(recipientClassOf("nonprofit_501c3", true)).toBe("nonprofit");
  });
});

describe("components", () => {
  it("cost share", () => {
    expect(comp(cs(false, null, null), "cost_share")).toMatchObject({ assessed: true, points: 15, possible: 15 });
    expect(comp(cs(true, 100, 100), "cost_share")).toMatchObject({ points: 15, possible: 15 });
    expect(comp(cs(true, 100, 50), "cost_share")).toMatchObject({ points: 0, possible: 15 });
    expect(comp(cs(true, null, 50), "cost_share")).toMatchObject({ assessed: false, points: null, possible: null });
    expect(comp(cs(true, 100, null), "cost_share")).toMatchObject({ assessed: false, points: null, possible: null });
  });
  it("place", () => {
    const i = base({ grant: { ...base().grant, locations: ["TX", "OK"] }, customer: { ...base().customer, state: "TX" } });
    expect(comp(i, "place")).toMatchObject({ points: 10, possible: 10 });
    expect(comp(base(), "place")).toMatchObject({ assessed: false, points: null, possible: null });
  });
  it("award size", () => {
    const g = (f: number | null, c: number | null) => ({ ...base().grant, floorCents: f, ceilingCents: c });
    const cust = { ...base().customer, desiredAmountCents: 500 };
    expect(comp(base({ grant: g(100, 1000), customer: cust }), "award_size_stated")).toMatchObject({ points: 10, possible: 10 });
    expect(comp(base({ grant: g(null, null), customer: cust }), "award_size_stated")).toMatchObject({ assessed: false, points: null });
    const aw = (m: number) => ({ m, k: 0, likeCustomer: 0, p10Cents: 100, p90Cents: 900 });
    expect(comp(base({ awards: aw(10), customer: cust }), "award_size_pattern")).toMatchObject({ points: 5, possible: 5 });
    expect(comp(base({ awards: aw(9), customer: cust }), "award_size_pattern")).toMatchObject({ assessed: false, points: null });
  });
  it("recipient pattern", () => {
    const r = (m: number, k: number, like: number) => comp(base({ awards: { m, k, likeCustomer: like, p10Cents: null, p90Cents: null } }), "recipient_pattern");
    expect(r(60, 40, 12)).toMatchObject({ points: 15, possible: 15 });
    expect(r(60, 40, 4)).toMatchObject({ points: 8 });
    expect(r(60, 40, 1)).toMatchObject({ points: 0, possible: 15 });
    expect(r(60, 9, 5)).toMatchObject({ assessed: false, points: null });
    expect(r(500, 100, 50)).toMatchObject({ assessed: false, points: null });
    expect(r(60, 40, 12).reason).toBe(
      "Historical pattern: 12 of 40 award records with a known recipient type went to organisations like this one (60 retrieved; 20 with no type recorded).",
    );
  });
  it("purpose", () => {
    const draft = comp(base({ briefApproved: false, criteria: [{ itemId: 1, points: 10, support: "supported" }] }), "purpose");
    expect(draft).toMatchObject({ assessed: false, points: null, possible: null, reason: "Draft: not yet checked by a person" });
    const two = base({ criteria: [{ itemId: 1, points: 20, support: "supported" }, { itemId: 2, points: 10, support: "partial" }] });
    expect(comp(two, "purpose")).toMatchObject({ points: 37.5, possible: 45 });
    const eq = base({ criteria: [{ itemId: 1, points: null, support: "supported" }, { itemId: 2, points: null, support: "none" }] });
    expect(comp(eq, "purpose").points).toBe(22.5);
  });
  it("priorities share 15 and criteria 30 when both are present", () => {
    const i = base({ criteria: [{ itemId: 1, points: 5, support: "supported" }], priorities: [{ itemId: 9, support: "none" }] });
    expect(comp(i, "purpose")).toMatchObject({ points: 30, possible: 45 });
  });
  it("sub-criteria count only through their parent (30, never 60)", () => {
    const sub = (id: number, support: "supported" | "none") => ({ itemId: id, points: 15, support, parentItemId: 2 });
    const i = base({
      criteria: [{ itemId: 2, points: 30, support: "supported" }, sub(21, "supported"), sub(22, "supported"), { itemId: 3, points: 30, support: "none" }],
    });
    // 45 x 30 / 60; counting the sub-criteria too would give 45 x 60 / 90 = 30
    expect(comp(i, "purpose").points).toBe(22.5);
    const only = base({ criteria: [{ itemId: 2, points: 30, support: "supported" }, sub(21, "none"), sub(22, "none")] });
    expect(comp(only, "purpose")).toMatchObject({ points: 45, inputs: { criteriaPoints: 30 } });
  });
});

describe("matchScore", () => {
  const full = (over: Partial<MatchInput> = {}) =>
    base({
      criteria: [{ itemId: 1, points: 10, support: "supported" }],
      grant: { ...base().grant, costSharing: false, locations: ["TX"] },
      customer: { ...base().customer, state: "TX" },
      ...over,
    });
  it("adds the assessed components", () => {
    expect(matchScore(full())).toMatchObject({ points: 70, possible: 70, band: "strong", hiddenReason: null });
  });
  it("shows at most one decimal", () => {
    const two = base({ criteria: [{ itemId: 1, points: 20, support: "supported" }, { itemId: 2, points: 10, support: "partial" }] });
    expect(matchScore(two).points).toBe(37.5);
    expect(matchWords(assessOf({ points: 37.5, possible: 45 }))).toBe("Match: 37.5 of 45 points assessed. 55 points not assessed yet.");
    expect(matchWords(assessOf({ points: 52, possible: 70 }))).toBe("Match: 52 of 70 points assessed. 30 points not assessed yet.");
  });
  it("bands only from 60 assessed points", () => {
    expect(bandOf(45, 60)).toBe("strong");
    expect(bandOf(30, 60)).toBe("moderate");
    expect(bandOf(29, 60)).toBe("weak");
    expect(bandOf(50, 55)).toBeNull();
  });
  it("INELIGIBLE shows no match", () => {
    expect(matchScore(full({ decision: "ineligible" }))).toMatchObject({ points: null, possible: null, band: null, hiddenReason: "ineligible" });
    expect(matchWords(assessOf({ points: null, possible: null, hiddenReason: "ineligible", decision: "ineligible" }))).toBe(
      "No match shown: this customer does not meet a hard rule of this grant",
    );
  });
  it("NEEDS VERIFICATION is provisional; test data has no band", () => {
    expect(matchWords(assessOf({ points: 52, possible: 70, decision: "needs_verification" }))).toContain("Provisional: eligibility is not confirmed");
    expect(matchScore(full({ testData: true })).band).toBeNull();
    expect(matchWords(assessOf({ points: 52, possible: 70, testData: true }))).toContain("Test data");
  });
  it("compareByMatch never lifts an ineligible row", () => {
    const hi = { match_points: 80, match_hidden_reason: null as null };
    const lo = { match_points: 10, match_hidden_reason: null as null };
    const bad = { match_points: null, match_hidden_reason: "ineligible" as const };
    const unscored = { match_points: null, match_hidden_reason: null as null };
    expect([bad, lo, unscored, hi].sort(compareByMatch)).toEqual([hi, lo, unscored, bad]);
  });
});

describe("packageCount", () => {
  const item = (label: string, inHand: boolean) => ({ label, inHand, href: `/fix/${label}` });
  const groups = [
    { key: "facts" as const, items: [item("a", true), item("b", false)] },
    { key: "registrations" as const, items: [item("c", true)] },
    { key: "criteria" as const, items: [item("d", false)] },
  ];
  it("counts, lists the missing and keeps by-hand items outside the count", () => {
    expect(packageCount({ groups, byHand: ["Cover letter"], profileApproved: true })).toEqual({
      inHand: 2, total: 4, missing: [{ label: "b", href: "/fix/b" }, { label: "d", href: "/fix/d" }],
    });
  });
  it("before a profile is approved only facts and registrations count", () => {
    expect(packageCount({ groups, byHand: [], profileApproved: false })).toMatchObject({ inHand: 2, total: 3 });
  });
  it("words", () => {
    expect(packageWords({ ...assessOf({ points: null, possible: null }), package_in_hand: 14, package_total: 22 })).toBe("14 of 22 in hand");
  });
});

describe("researchConfidence", () => {
  const ok = {
    testData: false, documentsRead: 3, unverified: false, reviewApproved: true, profileApproved: true, sourcePastFreshness: false,
    criteriaPresent: true, awardDataPresent: true, sectionsRead: 5, sectionsTotal: 5, droppedShare: 0,
  };
  const lvl = (o: Partial<typeof ok>) => researchConfidence({ ...ok, ...o });
  it("one case per row", () => {
    expect(lvl({ testData: true, documentsRead: 0 }).level).toBe("test_data");
    expect(lvl({ documentsRead: 0 }).level).toBe("insufficient");
    expect(lvl({ unverified: true }).level).toBe("insufficient");
    expect(lvl({ reviewApproved: false }).level).toBe("low");
    expect(lvl({ profileApproved: false }).level).toBe("low");
    expect(lvl({ sourcePastFreshness: true }).level).toBe("low");
    expect(lvl({ criteriaPresent: false }).level).toBe("medium");
    expect(lvl({ awardDataPresent: false }).level).toBe("medium");
    expect(lvl({ sectionsRead: 4 }).level).toBe("medium");
    expect(lvl({ droppedShare: 0.11 }).level).toBe("medium");
    expect(lvl({ droppedShare: 0.1 }).level).toBe("high");
    expect(lvl({}).level).toBe("high");
  });
  it("each reason has a fix", () => {
    const r = lvl({ criteriaPresent: false });
    expect(r.reasons).toHaveLength(1);
    expect(`${r.reasons[0]!.text} ${r.reasons[0]!.fix}`).toBe("The scoring criteria have not been reviewed. Open Funder research.");
    for (const o of [
      { testData: true }, { documentsRead: 0 }, { reviewApproved: false, profileApproved: false, sourcePastFreshness: true },
      { criteriaPresent: false, awardDataPresent: false, sectionsRead: 1, droppedShare: 0.5 },
    ]) {
      const rr = lvl(o);
      expect(rr.reasons.length).toBeGreaterThan(0);
      for (const x of rr.reasons) { expect(x.text).not.toBe(""); expect(x.fix).not.toBe(""); }
    }
    expect(lvl({}).reasons).toEqual([]);
  });
});

describe("assess and words", () => {
  const conf = {
    testData: false, documentsRead: 1, unverified: false, reviewApproved: true, profileApproved: true, sourcePastFreshness: false,
    criteriaPresent: true, awardDataPresent: true, sectionsRead: 1, sectionsTotal: 1, droppedShare: 0,
  };
  it("combines the three and carries the version", () => {
    const a = assess({
      match: base({ criteria: [{ itemId: 1, points: 10, support: "supported" }] }),
      package: { groups: [{ key: "facts", items: [{ label: "x", inHand: true, href: "/x" }] }], byHand: [], profileApproved: true },
      confidence: conf,
    });
    expect(a).toMatchObject({ match_points: 45, match_possible: 45, package_in_hand: 1, package_total: 1, research_confidence: "high", engine_version: "grants-assess-1" });
  });
  it("no percentage, chance or odds in any output", () => {
    const bad = { ...conf, documentsRead: 0, unverified: true, reviewApproved: false, profileApproved: false, sourcePastFreshness: true,
      criteriaPresent: false, awardDataPresent: false, sectionsRead: 0, sectionsTotal: 2, droppedShare: 0.5 };
    const cases: MatchInput[] = [
      base(), base({ decision: "ineligible" }), base({ decision: "needs_verification", criteria: [{ itemId: 1, points: 3, support: "partial" }] }),
      base({ testData: true, awards: { m: 60, k: 40, likeCustomer: 12, p10Cents: 1, p90Cents: 9 } }), base({ briefApproved: false }),
      base({ grant: { ...base().grant, costSharing: true, requiredShareCents: 5, locations: ["TX"] }, customer: { desiredAmountCents: 5, state: "NY", matchingFundsCents: 1 } }),
    ];
    const strings: string[] = [];
    for (const m of cases) {
      const a = assess({
        match: m, package: { groups: [{ key: "facts", items: [{ label: "x", inHand: false, href: "/x" }] }], byHand: ["y"], profileApproved: false },
        confidence: { ...bad, testData: m.testData },
      });
      strings.push(matchWords(a), packageWords(a), ...a.components.map((c) => c.reason));
      for (const r of researchConfidence({ ...bad, testData: m.testData }).reasons) strings.push(r.text, r.fix);
    }
    expect(strings.length).toBeGreaterThan(10);
    for (const s of strings) expect(s).not.toMatch(/%|percent|chance|odds|winning|winners|successful proposal/i);
  });
});
