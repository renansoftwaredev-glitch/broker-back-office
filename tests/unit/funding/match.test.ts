import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import { matchLenders, nextAfterDecline, type Criteria, type DealFacts, type LenderForMatch } from "@/lib/funding/match";
import { CLASS_LABELS, VAULT_CLASSES } from "@/lib/vault/files";

const criteria = (o: Partial<Criteria> = {}): Criteria => ({
  bankruptcy_rule: null, client_id: 1, created_at: "2026-10-09T00:00:00Z", required_items: [], entity_types: null, excluded_industries: null, excluded_states: null,
  hard_pull_when: null, id: 1, lender_id: 1, max_amount_cents: null, max_dti_bp: null, max_negative_days_90d: null, max_nsfs_90d: null,
  max_positions: null, max_term_months: null, min_amount_cents: null, min_annual_income_cents: null, min_annual_revenue_cents: null,
  min_avg_daily_balance_cents: null, min_avg_deposits_cents: null, min_monthly_revenue_cents: null, min_months: null, min_score: null,
  min_term_months: null, product: "Term loan", pull_type: null, required_documents: null, score_model: null, sources: {},
  updated_at: "2026-10-09T00:00:00Z", ...o,
});

// A file that passes everything a test below does not touch.
const deal = (o: Partial<DealFacts> = {}): DealFacts => ({
  product: "Term loan", amount_cents: 5_000_000, months_in_business: 24, monthly_revenue_cents: 2_000_000, avg_monthly_deposits_cents: 2_000_000,
  nsfs_90d: 0, negative_days_90d: 0, avg_daily_balance_cents: 1_000_000, positions: 0, entity_type: "LLC", state: "TX", industry: "Restaurants",
  open_bankruptcy: false, credit_range: "650-699", openSubmissionLenderIds: [], declinedLenderIds: [], ...o,
});

const lender = (id: number, name: string, o: Partial<LenderForMatch> = {}): LenderForMatch => ({
  id, name, status: "active", hasActiveAgreement: true, bans_double_funding: null, criteria: [criteria({ lender_id: id, min_months: 6 })], ...o,
});

// One active, signed lender with a single criteria row.
const one = (c: Partial<Criteria>, d: Partial<DealFacts> = {}) => matchLenders(deal(d), [lender(1, "Acme Capital", { criteria: [criteria(c)] })])[0]!;

// [name, criteria, deal, the words]
const CRITERIA: [string, Partial<Criteria>, Partial<DealFacts>, string][] = [
  ["months in business", { min_months: 12 }, { months_in_business: 7 }, "needs 12 months in business; this file has 7"],
  ["monthly revenue", { min_monthly_revenue_cents: 1_500_000 }, { monthly_revenue_cents: 900_000 }, "needs $15,000 a month in revenue; this file shows $9,000 a month"],
  ["annual revenue", { min_annual_revenue_cents: 24_000_000 }, { monthly_revenue_cents: 1_500_000 },
    "needs $240,000 a year in revenue; this file shows $180,000 a year ($15,000 a month)"],
  ["average deposits", { min_avg_deposits_cents: 1_500_000 }, { avg_monthly_deposits_cents: 900_000 }, "needs $15,000 average monthly deposits; this file has $9,000"],
  ["average daily balance", { min_avg_daily_balance_cents: 500_000 }, { avg_daily_balance_cents: 200_000 }, "needs an average daily balance of $5,000; this file has $2,000"],
  ["NSFs", { max_nsfs_90d: 3 }, { nsfs_90d: 5 }, "allows at most 3 NSFs in 90 days; this file has 5"],
  ["negative days", { max_negative_days_90d: 4 }, { negative_days_90d: 9 }, "allows at most 4 negative days in 90 days; this file has 9"],
  ["positions", { max_positions: 2 }, { positions: 3 }, "allows at most 2 positions; this file has 3"],
  ["entity type", { entity_types: ["LLC", "Corporation"] }, { entity_type: " sole proprietorship " }, "funds only LLC, Corporation; this file is sole proprietorship"],
  ["state", { excluded_states: ["CA", "NV"] }, { state: " nv " }, "does not fund in NV"],
  ["industry", { excluded_industries: ["Cannabis"] }, { industry: " cannabis" }, "does not fund the Cannabis industry"],
  ["bankruptcy", { bankruptcy_rule: "no_open" }, { open_bankruptcy: true }, "does not fund with an open bankruptcy"],
  ["amount, both ends", { min_amount_cents: 500_000, max_amount_cents: 25_000_000 }, { amount_cents: 30_000_000 }, "funds $5,000 to $250,000; this file asks for $300,000"],
  ["amount, too small", { min_amount_cents: 500_000, max_amount_cents: 25_000_000 }, { amount_cents: 100_000 }, "funds $5,000 to $250,000; this file asks for $1,000"],
  ["amount, minimum only", { min_amount_cents: 500_000 }, { amount_cents: 100_000 }, "funds $5,000 or more; this file asks for $1,000"],
  ["amount, maximum only", { max_amount_cents: 25_000_000 }, { amount_cents: 30_000_000 }, "funds up to $250,000; this file asks for $300,000"],
  ["score", { min_score: 600 }, { credit_range: "550-599" }, "needs a 600 score; the client states 550-599"],
];

