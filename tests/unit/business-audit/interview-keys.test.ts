// Task AR-2 (C359): the save definer refuses any answer key outside AR-3a's registry. Its key list is a copy of ANSWER_KEYS in a migration,
// so this test fails the moment the two drift. Fix round 1 (M3): it reads the save the database runs, the newest migration that defines
// business_audit_interview_save (a later re-creation without the list, or with another one, fails here), and the pgTAP file's own copy.
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { ANSWER_KEYS } from "@/lib/business-audit/readiness-registry";

const keysIn = (block: string) => [...block.matchAll(/'([a-z_]+)'/g)].map((k) => k[1]);

test("the save the database runs refuses every key outside ANSWER_KEYS: its list equals ANSWER_KEYS, in order", () => {
  const defines = readdirSync("supabase/migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .filter((f) => /create (or replace )?function public\.business_audit_interview_save\b/.test(readFileSync(`supabase/migrations/${f}`, "utf8")));
  expect(defines[0]).toBe("20261105045711_business_audit_interviews.sql"); // AR-1's, then each re-creation in file order
  const newest = defines.at(-1)!;
  const sql = readFileSync(`supabase/migrations/${newest}`, "utf8");
  const lists = [...sql.matchAll(/-- the answer keys\n[^[]*\[([^\]]*)\]/g)].map((m) => keysIn(m[1]!));
  expect(lists, `${newest} holds the key list once`).toHaveLength(1);
  expect(lists[0]).toEqual(ANSWER_KEYS);
});

test("the pgTAP file's key list equals ANSWER_KEYS, in order", () => {
  const sql = readFileSync("supabase/tests/business_audit_interviews.test.sql", "utf8");
  const block = sql.match(/create function pg_temp\.answer_keys\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/);
  expect(block).not.toBeNull();
  expect(keysIn(block![1]!)).toEqual(ANSWER_KEYS);
});
