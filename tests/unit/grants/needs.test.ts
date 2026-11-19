// Phase 3 Task 33 (spec §13.2): the points a grant professional should read are set by code from fixed triggers, and each brief claim's
// `needs` follows its section (every objectives claim asks the client, every budget claim is for a grant professional). Pure.
import { describe, expect, it } from "vitest";
import { AI_RULES } from "@/lib/grants/research/ai-rule";
import { bannedWords, BRIEF_SECTIONS } from "@/lib/grants/research/claims";
import { needsFor, type NeedsContext, PROFESSIONAL_TRIGGERS, professionalPoints } from "@/lib/grants/research/needs";

const none: NeedsContext = {
  unclearGating: false, costShareRequired: false, budgetRuleApplies: false, federalAward: false, funderKeys: [], aiRule: "allowed",
  hasOtherRule: false, servicesFederal: false,
};
const every: NeedsContext = {
  unclearGating: true, costShareRequired: true, budgetRuleApplies: true, federalAward: true, funderKeys: ["us:hhs", "us:hhs-nih"],
  aiRule: "not_stated", hasOtherRule: true, servicesFederal: true,
};
const keys = (ctx: Partial<NeedsContext>) => professionalPoints({ ...none, ...ctx }).map((p) => p.key);

describe("professionalPoints", () => {
  it("lists the eight triggers, in order", () => {
    expect(PROFESSIONAL_TRIGGERS).toEqual(["support_unclear", "cost_share", "budget_rule", "federal_award", "funder_nih_nsf", "ai_rule_not_allowed", "rule_other", "services_federal"]);
  });

  it("no trigger gives an empty list", () => {
    expect(professionalPoints(none)).toEqual([]);
  });

  const alone: [(typeof PROFESSIONAL_TRIGGERS)[number], Partial<NeedsContext>][] = [
    ["support_unclear", { unclearGating: true }],
    ["cost_share", { costShareRequired: true }],
    ["budget_rule", { budgetRuleApplies: true }],
    ["federal_award", { federalAward: true }],
    ["funder_nih_nsf", { funderKeys: ["us:hhs-nih"] }],
    ["ai_rule_not_allowed", { aiRule: "not_stated" }],
    ["rule_other", { hasOtherRule: true }],
    ["services_federal", { servicesFederal: true }],
  ];
  it.each(alone)("%s alone gives exactly its point", (key, ctx) => {
    expect(keys(ctx)).toEqual([key]);
  });
  it("the cases above cover every trigger", () => {
    expect(alone.map(([key]) => key)).toEqual([...PROFESSIONAL_TRIGGERS]);
  });

  it("NIH or NSF anywhere in the funder chain gives funder_nih_nsf; their parent alone does not", () => {
    expect(keys({ funderKeys: ["us:nsf"] })).toEqual(["funder_nih_nsf"]);
    expect(keys({ funderKeys: ["us:hhs", "us:hhs-nih"] })).toEqual(["funder_nih_nsf"]);
    expect(keys({ funderKeys: ["us:hhs"] })).toEqual([]);
  });

  it("an AI rule of allowed gives no AI point; every other rule, not_stated included, gives one", () => {
    expect(keys({ aiRule: "allowed" })).toEqual([]);
    for (const rule of [...AI_RULES.filter((r) => r !== "allowed"), "not_stated" as const]) expect(keys({ aiRule: rule }), rule).toEqual(["ai_rule_not_allowed"]);
  });

  it("every trigger at once gives each point once, in order, in plain words with no promise, odds or vendor", () => {
    const points = professionalPoints(every);
    expect(points.map((p) => p.key)).toEqual([...PROFESSIONAL_TRIGGERS]);
    for (const p of points) {
      expect(p.text, p.key).toMatch(/^[A-Z].{10,200}\.$/);
      expect(bannedWords(p.text), p.key).toBeNull();
      expect(p.text, p.key).not.toMatch(/claude|anthropic|opus|gpt|openai/i);
    }
  });
});

describe("needsFor", () => {
  it("every objectives claim asks the client, whatever it rests on", () => {
    expect(needsFor({ section: "objectives", fromUnclear: false }, none)).toBe("ask_client");
    expect(needsFor({ section: "objectives", fromUnclear: true }, every)).toBe("ask_client");
  });

  it("every budget claim is for a grant professional, with or without a trigger", () => {
    expect(needsFor({ section: "budget", fromUnclear: false }, none)).toBe("grant_professional");
    expect(needsFor({ section: "budget", fromUnclear: true }, every)).toBe("grant_professional");
  });

  it("any other claim is for a grant professional only when it rests on a gating item the support check found unclear", () => {
    for (const section of BRIEF_SECTIONS.filter((s) => s !== "objectives" && s !== "budget")) {
      expect(needsFor({ section, fromUnclear: true }, { ...none, unclearGating: true }), section).toBe("grant_professional");
      expect(needsFor({ section, fromUnclear: true }, none), section).toBe("none");
      expect(needsFor({ section, fromUnclear: false }, every), section).toBe("none");
    }
  });
});