test("needs 12 months in business; this file has 7", () => {
  expect(one({ min_months: 12 }, { months_in_business: 7 }).result).toEqual({ kind: "excluded", reason: "needs 12 months in business; this file has 7" });
});

test.each(CRITERIA)("%s excludes in words", (_name, c, d, reason) => {
  expect(one(c, d).result).toEqual({ kind: "excluded", reason });
});

test("each stated criterion that holds is listed as met", () => {
  const r = one({ min_months: 12, max_nsfs_90d: 3, excluded_states: ["NV"], bankruptcy_rule: "no_open", min_score: 600 }, { months_in_business: 12, nsfs_90d: 3 }).result;
  expect(r.kind).toBe("fits");
  expect(r.kind === "fits" && r.met).toHaveLength(5);
});

test("a criterion at exactly its limit holds", () => {
  expect(one({ min_months: 12, max_nsfs_90d: 3, min_amount_cents: 5_000_000, max_amount_cents: 5_000_000 }, { months_in_business: 12, nsfs_90d: 3 }).result.kind).toBe("fits");
});

test("the first failing criterion in order is the reason", () => {
  expect(one({ max_nsfs_90d: 3, min_months: 12 }, { months_in_business: 7, nsfs_90d: 5 }).result).toEqual({
    kind: "excluded", reason: "needs 12 months in business; this file has 7",
  });
});

test("an exclusion wins over a missing field", () => {
  expect(one({ min_months: 12, max_nsfs_90d: 3 }, { months_in_business: null, nsfs_90d: 5 }).result).toEqual({
    kind: "excluded", reason: "allows at most 3 NSFs in 90 days; this file has 5",
  });
});

test("unstated criteria are skipped, even when the deal field is empty", () => {
  const r = one({ min_months: 12 }, { state: null, industry: null, credit_range: null, entity_type: null, open_bankruptcy: null, amount_cents: null }).result;
  expect(r).toMatchObject({ kind: "fits" });
});

test("a criteria row that states nothing checkable is unknown, not a fit", () => {
  expect(one({}).result).toEqual({ kind: "unknown", missing: ["criteria for Term loan not entered"] });
  expect(one({ excluded_states: [], entity_types: [] }).result).toEqual({ kind: "unknown", missing: ["criteria for Term loan not entered"] });
});

test("excluded states and industries match without regard to case or spaces, and only whole entries", () => {
  expect(one({ excluded_states: [" tx "] }, { state: "TX" }).result.kind).toBe("excluded");
  expect(one({ excluded_industries: ["Cannabis"] }, { industry: "Cannabis supplies" }).result.kind).toBe("fits");
});

test("entity types match without regard to case or spaces", () => {
  expect(one({ entity_types: ["llc"] }, { entity_type: " LLC " }).result.kind).toBe("fits");
});

