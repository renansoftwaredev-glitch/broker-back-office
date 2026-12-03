import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { apiPortOf, isLocalApiUrl, isLocalUrl, keyMatchesStack } from "../../../scripts/shared";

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

// The API URL the demo scripts accept: http, a local host, and exactly the [api] port of supabase/config.toml.
test.each([
  ["http://127.0.0.1:54321", true],
  ["http://localhost:54321/", true],
  ["http://[::1]:54321", true],
  ["http://127.0.0.1:54322", false], // the database or another service's port
  ["http://127.0.0.1:5432", false],
  ["http://127.0.0.1", false], // port 80
  ["https://127.0.0.1:54321", false], // not http
  ["https://localhost:54321", false],
  ["http://abcdefgh.supabase.co:54321", false],
  ["http://localhost.example.com:54321", false],
  ["", false],
])("isLocalApiUrl(%j, 54321) is %s", (url, local) => {
  expect(isLocalApiUrl(url, 54321)).toBe(local);
});

test("the API port is read from the [api] section of supabase/config.toml, and only from there", () => {
  expect(apiPortOf(readFileSync("supabase/config.toml", "utf8"))).toBe(56521);
  expect(apiPortOf("[db]\nport = 54322\n\n[api]\nenabled = true\nport = 60000 # comment\n\n[studio]\nport = 54323\n")).toBe(60000);
  expect(apiPortOf("[db]\r\nport = 54322\r\n[api]\r\nport = 61000\r\n")).toBe(61000);
  expect(apiPortOf("[db]\nport = 54322\n")).toBeNull();
  expect(apiPortOf("[api]\nenabled = true\n[studio]\nport = 54323\n")).toBeNull();
});

// What `supabase status -o json` prints is compared with the key from the environment. Only the comparison is tested here, with made-up values.
test.each([
  ["legacy-service-key", { SERVICE_ROLE_KEY: "legacy-service-key", SECRET_KEY: "sb_secret_other" }, true],
  ["sb_secret_new", { SERVICE_ROLE_KEY: "legacy-service-key", SECRET_KEY: "sb_secret_new" }, true],
  ["hosted-key", { SERVICE_ROLE_KEY: "legacy-service-key", SECRET_KEY: "sb_secret_new" }, false],
  ["legacy-service-key", { ANON_KEY: "legacy-service-key" }, false], // only the service-role keys count
  ["", { SERVICE_ROLE_KEY: "" }, false],
  ["legacy-service-key", null, false], // the CLI failed or the stack is not running
  ["legacy-service-key", "legacy-service-key", false],
  ["legacy-service-key", { SERVICE_ROLE_KEY: 42 }, false],
])("keyMatchesStack(%j, %j) is %s", (key, status, matches) => {
  expect(keyMatchesStack(key, status)).toBe(matches);
});

const run = (url: string, ...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", "scripts/seed-demo.ts", ...args], {
    encoding: "utf8",
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: "secret-key-for-this-test" },
  });

// The scripts refuse before they read or write anything. The key is a dummy: no request is made, and it must never be echoed.
test.each([
  ["https://abcdefgh.supabase.co", "abcdefgh.supabase.co", []],
  ["https://abcdefgh.supabase.co", "abcdefgh.supabase.co", ["reset"]],
  ["http://127.0.0.1:54322", "127.0.0.1:54322", []], // a local host on the wrong port
  ["https://127.0.0.1:54321", "127.0.0.1:54321", ["reset"]], // the right port over https
])("demo script refuses %s, says so, and does not echo the key", (url, host, args) => {
  const result = run(url, ...args);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Refusing to run");
  expect(result.stderr).toContain(host);
  expect(result.stdout + result.stderr).not.toContain("secret-key-for-this-test");
  expect(result.stdout).toBe(""); // nothing was deleted, seeded or announced
}, 30_000);

// The right local address with a key that is not the running stack's key (or no stack at all): refused either way, with the same advice.
test("demo script refuses a key that does not belong to the local stack, and does not echo it", () => {
  const result = run("http://127.0.0.1:56521", "reset");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Refusing to run");
  expect(result.stderr).toContain("npx supabase start");
  expect(result.stdout + result.stderr).not.toContain("secret-key-for-this-test");
  expect(result.stdout).toBe("");
}, 120_000);
