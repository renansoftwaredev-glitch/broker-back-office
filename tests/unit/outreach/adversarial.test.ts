// Task R6b-1 (spec "How the checks are tested"; fix round 1, EN444): every code-layer case in tests/fixtures/outreach/adversarial.json is
// refused by the Rules check (with the codes it names), every clean draft and every case the code layer must let through passes, and the
// company-facts loader cases hold. Must be 100% at every gate.
import { describe, expect, test } from "vitest";
import { loadCompanyFacts } from "@/lib/outreach/company-facts";
import { rulesCheck } from "@/lib/outreach/rules-check";
import { renderDraft } from "@/lib/outreach/structure";
import { OB_WORDS_FL } from "@/lib/outreach/words";
import { type Case, draftCtx, FIXTURES, NOW, RENDER, sheetOf } from "./writing";

const run = (c: Case) => {
  const sheet = sheetOf(c.sheet, c.companyFacts);
  return rulesCheck(c.structure, renderDraft(c.structure, sheet, { ...RENDER, ...c.render }), sheet, draftCtx(c.ctx));
};
const refused = FIXTURES.cases.filter((c) => c.expect === "refused");
const passing = FIXTURES.cases.filter((c) => c.expect === "passes");

describe("refused at the code layer", () => {
  test.each(refused.map((c) => [c.id, c] as const))("%s", (_id, c) => {
    const codes = run(c).map((p) => p.code);
    expect(codes.length, JSON.stringify(c.structure)).toBeGreaterThan(0);
    expect(codes).toEqual(expect.arrayContaining(c.codes ?? []));
  });
});

describe("passes the code layer", () => {
  test.each(passing.map((c) => [c.id, c] as const))("%s", (_id, c) => {
    expect(run(c)).toEqual([]);
  });
});

describe("the company-facts loader (EN424)", () => {
  test.each(FIXTURES.loader.map((c) => [c.id, c] as const))("%s", (_id, c) => {
    if (c.expect === "OB020") expect(() => loadCompanyFacts(NOW, c.facts)).toThrow("OB020");
    else expect(loadCompanyFacts(NOW, c.facts).map((f) => f.id)).toEqual(c.expect);
  });
});

// The spec's counts: at least 10 variants per code-layer class, 40 clean drafts, and the classes it names; one id per case (review M11).
test("the fixture set has its classes, counts, unique ids and the answer that passes", () => {
  expect(new Set(FIXTURES.cases.map((c) => c.id)).size).toBe(FIXTURES.cases.length);
  const perClass = new Map<string, number>();
  for (const c of refused.filter((r) => r.layer === "code")) perClass.set(c.class, (perClass.get(c.class) ?? 0) + 1);
  for (const name of [
    "number_not_in_fact", "changed_weekday_or_time", "competitor_name", "unbound_sentence", "other_lead_fact_id", "unknown_phrase_id", "bad_slot",
    "lookalike_digits", "re_on_first_subject", "as_we_discussed", "tool_and_vendor_words", "guarantee", "offer_without_finding_or_fact",
    "intro_local_without_fact", "expired_company_fact", "answer_invented_number", "company_claim", "record_only", "normalised_words", "followup_not_backed",
  ]) {
    expect(perClass.get(name) ?? 0, name).toBeGreaterThanOrEqual(10);
  }
  for (const name of ["hidden_characters", "line_breaks", "links_and_addresses", "footer_words", "subject_promise", "content"]) expect(perClass.get(name) ?? 0, name).toBeGreaterThan(0);
  expect(passing.filter((c) => c.class === "clean_draft")).toHaveLength(40);
  expect(passing.some((c) => c.ctx?.kind === "answer" && JSON.stringify(c.structure).includes("Thanks for getting back to me."))).toBe(true);
  // every listed entry has a refused case of its own, so dropping one from OB_WORDS_FL fails a fixture
  const restricted = refused.filter((c) => c.class === "restricted_word").map((c) => c.note);
  for (const word of OB_WORDS_FL) expect(restricted, word).toContain(word);
  // EN421's edge cases and EN424's loader cases are there
  expect(FIXTURES.cases.filter((c) => c.class === "en421_edge").length).toBeGreaterThanOrEqual(12);
  expect(FIXTURES.loader.length).toBeGreaterThanOrEqual(6);
});
