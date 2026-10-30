// Stripe on the client's own account (engine Task 26): payment links, hosted invoices and refunds, all made with Trifecta's platform key
// plus the Stripe-Account header of the client's connected account (direct charges: the payment, its fees, refunds and disputes are the
// client's own, verify rows 7, 32, 36, 42). No create ever sets application_fee_amount or application_fee_percent: Trifecta takes nothing
// from a client's payments (FR66, PR5; rows 40-41). Every create carries an idempotency key, the step key plus a suffix, so a re-sent
// create returns the first result for 24 hours (spec 4.3; row 39). Facts: task-26-verify.md; rulings EN168, EN169.
import "server-only";
import Stripe from "stripe";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { stripeClient, stripeFailure } from "@/lib/connectors/stripe/client";
import { STRIPE_ACCOUNT } from "@/lib/connectors/stripe/connect";
import { stripSensitive } from "@/lib/funding/sensitive";
import { stripeCardUnusable } from "../declines";
import type { PayContext, PaymentEvent, PaymentProvider, ProviderSubscription, RetryState } from "../provider";

/**
 * The client's connected account: a missing connection (or one that never finished) is CONNECTION_MISSING; one Stripe stopped (or a
 * disconnect in progress) is auth, so a payment step holds with CONNECTION_INVALID until the owner connects again (Task 9).
 */
export async function connectedAccount(ctx: PayContext): Promise<string> {
  const { data, error } = await ctx.db.select("connections", "status, account_ref, last_error_code").eq("provider", "stripe").maybeSingle();
  if (error) throw new DbError("read the Stripe connection", error.code);
  const row = data as { status: string; account_ref: string | null; last_error_code: string | null } | null;
  if (!row || row.status === "pending" || !row.account_ref || !STRIPE_ACCOUNT.test(row.account_ref)) throw new ProviderError("CONNECTION_MISSING", 400, false, null);
  if (row.status !== "connected") throw new ProviderError(row.last_error_code === "STRIPE_DISCONNECTING" ? "STRIPE_DISCONNECTING" : "STRIPE_DEAUTHORIZED", 401, false, null);
  return row.account_ref;
}

// A call on a connected account. Its access gone (401, or 403 account_invalid) is STRIPE_DEAUTHORIZED with status 401 (auth); anything
// else as client.ts says (409 key in use and 423 are transient).
async function onAccount<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Stripe.errors.StripeError && (error.statusCode === 401 || (error.statusCode === 403 && error.code === "account_invalid")))
      throw new ProviderError("STRIPE_DEAUTHORIZED", 401, false, null);
    throw stripeFailure(error);
  }
}


