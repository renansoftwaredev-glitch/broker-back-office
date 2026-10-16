import { afterEach, describe, expect, test, vi } from "vitest";
import { ProviderError } from "@/lib/automation/errors";
import { googleUrl } from "@/lib/connectors/google/oauth";
import { resendUrl } from "@/lib/connectors/resend/client";
import { overrideProblems, TEST_OVERRIDES, testBase } from "@/lib/connectors/test-override";
import { twilioUrl } from "@/lib/connectors/twilio/client";

// Task 89 (EN178; carries ledger l.695 M5 and l.761 M1): a test-only base-URL override is refused in production, never silently used.

const MOCK = "http://127.0.0.1:4797";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof ProviderError ? error.code : `not a ProviderError: ${String(error)}`;
  }
  return "used";
};

describe("testBase", () => {
  test("outside production the override is used, trimmed and without a trailing slash", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("TWILIO_BASE_URL", ` ${MOCK}/ `);
    expect(testBase("TWILIO_BASE_URL")).toBe(MOCK);
    expect(twilioUrl("api", "/x")).toBe(`${MOCK}/x`);
  });

  test("unset or empty: the vendor's own address, in production too", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RESEND_BASE_URL", "");
    expect(testBase("RESEND_BASE_URL")).toBeNull();
    expect(resendUrl("/emails")).toBe("https://api.resend.com/emails");
  });

  test.each(Object.keys(TEST_OVERRIDES))("%s pointing at a mock in production: the connector refuses with a plain logged error", (name) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv(name, MOCK);
    expect(refusal(() => testBase(name as keyof typeof TEST_OVERRIDES))).toBe("TEST_OVERRIDE_IN_PRODUCTION");
    const text = log.mock.calls.map((call) => call.join(" ")).join("\n");
    expect(text).toContain(`${name} is a test-only setting`);
    expect(text).toContain("Remove it");
    expect(text).not.toContain("127.0.0.1"); // the value itself is never logged
  });

  test("VERCEL_ENV=production refuses too, whatever NODE_ENV says", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("GOOGLE_BASE_URL", MOCK);
    expect(refusal(() => googleUrl("https://oauth2.googleapis.com", "/token"))).toBe("TEST_OVERRIDE_IN_PRODUCTION");
  });

  test("the vendor's own address in production is allowed and reads as unset", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TWILIO_BASE_URL", "https://api.twilio.com/");
    expect(testBase("TWILIO_BASE_URL")).toBeNull();
    expect(twilioUrl("messaging", "/v1/Services")).toBe("https://messaging.twilio.com/v1/Services");
    vi.stubEnv("GHL_BASE_URL", "https://services.leadconnectorhq.com");
    expect(testBase("GHL_BASE_URL")).toBeNull();
  });

  test("a look-alike of the vendor is refused (the host must match exactly)", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "production");
    for (const value of ["https://api.twilio.com.evil.test", "http://api.twilio.com", "https://evil.test/api.twilio.com", "not a url"]) {
      vi.stubEnv("TWILIO_BASE_URL", value);
      expect(refusal(() => testBase("TWILIO_BASE_URL")), value).toBe("TEST_OVERRIDE_IN_PRODUCTION");
    }
  });

  test("the refusal is permanent: a retry cannot succeed until the setting is removed", async () => {
    const { PERMANENT_CODES } = await import("@/lib/automation/errors");
    expect(PERMANENT_CODES.has("TEST_OVERRIDE_IN_PRODUCTION")).toBe(true);
  });
});

describe("overrideProblems (logged once when the server starts)", () => {
  test("names every override set in production, never its value", () => {
    vi.stubEnv("NODE_ENV", "production");
    for (const name of Object.keys(TEST_OVERRIDES)) vi.stubEnv(name, ""); // the unit config sets every one (Task 92-4 fix round 1, m10)
    vi.stubEnv("STRIPE_BASE_URL", MOCK);
    vi.stubEnv("A2P_SITE_BASE_URL", MOCK);
    vi.stubEnv("GHL_BASE_URL", "https://services.leadconnectorhq.com");
    const problems = overrideProblems();
    expect(problems).toHaveLength(2);
    expect(problems.join(" ")).toMatch(/STRIPE_BASE_URL.*Stripe/);
    expect(problems.join(" ")).toMatch(/A2P_SITE_BASE_URL/);
    expect(problems.join(" ")).not.toContain("127.0.0.1");
  });

  test("none outside production", () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("STRIPE_BASE_URL", MOCK);
    expect(overrideProblems()).toEqual([]);
  });
});
