// Task 92-4 fix round 1 (review m10): no test run may reach a real provider. Every base-URL override the app reads (TEST_OVERRIDES) is
// set to a local address in each test config: the unit and integration configs' env (a port where nothing listens, unless a test starts
// a mock and points it there) and the e2e app server's env (its mocks). A connector added without one fails here.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { TEST_OVERRIDES } from "@/lib/connectors/test-override";

const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+|:\$\{[A-Z_]+\})$/;

// the e2e mocks' addresses, by the names playwright.config.ts gives them
const E2E_URLS: Record<string, string> = Object.fromEntries(
  ["tests/e2e/app-url.ts", "tests/e2e/mock-ghl.ts"].flatMap((file) => [...readFileSync(file, "utf8").matchAll(/^export const ([A-Z_]+_URL) = [`"]([^`"]+)[`"];/gm)].map((m) => [m[1]!, m[2]!])),
);

// The `env: { … }` entries of a config file, each value a string literal or one of the e2e mocks' names.
function envOf(file: string): Record<string, string> {
  const block = /\benv: \{\r?\n([\s\S]*?)\r?\n\s*\},/.exec(readFileSync(file, "utf8"))?.[1] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/^\s*([A-Z0-9_]+): ([^,\r\n]+),/gm)].map(([, key, raw]) => {
      const value = raw!.trim();
      return [key!, /^["`](.*)["`]$/.exec(value)?.[1] ?? E2E_URLS[value] ?? value];
    }),
  );
}

test.each([
  ["unit", "vitest.config.ts"],
  ["integration", "vitest.integration.config.ts"],
  ["e2e", "playwright.config.ts"],
])("%s tests: every provider's base URL is a local address", (_, file) => {
  const env = envOf(file);
  expect(Object.keys(TEST_OVERRIDES).filter((key) => !LOCAL.test(env[key] ?? ""))).toEqual([]);
});
