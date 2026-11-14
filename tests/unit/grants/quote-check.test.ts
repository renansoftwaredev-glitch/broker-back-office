// Grant intelligence Task 7 (spec §7.2 step 4): a proposed fact is kept only when its quote is in the document's text, after whitespace and
// case are folded; the page is where the quote starts, never the model's word. A bad typed value becomes a free claim. Pure: no model.
import { describe, expect, it } from "vitest";
import { checkQuotes } from "@/lib/grants/extract/quote-check";

type Proposed = Parameters<typeof checkQuotes>[0][number];
const fact = (quote: string, over: Partial<Proposed> = {}): Proposed => ({ field_key: null, claim: "A claim.", value: null, quote, confidence: 0.9, ...over });
const pages = [
  { page: 1, text: "Sunrise Bakery LLC bakes bread in Austin." },
  { page: 2, text: "We employ 12 people." },
];

describe("checkQuotes", () => {
  it("keeps a quote found after whitespace and case folding and takes the page from where it was found", () => {
    const r = checkQuotes([fact("Founded in 2019")], [{ page: 1, text: "intro" }, { page: 2, text: "We were\n FOUNDED in   2019." }]);
    expect(r.kept[0]!.page).toBe(2);
    expect(r.unsupported).toBe(0);
  });

  it("drops an invented quote", () => expect(checkQuotes([fact("Revenue of $9M")], pages).unsupported).toBe(1));

  it("finds a quote split across pages 1 and 2 and records page 1, where it starts", () => {
    const split = [{ page: 1, text: "Our team of bakers was" }, { page: 2, text: "founded in 2019 in Austin." }];
    const r = checkQuotes([fact("bakers was founded in 2019")], split);
    expect([r.kept.map((k) => k.page), r.unsupported]).toEqual([[1], 0]);
    // an empty page between them folds away too
    expect(checkQuotes([fact("was founded")], [split[0]!, { page: 2, text: "  \n" }, { page: 3, text: split[1]!.text }]).kept[0]!.page).toBe(1);
  });

  it("turns a bad typed value into a free claim", () => {
    const r = checkQuotes([fact("We employ 12 people.", { field_key: "employees", value: "many" })], pages);
    expect(r.kept).toEqual([{ field_key: null, claim: "A claim.", value: null, quote: "We employ 12 people.", page: 2, confidence: 0.9 }]);
  });

  it("keeps a typed value written as JSON, or a plain string for a text key, checked by its key's schema", () => {
    const r = checkQuotes(
      [
        fact("employ 12 people", { field_key: "employees", value: '{"count": 12, "basis": "stated in the plan"}' }),
        fact("bakes bread", { field_key: "activities", value: "Bakes bread" }),
        fact("bakes bread", { field_key: "state", value: '"TX"' }),
        fact("bakes bread", { field_key: "state", value: null }),
      ],
      pages,
    );
    expect(r.kept.map((k) => [k.field_key, k.value])).toEqual([
      ["employees", { count: 12, basis: "stated in the plan" }],
      ["activities", "Bakes bread"],
      ["state", "TX"],
      [null, null], // a key with no value is a free claim
    ]);
  });

  it("drops a blank quote and a claim or quote too long to store; keeps the confidence between 0 and 1", () => {
    const long = "a".repeat(2_001);
    const r = checkQuotes(
      [fact("   "), fact("bakes", { claim: "x".repeat(1_001) }), fact("bakes", { claim: "  " }), fact(long), fact(" bakes ", { confidence: 3 }), fact("bakes", { confidence: -1 })],
      [...pages, { page: 3, text: long }],
    );
    expect([r.unsupported, r.kept.map((k) => [k.quote, k.confidence])]).toEqual([4, [["bakes", 1], ["bakes", 0]]]);
  });

  it("reads a quote that came back with the step's escaped <", () => {
    expect(checkQuotes([fact("a \\u003c b")], [{ page: 1, text: "where a < b holds" }]).kept[0]).toMatchObject({ quote: "a < b", page: 1 });
  });
});