export const stripeProvider: PaymentProvider = {
  key: "stripe",

  // One Payment Link with an inline one-time price (no Price object, nothing metered; EN162), paid once at most. Its id is the invoice's
  // provider_invoice_id, which the Checkout Session names when it is paid.
  async createLink(ctx, input, key) {
    const account = await connectedAccount(ctx);
    const link = await onAccount(() =>
      stripeClient().paymentLinks.create(
        {
          line_items: [{ price_data: { currency: "usd", unit_amount: input.amountCents, product_data: { name: input.description } }, quantity: 1 }],
          restrictions: { completed_sessions: { limit: 1 } },
          // Task R5d-1: a booking's link sends the payer back to its pay page once paid (https://docs.stripe.com/api/payment-link/create)
          ...(input.returnUrl && { after_completion: { type: "redirect" as const, redirect: { url: input.returnUrl } } }),
        },
        { stripeAccount: account, idempotencyKey: `${key}:link` },
      ),
    );
    return { providerInvoiceId: link.id, url: link.url };
  },

  // EN168 (row 33): the invoice first (pay by its link: send_invoice with a due date), then its item on that invoice, then finalize; the
  // hosted page exists only after that. The customer is found by the contact's email (a case-sensitive filter, row 35: emails are kept
  // lower-cased) or made; a contact without one gets a customer by name only. auto_advance false (review M1): Stripe never finalizes or
  // emails it by itself; a message to the customer goes through the app's own send gate.
  async createInvoice(ctx, input, key) {
    const account = await connectedAccount(ctx);
    const stripe = stripeClient();
    const options = (suffix: string) => ({ stripeAccount: account, idempotencyKey: `${key}:${suffix}` });
    const email = input.contact.email?.trim().toLowerCase() || null;
    const found = email ? await onAccount(() => stripe.customers.list({ email, limit: 1 }, { stripeAccount: account })) : null;
    const customer =
      found?.data[0]?.id ??
      (await onAccount(() => stripe.customers.create({ ...(email && { email }), ...(input.contact.name && { name: input.contact.name }) }, options("customer")))).id;
    // Stripe takes a due date in the future only; a due date already past gets one day [A]. Figured from the first try (Task 26 N1), never
    // the clock: a retry late on the due day sends what the first try sent, so the reused keys never carry other values.
    const due = input.dueOn ? Math.floor(Date.parse(`${input.dueOn}T23:59:59Z`) / 1000) : null;
    const when = due !== null && due > Date.parse(input.triedAt) / 1000 + 60 ? { due_date: due } : { days_until_due: due === null ? 30 : 1 }; // [A]
    const invoice = await onAccount(() => stripe.invoices.create({ customer, collection_method: "send_invoice", ...when, description: input.description, auto_advance: false }, options("invoice")));
    // Task 35 (34b carry; Verify first 2026-10-15, https://docs.stripe.com/api/invoiceitems/create): each line as its own item (quantity ×
    // unit_amount_decimal), the discount and the coupon as items below 0 ("a negative amount will reduce the amount_due"), each tax as an
    // item; up to 250 items a draft. They add up to our total, or the one item with the total goes as before (its key unchanged).
    const items = input.items?.length && input.items.reduce((sum, item) => sum + item.amountCents, 0) === input.amountCents ? input.items : null;
    if (items) {
      for (const [n, item] of items.entries()) {
        const amount = item.quantity && item.unitCents !== undefined ? { quantity: item.quantity, unit_amount_decimal: Stripe.Decimal.from(item.unitCents) } : { amount: item.amountCents };
        await onAccount(() => stripe.invoiceItems.create({ customer, invoice: invoice.id, currency: "usd", description: item.description, ...amount }, options(`item:${n}`)));
      }
    } else {
      await onAccount(() =>
        stripe.invoiceItems.create({ customer, invoice: invoice.id, amount: input.amountCents, currency: "usd", description: input.description }, options("item")),
      );
    }
    const final = await onAccount(() => stripe.invoices.finalizeInvoice(invoice.id!, {}, options("finalize")));
    if (!final.hosted_invoice_url) throw new ProviderError("STRIPE_NO_PAY_LINK", null, true, null);
    return { providerInvoiceId: invoice.id!, url: final.hosted_invoice_url, number: final.number ?? "" };
  },

  // Task 34a: the open invoice voided on the client's account (a draft is deleted there instead: Stripe voids only finalized invoices); one
  // already void or paid at Stripe answers an error, which the caller words
  async voidInvoice(ctx, providerInvoiceId, key) {
    const account = await connectedAccount(ctx);
    await onAccount(() => stripeClient().invoices.voidInvoice(providerInvoiceId, {}, { stripeAccount: account, idempotencyKey: `${key}:void` }));
  },

  // Task 34a: a payment link turned off (a voided request, or one whose message never went: Task 38's carry); paying it is no longer possible
  async deactivateLink(ctx, providerInvoiceId) {
    const account = await connectedAccount(ctx);
    await onAccount(() => stripeClient().paymentLinks.update(providerInvoiceId, { active: false }, { stripeAccount: account }));
  },

  // A refund of a payment recorded by its PaymentIntent id (a partial one when `cents` is less than the payment).
  async refund(ctx, providerPaymentId, cents, key) {
    // Task 34a review M6: a payment recorded from an event's own payload while the account could not be read has no PaymentIntent here
    if (/^in_[A-Za-z0-9]{1,250}:paid$/.test(providerPaymentId)) throw new ProviderError("REFUND_IN_STRIPE", 400, false, null);
    if (!/^pi_[A-Za-z0-9]{1,250}$/.test(providerPaymentId)) throw new ProviderError("REFUND_NOT_SUPPORTED", 400, false, null);
    const account = await connectedAccount(ctx);
    await onAccount(() => stripeClient().refunds.create({ payment_intent: providerPaymentId, amount: cents }, { stripeAccount: account, idempotencyKey: `${key}:refund` }));
  },

  // Task 37: the open invoice paid again off session with the customer's saved payment method (POST /v1/invoices/:id/pay; off_session
  // defaults to true), under the step's key, so a retried step charges once. A decline is PAYMENT_DECLINED (permanent: the next retry is
  // the workflow's next step, or Stripe's own schedule).
  async retryCharge(ctx, providerInvoiceId, key) {
    if (!/^in_[A-Za-z0-9]{1,250}$/.test(providerInvoiceId)) throw new ProviderError("NO_INVOICE", 400, false, null);
    const account = await connectedAccount(ctx);
    try {
      await onAccount(() =>
        stripeClient()
          .invoices.pay(providerInvoiceId, {}, { stripeAccount: account, idempotencyKey: `${key}:pay` })
          .catch((error: unknown) => {
            // Task 101 (EN245 b): a hard decline (declines.ts) is CARD_UNUSABLE: the retries stop and the workflow asks for another card
            if (error instanceof Stripe.errors.StripeCardError && stripeCardUnusable(error.decline_code, error.advice_code)) throw new ProviderError("CARD_UNUSABLE", 402, true, null);
            throw error;
          }),
      );
    } catch (error) {
      if (error instanceof ProviderError && error.code === "CARD_UNUSABLE") throw error;
      if (error instanceof ProviderError && error.status === 402) throw new ProviderError("PAYMENT_DECLINED", 402, true, null);
      throw error;
    }
  },

  // Task 37: at the period's end, cancel_at_period_end (an update, under the key); now, Stripe's cancel (a DELETE: Stripe takes no key on
  // it, and a second cancel of a canceled subscription is refused). The subscription as Stripe answers it.
  async cancelSubscription(ctx, providerSubscriptionId, atPeriodEnd, key) {
    if (!/^sub_[A-Za-z0-9]{1,250}$/.test(providerSubscriptionId)) throw new ProviderError("NO_SUBSCRIPTION", 400, false, null);
    const account = await connectedAccount(ctx);
    const stripe = stripeClient();
    const changed = await onAccount(() =>
      atPeriodEnd
        ? stripe.subscriptions.update(providerSubscriptionId, { cancel_at_period_end: true, expand: PLAN_EXPAND }, { stripeAccount: account, idempotencyKey: `${key}:cancel` })
        : stripe.subscriptions.cancel(providerSubscriptionId, { expand: PLAN_EXPAND }, { stripeAccount: account }),
    );
    return mirrorOf(changed, null);
  },

  // Fix round 1 (I-3): the subscription now, to settle a cancel whose answer was lost or whose run stopped half way
  async fetchSubscription(ctx, providerSubscriptionId) {
    if (!/^sub_[A-Za-z0-9]{1,250}$/.test(providerSubscriptionId)) throw new ProviderError("NO_SUBSCRIPTION", 400, false, null);
    const account = await connectedAccount(ctx);
    try {
      return mirrorOf(await stripeClient().subscriptions.retrieve(providerSubscriptionId, { expand: PLAN_EXPAND }, { stripeAccount: account }), null);
    } catch (error) {
      if (error instanceof Stripe.errors.StripeError && error.statusCode === 404) return null;
      throw error instanceof ProviderError ? error : stripeFailure(error);
    }
  },

  // EN230: the failed renewal read again just before a retry (a GET, no key). Paid: nothing to do. next_payment_attempt set: Stripe will
  // retry it itself, so the workflow sends the hosted page instead of charging the card a second time. Open with no next attempt: the
  // workflow may charge it. Anything else (void, uncollectible, draft) is closed.
  async retryState(ctx, providerInvoiceId): Promise<RetryState> {
    if (!/^in_[A-Za-z0-9]{1,250}$/.test(providerInvoiceId)) throw new ProviderError("NO_INVOICE", 400, false, null);
    const account = await connectedAccount(ctx);
    const invoice = await onAccount(() => stripeClient().invoices.retrieve(providerInvoiceId, {}, { stripeAccount: account }));
    if (invoice.status === "paid") return "paid";
    if (invoice.status !== "open") return "closed";
    return invoice.next_payment_attempt ? "provider_retrying" : "chargeable";
  },

  // The interface's webhook reader: the event checked on its exact text, then connectEffects on its account. The Connect route
  // (api/hooks/stripe/connect/[hookKey]) does the same with its event-id dedupe and the client lookup around it.
  async parseWebhook(raw, headers, secret) {
    const signature = headers.get("stripe-signature");
    if (!signature) return null;
    let event: Stripe.Event;
    try {
      event = stripeClient().webhooks.constructEvent(raw, signature, secret);
    } catch {
      return null;
    }
    if (!event.account || !STRIPE_ACCOUNT.test(event.account)) return null;
    return (await connectEffects(stripeClient(), event, event.account)).payments;
  },
};

