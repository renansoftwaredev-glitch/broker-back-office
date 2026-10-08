import { defineConfig } from "@playwright/test";
import { GHL_MOCK_URL } from "./tests/e2e/mock-ghl";

try {
  process.loadEnvFile(".env.local"); // Supabase URL and keys for the app, global setup and tests
} catch {
  // no .env.local: rely on the environment
}

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  use: { baseURL: "http://localhost:3000" },
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    // Always its own server: the app's calls to GHL must go to the mock that tests/e2e/sync-settings.spec.ts starts, and a dev server
    // that was started earlier keeps its own environment (it could send a test token to the real GHL). With port 3000 taken, the run
    // stops with an error that says so: stop that server first.
    reuseExistingServer: false,
    env: { GHL_BASE_URL: GHL_MOCK_URL },
    timeout: 120_000,
  },
});
