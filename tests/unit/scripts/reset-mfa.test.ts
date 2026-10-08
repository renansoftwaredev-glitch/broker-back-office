import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";

test.each([[[]], [["a@example.com", "extra"]]])("reset-mfa %j exits 1 with the usage line", (args) => {
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/reset-mfa.ts", ...args], {
    encoding: "utf8",
    // Dummy values: the argument check runs before any database call.
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1", SUPABASE_SERVICE_ROLE_KEY: "test" },
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Usage: npm run reset-mfa");
}, 30_000);