// ---------------------------------------------------------------- what a Connect event changes

/** What one Connect event changes for its client: payments to record, a dispute, an invoice closed at Stripe, or the access removed;
 *  Task 37: a subscription to mirror, and a failed invoice's subscription (the invoice is kept here when that subscription is mirrored). */
export type ConnectEffects = {
  payments: PaymentEvent[];
  disputed?: string; // the disputed payment's PaymentIntent id
  closed?: { providerInvoiceId: string; status: "void" | "uncollectible" };
  deauthorized?: true;
  subscription?: ProviderSubscription;
  subscriptionInvoice?: { providerSubscriptionId: string; providerInvoiceId: string; number: string | null; totalCents: number; url: string | null };
};

const SUB_STATUS: Record<string, ProviderSubscription["status"]> = {
  incomplete: "incomplete", incomplete_expired: "canceled", trialing: "trialing", active: "active", past_due: "past_due", unpaid: "unpaid", paused: "paused", canceled: "canceled",
};
const INTERVALS = new Set(["day", "week", "month", "year"]);
const isoOf = (seconds: number | null | undefined) => (typeof seconds === "number" ? new Date(seconds * 1000).toISOString() : null);

/**
 * A Stripe subscription as Trifecta mirrors it (Task 37): the amount is each item's unit amount times its quantity, in cents; the interval
 * is the first item's; the next charge is the earliest item's current_period_end (on the items since API version 2025-03-31.basil). A
 * status Stripe adds later is STRIPE_UNKNOWN_STATUS. The description is the subscription's own, else its first price's nickname, else its
 * product's name, with long numbers masked (the team sees it).
 */
