import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";

const run = (...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", "scripts/add-member.ts", ...args], {
    encoding: "utf8",
    // Dummy values: argument checks run before any database call.
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1", SUPABASE_SERVICE_ROLE_KEY: "test" },
  });

test.each([
  [["a@example.com"], "Usage:"],
  [["a@example.com", "staff", "extra"], "Usage:"],
  [["not-an-email", "staff"], "not a valid email"],
  [["a@example.com", "superuser"], "Role must be one of: owner, admin, staff"],
  [["a@example.com", "staff", "--clients", "3,x"], "Usage:"],
  [["a@example.com", "staff", "--clients", "0"], "Usage:"],
])("add-member %j exits 1 with a clear message", (args, message) => {
  const result = run(...args);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(message);
}, 30_000);
