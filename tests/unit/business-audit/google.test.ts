import { afterEach, expect, test, vi } from "vitest";
import { placeLive } from "@/lib/business-audit/google";

// Audit Batch C fix round 1, M5: a stored place ID that is not one Google writes is never put in a request path.
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("a bad stored place ID makes no call", async () => {
  vi.stubEnv("AUDIT_GOOGLE_API_KEY", "places-test-key");
  const fetch = vi.spyOn(globalThis, "fetch");
  const supabase = { rpc: vi.fn() } as never;
  for (const id of ["ChIJ/../x", "a b", "", "x".repeat(301)]) expect(await placeLive({ supabase, clientId: 7 }, id)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
