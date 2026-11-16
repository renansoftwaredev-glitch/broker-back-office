// Test-only base-URL overrides (engine Task 89, EN178; carries ledger l.695 M5, l.761 M1). Each connector reads its override here, at call
// time. Outside production it points the connector at a mock (the tests and the e2e run). In production (NODE_ENV or Vercel's VERCEL_ENV
// says so) an override that is not the vendor's own address makes that connector refuse to start: TEST_OVERRIDE_IN_PRODUCTION (a
// permanent failure) and one plain logged line naming the variable, never its value. The mock is never used silently. The vendor's own
// address (exact origin) reads as unset. Pure apart from the log: no server-only import, so the unit tests and instrumentation can load it.
import { ProviderError } from "@/lib/automation/errors";

export const TEST_OVERRIDES = {
  GHL_BASE_URL: { vendor: "GoHighLevel", origins: ["https://services.leadconnectorhq.com"] },
  GOOGLE_BASE_URL: {
    vendor: "Google",
    origins: [
      "https://accounts.google.com",
      "https://oauth2.googleapis.com",
      "https://www.googleapis.com",
      "https://gmail.googleapis.com",
      "https://mybusiness.googleapis.com",
      "https://mybusinessaccountmanagement.googleapis.com",
      "https://mybusinessbusinessinformation.googleapis.com",
      "https://pagespeedonline.googleapis.com", // the audit's speed test (Audit Task 7)
    ],
  },
  TWILIO_BASE_URL: {
    vendor: "Twilio",
    origins: ["https://api.twilio.com", "https://messaging.twilio.com", "https://pricing.twilio.com", "https://trusthub.twilio.com", "https://intelligence.twilio.com"],
  },
  RESEND_BASE_URL: { vendor: "Resend", origins: ["https://api.resend.com"] },
  STRIPE_BASE_URL: { vendor: "Stripe", origins: ["https://api.stripe.com"] },
  // engine Task 41: the API host and the hosted payment form's host, production and sandbox (AUTHORIZENET_SANDBOX picks between them)
  AUTHORIZENET_BASE_URL: {
    vendor: "Authorize.net",
    origins: ["https://api.authorize.net", "https://accept.authorize.net", "https://apitest.authorize.net", "https://test.authorize.net"],
  },
  // engine Task 48: the client's own Calendly account (users/me and its webhook subscriptions)
  CALENDLY_BASE_URL: { vendor: "Calendly", origins: ["https://api.calendly.com"] },
  // the A2P website read goes through the address guard (safeGet) in production; there is no vendor address to point it at
  A2P_SITE_BASE_URL: { vendor: "A2P website review", origins: [] },
  // Audit Task 7: the public sites the audit reads go through the address guard in production; tests and the e2e run read a site mock
  AUDIT_SITE_BASE_URL: { vendor: "audit site reader", origins: [] },
  // Audit Task 9: Google's Places API (New), the audit's live listing, nearby places and the place step
  PLACES_BASE_URL: { vendor: "Google Places", origins: ["https://places.googleapis.com"] },
  // Task R4b-3: the AI (Claude) on Trifecta's key; tests and the e2e run point it at a fake, so no test reaches Anthropic
  ANTHROPIC_BASE_URL: { vendor: "Anthropic", origins: ["https://api.anthropic.com"] },
  // Task R6a-2: Overture's places are read from its public S3 bucket and its STAC catalog (no https origin to name here); tests point the
  // import at a local folder of fixture files laid out as the bucket is (tests/integration/mocks/outreach-data.ts)
  OVERTURE_BASE_URL: { vendor: "Overture Maps import", origins: [] },
  // Task R6a-2: the licence files: Florida DBPR's downloads, TSBPE's lists and the Texas Open Data Portal (TDLR); tests point all three at one mock
  LICENCE_BASE_URL: { vendor: "licence file import", origins: ["https://www2.myfloridalicense.com", "https://tsbpe.texas.gov", "https://data.texas.gov"] },
  // Task R6c-2: an outreach domain's records are looked up through node:dns in production (no address to name here); tests and the e2e run
  // point the check at a stand-in that answers as Google Public DNS's JSON API (tests/integration/mocks/dns.ts)
  DNS_BASE_URL: { vendor: "DNS record check", origins: [] },
  // grant intelligence Task 15: Grants.gov's keyless legacy API (search2, fetchOpportunity)
  GRANTS_GOV_BASE_URL: { vendor: "Grants.gov", origins: ["https://api.grants.gov"] },
  // grant intelligence Task 16: the Simpler.Grants.gov API (opportunity search and detail), used when SIMPLER_GRANTS_API_KEY is set
  SIMPLER_GRANTS_BASE_URL: { vendor: "Simpler.Grants.gov", origins: ["https://api.simpler.grants.gov"] },
  // grant intelligence Task 17: SAM.gov's Assistance Listings API (federal programs), used when SAM_API_KEY is set
  SAM_BASE_URL: { vendor: "SAM.gov", origins: ["https://api.sam.gov"] },
  // grant intelligence Phase 3 Task 2: the award sources (USAspending, NIH RePORTER, NSF) and California's open-data portal; official documents
  // have no vendor origin (the fetcher of Task 7 sets its own origin and goes through the address guard)
  USASPENDING_BASE_URL: { vendor: "USAspending", origins: ["https://api.usaspending.gov"] },
  NIH_REPORTER_BASE_URL: { vendor: "NIH RePORTER", origins: ["https://api.reporter.nih.gov"] },
  NSF_AWARDS_BASE_URL: { vendor: "NSF Awards", origins: ["https://api.nsf.gov"] },
  CA_GRANTS_BASE_URL: { vendor: "California Grants Portal", origins: ["https://data.ca.gov"] },
  GRANT_DOCS_BASE_URL: { vendor: "official grant documents", origins: [] },
} as const satisfies Record<string, { vendor: string; origins: readonly string[] }>;
export type OverrideName = keyof typeof TEST_OVERRIDES;

export const isProduction = (): boolean => process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production";

const originOf = (value: string): string | null => (URL.canParse(value) ? new URL(value).origin : null);

// The vendor's own address only when the whole value is that origin (a path after it is not the vendor's root either).
export const isVendor = (name: OverrideName, base: string): boolean =>
  (TEST_OVERRIDES[name].origins as readonly string[]).includes(originOf(base) ?? "") && originOf(base) === base;

const words = (name: OverrideName) =>
  `${name} is a test-only setting and is set in production, so the ${TEST_OVERRIDES[name].vendor} connector will not start. ` +
  "Remove it in Vercel (Settings, Environment Variables, Production) and redeploy (docs/go-live.md section 11).";

/** The override for this connector (trimmed, no trailing slash), or null for the vendor's own address. Throws in production (above). */
export function testBase(name: OverrideName): string | null {
  const base = process.env[name]?.trim().replace(/\/+$/, "");
  if (!base) return null;
  if (!isProduction()) return base;
  if (isVendor(name, base)) return null;
  console.error(words(name)); // on every refused call: it only happens in a misconfigured production, where it must be seen
  throw new ProviderError("TEST_OVERRIDE_IN_PRODUCTION", null, false, null);
}

/** Every override set in production that a connector would refuse, in words (logged once when the server starts: instrumentation.ts). */
export function overrideProblems(): string[] {
  if (!isProduction()) return [];
  return (Object.keys(TEST_OVERRIDES) as OverrideName[]).flatMap((name) => {
    const base = process.env[name]?.trim().replace(/\/+$/, "");
    return base && !isVendor(name, base) ? [words(name)] : [];
  });
}
