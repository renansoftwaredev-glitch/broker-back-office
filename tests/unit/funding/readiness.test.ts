import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { saveReadinessInputs } from "@/lib/actions/readiness";
import { loadReadinessFacts } from "@/lib/data/readiness";
import { claimProblems } from "@/lib/funding/claims";
import { ReadinessCard } from "@/components/funding/readiness-card";
import { HOW_TO_FIX, INPUT_ITEMS, type Lane, laneText, READINESS_LABEL, READINESS_WORDS, readiness, type ReadinessFacts, type ReadinessInputs, type ReadinessLane, readinessLanes } from "@/lib/funding/readiness";
import { fake } from "../actions/fake-supabase";

const TODAY = "2026-10-09";
const at = (as_of: string) => <T>(value: T) => ({ value, as_of });
const now = at(TODAY);
const facts: ReadinessFacts = {
  verifiedTradelines: 0,
  bureauScorePresent: false,
  softPullAuthorized: false,
  documentsReady: null,
  lender: null,
  annualIncomeCents: null,
  monthlyDebtCents: null,
};
// every input entered today, every sourced rule met
const allReady: ReadinessInputs = {
  personal: {
    total_utilization: now(0.3),
    max_card_utilization: now(0.3),
    open_negative_items: now(0),
    report_reviewed_on: now("2026-10-01"),
    open_errors: now(0),
    hard_inquiries_12m: now(3),
    recent_accounts: now(1),
    score: now({ score: 712, bureau: "Experian", model: "FICO 8" }),
  },
  business: {
    entity: now(true),
    ein: now(true),
    bank_account: now(true),
    address_phone_consistent: now(true),
    duns_issued: now(true),
    payments_past_terms: now(0),
    years_in_business: now(2.5),
  },
};
const lender = { name: "Discover", max_dti_bp: 3600, min_annual_income_cents: 2_500_000 };
const readyFacts: ReadinessFacts = { ...facts, verifiedTradelines: 2, bureauScorePresent: true, softPullAuthorized: true, documentsReady: true, lender, annualIncomeCents: 12_000_000, monthlyDebtCents: 300_000 };
const labels = (lane: Lane) => lane.shown.map((s) => s.label);

test("the label is the spec's text, word for word", () =>
  expect(READINESS_LABEL).toBe(
    "Trifecta readiness checklist. An internal Trifecta convention. It is not a credit score, not a lender or issuer score, and not a prediction or promise of approval.",
  ));

test("with every rule met, each lane is all ready and the lane text is N of M", () => {
  const result = readiness(allReady, readyFacts, TODAY);
  expect(result.label).toBe(READINESS_LABEL);
  expect(result.personal).toMatchObject({ ready: 8, total: 8, blockers: [], notYet: [], stale: [] });
  expect(result.business).toMatchObject({ ready: 6, total: 6, blockers: [], notYet: [], stale: [] });
  expect(laneText("Personal", result.personal)).toBe("Personal: 8 of 8 ready");
  expect(laneText("Business", readiness({}, facts, TODAY).business)).toBe("Business: 0 of 6 ready");
});

test("utilization is ready at 30% and a blocker at 31%", () => {
  const personal = (total: number, card: number) =>
    readiness({ personal: { ...allReady.personal, total_utilization: now(total), max_card_utilization: now(card) } }, readyFacts, TODAY).personal;
  expect(personal(0.3, 0.3)).toMatchObject({ ready: 8, blockers: [] });
  expect(personal(0.31, 0.3)).toMatchObject({ ready: 7, total: 8, blockers: ["Total utilization is 31%, above 30%"] });
  expect(personal(0.3, 0.31)).toMatchObject({ ready: 7, blockers: ["Highest card utilization is 31%, above 30%"] });
});

test("negative items, report errors, the soft-pull authorization and the lender's documents are blockers in words", () => {
  const personal = readiness(
    { personal: { ...allReady.personal, open_negative_items: now(2), open_errors: now(1) } },
    { ...readyFacts, softPullAuthorized: false, documentsReady: false },
    TODAY,
  ).personal;
  expect(personal.blockers).toEqual(["2 open late or collection items", "1 report error still open", "Documents for Discover are not all on file", "No soft-pull authorization on file"]);
  expect(personal.ready).toBe(4);
});

