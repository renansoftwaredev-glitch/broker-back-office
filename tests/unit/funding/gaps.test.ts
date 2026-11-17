// Growth steps (funding F-2 spec §11, F2-G): what the lenders Trifecta works with ask for that a file does not show, in plain words, at most
// 3 lines ranked by how many lenders each holds back, plus the business credit line. C568: every line passes the checks the send runs on a
// marketing email (the claims check on the typed steps, the content gate's Reg Z terms on the rendered text).
import { expect, test } from "vitest";
import { contentCheck } from "@/lib/automation/content";
import { claimProblems } from "@/lib/funding/claims";
import { businessCreditLine, GROWTH_WORDS, growthSteps, recheckOn } from "@/lib/funding/gaps";
import { type Criteria, type DealFacts, type LenderForMatch, RULES } from "@/lib/funding/match";
import { monthsInBusiness } from "@/lib/funding/intake";
import { readiness } from "@/lib/funding/readiness";
import { messageProblems, renderTemplate } from "@/lib/funding/templates";

const TODAY = "2026-11-15";
// every figure a rule can find missing, as the card names it (EN888 2)
const MISSING_ALL = ["months in business", "monthly revenue", "monthly deposits", "average daily balance", "bounced payments in the last 90 days",
  "days with the bank balance below zero in the last 90 days", "current advances", "business type", "state", "industry", "whether a bankruptcy is open",
  "amount asked for", "credit range"];
const criteria = (o: Partial<Criteria> = {}): Criteria => ({
  bankruptcy_rule: null, client_id: 1, created_at: "2026-10-09T00:00:00Z", required_items: [], entity_types: null, excluded_industries: null, excluded_states: null,
  hard_pull_when: null, id: 1, lender_id: 1, max_amount_cents: null, max_dti_bp: null, max_negative_days_90d: null, max_nsfs_90d: null,
  max_positions: null, max_term_months: null, min_amount_cents: null, min_annual_income_cents: null, min_annual_revenue_cents: null,
  min_avg_daily_balance_cents: null, min_avg_deposits_cents: null, min_monthly_revenue_cents: null, min_months: null, min_score: null,
  min_term_months: null, product: "Merchant cash advance", pull_type: null, required_documents: null, score_model: null, sources: {},
  updated_at: "2026-10-09T00:00:00Z", ...o,
});
const deal = (o: Partial<DealFacts> = {}): DealFacts => ({
  product: "Merchant cash advance", amount_cents: 5_000_000, months_in_business: 8, monthly_revenue_cents: 1_820_000, avg_monthly_deposits_cents: 1_820_000,
  nsfs_90d: 3, negative_days_90d: 5, avg_daily_balance_cents: 200_000, positions: 2, entity_type: "Sole proprietorship", state: "FL", industry: "Plumbing",
  open_bankruptcy: true, credit_range: "600-649", openSubmissionLenderIds: [], declinedLenderIds: [], ...o,
});
const lender = (id: number, c: Partial<Criteria>, o: Partial<LenderForMatch> = {}): LenderForMatch => ({
  id, name: `Lender ${id}`, status: "active", hasActiveAgreement: true, bans_double_funding: null, criteria: [criteria({ lender_id: id, ...c })], ...o,
});
const lines = (d: DealFacts, ls: LenderForMatch[]) => growthSteps(d, ls, TODAY).steps.map((s) => s.line);

