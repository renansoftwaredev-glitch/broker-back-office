// The payment seam (engine Task 24): one interface every payment provider fills, the client's default provider, and the providers a
// client may be offered. Card numbers never touch Trifecta: a provider makes hosted links and invoices only. Server code only (Stripe's
// provider, Task 26, is server-only); the registry reads the client's rows through the scopedDb it is given.
import { STATUS_ONLY_PACKS } from "@/lib/automation/content";
import { DbError } from "@/lib/automation/errors";
import { CREDIT_REPAIR_PROVIDERS } from "@/lib/funding/thresholds";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { isPaymentProvider, PAYMENT_PROVIDERS, type PaymentProviderKey } from "./capabilities";
import { authorizeNetProvider } from "./providers/authorizenet";
import { manualProvider } from "./providers/manual";
import { stripeProvider } from "./providers/stripe";

/** A provider's payment as its webhook says it, mapped by the provider's parseWebhook (payment_record adds the provider). Cents only. */
export type PaymentEvent = {
  type: "succeeded" | "failed" | "refunded";
  providerPaymentId: string;
  providerInvoiceId: string | null;
  amountCents: number;
  refundedCents?: number; // the total refunded so far
  method: string;
  failureCode?: string;
  occurredAt: string;
};

/** A provider's subscription as Trifecta mirrors it (Task 37): cents, the provider's status word, times as ISO strings. */
export type ProviderSubscription = {
  providerSubscriptionId: string;
  customerId: string | null;
  email: string | null;
  status: "incomplete" | "trialing" | "active" | "past_due" | "unpaid" | "paused" | "canceled";
  description: string | null;
  amountCents: number;
  interval: "day" | "week" | "month" | "year";
  intervalCount: number;
  nextChargeAt: string | null;
  trialEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  canceledAt: string | null;
  startedAt: string | null; // when it started at the provider (fix round 1, I-2)
  syncedAt: string; // when this copy was fetched: an older copy never overwrites a newer one (M-1)
  amountVaries: boolean; // a metered or tiered price has no fixed amount (M-4)
  planRef?: string | null; // Task 101: the product the plan is of (Stripe prod_…), so a plan change ends only the plan it replaces
};

/** Where a failed invoice stands at its provider, read just before a retry (EN230). */
export type RetryState = "paid" | "provider_retrying" | "chargeable" | "closed";

/** One part of a hosted invoice (Task 35): a line (quantity × unit price), or an amount (a discount or coupon below 0, a tax above). The
 *  parts add up to the invoice total; a provider that cannot show parts shows the total only. */
export type InvoiceItem = { description: string; amountCents: number; quantity?: number; unitCents?: number };

/** What a provider call needs: the client, and its own database handle (its secret is read from Vault for one call only). */
export type PayContext = { clientId: number; db: ScopedDb };

export type PaymentProvider = {
  key: PaymentProviderKey;
  createLink(
    ctx: PayContext,
    // returnUrl (Task R5d-1): where the provider's page sends the payer once paid (a booking's pay page); a provider without one ignores it
    input: { amountCents: number; description: string; contact: { email: string | null; name: string | null }; returnUrl?: string },
    idempotencyKey: string,
  ): Promise<{ providerInvoiceId: string; url: string }>;
  // triedAt: the first try at this invoice (invoices.provider_tried_at), so every retry under the same key sends the same values (Task 26 N1)
  createInvoice?(
    ctx: PayContext,
    input: { amountCents: number; description: string; dueOn: string | null; triedAt: string; contact: { email: string | null; name: string | null }; items?: InvoiceItem[] },
    idempotencyKey: string,
  ): Promise<{ providerInvoiceId: string; url: string; number: string }>;
  // Task 34a: an invoice voided here is voided at the provider first (its customer can no longer pay it there); a payment link that is
  // voided, or that was never sent, is turned off
  voidInvoice?(ctx: PayContext, providerInvoiceId: string, key: string): Promise<void>;
  deactivateLink?(ctx: PayContext, providerInvoiceId: string): Promise<void>;
  refund?(ctx: PayContext, providerPaymentId: string, cents: number, key: string): Promise<void>;
  // Task 37: an open invoice charged again off session (its saved payment method), the key the step's (one charge per step)
  retryCharge?(ctx: PayContext, providerInvoiceId: string, key: string): Promise<void>;
  // Task 37: a subscription ended now, or at the end of its period; the provider's subscription as it is after the change
  cancelSubscription?(ctx: PayContext, providerSubscriptionId: string, atPeriodEnd: boolean, key: string): Promise<ProviderSubscription>;
  // Task 37 fix round 1: the subscription as the provider has it now (null: not found), to settle a cancel whose outcome was lost (I-3)
  fetchSubscription?(ctx: PayContext, providerSubscriptionId: string): Promise<ProviderSubscription | null>;
  // EN230: the invoice as the provider has it now: paid, retried by the provider itself (its next attempt is set), or open to charge
  retryState?(ctx: PayContext, providerInvoiceId: string): Promise<RetryState>;
  parseWebhook(raw: string, headers: Headers, secret: string, now: number): Promise<PaymentEvent[] | null>;
};

// The providers built so far; each provider task adds its line.
const BUILT: Partial<Record<PaymentProviderKey, PaymentProvider>> = { manual: manualProvider, stripe: stripeProvider /* Task 26 */, authorize_net: authorizeNetProvider /* Task 41 */ };

/** The provider behind a key, or null while it is not built. */
export const paymentProvider = (key: PaymentProviderKey): PaymentProvider | null => BUILT[key] ?? null;

// The packs whose clients never get Stripe (EN3): the status-only packs. PY001 (private.refuse_stripe_for_status_only) names the same two.
export const NO_STRIPE_PACKS = STATUS_ONLY_PACKS;

/** What screens and actions may offer a client: Manual, plus the connected providers; for a funding or credit-repair client, Manual plus
 *  the connected members of CREDIT_REPAIR_PROVIDERS, never Stripe. */
export function paymentProvidersFor(packKey: string | null, connected: readonly string[]): PaymentProviderKey[] {
  const allowed: readonly PaymentProviderKey[] = (NO_STRIPE_PACKS as readonly string[]).includes(packKey ?? "") ? CREDIT_REPAIR_PROVIDERS : PAYMENT_PROVIDERS;
  return ["manual", ...allowed.filter((key) => key !== "manual" && connected.includes(key))];
}

export type PaymentRegistry = { forClient(db: ScopedDb, packKey: string | null): Promise<PaymentProvider | null> };

/** The client's default provider (payment_settings; Manual with no row), or null when it is not one the client may use now (not
 *  connected any more, Stripe on a client now on a status-only pack) or not built: the caller fails closed, never falls back. A
 *  connection the provider stopped (invalid) still counts: the provider's call then fails as auth, so the step holds for a reconnect
 *  (CONNECTION_INVALID, Task 9) instead of failing. */
export const paymentRegistry: PaymentRegistry = {
  async forClient(db, packKey) {
    const settings = await db.select("payment_settings", "default_provider").maybeSingle();
    if (settings.error) throw new DbError("read the payment settings", settings.error.code);
    const key = (settings.data as { default_provider: string } | null)?.default_provider ?? "manual";
    if (!isPaymentProvider(key)) return null;
    if (key !== "manual") {
      const live = await db.select("connections", "provider").in("status", ["connected", "invalid"]);
      if (live.error) throw new DbError("read the connections", live.error.code);
      const connected = ((live.data ?? []) as { provider: string }[]).map((row) => row.provider);
      if (!paymentProvidersFor(packKey, connected).includes(key)) return null;
    }
    return paymentProvider(key);
  },
};
