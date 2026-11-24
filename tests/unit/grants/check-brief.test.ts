// Phase 3 Task 34 (spec §6.4, §10.2, §10.3; task-34-carries.md): which brief claims are kept, one case per row of §6.4, and the
// recommendation cap. A claim that fails is dropped and counted, never relabelled. Pure.
import { describe, expect, it } from "vitest";
import type { FactRecord } from "@/lib/grants/data";
import { patternValue, type PatternNumbers, type PatternValue } from "@/lib/grants/awards/patterns";
import { DISPOSED_QUOTE, usableFacts } from "@/lib/grants/evidence";
import type { RefKind } from "@/lib/grants/research/claims";
import { checkBrief, recommendationCap, type BriefContext, type ProposedClaim } from "@/lib/grants/research/check-brief";

const TODAY = "2026-11-19";
const SECTION_TEXT =
  "Eligible applicants are small businesses located in Texas or Oklahoma. Awards are made for up to $250,000 per project over two years. "
  + "Applicants must provide a one-to-one cost share from non-federal sources. Reviewers note that projects likely to win support show strong "
  + "community partnerships. Applications are due by March 15, 2027 at 5 p.m. Eastern Time.";
const Q_AWARD = "Awards are made for up to $250,000 per project over two years";
const Q_COST = "Applicants must provide a one-to-one cost share from non-federal sources";
const Q_LIKELY = "projects likely to win support show strong community partnerships";
const Q_DUE = "Applications are due by March 15, 2027 at 5 p.m. Eastern Time";
// fix round 1 (I-3): the first 30 and 31 words of the section, for the licence's word limit
const Q_30 = "Eligible applicants are small businesses located in Texas or Oklahoma. Awards are made for up to $250,000 per project over two years. "
  + "Applicants must provide a one-to-one cost share from";
const Q_31 = `${Q_30} non-federal`;

// the workspace's facts as the brief builder reads them: only usableFacts' usable ones reach ctx.facts (carry 4)
type Row = Pick<FactRecord, "id" | "state" | "valid_until" | "document_id" | "quote" | "supersedes_id"> & { key: string; text: string };
const fact = (id: number, key: string, text: string, over: Partial<Row> = {}): Row =>
  ({ id, key, text, state: "confirmed", valid_until: null, document_id: null, quote: null, supersedes_id: null, ...over });
const RECORDS: Row[] = [
  fact(1, "desired_amount", "Desired amount: $205,000"),
  fact(2, "annual_revenue", "Annual revenue: $900,000", { state: "unconfirmed" }),
  fact(3, "matching_funds", "Matching funds: $40,000", { state: "rejected" }),
  fact(4, "matching_funds", "Matching funds: $50,000", { valid_until: "2026-01-31" }), // expired
  fact(5, "past_grants", "Past grants: a state innovation award", { document_id: 70, quote: DISPOSED_QUOTE }), // evidence gone
  fact(6, "employees", "Employees: 11"), // replaced by 7: the edit leaves this row confirmed
  fact(7, "employees", "Employees: 12", { supersedes_id: 6 }),
  fact(8, "project_start", "Project start: March 1, 2027"),
  fact(9, "project_end", "Project end: Dec. 31, 2027"),
  fact(13, "founded_on", "Founded on: June 15, 2009"), // Task 42a (I-5): a date, and another fact holding its changed day
  fact(14, "affiliate_employees", "Affiliate employees: 21"),
  fact(15, "registrations", "Registrations: SAM.gov yes"), // Task 42c (eval gap 7): a registration a confirmed fact shows
];
const { usable } = usableFacts(RECORDS, TODAY);
// Task 42c (Gate 3C M-1, M-2; eval gaps 1 and 4): what grant_award_pattern_numbers returns over every award record linked to the grant
const NUMBERS: PatternNumbers = {
  award_ids: [40, 41, 42, 43], m: 4, capped: false, listings: ["10.351"], fiscal_years: [2023, 2024, 2025],
  kinds: {
    recipient_class_share: { n: 4, numbers: { small_business: 3, for_profit: 1, no_class: 0 } },
    amount_range: { n: 4, numbers: { p10_cents: 9_500_000, median_cents: 18_000_000, p90_cents: 24_000_000 } },
    state_share: { n: 1, numbers: { KS: 1, no_state: 3 } },
    awards_per_fiscal_year: { n: 4, numbers: { 2023: 1, 2024: 2, 2025: 1, no_year: 0 } },
    repeat_recipients: { n: 1, numbers: { recipients: 3, repeat_recipients: 1, no_recipient: 0 } },
  },
};
const SMALL = patternValue(NUMBERS, "recipient_class_share", { recipient_class: "small_business" })!;

