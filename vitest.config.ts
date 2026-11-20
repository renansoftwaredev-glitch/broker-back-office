import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // server-only throws outside a Next.js server build; the tests run the server code directly (the stub is the integration config's too).
      "server-only": fileURLToPath(new URL("./tests/integration/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts", "tests/grants/evals/writer/**/*.test.ts"], // Phase 4 Task 28 (ruling T28-a): the writer eval sets, until S2 moves them into eval:grants
    // Task 92-4 fix round 1 (m10): no unit test reaches a real provider; a test that wants an address stubs its own
    // (tests/unit/test-config-overrides.test.ts checks every override is here)
    env: {
      GHL_BASE_URL: "http://127.0.0.1:9",
      GOOGLE_BASE_URL: "http://127.0.0.1:9",
      TWILIO_BASE_URL: "http://127.0.0.1:9",
      RESEND_BASE_URL: "http://127.0.0.1:9",
      STRIPE_BASE_URL: "http://127.0.0.1:9",
      AUTHORIZENET_BASE_URL: "http://127.0.0.1:9",
      CALENDLY_BASE_URL: "http://127.0.0.1:9",
      A2P_SITE_BASE_URL: "http://127.0.0.1:9",
      AUDIT_SITE_BASE_URL: "http://127.0.0.1:9", // Audit Task 7: a test that reads a site starts mocks/site.ts and points this there
      PLACES_BASE_URL: "http://127.0.0.1:9", // Audit Task 9: a test that reads Google's listings starts mocks/places.ts and points this there
      ANTHROPIC_BASE_URL: "http://127.0.0.1:9",
      OVERTURE_BASE_URL: "http://127.0.0.1:9", // Task R6a-2: the import's tests point it at a local folder (mocks/outreach-data.ts)
      LICENCE_BASE_URL: "http://127.0.0.1:9",
      DNS_BASE_URL: "http://127.0.0.1:9", // Task R6c-2: a test that checks a domain's records starts mocks/dns.ts and points this there
      GRANTS_GOV_BASE_URL: "http://127.0.0.1:9", // grants Task 15: the connector's tests hand it fetchImpl with the recorded fixtures
      SIMPLER_GRANTS_API_KEY: "", // a key in the terminal must never switch a test to the Simpler backend
      SIMPLER_GRANTS_BASE_URL: "http://127.0.0.1:9", // grants Task 16: same for the Simpler backend (fixtures built from the docs)
      SAM_BASE_URL: "http://127.0.0.1:9", // grants Task 17: and SAM.gov (fixture built from the docs)
      USASPENDING_BASE_URL: "http://127.0.0.1:9", // grants Phase 3: no test reaches a real source
      NIH_REPORTER_BASE_URL: "http://127.0.0.1:9", // grants Phase 3: no test reaches a real source
      NSF_AWARDS_BASE_URL: "http://127.0.0.1:9", // grants Phase 3: no test reaches a real source
      CA_GRANTS_BASE_URL: "http://127.0.0.1:9", // grants Phase 3: no test reaches a real source
      GRANT_DOCS_BASE_URL: "http://127.0.0.1:9", // grants Phase 3: no test reaches a real source
      SAM_API_KEY: "", // a key in the terminal must never reach a test
    },
  },
});