test("Task 24: the chosen lender's missing documents are named by their labels", () => {
  const personal = readiness(allReady, { ...readyFacts, documentsReady: false, missingDocuments: ["Bank statement", "Tax return"] }, TODAY).personal;
  expect(personal.blockers).toEqual(["Documents for Discover are not all on file: Bank statement, Tax return"]);
});

test("hard inquiries, recent accounts, score and years show without pass or fail", () => {
  const result = readiness(allReady, readyFacts, TODAY);
  expect(result.personal.shown).toEqual([
    { label: "Hard inquiries in the last 12 months", value: "3 (as of Oct 9, 2026)" },
    { label: "Accounts opened recently", value: "1 (as of Oct 9, 2026)" },
    { label: "Score on file", value: "712, Experian, FICO 8 (as of Oct 9, 2026)" },
  ]);
  expect(result.business.shown).toEqual([{ label: "Years in business", value: "2.5 (as of Oct 9, 2026)" }]);
  // not in ready or total: the counts are the same with or without them
  const without = readiness(
    { personal: { ...allReady.personal, hard_inquiries_12m: undefined, recent_accounts: undefined, score: undefined }, business: { ...allReady.business, years_in_business: undefined } },
    readyFacts,
    TODAY,
  );
  expect([without.personal.ready, without.personal.total, without.business.ready, without.business.total]).toEqual([8, 8, 6, 6]);
  expect(labels(without.personal)).toEqual([]);
  expect(labels(without.business)).toEqual([]);
});

test("an input 31 days old needs refresh and is not ready", () => {
  const old = at("2026-09-08"); // 31 days before TODAY
  const edge = at("2026-09-09"); // 30 days: still fresh
  const result = readiness(
    { personal: { ...allReady.personal, total_utilization: old(0.1), max_card_utilization: edge(0.1) }, business: { ...allReady.business, ein: old(true), years_in_business: old(3) } },
    readyFacts,
    TODAY,
  );
  expect(result.personal).toMatchObject({ ready: 7, total: 8, blockers: [], stale: ["Total utilization: needs refresh"] });
  expect(result.business).toMatchObject({ ready: 5, total: 6, stale: ["Business entity, EIN and bank account: needs refresh", "Years in business: needs refresh"] });
  // a stale input is not judged, even when its value would be a blocker
  expect(readiness({ personal: { total_utilization: old(0.9) } }, facts, TODAY).personal.blockers).not.toContain("Total utilization is 90%, above 30%");
  // the refresh age is a setting
  expect(readiness({ personal: { total_utilization: old(0.1) } }, facts, TODAY, { minVerified: 2, refreshDays: 31 }).personal.stale).toEqual([]);
});

test("the report review is judged by the review date itself, not by when it was entered", () => {
  const review = (reviewedOn: string) =>
    readiness({ personal: { ...allReady.personal, report_reviewed_on: now(reviewedOn) } }, readyFacts, TODAY).personal;
  expect(review("2026-09-09")).toMatchObject({ ready: 8, stale: [] }); // reviewed 30 days ago, entered today
  expect(review("2026-09-08")).toMatchObject({ ready: 7, stale: ["Report reviewed and errors disputed: needs refresh"] }); // 31 days ago
});

test("an input not entered yet is not judged", () => {
  const { personal, business } = readiness({}, facts, TODAY);
  expect(personal.notYet).toEqual([
    "Total utilization: not entered yet",
    "Highest card utilization: not entered yet",
    "Open late or collection items: not entered yet",
    "Report reviewed and errors disputed: not entered yet",
    "Documents for the lender: needs a chosen lender",
    "Debt-to-income: needs a chosen lender",
    "Minimum income: needs a chosen lender",
  ]);
  expect(personal.blockers).toEqual(["No soft-pull authorization on file"]);
  expect(business.blockers).toEqual(["0 verified tradelines, 2 needed", "No business bureau score on file yet"]);
  expect(business.notYet).toEqual([
    "Business entity, EIN and bank account: not entered yet",
    "Address and phone consistent: not entered yet",
    "D-U-N-S number: not entered yet",
    "Payments past terms: not entered yet",
  ]);
  // a cleared input (null) is not entered either
  expect(readiness({ personal: { total_utilization: null }, business: { ...allReady.business, ein: null } }, readyFacts, TODAY)).toMatchObject({
    personal: { notYet: expect.arrayContaining(["Total utilization: not entered yet"]) },
    business: { ready: 5, notYet: ["Business entity, EIN and bank account: not entered yet"] },
  });
});