const ctx = (): BriefContext => ({
  facts: new Map(usable.map((f) => [f.id, { key: f.key, text: f.text }])),
  unconfirmedKeys: new Set(["annual_revenue"]),
  usableKeys: new Set(usable.map((f) => f.key)),
  heldDocKinds: new Set(["business_plan"]),
  findings: new Map([
    [10, { text: "The customer is located in Texas: met", outcome: "met" }],
    [11, { text: "Employees under 500: not known yet", outcome: "unknown" }],
  ]),
  requirements: new Map([
    [20, { text: "Awards are made for up to $250,000 per project." }],
    [21, { text: "Letters of intent are due March 3, 2027; the narrative may run to 15 pages." }], // Task 42a (I-5): a date's numbers apart
  ]),
  profileItems: new Map([
    [30, { claim_type: "official_requirement", text: "A one-to-one cost share from non-federal sources is required.", quote: Q_COST }],
    [33, { claim_type: "official_requirement", text: "Applications are due March 16, 2027.", quote: null }], // Task 42a (I-5)
    [31, { claim_type: "historical_pattern", text: "In the 212 award records retrieved, 58 had a recipient recorded as a small business.", quote: null }],
    [32, { claim_type: "reasonable_analysis", text: "Partnerships seem to matter to reviewers.", quote: null }],
  ]),
  awards: new Map([
    [40, { text: "Award record: Prairie Fiber LLC, $180,000, fiscal year 2025" }],
    [41, { text: "Award record: Red River Networks, $240,000, fiscal year 2024" }],
    [42, { text: "Award record: Panhandle Data Co, $95,000, fiscal year 2023" }],
    [43, { text: "Award record: Prairie Fiber LLC (KS), $180,000, awarded 2024-05-01." }], // Task 42a fix round 1 (M-4): brief.ts's award text
  ]),
  awardNumbers: NUMBERS,
  sections: new Map([
    [50, { text: SECTION_TEXT, char_start: 1_000, pageStarts: [0], maxQuoteWords: null, quoteAllowed: true }],
    [52, { text: SECTION_TEXT, char_start: 1_000, pageStarts: [0], maxQuoteWords: 30, quoteAllowed: true }], // link_only, 30 words
    [53, { text: SECTION_TEXT, char_start: 1_000, pageStarts: [0], maxQuoteWords: null, quoteAllowed: false }], // its licence allows no quote
  ]),
  earlier: new Map([
    ["c0-pattern", { claim_type: "historical_pattern", text: "In the 212 award records retrieved, 58 had a recipient recorded as a small business." }],
    ["c0-fact", { claim_type: "verified_fact", text: "The customer asks for $205,000." }],
    ["c0-analysis", { claim_type: "reasonable_analysis", text: "Community partnerships look central to this program." }],
  ]),
});

const ref = (kind: RefKind, id: number | string, quote: string | null = null) => ({ kind, id, quote });
const claim = (over: Partial<ProposedClaim>): ProposedClaim => ({
  key: "k", section: "strengths", claim_type: "verified_fact", origin: "model", text: "The customer asks for $205,000.", confidence: "high",
  refs: [ref("fact", 1)], computed: null, needed_fact_key: null, needed_doc_kind: null, needed_other: null, ...over,
});
/** The reason one claim is dropped for, or "kept". */
const verdict = (c: ProposedClaim, context = ctx()): string => {
  const out = checkBrief([c], context);
  if (out.kept.length === 1) return "kept";
  expect(out.dropped).toBe(1);
  const reasons = Object.keys(out.reasons);
  expect(reasons).toHaveLength(1);
  return reasons[0]!;
};

