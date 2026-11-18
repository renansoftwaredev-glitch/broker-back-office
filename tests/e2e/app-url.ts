// The local addresses of an e2e run, from the environment, with the usual ones as defaults (a second checkout sets its own in .env.local).
// This module loads .env.local itself, before it reads them: imports run before the importing module's own code, so playwright.config.ts
// would read these values before its own load. A worker inherits the runner's environment, so it sees the same values.
import { parseAppUrl, parsePort, portOf } from "../../scripts/shared";

try {
  process.loadEnvFile(".env.local"); // Supabase URL and keys for the app, global setup and tests; these addresses when a checkout moves them
} catch {
  // no .env.local: rely on the environment
}

// The app that Playwright starts and the specs open, as an origin (an empty APP_URL counts as unset).
export const APP_URL = parseAppUrl(process.env.APP_URL, "http://localhost:3000");
// The dev server's port, always APP_URL's: playwright.config.ts passes it as PORT, which next dev reads from the environment.
export const APP_PORT = portOf(APP_URL);

// The port of the GHL mock (mock-ghl.ts).
export const GHL_MOCK_PORT = parsePort(process.env.GHL_MOCK_PORT, 4599, "GHL_MOCK_PORT");

// The port of the Google mock (tests/integration/mocks/google.ts, engine Task 20): the app is started with GOOGLE_BASE_URL pointing at it.
export const GOOGLE_MOCK_PORT = parsePort(process.env.GOOGLE_MOCK_PORT, 4698, "GOOGLE_MOCK_PORT");
export const GOOGLE_MOCK_URL = `http://127.0.0.1:${GOOGLE_MOCK_PORT}`;
// Test-only values for the app's Google OAuth client, so an e2e run never uses real Google keys, whatever .env.local holds (EN88).
export const GOOGLE_TEST_CLIENT = { id: "e2e-google-client.apps.example.test", secret: "e2e-google-client-secret" };

// The port of the Twilio mock (tests/integration/mocks/twilio.ts, engine Task 27): the app is started with TWILIO_BASE_URL pointing at it, so
// an e2e run never reaches Twilio. Clear of 3100, 4699, 553xx and 543xx.
export const TWILIO_MOCK_PORT = parsePort(process.env.TWILIO_MOCK_PORT, 4697, "TWILIO_MOCK_PORT");
export const TWILIO_MOCK_URL = `http://127.0.0.1:${TWILIO_MOCK_PORT}`;

// The port of the Resend mock (tests/integration/mocks/resend.ts, engine Task 58): the app is started with RESEND_BASE_URL pointing at it,
// so an e2e run never reaches Resend. Clear of 3100, 4697-4699, 553xx and 543xx.
export const RESEND_MOCK_PORT = parsePort(process.env.RESEND_MOCK_PORT, 4696, "RESEND_MOCK_PORT");
export const RESEND_MOCK_URL = `http://127.0.0.1:${RESEND_MOCK_PORT}`;

// The port of the Stripe mock (tests/integration/mocks/stripe.ts, engine Task 26) and the test-only key the app is started with: the app
// calls the mock for a client's own connected account (payments.spec.ts), so an e2e run never reaches Stripe. Clear of 3100, 4696-4699,
// 553xx and 543xx. No agency in the e2e suite has an alert client, so the proposal's "Pay the setup fee" box stays hidden (Task 25).
export const STRIPE_MOCK_PORT = parsePort(process.env.STRIPE_MOCK_PORT, 4695, "STRIPE_MOCK_PORT");
export const STRIPE_MOCK_URL = `http://127.0.0.1:${STRIPE_MOCK_PORT}`;
export const STRIPE_TEST = { key: "rk_test_e2e_stripe_mock_only", connectClientId: "ca_e2e_stripe_mock_only" };