test("a state or industry that is not on the excluded list says so, no more", () => {
  const r = one({ excluded_states: ["NV"], excluded_industries: ["Cannabis"] }).result;
  expect(r).toEqual({ kind: "fits", met: ["TX is not on its excluded states", "Restaurants is not on its excluded industries"] });
});

test("a bankruptcy rule of allowed never excludes", () => {
  expect(one({ bankruptcy_rule: "allowed", min_months: 6 }, { open_bankruptcy: true }).result.kind).toBe("fits");
});

// [name, criteria, the deal field left empty, what the result names]
const MISSING: [string, Partial<Criteria>, Partial<DealFacts>, string][] = [
  ["months in business", { min_months: 12 }, { months_in_business: null }, "months in business"],
  ["monthly revenue", { min_monthly_revenue_cents: 1_500_000 }, { monthly_revenue_cents: null }, "monthly revenue"],
  ["annual revenue", { min_annual_revenue_cents: 24_000_000 }, { monthly_revenue_cents: null }, "monthly revenue"],
  ["average deposits", { min_avg_deposits_cents: 1_500_000 }, { avg_monthly_deposits_cents: null }, "average monthly deposits"],
  ["average daily balance", { min_avg_daily_balance_cents: 500_000 }, { avg_daily_balance_cents: null }, "average daily balance"],
  ["NSFs", { max_nsfs_90d: 3 }, { nsfs_90d: null }, "NSFs in 90 days"],
  ["negative days", { max_negative_days_90d: 4 }, { negative_days_90d: null }, "negative days in 90 days"],
  ["positions", { max_positions: 2 }, { positions: null }, "positions"],
  ["entity type", { entity_types: ["LLC"] }, { entity_type: null }, "entity type"],
  ["state", { excluded_states: ["NV"] }, { state: null }, "state"],
  ["industry", { excluded_industries: ["Cannabis"] }, { industry: " " }, "industry"],
  ["bankruptcy", { bankruptcy_rule: "no_open" }, { open_bankruptcy: null }, "open bankruptcy"],
  ["amount", { max_amount_cents: 25_000_000 }, { amount_cents: null }, "amount requested"],
  ["score", { min_score: 600 }, { credit_range: null }, "credit range"],
];

test.each(MISSING)("a missing deal field makes the lender unknown, naming the field: %s", (_name, c, d, field) => {
  expect(one(c, d).result).toEqual({ kind: "unknown", missing: [field] });
});

test("every missing field is named once", () => {
  expect(one({ min_monthly_revenue_cents: 1_500_000, min_annual_revenue_cents: 24_000_000, min_months: 12 }, { monthly_revenue_cents: null, months_in_business: null }).result)
    .toEqual({ kind: "unknown", missing: ["months in business", "monthly revenue"] });
});

describe("no criteria for the product", () => {
  test("a lender with no criteria for the product is unknown", () => {
    const m = matchLenders(deal({ product: "Equipment" }), [lender(1, "Acme Capital")])[0]!;
    expect(m.result).toEqual({ kind: "unknown", missing: ["criteria for Equipment not entered"] });
  });
  test("a lender with no criteria rows at all is unknown", () => {
    expect(matchLenders(deal(), [lender(1, "Acme Capital", { criteria: [] })])[0]!.result).toEqual({ kind: "unknown", missing: ["criteria for Term loan not entered"] });
  });
  test("only the row whose product equals the deal's product is used", () => {
    const rows = [criteria({ product: "Equipment", min_months: 99 }), criteria({ product: "Term loan", min_months: 6 })];
    expect(matchLenders(deal(), [lender(1, "Acme Capital", { criteria: rows })])[0]!.result.kind).toBe("fits");
    expect(matchLenders(deal({ product: "Equipment" }), [lender(1, "Acme Capital", { criteria: rows })])[0]!.result.kind).toBe("excluded");
  });
  test("products compare by exact string", () => {
    expect(matchLenders(deal({ product: "term loan" }), [lender(1, "Acme Capital")])[0]!.result).toEqual({ kind: "unknown", missing: ["criteria for term loan not entered"] });
  });
  test("a deal with no product names the product as missing", () => {
    expect(matchLenders(deal({ product: null }), [lender(1, "Acme Capital")])[0]!.result).toEqual({ kind: "unknown", missing: ["product"] });
  });
});