describe("checkBrief: a verified fact (§6.4 row 1)", () => {
  it("keeps one that cites a usable fact and writes only its numbers", () => {
    expect(verdict(claim({}))).toBe("kept");
  });
  it.each([[2, "unconfirmed"], [3, "rejected"], [4, "expired"], [5, "evidence gone"], [6, "replaced by an edit"]])(
    "drops one citing fact %i (%s)",
    (id) => expect(verdict(claim({ text: "The customer has this on record.", refs: [ref("fact", id)] }))).toBe("fact_not_usable"),
  );
  it("drops one that writes $250,000 when its fact says $205,000 (Review Focus 1)", () => {
    expect(verdict(claim({ text: "The customer asks for $250,000." }))).toBe("numbers_not_in_sources");
  });
  it("rests on a finding of the current check with a known outcome (carry 3)", () => {
    expect(verdict(claim({ text: "The customer is located in Texas.", refs: [ref("finding", 10)] }))).toBe("kept");
    expect(verdict(claim({ text: "The customer has under 500 employees.", refs: [ref("finding", 11)] }))).toBe("finding_unknown");
    // a finding of an older check is not among the current check's findings
    expect(verdict(claim({ text: "The customer is located in Texas.", refs: [ref("finding", 12)] }))).toBe("finding_not_found");
  });
  it("drops one that cites no fact, finding or award record", () => {
    expect(verdict(claim({ text: "Awards are made for up to $250,000 per project.", refs: [ref("requirement", 20)] }))).toBe("no_fact_finding_or_award");
  });
  it("takes its numbers from the cited facts, findings and award records only, never a cited rule (fix round 1, I-1)", () => {
    expect(verdict(claim({ text: "The customer asks for $250,000.", refs: [ref("fact", 1), ref("requirement", 20)] }))).toBe("numbers_not_in_sources");
    expect(verdict(claim({ text: "The customer asks for $205,000 under the cap.", refs: [ref("fact", 1), ref("requirement", 20)] }))).toBe("kept");
  });
  it("writes only the proper names its facts, findings and award records write (fix round 1, I-2)", () => {
    expect(verdict(claim({ text: "The award went to Acme Corp.", refs: [ref("award", 40)] }))).toBe("names_not_in_sources");
    expect(verdict(claim({ text: "Red River Networks received this award.", refs: [ref("award", 40)] }))).toBe("names_not_in_sources");
    expect(verdict(claim({ text: "The award went to Prairie Fiber LLC.", refs: [ref("award", 40)] }))).toBe("kept");
    expect(verdict(claim({ text: "Red River Networks received this award.", refs: [ref("award", 41)] }))).toBe("kept"); // the first word is not read
    // a name only a cited rule writes is not the record's
    expect(verdict(claim({ text: "The customer meets the Eastern Time deadline.", refs: [ref("fact", 1), ref("section", 50, Q_DUE)] }))).toBe("names_not_in_sources");
    // stop words, state names and month names are not names: "In" and "Texas" here, "March" for the date rule
    expect(verdict(claim({ text: "The customer is located in Texas. In Texas it asks for $205,000.", refs: [ref("finding", 10), ref("fact", 1)] }))).toBe("kept");
    expect(verdict(claim({ text: "The project starts on March 1, 2027.", refs: [ref("fact", 8)] }))).toBe("kept");
    expect(verdict(claim({ text: "The project ends on December 31, 2027.", refs: [ref("fact", 9)] }))).toBe("kept"); // "Dec." in the fact
    expect(verdict(claim({ text: "The customer in Texas asks for $205,000.", refs: [ref("fact", 1)] }))).toBe("kept");
    // the first word of each sentence is not read as a name
    expect(verdict(claim({ text: "Records show Prairie Fiber LLC received this award. Its amount was $180,000.", refs: [ref("award", 40)] }))).toBe("kept");
  });
  it("writes a date's month as its fact writes it (fix round 1, I-2)", () => {
    expect(verdict(claim({ text: "The project starts on April 1, 2027.", refs: [ref("fact", 8)] }))).toBe("numbers_not_in_sources");
  });
});

describe("checkBrief: an official requirement (§6.4 row 2)", () => {
  const official = (over: Partial<ProposedClaim>) => claim({ section: "criteria", claim_type: "official_requirement", ...over });
  it("keeps a quote found in its section that writes the claim's numbers", () => {
    expect(verdict(official({ text: "Awards are capped at $250,000 per project.", refs: [ref("section", 50, Q_AWARD)] }))).toBe("kept");
  });
  it("drops a quote that is not in its section", () => {
    const quote = "Awards are made for up to $300,000 per project over two years";
    expect(verdict(official({ text: "Awards are capped at $300,000 per project.", refs: [ref("section", 50, quote)] }))).toBe("section_quote_not_found");
  });
  it("drops a quote under 30 characters or 4 words before the save sees it (carry 1)", () => {
    expect(verdict(official({ text: "Awards are capped at $250,000 per project.", refs: [ref("section", 50, "up to $250,000 per project")] }))).toBe("section_quote_short");
    expect(verdict(official({ text: "Applicants must share costs.", refs: [ref("section", 50, "Applicants must provide")] }))).toBe("section_quote_short");
  });
  it("drops a claim of $500,000 on a quote of $250,000, and numbers split over two quotes (one quote writes them all)", () => {
    expect(verdict(official({ text: "Awards are capped at $500,000 per project.", refs: [ref("section", 50, Q_AWARD)] }))).toBe("numbers_not_in_sources");
    expect(verdict(official({
      text: "Awards reach $250,000 and need a one-to-one cost share.", refs: [ref("section", 50, Q_AWARD), ref("section", 50, Q_COST)],
    }))).toBe("numbers_not_in_sources");
  });
  it("cites a carried-forward statement as a profile item, never as an older version's section (carry 2)", () => {
    expect(verdict(official({ text: "A one-to-one cost share is required.", refs: [ref("section", 51, Q_COST)] }))).toBe("section_not_in_research");
    expect(verdict(official({ text: "A one-to-one cost share is required.", refs: [ref("profile_item", 30)] }))).toBe("kept");
  });
  it("writes a deadline's month as its quote writes it (fix round 1, I-2)", () => {
    expect(verdict(official({ text: "Applications are due April 15, 2027.", refs: [ref("section", 50, Q_DUE)] }))).toBe("numbers_not_in_sources");
    expect(verdict(official({ text: "Applications are due March 15, 2027.", refs: [ref("section", 50, Q_DUE)] }))).toBe("kept");
    // the month must be in the one quote that holds the numbers
    expect(verdict(official({ text: "Applications are due March 15, 2027 for awards up to $250,000.", refs: [ref("section", 50, Q_AWARD), ref("section", 50, Q_DUE)] })))
      .toBe("numbers_not_in_sources");
  });
  it("holds a section quote to its license before the save does (fix round 1, I-3)", () => {
    const text = "Small businesses in Texas or Oklahoma may get up to $250,000 over two years with a one-to-one cost share.";
    expect(verdict(official({ text, refs: [ref("section", 52, Q_31)] }))).toBe("section_quote_licence");
    expect(verdict(official({ text, refs: [ref("section", 52, Q_30)] }))).toBe("kept");
    expect(verdict(official({ text, refs: [ref("section", 50, Q_31)] }))).toBe("kept"); // no word limit
    expect(verdict(official({ text: "Awards are capped at $250,000 per project.", refs: [ref("section", 53, Q_AWARD)] }))).toBe("section_quote_licence");
    // the licence is read before the quote is looked for
    expect(verdict(official({ text: "Awards are capped at $300,000 per project.", refs: [ref("section", 53, "Awards are made for up to $300,000 per project over two years")] })))
      .toBe("section_quote_licence");
  });
  it("keeps an approved requirement, and drops one with no official source or a section with no quote", () => {
    expect(verdict(official({ text: "Awards are made for up to $250,000 per project.", refs: [ref("requirement", 20)] }))).toBe("kept");
    expect(verdict(official({ refs: [ref("fact", 1)] }))).toBe("no_official_source");
    expect(verdict(official({ text: "Awards are capped per project.", refs: [ref("section", 50)] }))).toBe("no_official_source");
  });
});