// The first item's product, so the plan has its product's name (4 levels, Stripe's expand limit).
const PLAN_EXPAND = ["items.data.price.product"];
export function mirrorOf(sub: Stripe.Subscription, email: string | null, fetchedAt: Date = new Date()): ProviderSubscription {
  const items = sub.items?.data ?? [];
  const first = items[0];
  const recurring = first?.price?.recurring;
  const status = SUB_STATUS[sub.status];
  if (!status) throw new ProviderError("STRIPE_UNKNOWN_STATUS", 400, false, null);
  const ends = items.map((item) => item.current_period_end).filter((value): value is number => typeof value === "number");
  const product = first?.price?.product;
  const productName = product && typeof product === "object" && !product.deleted ? product.name : null; // read with expand (PLAN_EXPAND)
  const words = (sub.description ?? first?.price?.nickname ?? productName ?? "").trim();
  const productId = idOf(product as string | { id: string } | null | undefined); // Task 101: the plan's product, so a plan change ends only the plan it replaces
  return {
    providerSubscriptionId: sub.id,
    customerId: idOf(sub.customer),
    email,
    status,
    description: words ? stripSensitive(words).text.slice(0, 200) : null,
    amountCents: items.reduce((sum, item) => sum + (item.price?.unit_amount ?? 0) * (item.quantity ?? 1), 0),
    amountVaries: items.some((item) => typeof item.price?.unit_amount !== "number"), // metered or tiered: no fixed amount (M-4)
    interval: recurring && INTERVALS.has(recurring.interval) ? (recurring.interval as ProviderSubscription["interval"]) : "month",
    intervalCount: Math.min(Math.max(recurring?.interval_count ?? 1, 1), 365),
    nextChargeAt: ends.length > 0 ? isoOf(Math.min(...ends)) : null,
    trialEndsAt: isoOf(sub.trial_end),
    cancelAtPeriodEnd: sub.cancel_at_period_end === true,
    canceledAt: isoOf(sub.canceled_at),
    startedAt: isoOf(sub.start_date),
    syncedAt: fetchedAt.toISOString(),
    planRef: productId && /^prod_[A-Za-z0-9]{1,250}$/.test(productId) ? productId : null,
  };
}

