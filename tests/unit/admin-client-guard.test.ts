import { existsSync, globSync, readFileSync } from "node:fs";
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
  "src/lib/vault/server.ts", // ruling 54 allows src/lib/vault/**; only this file of it needs the service role
  "src/app/(public)/d/**",
  "src/app/api/vault/**",
  // ruling 53 (engine plan Task 10): the engine route and its kick, webhooks in, OAuth callbacks, the public unsubscribe and review
  // links. The action files ruling 53 names (connections.ts, payments.ts, reviews.ts) are added by the task that first imports the
  // admin client in each.
  "src/app/api/engine/route.ts",
  "src/lib/automation/kick.ts",
  "src/app/api/hooks/**",
  "src/app/api/oauth/**",
  "src/app/(public)/u/**",
  "src/app/(public)/r/**",
];
const ADMIN_MODULE = "src/lib/supabase/admin.ts";

// Service-role code in any form: an import of the admin module (static or dynamic, either quote, by alias, by relative path or as
// "./admin" next to it), its function's name, or the key's variable.
const SERVICE_ROLE = /supabase\/admin["']|["']\.\/admin(\.[cm]?[jt]s)?["']|createAdminSupabase|SUPABASE_SERVICE_ROLE_KEY/;

test("only the ruling 54 files reach the service-role client", () => {
  const files = globSync("src/**/*.{ts,tsx,js,mjs}")
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => f !== ADMIN_MODULE && SERVICE_ROLE.test(readFileSync(f, "utf8")));
  expect(files.filter((f) => !ALLOWED.some((g) => matchesGlob(f, g)))).toEqual([]);
});

test("the engine's service-role files are on the allow-list", () =>
  expect(ALLOWED).toEqual(expect.arrayContaining(["src/app/api/engine/route.ts", "src/lib/automation/kick.ts"])));

test("the webhooks-in route (Task 11, the first src/app/api/hooks/** file) is on the allow-list", () => {
  const route = "src/app/api/hooks/in/[publicId]/route.ts";
  expect(existsSync(route)).toBe(true);
  expect(ALLOWED.some((g) => matchesGlob(route, g))).toBe(true);
  expect(ALLOWED.some((g) => matchesGlob("src/app/api/hookshot/route.ts", g))).toBe(false);
});

test("the Google OAuth callback (Task 20, the first src/app/api/oauth/** file) is on the allow-list, and the connect action is not", () => {
  const route = "src/app/api/oauth/google/callback/route.ts";
  expect(existsSync(route)).toBe(true);
  expect(ALLOWED.some((g) => matchesGlob(route, g))).toBe(true);
  // startGoogleConnect makes the state with the member's own session; only the callback stores the token with the service role
  expect(SERVICE_ROLE.test(readFileSync("src/lib/actions/connections.ts", "utf8"))).toBe(false);
  expect(SERVICE_ROLE.test(readFileSync("src/lib/connectors/google/oauth.ts", "utf8"))).toBe(false);
});

test("the admin module stays server-only", () => {
  expect(readFileSync(ADMIN_MODULE, "utf8")).toMatch(/^import "server-only";$/m);
});

test("the check and the globs catch what they must", () => {
  for (const line of [
    `import { createAdminSupabase } from "@/lib/supabase/admin";`,
    `await import('@/lib/supabase/admin')`,
    `from "../supabase/admin"`,
    `export { x } from "./admin";`,
    `require("./admin.js")`,
    `const key = process.env.SUPABASE_SERVICE_ROLE_KEY;`,
    `const db = createAdminSupabase();`,
  ]) {
    expect(SERVICE_ROLE.test(line), line).toBe(true);
  }
  expect(SERVICE_ROLE.test(`import { AdminPanel } from "./admin-panel";`)).toBe(false);
  expect(matchesGlob("src/app/(public)/d/[token]/page.tsx", "src/app/(public)/d/**")).toBe(true);
  expect(matchesGlob("src/app/public/d/x.ts", "src/app/(public)/d/**")).toBe(false);
  expect(ALLOWED.some((g) => matchesGlob("src/lib/vault/files.ts", g))).toBe(false); // browser code: never the service role
  expect(ALLOWED.some((g) => matchesGlob("src/lib/actions/vault.ts", g))).toBe(false); // the vault's actions reach Storage through server.ts
});
