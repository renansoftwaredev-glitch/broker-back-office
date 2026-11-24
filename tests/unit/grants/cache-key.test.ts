// Phase 3 Task 19 (spec §6.6): cache keys. Pure.
import { describe, expect, it } from "vitest";
import { cacheKey, canonicalJson, type BriefKey, type ExtractKey } from "@/lib/grants/research/cache-key";

const extract: ExtractKey = { step: "extract", prompt_version: "p1", schema_version: "s1", model: "m", effort: "medium", section_hash: "h", origin: "live" };
const brief: BriefKey = {
  step: "brief", prompt_version: "p1", schema_version: "s1", model: "m", effort: "high", profile_id: 1, profile_inputs_hash: "ph", opportunity_hash: "oh",
  check: "c".repeat(64), awards: [3, 1, 2], facts: [{ fact_id: 9, state: "confirmed", confirmed_at: "2026-11-01", evidence_gone: false }],
  documents: ["support_letter", "business_plan"], funder_id: 7, ai_rule: { id: null, rule: "not_stated" },
};

describe("canonicalJson", () => {
  it("sorts keys at every depth", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } })).toBe('{"a":{"c":null,"d":[1,{"y":2,"z":1}]},"b":1}');
  });
});

describe("cacheKey", () => {
  it("does not depend on key order", () => {
    const shuffled = { origin: "live", section_hash: "h", effort: "medium", model: "m", schema_version: "s1", prompt_version: "p1", step: "extract" } as ExtractKey;
    expect(cacheKey(shuffled)).toBe(cacheKey(extract));
    expect(cacheKey(extract)).toMatch(/^[0-9a-f]{64}$/);
  });
  it.each([
    ["section_hash", "h2"], ["prompt_version", "p2"], ["schema_version", "s2"], ["model", "m2"], ["effort", "high"], ["origin", "simulated"],
  ] as const)("changes the extract key when %s changes", (field, value) => {
    expect(cacheKey({ ...extract, [field]: value })).not.toBe(cacheKey(extract));
  });
  it("changes the brief key when a fact's state changes, and the same input gives the same key", () => {
    const changed = { ...brief, facts: [{ ...brief.facts[0]!, state: "disputed" }] };
    expect(cacheKey(changed)).not.toBe(cacheKey(brief));
    expect(cacheKey(extract)).toBe(cacheKey({ ...extract }));
  });
  it("holds evidence_gone in each fact string, and sorts awards", () => {
    expect(cacheKey({ ...brief, facts: [{ ...brief.facts[0]!, evidence_gone: true }] })).not.toBe(cacheKey(brief));
    expect(cacheKey({ ...brief, awards: [1, 2, 3] })).toBe(cacheKey(brief));
  });
  it("holds the document kinds in hand, sorted (Task 42c)", () => {
    expect(cacheKey({ ...brief, documents: ["business_plan", "support_letter"] })).toBe(cacheKey(brief));
    expect(cacheKey({ ...brief, documents: ["business_plan"] })).not.toBe(cacheKey(brief));
  });
  it("holds the grant's funder (Task 43b, ruling T43a-e)", () => {
    expect(cacheKey({ ...brief, funder_id: 8 })).not.toBe(cacheKey(brief));
    expect(cacheKey({ ...brief, funder_id: null })).not.toBe(cacheKey(brief));
  });
  it("sorts support items and infer hashes", () => {
    const support = { step: "support", prompt_version: "p", schema_version: "s", model: "m", effort: "low", section_hash: "h", origin: "live", items: [{ text: "a", quote: "b" }, { text: "c", quote: "d" }] } as const;
    expect(cacheKey({ ...support, items: [...support.items].reverse() })).toBe(cacheKey(support));
    const infer = { step: "infer", prompt_version: "p", schema_version: "s", model: "m", effort: "high", origin: "live", item_hashes: ["b", "a"], pattern_hashes: [] } as const;
    expect(cacheKey({ ...infer, item_hashes: ["a", "b"] })).toBe(cacheKey(infer));
  });
});
