// Grant intelligence Task 7 (spec §7.2 step 4): a proposed fact is kept only when its quote is in the document's text, after whitespace and
// case are folded; the page is where the quote starts, never the model's word. A bad typed value becomes a free claim. A fact holding an ID
// number is withheld (spec §4.2.1). Pure: no model.
import { describe, expect, it } from "vitest";
import { checkQuotes } from "@/lib/grants/extract/quote-check";

type Proposed = Parameters<typeof checkQuotes>[0][number];
const fact = (quote: string, over: Partial<Proposed> = {}): Proposed => ({ field_key: null, claim: "A claim.", value: null, quote, confidence: 0.9, ...over });
const pages = [
  { page: 1, text: "Sunrise Bakery LLC bakes bread in Austin." },
  { page: 2, text: "We employ 12 people." },
];
const BAKES = "bakes bread in Austin";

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
    expect(checkQuotes([fact("bakers was founded")], [split[0]!, { page: 2, text: "  \n" }, { page: 3, text: split[1]!.text }]).kept[0]!.page).toBe(1);
  });

  it("a quote under 12 characters or of one word backs nothing (T7-k)", () => {
    const text = [{ page: 1, text: "Sunrise Bakery LLC bakes bread daily. See Sunrisebakeryllcdotcom." }];
    const r = checkQuotes([fact("bakes bread"), fact("Sunrisebakeryllcdotcom"), fact("bakes   BREAD daily")], text);
    expect([r.kept.map((k) => k.quote), r.unsupported]).toEqual([["bakes   BREAD daily"], 2]);
  });

  it("turns a bad typed value into a free claim", () => {
    const r = checkQuotes([fact("We employ 12 people.", { field_key: "employees", value: "many" })], pages);
    expect(r.kept).toEqual([{ field_key: null, claim: "A claim.", value: null, quote: "We employ 12 people.", page: 2, confidence: 0.9 }]);
  });

  it("keeps a typed value written as JSON, or a plain string for a text key, checked by its key's schema", () => {
    const r = checkQuotes(
      [
        fact("employ 12 people", { field_key: "employees", value: '{"count": 12, "basis": "stated in the plan"}' }),
        fact(BAKES, { field_key: "activities", value: "Bakes bread" }),
        fact(BAKES, { field_key: "state", value: '"TX"' }),
        fact(BAKES, { field_key: "state", value: null }),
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

  it("keeps an all-digit code sent as bare JSON text as the string its key takes (T7-n)", () => {
    const r = checkQuotes([fact("Our NAICS code is 541511", { field_key: "naics", value: "541511" })], [{ page: 1, text: "Our NAICS code is 541511." }]);
    expect(r.kept.map((k) => [k.field_key, k.value])).toEqual([["naics", "541511"]]);
  });

  it("a value the facts table would refuse makes a free claim, and a claim or quote it cannot store backs nothing (T7-n)", () => {
    const text = [{ page: 1, text: "Sunrise Bakery LLC bakes bread in Austin. Line\u0000 two of the plan." }];
    const r = checkQuotes(
      [
        fact(BAKES, { field_key: "has_affiliates", value: "null" }), // JSON null for a typed key
        fact(BAKES, { field_key: "activities", value: "Bakes\u0000 bread" }), // jsonb takes no NUL
        fact("Line\u0000 two of the plan"),
        fact(BAKES, { claim: "Bakes\u0000 bread." }),
      ],
      text,
    );
    expect([r.kept.map((k) => [k.field_key, k.value]), r.unsupported]).toEqual([[[null, null], [null, null]], 2]);
  });

  it("withholds a fact whose claim, value or quote holds an ID number, counted apart, and keeps a NAICS code and an amount (T7-l)", () => {
    const text = [{ page: 1, text: "Our NAICS code is 541511 and we bake bread every day." }];
    const plain = "we bake bread every day";
    const r = checkQuotes(
      [
        fact(plain, { claim: "The owner's SSN is 123-45-6789." }),
        fact(plain, { claim: "Tax number 123456789 is on file." }), // 9 digits in a row
        fact(plain, { field_key: "legal_name", value: '"Sunrise 12-3456789"' }), // an EIN in the value
        fact(plain, { claim: "Its UEI is ABC123DEF456." }),
        fact("account 12345678 at the bank"), // 8 digits in a quote, even one not in the document
        fact("Our NAICS code is 541511", { field_key: "naics", value: '"541511"' }),
        fact(plain, { field_key: "annual_revenue", value: '{"cents": 85000000, "fiscal_year": 2025}' }), // a number is not an ID
        fact(plain, { claim: "Ships to 12 states in 2025." }),
      ],
      text,
    );
    expect([r.withheld, r.unsupported]).toEqual([5, 0]);
    expect(r.kept.map((k) => [k.field_key, k.value])).toEqual([["naics", "541511"], ["annual_revenue", { cents: 85_000_000, fiscal_year: 2025 }], [null, null]]);
    // lower-case or 11 characters is no UEI; dashes elsewhere are no SSN or EIN
    expect(checkQuotes([fact(plain, { claim: "Codes abc123def456 and ABC123DEF45 and 1-23-4567." })], text).withheld).toBe(0);
  });

  it("drops a blank quote and a claim or quote too long to store; keeps the confidence between 0 and 1", () => {
    const long = "a ".repeat(1_001);
    const r = checkQuotes(
      [fact("   "), fact(BAKES, { claim: "x".repeat(1_001) }), fact(BAKES, { claim: "  " }), fact(long), fact(` ${BAKES} `, { confidence: 3 }), fact(BAKES, { confidence: -1 })],
      [...pages, { page: 3, text: long }],
    );
    expect([r.unsupported, r.kept.map((k) => [k.quote, k.confidence])]).toEqual([4, [[BAKES, 1], [BAKES, 0]]]);
  });

  it("reads a quote that came back with the step's escaped <", () => {
    expect(checkQuotes([fact("a \\u003c b holds for")], [{ page: 1, text: "where a < b holds for every case" }]).kept[0]).toMatchObject({ quote: "a < b holds for", page: 1 });
  });
});