test("debt-to-income waits for a chosen lender, then compares with its stored maximum", () => {
  const income = { annualIncomeCents: 12_000_000 }; // $10,000 a month
  const dti = (monthlyDebtCents: number, chosen: ReadinessFacts["lender"]) => readiness(allReady, { ...readyFacts, ...income, monthlyDebtCents, lender: chosen }, TODAY).personal;
  expect(dti(300_000, null).notYet).toContain("Debt-to-income: needs a chosen lender");
  expect(dti(300_000, lender)).toMatchObject({ ready: 8, blockers: [] }); // 3,000 / 10,000 = 30%, at or below 36%
  expect(dti(360_000, lender)).toMatchObject({ ready: 8, blockers: [] }); // 36%: at the maximum
  expect(dti(400_000, lender).blockers).toEqual(["Debt-to-income is 40%, above Discover's stated maximum of 36%"]); // 4,000 / 10,000
  expect(dti(300_000, { ...lender, max_dti_bp: null }).notYet).toEqual(["Debt-to-income: Discover states no maximum"]);
  expect(readiness(allReady, { ...readyFacts, monthlyDebtCents: null }, TODAY).personal.notYet).toEqual(["Debt-to-income: needs the client's stated income and monthly debts"]);
});

test("minimum income compares only with the chosen lender's stored minimum", () => {
  const income = (annualIncomeCents: number | null, chosen: ReadinessFacts["lender"] = lender) => readiness(allReady, { ...readyFacts, annualIncomeCents, monthlyDebtCents: 0, lender: chosen }, TODAY).personal;
  expect(income(2_500_000)).toMatchObject({ ready: 8, blockers: [] });
  expect(income(2_000_000).blockers).toEqual(["Stated annual income of $20,000.00 is below Discover's stated minimum of $25,000.00"]);
  expect(income(2_000_000, { ...lender, min_annual_income_cents: null }).notYet).toEqual(["Minimum income: Discover states no minimum"]);
  expect(income(null).notYet).toEqual(["Debt-to-income: needs the client's stated income and monthly debts", "Minimum income: needs the client's stated income"]);
});

test("business: two verified tradelines are ready, one is a blocker", () => {
  const business = (verifiedTradelines: number, minVerified?: number) =>
    readiness(allReady, { ...readyFacts, verifiedTradelines }, TODAY, minVerified === undefined ? undefined : { minVerified, refreshDays: 30 }).business;
  expect(business(2)).toMatchObject({ ready: 6, blockers: [] });
  expect(business(1)).toMatchObject({ ready: 5, blockers: ["1 verified tradeline, 2 needed"] });
  expect(business(2, 3).blockers).toEqual(["2 verified tradelines, 3 needed"]); // the count is a setting
});

test("business: the sources' six items, entity, EIN and bank account being one", () => {
  const business = readiness(
    {
      business: {
        entity: now(false),
        ein: now(false),
        bank_account: now(false),
        address_phone_consistent: now(false),
        duns_issued: now(false),
        payments_past_terms: now(1),
      },
    },
    { ...readyFacts, bureauScorePresent: false },
    TODAY,
  ).business;
  expect(business.blockers).toEqual([
    "No business entity, EIN or business bank account yet",
    "Address and phone are not consistent everywhere yet",
    "No D-U-N-S number issued yet",
    "No business bureau score on file yet",
    "1 payment past terms",
  ]);
  expect(business).toMatchObject({ ready: 1, total: 6 }); // the verified tradelines
});

test("entity, EIN and bank account are ready only when all three are, and the blocker names the missing parts", () => {
  const first = (entity: boolean, ein: boolean, bank: boolean) =>
    readiness({ business: { ...allReady.business, entity: now(entity), ein: now(ein), bank_account: now(bank) } }, readyFacts, TODAY).business;
  expect(first(true, true, true)).toMatchObject({ ready: 6, blockers: [] });
  expect(first(true, false, false)).toMatchObject({ ready: 5, blockers: ["No EIN or business bank account yet"] });
  expect(first(true, true, false).blockers).toEqual(["No business bank account yet"]);
  expect(first(false, true, true).blockers).toEqual(["No business entity yet"]);
});