// The port of the Authorize.net mock (tests/integration/mocks/authorizenet.ts, engine Task 41): the app is started with
// AUTHORIZENET_BASE_URL pointing at it, so an e2e run never reaches Authorize.net, and the customer's browser posts the hosted form there
// too. Clear of 3100, 4695-4699, 553xx and 543xx.
export const ANET_MOCK_PORT = parsePort(process.env.ANET_MOCK_PORT, 4694, "ANET_MOCK_PORT");
export const ANET_MOCK_URL = `http://127.0.0.1:${ANET_MOCK_PORT}`;

// The port of the Calendly mock (tests/integration/mocks/calendly.ts, engine Task 48): the app is started with CALENDLY_BASE_URL pointing
// at it, so an e2e run never reaches Calendly. Clear of 3100, 4694-4699, 553xx and 543xx.
export const CALENDLY_MOCK_PORT = parsePort(process.env.CALENDLY_MOCK_PORT, 4693, "CALENDLY_MOCK_PORT");
export const CALENDLY_MOCK_URL = `http://127.0.0.1:${CALENDLY_MOCK_PORT}`;

// The port of the Claude stand-in (tests/integration/mocks/anthropic.ts, Task R4b-3): the app is started with ANTHROPIC_BASE_URL pointing at it
// and a test-only key, so an e2e run never reaches Anthropic whatever .env.local holds. Clear of 3100, 4693-4699, 553xx and 543xx.
export const ANTHROPIC_MOCK_PORT = parsePort(process.env.ANTHROPIC_MOCK_PORT, 4692, "ANTHROPIC_MOCK_PORT");
export const ANTHROPIC_MOCK_URL = `http://127.0.0.1:${ANTHROPIC_MOCK_PORT}`;
export const ANTHROPIC_TEST_KEY = "e2e-anthropic-mock-only";

// The port of the site mock (tests/integration/mocks/site.ts, Audit Task 7): the app is started with AUDIT_SITE_BASE_URL pointing at it, so an
// e2e run never reads a real website. Clear of 3100, 4692-4699, 553xx and 543xx.
export const AUDIT_SITE_MOCK_PORT = parsePort(process.env.AUDIT_SITE_MOCK_PORT, 4691, "AUDIT_SITE_MOCK_PORT");
export const AUDIT_SITE_MOCK_URL = `http://127.0.0.1:${AUDIT_SITE_MOCK_PORT}`;

// The port of the Places mock (tests/integration/mocks/places.ts, Audit Task 9): the app is started with PLACES_BASE_URL pointing at it, so an
// e2e run never reaches Google's Places API. Clear of 3100, 4691-4699, 553xx and 543xx.
export const PLACES_MOCK_PORT = parsePort(process.env.PLACES_MOCK_PORT, 4690, "PLACES_MOCK_PORT");
export const PLACES_MOCK_URL = `http://127.0.0.1:${PLACES_MOCK_PORT}`;

// The port of the DNS stand-in (tests/integration/mocks/dns.ts, Task R6c-2): the app is started with DNS_BASE_URL pointing at it, so an e2e
// run never looks up a real domain's records. Clear of 3100, 4690-4699, 553xx and 543xx.
export const DNS_MOCK_PORT = parsePort(process.env.DNS_MOCK_PORT, 4689, "DNS_MOCK_PORT");
export const DNS_MOCK_URL = `http://127.0.0.1:${DNS_MOCK_PORT}`;

// The port of the official-docs mock (tests/integration/mocks/official-docs.ts, grants Phase 3 Task 16): global setup starts it and serves the
// grant fixture seed's attachment there; the app is started with GRANT_DOCS_BASE_URL pointing at it, so an e2e run never fetches a real
// official document. Clear of 3100, 4689-4699, 553xx and 543xx.
export const OFFICIAL_DOCS_MOCK_PORT = parsePort(process.env.OFFICIAL_DOCS_MOCK_PORT, 4688, "OFFICIAL_DOCS_MOCK_PORT");
export const OFFICIAL_DOCS_MOCK_URL = `http://127.0.0.1:${OFFICIAL_DOCS_MOCK_PORT}`;
