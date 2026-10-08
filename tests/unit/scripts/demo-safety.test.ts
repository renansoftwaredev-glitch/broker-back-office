import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";
import { isLocalUrl } from "../../../scripts/shared";

test.each([
  ["http://127.0.0.1:54321", true],
  ["http://localhost:54321", true],
  ["http://[::1]:54321", true],
  ["http://LOCALHOST:54321", true],
  ["https://abcdefgh.supabase.co", false],
  ["http://localhost.example.com:54321", false],
  ["http://127.0.0.1.example.com", false],
  ["http://example.com/localhost", false],
  ["http://0.0.0.0:54321", false],
  ["http://192.168.1.20:54321", false],
  ["localhost:54321", false], // not a URL with a host
  ["", false],
  ["not a url", false],
])("isLocalUrl(%j) is %s", (url, local) => {
  expect(isLocalUrl(url)).toBe(local);
});

// The scripts refuse a hosted database before they read or write anything (a dummy key: no call is made).
test.each([[[]], [["reset"]]])("demo script %j refuses a hosted Supabase URL, says so, and does not echo the key", (args) => {
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/seed-demo.ts", ...args], {
    encoding: "utf8",
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: "https://abcdefgh.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "secret-key-for-this-test" },
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Refusing to run");
  expect(result.stderr).toContain("abcdefgh.supabase.co");
  expect(result.stdout + result.stderr).not.toContain("secret-key-for-this-test");
  expect(result.stdout).toBe(""); // nothing was deleted, seeded or announced
}, 30_000);
