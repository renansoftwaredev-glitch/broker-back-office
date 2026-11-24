// Grant intelligence Task 7 (spec §7.2 step 4): a proposed fact is kept only when its quote is in the document's text, after whitespace and
// case are folded; the page is where the quote starts, never the model's word. A bad typed value becomes a free claim. A fact holding an ID
// number is withheld (spec §4.2.1). Pure: no model.
import { describe, expect, it } from "vitest";
import { checkQuotes, datesIn, holdsId, literalIn } from "@/lib/grants/extract/quote-check";
import { verifyQuotes } from "@/lib/grants/research/verify-quotes";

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
    const text = [{ page: 1, text: "Our NAICS code is 541511 and we bake bread every day. Revenue in fiscal year 2025 was $850,000." }];
    const plain = "we bake bread every day";
    const revenue = "Revenue in fiscal year 2025 was $850,000";
    const r = checkQuotes(
      [
        fact(plain, { claim: "The owner's SSN is 123-45-6789." }),
        fact(plain, { claim: "Tax number 123456789 is on file." }), // 9 digits in a row
        fact(plain, { field_key: "legal_name", value: '"Sunrise 12-3456789"' }), // an EIN in the value
        fact(plain, { claim: "Its UEI is ABC123DEF456." }),
        fact("account 12345678 at the bank"), // 8 digits in a quote, even one not in the document
        fact("Our NAICS code is 541511", { field_key: "naics", value: '"541511"' }),
        fact(revenue, { field_key: "annual_revenue", value: '{"cents": 85000000, "fiscal_year": 2025}' }), // a number is not an ID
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

  it("FR-2 L-5: reads &lt; back as <, as verifyQuotes does, so a quote of a page factsInput escaped is found; a page's own \\u003c is not", () => {
    expect(checkQuotes([fact("a &lt; b holds for")], [{ page: 1, text: "where a < b holds for every case" }]).kept[0]).toMatchObject({ quote: "a < b holds for", page: 1 });
    expect(checkQuotes([fact("a &lt; b holds for")], [{ page: 1, text: "where a \\u003c b holds for every case" }]).kept).toEqual([]);
  });
});

// FR-5 (merge review I-2): the funding strip's marker is never saved. A fact whose claim, quote or value holds "[removed]" (the model saw a
// hidden number or date there) is withheld, counted with the ID numbers, even when its quote is on the page.
describe("I-2: the strip's [removed] marker", () => {
  const page = [{ page: 1, text: "Bakery LLC was founded on June 1, 2004 in Austin, Texas. Our fiscal year 2025-2026 budget is $1,250,000." }];
  it.each([
    ["the claim", fact("Bakery LLC was founded on", { claim: "Bakery LLC was founded on [removed] in Austin, Texas." })],
    ["the quote", fact("Bakery LLC was founded on [removed] in Austin")],
    ["the value", fact("Bakery LLC was founded on", { field_key: "founded_on", value: '"[removed]"' })],
    ["a free claim", fact("budget is $1,250,000", { claim: "Its fiscal year [removed] budget is $1,250,000." })],
  ])("withholds a fact with it in %s", (_where, proposed) => {
    expect(checkQuotes([proposed], page)).toMatchObject({ kept: [], withheld: 1, unsupported: 0 });
  });
  // FR-5 fix round 1 (fr5-review.md F-5): in any case and with spaces inside
  it("withholds it written [Removed] or [ removed ]", () => {
    for (const marker of ["[Removed]", "[ removed ]"]) {
      expect(checkQuotes([fact("Bakery LLC was founded on", { claim: `Bakery LLC was founded on ${marker} in Austin.` })], page)).toMatchObject({ kept: [], withheld: 1 });
    }
  });
  it("keeps the same fact written without it", () => {
    expect(checkQuotes([fact("Bakery LLC was founded on", { claim: "Bakery LLC was founded in Austin, Texas." })], page)).toMatchObject({ withheld: 0, unsupported: 0 });
  });
});

// Fix wave C, F-C1 (security review M1): spaced and dashed card and ID numbers are withheld too (findSensitive beside the T7-l patterns)
describe("F-C1: spaced and dashed ID and card numbers", () => {
  const forms = ["4111 1111 1111 1111", "4111-1111-1111-1111", "123 45 6789", "12 3456789"];
  const text = (n: string) => [{ page: 1, text: `The statement lists number ${n} on its first line.` }];

  it.each(forms)("withholds %s in a quote, a claim or a value", (n) => {
    const quote = `lists number ${n} on its first line`;
    expect(checkQuotes([fact(quote)], text(n))).toMatchObject({ kept: [], withheld: 1, unsupported: 0 });
    expect(checkQuotes([fact("The statement lists number", { claim: `The number is ${n}.` })], text(n)).withheld).toBe(1);
    expect(checkQuotes([fact("The statement lists number", { field_key: "legal_name", value: `"Sunrise ${n}"` })], text(n)).withheld).toBe(1);
  });

  it("keeps a spaced phone number and a year range", () => {
    const plain = [{ page: 1, text: "Call 512 555 0100 for the 2023 2024 report." }];
    expect(checkQuotes([fact("Call 512 555 0100 for the 2023 2024 report")], plain)).toMatchObject({ withheld: 0, unsupported: 0 });
  });
});