const NOTHING: ConnectEffects = { payments: [] };
const idOf = (value: string | { id: string } | null | undefined): string | null => (typeof value === "string" ? value : (value?.id ?? null));
const at = (seconds: number | null | undefined) => new Date((seconds ?? Date.now() / 1000) * 1000).toISOString();

/**
 * The object behind an event, re-fetched on the event's account before anything is written (EN168; Stripe sends events out of order and
 * twice). account.application.deauthorized is not re-fetched (its object is the application and the access is gone, row 16). A re-fetch is
 * "nothing to do" only when Stripe says the account is gone (403 account_invalid), cannot find the object (404 resource_missing), or the
 * client's connection is already stopped (`stopped`; carry 3). Any other refusal (a platform key missing a permission, a wrong key)
 * throws, so the route answers 500 and Stripe sends the event again for up to 3 days: money taken is never dropped (review I1). Payments are keyed
 * on their PaymentIntent (a refund and a dispute name it too); a checkout counts as paid only when its payment_status is paid (EN162).
 * payment_intent.* events change nothing here: the session and invoice events carry the invoice they pay.
 */
/** Task 101: what the invoice's latest attempt was: a hard decline, a soft one, or not read. The newest unpaid PaymentIntent by its
 *  InvoicePayment's `created` (fix round 1, M-3: never the list's order), then its last error (decline code and the issuer's advice,
 *  declines.ts). No such attempt, or a read that fails, is "unread" (M-1, re-review O-1): recorded as STRIPE_DECLINE_UNREAD, which neither sets nor clears "Card can't be
 *  used", so a known hard decline is never cleared by it; the retries go on as for a soft one. Logs its code only. */
export async function declineKind(stripe: Stripe, invoice: Stripe.Invoice, opts: { stripeAccount: string }): Promise<"hard" | "soft" | "unread"> {
  const newest = (invoice.payments?.data ?? [])
    .filter((p) => p.status !== "paid" && p.payment?.type === "payment_intent")
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))[0];
  const intent = idOf(newest?.payment?.payment_intent);
  if (!intent) return "unread"; // re-review O-1: no attempt found means nothing was read, so a known hard decline is not cleared
  try {
    const error = (await stripe.paymentIntents.retrieve(intent, {}, opts)).last_payment_error;
    return stripeCardUnusable(error?.decline_code, error?.advice_code) ? "hard" : "soft";
  } catch (failure) {
    console.error("stripe: the failed payment's decline was not read", { code: stripeFailure(failure).code });
    return "unread";
  }
}