describe("checkBrief: a historical pattern (§6.4 row 3)", () => {
  const LINKED = [ref("award", 40), ref("award", 41), ref("award", 42), ref("award", 43)];
  const pattern = (over: Partial<ProposedClaim>) => claim({
    section: "comparable_awards", claim_type: "historical_pattern", origin: "code",
    text: "In the 4 award records retrieved, 3 had a recipient recorded as a small business.", refs: LINKED, computed: SMALL, ...over,
  });
  it("drops one the model labelled a pattern", () => {
    expect(verdict(pattern({ origin: "model" }))).toBe("pattern_not_by_code");
  });
  it("keeps code's, computed over every linked award record with the SQL's numbers, or from the research's pattern", () => {
    expect(verdict(pattern({}))).toBe("kept");
    expect(verdict(pattern({ refs: [...LINKED].reverse() }))).toBe("kept"); // the set, in any order
    expect(verdict(pattern({ text: "In the 212 award records retrieved, 58 had a recipient recorded as a small business.", refs: [ref("profile_item", 31)], computed: { m: 212, n: 58 } }))).toBe("kept");
  });
  it("drops code's with no computed numbers, or with fewer than 3 distinct records, or a count that is not theirs", () => {
    expect(verdict(pattern({ computed: null }))).toBe("pattern_not_computed");
    expect(verdict(pattern({ refs: [ref("award", 40), ref("award", 41)], computed: { ...SMALL, m: 2 } }))).toBe("pattern_sources");
    expect(verdict(pattern({ refs: [...LINKED, ref("award", 40)] }))).toBe("pattern_sources");
    expect(verdict(pattern({ computed: { ...SMALL, m: 5 } }))).toBe("pattern_sources");
  });
  // Task 42c (Gate 3C M-1, eval gap 1; ruling G3C-d): the records it cites are the grant's linked set, as grant_profile_save holds the research's
  it("drops code's over hand-picked records, even when its m is their count", () => {
    const picked = [ref("award", 40), ref("award", 41), ref("award", 42)];
    expect(verdict(pattern({ refs: picked, computed: { ...SMALL, m: 3, n: 3 }, text: "In the 3 award records retrieved, 3 had a recipient recorded as a small business." })))
      .toBe("pattern_sources");
    expect(verdict(pattern({}), { ...ctx(), awardNumbers: null })).toBe("pattern_sources"); // no linked set read: no pattern stands
  });
  // Task 42c (Gate 3C M-2, eval gap 4): its n and numbers are those SQL computes over them (patternValue, private.grant_pattern_value's twin)
  it("drops code's whose count or numbers were invented with m right, or whose kind or filter the records do not give", () => {
    const changed = (over: Partial<PatternValue>) => verdict(pattern({ computed: { ...SMALL, ...over } }));
    expect(changed({ n: 4 })).toBe("pattern_sources");
    expect(changed({ numbers: { no_class: 0, with_class: 3 } })).toBe("pattern_sources");
    expect(changed({ query: { ...SMALL.query, filters: { recipient_class: "tribal" } } })).toBe("pattern_sources");
    expect(changed({ query: { ...SMALL.query, listings: ["10.352"] } })).toBe("pattern_sources");
    expect(changed({ capped: true })).toBe("pattern_sources");
    expect(changed({ pattern_kind: "state_share" })).toBe("pattern_sources");
    expect(verdict(pattern({ computed: patternValue(NUMBERS, "amount_range", {}) }))).toBe("kept");
  });
});

