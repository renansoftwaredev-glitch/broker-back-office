import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Integration tests: real code against the local Supabase (`npx supabase start`), with the keys of .env.local.
// They create their own agency and clients and remove them again. Run with `npm run test:int`.
try {
  process.loadEnvFile(".env.local");
} catch {
  // no .env.local: rely on the environment
}

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // server-only throws outside a Next.js server build; the tests run the server code directly.
      "server-only": fileURLToPath(new URL("./tests/integration/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    fileParallelism: false, // the files share one database and its job queue
    // No test may reach the real GHL, Google, Twilio or Resend: whatever .env.local says, their calls go to a port where nothing listens (or
    // to a fake or mock the test starts: tests/integration/mocks/google.ts, mocks/twilio.ts and mocks/resend.ts point GOOGLE_BASE_URL,
    // TWILIO_BASE_URL and RESEND_BASE_URL at themselves). Stripe (Task 25) has no key and no webhook secret unless mocks/stripe.ts sets them.
    env: {
      GHL_BASE_URL: "http://127.0.0.1:9",
      GOOGLE_BASE_URL: "http://127.0.0.1:9",
      TWILIO_BASE_URL: "http://127.0.0.1:9",
      RESEND_BASE_URL: "http://127.0.0.1:9",
      STRIPE_BASE_URL: "http://127.0.0.1:9",
      AUTHORIZENET_BASE_URL: "http://127.0.0.1:9", // Task 92-4: the daily check of a connection another file left behind
      CALENDLY_BASE_URL: "http://127.0.0.1:9", // Task 92-4 fix round 1 (m10): every override (tests/unit/test-config-overrides.test.ts)
      A2P_SITE_BASE_URL: "http://127.0.0.1:9",
      AUDIT_SITE_BASE_URL: "http://127.0.0.1:9", // Audit Task 7: a test that reads a site starts mocks/site.ts and points this there
      PLACES_BASE_URL: "http://127.0.0.1:9", // Audit Task 9: a test that reads Google's listings starts mocks/places.ts and points this there
      ANTHROPIC_BASE_URL: "http://127.0.0.1:9", // Task R4b-3: a test that wants the AI hands runAiStep a fake client
      OVERTURE_BASE_URL: "http://127.0.0.1:9", // Task R6a-2: outreach-imports.test.ts points it at a local folder (mocks/outreach-data.ts)
      LICENCE_BASE_URL: "http://127.0.0.1:9", // Task R6a-2: and this at its licence-file mock
      DNS_BASE_URL: "http://127.0.0.1:9", // Task R6c-2: outreach-mailboxes.test.ts points it at its DNS stand-in (mocks/dns.ts)
      GRANTS_GOV_BASE_URL: "http://127.0.0.1:9", // grants Task 15: no test reaches Grants.gov; Task 18's sync test points it at its mock
      SIMPLER_GRANTS_API_KEY: "", // .env.local or the terminal may hold Renan's key: tests use the legacy backend unless one sets its own
      SIMPLER_GRANTS_BASE_URL: "http://127.0.0.1:9", // grants Task 16: and no test reaches Simpler.Grants.gov either
      SAM_BASE_URL: "http://127.0.0.1:9", // grants Task 17: nor SAM.gov
      USASPENDING_BASE_URL: "http://127.0.0.1:9", // grants Phase 3: no test reaches a real source
      NIH_REPORTER_BASE_URL: "http://127.0.0.1:9", // grants Phase 3: no test reaches a real source
      NSF_AWARDS_BASE_URL: "http://127.0.0.1:9", // grants Phase 3: no test reaches a real source
      CA_GRANTS_BASE_URL: "http://127.0.0.1:9", // grants Phase 3: no test reaches a real source
      GRANT_DOCS_BASE_URL: "http://127.0.0.1:9", // grants Phase 3: no test reaches a real source
      SAM_API_KEY: "", // .env.local or the terminal may hold Renan's key: no integration test uses it
      STRIPE_SECRET_KEY: "",
      STRIPE_WEBHOOK_SECRET: "",
    },
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
