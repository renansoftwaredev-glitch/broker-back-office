// Phase 3 Task 19 (spec §4.4, §8): the claim labels, the answer schemas, typed item values and the banned words. Pure.
import { describe, expect, it } from "vitest";
import {
  AWARD_RECORD_LABEL, bannedWords, briefAnswerSchema, CLAIM_LABELS, CLAIM_TYPES, claimLabel, dollarsWithCommas, extractAnswerSchema, GATING_PARTS, hasNumberOrNumberWord, inferAnswerSchema, itemValue,
  numbersOf, PROFILE_PARTS, supportAnswerSchema,
} from "@/lib/grants/research/claims";

const good = { part: "criterion", text: "Impact is scored out of 30.", quote: "Impact (30 points)", value_json: null };

describe("answer schemas", () => {
  it("parses a good extract item and rejects an extra key", () => {
    expect(extractAnswerSchema.safeParse({ items: [good] }).success).toBe(true);
    expect(extractAnswerSchema.safeParse({ items: [{ ...good, extra: 1 }] }).success).toBe(false);
  });
  it("refuses an extract item that names its own claim_type", () => {
    expect(extractAnswerSchema.safeParse({ items: [{ ...good, claim_type: "official_requirement" }] }).success).toBe(false);
  });
  it("caps the arrays", () => {
    expect(extractAnswerSchema.safeParse({ items: Array(61).fill(good) }).success).toBe(false);
    expect(supportAnswerSchema.safeParse({ answers: [{ index: 0, answer: "yes" }] }).success).toBe(true);
    expect(supportAnswerSchema.safeParse({ answers: [{ index: 0, answer: "maybe" }] }).success).toBe(false);
  });
  it("lets an infer item be analysis or missing evidence only", () => {
    const base = { part: "priority", text: "The funder seems to favour rural firms.", builds_on: [1], confidence: "low" };
    expect(inferAnswerSchema.safeParse({ items: [{ ...base, claim_type: "reasonable_analysis" }] }).success).toBe(true);
    expect(inferAnswerSchema.safeParse({ items: [{ ...base, claim_type: "historical_pattern" }] }).success).toBe(false);
    expect(inferAnswerSchema.safeParse({ items: [{ ...base, claim_type: "missing_evidence", builds_on: Array(11).fill(1) }] }).success).toBe(false);
  });
  it("parses a brief answer with all five claim types", () => {
    const claim = (claim_type: string) => ({
      section: "risks", claim_type, text: "t", confidence: null, refs: [{ kind: "profile_item", id: 1, quote: null }], needed_fact_key: null, needed_doc_kind: null, needed_other: null,
    });
    const answer = { claims: CLAIM_TYPES.map(claim), recommendation: "investigate", recommendation_refs: [1] };
    expect(briefAnswerSchema.safeParse(answer).success).toBe(true);
    expect(briefAnswerSchema.safeParse({ ...answer, recommendation: "win" }).success).toBe(false);
  });
  // Task 29 (the T19 carry, task-29-carries.md note 3): a reference kind, a document kind and a fact key come from closed lists
  it("refuses a brief claim with a reference kind, document kind or fact key outside its list", () => {
    const claim = { section: "missing_evidence", claim_type: "missing_evidence", text: "t", confidence: null, refs: [{ kind: "requirement", id: 1, quote: null }],
      needed_fact_key: "employees", needed_doc_kind: null, needed_other: null };
    const parse = (c: object) => briefAnswerSchema.safeParse({ claims: [c], recommendation: null, recommendation_refs: [] }).success;
    expect(parse(claim)).toBe(true);
    expect(parse({ ...claim, needed_fact_key: null, needed_doc_kind: "project_budget" })).toBe(true);
    expect(parse({ ...claim, refs: [{ kind: "item", id: 1, quote: null }] })).toBe(false);
    expect(parse({ ...claim, needed_fact_key: "favourite_colour" })).toBe(false);
    expect(parse({ ...claim, needed_fact_key: "matching_funds" })).toBe(true); // fix round 1, ruling T29-a (a): every fact key
    expect(parse({ ...claim, needed_fact_key: null, needed_doc_kind: "tax_return" })).toBe(false);
  });
});

describe("labels and parts", () => {
  it("has the five labels, thirteen parts and five gating parts", () => {
    expect(CLAIM_TYPES.map((t) => CLAIM_LABELS[t])).toEqual(["Verified fact", "Official requirement", "Historical pattern", "Analysis, not a published rule", "Missing evidence"]);
    expect(PROFILE_PARTS).toHaveLength(13);
    expect(GATING_PARTS.every((p) => PROFILE_PARTS.includes(p))).toBe(true);
  });
});

