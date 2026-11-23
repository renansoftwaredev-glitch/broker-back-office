// Provider failures and what the engine does about each (spec 4.5). A ProviderError carries a code and four facts, never a URL, header or
// body (a provider's reply can hold a phone number or a token). Pure: no imports besides a type.
import type { Delivery } from "./registry";

export class ProviderError extends Error {
  constructor(
    readonly code: string,
    readonly status: number | null, // the HTTP status, null when no response came back
    readonly reached: boolean, // false only when nothing was sent: a retry cannot double a send
    readonly retryAfterMs: number | null,
  ) {
    super(code);
    this.name = "ProviderError";
  }
}

// A database call that failed: what was being done and the code (a SQLSTATE, or PostgREST's own), never the database's message, which
// can quote a row.
export class DbError extends Error {
  constructor(
    what: string,
    readonly code: string | undefined,
  ) {
    super(`Could not ${what} (database error ${code ?? "unknown"})`);
    this.name = "DbError";
  }
}

// Task SEC-1: what a log line may say about a failure: its code (a SQLSTATE, PostgREST's, a provider's, or our own code-shaped message
// such as LINK_SECRET_MISSING), never a message, which can quote a row, an address or a provider's reply.
const CODE = /^[A-Z0-9][A-Z0-9_]{0,63}$/;
export function logCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^[A-Za-z0-9_]{1,64}$/.test(code)) return code;
  if (error instanceof Error && code === undefined && CODE.test(error.message)) return error.message;
  return "UNEXPECTED";
}

export type FailureClass = "permanent" | "auth" | "rate_limit" | "transient" | "unknown";

// Codes that never succeed on a retry, whatever the status. Tasks add theirs. A webhook's 401 or 403 is the receiver refusing it: there is
// no connection of ours to renew, so it takes the step's on_fail at once (Task 12).
export const PERMANENT_CODES = new Set([
  // Twilio (Task 27): the recipient opted out at the carrier, the To number is not a valid number, or it cannot get texts (a landline)
  "TWILIO_21610",
  "TWILIO_21211",
  "TWILIO_21614",
  "WEBHOOK_HTTP_401",
  "WEBHOOK_HTTP_403",
  // Gmail (Task 21): an admin turned Gmail apps off, a refused address, a message we would not build or that is over our cap, and any
  // other 403 (a permission problem the owner must fix; verify row 31). The connection itself is not invalid, so none of these is "auth".
  "GMAIL_DOMAIN_POLICY",
  "GMAIL_BAD_RECIPIENT",
  "GMAIL_BAD_MESSAGE",
  "GMAIL_HTTP_403",
  "MESSAGE_TOO_LARGE",
  // Calendar (Task 22): the abuse limit is never retried (verify row 20), and any other 403 is a permission the owner must fix
  "CALENDAR_QUOTA_EXCEEDED",
  "CALENDAR_HTTP_403",
  // GoHighLevel texting (Task 70, EN133): GoHighLevel says do not disturb for this contact's texts. The step frees itself so the gate,
  // asked again, blocks it as DND (step.ts); anywhere else it never succeeds on a retry.
  "GHL_DND",
  // Trifecta's Stripe account (Task 25): no key yet (Renan's release step), so a retry cannot succeed
  "STRIPE_NOT_SET_UP",
  // Business Profile (Task 31): Google has not approved the app's access yet (a 429 or 403 that a retry cannot change, verify row 40), and
  // any other 403 (the account does not manage the location). Neither is the connection's, so neither is "auth".
  "GBP_WAITING_APPROVAL",
  "GBP_FORBIDDEN",
  // Task 89: a test-only base-URL override is set in production; nothing is sent until it is removed and the app redeployed
  "TEST_OVERRIDE_IN_PRODUCTION",
]);

// [A] spec 4.5 and 5. Full jitter below each rung; the whole ladder stays inside RETRY_TOTAL_MS.
export const RETRY_LADDER_MS = [60_000, 300_000, 1_800_000, 7_200_000, 28_800_000, 86_400_000];
export const RETRY_TOTAL_MS = 72 * 3_600_000;
export const AUTH_WAIT_MS = 72 * 3_600_000;
export const GATE_ERROR_HOLD_MS = 15 * 60_000;
// How long a provider keeps an idempotency key (Resend: 24 hours, task-58-verify.md rows 22-23): a send under one is repeated only within it.
export const IDEMPOTENCY_KEY_MS = 24 * 3_600_000;
// The engine stops trying an hour before that [A], so a try never meets a key the provider has just dropped (review C1).
export const IDEMPOTENCY_SAFE_MS = IDEMPOTENCY_KEY_MS - 3_600_000;
// Codes whose outcome cannot be known, whatever their status: Resend refused a key an earlier try used with another body, so that try may
// have gone (review M1). Unknown, never sent again, and the run goes on. Authorize.net (Task 41): a refund or void whose answer was lost,
// or one already being sent (it has no idempotency key, so our own request row says so).
const LOST_CODES = new Set(["RESEND_KEY_REUSED", "ANET_OUTCOME_UNKNOWN"]);
// Codes whose request did nothing, so any delivery may try again, whatever their 4xx status (carry 4, Task 25, ledger l.165): Stripe's
// idempotency key still held by another request (409 idempotency_key_in_use) and 423.
const TRANSIENT_CODES = new Set(["STRIPE_KEY_IN_USE", "STRIPE_LOCKED"]);

// An outcome we cannot tell (a 5xx, a timeout, a thrown error) is `unknown` for a send (at_most_once): sending again could double it.
// Every other delivery is safe to repeat, so it is `transient`: an outbound webhook (same_id_resend) goes again with its same webhook-id,
// which a Standard Webhooks receiver dedupes on, after a 5xx, a timeout or a reset alike (spec 4.3 and 4.5; EN53).
export function classify(error: unknown, delivery: Delivery): FailureClass {
  const unclear = delivery === "at_most_once" ? "unknown" : "transient";
  if (!(error instanceof ProviderError)) return unclear;
  if (LOST_CODES.has(error.code)) return "unknown";
  if (TRANSIENT_CODES.has(error.code)) return "transient";
  if (PERMANENT_CODES.has(error.code)) return "permanent";
  if (error.status === 401 || error.status === 403) return "auth";
  if (error.status === 429) return "rate_limit";
  if (error.status === 408 || error.status === 425) return "transient"; // EN40: the server did not process the request, so repeating is safe even for a send
  // a 3xx too: a redirect is never followed (webhooks) and fetch follows the rest itself, so one that gets here repeats on a retry
  if (error.status !== null && error.status >= 300 && error.status < 500) return "permanent";
  if (!error.reached) return "transient";
  return unclear;
}

// How long to wait before attempt number `attempt` (0 is the first retry), or null for no more tries: past the last rung, or when the try
// would land more than 72 h after the first failure. Times are epoch milliseconds.
export function retryDelayMs(attempt: number, firstFailedAt: number | null, now: number, random: () => number = Math.random): number | null {
  const rung = RETRY_LADDER_MS[attempt]; // undefined for 6 and up, below 0 and for a fraction or NaN
  if (rung === undefined) return null;
  const delay = Math.max(1_000, Math.floor(random() * rung));
  return now + delay - (firstFailedAt ?? now) > RETRY_TOTAL_MS ? null : delay;
}
