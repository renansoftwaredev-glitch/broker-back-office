// The fee agreement (F2-B, funding F-2 spec §5.2 (a); broker P0 Task 12): a template of 7 clauses each broker fills with its company and
// numbers, published once per copy (public.fee_agreement_publish). The pgTAP file publishes the fixture's terms as an Acme agreement.
import { readFileSync } from "node:fs";
import { expect, it, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { AGREEMENT_KEYS, FEE_AGREEMENT_TEMPLATE, FEE_AGREEMENT_TITLE, initialsProblem, isAgreementScope, isAgreementShaped, renderFeeAgreement } from "@/lib/funding/fee-agreement";
import fixture from "../../fixtures/funding/fee-agreement-terms.json";

const ACME = { company: "Acme Funding LLC", feePercent: 10, dueBusinessDays: 2, lateDollarsPerBusinessDay: 25, lateMaxBusinessDays: 100, nonCircumventionDays: 120 };

it("renders the broker's terms", () => {
  const { clauses, terms } = renderFeeAgreement(ACME, 1);
  expect(clauses).toHaveLength(7);
  expect(clauses[0]!.startsWith("I agree that Acme Funding LLC has a loan funding contingency fee of 10% of the total loan amount.")).toBe(true);
  expect(clauses[6]).toBe("I understand that there will be a late fee of $25.00 per business day if I am not able to make payment within 2 business days of receiving access to the funds.");
  expect(clauses.join(" ")).not.toMatch(/trifecta|fastapppros|\{/i);
  expect(terms).toEqual({ fee_bp: 1000, fee_basis: "funded_amount", due_business_days: 2, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 1 });
});

it("puts the non-circumvention days and the version where they belong", () => {
  const { clauses, terms } = renderFeeAgreement({ ...ACME, nonCircumventionDays: 90 }, 3);
  expect(clauses[1]).toContain("for up to 90 days from ending service with Acme Funding LLC.");
  expect(clauses[3]).toContain("for up to 90 days regarding an unsecured loan");
  expect(terms.agreement_version).toBe(3);
});

it("turns 12.5% into 1250 basis points and $7.50 into 750 cents", () => {
  const { clauses, terms } = renderFeeAgreement({ ...ACME, feePercent: 12.5, lateDollarsPerBusinessDay: 7.5 }, 1);
  expect(terms.fee_bp).toBe(1250);
  expect(terms.late_cents_per_business_day).toBe(750);
  expect(clauses[0]).toContain("fee of 12.5% of the total loan amount");
  expect(clauses[6]).toContain("a late fee of $7.50 per business day");
});

it("matches only the exact terms", () => {
  const { terms } = renderFeeAgreement(ACME, 1);
  expect(isAgreementScope(terms, terms)).toBe(true);
  expect(isAgreementScope({ ...terms }, terms)).toBe(true);
  expect(isAgreementScope({ ...terms, fee_bp: 900 }, terms)).toBe(false);
  expect(isAgreementScope({ ...terms, extra: 1 }, terms)).toBe(false);
  expect(isAgreementScope({ fee_bp: 1000, fee_basis: "funded_amount" }, terms)).toBe(false);
  expect(isAgreementScope(null, terms)).toBe(false);
});

it("knows an agreement's terms by their shape, whichever version (Task 13)", () => {
  const { terms } = renderFeeAgreement(ACME, 1);
  expect(isAgreementShaped(terms)).toBe(true);
  expect(isAgreementShaped({ ...terms, agreement_version: 4, fee_bp: 1250 })).toBe(true);
  expect(isAgreementShaped({ fee_bp: 1000, fee_basis: "funded_amount" })).toBe(false);
  expect(isAgreementShaped({ ...terms, extra: 1 })).toBe(false);
  expect(isAgreementShaped({ ...terms, fee_basis: "net_disbursed" })).toBe(false);
  expect(isAgreementShaped({ ...terms, agreement_version: 0 })).toBe(false);
  expect(isAgreementShaped({ ...terms, due_business_days: "2" })).toBe(false);
  expect(isAgreementShaped(null)).toBe(false);
});

test("the template has 7 clauses with every placeholder filled by renderFeeAgreement", () => {
  expect(FEE_AGREEMENT_TEMPLATE).toHaveLength(7);
  expect(FEE_AGREEMENT_TEMPLATE.join(" ")).not.toMatch(/trifecta|fastapppros/i);
  expect(new Set(FEE_AGREEMENT_TEMPLATE.join(" ").match(/\{[a-z_]+\}/g))).toEqual(new Set(["{company}", "{fee_percent}", "{due_days}", "{late_dollars}", "{noncirc_days}"]));
  expect(FEE_AGREEMENT_TITLE).toBe("Fee agreement");
  expect(AGREEMENT_KEYS).toEqual(["due_business_days", "late_cents_per_business_day", "late_max_business_days", "agreement_version"]);
});

test("G6: the rendered clauses pass the claims check, so the exemption reaches no other text", () => {
  for (const clause of renderFeeAgreement(ACME, 1).clauses) expect(claimProblems(clause), clause.slice(0, 40)).toEqual([]);
});

test("the fixture is the Acme terms, and the pgTAP file publishes them", () => {
  expect(renderFeeAgreement(ACME, 1).terms).toEqual(fixture);
  const pg = readFileSync("supabase/tests/funding_f2_agreement.test.sql", "utf8");
  const literal = pg.match(/-- fee-agreement-terms\.json[^\n]*\n[^']*'(\{[^']*\})'/);
  expect(literal).not.toBeNull();
  expect(JSON.parse(literal![1]!)).toEqual(fixture);
});

test("initials: 1 to 10 printable characters with a letter; else the INITIALS words", () => {
  for (const ok of ["DW", "D.W.", "dw", "José", "M-A"]) expect(initialsProblem(ok), ok).toBe(false);
  for (const bad of ["", "   ", "12", "ABCDEFGHIJK", "D\u0007W", "李"]) expect(initialsProblem(bad), bad).toBe(true);
});