// FR44: a criterion the file's facts cannot test is listed, never skipped in silence.
describe("criteria that cannot be checked here", () => {
  const checkable = { min_months: 6 };
  const NOT_CHECKED: [string, Partial<Criteria>, string[]][] = [
    ["annual income", { min_annual_income_cents: 6_000_000 }, ["needs $60,000 a year in income (not checked here)"]],
    ["debt to income, whole percent", { max_dti_bp: 4000 }, ["allows debt payments up to 40% of income (not checked here)"]],
    ["debt to income, half percent", { max_dti_bp: 4050 }, ["allows debt payments up to 40.5% of income (not checked here)"]],
    ["term, both ends", { min_term_months: 12, max_term_months: 60 }, ["funds terms of 12 to 60 months (not checked here)"]],
    ["term, minimum only", { min_term_months: 12 }, ["funds terms of at least 12 months (not checked here)"]],
    ["term, minimum of one month", { min_term_months: 1 }, ["funds terms of at least 1 month (not checked here)"]],
    ["term, maximum only", { max_term_months: 60 }, ["funds terms up to 60 months (not checked here)"]],
    ["term, one length", { min_term_months: 24, max_term_months: 24 }, ["funds terms of 24 months (not checked here)"]],
    ["documents", { required_documents: ["bank_statement", "tax_return"] }, ["needs these documents: Bank statement, Tax return (not checked here)"]],
    ["everything at once", { min_annual_income_cents: 6_000_000, max_dti_bp: 4000, max_term_months: 60, required_documents: ["identity"] }, [
      "needs $60,000 a year in income (not checked here)", "allows debt payments up to 40% of income (not checked here)",
      "funds terms up to 60 months (not checked here)", "needs these documents: ID document (not checked here)",
    ]],
  ];

  test.each(NOT_CHECKED)("%s is listed, and a fit stays a fit", (_name, c, words) => {
    const plain = one(checkable);
    const m = one({ ...checkable, ...c });
    expect(m.notChecked).toEqual(words);
    expect(m.result).toEqual(plain.result); // met is unchanged
    expect(m.result.kind).toBe("fits");
  });

  test("the words follow an exclusion and an unknown too", () => {
    expect(one({ min_months: 99, max_dti_bp: 4000 }).notChecked).toEqual(["allows debt payments up to 40% of income (not checked here)"]);
    expect(one({ min_months: 6, min_term_months: 12 }, { months_in_business: null }).notChecked).toEqual(["funds terms of at least 12 months (not checked here)"]);
  });

  test("a row that states none of them has nothing to list", () => {
    expect(one(checkable).notChecked).toEqual([]);
    expect(one({ ...checkable, required_documents: [], min_term_months: null }).notChecked).toEqual([]);
  });

  test("how a pull works is information, not a rule, and is not listed", () => {
    expect(one({ ...checkable, score_model: "FICO", pull_type: "soft", hard_pull_when: "at approval" }).notChecked).toEqual([]);
  });

  test("a lender with no row for the product lists nothing", () => {
    expect(matchLenders(deal({ product: "Equipment" }), [lender(1, "Acme Capital", { criteria: [criteria({ min_annual_income_cents: 6_000_000 })] })])[0]!.notChecked).toEqual([]);
  });

  test("a row with only such criteria is unknown, lists them, and is not 'not entered'", () => {
    const m = one({ min_annual_income_cents: 6_000_000, max_term_months: 60 });
    expect(m.result).toEqual({ kind: "unknown", missing: [] });
    expect(m.notChecked).toEqual(["needs $60,000 a year in income (not checked here)", "funds terms up to 60 months (not checked here)"]);
  });

  test("every vault class reads in words, never as a code", () => {
    const m = one({ ...checkable, required_documents: [...VAULT_CLASSES] });
    expect(m.notChecked).toEqual([`needs these documents: ${VAULT_CLASSES.map((k) => CLASS_LABELS[k]).join(", ")} (not checked here)`]);
    expect(m.notChecked[0]).not.toMatch(/_/);
  });
});

