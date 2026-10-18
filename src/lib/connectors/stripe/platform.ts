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
      await applySubscription(admin, stripe, subscription, failed);
      // Task 101: a renewal paid when re-fetched is agency.payment_received in the alert client, once per invoice (the dunning ends on it)
      const customer = idOf(invoice.customer);
      if (event.type === "invoice.paid" && invoice.status === "paid" && customer && CUS.test(customer)) {
        const { error } = await admin.rpc("billing_payment_received", { p_customer_id: customer, p_invoice_id: invoiceId });
        if (error) throw new DbError("record the client's payment", error.code);
      }
      return;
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
// Task 26 (carry 20, EN174): money Stripe took is never dropped. The payment is recorded against the proposal's own client whenever one
// of its versions offered this very link (its pay action's link_id), even if the agency chose another client for alerts since. A session
// for a link no version offered is logged (codes and ids) and thrown, so the event stays retryable and the error is seen.
const MAX_VERSIONS = 50; // [A] versions read to find the one that offered the link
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
    .select("id, client_id, opportunity_id, opportunities(contact_id), proposal_versions(version, content)")
    .eq("id", Number(proposalId))
    .order("version", { referencedTable: "proposal_versions", ascending: false })
    .limit(MAX_VERSIONS, { referencedTable: "proposal_versions" })
    .maybeSingle();
  if (error) throw new DbError("find the proposal", error.code);
  // review M5 still holds at send time (sendProposal makes links only in the agency's own client); here the version that offered the link
  // decides, so a payment already taken is recorded wherever its proposal lives
  const offered = (proposal?.proposal_versions ?? []).some((v) => payLinkOf(v.content) === link);
  if (!proposal || !offered) {
    console.error("stripe platform: a paid session for a link no proposal version offered", { code: "STRIPE_LINK_UNKNOWN", proposalId, sessionId });
    throw new DbError("match the payment to its proposal", "STRIPE_LINK_UNKNOWN");
  }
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

// The pay action's Payment Link id in a version's content, if it has one.
function payLinkOf(content: unknown): string | null {
  const actions = (content as { next_steps?: { actions?: { kind?: string; link_id?: unknown }[] } } | null)?.next_steps?.actions ?? [];
  const pay = actions.find((a) => a.kind === "pay");
  return typeof pay?.link_id === "string" ? pay.link_id : null;
}

/**
 * Task 25 review M4 (carry 12): a proposal sent again as a new version turns off the earlier version's payment link, so only the newest
 * version can be paid. Only a link Trifecta made for this proposal (its metadata says so) is turned off, whatever a stored version holds.
 */
export async function retireSetupFeeLink(stripe: Stripe, proposalId: number, content: unknown): Promise<void> {
  const linkId = payLinkOf(content);
  if (!linkId || !/^plink_[A-Za-z0-9]{1,250}$/.test(linkId)) return;
  const link = await call(() => stripe.paymentLinks.retrieve(linkId));
  if (link.metadata?.proposal_id !== String(proposalId) || !link.active) return;
  await call(() => stripe.paymentLinks.update(linkId, { active: false }, { idempotencyKey: `proposal:${proposalId}:${linkId}:off` }));
}

/**
 * The setup fee's payment link for one version of a proposal (EN162): one inline one-time price (no Price object, nothing metered, FR66),
 * paid once at most, the proposal's id in its metadata (copied to its Checkout Session, verify row 33). The idempotency key is the version's
 * and the amount's (EN162 as amended by EN167, review M3): a repeat of the same send gets the same link, and a fee edited after a failed
 * send gets a new one instead of Stripe's refusal of a key with other parameters (verify rows 35–36).
 */
export async function setupFeeLink(stripe: Stripe, proposalId: number, version: number, cents: number): Promise<{ id: string; url: string }> {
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
  return { id: link.id, url: link.url };
}