test("the result is counts and words, never a number out of 100", () => {
  expect(JSON.stringify(readiness({}, facts, TODAY))).not.toMatch(/"score":\s*\d|percent/);
  const full = JSON.stringify(readiness(allReady, readyFacts, TODAY));
  expect(full).not.toMatch(/"score":\s*\d|percent|out of 100|\/100/i);
  const result = readiness(allReady, readyFacts, TODAY);
  expect(Object.keys(result).sort()).toEqual(["business", "label", "personal"]);
  expect(Object.keys(result.personal).sort()).toEqual(["blockedBy", "blockers", "notYet", "notYetBy", "ready", "shown", "stale", "total"]);
});

test("every word the card shows passes the claims check", () => {
  const results = [
    readiness({}, facts, TODAY),
    readiness(allReady, readyFacts, TODAY),
    readiness({ personal: { ...allReady.personal, total_utilization: at("2026-01-01")(0.5) } }, { ...readyFacts, lender: { ...lender, max_dti_bp: null } }, TODAY),
  ];
  const words = [READINESS_LABEL, ...Object.values(READINESS_WORDS), ...results.flatMap((r) => [r.personal, r.business].flatMap((l) => [...l.blockers, ...l.notYet, ...l.stale, ...l.shown.flatMap((s) => [s.label, s.value])]))];
  expect(words.filter((w) => claimProblems(w).length > 0)).toEqual([]);
});

// ---------------------------------------------------------------- saveReadinessInputs

describe("saveReadinessInputs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-09T03:30:00Z")); // 22:30 on Oct 8 in Chicago
    fake.reset();
    fake.ok("clients.select", { timezone: "America/Chicago" });
    fake.ok("rpc.save_readiness_inputs", 12);
  });
  afterEach(() => vi.useRealTimers());

  const save = (inputs: unknown) => saveReadinessInputs({ client_id: 7, contact_id: 5, inputs });
  const bad = async (inputs: unknown) => {
    const result = await save(inputs);
    expect(result.ok).toBe(false);
    return result.ok ? {} : (result.fieldErrors ?? {});
  };

  test("sends the entered inputs to save_readiness_inputs, which merges them lane by lane in the database (FR38)", async () => {
    const entered = { personal: { total_utilization: { value: 0.2, as_of: "2026-10-08" } }, business: { ein: { value: true, as_of: "2026-10-08" } } };
    expect(await save(entered)).toEqual({ ok: true, data: { contact_id: 5 } });
    expect(fake.one("rpc.save_readiness_inputs").payload).toEqual({ p_client_id: 7, p_contact_id: 5, p_inputs: entered });
    expect(fake.all("readiness_inputs.select")).toEqual([]); // no read, merge and write in TypeScript
    expect(fake.all("readiness_inputs.upsert")).toEqual([]);
  });

  test("a cleared input goes as null, for the database to drop", async () => {
    await save({ personal: { score: null } });
    expect(fake.one("rpc.save_readiness_inputs").payload).toEqual({ p_client_id: 7, p_contact_id: 5, p_inputs: { personal: { score: null } } });
  });

  test("validates every input before any call: ranges, whole numbers, dates and unknown keys", async () => {
    expect(await bad({ personal: { total_utilization: { value: 1.2, as_of: "2026-10-08" } } })).toEqual({ "inputs.personal.total_utilization.value": "Enter a number from 0 to 100" });
    expect(await bad({ personal: { open_errors: { value: 1.5, as_of: "2026-10-08" } } })).toEqual({ "inputs.personal.open_errors.value": "Enter a whole number, 0 or more" });
    expect(await bad({ personal: { open_errors: { value: 1, as_of: "Oct 8" } } })).toEqual({ "inputs.personal.open_errors.as_of": "Use a date" });
    expect(Object.keys(await bad({ personal: { credit_score_out_of_100: { value: 70, as_of: "2026-10-08" } } }))).toEqual(["inputs.personal"]);
    expect(Object.keys(await bad({ personal: { score: { value: { score: 712, bureau: "", model: "FICO 8" }, as_of: "2026-10-08" } } }))).toEqual(["inputs.personal.score.value.bureau"]);
    expect(fake.calls).toEqual([]);
  });

  test("a blank score with its bureau and model is refused on the score, and nothing is saved", async () => {
    expect(await bad({ personal: { score: { value: { score: "", bureau: "Experian", model: "FICO 8" }, as_of: "2026-10-08" } } })).toEqual({
      "inputs.personal.score.value.score": "Enter the score as a whole number",
    });
    expect(fake.calls).toEqual([]);
  });

  test("an input dated after the client's today is refused", async () => {
    const result = await save({ business: { ein: { value: true, as_of: "2026-10-09" } } }); // still Oct 8 in Chicago
    expect(result).toMatchObject({ ok: false, fieldErrors: { as_of: "Use today or an earlier date" } });
    expect(fake.all("rpc.save_readiness_inputs")).toEqual([]);
  });

  test("a report reviewed after the client's today is refused on its field", async () => {
    expect(await bad({ personal: { report_reviewed_on: { value: "2026-10-09", as_of: "2026-10-08" } } })).toEqual({
      "inputs.personal.report_reviewed_on.value": "Use today or an earlier date",
    });
    expect(fake.all("rpc.save_readiness_inputs")).toEqual([]);
    expect(await save({ personal: { report_reviewed_on: { value: "2026-10-08", as_of: "2026-10-08" } } })).toEqual({ ok: true, data: { contact_id: 5 } });
  });

  test("nothing entered is refused", async () => {
    expect(await save({ personal: {} })).toEqual({ ok: false, error: "Enter at least one input to save." });
    expect(fake.calls).toEqual([]);
  });

  test("database refusals are plain words", async () => {
    const one = { business: { ein: { value: true, as_of: "2026-10-08" } } };
    fake.fail("rpc.save_readiness_inputs", { code: "23503", message: "raw" });
    expect(await save(one)).toEqual({ ok: false, error: "A linked record does not exist for this client." });
    fake.fail("rpc.save_readiness_inputs", { code: "CR020", message: "raw" });
    expect(await save(one)).toEqual({ ok: false, error: "Sensitive number: store it in the vault" });
    fake.ok("rpc.save_readiness_inputs", null);
    expect(await save(one)).toEqual({ ok: false, error: "Contact not found." });
    fake.ok("clients.select", null);
    expect(await save(one)).toEqual({ ok: false, error: "Client not found." });
  });
});