describe("which lenders are listed", () => {
  const statuses = ["active", "applying", "prospect", "paused", "offboarded"] as const;
  const all = statuses.map((s, i) => lender(i + 1, `L-${s}`, { status: s }));

  test("paused and offboarded lenders are never listed", () => {
    expect(matchLenders(deal(), all).map((m) => m.status).sort()).toEqual(["active", "applying", "prospect"]);
  });

  test("a prospect that fits is listed with its words and cannot be submitted to", () => {
    const m = matchLenders(deal(), [lender(1, "Acme Capital", { status: "prospect", hasActiveAgreement: false })])[0]!;
    expect(m).toMatchObject({ status: "prospect", statusWords: "Not applied yet — see how to join", canSubmit: false, result: { kind: "fits" } });
  });

  test.each([
    ["active", true, "Active", true],
    ["active", false, "Active — no signed agreement on file yet", false],
    ["applying", true, "Applying", false],
    ["applying", false, "Applying", false],
    ["prospect", true, "Not applied yet — see how to join", false],
  ] as const)("%s with an agreement=%s says %s", (status, hasActiveAgreement, words, canSubmit) => {
    const m = matchLenders(deal(), [lender(1, "Acme Capital", { status, hasActiveAgreement })])[0]!;
    expect(m).toMatchObject({ lenderId: 1, name: "Acme Capital", statusWords: words, canSubmit });
  });
});

test("the order holds across a mixed set", () => {
  const none = { criteria: [] };
  const fail = { criteria: [criteria({ min_months: 99 })] };
  const set = [
    lender(1, "Golf", { status: "prospect", hasActiveAgreement: false, ...fail }),
    lender(2, "Delta", { status: "prospect", hasActiveAgreement: false }),
    lender(3, "Charlie", { status: "applying", hasActiveAgreement: false }),
    lender(4, "Bravo", { hasActiveAgreement: false }),
    lender(5, "Mike"),
    lender(6, "Kilo"),
    lender(7, "Echo", { ...none }),
    lender(8, "Alpha", { ...fail }),
    lender(9, "Foxtrot", { hasActiveAgreement: false, ...none }),
    lender(10, "Hotel", { status: "applying", hasActiveAgreement: false, ...fail }),
    lender(11, "Paused One", { status: "paused" }),
    lender(12, "Gone", { status: "offboarded" }),
  ];
  const kinds = new Map(matchLenders(deal(), set).map((m) => [m.name, `${m.canSubmit ? "submit" : "no"}/${m.result.kind}/${m.status}`]));
  expect(matchLenders(deal(), set).map((m) => m.name)).toEqual([
    "Kilo", "Mike", // can submit, fits
    "Echo", // can submit, unknown
    "Alpha", // can submit, excluded
    "Bravo", "Charlie", "Delta", // cannot submit, fit: active, applying, prospect
    "Foxtrot", // cannot submit, unknown
    "Hotel", "Golf", // cannot submit, excluded: applying, prospect
  ]);
  expect(kinds.get("Bravo")).toBe("no/fits/active");
});

