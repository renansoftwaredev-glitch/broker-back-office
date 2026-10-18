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
    p_started_at: sub.startedAt as string,
    p_synced_at: sub.syncedAt,
    p_amount_varies: sub.amountVaries,
    p_plan_ref: (sub.planRef ?? null) as string, // null when the provider names none (the generated types call it a string)
  });
  if (error) throw new DbError("keep the subscription", error.code);
  return data as number;
}

export type SubscriptionRow = {
  id: number;
  contact_id: number | null;
  provider: string;
  provider_subscription_id: string;
  status: string;
  cancel_at_period_end: boolean;
  next_charge_on: string | null;
  synced_at: string | null;
  provider_started_at: string | null;
  plan_ref: string | null; // Task 101: the plan's product at its provider
};
export const SUBSCRIPTION_COLUMNS = "id, contact_id, provider, provider_subscription_id, status, cancel_at_period_end, next_charge_on, synced_at, provider_started_at, plan_ref";

/**
 * Task 101 (fix round 1, I-2): what "The plan this one replaces" ends, of the contact's older running plans at the same provider. None:
 * nothing (null: NO_OTHER_SUBSCRIPTION). Exactly one of the same product: that one. Anything else is for a person (PLAN_UNCLEAR, which the
 * step's on_fail turns into a task): no plan of that product (Stripe's tiers are products of their own, so Basic to Premium changes it),
 * two of it, or a product not known on the new plan or an older one (a copy kept before Task 101 has none). Never a guess.
 */
export function replacedPlan(sub: Pick<SubscriptionRow, "plan_ref">, older: SubscriptionRow[]): SubscriptionRow | null {
  if (older.length === 0) return null;
  const same = sub.plan_ref && older.every((t) => t.plan_ref !== null) ? older.filter((t) => t.plan_ref === sub.plan_ref) : [];
  if (same.length !== 1) throw new ProviderError("PLAN_UNCLEAR", 400, false, null);
  return same[0]!;
}

const shows = (now: ProviderSubscription, atPeriodEnd: boolean) => now.status === "canceled" || (atPeriodEnd && now.cancelAtPeriodEnd);

/**
 * The cancel's own request key (fix round 1, I-3): the subscription, the way, its renewal and the copy of it the cancel was asked on. A
 * plan the customer kept at the provider since (its copy changed) gets a new key, so a second cancel is sent again; the same click or
 * run twice on the same copy gets the same key, so the provider is asked once.
 */
export function cancelRequestKey(sub: Pick<SubscriptionRow, "provider_subscription_id" | "next_charge_on" | "synced_at">, atPeriodEnd: boolean): string {
  const copy = sub.synced_at ? Date.parse(sub.synced_at) : 0;
  return `subscription-cancel:${sub.provider_subscription_id}:${atPeriodEnd ? "period_end" : "now"}:${sub.next_charge_on ?? "none"}:${copy}`;
}

/**
 * One subscription cancelled at its provider, once per request key (cancelRequestKey). The request is recorded first
 * (provider_request_begin). The crash rule (review I-3): both ways do the same if sent twice, so an outcome that is not known (a run that
 * stopped half way, an answer that was lost, a refusal) is never final: the subscription is read at the provider, and when it already
 * shows the cancel, the request is done and the cancel recorded; otherwise the request is freed (and, for one left half way, sent again).
 * The provider's key carries the renewal and the copy too, so a retry within its 24 hours is applied once. Then the cancel is recorded
 * and audited (subscription_cancelled_here; actor null = an engine step), and the provider's copy written into the mirror.
 * Returns false when there was nothing to change (already cancelled, or already ending at its period's end).
 */
export async function cancelAtProvider(ctx: PayContext, sub: SubscriptionRow, atPeriodEnd: boolean, key: string, actor: string | null): Promise<boolean> {
  if (sub.status === "canceled" || (atPeriodEnd && sub.cancel_at_period_end)) return false;
  const provider = isPaymentProvider(sub.provider) ? paymentProvider(sub.provider) : null;
  if (!provider?.cancelSubscription || !isPaymentProvider(sub.provider) || !CAPABILITIES[sub.provider].cancelSubscription) throw new ProviderError("CANCEL_NOT_SUPPORTED", 400, false, null);
  const requestKey = cancelRequestKey(sub, atPeriodEnd);
  const providerKey = `${key}:${sub.next_charge_on ?? "none"}:${sub.synced_at ? Date.parse(sub.synced_at) : 0}`;
  const begin = async () => {
    const { data, error } = await ctx.db.rpc("provider_request_begin", { p_provider: sub.provider, p_request_key: requestKey });
    if (error) throw new DbError("start the cancel", error.code);
    return data as string;
  };
  const finish = async (status: "done" | "failed") => {
    const { error } = await ctx.db.rpc("provider_request_finish", { p_provider: sub.provider, p_request_key: requestKey, p_status: status });
    if (error) throw new DbError("record the cancel", error.code);
  };
  const record = async (now: ProviderSubscription) => {
    // the cancel recorded (audited, and subscription.cancelled for one ended now) before the provider's copy is written over it
    const { error } = await ctx.db.rpc("subscription_cancelled_here", { p_subscription_id: sub.id, p_at_period_end: atPeriodEnd, p_actor: actor as string });
    if (error) throw new DbError("record the cancel", error.code);
    await keepSubscription(ctx.db, sub.provider, now);
  };
  const fetchNow = async () => (provider.fetchSubscription ? provider.fetchSubscription(ctx, sub.provider_subscription_id) : null);

  let begun = await begin();
  if (begun === "done") {
    // asked and answered on this very copy, but the mirror did not follow (its write failed): settle it from the provider
    const now = await fetchNow();
    if (now && shows(now, atPeriodEnd)) {
      await record(now);
      return true;
    }
    // re-review N-1: the provider's copy written into the mirror first, so the refresh this asks for gives the next try a new key even
    // when the subscription webhook never brings the change
    if (now) await keepSubscription(ctx.db, sub.provider, now);
    throw new ProviderError("CANCEL_OUT_OF_DATE", 409, false, null);
  }
  if (begun !== "go") {
    // left "sending" by a run that stopped half way (or one in flight): read the provider before anything is sent again
    const now = await fetchNow();
    if (now && shows(now, atPeriodEnd)) {
      await finish("done");
      await record(now);
      return true;
    }
    await finish("failed");
    begun = await begin();
    if (begun !== "go") throw new ProviderError("CANCEL_IN_PROGRESS", 409, false, null);
  }
  let changed: ProviderSubscription;
  try {
    changed = await provider.cancelSubscription(ctx, sub.provider_subscription_id, atPeriodEnd, providerKey);
  } catch (error) {
    // refused, or done with its answer lost: the provider says which
    const now = await fetchNow().catch(() => null);
    if (now && shows(now, atPeriodEnd)) {
      await finish("done");
      await record(now);
      return true;
    }
    await finish("failed");
    throw error;
  }
  await finish("done");
  await record(changed);
  return true;
}
