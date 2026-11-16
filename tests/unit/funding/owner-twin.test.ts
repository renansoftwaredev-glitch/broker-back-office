// Task F1-2h, C466 (ruling EN746; funding spec §14.1; task-f1-2g-review.md choice 3): "A photo ID for each owner" is held only with one
// photo ID per owner the application names. The owners are the applicant and the company's other contacts with a share
// (applicationAnswers, application-pdf.ts); private.funding_items_held counts them in SQL by the same rule. tests/fixtures/funding/
// owner-shares.json holds what makes a share: applicationAnswers and the pgTAP file's literal (which checks the SQL twin) both equal it
// (the twins pattern).
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { type ApplicationContact, applicationAnswers } from "@/lib/funding/application-pdf";
import { ownerShare } from "@/lib/funding/submissions";
import fixture from "../../fixtures/funding/owner-shares.json";
import signFixture from "../../fixtures/funding/owner-sign-shares.json";

type Case = { custom: Record<string, unknown>; owner: boolean };
const cases = fixture as Case[];
const person = (id: number, custom: Record<string, unknown>): ApplicationContact => ({ id, first_name: `P${id}`, last_name: null, email: null, phone: null, custom });

test("applicationAnswers names a company contact an owner exactly when the fixture says it has a share", () => {
  for (const c of cases) {
    const owners = applicationAnswers({ deal: { custom: {} }, applicant: person(1, {}), company: { name: "Co", custom: {} }, others: [person(2, c.custom)], values: [], advances: [] }).owners;
    expect(owners.length, JSON.stringify(c.custom)).toBe(c.owner ? 2 : 1);
  }
});

test("the pgTAP file checks the SQL owner count against the fixture's every case", () => {
  const sql = readFileSync("supabase/tests/funding_f1_owner_ids.test.sql", "utf8");
  const block = sql.match(/-- the owner shares\n([\s\S]*?)\) v \(n, custom, owner\)/);
  expect(block).not.toBeNull();
  const rows = [...block![1]!.matchAll(/\(\d+, '(\{.*?\})', (true|false)\)/g)].map((m) => ({ custom: JSON.parse(m[1]!) as unknown, owner: m[2] === "true" }));
  expect(rows).toEqual(cases);
});

// Task F2-C2 (funding F-2 spec §6.3): an owner with 20% or more signs their own copy. tests/fixtures/funding/owner-sign-shares.json holds
// what makes one: ownerShare (the deal page, the Missing band, the several-lenders line) and the pgTAP file's literal (which checks
// private.owner_signs, the rule owner_link_ask and the owner link's definers read, and client_message_approve's own) both equal it.
type SignCase = { custom: Record<string, unknown>; signs: boolean };
const signCases = signFixture as SignCase[];

test("ownerShare names an owner who signs exactly when the fixture says so", () => {
  for (const c of signCases) expect(ownerShare(c.custom) !== null, JSON.stringify(c.custom)).toBe(c.signs);
  expect(ownerShare({ ownership_percent: 40 })).toBe(40);
});

test("the pgTAP file checks the SQL rule against the fixture's every case", () => {
  const sql = readFileSync("supabase/tests/funding_f2_owners.test.sql", "utf8");
  const block = sql.match(/-- the owner-sign shares\n[^\n]*\n([\s\S]*?)\) v \(n, custom, signs\)/);
  expect(block).not.toBeNull();
  const rows = [...block![1]!.matchAll(/\(\d+, '(\{.*?\})', (true|false)\)/g)].map((m) => ({ custom: JSON.parse(m[1]!) as unknown, signs: m[2] === "true" }));
  expect(rows).toEqual(signCases);
});
