import { describe, expect, it } from "vitest";
import { checkedItems, type ExtractOutput, placed, sectionResult, supportKey } from "@/lib/grants/jobs/extract-section";

// Phase 3 Task 23 (spec §6.1 S4 and S5, §8): what one section's model answers keep. checkedItems is the code check after the extract call
// (verifyQuotes, then the value: ruling T20 carry, numbers in a value must be in its quote; T19-b M-5, no ID number stored from a value);
// sectionResult joins the extract output with the support check, where a decision-gating item stays only on a "yes".
const SECTION =
  "Section D. Application Contents The project narrative must not exceed 12 pages in total. Applicants must have fewer than 500 employees " +
  "at the time of application. The largest award is $50,000 for each project period. Applicants must submit a letter from the county board.";
const item = (part: string, text: string, quote: string, value: unknown = null) => ({ part, text, quote, value_json: value === null ? null : JSON.stringify(value) }) as never;

describe("checkedItems", () => {
  it("drops an item whose quote is not in the section and counts it", () => {
    const out = checkedItems([item("restriction", "Applicants must be located in a rural county.", "Applicants must be located in a rural county of the United States.")], SECTION, null);
    expect(out).toMatchObject({ items: [], dropped_unsupported: 1, withheld: 0, values_cleared: 0 });
  });

  // Task 28b (the 27a carry): what the checks dropped or withheld, counted by part, so the profile can tell "could not confirm" from "publishes no"
  it("counts the items it drops or withholds by part, and sectionResult passes the counts on", () => {
    const out = checkedItems(
      [
        item("criterion", "Merit review is scored out of 40 points.", "Merit review is scored out of 40 points by a panel."), // not in the section
        item("criterion", "The narrative is scored.", "The project narrative must not exceed 99 pages in total."), // not in the section
        item("submission_rule", "Send the EIN letter.", "Applicants must submit a letter from the county board.", { kind: "attachment", number: null, unit: null, name: "EIN 12-3456789 letter", doc_kind: null }),
        item("submission_rule", "The project narrative must not exceed 12 pages in total.", "The project narrative must not exceed 12 pages in total."),
      ],
      SECTION,
      null,
    );
    expect(out).toMatchObject({ dropped_unsupported: 2, withheld: 1, dropped_parts: { criterion: 2, submission_rule: 1 } });
    expect(sectionResult(placed(out, { id: 5, char_start: 0 }, [0]), null).dropped_parts).toEqual({ criterion: 2, submission_rule: 1 });
    expect(checkedItems([], SECTION, null).dropped_parts).toEqual({});
  });

  it("keeps an item with offsets in the section's own text, and its quote in the section's words", () => {
    const quote = "applicants must SUBMIT a letter from the county board.";
    const out = checkedItems([item("application_instruction", "Applicants must submit a letter from the county board.", quote)], SECTION, null);
    const at = SECTION.indexOf("Applicants must submit");
    expect(out.items).toEqual([{ part: "application_instruction", text: "Applicants must submit a letter from the county board.", quote: SECTION.slice(at, at + quote.length), value: null, start: at, end: at + quote.length, occurrences: 1 }]);
  });

  it("a value number the quote does not write leaves value null for a person, keeps text and quote, and is counted (page limit 15 against 12 pages)", () => {
    const quote = "The project narrative must not exceed 12 pages in total.";
    const out = checkedItems([item("submission_rule", "The project narrative must not exceed 12 pages in total.", quote, { kind: "page_limit", number: 15, unit: "pages", name: "project narrative", doc_kind: null })], SECTION, null);
    expect(out.values_cleared).toBe(1);
    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toMatchObject({ text: "The project narrative must not exceed 12 pages in total.", quote, value: null });
  });

  it("keeps a value whose numbers the quote writes: digits, cents written as dollars, and 'fewer than 500' written as 499", () => {
    const out = checkedItems(
      [
        item("submission_rule", "The project narrative must not exceed 12 pages in total.", "The project narrative must not exceed 12 pages in total.", { kind: "page_limit", number: 12, unit: "pages", name: null, doc_kind: null }),
        item("budget_rule", "The largest award is $50,000 for each project period.", "The largest award is $50,000 for each project period.", { kind: "award_ceiling", amount_cents: 5_000_000, pct: null }),
        item("eligibility", "Applicants must have fewer than 500 employees at the time of application.", "Applicants must have fewer than 500 employees at the time of application.", { kind: "max_employees", rule: { max: 499 } }),
      ],
      SECTION,
      null,
    );
    expect(out.values_cleared).toBe(0);
    expect(out.items.map((i) => i.value)).toEqual([
      { kind: "page_limit", number: 12, unit: "pages", name: null, doc_kind: null },
      { kind: "award_ceiling", amount_cents: 5_000_000, pct: null },
      { kind: "max_employees", rule: { max: 499 } },
    ]);
  });

  it("an amount the quote does not write is cleared ($60,000 against $50,000)", () => {
    const out = checkedItems([item("budget_rule", "The largest award is $50,000 for each project period.", "The largest award is $50,000 for each project period.", { kind: "award_ceiling", amount_cents: 6_000_000, pct: null })], SECTION, null);
    expect(out).toMatchObject({ values_cleared: 1, items: [{ value: null }] });
  });

  it("withholds an item whose value holds an ID number, as one whose quote holds one, and counts it", () => {
    const out = checkedItems([item("submission_rule", "Applicants must submit a letter from the county board.", "Applicants must submit a letter from the county board.", { kind: "attachment", number: null, unit: null, name: "EIN 12-3456789 letter", doc_kind: null })], SECTION, null);
    expect(out).toMatchObject({ items: [], withheld: 1, dropped_unsupported: 0 });
  });

  // fix round 1, I-3: a value's digit strings are numbers the quote must write, as its number leaves are
  it("a NAICS prefix the quote does not write clears the value; one it writes is kept", () => {
    const quote = "Applicants must operate under NAICS code 336411 in the aircraft industry.";
    const naics = (prefixes: string[]) => item("eligibility", quote, quote, { kind: "naics", rule: { prefixes } });
    expect(checkedItems([naics(["3364"])], `Section C. Eligibility ${quote}`, null)).toMatchObject({ values_cleared: 1, items: [{ value: null }] });
    expect(checkedItems([naics(["336411"])], `Section C. Eligibility ${quote}`, null)).toMatchObject({ values_cleared: 0, items: [{ value: { kind: "naics", rule: { prefixes: ["336411"] } } }] });
  });

  it("digits inside a value's words count too (a form number), and applicant codes, the prompt's code table, are left out", () => {
    const form = "Applicants must submit Form 425 with the application package.";
    const attachment = (name: string) => item("submission_rule", form, form, { kind: "attachment", number: null, unit: null, name, doc_kind: null });
    expect(checkedItems([attachment("Form 424")], `Section D. Contents ${form}`, null).values_cleared).toBe(1);
    expect(checkedItems([attachment("Form 425")], `Section D. Contents ${form}`, null).values_cleared).toBe(0);
    const who = "Counties, cities and tribes may apply.";
    const out = checkedItems([item("eligibility", who, who, { kind: "applicant_type", rule: { codes: ["01", "02", "07"] } })], `Section C. Eligibility ${who}`, null);
    expect(out).toMatchObject({ values_cleared: 0, items: [{ value: { kind: "applicant_type", rule: { codes: ["01", "02", "07"] } } }] });
  });

  it("drops a quote over the source's word limit", () => {
    const out = checkedItems([item("submission_rule", "The project narrative must not exceed 12 pages in total.", "The project narrative must not exceed 12 pages in total.")], SECTION, 5);
    expect(out.dropped_unsupported).toBe(1);
  });
});

