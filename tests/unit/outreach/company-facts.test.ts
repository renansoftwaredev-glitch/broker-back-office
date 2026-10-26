// Task R6b-1 (Rulings EN418, EN424): the code-owned company facts and their loader.
import { expect, test } from "vitest";
import { COMPANY_FACTS, type CompanyFact, loadCompanyFacts } from "@/lib/outreach/company-facts";

const now = new Date("2026-10-26T12:00:00Z");
const fact = (over: Partial<CompanyFact>): CompanyFact => ({
  id: "company_name", value: "Trifecta", source: "s", confirmedBy: "r", confirmedOn: "2026-10-25", expiresOn: null, ...over,
});

test("company_name is Trifecta, from Renan's decision of 2026-10-25, confirmed by Renan (EN424)", () => {
  expect(loadCompanyFacts(now).find((f) => f.id === "company_name")?.value).toBe("Trifecta");
  expect(COMPANY_FACTS.find((f) => f.id === "company_name")).toEqual({
    id: "company_name", value: "Trifecta", source: "Renan's decision of 2026-10-25", confirmedBy: "Renan", confirmedOn: "2026-10-25", expiresOn: null,
  });
});

test("serves_trade_area and offers facts stay empty until someone confirms them (EN418)", () => {
  expect(COMPANY_FACTS.map((f) => f.id)).toEqual(["company_name"]);
});

test.each(["Trifecta Credit Solutions", "Trifecta Funding", "Trifecta Lending", "Trifecta Loans4Less", "\u{FF34}\u{FF32}\u{FF29}\u{FF26}\u{FF25}\u{FF23}\u{FF34}\u{FF21} \u{FF23}\u{FF32}\u{FF25}\u{FF24}\u{FF29}\u{FF34}", "Trifecta Wealth Partners", "Trifecta Financial", "Tr\u{EF}fecta Cr\u{E9}dit"])(
  "a company_name of %s is refused at load (OB020)",
  (value) => {
    expect(() => loadCompanyFacts(now, [fact({ value })])).toThrow("OB020");
  },
);

test("the brief's case: Trifecta Credit Solutions throws OB020", () => {
  expect(() =>
    loadCompanyFacts(now, [{ id: "company_name", value: "Trifecta Credit Solutions", source: "s", confirmedBy: "r", confirmedOn: "2026-10-25", expiresOn: null }]),
  ).toThrow("OB020");
});

test("a fact past its expiry date does not exist for the writer; one expiring today still does", () => {
  const facts = [
    fact({}),
    fact({ id: "offers:booking", value: "Online booking is live", expiresOn: "2026-10-25" }),
    fact({ id: "offers:reviews", value: "Review requests are live", expiresOn: "2026-10-26" }),
  ];
  expect(loadCompanyFacts(now, facts).map((f) => f.id)).toEqual(["company_name", "offers:reviews"]);
});

test("a fact with no source or no confirmer does not exist for the writer", () => {
  const facts = [fact({}), fact({ id: "offers:booking", value: "v", source: " " }), fact({ id: "offers:reviews", value: "v", confirmedBy: "" })];
  expect(loadCompanyFacts(now, facts).map((f) => f.id)).toEqual(["company_name"]);
});

test("an expired company_name is dropped, never thrown on", () => {
  expect(loadCompanyFacts(now, [fact({ value: "Trifecta Funding", expiresOn: "2026-01-01" })])).toEqual([]);
});
