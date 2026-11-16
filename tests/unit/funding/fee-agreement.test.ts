// F2-B (funding F-2 spec §5.2 (a), Appendix A): the Fee Agreement's text and terms. The 7 clauses are Renan's PDF word for word, pinned by
// the SHA-256 of their bodies joined by a blank line (no numbers, UTF-8, no trailing newline); the SQL twin (private.fee_agreement_body,
// fee_agreement_sha256, fee_agreement_terms) is pinned to the same hex and to tests/fixtures/funding/fee-agreement-terms.json.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { CLAUSES, FEE_AGREEMENT_BODY, FEE_AGREEMENT_SHA256, FEE_AGREEMENT_TERMS, FEE_AGREEMENT_VERSION, initialsProblem, isAgreementScope } from "@/lib/funding/fee-agreement";
import fixture from "../../fixtures/funding/fee-agreement-terms.json";

const HEX = "4c1447ea87c939aa86d3b9ace34d478c7b4f062e8d845ddd87c6c3b75f61c18c";

test("the 7 clauses, joined by a blank line, are the 2,515 characters whose SHA-256 the spec gives", () => {
  expect(CLAUSES).toHaveLength(7);
  expect(FEE_AGREEMENT_BODY).toBe(CLAUSES.join("\n\n"));
  expect(FEE_AGREEMENT_BODY).toHaveLength(2515);
  expect(createHash("sha256").update(FEE_AGREEMENT_BODY, "utf8").digest("hex")).toBe(HEX);
  expect(FEE_AGREEMENT_SHA256).toBe(HEX);
  // word for word, as Appendix A: the first and last words of each clause, the processor's name, no clause number inside a body
  expect(CLAUSES[0]).toMatch(/^I agree that Trifecta Credit Solutions has a loan funding contingency fee of 10% of the total loan amount\./);
  expect(CLAUSES[0]).toContain("FastAppPros LLC");
  expect(CLAUSES[6]).toBe("I understand that there will be a late fee of $25 per day if I am not able to make payment within 2 business days of receiving access to the funds.");
  expect(CLAUSES.some((c) => /^\d/.test(c) || c.endsWith("\n"))).toBe(false);
});

test("G6: the clauses are shown as written; every one also passes the claims check, so the exemption reaches no other text", () => {
  for (const clause of CLAUSES) expect(claimProblems(clause), clause.slice(0, 40)).toEqual([]);
});

test("the terms are the fixture's, version 1", () => {
  expect(FEE_AGREEMENT_TERMS).toEqual(fixture);
  expect(FEE_AGREEMENT_VERSION).toBe(1);
  expect(FEE_AGREEMENT_TERMS.agreement_version).toBe(FEE_AGREEMENT_VERSION);
});

const newest = (fn: string) => {
  const defines = readdirSync("supabase/migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .filter((f) => new RegExp(`create (or replace )?function private\\.${fn}\\b`).test(readFileSync(`supabase/migrations/${f}`, "utf8")));
  expect(defines.length, fn).toBeGreaterThan(0);
  const sql = readFileSync(`supabase/migrations/${defines.at(-1)}`, "utf8");
  return sql.match(new RegExp(`create (?:or replace )?function private\\.${fn}\\(\\)[\\s\\S]*?\\$\\$([\\s\\S]*?)\\$\\$`))![1]!;
};

test("the SQL twin: the body's clauses, the hex and the terms are these", () => {
  const body = newest("fee_agreement_body");
  const literals = [...body.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1]!.replaceAll("''", "'"));
  expect(literals.filter((l) => l !== "\n\n" && l !== "\\n\\n" && l !== "")).toEqual([...CLAUSES]);
  expect(newest("fee_agreement_sha256")).toContain(`'${HEX}'`);
  expect(JSON.parse(newest("fee_agreement_terms").match(/'(\{[^']*\})'/)![1]!)).toEqual(fixture);
});

test("the pgTAP file's terms literal is the fixture", () => {
  const pg = readFileSync("supabase/tests/funding_f2_agreement.test.sql", "utf8");
  const literal = pg.match(/-- fee-agreement-terms\.json[^\n]*\n[^']*'(\{[^']*\})'/);
  expect(literal).not.toBeNull();
  expect(JSON.parse(literal![1]!)).toEqual(fixture);
});

test("an agreement scope is exactly the terms; any of the 4 agreement keys elsewhere is not one", () => {
  expect(isAgreementScope({ ...FEE_AGREEMENT_TERMS })).toBe(true);
  expect(isAgreementScope({ fee_bp: 1000, fee_basis: "funded_amount" })).toBe(false);
  expect(isAgreementScope({ ...FEE_AGREEMENT_TERMS, fee_bp: 300 })).toBe(false);
  expect(isAgreementScope({ ...FEE_AGREEMENT_TERMS, extra: 1 })).toBe(false);
  expect(isAgreementScope(null)).toBe(false);
});

test("initials: 1 to 10 printable characters with a letter; else the INITIALS words", () => {
  for (const ok of ["DW", "D.W.", "dw", "José", "M-A"]) expect(initialsProblem(ok), ok).toBe(false);
  for (const bad of ["", "   ", "12", "ABCDEFGHIJK", "D\u0007W", "李"]) expect(initialsProblem(bad), bad).toBe(true);
});
