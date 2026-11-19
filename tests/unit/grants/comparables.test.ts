// Phase 3 Task 34 (spec §9.3): comparable award records for one customer, ordered by five tiers, none of them a filter. Pure.
import { describe, expect, it } from "vitest";
import { COMPARABLES_MAX, selectComparables, type ComparableCandidate } from "@/lib/grants/awards/comparables";

const award = (award_id: number, over: Partial<ComparableCandidate> = {}): ComparableCandidate => ({
  award_id, match_level: "program", recipient_classes: [], amount_obligated_cents: null, recipient_state: null, title: null, keywords: [],
  award_date: null, ...over,
});
const customer = { recipientClass: "nonprofit" as const, desiredAmountCents: 100_000_00, state: "TX", text: "Rural broadband expansion for farm towns" };
const ids = (rows: { award_id: number }[]) => rows.map((r) => r.award_id);
const ruleOf = (rows: { award_id: number; rule: string }[], id: number) => rows.find((r) => r.award_id === id)?.rule;
// an award that meets every tier but the first
const strongProgram = (id: number) => award(id, { recipient_classes: ["nonprofit"], amount_obligated_cents: 100_000_00, recipient_state: "TX" });

describe("selectComparables", () => {
  it("puts an exact award before every program award, whatever the program awards meet", () => {
    const out = selectComparables([strongProgram(1), strongProgram(2), award(3, { match_level: "exact" }), strongProgram(4)], customer);
    expect(ids(out)[0]).toBe(3);
    expect(ids(out)).toEqual([3, 1, 2, 4]);
  });

  it("sorts an award with no recipient class after the class matches and never treats it as a match", () => {
    const out = selectComparables([award(1), award(2, { recipient_classes: ["nonprofit"] }), award(3, { recipient_classes: ["for_profit"] })], customer);
    expect(ids(out)[0]).toBe(2);
    expect(ruleOf(out, 2)).toContain("same recipient type");
    expect(ruleOf(out, 1)).not.toContain("recipient type");
    expect(ruleOf(out, 3)).not.toContain("recipient type");
    // a customer whose class is not confirmed matches no award, not even one with no class
    const unknown = selectComparables([award(1), award(2, { recipient_classes: ["nonprofit"] })], { ...customer, recipientClass: null });
    expect(unknown.map((r) => r.rule)).toEqual(["same program", "same program"]);
  });

  it("counts 60,000 against a request of 100,000 as near (half to double), and 40,000 as not", () => {
    const out = selectComparables(
      [award(1, { amount_obligated_cents: 40_000_00 }), award(2, { amount_obligated_cents: 60_000_00 })],
      { ...customer, recipientClass: null, state: null },
    );
    expect(ids(out)).toEqual([2, 1]);
    expect(ruleOf(out, 2)).toBe("same program, amount near the request");
    expect(ruleOf(out, 1)).toBe("same program");
  });

  it("reads half and double as near, and nothing as near without a request, an amount, or a positive amount", () => {
    const amounts = [50_000_00, 200_000_00, 49_999_99, 200_000_01, -60_000_00];
    const near = (desiredAmountCents: number | null) =>
      selectComparables(amounts.map((a, i) => award(i + 1, { amount_obligated_cents: a })), { ...customer, desiredAmountCents })
        .filter((r) => r.rule.includes("amount near")).map((r) => r.award_id).sort();
    expect(near(100_000_00)).toEqual([1, 2]);
    expect(near(null)).toEqual([]);
    expect(selectComparables([award(1)], customer)[0]!.rule).toBe("same program"); // no amount on the record
  });

  it("returns 20 of 30 candidates, and both of 2", () => {
    const thirty = Array.from({ length: 30 }, (_, i) => award(i + 1));
    expect(COMPARABLES_MAX).toBe(20);
    expect(selectComparables(thirty, customer)).toHaveLength(20);
    expect(selectComparables(thirty.slice(0, 2), customer)).toHaveLength(2);
    expect(selectComparables(thirty, customer, 5)).toHaveLength(5);
  });

  it("names only the tiers each award met", () => {
    const out = selectComparables(
      [
        award(1, { match_level: "exact", recipient_classes: ["nonprofit"], amount_obligated_cents: 100_000_00, recipient_state: "TX" }),
        award(2, { recipient_state: "TX" }),
        award(3, { match_level: "exact" }),
        award(4, { recipient_classes: ["small_business"], recipient_state: "OK", amount_obligated_cents: 10_000_00 }),
      ],
      customer,
    );
    expect(out).toEqual([
      { award_id: 1, rule: "same notice, same recipient type, amount near the request, same state" },
      { award_id: 3, rule: "same notice" },
      { award_id: 2, rule: "same program, same state" },
      { award_id: 4, rule: "same program" },
    ]);
  });

  it("orders within a tier by shared project words, then newest first, then by id", () => {
    const out = selectComparables(
      [
        award(1, { award_date: "2024-05-01" }),
        award(2, { award_date: "2026-01-10" }),
        award(3, { title: "Broadband for rural towns", award_date: "2020-01-01" }),
        award(4, { title: "Rural clinic", keywords: ["broadband", "expansion", "farm"] }),
        award(5),
      ],
      customer,
    );
    expect(ids(out)).toEqual([4, 3, 2, 1, 5]);
  });

  it("writes no percent, chance, odds or winner words in any rule", () => {
    const flags = [false, true];
    const rules = flags.flatMap((exact) => flags.flatMap((cls) => flags.flatMap((near) => flags.map((state) =>
      selectComparables([award(1, {
        match_level: exact ? "exact" : "program", recipient_classes: cls ? ["nonprofit"] : [], amount_obligated_cents: near ? 90_000_00 : 1_00,
        recipient_state: state ? "TX" : "CA",
      })], customer)[0]!.rule))));
    expect(new Set(rules).size).toBe(16);
    for (const rule of rules) expect(rule).not.toMatch(/%|percent|chance|odds|winning|winners/i);
  });
});