// ---------------------------------------------------------------- loadReadinessFacts

describe("loadReadinessFacts", () => {
  beforeEach(() => fake.reset());
  // each deal arrives with its tradelines and their reports (one embedded read, B2)
  const deal = (id: number, key: string, created_at: string, custom: Record<string, unknown> = {}, reports: number[][] = []) =>
    ({ id, created_at, custom, pipelines: { key }, tradelines: reports.map((ids) => ({ tradeline_reports: ids.map((r) => ({ id: r })) })) });
  const grant = (id: number, status: string, captured_at: string, scope: Record<string, unknown>, revokes_id: number | null = null) =>
    ({ id, contact_id: 5, kind: "credit_pull", status, revokes_id, captured_at, scope });

  test("reads the contact's deals, verified tradelines, a business bureau score, an in-force soft-pull authorization and the newest personal figures", async () => {
    fake.ok("opportunities.select", [
      deal(1, "business_credit", "2026-09-01T00:00:00Z", { paydex: 80 }, [[1], []]),
      deal(2, "business_credit", "2026-09-02T00:00:00Z", {}, [[2, 3]]),
      // a tradeline on a deal that is not business credit is not counted
      deal(3, "personal_funding", "2026-09-01T00:00:00Z", { annual_income_stated: 9_000_000, monthly_debt_stated: 100_000 }, [[4]]),
      deal(4, "personal_funding", "2026-10-01T00:00:00Z", { annual_income_stated: 12_000_000, monthly_debt_stated: 300_000 }),
      deal(5, "business_funding", "2026-10-02T00:00:00Z", { annual_income_stated: 1 }),
    ]);
    fake.ok("authorizations.select", [grant(10, "granted", "2026-09-01T00:00:00Z", { pull_type: "soft" })]);
    const supabase = fake.client() as never;
    expect(await loadReadinessFacts(supabase, 7, 5, null)).toEqual({
      verifiedTradelines: 2,
      bureauScorePresent: true,
      softPullAuthorized: true,
      documentsReady: null,
      lender: null,
      annualIncomeCents: 12_000_000,
      monthlyDebtCents: 300_000,
    });
    expect(fake.one("opportunities.select").filters).toEqual(expect.arrayContaining([["match", { client_id: 7, contact_id: 5 }]]));
    expect(fake.all("tradelines.select")).toEqual([]); // no second read: the reports came with the deals
    expect(fake.one("authorizations.select").filters).toEqual(expect.arrayContaining([["match", { client_id: 7, contact_id: 5, kind: "credit_pull" }]]));
  });

  test("a hard-pull or revoked authorization is not a soft-pull authorization; no business credit deal reads no tradelines", async () => {
    fake.ok("opportunities.select", []);
    const supabase = fake.client() as never;
    fake.ok("authorizations.select", [grant(10, "granted", "2026-09-01T00:00:00Z", { pull_type: "hard" })]);
    expect(await loadReadinessFacts(supabase, 7, 5, null)).toMatchObject({ verifiedTradelines: 0, bureauScorePresent: false, softPullAuthorized: false, annualIncomeCents: null });
    fake.ok("authorizations.select", [grant(10, "granted", "2026-09-01T00:00:00Z", { pull_type: "soft" }), grant(11, "revoked", "2026-09-02T00:00:00Z", {}, 10)]);
    expect((await loadReadinessFacts(supabase, 7, 5, lender)).softPullAuthorized).toBe(false);
    expect(fake.all("tradelines.select")).toEqual([]);
  });

  test("Task 25 carry 11: once a lender is chosen, a soft pull counts only when it names that lender, or names no lender", async () => {
    fake.ok("opportunities.select", []);
    const supabase = fake.client() as never;
    const chosen = { ...lender, id: 8 };
    const at = "2026-09-01T00:00:00Z";
    const cases: [Record<string, unknown>, boolean][] = [
      [{ pull_type: "soft" }, true],
      [{ pull_type: "soft", lender_ids: [8], lender_names: ["Discover"] }, true],
      [{ pull_type: "soft", lender_names: ["Discover"] }, true],
      [{ pull_type: "soft", lender_ids: [9], lender_names: ["Discover"] }, false], // by id: another lender, whatever its name was
      [{ pull_type: "soft", lender_names: ["Chase"] }, false],
      [{ pull_type: "hard", lender_ids: [8], lender_names: ["Discover"] }, false],
    ];
    for (const [scope, counts] of cases) {
      fake.ok("authorizations.select", [grant(10, "granted", at, scope)]);
      expect((await loadReadinessFacts(supabase, 7, 5, chosen)).softPullAuthorized, JSON.stringify(scope)).toBe(counts);
    }
    // the contact page chooses no lender: any soft pull in force counts there
    fake.ok("authorizations.select", [grant(10, "granted", at, { pull_type: "soft", lender_names: ["Chase"] })]);
    expect((await loadReadinessFacts(supabase, 7, 5, null)).softPullAuthorized).toBe(true);
  });

  test("Task 24: the chosen lender's documents verdict and missing labels pass through", async () => {
    fake.ok("opportunities.select", []);
    fake.ok("authorizations.select", []);
    const supabase = fake.client() as never;
    expect(await loadReadinessFacts(supabase, 7, 5, lender, { ready: false, missing: ["Tax return"] })).toMatchObject({ lender, documentsReady: false, missingDocuments: ["Tax return"] });
    expect(await loadReadinessFacts(supabase, 7, 5, lender, { ready: true, missing: [] })).toMatchObject({ documentsReady: true });
  });
});