describe("the stacking guard", () => {
  const ban = (o: Partial<LenderForMatch> = {}) => lender(1, "Acme Capital", { bans_double_funding: true, ...o });

  test("speaks when the lender bans double funding and the file shows positions", () => {
    expect(matchLenders(deal({ positions: 2 }), [ban()])[0]!.stacking).toBe("Acme Capital bans double funding and this file shows 2 positions");
    expect(matchLenders(deal({ positions: 1 }), [ban()])[0]!.stacking).toBe("Acme Capital bans double funding and this file shows 1 position");
  });
  test("speaks when another submission is open", () => {
    expect(matchLenders(deal({ openSubmissionLenderIds: [9] }), [ban()])[0]!.stacking).toBe("Acme Capital bans double funding and another submission is open");
  });
  test("says both when both hold", () => {
    expect(matchLenders(deal({ positions: 2, openSubmissionLenderIds: [9] }), [ban()])[0]!.stacking).toBe(
      "Acme Capital bans double funding and this file shows 2 positions and another submission is open",
    );
  });
  test("is silent for the lender's own open submission, no positions, a null ban or a lender that does not ban", () => {
    expect(matchLenders(deal({ openSubmissionLenderIds: [1] }), [ban()])[0]!.stacking).toBeNull();
    expect(matchLenders(deal({ positions: 0 }), [ban()])[0]!.stacking).toBeNull();
    expect(matchLenders(deal({ positions: null }), [ban()])[0]!.stacking).toBeNull();
    expect(matchLenders(deal({ positions: 3, openSubmissionLenderIds: [9] }), [ban({ bans_double_funding: null })])[0]!.stacking).toBeNull();
    expect(matchLenders(deal({ positions: 3 }), [ban({ bans_double_funding: false })])[0]!.stacking).toBeNull();
  });
});

test("after a decline, the next lenders that fit are listed", () => {
  const set = [lender(1, "Alpha"), lender(2, "Bravo"), lender(3, "Charlie", { status: "prospect", hasActiveAgreement: false }), lender(4, "Delta", { criteria: [criteria({ min_months: 99 })] })];
  const matches = matchLenders(deal({ declinedLenderIds: [1] }), set);
  expect(nextAfterDecline(matches, [1]).map((m) => m.name)).toEqual(["Bravo", "Charlie"]);
  expect(nextAfterDecline(matches, [1, 2, 3]).map((m) => m.name)).toEqual([]);
  expect(nextAfterDecline(matches, []).map((m) => m.name)).toEqual(["Alpha", "Bravo", "Charlie"]);
});

describe("credit ranges", () => {
  const options = (JSON.parse(readFileSync("packs/overlays/funding.json", "utf8")) as { fields: { object: string; key: string; options?: string[] }[] }).fields
    .find((f) => f.object === "opportunity" && f.key === "credit_range_stated")!.options!;

  test("the options are the six the funding pack offers", () => {
    expect(options).toEqual(["Under 550", "550-599", "600-649", "650-699", "700-749", "750 and up"]);
  });

  // Against a 600 minimum: a range wholly below excludes, wholly at or above meets.
  test.each(options.map((o, i) => [o, i < 2 ? "excluded" : "fits"] as const))("%s against a 600 minimum is %s", (range, kind) => {
    expect(one({ min_score: 600 }, { credit_range: range }).result.kind).toBe(kind);
  });

  test("a range that straddles the minimum is unknown", () => {
    expect(one({ min_score: 570 }, { credit_range: "550-599" }).result).toEqual({
      kind: "unknown", missing: ["exact credit score (needs 570; the client states 550-599)"],
    });
    expect(one({ min_score: 500 }, { credit_range: "Under 550" }).result.kind).toBe("unknown");
  });

  // [option, lowest score, highest score (null: no top)]; checked at the low end, one above it, the high end and one above that.
  const RANGES: [string, number, number | null][] = [
    ["Under 550", 300, 549], ["550-599", 550, 599], ["600-649", 600, 649], ["650-699", 650, 699], ["700-749", 700, 749], ["750 and up", 750, null],
  ];

  test("the table below lists the pack's options in order", () => {
    expect(RANGES.map(([range]) => range)).toEqual(options);
  });

  test.each(RANGES)("%s holds exactly its scores", (range, low, high) => {
    const kind = (min_score: number) => one({ min_score }, { credit_range: range }).result.kind;
    const top = high ?? 850; // an open top is never an exclusion; 850 is the top of the scale
    expect(kind(low)).toBe("fits");
    expect(kind(low + 1)).toBe("unknown");
    expect(kind(top)).toBe("unknown");
    expect(kind(top + 1)).toBe(high === null ? "unknown" : "excluded");
  });

  test("a range at the edge of the minimum meets it", () => {
    expect(one({ min_score: 550 }, { credit_range: "550-599" }).result.kind).toBe("fits");
    expect(one({ min_score: 599 }, { credit_range: "550-599" }).result.kind).toBe("unknown");
    expect(one({ min_score: 600 }, { credit_range: "550-599" }).result.kind).toBe("excluded");
  });

  test.each(["", "Good", "600", "600-649 ", "750+", "constructor"])("a string that is not an option (%j) is missing, never an exclusion", (range) => {
    expect(one({ min_score: 600 }, { credit_range: range }).result).toEqual({ kind: "unknown", missing: ["credit range"] });
  });
});

