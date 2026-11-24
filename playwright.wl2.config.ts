import { randomBytes } from "node:crypto";
import { defineConfig } from "@playwright/test";

// WL2's driver (grant writer Phase 4, WL2 prep): Phase 3's procedure (wl2-brief-procedure.md §2.2) run on this checkout's local stack, against
// the app as a real environment runs it. Never part of the normal e2e run: its spec lives outside tests/e2e, and this config starts its own
// dev server with no test override, so Grants.gov, the official documents and the model are the real ones. The money stop is the client
// account's monthly AI limit, held at zero headroom by the spec (tests/live/wl2.spec.ts says how to run each part).
//   npx playwright test -c playwright.wl2.config.ts            part A, the free steps
//   WL2_PART=B WL2_STEP=research|brief WL2_HEADROOM_CENTS=<n> npx playwright test -c playwright.wl2.config.ts   part B, on the controller's word

// The environment the app gets, as next dev loads it (this checkout has .env.local and no other env file); the runner and the spec need
// the Supabase URL and keys from it too. A variable already set in the shell wins, as it does for next dev.
try {
  process.loadEnvFile(".env.local");
} catch {
  // no .env.local: the shell's environment only
}

// Procedure §2.0: any one of these marks the data simulated (connectors/test-override.ts), so the run stops before anything starts.
const OVERRIDES = [
  "ANTHROPIC_BASE_URL", "GRANTS_GOV_BASE_URL", "SIMPLER_GRANTS_BASE_URL", "GRANT_DOCS_BASE_URL", "USASPENDING_BASE_URL", "NIH_REPORTER_BASE_URL",
  "NSF_AWARDS_BASE_URL", "SAM_BASE_URL", "CA_GRANTS_BASE_URL",
];
const set = (name: string) => Boolean(process.env[name]?.trim());
if (!process.env.WL2_ENV_SHOWN) {
  // names and true or false only, never a value; once per run (workers load this file again and inherit the flag)
  process.env.WL2_ENV_SHOWN = "1";
  for (const name of [...OVERRIDES, "ANTHROPIC_API_KEY", "WORKER_SECRET", "SIMPLER_GRANTS_API_KEY", "SAM_API_KEY"]) console.log(`${name}: ${set(name)}`);
}
const on = OVERRIDES.filter(set);
// (a Claude Code shell sets ANTHROPIC_BASE_URL for itself: run from it with `env -u ANTHROPIC_BASE_URL`)
if (on.length > 0) throw new Error(`Test overrides are set (${on.join(", ")}): the data would be simulated. Unset them before running WL2.`);
// The worker route's secret: .env.local's when it has one; else one for this run only, which the dev server gets from this process
process.env.WORKER_SECRET ??= randomBytes(24).toString("hex");

// A port no other config of this checkout uses (the e2e suite takes APP_URL's, 3590 here, and its mocks 4688 to 4699)
export const WL2_PORT = 3593;

export default defineConfig({
  testDir: "tests/live",
  testMatch: /wl2\.spec\.ts$/,
  workers: 1,
  retries: 0,
  timeout: 60 * 60_000, // the Grants.gov sync and its detail fetches run through the worker, 35 s a run
  expect: { timeout: 30_000 },
  reporter: "list",
  use: { baseURL: `http://localhost:${WL2_PORT}`, actionTimeout: 60_000, navigationTimeout: 120_000 },
  webServer: {
    command: "npm run dev",
    url: `http://localhost:${WL2_PORT}`,
    reuseExistingServer: false, // always its own server, with this environment; stopped when the run ends
    timeout: 300_000,
    env: { PORT: String(WL2_PORT), WORKER_SECRET: process.env.WORKER_SECRET },
  },
});