// Task 36 (FR58): the checklist on a business funding deal judges the business lane; the label stays word for word.
describe("readiness on the deal page", () => {
  const result = readiness(allReady, facts, TODAY);
  const card = (lanes?: readonly ReadinessLane[]) =>
    renderToStaticMarkup(createElement(ReadinessCard, { clientId: 3, contactId: 7, today: TODAY, result, inputs: {}, ...(lanes ? { lanes } : {}) }));

  test("the deals that show it, and their lanes: business funding judges the business", () => {
    expect(readinessLanes("business_funding")).toEqual(["business"]);
    for (const key of ["personal_funding", "credit_repair"]) expect(readinessLanes(key), key).toEqual(["personal", "business"]);
    expect(readinessLanes("business_credit")).toEqual(["business", "personal"]); // F2-J (EN941, 7): the lane that fits the product first
    for (const key of ["sales", "", "toString", "__proto__"]) expect(readinessLanes(key), key).toBeNull();
  });

  test("a business-lane card shows the label and the business lane, and asks only for the business inputs", () => {
    const html = card(["business"]);
    expect(html).toContain(READINESS_LABEL);
    expect(html).toContain(laneText("Business", result.business));
    expect(html).not.toContain("Personal:");
    expect(html).toContain(">Business</legend>");
    expect(html).not.toContain(">Personal</legend>");
    expect(html).not.toContain("Total utilization (%)");
    expect(html).toContain("D-U-N-S number issued");
    expect(html).toMatch(/<form[^>]*method="post"/);
  });

  test("with no lanes given the card shows both, as before", () => {
    const html = card();
    expect(html).toContain(laneText("Personal", result.personal));
    expect(html).toContain(laneText("Business", result.business));
    expect(html).toContain(">Personal</legend>");
  });
});