const FAILURE_CODES = { hard: "STRIPE_CARD_UNUSABLE", soft: "STRIPE_PAYMENT_FAILED", unread: "STRIPE_DECLINE_UNREAD" } as const;

export async function connectEffects(stripe: Stripe, event: Stripe.Event, account: string, stopped = false): Promise<ConnectEffects> {
  if (event.type === "account.application.deauthorized") return { payments: [], deauthorized: true };
  const opts = { stripeAccount: account };
  const object = event.data.object as { id?: string };
  const id = typeof object.id === "string" ? object.id : null;
  if (!id) return NOTHING;
  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const session = await stripe.checkout.sessions.retrieve(id, {}, opts);
        const link = idOf(session.payment_link);
        if (session.payment_status !== "paid" || !link || !session.amount_total) return NOTHING;
        const paymentId = idOf(session.payment_intent) ?? session.id;
        return { payments: [{ type: "succeeded", providerPaymentId: paymentId, providerInvoiceId: link, amountCents: session.amount_total, method: "other", occurredAt: at(session.created) }] };
      }
      case "invoice.paid": {
        const invoice = await stripe.invoices.retrieve(id, { expand: ["payments"] }, opts);
        if (invoice.status !== "paid") return NOTHING;
        const paid = invoice.payments?.data.find((p) => p.status === "paid");
        const paymentId = idOf(paid?.payment?.payment_intent) ?? `${id}:paid`; // marked paid out of band: no PaymentIntent
        return { payments: [{ type: "succeeded", providerPaymentId: paymentId, providerInvoiceId: id, amountCents: invoice.amount_paid, method: "other", occurredAt: at(invoice.status_transitions?.paid_at) }] };
      }
      case "invoice.payment_failed": {
        const invoice = await stripe.invoices.retrieve(id, { expand: ["payments"] }, opts);
        if (invoice.status !== "open" || invoice.attempt_count < 1) return NOTHING;
        // Task 101 (EN245 b): a hard decline is recorded as STRIPE_CARD_UNUSABLE (the invoice's "Card can't be used"), a soft one as
        // before, one not read as STRIPE_DECLINE_UNREAD
        const failureCode = FAILURE_CODES[await declineKind(stripe, invoice, opts)];
        // Task 37: a subscription's renewal (parent.subscription_details, EN163) is kept here first when that subscription is mirrored;
        // fix round 1 (M-2): the subscription is re-fetched too, so one not mirrored yet (events come in any order) is mirrored first
        const subscription = idOf(invoice.parent?.subscription_details?.subscription);
        const mirrored = subscription ? await subscriptionWithEmail(stripe, subscription, opts) : null;
        return {
          ...(mirrored && { subscription: mirrored }),
          payments: [{ type: "failed", providerPaymentId: `${id}:attempt:${invoice.attempt_count}`, providerInvoiceId: id, amountCents: invoice.amount_due, method: "other", failureCode, occurredAt: at(event.created) }],
          ...(subscription && { subscriptionInvoice: { providerSubscriptionId: subscription, providerInvoiceId: id, number: invoice.number ?? null, totalCents: invoice.amount_due, url: invoice.hosted_invoice_url ?? null } }),
        };
      }
      // Task 37: a subscription on the client's account, re-fetched, with its customer's email (to find the contact)
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
      case "customer.subscription.paused":
      case "customer.subscription.resumed": {
        const mirrored = await subscriptionWithEmail(stripe, id, opts);
        return mirrored ? { payments: [], subscription: mirrored } : NOTHING;
      }
      case "invoice.voided":
      case "invoice.marked_uncollectible": {
        const invoice = await stripe.invoices.retrieve(id, {}, opts);
        return invoice.status === "void" || invoice.status === "uncollectible" ? { payments: [], closed: { providerInvoiceId: id, status: invoice.status as "void" | "uncollectible" } } : NOTHING;
      }
      case "charge.refunded": {
        const charge = await stripe.charges.retrieve(id, {}, opts);
        const paymentId = idOf(charge.payment_intent);
        if (!paymentId || charge.amount_refunded <= 0) return NOTHING;
        // Task 92-4 (C87): the invoice this PaymentIntent paid, if any (a Charge no longer names it), so a payment recorded from a
        // snapshot as <invoice>:paid is found and re-keyed to the PaymentIntent by payment_record; none for a payment link's charge
        const paid = await stripe.invoicePayments.list({ payment: { type: "payment_intent", payment_intent: paymentId }, limit: 1 }, opts);
        const invoice = idOf(paid.data[0]?.invoice);
        return {
          payments: [{ type: "refunded", providerPaymentId: paymentId, providerInvoiceId: invoice, amountCents: charge.amount, refundedCents: charge.amount_refunded, method: "other", occurredAt: at(event.created) }],
        };
      }
      case "charge.dispute.created": {
        const dispute = await stripe.disputes.retrieve(id, {}, opts);
        const paymentId = idOf(dispute.payment_intent);
        return paymentId ? { payments: [], disputed: paymentId } : NOTHING;
      }
      default:
        // payment_intent.*, charge.dispute.closed and anything else: accepted, nothing to change (see above)
        return NOTHING;
    }
  } catch (error) {
    if (error instanceof Stripe.errors.StripeError) {
      const gone = (error.statusCode === 403 && error.code === "account_invalid") || (error.statusCode === 404 && error.code === "resource_missing");
      if (gone || (stopped && (error.statusCode === 401 || error.statusCode === 403))) return NOTHING;
    }
    throw stripeFailure(error);
  }
}

