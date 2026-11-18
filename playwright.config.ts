import { randomBytes } from "node:crypto";
import { defineConfig } from "@playwright/test";
import { ANET_MOCK_URL, ANTHROPIC_MOCK_URL, ANTHROPIC_TEST_KEY, APP_PORT, AUDIT_SITE_MOCK_URL, CALENDLY_MOCK_URL, DNS_MOCK_URL, PLACES_MOCK_URL, APP_URL, GOOGLE_MOCK_URL, GOOGLE_TEST_CLIENT, OFFICIAL_DOCS_MOCK_URL, RESEND_MOCK_URL, STRIPE_MOCK_URL, STRIPE_TEST, TWILIO_MOCK_URL } from "./tests/e2e/app-url"; // also loads .env.local (Supabase URL and keys for the app, global setup and tests)
import { GHL_MOCK_URL } from "./tests/e2e/mock-ghl";

// The secret of POST /api/worker for this run: the app gets it through webServer.env, the specs read it from process.env. Workers load
// this file again, but they inherit the runner's environment, so the `??=` keeps the one the runner made.
process.env.WORKER_SECRET ??= randomBytes(24).toString("hex");
// The vault's key-encryption key for this run (FC7), the same way: no test reads it from .env.local.
process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64");
// The key that signs the unsubscribe and review links for this run (engine Task 21), the same way: public-links.spec.ts signs its own.
process.env.LINK_TOKEN_SECRET ??= randomBytes(32).toString("base64url");

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  // One worker: the specs that use the GHL mock share its port, and the sync worker run by tests/e2e/crm-flow.spec.ts picks up
  // any client's queued job, which would take the job that tests/e2e/sync-settings.spec.ts is looking at.
  workers: 1,
  // Ruling EN844: the PC runs a game at full CPU during test runs, so the budgets fit a loaded machine. A test that still times out at
  // these budgets, or sees a wrong value, is a real failure.
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: { baseURL: APP_URL, actionTimeout: 45_000, navigationTimeout: 45_000 },
  webServer: {
    command: "npm run dev",
    url: APP_URL,
    // Always its own server: the app's calls to GHL must go to the mock that the specs start, and a dev server
    // that was started earlier keeps its own environment (it could send a test token to the real GHL). With its port taken (APP_URL's,
    // default 3000), the run stops with an error that says so: stop that server first. PORT is APP_URL's port, so the two cannot differ.
    reuseExistingServer: false,
    // APP_URL too: the addresses the app shows (webhook addresses, EF14) are the ones the specs post to, also in a checkout whose .env.local
    // leaves it out (the default above). Google too goes to its mock, with a test-only OAuth client (never the real keys or the real Google),
    // and Twilio to its mock (Task 27; the spec types the mock's own test account values).
    env: {
      PORT: String(APP_PORT),
      APP_URL,
      GHL_BASE_URL: GHL_MOCK_URL,
      GOOGLE_BASE_URL: GOOGLE_MOCK_URL,
      GOOGLE_CLIENT_ID: GOOGLE_TEST_CLIENT.id,
      GOOGLE_CLIENT_SECRET: GOOGLE_TEST_CLIENT.secret,
      TWILIO_BASE_URL: TWILIO_MOCK_URL,
      // Resend to its mock (Task 58; the spec types the mock's own test key)
      RESEND_BASE_URL: RESEND_MOCK_URL,
      // Stripe (Tasks 25, 26): never the real one from an e2e run. Every Stripe call goes to the mock with a test-only key and Connect client
      // id (a client's own connected account, payments.spec.ts); no webhook secret, so no Stripe webhook is taken
      STRIPE_BASE_URL: STRIPE_MOCK_URL,
      STRIPE_SECRET_KEY: STRIPE_TEST.key,
      STRIPE_CONNECT_CLIENT_ID: STRIPE_TEST.connectClientId,
      STRIPE_WEBHOOK_SECRET: "",
      STRIPE_CONNECT_WEBHOOK_SECRET: "",
      // Authorize.net (Task 41): the API and the hosted form go to its mock, never to Authorize.net (payments.spec.ts)
      AUTHORIZENET_BASE_URL: ANET_MOCK_URL,
      // Calendly (Task 48): a client's own account goes to its mock, never to Calendly (connections.spec.ts)
      CALENDLY_BASE_URL: CALENDLY_MOCK_URL,
      // the business's website for the A2P review is the Twilio mock's /__site too (Task 29): no e2e run reads a real site
      A2P_SITE_BASE_URL: TWILIO_MOCK_URL,
      // the websites the audit reads are the site mock's /__site (Audit Task 7), and no speed test runs: no key, whatever .env.local holds
      AUDIT_SITE_BASE_URL: AUDIT_SITE_MOCK_URL,
      AUDIT_GOOGLE_API_KEY: "",
      // Google's listings for the audit (Audit Task 9) are its mock's; with this override set the app needs no key for them (google.ts)
      PLACES_BASE_URL: PLACES_MOCK_URL,
      // Claude (Task R4b-3): its stand-in with a test-only key, never Anthropic, whatever .env.local holds (a call's summary in calls.spec.ts)
      ANTHROPIC_BASE_URL: ANTHROPIC_MOCK_URL,
      // the lead engine's imports (Task R6a-2): no e2e run imports Overture or a licence file; a port where nothing listens
      OVERTURE_BASE_URL: "http://127.0.0.1:9",
      LICENCE_BASE_URL: "http://127.0.0.1:9",
      // grants Task 15: no e2e run reaches Grants.gov; a port where nothing listens until Task 25 adds its mock
      GRANTS_GOV_BASE_URL: "http://127.0.0.1:9",
      // grants Task 16: nor Simpler.Grants.gov. Task 24 (ruling T24-a): a fake key, so the Sources page shows a key set and is checked never to
      // hold its value (grants-sources.spec.ts); its base URL above is a port where nothing listens, so the key goes nowhere
      SIMPLER_GRANTS_API_KEY: "e2e-simpler-key-xyz",
      SIMPLER_GRANTS_BASE_URL: "http://127.0.0.1:9",
      SAM_API_KEY: "",
      SAM_BASE_URL: "http://127.0.0.1:9",
      USASPENDING_BASE_URL: "http://127.0.0.1:9",
      NIH_REPORTER_BASE_URL: "http://127.0.0.1:9",
      NSF_AWARDS_BASE_URL: "http://127.0.0.1:9",
      CA_GRANTS_BASE_URL: "http://127.0.0.1:9",
      // grants Phase 3 Task 16: official documents from the official-docs mock that global setup starts (the seed's attachment), never a real site
      GRANT_DOCS_BASE_URL: OFFICIAL_DOCS_MOCK_URL,
      // Task R6c-2: an outreach domain's records are the DNS stand-in's (outreach-sending.spec.ts), and the outreach workspace's own app is the
      // Google mock's test-only client too, never real keys
      DNS_BASE_URL: DNS_MOCK_URL,
      OUTREACH_GOOGLE_CLIENT_ID: GOOGLE_TEST_CLIENT.id,
      OUTREACH_GOOGLE_CLIENT_SECRET: GOOGLE_TEST_CLIENT.secret,
      ANTHROPIC_API_KEY: ANTHROPIC_TEST_KEY,
      WORKER_SECRET: process.env.WORKER_SECRET,
      VAULT_KEK_V1: process.env.VAULT_KEK_V1,
      LINK_TOKEN_SECRET: process.env.LINK_TOKEN_SECRET,
    },
    timeout: 120_000,
  },
});