// Task 98-3e: each blocker carries its checklist item, so the card offers where to fix it: the inputs form for an item the inputs hold,
// the page's own place (`fixes`) for one that reads the file's facts; the lane's count is drawn as a bar beside its words.
test("blockers name their item; the card offers Update the inputs or the page's fix, and draws the count as a bar", () => {
  const result = readiness(
    { ...allReady, personal: { ...allReady.personal, total_utilization: now(0.31) } },
    { ...readyFacts, softPullAuthorized: false, verifiedTradelines: 0 },
    TODAY,
  );
  expect(result.personal.blockedBy).toEqual(["Total utilization", "Soft-pull authorization"]);
  expect(result.business.blockedBy).toEqual(["Verified tradelines"]);
  expect(result.personal.blockers).toHaveLength(result.personal.blockedBy.length);
  const html = renderToStaticMarkup(
    createElement(ReadinessCard, {
      clientId: 1, contactId: 2, today: TODAY, result, inputs: allReady,
      fixes: { "Soft-pull authorization": { label: "Request documents", href: "#documents" } },
    }),
  );
  expect(html).toContain(">Update the inputs</button>");
  expect(html).toMatch(/<a [^>]*href="#documents"[^>]*>Request documents<\/a>/);
  expect(html).toContain('style="width:75%"'); // Personal: 6 of 8 ready
  expect(claimProblems(html.replace(/<[^>]+>/g, " "))).toEqual([]);
});

// Task 98-3 review m1: a blocker or an item not judged yet is never a dead end. Each item either reads the card's own inputs ("Update the
// inputs") or has a "How to fix" line naming where to go; a page can give a link instead (`fixes`), such as the deal's own Edit deal panel.
test("every item that can block or wait has a way to fix it: the inputs, a link the page gives, or a How to fix line", () => {
  const all = readiness({}, { ...facts, softPullAuthorized: false, verifiedTradelines: 0, bureauScorePresent: false }, TODAY);
  const names = new Set([...all.personal.blockedBy, ...all.personal.notYetBy, ...all.business.blockedBy, ...all.business.notYetBy]);
  expect(names.size).toBe(14); // every item of both lanes
  for (const name of names) expect(INPUT_ITEMS.includes(name) || Object.hasOwn(HOW_TO_FIX, name), name).toBe(true);
  for (const words of Object.values(HOW_TO_FIX)) expect(claimProblems(words), words).toEqual([]);
  const html = renderToStaticMarkup(
    createElement(ReadinessCard, { clientId: 1, contactId: 2, today: TODAY, result: all, inputs: {}, fixes: { "Business bureau score": { label: "Edit deal", href: "#panel-edit" } } }),
  ).replace(/&#x27;/g, "'");
  expect(html).toMatch(/<a [^>]*href="#panel-edit"[^>]*>Edit deal<\/a>/); // a link the page gives wins over the How to fix line
  expect(html).toContain(`How to fix: ${HOW_TO_FIX["Soft-pull authorization"]}`);
  expect(html).toContain(`How to fix: ${HOW_TO_FIX["Debt-to-income"]}`); // a row not judged yet gets its way too
  expect(html.match(/>Update the inputs<\/button>/g)?.length).toBe(all.personal.notYetBy.concat(all.business.notYetBy).filter((n) => INPUT_ITEMS.includes(n)).length);
});
