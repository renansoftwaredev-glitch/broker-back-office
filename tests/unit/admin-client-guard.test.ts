import { globSync, readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import { expect, test } from "vitest";

// Ruling 54 (docs/superpowers/rulings/2026-10-07-core-crm-rulings.md): service-role code lives only in these files. The files from before
// the funding pack keep their calls; the vault needs Storage signed URLs, and the document link has no user. A new file here needs its own
// reviewed line. The engine plan's ruling 53 list (EP Task 10) extends ALLOWED in this file.
const ALLOWED = [
  "src/app/api/worker/route.ts",
  "src/lib/actions/ghl.ts",
  "src/lib/actions/team.ts",
  "src/lib/data/team.ts",
  "src/lib/vault/**",
  "src/app/(public)/d/**",
  "src/app/api/vault/**",
];

// An import of the service-role module in any form: static or dynamic, either quote, by alias or by relative path.
const IMPORTS_ADMIN = /supabase\/admin["']/;

test("only the ruling 54 files import the service-role client", () => {
  const files = globSync("src/**/*.{ts,tsx}").filter((f) => IMPORTS_ADMIN.test(readFileSync(f, "utf8")));
  expect(files.filter((f) => !ALLOWED.some((g) => matchesGlob(f.replaceAll("\\", "/"), g)))).toEqual([]);
});

test("the import check and the globs catch what they must", () => {
  for (const line of [`import { createAdminSupabase } from "@/lib/supabase/admin";`, `await import('@/lib/supabase/admin')`, `from "../supabase/admin"`]) {
    expect(IMPORTS_ADMIN.test(line)).toBe(true);
  }
  expect(matchesGlob("src/app/(public)/d/[token]/page.tsx", "src/app/(public)/d/**")).toBe(true);
  expect(matchesGlob("src/app/public/d/x.ts", "src/app/(public)/d/**")).toBe(false);
  expect(matchesGlob("src/lib/vault/server.ts", "src/lib/vault/**")).toBe(true);
  expect(ALLOWED.some((g) => matchesGlob("src/lib/actions/vault.ts", g))).toBe(false); // the vault's actions reach Storage through src/lib/vault
});