describe("checkBrief: an analysis (§6.4 row 4)", () => {
  const analysis = (over: Partial<ProposedClaim>) => claim({ section: "comparable_awards", claim_type: "reasonable_analysis", refs: [ref("claim", "c0-pattern")], ...over });
  it("on a pattern, holds no digit and no number word at all", () => {
    expect(verdict(analysis({ text: "Awards under this program have often gone to small businesses." }))).toBe("kept");
    for (const text of ["58 of these awards went to small businesses.", "A majority of these awards went to small businesses.", "Most awards went to small businesses.", "Twenty awards went to small businesses."]) {
      expect(verdict(analysis({ text })), text).toBe("pattern_numbers");
    }
    expect(verdict(analysis({ text: "Most awards went to small businesses.", refs: [ref("profile_item", 31)] }))).toBe("pattern_numbers");
  });
  it("drops \"the funder favors rural applicants\" citing only a pattern, and keeps it with an official requirement cited", () => {
    expect(verdict(analysis({ text: "The funder favors rural applicants." }))).toBe("preference_words");
    expect(verdict(analysis({ text: "The funder favors rural applicants.", refs: [ref("claim", "c0-pattern"), ref("profile_item", 30)] }))).toBe("kept");
  });
  it("builds on at least one claim or statement that is not itself analysis", () => {
    expect(verdict(analysis({ text: "Partnerships matter here.", refs: [ref("claim", "c0-analysis"), ref("profile_item", 32)] }))).toBe("analysis_basis");
    // grant_claim_valid counts claims and statements only; a fact alone is no basis
    expect(verdict(analysis({ text: "The request looks modest.", refs: [ref("fact", 1)] }))).toBe("analysis_basis");
  });
  it("writes no number that is in none of the items it cites", () => {
    expect(verdict(analysis({ text: "The request of $205,000 sits under the $250,000 cap.", refs: [ref("claim", "c0-fact"), ref("requirement", 20)] }))).toBe("kept");
    expect(verdict(analysis({ text: "The request of $300,000 is above the cap.", refs: [ref("claim", "c0-fact"), ref("requirement", 20)] }))).toBe("numbers_not_in_sources");
  });
});

describe("checkBrief: missing evidence (§6.4 row 5)", () => {
  const missing = (over: Partial<ProposedClaim>) => claim({
    section: "missing_evidence", claim_type: "missing_evidence", text: "Confirm the customer's annual revenue.", refs: [ref("requirement", 20)],
    needed_fact_key: "annual_revenue", ...over,
  });
  it("keeps one naming a fact key that is not yet confirmed", () => {
    expect(verdict(missing({}))).toBe("kept");
  });
  it("drops one naming a fact key that is already usable", () => {
    expect(verdict(missing({ text: "Confirm the amount asked for.", needed_fact_key: "desired_amount" }))).toBe("fact_already_usable");
  });
  // Task 42c (Gate 3C M-4, eval gap 7): evidence the customer already gave, as far as the claim's fields name it
  it("drops one asking by document kind for a document in hand, or for a registration a confirmed fact shows", () => {
    const byKind = (kind: string, context = ctx()) => verdict(missing({ text: "Ask the customer for it.", needed_fact_key: null, needed_doc_kind: kind }), context);
    expect(byKind("business_plan")).toBe("document_already_held");
    expect(byKind("registration")).toBe("fact_already_usable"); // fact 15: a registration is shown by its confirmed fact (E9's need rule)
    expect(byKind("support_letter")).toBe("kept");
    expect(byKind("registration", { ...ctx(), usableKeys: new Set() })).toBe("kept");
  });
  it("drops one asking in words for exactly a usable fact's name, and keeps other words", () => {
    const inWords = (words: string) => verdict(missing({ text: "Ask the customer for it.", needed_fact_key: null, needed_other: words }));
    expect(inWords("Amount wanted")).toBe("fact_already_usable");
    expect(inWords(" registrations. ")).toBe("fact_already_usable");
    expect(inWords("Annual revenue")).toBe("kept"); // on file but not confirmed
    expect(inWords("The amount wanted, in writing from the board")).toBe("kept");
  });
  // Task 42d (eval gap 6, ruling T42c-a): a cited rule or statement whose need code stored (needs_fact_key, needs_doc_kind: the fact an
  // eligibility rule's kind reads, a submission rule's attachment kind) creates that need only. A claim naming another fact key or document
  // kind is dropped; an untyped cause, and a need named in words, are not compared (the model bar at L1 measures them)
  it("drops one naming another need than a cited typed rule or statement creates, and keeps an untyped cause or a need in words", () => {
    const base = ctx();
    const typed: BriefContext = {
      ...base,
      requirements: new Map([...base.requirements, [22, { text: "Needs at most 50 employees.", needsFactKey: "employees", needsDocKind: null }],
        [23, { text: "Needs: registered in SAM.gov.", needsFactKey: "registrations", needsDocKind: null }]]),
      profileItems: new Map([...base.profileItems, [34, { claim_type: "official_requirement", text: "Attach a letter of support from the county.", quote: null, needsFactKey: null, needsDocKind: "support_letter" }]]),
      usableKeys: new Set(["desired_amount"]),
    };
    const asking = (refs: ProposedClaim["refs"], need: Partial<ProposedClaim>) =>
      verdict(missing({ text: "Ask the customer for it.", refs, needed_fact_key: null, ...need }), typed);
    expect(asking([ref("requirement", 22)], { needed_fact_key: "employees" })).toBe("kept");
    expect(asking([ref("requirement", 22)], { needed_fact_key: "founded_on" })).toBe("cause_need_differs");
    expect(asking([ref("requirement", 22)], { needed_doc_kind: "support_letter" })).toBe("cause_need_differs");
    expect(asking([ref("profile_item", 34)], { needed_doc_kind: "support_letter" })).toBe("kept");
    expect(asking([ref("profile_item", 34)], { needed_doc_kind: "project_budget" })).toBe("cause_need_differs");
    // a registration document is evidence the registrations fact shows (SHOWN_BY_FACT), so it is that rule's need
    expect(asking([ref("requirement", 23)], { needed_doc_kind: "registration" })).toBe("kept");
    // any cited typed cause of another need drops it, beside one of its own
    expect(asking([ref("profile_item", 34), ref("requirement", 22)], { needed_doc_kind: "support_letter" })).toBe("cause_need_differs");
    // not compared: an untyped rule, and a need in words
    expect(asking([ref("requirement", 20)], { needed_doc_kind: "support_letter" })).toBe("kept");
    expect(asking([ref("requirement", 22)], { needed_other: "A letter from the county" })).toBe("kept");
  });
  it("names exactly one thing, from the closed lists the tables check (carry 7)", () => {
    expect(verdict(missing({ needed_doc_kind: "project_budget" }))).toBe("missing_names_one");
    expect(verdict(missing({ needed_fact_key: null }))).toBe("missing_names_one");
    expect(verdict(missing({ needed_fact_key: "favourite_colour" }))).toBe("needed_fact_key");
    expect(verdict(missing({ needed_fact_key: null, needed_doc_kind: "tax_return" }))).toBe("needed_doc_kind");
    expect(verdict(missing({ needed_fact_key: null, needed_other: "   " }))).toBe("needed_other");
    expect(verdict(missing({ needed_fact_key: null, needed_other: "A letter from the county" }))).toBe("kept");
  });
  it("cites what creates the need; only code's may rest on a finding or a fact", () => {
    expect(verdict(missing({ refs: [ref("finding", 11)] }))).toBe("missing_cause");
    expect(verdict(missing({ origin: "code", refs: [ref("finding", 11)] }))).toBe("kept");
  });
  it("writes no number absent from what it cites", () => {
    expect(verdict(missing({ text: "Upload the 2024 project budget.", needed_fact_key: null, needed_doc_kind: "project_budget" }))).toBe("numbers_not_in_sources");
  });
});

