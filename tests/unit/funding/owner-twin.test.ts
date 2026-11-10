// Task F1-2h, C466 (ruling EN746; funding spec §14.1; task-f1-2g-review.md choice 3): "A photo ID for each owner" is held only with one
// photo ID per owner the application names. The owners are the applicant and the company's other contacts with a share
// (applicationAnswers, application-pdf.ts); private.funding_items_held counts them in SQL by the same rule. tests/fixtures/funding/
// owner-shares.json holds what makes a share: applicationAnswers and the pgTAP file's literal (which checks the SQL twin) both equal it
// (the twins pattern).
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { type ApplicationContact, applicationAnswers } from "@/lib/funding/application-pdf";
import fixture from "../../fixtures/funding/owner-shares.json";

type Case = { custom: Record<string, unknown>; owner: boolean };
const cases = fixture as Case[];
const person = (id: number, custom: Record<string, unknown>): ApplicationContact => ({ id, first_name: `P${id}`, last_name: null, email: null, phone: null, custom });

test("applicationAnswers names a company contact an owner exactly when the fixture says it has a share", () => {
  for (const c of cases) {
    const owners = applicationAnswers({ deal: { custom: {} }, applicant: person(1, {}), company: { name: "Co", custom: {} }, others: [person(2, c.custom)], values: [] }).owners;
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
