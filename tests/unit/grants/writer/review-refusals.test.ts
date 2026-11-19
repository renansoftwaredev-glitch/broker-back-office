// Grant writer Phase 4 Task 17 fix round 1 (M2, M3): each refusal of grant_review_request reads in its own words, by its code and hint.
import { describe, expect, it } from "vitest";
import { bannedIn } from "@/lib/grants/writer/draft/words";
import { reviewRequestRefusal } from "@/lib/grants/writer/review/refusals";

describe("reviewRequestRefusal", () => {
  const cases = [
    { code: "42501" }, { code: "55000" }, { code: "GR101" }, { code: "40001" },
    { code: "22023", hint: "no_text" }, { code: "22023", hint: "no_criteria" }, { code: "22023", hint: "code_findings" }, { code: "22023" },
  ];
  it("gives every refusal words of its own", () => {
    const words = cases.map((c) => reviewRequestRefusal(c));
    expect(words.every((w) => typeof w === "string" && w.length > 0)).toBe(true);
    expect(new Set(words).size).toBe(cases.length);
    for (const w of words) expect(bannedIn(w!)).toBeNull();
  });
  it("says the stage only for a stage refusal, and why for a rubric with no criteria, a check that could not be saved or text that changed", () => {
    expect(reviewRequestRefusal({ code: "22023" })).toMatch(/drafting or internal review/);
    for (const hint of ["no_text", "no_criteria", "code_findings"]) expect(reviewRequestRefusal({ code: "22023", hint })).not.toMatch(/drafting or internal review/);
    expect(reviewRequestRefusal({ code: "22023", hint: "no_criteria" })).toMatch(/criteri/);
    expect(reviewRequestRefusal({ code: "22023", hint: "code_findings" })).toMatch(/compliance check/);
    expect(reviewRequestRefusal({ code: "40001" })).toMatch(/changed while/);
  });
  it("leaves any other error to the house words", () => {
    expect(reviewRequestRefusal({ code: "GR044" })).toBeNull();
    expect(reviewRequestRefusal({})).toBeNull();
  });
});
