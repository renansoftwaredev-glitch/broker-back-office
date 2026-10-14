import { describe, expect, test } from "vitest";
import {
  AUTH_WAIT_MS,
  classify,
  GATE_ERROR_HOLD_MS,
  PERMANENT_CODES,
  ProviderError,
  RETRY_LADDER_MS,
  RETRY_TOTAL_MS,
  retryDelayMs,
} from "@/lib/automation/errors";
import type { Delivery } from "@/lib/automation/registry";

const HOUR = 3_600_000;

describe("classify (spec 4.5)", () => {
  test.each([
    [new ProviderError("X_HTTP_401", 401, true, null), "same_id_resend", "auth"],
    [new ProviderError("X_HTTP_403", 403, true, null), "at_most_once", "auth"],
    [new ProviderError("X_HTTP_429", 429, true, 5_000), "at_most_once", "rate_limit"],
    [new ProviderError("TWILIO_21610", 400, true, null), "at_most_once", "permanent"],
    [new ProviderError("X_HTTP_400", 400, true, null), "same_id_resend", "permanent"],
    [new ProviderError("X_HTTP_404", 404, true, null), "idempotent_key", "permanent"],
    [new ProviderError("X_HTTP_408", 408, true, null), "at_most_once", "transient"], // EN40: the server did not process the request
    [new ProviderError("X_HTTP_408", 408, true, null), "same_id_resend", "transient"],
    [new ProviderError("X_HTTP_425", 425, true, null), "at_most_once", "transient"],
    [new ProviderError("X_HTTP_425", 425, true, null), "idempotent_key", "transient"],
    [new ProviderError("X_HTTP_422", 422, true, null), "at_most_once", "permanent"],
    [new ProviderError("TWILIO_21610", null, true, null), "same_id_resend", "permanent"], // a listed code is permanent whatever the status
    [new ProviderError("X_HTTP_503", 503, true, null), "at_most_once", "unknown"], // a 5xx on a send gives unknown
    [new ProviderError("X_HTTP_503", 503, true, null), "same_id_resend", "transient"],
    [new ProviderError("X_HTTP_500", 500, true, null), "idempotent_key", "transient"],
    [new ProviderError("X_HTTP_500", 500, true, null), "internal", "transient"],
    [new ProviderError("X_TIMEOUT", null, true, null), "at_most_once", "unknown"],
    [new ProviderError("X_TIMEOUT", null, true, null), "idempotent_key", "transient"],
    [new ProviderError("X_UNREACHABLE", null, false, null), "at_most_once", "transient"], // never reached: safe to retry even a send
    // carry 4 (Task 25, ledger l.165): Stripe's key still in use (409) and 423 are transient, never permanent
    [new ProviderError("STRIPE_KEY_IN_USE", 409, false, null), "idempotent_key", "transient"],
    [new ProviderError("STRIPE_KEY_IN_USE", 409, false, null), "at_most_once", "transient"],
    [new ProviderError("STRIPE_LOCKED", 423, false, null), "idempotent_key", "transient"],
    [new ProviderError("STRIPE_HTTP_409", 409, true, null), "idempotent_key", "permanent"], // another 409 (a key reused with other parameters)
    [new Error("boom"), "at_most_once", "unknown"],
    [new Error("boom"), "idempotent_key", "transient"],
    ["a thrown string", "at_most_once", "unknown"],
    [undefined, "same_id_resend", "transient"],
    // Task 12: a webhook (same_id_resend) is re-sent with its same id after a 5xx, a 408 or 425, a timeout or a reset (EN53)
    [new ProviderError("WEBHOOK_HTTP_302", 302, true, null), "same_id_resend", "permanent"], // a redirect is never followed, so it repeats
    [new ProviderError("X_HTTP_304", 304, true, null), "idempotent_key", "permanent"],
    [new ProviderError("WEBHOOK_HTTP_401", 401, true, null), "same_id_resend", "permanent"], // a webhook has no connection to renew
    [new ProviderError("WEBHOOK_HTTP_403", 403, true, null), "same_id_resend", "permanent"],
    [new ProviderError("WEBHOOK_HTTP_429", 429, true, 5_000), "same_id_resend", "rate_limit"],
    [new ProviderError("WEBHOOK_HTTP_408", 408, true, null), "same_id_resend", "transient"],
    [new ProviderError("WEBHOOK_HTTP_503", 503, true, null), "same_id_resend", "transient"],
    [new ProviderError("WEBHOOK_TIMEOUT", null, true, null), "same_id_resend", "transient"], // EN53: the receiver dedupes on webhook-id
    [new ProviderError("WEBHOOK_NETWORK", null, true, null), "same_id_resend", "transient"],
    [new ProviderError("WEBHOOK_TIMEOUT", null, false, null), "same_id_resend", "transient"],
    [new ProviderError("X_NETWORK", null, true, null), "at_most_once", "unknown"], // a send's lost answer is unchanged
    [new ProviderError("WEBHOOK_UNREACHABLE", null, false, null), "same_id_resend", "transient"], // nothing left: safe to try again
    [new ProviderError("WEBHOOK_ADDRESS_REFUSED", 400, false, null), "same_id_resend", "permanent"],
  ])("classify %o on %s is %s", (error, delivery, expected) => expect(classify(error, delivery as Delivery)).toBe(expected));
});