test("a score range below, straddling and above the minimum", () => {
  expect(one({ min_score: 600 }, { credit_range: "550-599" }).result.kind).toBe("excluded");
  expect(one({ min_score: 575 }, { credit_range: "550-599" }).result.kind).toBe("unknown");
  expect(one({ min_score: 550 }, { credit_range: "550-599" }).result.kind).toBe("fits");
});

test("every product the pack offers has criteria matched by exact string", () => {
  for (const product of FUNDING_PRODUCTS) {
    const m = matchLenders(deal({ product }), [lender(1, "Acme Capital", { criteria: [criteria({ product, min_months: 6 })] })])[0]!;
    expect(m.result.kind).toBe("fits");
  }
});

test("all the words a run produces pass the claims check", () => {
  const rows = [
    criteria({ min_months: 12, min_annual_revenue_cents: 24_000_000, max_nsfs_90d: 3, excluded_states: ["NV"], bankruptcy_rule: "no_open", min_score: 600, min_amount_cents: 500_000, max_amount_cents: 25_000_000 }),
  ];
  const set = [
    lender(1, "Acme Capital", { criteria: rows, bans_double_funding: true }),
    lender(2, "Guaranty Bank", { status: "applying", hasActiveAgreement: false, criteria: rows }),
    lender(3, "Loanable", { status: "prospect", hasActiveAgreement: false, criteria: [] }),
    lender(4, "Fora Financial", { hasActiveAgreement: false, criteria: [criteria({ min_months: 6, min_score: 570 })] }),
    lender(5, "Everything Lender", {
      criteria: [criteria({ min_months: 6, min_annual_income_cents: 6_000_000, max_dti_bp: 4050, min_term_months: 12, max_term_months: 60, required_documents: [...VAULT_CLASSES] })],
    }),
    lender(6, "Income Only", { criteria: [criteria({ min_annual_income_cents: 6_000_000 })] }),
  ];
  const texts: string[] = [];
  for (const d of [
    deal({ positions: 2, openSubmissionLenderIds: [9] }),
    deal({ months_in_business: 7, nsfs_90d: 5, state: "NV", open_bankruptcy: true, amount_cents: 30_000_000, credit_range: "550-599", monthly_revenue_cents: 900_000 }),
    deal({ months_in_business: null, monthly_revenue_cents: null, credit_range: null, state: null, amount_cents: null, open_bankruptcy: null, nsfs_90d: null }),
    deal({ product: "Business credit card" }),
    deal({ product: null }),
  ]) {
    for (const m of matchLenders(d, set)) {
      texts.push(m.statusWords, m.name, ...m.notChecked);
      if (m.stacking) texts.push(m.stacking);
      if (m.result.kind === "fits") texts.push(...m.result.met);
      if (m.result.kind === "excluded") texts.push(m.result.reason);
      if (m.result.kind === "unknown") texts.push(...m.result.missing);
    }
  }
  for (const [, c, d, reason] of CRITERIA) texts.push(reason, ...[one(c, d).result].flatMap((r) => (r.kind === "excluded" ? [r.reason] : [])));
  expect(texts.length).toBeGreaterThan(40);
  for (const t of texts) expect(claimProblems(t), t).toEqual([]);
});