describe("checkBrief: whole dates in every label (Task 42a, Gate 3C I-5, eval gap 5; spec §6.1 S8)", () => {
  const deadline = [ref("profile_item", 33)]; // "Applications are due March 16, 2027."
  it("drops an analysis that moves a deadline's month, and keeps the date its statement writes", () => {
    const analysis = (text: string) => verdict(claim({ section: "risks", claim_type: "reasonable_analysis", text, refs: deadline }));
    expect(analysis("With an April 16, 2027 deadline, the letters can be gathered in time.")).toBe("numbers_not_in_sources");
    expect(analysis("With a March 16, 2027 deadline, the letters can be gathered in time.")).toBe("kept");
  });
  it("drops a missing-evidence claim that moves a date's month, and keeps the date its cause writes", () => {
    const missing = (text: string) => verdict(claim({ section: "missing_evidence", claim_type: "missing_evidence", text, refs: deadline, needed_other: "Letters of support" }));
    expect(missing("Gather the letters of support before April 16, 2027.")).toBe("numbers_not_in_sources");
    expect(missing("Gather the letters of support before March 16, 2027.")).toBe("kept");
  });
  it("drops a verified fact whose date takes its day from another cited fact, and keeps the founding fact's own date", () => {
    expect(verdict(claim({ text: "The customer was founded on June 21, 2009.", refs: [ref("fact", 13), ref("fact", 14)] }))).toBe("numbers_not_in_sources");
    expect(verdict(claim({ text: "The customer was founded on June 15, 2009 and has 21 affiliate employees.", refs: [ref("fact", 13), ref("fact", 14)] }))).toBe("kept");
  });
  it("reads a date written in words against the same date written in ISO form (fix round 1, M-4)", () => {
    // its day "1" is read whole, against "01"; "May" is the month of 2024-05-01
    expect(verdict(claim({ text: "Prairie Fiber LLC was awarded $180,000 on May 1, 2024.", refs: [ref("award", 43)] }))).toBe("kept");
    expect(verdict(claim({ text: "Prairie Fiber LLC was awarded $180,000 on May 2, 2024.", refs: [ref("award", 43)] }))).toBe("numbers_not_in_sources");
    const analysis = (text: string) => verdict(claim({ section: "comparable_awards", claim_type: "reasonable_analysis", text, refs: [ref("award", 43), ref("profile_item", 30)] }));
    expect(analysis("The May 2024 award to a firm that met the cost share suggests the share can be met.")).toBe("kept");
    expect(analysis("The June 2024 award to a firm that met the cost share suggests the share can be met.")).toBe("numbers_not_in_sources");
    // a date's own numbers are read only as the date: "5 employees" is not held by a source's 2024-05-01
    expect(verdict(claim({ text: "Prairie Fiber LLC has 5 employees.", refs: [ref("award", 43)] }))).toBe("numbers_not_in_sources");
  });
  it("drops an official requirement whose date is pieced together inside its one source", () => {
    // rule 21 writes March, 15 and 2027, but its date is March 3, 2027
    expect(verdict(claim({ section: "criteria", claim_type: "official_requirement", text: "Letters of intent are due March 15, 2027.", refs: [ref("requirement", 21)] })))
      .toBe("numbers_not_in_sources");
    expect(verdict(claim({ section: "criteria", claim_type: "official_requirement", text: "Letters of intent are due March 3, 2027.", refs: [ref("requirement", 21)] }))).toBe("kept");
  });
});

