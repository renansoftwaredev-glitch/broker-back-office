import { expect, test } from "vitest";
import { verifyStandardWebhook } from "@/lib/automation/webhooks";
import { resendError } from "@/lib/connectors/resend/client";
import { domainState, keyWords, RECORD_STATUS_WORDS } from "@/lib/connectors/resend/spec";

// The client's own Resend account (engine Task 58): the Svix (Standard Webhooks) signature with the official test vector, the key errors
// in words (EN137), the domain statuses in words (EN138) and Resend's errors by name (verify rows 5, 22, 42).

// docs.svix.com "Example signatures" (task-58-verify.md row 39), recomputed there with Node; the clock is the vector's own (EN140).
const VECTOR = {
  secret: "whsec_plJ3nmyCDGBKInavdOK15jsl",
  id: "msg_loFOjxBNrRLzqYUf",
  timestamp: 1731705121,
  body: '{"event_type":"ping","data":{"success":true}}',
  signature: "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=",
};
const svix = (overrides: Record<string, string> = {}) =>
  new Headers({ "svix-id": VECTOR.id, "svix-timestamp": String(VECTOR.timestamp), "svix-signature": VECTOR.signature, ...overrides });

test("the official Svix test vector verifies with its own clock, and nothing else does", () => {
  expect(verifyStandardWebhook(VECTOR.secret, svix(), VECTOR.body, VECTOR.timestamp)).toEqual({ ok: true, id: VECTOR.id });
  // any of several listed signatures; a v2 entry is not ours
  expect(verifyStandardWebhook(VECTOR.secret, svix({ "svix-signature": `v2,abc v1,bm90IGl0 ${VECTOR.signature}` }), VECTOR.body, VECTOR.timestamp).ok).toBe(true);
  // 5 minutes either way is our own tolerance [A] (row 38: no official number)
  expect(verifyStandardWebhook(VECTOR.secret, svix(), VECTOR.body, VECTOR.timestamp + 300).ok).toBe(true);
  expect(verifyStandardWebhook(VECTOR.secret, svix(), VECTOR.body, VECTOR.timestamp + 301)).toEqual({ ok: false, code: "STALE" });
  expect(verifyStandardWebhook(VECTOR.secret, svix(), VECTOR.body, VECTOR.timestamp - 301)).toEqual({ ok: false, code: "STALE" });
  // a changed body, id or secret; a missing header
  expect(verifyStandardWebhook(VECTOR.secret, svix(), VECTOR.body.replace("true", "false"), VECTOR.timestamp)).toEqual({ ok: false, code: "BAD_SIGNATURE" });
  expect(verifyStandardWebhook(VECTOR.secret, svix({ "svix-id": "msg_other" }), VECTOR.body, VECTOR.timestamp)).toEqual({ ok: false, code: "BAD_SIGNATURE" });
  expect(verifyStandardWebhook("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", svix(), VECTOR.body, VECTOR.timestamp)).toEqual({ ok: false, code: "BAD_SIGNATURE" });
  const missing = svix();
  missing.delete("svix-signature");
  expect(verifyStandardWebhook(VECTOR.secret, missing, VECTOR.body, VECTOR.timestamp)).toEqual({ ok: false, code: "MISSING_HEADERS" });
  // the Standard Webhooks names still work (Task 11's own senders)
  const standard = new Headers({ "webhook-id": VECTOR.id, "webhook-timestamp": String(VECTOR.timestamp), "webhook-signature": VECTOR.signature });
  expect(verifyStandardWebhook(VECTOR.secret, standard, VECTOR.body, VECTOR.timestamp).ok).toBe(true);
});

test("a key Resend refuses is said in words, never with Resend's own text (EN137)", () => {
  const words = (status: number, body: unknown) => keyWords(resendError(status, body) ?? `RESEND_HTTP_${status}`, status);
  expect(words(401, { name: "restricted_api_key", message: "This API key is restricted to only send emails" })).toBe("This key can only send. Make a Full access key.");
  expect(words(401, { name: "missing_api_key" })).toBe("Resend did not accept this key.");
  expect(words(401, null)).toBe("Resend did not accept this key.");
  expect(words(403, { name: "restricted_api_key", message: "API key is not active" })).toBe("This key is turned off in Resend.");
  expect(words(403, { name: "suspended_api_key" })).toBe("This key is turned off in Resend.");
  // review M2: any other 403 on a key (EN137), never "did not answer"
  expect(words(403, { name: "invalid_api_key" })).toBe("This key is turned off in Resend.");
  expect(words(403, null)).toBe("This key is turned off in Resend.");
  expect(words(500, null)).toBeNull();
});

test("a domain's status reads in plain words, and only a domain that can send counts as connected (EN138)", () => {
  expect(domainState({ status: "not_started" })).toEqual({ sendable: false, words: "Waiting for your DNS records" });
  expect(domainState({ status: "pending" })).toEqual({ sendable: false, words: "Waiting for your DNS records" });
  expect(domainState({ status: "verified" })).toEqual({ sendable: true, words: "Verified" });
  expect(domainState({ status: "partially_verified", capabilities: { sending: "verified" } })).toEqual({ sendable: true, words: "Verified for sending" });
  expect(domainState({ status: "partially_verified", capabilities: { sending: "pending" } })).toEqual({ sendable: false, words: "Almost there: some records are not found yet" });
  expect(domainState({ status: "failed" })).toEqual({ sendable: false, words: "Resend could not find the records; check them and press Check again" });
  expect(domainState({ status: "partially_failed" })).toEqual({ sendable: false, words: "Resend could not find the records; check them and press Check again" });
  expect(domainState({ status: "temporary_failure" })).toEqual({ sendable: false, words: "Resend could not check right now; press Check again later" });
  // a word Resend adds later is shown as it is (verify row 16), never as sendable
  expect(domainState({ status: "something_new" })).toEqual({ sendable: false, words: "Resend says: something new" });
  expect(RECORD_STATUS_WORDS.verified).toBe("Found");
  expect(RECORD_STATUS_WORDS.not_started).toBe("Not found yet");
});

test("Resend's errors by name: limits wait, quotas hold, a reused key is never sent again (verify rows 22, 42)", () => {
  expect(resendError(429, { name: "rate_limit_exceeded" })).toBe("RESEND_RATE_LIMIT");
  expect(resendError(429, { name: "daily_quota_exceeded" })).toBe("RESEND_DAILY_QUOTA");
  expect(resendError(429, { name: "monthly_quota_exceeded" })).toBe("RESEND_MONTHLY_QUOTA");
  expect(resendError(429, null)).toBe("RESEND_RATE_LIMIT");
  expect(resendError(409, { name: "invalid_idempotent_request" })).toBe("RESEND_KEY_REUSED");
  expect(resendError(409, { name: "concurrent_idempotent_requests" })).toBe("RESEND_IN_FLIGHT");
  expect(resendError(403, { name: "validation_error", message: "The example.com domain is not verified." })).toBe("RESEND_DOMAIN_NOT_VERIFIED");
  expect(resendError(401, { name: "restricted_api_key" })).toBe("RESEND_SEND_ONLY_KEY");
  expect(resendError(401, { name: "missing_api_key" })).toBeNull(); // RESEND_HTTP_401: auth, the connection waits for the owner
  expect(resendError(422, { name: "validation_error" })).toBeNull(); // RESEND_HTTP_422 from providerFetch
  expect(resendError(500, "<html>")).toBeNull();
});
