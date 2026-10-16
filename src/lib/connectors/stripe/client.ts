// Trifecta's own Stripe account (engine Task 25): one client with the pinned API version (EN161) and Trifecta's restricted key
// (STRIPE_SECRET_KEY, an rk_ key), pointed at STRIPE_BASE_URL in tests (a mock; it carries no credential). The key never goes into an
// error or a log; Stripe's own messages neither (a refusal can quote a customer).
import "server-only";
import Stripe from "stripe";
import { ProviderError } from "@/lib/automation/errors";
import { keyMatches } from "@/lib/automation/webhooks";
import { testBase } from "@/lib/connectors/test-override";
import { STRIPE_API_VERSION } from "./spec";

export const stripeConfigured = (): boolean => Boolean(process.env.STRIPE_SECRET_KEY);

/**
 * Task 92 (C06, merge 89 review M2): both Stripe webhook addresses end in STRIPE_WEBHOOK_PATH_KEY (at least 32 letters, digits, - or _),
 * so nobody without the address can post a signed-looking body that counts toward "Stripe webhooks failing". null: no usable key set up
 * (the routes answer 503, as for a missing secret). Otherwise whether `given` is that key, compared in constant time.
 */
export function stripePathKeyMatches(given: string): boolean | null {
  const key = process.env.STRIPE_WEBHOOK_PATH_KEY?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(key)) return null;
  return keyMatches(key, given);
}

let made: { key: string; base: string; client: Stripe } | null = null;

/** The one Stripe client (made again only when the key or the base address changes, as tests do). Throws STRIPE_NOT_SET_UP without a key. */
export function stripeClient(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new ProviderError("STRIPE_NOT_SET_UP", null, false, null);
  const base = testBase("STRIPE_BASE_URL") ?? ""; // refused in production (Task 89)
  if (made?.key === key && made.base === base) return made.client;
  let at: { host: string; port: number; protocol: "http" | "https" } | Record<string, never> = {};
  if (base) {
    const url = new URL(base);
    const protocol = url.protocol === "http:" ? "http" : "https";
    at = { host: url.hostname, port: Number(url.port) || (protocol === "http" ? 80 : 443), protocol };
  }
  // one retry of a request that is safe to retry (the SDK adds idempotency keys where needed); the engine's ladder does the rest
  const client = new Stripe(key, { apiVersion: STRIPE_API_VERSION, maxNetworkRetries: 1, timeout: 15_000, ...at });
  made = { key, base, client };
  return client;
}

/**
 * A Stripe failure as a ProviderError with a code only. Carry 4 (ledger l.165): a key still in use by another request (409
 * idempotency_key_in_use) and 423 are transient, never permanent (errors.ts TRANSIENT_CODES): nothing was done, so trying again is safe.
 */
export function stripeFailure(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  if (error instanceof Stripe.errors.StripeError) {
    const status = error.statusCode ?? null;
    if (status === 409 && error.code === "idempotency_key_in_use") return new ProviderError("STRIPE_KEY_IN_USE", 409, false, null);
    if (status === 423) return new ProviderError("STRIPE_LOCKED", 423, false, null);
    if (status === null) return new ProviderError("STRIPE_NETWORK", null, true, null);
    return new ProviderError(`STRIPE_HTTP_${status}`, status, true, null);
  }
  return new ProviderError("STRIPE_NETWORK", null, true, null);
}