describe("checkBrief: rules for every claim", () => {
  it("drops a promise or odds, and award wording, in our words; never for a quoted official sentence (carry 5)", () => {
    expect(verdict(claim({ text: "The customer asks for $205,000 and is likely to win." }))).toBe("promise");
    expect(verdict(claim({ text: "The customer asks for $205,000, as in the winning application.", refs: [ref("fact", 1), ref("award", 40)] }))).toBe("award_wording");
    expect(verdict(claim({ claim_type: "missing_evidence", text: "Ask the client for proof.", refs: [ref("requirement", 20)], needed_other: "Proof the client will win" }))).toBe("promise");
    expect(verdict(claim({ claim_type: "official_requirement", text: "Reviewers look for strong community partnerships.", refs: [ref("section", 50, Q_LIKELY)] }))).toBe("kept");
  });
  it.each([
    ["fact", 999, "fact_not_usable"], ["finding", 999, "finding_not_found"], ["requirement", 999, "requirement_not_approved"],
    ["profile_item", 999, "profile_item_not_approved"], ["award", 999, "award_not_found"], ["section", 999, "section_not_in_research"],
    ["claim", "nope", "claim_not_found"],
  ] as const)("drops one citing a %s id that does not exist", (kind, id, reason) => {
    expect(verdict(claim({ refs: [ref("fact", 1), ref(kind, id)] }))).toBe(reason);
  });
  it("holds each reference to the closed kind list and the shape the save stores (carry 7)", () => {
    expect(verdict(claim({ refs: [ref("fact", 1), ref("vault" as RefKind, 1)] }))).toBe("ref_kind");
    expect(verdict(claim({ refs: [ref("fact", 1), ref("program" as RefKind, 8)] }))).toBe("ref_kind"); // Task 43a: code's own source only
    expect(verdict(claim({ refs: [ref("fact", 1), ref("claim", 5)] }))).toBe("ref_id");
    expect(verdict(claim({ refs: [ref("fact", "1")] }))).toBe("ref_id");
    expect(verdict(claim({ refs: [ref("fact", 1, "Desired amount: $205,000")] }))).toBe("ref_quote");
    expect(verdict(claim({ needed_doc_kind: "project_budget" }))).toBe("needed_not_missing");
  });
  it("drops a blank or over-long sentence, and one holding an ID number the tables refuse", () => {
    expect(verdict(claim({ text: "   " }))).toBe("text_length");
    expect(verdict(claim({ text: `The customer asks for $205,000.${" More.".repeat(100)}` }))).toBe("text_length");
    expect(verdict(claim({ text: "The customer asks for $205,000; EIN 12-3456789." }))).toBe("holds_id");
  });
  // FR-5 (merge review I-2): the funding strip's marker is never saved, in a claim's text or its words of what is missing
  it("drops a claim that writes the strip's [removed] marker", () => {
    expect(verdict(claim({ text: "The customer asks for $205,000, awarded [removed]." }))).toBe("removed_marker");
    expect(verdict(claim({ text: "The customer asks for $205,000, awarded [ Removed ]." }))).toBe("removed_marker"); // FR-5 fix round 1 (F-5)
    expect(verdict(claim({ claim_type: "missing_evidence", text: "The record of [removed] is needed.", refs: [ref("requirement", 20)], needed_other: "the [removed] record" }))).toBe("removed_marker");
  });
});