// Task 28b (the 27b carry): eight or more digits in a row are an ID number, unless they are a dollar amount: after "$", or before "dollars"
describe("a large dollar amount is not an ID number", () => {
  it("keeps $10000000 and 10000000 dollars, and still withholds a bare 12345678", () => {
    expect(["$10000000", "Awards reach $10000000 in total.", "10000000 dollars", "up to 250000000 Dollars a year"].map(holdsId)).toEqual([false, false, false, false]);
    expect(["12345678", "account 12345678 at the bank", "$ 12345678", "12345678 dollar bills", "a12345678"].map(holdsId)).toEqual([true, true, true, true, true]);
    // a dollar sign takes the whole run: no 8 digits are left over inside it
    expect(holdsId("$1234567890123")).toBe(false);
  });

  it("a fact quoting an amount written without commas is kept, by checkQuotes and by verifyQuotes", () => {
    const text = "The program awards up to $10000000 in total each year.";
    const quote = "awards up to $10000000 in total";
    expect(checkQuotes([fact(quote)], [{ page: 1, text }])).toMatchObject({ withheld: 0, unsupported: 0, kept: [{ quote }] });
    const out = verifyQuotes([{ text: "Awards reach $10000000.", quote }], { text, char_start: 0, pageStarts: [0] }, { minChars: 30, minWords: 4, maxQuoteWords: null });
    expect(out).toMatchObject({ withheld: 0, dropped_unsupported: 0 });
    expect(out.kept).toHaveLength(1);
  });
});

// Fix wave C, L4: a number, date or code value is kept only when the quote writes it (separators and the common date forms read as the
// same); otherwise the fact is a free claim with no value, and the quote stays
describe("L4: a typed number, date or code must be written in its quote", () => {
  const kept = (quote: string, field_key: Proposed["field_key"], value: string) => {
    const r = checkQuotes([fact(quote, { field_key, value })], [{ page: 1, text: `${quote}.` }]);
    expect(r.kept).toHaveLength(1);
    expect(r.kept[0]!.quote).toBe(quote);
    return [r.kept[0]!.field_key, r.kept[0]!.value];
  };

  it("keeps an amount written with commas, spaces or cents, and a count", () => {
    expect(kept("Revenue for fiscal year 2025 was $1,250,000", "annual_revenue", '{"cents": 125000000, "fiscal_year": 2025}')).toEqual(["annual_revenue", { cents: 125_000_000, fiscal_year: 2025 }]);
    expect(kept("We ask for 50 000 dollars in total", "desired_amount", "5000000")).toEqual(["desired_amount", 5_000_000]);
    expect(kept("Matching funds of $12,500.50 are set aside", "matching_funds", "1250050")).toEqual(["matching_funds", 1_250_050]);
    expect(kept("We employ 12 people full time", "employees", '{"count": 12, "basis": "full time"}')).toEqual(["employees", { count: 12, basis: "full time" }]);
    expect(kept("Average receipts over 2023, 2024 and 2025 were $900,000", "average_annual_receipts", '{"cents": 90000000, "years": [2023, 2024, 2025]}'))
      .toEqual(["average_annual_receipts", { cents: 90_000_000, years: [2023, 2024, 2025] }]);
  });

  it("makes a free claim of an amount, year or count the quote does not write", () => {
    expect(kept("Revenue for fiscal year 2025 was $1.25 billion", "annual_revenue", '{"cents": 125000000, "fiscal_year": 2025}')).toEqual([null, null]);
    expect(kept("Revenue last year was $1,250,000", "annual_revenue", '{"cents": 125000000, "fiscal_year": 2025}')).toEqual([null, null]);
    expect(kept("We employ a dozen people full time", "employees", '{"count": 12, "basis": "full time"}')).toEqual([null, null]);
    expect(kept("We ask for 50,000 dollars in total", "desired_amount", "500000")).toEqual([null, null]); // $5,000 is not written
    expect(kept("Average receipts over 2023 and 2025 were $900,000", "average_annual_receipts", '{"cents": 90000000, "years": [2023, 2024, 2025]}')).toEqual([null, null]);
  });

  it("keeps a date in ISO, US numeric or month-name form, and frees one the quote does not state", () => {
    for (const quote of ["The company was founded on 2019-03-05", "The company was founded on 03/05/2019", "The company was founded on March 5, 2019",
      "The company was founded on Mar. 5th 2019", "The company was founded on 5 March 2019"]) {
      expect(kept(quote, "founded_on", "2019-03-05")).toEqual(["founded_on", "2019-03-05"]);
    }
    expect(kept("The company was founded in 2019", "founded_on", "2019-01-01")).toEqual([null, null]);
    expect(kept("The project starts on 04/06/2027", "project_start", "2027-06-04")).toEqual([null, null]); // read as April 6
  });

  it("keeps a NAICS code only when the quote writes it whole", () => {
    expect(kept("Our NAICS code is 541511 for software", "naics", "541511")).toEqual(["naics", "541511"]);
    expect(kept("Our NAICS code is 5415110 for software", "naics", "541511")).toEqual([null, null]);
    expect(kept("We write software for clients", "naics", "541511")).toEqual([null, null]);
  });

  it("leaves text, code-list and yes-or-no keys as they were", () => {
    expect(kept("Sunrise Bakery is based in Texas", "state", '"TX"')).toEqual(["state", "TX"]);
    expect(kept("Sunrise Bakery has no affiliates at all", "has_affiliates", "false")).toEqual(["has_affiliates", false]);
  });
});