// one lender failing one rule: [rule, its criteria, the file, the line]
const WORDS: [string, Partial<Criteria>, Partial<DealFacts>, string][] = [
  ["months", { min_months: 12 }, {}, "Reaches 12 months in business on Mar 15, 2027"],
  ["monthly_revenue", { min_monthly_revenue_cents: 2_500_000 }, {}, "Monthly revenue of $25,000 or more · now $18,200"],
  ["annual_revenue", { min_annual_revenue_cents: 30_000_000 }, {}, "Yearly revenue of $300,000 or more · now $218,400"],
  ["deposits", { min_avg_deposits_cents: 2_500_000 }, {}, "Monthly deposits of $25,000 or more · now $18,200"],
  ["daily_balance", { min_avg_daily_balance_cents: 500_000 }, {}, "An average daily balance of $5,000 or more · now $2,000"],
  ["nsfs", { max_nsfs_90d: 1 }, {}, "At most 1 bounced payment in 90 days · now 3"],
  ["nsfs, none allowed", { max_nsfs_90d: 0 }, {}, "No bounced payments in 90 days · now 3"],
  ["negative_days", { max_negative_days_90d: 2 }, {}, "At most 2 days with the bank balance below zero in 90 days · now 5"],
  ["negative_days, none allowed", { max_negative_days_90d: 0 }, {}, "No days with the bank balance below zero in 90 days · now 5"],
  ["positions", { max_positions: 1 }, {}, "Pays down to 1 advance or none · now 2"],
  ["positions, two allowed", { max_positions: 2 }, { positions: 4 }, "Pays down to 2 advances or fewer · now 4"],
  ["positions, none allowed", { max_positions: 0 }, {}, "Pays off every current advance · now 2"],
  ["entity_type", { entity_types: ["LLC", "Corporation"] }, {}, "Business type: LLC or Corporation · now Sole proprietorship"],
  ["bankruptcy", { bankruptcy_rule: "no_open" }, {}, "Has no open bankruptcy · now one is open"],
  ["amount, too much", { min_amount_cents: 500_000, max_amount_cents: 4_000_000 }, {}, "An amount from $5,000 to $40,000 · asked for $50,000"],
  ["amount, too little", { min_amount_cents: 7_500_000 }, {}, "An amount of $75,000 or more · asked for $50,000"],
  ["amount, maximum only", { max_amount_cents: 2_500_000 }, {}, "An amount up to $25,000 · asked for $50,000"],
  ["score", { min_score: 650 }, {}, "A credit score of 650 or higher · you told us 600-649"],
];

test.each(WORDS)("%s: the rule's line in plain words", (_rule, c, d, line) => {
  expect(lines(deal(d), [lender(1, c)])).toEqual([line]);
});

test("every rule the matching reads has its own words, or is named as no step", () => {
  // where the business is and what it does are not steps it can take: never a line
  expect(lines(deal(), [lender(1, { excluded_states: ["FL"] }), lender(2, { excluded_industries: ["Plumbing"] })])).toEqual([]);
  const worded = new Set([...WORDS.map(([rule]) => rule.split(",")[0]), "state", "industry"]);
  expect(Object.keys(RULES).filter((rule) => !worded.has(rule))).toEqual([]);
});

test("only the lenders you work with count: active, with an active agreement, with requirements for the deal's product", () => {
  const others = [
    lender(2, { min_score: 700 }, { hasActiveAgreement: false }),
    ...(["prospect", "applying", "paused", "offboarded"] as const).map((status, i) => lender(3 + i, { min_score: 700 }, { status })),
    lender(9, { min_score: 700, product: "Term loan" }),
  ];
  const result = growthSteps(deal(), [lender(1, { min_months: 12 }), ...others], TODAY);
  expect(result).toMatchObject({ entered: true, of: 1, met: false, steps: [{ line: "Reaches 12 months in business on Mar 15, 2027", lenders: 1 }] });
});

test("every failing rule of every lender, grouped by rule, ranked by how many lenders it holds back, top 3; a tie keeps the rules' order", () => {
  const ls = [
    lender(1, { min_score: 650, max_positions: 1, min_months: 12 }),
    lender(2, { min_score: 680, max_positions: 1 }),
    lender(3, { min_score: 700, min_avg_deposits_cents: 2_500_000, bankruptcy_rule: "no_open" }),
    lender(4, { min_avg_deposits_cents: 3_000_000, bankruptcy_rule: "no_open" }),
  ];
  const result = growthSteps(deal({ open_bankruptcy: false }), ls, TODAY);
  expect(result.of).toBe(4);
  // score holds back 3; positions and deposits 2 each (deposits comes first among the rules); months 1, cut at 3
  expect(result.steps).toEqual([
    { line: "A credit score of 650 or higher · you told us 600-649", lenders: 3, on: null },
    { line: "Monthly deposits of $25,000 or more · now $18,200", lenders: 2, on: null },
    { line: "Pays down to 1 advance or none · now 2", lenders: 2, on: null },
  ]);
});