describe("placed", () => {
  it("puts a cached answer on a section: its id, offsets in the version's text and the page they start on", () => {
    const cached = checkedItems([item("restriction", "Applicants must submit a letter from the county board.", "Applicants must submit a letter from the county board.")], SECTION, null);
    const out = placed(cached, { id: 41, char_start: 1_000 }, [0, 900, 1_150]);
    const at = SECTION.indexOf("Applicants must submit");
    expect(out.items).toEqual([expect.objectContaining({ section_id: 41, char_start: 1_000 + at, char_end: 1_000 + at + "Applicants must submit a letter from the county board.".length, page: 3, occurrences: 1 })]);
    expect(out.items[0]).not.toHaveProperty("start");
  });
});

// fix round 1, I-4: support answers are numbered by the claim's place in the extract answer, so the key holds those places
describe("supportKey", () => {
  const ctx = { origin: "live" as const };
  const s = { section_hash: "h" };
  const a = { index: 0, text: "Counties may apply.", quote: "Counties, cities and tribes may apply." };
  const b = { index: 1, text: "Individuals may not apply.", quote: "Individuals may not apply." };
  it("is the same for the same claims at the same places, and another when the same claims sit at other places", () => {
    expect(supportKey(ctx, s, [a, b])).toBe(supportKey(ctx, s, [a, b]));
    expect(supportKey(ctx, s, [{ ...b, index: 0 }, { ...a, index: 1 }])).not.toBe(supportKey(ctx, s, [a, b]));
    expect(supportKey(ctx, s, [a, { ...b, index: 2 }])).not.toBe(supportKey(ctx, s, [a, b])); // a non-gating item put before b
  });
});

