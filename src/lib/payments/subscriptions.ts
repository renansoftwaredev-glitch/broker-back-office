// Subscriptions at the payment provider, mirrored here (engine Task 37). Repeating invoices (Task 35) are Trifecta's own scheduler; these
// live at the provider, which charges the saved card itself. Server code only: the writes go through the client's scopedDb.
import "server-only";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { CAPABILITIES, isPaymentProvider } from "./capabilities";
import { paymentProvider, type PayContext, type ProviderSubscription } from "./provider";

/** The provider's subscription written into the mirror (subscription_from_provider emits created / cancelled). Returns the row's id. */
export async function keepSubscription(db: ScopedDb, provider: string, sub: ProviderSubscription): Promise<number> {
  const { data, error } = await db.rpc("subscription_from_provider", {
    p_provider: provider,
    p_subscription_id: sub.providerSubscriptionId,
    p_customer_id: sub.customerId as string, // null when the provider names none (the generated types call it a string)
    p_email: sub.email as string,
    p_status: sub.status,
    p_description: sub.description as string,
    p_amount_cents: sub.amountCents,
    p_interval: sub.interval,
    p_interval_count: sub.intervalCount,
    p_next_charge_at: sub.nextChargeAt as string,
    p_trial_ends_at: sub.trialEndsAt as string,
    p_cancel_at_period_end: sub.cancelAtPeriodEnd,
    p_canceled_at: sub.canceledAt as string,
  });
  if (error) throw new DbError("keep the subscription", error.code);
  return data as number;
}

export type SubscriptionRow = { id: number; contact_id: number | null; provider: string; provider_subscription_id: string; status: string; cancel_at_period_end: boolean };
export const SUBSCRIPTION_COLUMNS = "id, contact_id, provider, provider_subscription_id, status, cancel_at_period_end";

/**
 * One subscription cancelled at its provider, at most once per subscription and way (now, or at the period's end): the request is
 * recorded first (provider_request_begin), so a second run, a retried step or a second click finds it done and the provider is not called
 * again; a refusal or a lost answer frees it (the update carries the same idempotency key on the next try, so the provider applies it
 * once). Then the cancel is recorded and audited (subscription_cancelled_here; actor null = an engine step), and the provider's answer
 * written into the mirror.
 * Returns false when there was nothing to do (already cancelled, or already ending at its period's end).
 */
export async function cancelAtProvider(ctx: PayContext, sub: SubscriptionRow, atPeriodEnd: boolean, key: string, actor: string | null): Promise<boolean> {
  if (sub.status === "canceled" || (atPeriodEnd && sub.cancel_at_period_end)) return false;
  const provider = isPaymentProvider(sub.provider) ? paymentProvider(sub.provider) : null;
  if (!provider?.cancelSubscription || !isPaymentProvider(sub.provider) || !CAPABILITIES[sub.provider].cancelSubscription) throw new ProviderError("CANCEL_NOT_SUPPORTED", 400, false, null);
  const requestKey = `subscription-cancel:${sub.provider_subscription_id}:${atPeriodEnd ? "period_end" : "now"}`;
  const begun = await ctx.db.rpc("provider_request_begin", { p_provider: sub.provider, p_request_key: requestKey });
  if (begun.error) throw new DbError("start the cancel", begun.error.code);
  if (begun.data === "done") return false;
  if (begun.data !== "go") throw new ProviderError("CANCEL_IN_PROGRESS", 409, false, null);
  const finish = async (status: "done" | "failed") => {
    const { error } = await ctx.db.rpc("provider_request_finish", { p_provider: sub.provider, p_request_key: requestKey, p_status: status });
    if (error) throw new DbError("record the cancel", error.code);
  };
  let changed: ProviderSubscription;
  try {
    changed = await provider.cancelSubscription(ctx, sub.provider_subscription_id, atPeriodEnd, key);
  } catch (error) {
    await finish("failed");
    throw error;
  }
  await finish("done");
  // the cancel recorded (audited, and subscription.cancelled for one ended now) before the provider's copy is written over it
  const { error } = await ctx.db.rpc("subscription_cancelled_here", { p_subscription_id: sub.id, p_at_period_end: atPeriodEnd, p_actor: actor as string });
  if (error) throw new DbError("record the cancel", error.code);
  await keepSubscription(ctx.db, sub.provider, changed);
  return true;
}
