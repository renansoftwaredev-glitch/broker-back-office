// Grant intelligence Task 18 (spec §6, F4): originFor. A record is live only when its connector reads the vendor's own origin: the
// override is unset, or is exactly that origin. Any other override (a mock, a test server) makes it simulated, with the origin it came from.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProviderError } from "@/lib/automation/errors";
import { JobError } from "@/lib/grants/jobs/queue";
import { jobErrorOf, originFor } from "@/lib/grants/sources";

afterEach(() => vi.unstubAllEnvs());

describe("originFor", () => {
  it.each([
    ["GRANTS_GOV_BASE_URL", "https://api.grants.gov"],
    ["SIMPLER_GRANTS_BASE_URL", "https://api.simpler.grants.gov"],
    ["SAM_BASE_URL", "https://api.sam.gov"],
    ["USASPENDING_BASE_URL", "https://api.usaspending.gov"],
    ["NIH_REPORTER_BASE_URL", "https://api.reporter.nih.gov"],
    ["NSF_AWARDS_BASE_URL", "https://api.nsf.gov"],
    ["CA_GRANTS_BASE_URL", "https://data.ca.gov"],
  ] as const)("%s unset: live, from %s", (name, vendor) => {
    vi.stubEnv(name, "");
    expect(originFor(name)).toEqual({ data_origin: "live", retrieved_from: vendor });
  });

  it("the vendor's own origin (a trailing slash or spaces are trimmed): live", () => {
    vi.stubEnv("GRANTS_GOV_BASE_URL", " https://api.grants.gov/ ");
    expect(originFor("GRANTS_GOV_BASE_URL")).toEqual({ data_origin: "live", retrieved_from: "https://api.grants.gov" });
  });

  it("a Phase 3 source pointed at a mock: simulated", () => {
    vi.stubEnv("USASPENDING_BASE_URL", "http://127.0.0.1:54321");
    expect(originFor("USASPENDING_BASE_URL")).toEqual({ data_origin: "simulated", retrieved_from: "http://127.0.0.1:54321" });
  });

  it("a mock: simulated, with the mock's origin", () => {
    vi.stubEnv("GRANTS_GOV_BASE_URL", "http://127.0.0.1:54321");
    expect(originFor("GRANTS_GOV_BASE_URL")).toEqual({ data_origin: "simulated", retrieved_from: "http://127.0.0.1:54321" });
  });

  it("the vendor's host with a path, another vendor's origin, or http: simulated", () => {
    vi.stubEnv("GRANTS_GOV_BASE_URL", "https://api.grants.gov/v1");
    expect(originFor("GRANTS_GOV_BASE_URL")).toEqual({ data_origin: "simulated", retrieved_from: "https://api.grants.gov" });
    vi.stubEnv("SAM_BASE_URL", "https://api.grants.gov");
    expect(originFor("SAM_BASE_URL").data_origin).toBe("simulated");
    vi.stubEnv("SIMPLER_GRANTS_BASE_URL", "http://api.simpler.grants.gov");
    expect(originFor("SIMPLER_GRANTS_BASE_URL")).toEqual({ data_origin: "simulated", retrieved_from: "http://api.simpler.grants.gov" });
  });

  it("in production an override that is not the vendor's refuses, as the connector does (it never reads as live)", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("GRANTS_GOV_BASE_URL", "http://127.0.0.1:54321");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => originFor("GRANTS_GOV_BASE_URL")).toThrow(ProviderError);
    vi.stubEnv("GRANTS_GOV_BASE_URL", "https://api.grants.gov");
    expect(originFor("GRANTS_GOV_BASE_URL")).toEqual({ data_origin: "live", retrieved_from: "https://api.grants.gov" });
  });
});

describe("jobErrorOf", () => {
  it("a provider code without its tag, in lower case; 5xx, 429, timeouts and shape changes retry", () => {
    expect(jobErrorOf("grants_gov", new ProviderError("GRANTS_GOV_HTTP_500", 500, true, null))).toMatchObject({ code: "http_500", retryable: true });
    expect(jobErrorOf("grants_gov", new ProviderError("SIMPLER_GRANTS_GOV_HTTP_429", 429, true, 7_000))).toMatchObject({ code: "http_429", retryable: true, retryAfterMs: 7_000 });
    expect(jobErrorOf("grants_gov", new ProviderError("GRANTS_GOV_TIMEOUT", null, true, null))).toMatchObject({ code: "timeout", retryable: true });
    expect(jobErrorOf("grants_gov", new ProviderError("GRANTS_GOV_SHAPE", 200, true, null))).toMatchObject({ code: "shape", retryable: true });
    // Phase 3 Task 13: the award sources' tags too (NSF's error notice is a 200 that does not parse)
    expect(jobErrorOf("usaspending", new ProviderError("USASPENDING_HTTP_503", 503, true, null))).toMatchObject({ code: "http_503", retryable: true });
    expect(jobErrorOf("nih_reporter", new ProviderError("NIH_REPORTER_NETWORK", null, true, null))).toMatchObject({ code: "network", retryable: true });
    expect(jobErrorOf("nsf_awards", new ProviderError("NSF_AWARDS_SHAPE", 200, true, null))).toMatchObject({ code: "shape", retryable: true });
  });

  it("a refused request (4xx) does not retry; a SAM.gov 429 is its daily quota and does not retry", () => {
    expect(jobErrorOf("grants_gov", new ProviderError("SIMPLER_GRANTS_GOV_HTTP_401", 401, true, null))).toMatchObject({ code: "http_401", retryable: false });
    expect(jobErrorOf("sam_listings", new ProviderError("SAM_HTTP_429", 429, true, null))).toMatchObject({ code: "quota_exceeded", retryable: false });
    expect(jobErrorOf("sam_listings", new ProviderError("SAM_HTTP_503", 503, true, null))).toMatchObject({ code: "http_503", retryable: true });
  });

  it("a code that never succeeds on a retry (a test override in production) is not retried", () => {
    expect(jobErrorOf("grants_gov", new ProviderError("TEST_OVERRIDE_IN_PRODUCTION", null, false, null))).toMatchObject({ code: "test_override_in_production", retryable: false });
  });

  it("the sync's own JobError passes through unchanged", () => {
    const own = new JobError("too_many_pages", false);
    expect(jobErrorOf("sam_listings", own)).toBe(own);
  });

  it("anything else keeps the worker's code (a database error's SQLSTATE) and retries", () => {
    expect(jobErrorOf("grants_gov", new Error("Could not save (database error 57014)"))).toMatchObject({ code: "DB_57014", retryable: true });
  });
});
