// Trifecta's own Stripe account (engine Task 25): what its platform webhook does with an event, the proposal's setup-fee link, and the
// failed invoice's pay link for the agency's dunning. Every event re-fetches its object before anything is written, because Stripe does
// not keep events in order and sends some twice (verify rows 5–8): the subscription for its status and AI add-on, the invoice for its
// subscription and its attempt, the Checkout Session for whether it is paid. Work per event is bounded: at most 1 + 10 pages of items.
// Facts: task-25-verify.md; rulings EN161–EN164.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type Stripe from "stripe";
import { DbError } from "@/lib/automation/errors";
import type { Database } from "@/lib/database.types";
import { NO_STRIPE_PACKS } from "@/lib/payments/provider";
import { scopedDb } from "@/lib/sync/scoped-db";
import { stripeFailure } from "./client";
import { stripeAddon, stripeStatusWord } from "./spec";

const SUB = /^sub_[A-Za-z0-9]{1,250}$/;
const CUS = /^cus_[A-Za-z0-9]{1,250}$/;
const INV = /^in_[A-Za-z0-9]{1,250}$/;
const PROPOSAL = /^[1-9]\d{0,17}$/;
const MAX_ITEM_PAGES = 10; // 1,000 items [A]; a subscription has a handful

const idOf = (value: string | { id: string } | null | undefined): string | null => (typeof value === "string" ? value : (value?.id ?? null));

// Every call to Stripe here: a Stripe failure becomes a ProviderError with a code only (client.ts).
async function call<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw stripeFailure(error);
  }
}

/** One verified platform event, applied. Throws on a failure Stripe should retry (the route answers 500). */
export async function applyPlatformEvent(admin: SupabaseClient<Database>, stripe: Stripe, event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return applySubscription(admin, stripe, event.data.object.id, null);
    case "invoice.paid":
    case "invoice.payment_failed": {
      const invoiceId = event.data.object.id;
      if (!invoiceId || !INV.test(invoiceId)) return;
      const invoice = await call(() => stripe.invoices.retrieve(invoiceId));
      const subscription = idOf(invoice.parent?.subscription_details?.subscription); // EN163, verify row 43
      if (!subscription) return; // a one-off invoice: no subscription, no billing status
      // a failure still unpaid when re-fetched starts dunning, once per attempt (EN163); one paid since starts none
      const failed = event.type === "invoice.payment_failed" && invoice.status === "open" && invoice.attempt_count > 0 ? { id: invoiceId, attempt: invoice.attempt_count } : null;
      return applySubscription(admin, stripe, subscription, failed);
    }
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return recordProposalPayment(admin, stripe, event.data.object.id);
    default:
      return; // the destination sends only the events above; anything else is ignored
  }
}

async function applySubscription(admin: SupabaseClient<Database>, stripe: Stripe, subscriptionId: string, failed: { id: string; attempt: number } | null): Promise<void> {
  if (!SUB.test(subscriptionId)) return;
  const subscription = await call(() => stripe.subscriptions.retrieve(subscriptionId));
  const customer = idOf(subscription.customer);
  if (!customer || !CUS.test(customer)) return;
  // verify row 39: a page of items says when there are more; read them all before deciding the AI add-on
  let items = subscription.items?.data ?? [];
  if (subscription.items?.has_more) {
    items = [];
    let after: string | undefined;
    for (let page = 0; page < MAX_ITEM_PAGES; page++) {
      const next = await call(() => stripe.subscriptionItems.list({ subscription: subscriptionId, limit: 100, ...(after && { starting_after: after }) }));
      items.push(...next.data);
      if (!next.has_more || next.data.length === 0) break;
      after = next.data.at(-1)!.id;
    }
  }
  const { error } = await admin.rpc("billing_from_stripe", {
    p_customer_id: customer,
    p_subscription_id: subscriptionId,
    p_status: stripeStatusWord(subscription.status) as string, // null: no change (EN163); the generated type cannot say a text may be null
    p_ai_addon: stripeAddon({ ...subscription, items: { ...subscription.items, data: items } }) as string,
    p_failed_invoice_id: (failed?.id ?? null) as string,
    p_attempt: (failed?.attempt ?? null) as number,
  });
  if (error) throw new DbError("write the billing status", error.code);
}