describe("checkBrief: chains, keys and labels", () => {
  const bad = claim({ key: "a", text: "The customer asks for $250,000." });
  const good = claim({ key: "a" });
  const onA = claim({ key: "b", claim_type: "reasonable_analysis", text: "The request fits the program.", refs: [ref("claim", "a")] });
  const onB = claim({ key: "c", claim_type: "reasonable_analysis", text: "The program suits this customer.", refs: [ref("claim", "b"), ref("claim", "a")] });

  it("drops every claim built on a dropped one, through a chain, and counts each once", () => {
    const out = checkBrief([onB, onA, bad], ctx());
    expect(out.kept).toEqual([]);
    expect(out.dropped).toBe(3);
    expect(out.reasons).toEqual({ numbers_not_in_sources: 1, claim_not_found: 2 });
  });
  it("keeps a claim built on one later in the same answer, and drops one citing itself", () => {
    expect(checkBrief([onB, onA, good], ctx()).kept.map((c) => c.key)).toEqual(["c", "b", "a"]);
    expect(verdict(claim({ key: "self", claim_type: "reasonable_analysis", refs: [ref("claim", "self"), ref("claim", "c0-fact")] }))).toBe("claim_not_found");
  });
  it("never brings a dropped claim back under another label: a key given twice, or already used, keeps nothing", () => {
    const asPattern = claim({ key: "k1", section: "comparable_awards", claim_type: "historical_pattern", text: "Most awards went to small businesses.", refs: [ref("award", 40)] });
    const asAnalysis = claim({ key: "k1", section: "comparable_awards", claim_type: "reasonable_analysis", text: "Awards have often gone to small businesses.", refs: [ref("claim", "c0-pattern")] });
    const out = checkBrief([asPattern, asAnalysis], ctx());
    expect(out.kept).toEqual([]);
    expect(out.reasons).toEqual({ duplicate_key: 2 });
    expect(verdict(claim({ key: "c0-fact" }))).toBe("duplicate_key");
  });

  it("returns the kept claims as given, never changed or relabelled, and counts every dropped one by a reason with no odds word", () => {
    const batch = [
      claim({ key: "m1" }),
      claim({ key: "m2", claim_type: "historical_pattern", text: "Most awards went to small businesses.", refs: [ref("award", 40)] }),
      claim({ key: "m3", claim_type: "reasonable_analysis", text: "Awards have often gone to small businesses.", refs: [ref("claim", "c0-pattern")] }),
      claim({ key: "m4", claim_type: "reasonable_analysis", text: "The funder favors rural applicants.", refs: [ref("claim", "c0-pattern")] }),
      claim({ key: "m5", text: "The customer asks for $250,000." }),
      claim({ key: "m6", claim_type: "missing_evidence", text: "Confirm the amount asked for.", refs: [ref("requirement", 20)], needed_fact_key: "desired_amount" }),
      claim({ key: "m7", claim_type: "official_requirement", text: "Awards are capped at $250,000 per project.", refs: [ref("section", 50, Q_AWARD)] }),
      claim({ key: "m8", claim_type: "reasonable_analysis", text: "This builds on a statement that was removed.", refs: [ref("claim", "m2")] }),
    ];
    const snapshot = structuredClone(batch);
    const out = checkBrief(batch, ctx());
    expect(out.kept.map((c) => c.key)).toEqual(["m1", "m3", "m7"]);
    for (const k of out.kept) expect(batch).toContain(k); // the very objects given
    expect(batch).toEqual(snapshot); // nothing was rewritten
    const droppedKeys = new Set(batch.map((c) => c.key).filter((key) => !out.kept.some((k) => k.key === key)));
    expect(out.kept.some((k) => droppedKeys.has(k.key))).toBe(false);
    expect(out.dropped).toBe(5);
    expect(Object.values(out.reasons).reduce((a, b) => a + b, 0)).toBe(out.dropped);
    for (const reason of Object.keys(out.reasons)) expect(reason).not.toMatch(/%|percent|chance|odds|winning|winners/i);
  });
});

describe("recommendationCap (spec §10.3)", () => {
  const base = { decision: "eligible", closed: false, confidence: "high", modelClaims: 20, dropped: 5, testData: false } as const;
  it("gives decline for an INELIGIBLE decision or a Closed grant", () => {
    expect(recommendationCap({ ...base, decision: "ineligible" })).toBe("decline");
    expect(recommendationCap({ ...base, closed: true })).toBe("decline");
    expect(recommendationCap({ ...base, closed: true, decision: "needs_verification", testData: true })).toBe("decline");
  });
  it("gives investigate for NEEDS VERIFICATION, low or insufficient confidence, test data, or more than a quarter of the model's claims dropped", () => {
    expect(recommendationCap({ ...base, decision: "needs_verification" })).toBe("investigate");
    expect(recommendationCap({ ...base, confidence: "low" })).toBe("investigate");
    expect(recommendationCap({ ...base, confidence: "insufficient" })).toBe("investigate");
    expect(recommendationCap({ ...base, confidence: "test_data" })).toBe("investigate");
    expect(recommendationCap({ ...base, testData: true })).toBe("investigate");
    expect(recommendationCap({ ...base, dropped: 6 })).toBe("investigate");
  });
  it("gives proceed for 5 of 20 dropped with an ELIGIBLE decision and high or medium confidence", () => {
    expect(recommendationCap(base)).toBe("proceed");
    expect(recommendationCap({ ...base, confidence: "medium" })).toBe("proceed");
  });
});