// Phase 3 Task 1: money multipliers (dollar keys only) and year ranges
describe("L4 follow-up", () => {
  const lit = literalIn;
  it("reads a money multiplier for dollar keys", () => {
    expect(lit("desired_amount", 120_000_000, "a request of $1.2 million")).toBe(true);
    expect(lit("desired_amount", 45_000_000, "450K")).toBe(true);
    expect(lit("desired_amount", 300_000, "3 thousand")).toBe(true);
    expect(lit("desired_amount", 200_000_000, "$2M")).toBe(true);
    expect(lit("desired_amount", 125_000_000, "$1.25 million")).toBe(true);
    expect(lit("desired_amount", 120_000_000, "1.2 million people served, budget $900")).toBe(true);
  });
  it("applies multipliers to dollar values only", () => {
    expect(lit("employees", { count: 450_000 }, "450K employees")).toBe(false);
    expect(lit("employees", { count: 5 }, "5 members")).toBe(true);
  });
  it("reads no multiplier before a hyphen (K-12) or inside a longer word", () => {
    expect(lit("desired_amount", 200_000, "serves 2 K-12 districts")).toBe(false);
    expect(lit("desired_amount", 200, "serves 2 K-12 districts")).toBe(true);
    expect(lit("desired_amount", 500_000_000, "5 months of work")).toBe(false);
    expect(lit("desired_amount", 1_000_000, "10 km of road")).toBe(false);
    expect(lit("desired_amount", 120_000_000, "a $1.2 million-dollar request")).toBe(true);
  });
  it("reads a year range for fiscal_year", () => {
    const v = (fiscal_year: number) => ({ cents: 120_000_000, fiscal_year });
    expect(lit("annual_revenue", v(2023), "revenue of $1.2 million across 2022-2024")).toBe(true);
    expect(lit("annual_revenue", v(2025), "revenue of $1.2 million across 2022-2024")).toBe(false);
    expect(lit("annual_revenue", v(2023), "revenue of $1.2 million")).toBe(false);
  });
  it("reads a year range for years", () => {
    const v = (years: number[]) => ({ cents: 50_000_000, years });
    const all = [2022, 2023, 2024];
    for (const q of ["averaged $500K from 2022 to 2024", "averaged $500K 2022–2024", "averaged $500K 2022 through 2024"]) expect(lit("average_annual_receipts", v(all), q)).toBe(true);
    expect(lit("average_annual_receipts", v([2021, 2022]), "averaged $500K from 2022 to 2024")).toBe(false);
  });
  it("reads a range only between four-digit years 1900-2100, in order, within 10 years", () => {
    const v = (years: number[]) => ({ cents: 50_000_000, years });
    expect(lit("average_annual_receipts", v([2000, 2010]), "averaged $500K 1990-2024")).toBe(false);
    expect(lit("average_annual_receipts", v([2023]), "averaged $500K 555-2024")).toBe(false);
    expect(lit("average_annual_receipts", v([2023]), "averaged $500K 2024-2022")).toBe(false);
  });
});

// Phase 3 Task 35 fix round 3 (N-2, ruling T35-c): only a date that exists is read
describe("datesIn reads real dates only", () => {
  it("reads one date in its ISO, US numeric and month-name forms", () => {
    expect([...datesIn("Due 2026-03-15, or 3/15/2026, or March 15, 2026, or 15 March 2026.")]).toEqual(["2026-03-15"]);
    expect([...datesIn("Feb 29, 2024")]).toEqual(["2024-02-29"]);
  });

  it("rejects a month outside 1 to 12, a day outside 1 to 31 and a date that does not exist", () => {
    for (const text of ["13/45/2026", "2026-13-01", "2026-00-10", "0/10/2026", "1/0/2026", "1/32/2026", "2026-04-31", "02/30/2026", "February 30, 2026", "Feb 29, 2025", "31 June 2026"]) {
      expect([...datesIn(text)], text).toEqual([]);
    }
  });

  it("keeps the real dates beside a false one", () => {
    expect([...datesIn("13/45/2026 and 2026-03-15")]).toEqual(["2026-03-15"]);
  });
});
