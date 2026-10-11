import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { DEFAULT_SETUP } from "@/lib/plans/setup";

// DEFAULT_SETUP (TypeScript) and private.default_setup() (SQL) are two copies of one literal (plans plan Task 2, carry 1): the newest
// migration that defines the SQL function must hold exactly the TypeScript value, so a one-sided edit fails here.
test("private.default_setup() in the newest migration that defines it equals DEFAULT_SETUP", () => {
  const dir = join("supabase", "migrations");
  const bodies = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .flatMap((f) => [...readFileSync(join(dir, f), "utf8").matchAll(/function private\.default_setup\(\)[\s\S]*?select '([\s\S]*?)'::jsonb/g)].map((m) => m[1]));
  expect(bodies.length).toBeGreaterThan(0);
  expect(JSON.parse(bodies.at(-1)!)).toEqual(DEFAULT_SETUP);
});
