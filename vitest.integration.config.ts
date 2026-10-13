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
    // No test may reach the real GHL, Google or Twilio: whatever .env.local says, their calls go to a port where nothing listens (or to a
    // fake or mock the test starts: tests/integration/mocks/google.ts and mocks/twilio.ts point GOOGLE_BASE_URL and TWILIO_BASE_URL at
    // themselves).
    env: { GHL_BASE_URL: "http://127.0.0.1:9", GOOGLE_BASE_URL: "http://127.0.0.1:9", TWILIO_BASE_URL: "http://127.0.0.1:9" },
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
