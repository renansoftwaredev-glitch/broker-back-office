// Phase 3 Task 37 (carry 3) fix round 1 (task-37-review.md M-7): when a recorded AI rule needs checking, as public.grant_ai_drafting_scope
// (20261115003210) reads a rule's freshness. A strict rule only limits, so it never needs checking; a rule that opens drafting does once its
// source stopped holding it, its cited item's licence term ended, or the item cannot be read (it fails closed, as the gate).
import { expect, it } from "vitest";
import { ruleNeedsChecking } from "@/lib/grants/research/ai-rule";

const TODAY = "2026-11-20";
const inTerm = { licence_expires_on: null };

it("a rule that opens drafting with its source holding it and its licence in term is in force", () => {
  expect(ruleNeedsChecking("allowed", null, inTerm, TODAY)).toBe(false);
  expect(ruleNeedsChecking("disclosure_required", null, { licence_expires_on: TODAY }, TODAY)).toBe(false); // its last day is in term
});
it("needs checking once its source changed", () => {
  expect(ruleNeedsChecking("allowed", "2026-11-19T10:00:00Z", inTerm, TODAY)).toBe(true);
});
it("needs checking once its cited item's licence term ended", () => {
  expect(ruleNeedsChecking("disclosure_encouraged", null, { licence_expires_on: "2026-11-19" }, TODAY)).toBe(true);
});
it("needs checking when its cited item cannot be read", () => {
  expect(ruleNeedsChecking("allowed", null, null, TODAY)).toBe(true);
});
it("a strict rule never needs checking: it only limits", () => {
  expect(ruleNeedsChecking("prohibited", "2026-11-19T10:00:00Z", null, TODAY)).toBe(false);
  expect(ruleNeedsChecking("no_substantial_ai", null, { licence_expires_on: "2020-01-01" }, TODAY)).toBe(false);
});
