// Task AR-2 (C359): the save definer refuses any answer key outside AR-3a's registry. Its key list is a copy of ANSWER_KEYS in the migration,
// so this test fails the moment the two drift.
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { ANSWER_KEYS } from "@/lib/business-audit/readiness-registry";

test("the save's key list in the migration equals ANSWER_KEYS, in order", () => {
  const files = readdirSync("supabase/migrations").filter((f) => f.endsWith("_business_audit_interview_keys.sql"));
  expect(files).toHaveLength(1);
  const sql = readFileSync(`supabase/migrations/${files[0]}`, "utf8");
  const lists = [...sql.matchAll(/-- the answer keys\n[^[]*\[([^\]]*)\]/g)].map((m) => [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((k) => k[1]));
  expect(lists).toHaveLength(1);
  expect(lists[0]).toEqual(ANSWER_KEYS);
});