test("each line names the nearest target among the lenders it holds back", () => {
  const ls = [lender(1, { min_months: 24, max_nsfs_90d: 0, max_amount_cents: 2_000_000 }), lender(2, { min_months: 12, max_nsfs_90d: 2, max_amount_cents: 4_000_000 })];
  expect(lines(deal(), ls)).toEqual([
    "Reaches 12 months in business on Mar 15, 2027",
    "At most 2 bounced payments in 90 days · now 3",
    "An amount up to $40,000 · asked for $50,000",
  ]);
  // an ask too big for one lender and too small for another: the bound closest to the ask
  expect(lines(deal({ amount_cents: 5_000_000 }), [lender(1, { max_amount_cents: 4_500_000 }), lender(2, { min_amount_cents: 7_000_000 })])).toEqual(["An amount up to $45,000 · asked for $50,000"]);
  // the entity types of every lender it holds back, each once
  expect(lines(deal(), [lender(1, { entity_types: ["LLC"] }), lender(2, { entity_types: ["LLC", "S corporation"] })])).toEqual(["Business type: LLC or S corporation · now Sole proprietorship"]);
});

test("the months date: the client's today plus the months still to go, on the same day of the month or its last day", () => {
  const on = (d: Partial<DealFacts>, need: number, today = TODAY) => growthSteps(deal(d), [lender(1, { min_months: need })], today).steps[0];
  expect(on({ months_in_business: 8 }, 12)).toEqual({ line: "Reaches 12 months in business on Mar 15, 2027", lenders: 1, on: "2027-03-15" });
  expect(on({ months_in_business: 11.2 }, 12)?.on).toBe("2026-12-15"); // part of a month counts as a whole one still to go
  expect(on({ months_in_business: 20 }, 24, "2026-10-31")?.on).toBe("2027-02-28");
  expect(on({ months_in_business: 0 }, 1)?.line).toBe("Reaches 1 month in business on Dec 15, 2026");
});

test("I2: an old file's months come from the day the business started (the deal view's call site), so the date does not drift", () => {
  // stated 8 months when the file was entered in 2025; started in Sep 2025, it has 14 months on Nov 15, 2026
  const months = monthsInBusiness("2025-09", new Date(TODAY));
  expect(months).toBe(14);
  expect(lines(deal({ months_in_business: months }), [lender(1, { min_months: 24 })])).toEqual(["Reaches 24 months in business on Sep 15, 2027"]);
  expect(lines(deal({ months_in_business: 8 }), [lender(1, { min_months: 24 })])).toEqual(["Reaches 24 months in business on Mar 15, 2028"]); // the drift
});

test("I1: met only when every lender's every rule holds; a figure not on the deal, or a state or industry excluded, is not met", () => {
  const nothing = { missing: [], excluded: 0, scoreInRange: false };
  expect(growthSteps(deal({ open_bankruptcy: false }), [lender(1, { min_months: 6 })], TODAY)).toEqual({ entered: true, of: 1, steps: [], met: true, ...nothing });
  // a rule the file has no value for is no gap, but the file does not meet it either: named in plain words, in the rules' order
  const missing = growthSteps(deal({ credit_range: null, months_in_business: null }), [lender(1, { min_score: 650, min_months: 12 })], TODAY);
  expect(missing).toEqual({ entered: true, of: 1, steps: [], met: false, ...nothing, missing: ["months in business", "credit range"] });
  // every lender excludes the business's state or industry: no step, not met, counted
  const excluded = growthSteps(deal(), [lender(1, { excluded_states: ["FL"] }), lender(2, { excluded_industries: ["plumbing"] })], TODAY);
  expect(excluded).toEqual({ entered: true, of: 2, steps: [], met: false, ...nothing, excluded: 2 });
  // a step also leaves it unmet
  expect(growthSteps(deal(), [lender(1, { min_months: 12 })], TODAY)).toMatchObject({ met: false, ...nothing });
});

test("EN888 1: some lenders exclude the state or industry: they are counted, and met is worked out over the others", () => {
  const ls = [lender(1, { excluded_states: ["FL"] }), lender(2, { min_months: 6 }), lender(3, { min_avg_deposits_cents: 1_000_000 })];
  expect(growthSteps(deal({ open_bankruptcy: false }), ls, TODAY)).toEqual({ entered: true, of: 3, steps: [], met: true, missing: [], excluded: 1, scoreInRange: false });
  // one of the others still has a gap: not met
  expect(growthSteps(deal(), [...ls, lender(4, { min_months: 12 })], TODAY)).toMatchObject({ met: false, excluded: 1 });
  expect(GROWTH_WORDS.excluded(1, 3)).toBe("1 of 3 lenders you work with do not fund this business's state or industry.");
  expect(GROWTH_WORDS.metOthers).toBe("This business meets every requirement the other lenders you work with have entered.");
});

