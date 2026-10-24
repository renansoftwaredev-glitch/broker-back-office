import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { noAnswer } from "@/lib/auth/messages";

// C172: only a request that got no answer keeps a person on an auth page; a real answer (signed out, a refusal) still moves them on.
describe("noAnswer", () => {
  it("is true for the library's retryable fetch error (no answer, or a 5xx)", () => {
    expect(noAnswer(new AuthRetryableFetchError("Failed to fetch", 0))).toBe(true);
    expect(noAnswer(new AuthRetryableFetchError("Bad Gateway", 502))).toBe(true);
  });

  it("is false for an answer and for anything else", () => {
    expect(noAnswer(new AuthSessionMissingError())).toBe(false);
    expect(noAnswer(new AuthApiError("invalid JWT", 403, "bad_jwt"))).toBe(false);
    expect(noAnswer(new TypeError("Failed to fetch"))).toBe(false);
    expect(noAnswer(null)).toBe(false);
  });
});
