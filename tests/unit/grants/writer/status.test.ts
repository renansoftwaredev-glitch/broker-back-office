// Grant writer Phase 4 Task 13 fix round 1 (spec §11; review I1, M3, M9): where a section stands on the Writing page, and the words for
// AI-drafted text a funder's rule does not allow.
import { expect, it } from "vitest";
import { aiTextKept, namedFew, sectionStatus } from "@/lib/grants/writer/status";

const ON = { inputId: 7, aiAllowed: true };
const body = (kind: string) => ({ paragraphs: [{ sentences: [{ id: 1, text: "Some text.", kind, cites: kind === "fact" ? ["fact:-1"] : [], ...(kind === "gap" ? { gap: { other: "x" } } : {}) }] }] });
// over_limit is what the version stored when it was saved; sectionStatus reads the section's limit now (fix wave FW-d2)
const v = (over: Partial<Parameters<typeof sectionStatus>[0] & { over_limit: boolean }> = {}) =>
  ({ word_count: 2, char_count: 10, flags: [], body: body("fact"), over_limit: false, action: "manual_edit", ai_derived: false, input_id: 7, ...over });
const NONE = { limit_kind: null, limit_value: null };
const words = (n: number) => ({ limit_kind: "words", limit_value: n });
const characters = (n: number) => ({ limit_kind: "characters", limit_value: n });

it("a person's text with nothing open is done; no text is not started", () => {
  expect(sectionStatus(v(), ON, NONE)).toMatchObject({ status: "Done", reason: null, locked: false, leftBehind: false });
  expect(sectionStatus(undefined, ON, NONE)).toMatchObject({ status: "Not started", reason: null });
  expect(sectionStatus(v({ word_count: 0, body: { paragraphs: [] } }), ON, NONE)).toMatchObject({ status: "Not started" });
});

it("flags, a gap sentence and the limit come before done", () => {
  expect(sectionStatus(v({ flags: [{ sentenceId: 1, rule: "cite_missing", detail: "x" }] }), ON, NONE)).toMatchObject({ status: "Flagged", reason: "flags", flags: 1 });
  expect(sectionStatus(v({ body: body("gap") }), ON, NONE)).toMatchObject({ status: "Flagged", reason: "gap", gap: true });
  expect(sectionStatus(v({ word_count: 300 }), ON, words(250))).toMatchObject({ status: "Over limit", reason: null });
  // the order of reasons stays: a flag comes before the limit
  expect(sectionStatus(v({ word_count: 300, flags: [{ sentenceId: 1, rule: "cite_missing", detail: "x" }] }), ON, words(250))).toMatchObject({ status: "Flagged" });
});

it("fix wave FW-d2: over the limit is counted against the section's limit now, as the move to internal review counts it", () => {
  // stored over a limit since raised: within the current one
  expect(sectionStatus(v({ over_limit: true, word_count: 200 }), ON, words(250)).status).toBe("Done");
  expect(sectionStatus(v({ over_limit: true, word_count: 250 }), ON, words(250)).status).toBe("Done"); // at the limit is within it
  // stored within, then the limit lowered: over it
  expect(sectionStatus(v({ over_limit: false, word_count: 251 }), ON, words(250)).status).toBe("Over limit");
  // characters count against char_count, words against word_count
  expect(sectionStatus(v({ over_limit: true, word_count: 900, char_count: 1_000 }), ON, characters(1_000)).status).toBe("Done");
  expect(sectionStatus(v({ over_limit: false, word_count: 10, char_count: 1_001 }), ON, characters(1_000)).status).toBe("Over limit");
  expect(sectionStatus(v({ word_count: 1_001, char_count: 900 }), ON, characters(1_000)).status).toBe("Done");
  // no limit, or a page limit (measured at export), is never over
  expect(sectionStatus(v({ over_limit: true, word_count: 99_999, char_count: 999_999 }), ON, NONE).status).toBe("Done");
  expect(sectionStatus(v({ over_limit: true, word_count: 99_999, char_count: 999_999 }), ON, { limit_kind: "pages", limit_value: 1 }).status).toBe("Done");
});

it("AI-derived text no person has saved since reads as a draft: a model draft, and a restored or rebased one (M3)", () => {
  for (const action of ["draft", "regenerate", "improve_clarity", "revert", "rebase"])
    expect(sectionStatus(v({ action, ai_derived: true }), ON, NONE).status, action).toBe("Draft");
  expect(sectionStatus(v({ action: "manual_edit", ai_derived: true }), ON, NONE).status).toBe("Done"); // a person saved it
  expect(sectionStatus(v({ action: "revert", ai_derived: false }), ON, NONE).status).toBe("Done"); // hand-written text restored
});

it("text left on earlier research is never done (I1, M3)", () => {
  expect(sectionStatus(v({ input_id: 6 }), ON, NONE)).toMatchObject({ status: "Flagged", reason: "earlier_research", leftBehind: true, locked: false });
});

it("AI-derived text under a rule that does not allow it is never done, and is locked; hand-written text is not (M3)", () => {
  const strict = { inputId: 7, aiAllowed: false };
  expect(sectionStatus(v({ ai_derived: true }), strict, NONE)).toMatchObject({ status: "Flagged", reason: "ai_not_allowed", locked: true });
  expect(sectionStatus(v({ ai_derived: true, input_id: 6 }), strict, NONE)).toMatchObject({ status: "Flagged", reason: "earlier_research", locked: true, leftBehind: true });
  expect(sectionStatus(v(), strict, NONE)).toMatchObject({ status: "Done", locked: false });
});

it("says why AI-drafted text cannot stay: the funder's rule, or a rule not recorded yet (M9)", () => {
  expect(aiTextKept("no_substantial_ai")).toBe("for this funder");
  expect(aiTextKept("prohibited")).toBe("for this funder");
  expect(aiTextKept("not_stated")).toBe("until the funder's AI rule is recorded");
});

it("Task 15 fix round 1 (M7): a next step names the first three and counts the rest", () => {
  expect(namedFew([])).toBe("");
  expect(namedFew(["A"])).toBe("A");
  expect(namedFew(["A", "B"])).toBe("A and B");
  expect(namedFew(["A", "B", "C"])).toBe("A, B and C");
  expect(namedFew(["A", "B", "C", "D"])).toBe("A, B, C and 1 more");
  expect(namedFew(Array.from({ length: 60 }, (_, i) => `L${i}`))).toBe("L0, L1, L2 and 57 more");
});