describe("itemValue", () => {
  it("parses a criterion value", () => {
    const v = '{"points":30,"weight_pct":null,"parent_item_id":null,"scored":true}';
    expect(itemValue("criterion", v)).toEqual({ points: 30, weight_pct: null, parent_item_id: null, scored: true });
  });
  it("turns an eligibility rule that fails its kind's schema into the free rule", () => {
    expect(itemValue("eligibility", '{"kind":"max_employees","rule":{"max":"many"}}')).toEqual({ kind: "other", rule: {} });
    expect(itemValue("eligibility", '{"kind":"max_employees","rule":{"max":50}}')).toEqual({ kind: "max_employees", rule: { max: 50 } });
  });
  it("returns the parsed rule: unknown keys stripped, defaults applied (M-4)", () => {
    expect(itemValue("eligibility", '{"kind":"max_employees","rule":{"max":50,"junk":1}}')).toEqual({ kind: "max_employees", rule: { max: 50 } });
    expect(itemValue("eligibility", '{"kind":"location","rule":{"states":["OH"]}}')).toEqual({ kind: "location", rule: { states: ["OH"], basis: "state" } });
  });
  it("gives null for a null, a bad JSON, a wrong shape or a part with no typed value", () => {
    expect(itemValue("criterion", null)).toBeNull();
    expect(itemValue("criterion", "{not json")).toBeNull();
    expect(itemValue("criterion", '{"points":"lots"}')).toBeNull();
    expect(itemValue("eligibility", '{"kind":"nope","rule":{}}')).toBeNull();
    expect(itemValue("mission", '{"a":1}')).toBeNull();
    expect(itemValue("submission_rule", '{"kind":"page_limit","number":10,"unit":"pages","name":null,"doc_kind":"business_plan"}')).not.toBeNull();
    expect(itemValue("submission_rule", '{"kind":"page_limit","number":10,"unit":"pages","name":null,"doc_kind":"bogus"}')).toBeNull();
  });
});

describe("bannedWords", () => {
  it("flags a promise or odds", () => {
    expect(bannedWords("a strong chance of funding")).toBe("promise");
    expect(bannedWords("we guarantee an award")).toBe("promise");
    expect(bannedWords("the odds are good")).toBe("promise");
    expect(bannedWords("a 60% success rate")).toBe("promise");
  });
  it("flags award wording", () => {
    expect(bannedWords("past winners include")).toBe("award_wording");
    expect(bannedWords("a winning application")).toBe("award_wording");
  });
  it("lets a plain percentage through", () => {
    expect(bannedWords("the funder requires a 20% match")).toBeNull();
    expect(bannedWords("The Chancellor's office reviews it")).toBeNull();
  });
});

describe("numbers", () => {
  it("reads separators away", () => {
    expect(numbersOf("up to $500,000 by 2026-03-01 and 2.5 pages")).toEqual(["500000", "2026", "03", "01", "2.5"]);
    expect(numbersOf("$500 000")).toEqual(["500000"]);
  });
  it("finds a number or a number word", () => {
    expect(hasNumberOrNumberWord("most recipients")).toBe(true);
    expect(hasNumberOrNumberWord("in 3 of")).toBe(true);
    expect(hasNumberOrNumberWord("recipients were often small firms")).toBe(false);
    expect(hasNumberOrNumberWord("someone helped")).toBe(false);
  });
});

// FR-3 (L49): a statement resting on award records only is an award record on screen, never "Verified fact" (its stored label is unchanged,
// as the database and its twin check it); amounts read with thousands separators
describe("claimLabel", () => {
  it("shows an award record's statement as Award record, and every other statement by its own label", () => {
    expect(claimLabel("verified_fact", ["award"])).toEqual(AWARD_RECORD_LABEL);
    expect(claimLabel("verified_fact", ["award", "award"]).term).toBe("Award record");
    expect(claimLabel("verified_fact", ["fact"]).term).toBe("Verified fact");
    expect(claimLabel("verified_fact", ["award", "fact"]).term).toBe("Verified fact");
    expect(claimLabel("verified_fact", []).term).toBe("Verified fact");
    expect(claimLabel("historical_pattern", ["award"]).term).toBe("Historical pattern");
  });
  // FR-3 fix round 1 (M-3): a comparable award whose record cannot be read has no source left, and still shows as an award record; a statement
  // in that section that cites a customer fact stays a verified fact
  it("shows a comparable-awards statement with no readable source as Award record", () => {
    expect(claimLabel("verified_fact", [], "comparable_awards").term).toBe("Award record");
    expect(claimLabel("verified_fact", ["award"], "comparable_awards").term).toBe("Award record");
    expect(claimLabel("verified_fact", ["fact"], "comparable_awards").term).toBe("Verified fact");
    expect(claimLabel("verified_fact", [], "budget").term).toBe("Verified fact");
    expect(claimLabel("reasonable_analysis", [], "comparable_awards").term).toBe("Analysis, not a published rule");
  });
  it("adds thousands separators to dollar amounts that have none", () => {
    expect(dollarsWithCommas("TEST DATA: Cedar Recipient 1, TX, $40000, fiscal year 2025.")).toBe("TEST DATA: Cedar Recipient 1, TX, $40,000, fiscal year 2025.");
    expect(dollarsWithCommas("$1234567.50 and $500 and $45,000")).toBe("$1,234,567.50 and $500 and $45,000");
  });
});