// EN162: a proposal's setup fee is paid when its Checkout Session says paid (a delayed method completes unpaid and later sends
// async_payment_succeeded). The payment is keyed on the session id, so two events for one payment record it once; its invoice (the
// payment link's, in the proposal's client on its deal) is looked up by provider and link id before one is made, so a retried event uses
// no invoice number (carry 6, EN160a). payment_record then marks the invoice paid and moves the deal to won.
async function recordProposalPayment(admin: SupabaseClient<Database>, stripe: Stripe, sessionId: string): Promise<void> {
  const session = await call(() => stripe.checkout.sessions.retrieve(sessionId));
  if (session.payment_status !== "paid") return;
  const proposalId = session.metadata?.proposal_id;
  const link = idOf(session.payment_link);
  const cents = session.amount_total ?? 0;
  if (!proposalId || !PROPOSAL.test(proposalId) || !link || cents <= 0) return;
  // the one cross-client lookup: the proposal by the id Trifecta put on its own link
  const { data: proposal, error } = await admin
    .from("proposals")
    .select("id, client_id, opportunity_id, clients(deleted_at, pack_key, agencies!clients_agency_id_fkey(alert_client_id)), opportunities(contact_id)")
    .eq("id", Number(proposalId))
    .maybeSingle();
  if (error) throw new DbError("find the proposal", error.code);
  // review M5: only the agency's own client for alerts takes payment into Trifecta's account (sendProposal makes no link elsewhere)
  if (
    !proposal ||
    proposal.clients.deleted_at !== null ||
    proposal.clients.agencies.alert_client_id !== proposal.client_id ||
    (NO_STRIPE_PACKS as readonly string[]).includes(proposal.clients.pack_key ?? "")
  )
    return;
  const db = scopedDb(admin, proposal.client_id);
  const { data: invoice, error: invoiceError } = await db.select("invoices", "id").eq("provider", "stripe").eq("provider_invoice_id", link).maybeSingle();
  if (invoiceError) throw new DbError("find the setup fee's invoice", invoiceError.code);
  if (!invoice) {
    // ponytail: two events racing past the lookup can each take a number (the second insert is then ignored); rare, and a gap only
    const { error: insertError } = await db.upsert(
      "invoices",
      {
        contact_id: proposal.opportunities?.contact_id ?? null,
        opportunity_id: proposal.opportunity_id,
        provider: "stripe",
        provider_invoice_id: link,
        kind: "payment_link",
        status: "open",
        total_cents: cents,
        description: `Setup fee, proposal P-${proposal.id}`,
      },
      { onConflict: "client_id,provider,provider_invoice_id", ignoreDuplicates: true },
    );
    if (insertError) throw new DbError("keep the setup fee's invoice", insertError.code);
  }
  const { error: payError } = await db.rpc("payment_record", {
    p_event: { provider: "stripe", type: "succeeded", providerPaymentId: session.id, providerInvoiceId: link, amountCents: cents, method: "other" },
  });
  if (payError) throw new DbError("record the setup fee", payError.code);
}

/**
 * The setup fee's payment link for one version of a proposal (EN162): one inline one-time price (no Price object, nothing metered, FR66),
 * paid once at most, the proposal's id in its metadata (copied to its Checkout Session, verify row 33). The idempotency key is the version's
 * and the amount's (EN162 as amended by EN167, review M3): a repeat of the same send gets the same link, and a fee edited after a failed
 * send gets a new one instead of Stripe's refusal of a key with other parameters (verify rows 35–36).
 */
export async function setupFeeLink(stripe: Stripe, proposalId: number, version: number, cents: number): Promise<string> {
  const link = await call(() =>
    stripe.paymentLinks.create(
      {
        line_items: [{ price_data: { currency: "usd", unit_amount: cents, product_data: { name: `Setup fee, proposal P-${proposalId}` } }, quantity: 1 }],
        restrictions: { completed_sessions: { limit: 1 } },
        metadata: { proposal_id: String(proposalId) },
      },
      { idempotencyKey: `proposal:${proposalId}:v${version}:${cents}:link` },
    ),
  );
  return link.url;
}
