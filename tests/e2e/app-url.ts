// The local addresses of an e2e run, from the environment, with the usual ones as defaults (a second checkout sets its own in .env.local).
// This module loads .env.local itself, before it reads them: imports run before the importing module's own code, so playwright.config.ts
// would read these values before its own load. A worker inherits the runner's environment, so it sees the same values.
try {
  process.loadEnvFile(".env.local"); // Supabase URL and keys for the app, global setup and tests; these addresses when a checkout moves them
} catch {
  // no .env.local: rely on the environment
}

// The app that Playwright starts and the specs open. The dev server's port comes from PORT (next dev reads it from the environment, not
// from .env files; Playwright passes the runner's environment on), so PORT and APP_URL must name the same port.
export const APP_URL = process.env.APP_URL ?? "http://localhost:3000";

// The port of the GHL mock (mock-ghl.ts).
const mockPort = process.env.GHL_MOCK_PORT ?? "4599";
if (!/^\d{1,5}$/.test(mockPort) || Number(mockPort) < 1 || Number(mockPort) > 65535) {
  throw new Error(`GHL_MOCK_PORT must be a port number from 1 to 65535, not "${mockPort}"`);
}
export const GHL_MOCK_PORT = Number(mockPort);
