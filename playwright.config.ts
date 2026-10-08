import { defineConfig } from "@playwright/test";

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
    timeout: 120_000,
  },
});
