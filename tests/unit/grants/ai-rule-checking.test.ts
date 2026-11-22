// Phase 3 Task 37 (carry 3) fix round 1 (task-37-review.md M-7): when a recorded AI rule needs checking, as public.grant_ai_drafting_scope
// (20261115003210) reads a rule's freshness. A strict rule only limits, so it never needs checking; a rule that opens drafting does once its
// source stopped holding it, its cited item's licence term ended, or the item cannot be read (it fails closed, as the gate).
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CHECKING_WORDS, checkingWords, licenceEnded, ruleNeedsChecking, saysLicenceEnded } from "@/lib/grants/research/ai-rule";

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
// Task 42d (ruling T42c-c): the daily run marks a rule whose licence term ended (Task 42c item 8) and tells owners and admins so; the panel then
// says the licence ended in the notice's words, never that the document changed
it("says the licence ended when every rule needing checking has a cited item whose term ended, in the notice's words", () => {
  expect(licenceEnded({ licence_expires_on: "2026-11-19" }, TODAY)).toBe(true);
  expect(licenceEnded({ licence_expires_on: TODAY }, TODAY)).toBe(false);
  expect(licenceEnded(null, TODAY)).toBe(false); // an item the caller cannot read: its licence is not known to have ended
  expect(checkingWords([{ licenceEnded: true }])).toBe("Needs checking: its source document's licence has ended");
  expect(checkingWords([{ licenceEnded: false }])).toBe("Needs checking: its source document changed");
  expect(checkingWords([{ licenceEnded: true }, { licenceEnded: false }])).toBe(CHECKING_WORDS.source_changed);
  const notice = readFileSync("supabase/migrations/20261115004225_grants_gate_fix_three_b.sql", "utf8").replaceAll("''", "'"); // SQL doubles the apostrophe
  expect(notice).toContain("An AI rule needs checking: its source document's licence has ended.");
  expect(`An AI rule ${CHECKING_WORDS.licence_ended.replace("Needs", "needs")}.`).toBe("An AI rule needs checking: its source document's licence has ended.");
});
// Task 42d fix round 1 (M-4): a marked rule's words follow the reason stored with its mark, so a licence moved later does not turn "its licence
// has ended" (the owners' notice) into "its source document changed"; an unmarked rule's follow its item's term
it("says why a rule needs checking from the reason stored with its mark, and from its item's term before it is marked", () => {
  const extended = { licence_expires_on: "2099-01-01" };
  expect(saysLicenceEnded("2026-11-19T06:00:00Z", "licence_ended", extended, TODAY)).toBe(true);
  expect(saysLicenceEnded("2026-11-19T06:00:00Z", "source_changed", { licence_expires_on: "2026-11-19" }, TODAY)).toBe(false);
  expect(saysLicenceEnded("2026-11-19T06:00:00Z", null, extended, TODAY)).toBe(false); // marked before a reason was stored
  expect(saysLicenceEnded(null, null, { licence_expires_on: "2026-11-19" }, TODAY)).toBe(true); // ended by date, before the daily run marks it
  expect(saysLicenceEnded(null, null, extended, TODAY)).toBe(false);
});
it("a strict rule never needs checking: it only limits", () => {
  expect(ruleNeedsChecking("prohibited", "2026-11-19T10:00:00Z", null, TODAY)).toBe(false);
  expect(ruleNeedsChecking("no_substantial_ai", null, { licence_expires_on: "2020-01-01" }, TODAY)).toBe(false);
});