describe("ProviderError", () => {
  test("the message is the code, and the error holds only its four facts and a name", () => {
    const error = new ProviderError("ACME_HTTP_500", 500, true, 7_000);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("ACME_HTTP_500");
    expect(Object.keys(error).sort()).toEqual(["code", "name", "reached", "retryAfterMs", "status"]);
  });
});

describe("constants", () => {
  test("values of the spec", () => {
    expect(PERMANENT_CODES).toEqual(new Set(["TWILIO_21610", "TWILIO_21211", "TWILIO_21614", "WEBHOOK_HTTP_401", "WEBHOOK_HTTP_403", "GMAIL_DOMAIN_POLICY", "GMAIL_BAD_RECIPIENT", "GMAIL_BAD_MESSAGE", "GMAIL_HTTP_403", "MESSAGE_TOO_LARGE", "CALENDAR_QUOTA_EXCEEDED", "CALENDAR_HTTP_403", "GHL_DND", "STRIPE_NOT_SET_UP", "GBP_WAITING_APPROVAL", "GBP_FORBIDDEN", "TEST_OVERRIDE_IN_PRODUCTION"]));
    expect(RETRY_LADDER_MS).toEqual([60_000, 300_000, 1_800_000, 7_200_000, 28_800_000, 86_400_000]);
    expect(RETRY_TOTAL_MS).toBe(72 * HOUR);
    expect(AUTH_WAIT_MS).toBe(72 * HOUR);
    expect(GATE_ERROR_HOLD_MS).toBe(15 * 60_000);
  });
});

describe("retryDelayMs", () => {
  // A random() just under 1: floor(random * rung) is rung - 1 (0.999999 would give rung - 1.8 and less on the long rungs).
  const nearOne = () => 1 - 1e-12;
  test("the ladder with full jitter: top of each rung, a 1 s floor, and no seventh try", () => {
    expect(RETRY_LADDER_MS.map((_, i) => retryDelayMs(i, 0, 0, nearOne))).toEqual([59_999, 299_999, 1_799_999, 7_199_999, 28_799_999, 86_399_999]);
    expect(retryDelayMs(0, 0, 0, () => 0)).toBe(1_000);
    expect(retryDelayMs(5, 0, 0, () => 0)).toBe(1_000);
    expect(retryDelayMs(6, 0, 0, () => 0.5)).toBeNull();
  });
  test("a delay is a whole number inside its rung", () => {
    expect(retryDelayMs(2, 0, 0, () => 0.5)).toBe(900_000);
    for (let i = 0; i < 200; i++) {
      const delay = retryDelayMs(1, 0, 0);
      expect(Number.isInteger(delay)).toBe(true);
      expect(delay).toBeGreaterThanOrEqual(1_000);
      expect(delay).toBeLessThan(300_000);
    }
  });
  test("an attempt outside 0 to 5 has no rung", () => {
    expect(retryDelayMs(-1, 0, 0, () => 0.5)).toBeNull();
    expect(retryDelayMs(1.5, 0, 0, () => 0.5)).toBeNull();
    expect(retryDelayMs(Number.NaN, 0, 0, () => 0.5)).toBeNull();
  });
  test("no retry is scheduled past 72 hours from the first failure", () => {
    expect(retryDelayMs(5, 0, 50 * HOUR, () => 1)).toBeNull();
    expect(retryDelayMs(5, 0, 48 * HOUR, () => 1)).toBe(24 * HOUR); // lands exactly on 72 h: still allowed
    expect(retryDelayMs(5, 0, 48 * HOUR + 1, () => 1)).toBeNull();
  });
  test("a null first failure means this is the first failure", () => {
    expect(retryDelayMs(5, null, 1_000 * HOUR, () => 1)).toBe(24 * HOUR);
  });
});