describe("sectionResult", () => {
  const base = { section_id: 7, char_start: 0, char_end: 40, page: 1, occurrences: 1 };
  const extract: ExtractOutput = {
    items: [
      { ...base, part: "eligibility", text: "Counties may apply.", quote: "Counties, cities and tribes may apply.", value: null },
      { ...base, part: "program_purpose", text: "The program funds water systems.", quote: "The program funds rural water systems.", value: null },
      { ...base, part: "criterion", text: "Merit is scored.", quote: "Merit is scored out of 40 points.", value: null },
      { ...base, part: "submission_rule", text: "Ten pages at most.", quote: "The narrative is ten pages at most.", value: null },
    ],
    dropped_unsupported: 2,
    withheld: 1,
    values_cleared: 0,
  };

  it("a gating item answered yes is kept as code_model, a non-gating item as code; no and unclear leave kept and are listed for staff", () => {
    const out = sectionResult(extract, { answers: [{ index: 0, answer: "yes" }, { index: 2, answer: "unclear" }, { index: 3, answer: "no" }] });
    expect(out.kept.map((i) => [i.part, i.support])).toEqual([["eligibility", "code_model"], ["program_purpose", "code"]]);
    expect(out.unclear).toEqual([
      { part: "criterion", text: "Merit is scored.", quote: "Merit is scored out of 40 points.", section_id: 7, answer: "unclear" },
      { part: "submission_rule", text: "Ten pages at most.", quote: "The narrative is ten pages at most.", section_id: 7, answer: "no" },
    ]);
    expect(out).toMatchObject({ dropped_unsupported: 2, dropped_unclear: 2, withheld: 1, values_cleared: 0 });
  });

  it("with no support output, nothing gating is kept: every gating item is listed as unclear", () => {
    const out = sectionResult(extract, null);
    expect(out.kept.map((i) => i.part)).toEqual(["program_purpose"]);
    expect(out.unclear.map((i) => [i.part, i.answer])).toEqual([["eligibility", "unclear"], ["criterion", "unclear"], ["submission_rule", "unclear"]]);
    expect(out.dropped_unclear).toBe(3);
  });

  it("a gating item with no answer of its own is unclear, and an answer for another index changes nothing", () => {
    const out = sectionResult(extract, { answers: [{ index: 1, answer: "yes" }, { index: 0, answer: "yes" }] });
    expect(out.kept.map((i) => [i.part, i.support])).toEqual([["eligibility", "code_model"], ["program_purpose", "code"]]);
    expect(out.unclear.map((i) => i.part)).toEqual(["criterion", "submission_rule"]);
  });
});