// A subscription re-fetched on its account, with its customer's email (to find the contact); null for a status Stripe adds later.
async function subscriptionWithEmail(stripe: Stripe, id: string, opts: { stripeAccount: string }): Promise<ProviderSubscription | null> {
  const sub = await stripe.subscriptions.retrieve(id, { expand: PLAN_EXPAND }, opts);
  if (!SUB_STATUS[sub.status]) return null;
  const fetchedAt = new Date();
  const customerId = idOf(sub.customer);
  const customer = customerId ? await stripe.customers.retrieve(customerId, {}, opts) : null;
  const email = customer && !customer.deleted ? (customer.email ?? null) : null;
  return mirrorOf(sub, email, fetchedAt);
}

// The paid events a payload alone can record (Task 26 re-review carry, Task 34a).
export const PAID_EVENTS: ReadonlySet<string> = new Set(["checkout.session.completed", "checkout.session.async_payment_succeeded", "invoice.paid"]);

/**
 * A paid event whose account can no longer be read (the client disconnected Stripe, or Stripe stopped the access) is recorded from the
 * event's own payload (a Snapshot destination sends the whole object, signed), so money taken just before a disconnect is never lost. The
 * caller records it only for an invoice or link Trifecta made. The same rules as connectEffects: a session only when paid, an invoice only
 * when paid. Never a refund, a dispute or a failure: those still need the re-fetch.
 */
export function snapshotPayments(event: Stripe.Event): PaymentEvent[] {
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const session = event.data.object;
    const link = idOf(session.payment_link);
    if (session.payment_status !== "paid" || !link || !session.amount_total) return [];
    return [{ type: "succeeded", providerPaymentId: idOf(session.payment_intent) ?? session.id, providerInvoiceId: link, amountCents: session.amount_total, method: "other", occurredAt: at(session.created) }];
  }
  if (event.type === "invoice.paid") {
    const invoice = event.data.object;
    if (invoice.status !== "paid" || !invoice.id) return [];
    return [{ type: "succeeded", providerPaymentId: `${invoice.id}:paid`, providerInvoiceId: invoice.id, amountCents: invoice.amount_paid, method: "other", occurredAt: at(invoice.status_transitions?.paid_at) }];
  }
  return [];
}
