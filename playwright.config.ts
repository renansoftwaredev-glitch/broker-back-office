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
    reuseExistingServer: true,
    // The app's calls to GHL go to the mock that tests/e2e/sync-settings.spec.ts starts. A dev server that is already running keeps
    // its own environment, so stop it first (or start it with this GHL_BASE_URL) before running that spec.
    env: { GHL_BASE_URL: GHL_MOCK_URL },
    timeout: 120_000,
  },
});
