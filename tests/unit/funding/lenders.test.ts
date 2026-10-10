import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { LENDER_CLASS_LABELS, LENDER_CLASS_WORDS } from "@/lib/funding/authorizations";

// FR36, FR37: lenders.class (Task 18's migration) holds codes; staff and clients only ever read their labels, the lender words of the
// document link.
const dir = join("supabase", "migrations");
const migration = readdirSync(dir).find((f) => f.endsWith("_lenders.sql"));
const sql = readFileSync(join(dir, migration ?? "missing_lenders.sql"), "utf8");
const classes = [...(sql.match(/class text not null check \(class in \(([^)]*)\)\)/)?.[1] ?? "").matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);

test("every lender class in the database's check has a label, and only those", () => {
  expect(classes).toEqual(["mca", "revenue_based", "term", "equipment", "bank_sba", "card_issuer", "personal"]);
  expect(Object.keys(LENDER_CLASS_LABELS).sort()).toEqual([...classes].sort());
});

test("every label is one of the lender words staff choose from", () => {
  for (const label of Object.values(LENDER_CLASS_LABELS)) expect(LENDER_CLASS_WORDS).toContain(label);
});