test("EN888 2: the missing note names what is missing, each once; a score inside the stated range is its own line", () => {
  const ls = [lender(1, { min_avg_deposits_cents: 1_000_000, min_score: 650, min_monthly_revenue_cents: 1_000_000, min_annual_revenue_cents: 9_000_000 })];
  const result = growthSteps(deal({ avg_monthly_deposits_cents: null, credit_range: null, monthly_revenue_cents: null }), ls, TODAY);
  expect(result.missing).toEqual(["monthly revenue", "monthly deposits", "credit range"]); // the yearly figure is read from the monthly one
  expect(GROWTH_WORDS.missing(["monthly deposits", "credit range"])).toBe("Not on this deal yet: monthly deposits, credit range. Add them in Edit deal.");
  // a credit range the pack does not know counts as missing too
  expect(growthSteps(deal({ credit_range: "about 640" }), [lender(1, { min_score: 650 })], TODAY).missing).toEqual(["credit range"]);
  // a lender's minimum inside the stated range (600-649 for a 620 minimum): not missing, its own line, not met
  const inRange = growthSteps(deal({ open_bankruptcy: false }), [lender(1, { min_score: 620 })], TODAY);
  expect(inRange).toEqual({ entered: true, of: 1, steps: [], met: false, missing: [], excluded: 0, scoreInRange: true });
  expect(GROWTH_WORDS.scoreInRange).toBe("A lender's minimum credit score falls inside the range the client gave, so only the exact score can tell.");
  // every rule's missing figure in plain words
  const every = lender(1, {
    min_months: 12, min_monthly_revenue_cents: 1, min_avg_deposits_cents: 1, min_avg_daily_balance_cents: 1, max_nsfs_90d: 1, max_negative_days_90d: 1, max_positions: 1,
    entity_types: ["LLC"], excluded_states: ["CA"], excluded_industries: ["Cannabis"], bankruptcy_rule: "no_open", max_amount_cents: 1, min_score: 650,
  });
  const blank = deal({ months_in_business: null, monthly_revenue_cents: null, avg_monthly_deposits_cents: null, avg_daily_balance_cents: null, nsfs_90d: null, negative_days_90d: null,
    positions: null, entity_type: null, state: null, industry: null, open_bankruptcy: null, amount_cents: null, credit_range: null });
  expect(growthSteps(blank, [every], TODAY).missing).toEqual(MISSING_ALL);
});

test("the empty line: no lender you work with has entered requirements for the deal's product", () => {
  expect(growthSteps(deal(), [], TODAY)).toEqual({ entered: false, of: 0, steps: [], met: false, missing: [], excluded: 0, scoreInRange: false });
  expect(growthSteps(deal(), [lender(1, { min_score: 700, product: "Term loan" })], TODAY).entered).toBe(false);
  expect(growthSteps(deal({ product: null }), [lender(1, { min_score: 700 })], TODAY).entered).toBe(false);
  expect(GROWTH_WORDS.none).toBe("No lender you work with has entered its requirements yet, so there is nothing to compare. Add them on each lender's page.");
  // a file with no product cannot be compared: it says so, never that no lender entered requirements; I3: a funded one cannot get one
  expect(GROWTH_WORDS.noProduct).toBe("This deal has no product yet, so it cannot be compared with what lenders ask for. Add it in Edit deal.");
  expect(GROWTH_WORDS.noProductFunded).toBe(
    "This deal was marked funded without a product, so it cannot be compared with what lenders ask for. Set the product on this business's next deal.",
  );
});

test("the recheck day: the earliest target date, else 90 days from today", () => {
  const ls = [lender(1, { min_months: 12 }), lender(2, { min_months: 10, min_score: 700 })];
  expect(recheckOn(growthSteps(deal(), ls, TODAY).steps, TODAY)).toBe("2027-01-15");
  expect(recheckOn(growthSteps(deal(), [lender(1, { min_score: 700 })], TODAY).steps, TODAY)).toBe("2027-02-13");
  expect(recheckOn([], TODAY)).toBe("2027-02-13");
});

// every business lane item blocked (the checklist's own rules), to tie the words to the checklist's items
const at = <T,>(value: T) => ({ value, as_of: TODAY });
const BLOCKED_ALL = readiness(
  { business: { entity: at(false), ein: at(false), bank_account: at(false), address_phone_consistent: at(false), duns_issued: at(false), payments_past_terms: at(2) } },
  { verifiedTradelines: 0, bureauScorePresent: false, softPullAuthorized: false, documentsReady: null, lender: null, annualIncomeCents: null, monthlyDebtCents: null },
  TODAY,
).business.blockedBy;

test("the business credit line: one plain step for each blocker of the checklist's business lane", () => {
  expect(BLOCKED_ALL).toHaveLength(6);
  expect(businessCreditLine(["D-U-N-S number", "Verified tradelines"])).toBe(
    "Business credit: 2 steps (a business credit file number, and 2 suppliers that report the business's on-time payments)",
  );
  expect(businessCreditLine(["Business bureau score"])).toBe("Business credit: 1 step (a business credit score on file)");
  expect(businessCreditLine([])).toBeNull();
  expect(businessCreditLine(BLOCKED_ALL)).toBe(
    "Business credit: 6 steps (a registered business with its own tax number and bank account, the same address and phone everywhere the business is listed, a business credit file number, 2 suppliers that report the business's on-time payments, a business credit score on file, and every supplier bill paid by its due date)",
  );
});

// every line the module can write, and the card's own words
const EVERY_LINE = [
  ...WORDS.flatMap(([, c, d]) => lines(deal(d), [lender(1, c)])),
  businessCreditLine(BLOCKED_ALL)!,
];
const CARD_WORDS = [GROWTH_WORDS.title("Brightline Plumbing", false), GROWTH_WORDS.title("Brightline Plumbing", true), GROWTH_WORDS.lead, GROWTH_WORDS.none,
  GROWTH_WORDS.met, GROWTH_WORDS.metOthers, GROWTH_WORDS.missing(MISSING_ALL), GROWTH_WORDS.excluded(1, 3), GROWTH_WORDS.scoreInRange, GROWTH_WORDS.noProduct, GROWTH_WORDS.noProductFunded, GROWTH_WORDS.openCredit,
  GROWTH_WORDS.openChecklist, GROWTH_WORDS.noEmail("Dana"), GROWTH_WORDS.email("Dana"), GROWTH_WORDS.recheck("2027-03-01"), GROWTH_WORDS.task("Brightline Plumbing")];

test("plain words only: no industry jargon in any line or in the card", () => {
  expect(EVERY_LINE).toHaveLength(WORDS.length + 1);
  for (const text of [...EVERY_LINE, ...CARD_WORDS]) {
    expect(text, text).not.toMatch(/tradeline|D-U-N-S|DUNS|PAYDEX|Intelliscore|NSF|\bEIN\b|bureau|position|stacking|underwrit|factor rate/i);
  }
});

test("C568: every line passes the send's checks on a marketing email, and so does the email filled with all of them", () => {
  for (const text of [...EVERY_LINE, ...CARD_WORDS]) expect(claimProblems(text), text).toEqual([]);
  for (const line of EVERY_LINE) expect(contentCheck(line, { channel: "email", purpose: "marketing", firstSms: false, businessName: "Trifecta" }), line).toMatchObject({ ok: true });
  const values = { steps: EVERY_LINE.join("\n"), when: "Mar 1, 2027" };
  expect(messageProblems("growth_steps", values)).toEqual([]);
  const { body } = renderTemplate("growth_steps", { ...values, first_name: "Dana", business: "Trifecta" });
  expect(contentCheck(body, { channel: "email", purpose: "marketing", firstSms: false, businessName: "Trifecta" })).toMatchObject({ ok: true });
  // the spec's own example line would have made the email a task (REG_Z_TERM): the reason the lines are worded as they are
  expect(contentCheck("Monthly deposits of $25,000 a month · now $18,200", { channel: "email", purpose: "marketing", firstSms: false, businessName: "Trifecta" })).toEqual({ ok: false, code: "REG_Z_TERM" });
});

test("the card's words", () => {
  expect(GROWTH_WORDS.title("Brightline Plumbing", false)).toBe("What would get Brightline Plumbing funded");
  expect(GROWTH_WORDS.title("Brightline Plumbing", true)).toBe("What would get Brightline Plumbing more funding");
  expect(GROWTH_WORDS.lead).toBe("What the lenders you work with ask for, and where this business stands.");
  expect(GROWTH_WORDS.email("Dana")).toBe("Email Dana the growth steps");
  expect(GROWTH_WORDS.recheck("2027-03-01")).toBe("Recheck on Mar 1, 2027");
  expect(GROWTH_WORDS.task("Brightline Plumbing")).toBe("Recheck Brightline Plumbing for funding");
  expect(GROWTH_WORDS.noEmail("Dana")).toBe("Add Dana's email address to email these steps.");
});
