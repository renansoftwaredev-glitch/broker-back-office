import type Stripe from "stripe";
import { DbError } from "@/lib/automation/errors";
import { stripeClient, stripePathKeyMatches } from "@/lib/connectors/stripe/client";
import { STRIPE_ACCOUNT } from "@/lib/connectors/stripe/connect";
import { readEvent } from "@/lib/connectors/resend/webhook";
import { failedInside, noteWebhook, stripeNoticeKind, watched } from "@/lib/monitoring/webhooks";
import { connectEffects, PAID_EVENTS, snapshotPayments } from "@/lib/payments/providers/stripe";
import { recordProviderPayment } from "@/lib/payments/record";
import { keepSubscription } from "@/lib/payments/subscriptions";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// The connected-accounts webhook (engine Task 26): POST /api/hooks/stripe/connect/<STRIPE_WEBHOOK_PATH_KEY> (Task 92, C06: else 404 before
// anything is read, so a forged post cannot count toward the health check), a Snapshot destination on the pinned API version for
// events from the clients' own Stripe accounts (@accounts; task-26-verify.md rows 17-19). As the platform route (Task 25): the raw body
// with a 1 MB cap, the Stripe-Signature checked on exactly that text, an event id applied once (private.stripe_events), never cached,
// codes and ids only in logs. Then, in order:
//   1. an event whose livemode is not the key's mode is ignored (one production URL gets live and test events, row 19);
//   2. the event's top-level `account` must be the account_ref of one client's stripe connection (the one cross-client lookup, ruling 53);
//      any other account, or a client in Deleted, is ignored: 200, nothing written;
//   3. account.application.deauthorized marks that connection invalid (STRIPE_DEAUTHORIZED), with no re-fetch (row 16), unless the
//      connection was saved after the event was created (review M5); payment steps then hold with CONNECTION_INVALID (Task 9);
//   4. anything else is re-fetched on that account (connectEffects) and written for that client only (scopedDb): payments through
//      payment_record with the provider added (Task 24 concern), but only for a payment link or invoice Trifecta made, or a refund of a
//      payment it recorded (the client's own other Stripe sales are not ours); a dispute through payment_disputed; an invoice voided or
//      marked uncollectible through invoice_closed_by_provider; Task 37: a subscription into the mirror (subscription_from_provider), and a
//      failed renewal of a mirrored subscription kept as an invoice first (subscription_invoice_keep), so its failure is recorded.
//   5. Task 34a (Task 26 re-review carry): a paid event for an account that can no longer be read is recorded from the event's own
//      payload (snapshotPayments): the client's connection is stopped, or gone (disconnected) and the paid invoice or link is one Trifecta
//      made (found by its Stripe id, the second cross-client lookup; a client in Deleted is skipped). Money taken is never lost.
// A failure answers 500 and Stripe tries again, except one every retry repeats (Task 92, C81: SQLSTATE class 22 or 23), which answers 200
// and still counts as failed inside the app.
export const maxDuration = 20;

const MAX_EVENT_BYTES = 1_048_576;
const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
const liveKey = (key: string) => /^(sk|rk)_live_/.test(key);

async function receive(request: Request, context: RouteContext<"/api/hooks/stripe/connect/[hookKey]">) {
  const secret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
  const key = process.env.STRIPE_SECRET_KEY;
  const ours = stripePathKeyMatches((await context.params).hookKey);
  if (!secret || !key || ours === null) return reply(503); // not set up: Stripe tries again later
  if (!ours) return reply(404);
  let eventId: string | undefined;
  let eventType: string | undefined; // what the event is about, for the words of a lasting failure (fix round 3)
  let clientId: number | undefined; // the client being written for, once known (fix round 2: the Health problem names it)
  try {
    const raw = await readEvent(request, MAX_EVENT_BYTES);
    if (raw === null) return reply(413);
    const signature = request.headers.get("stripe-signature");
    if (!signature) return reply(400);
    const stripe = stripeClient();
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(raw, signature, secret);
    } catch {
      noteWebhook("stripe", "connect", true); // signed, and the signature does not match this endpoint's secret (Task 89, review I2)
      return reply(400);
    }
    noteWebhook("stripe", "connect", false);
    eventId = event.id;
    eventType = event.type;
    if (!/^evt_[A-Za-z0-9]{1,250}$/.test(event.id)) return reply(400);
    if (event.livemode !== liveKey(key)) return reply(200);
    const account = event.account;
    if (!account || !STRIPE_ACCOUNT.test(account)) return reply(200);
    const admin = createAdminSupabase();
    const { data: seen, error } = await admin.rpc("stripe_event_seen", { p_event_id: event.id });
    if (error) throw new DbError("check the event", error.code);
    if (seen) return reply(200);
    const { data: found, error: findError } = await admin
      .from("connections")
      .select("client_id, status, updated_at, clients(deleted_at)")
      .eq("provider", "stripe")
      .eq("account_ref", account)
      .maybeSingle();
    if (findError) throw new DbError("find the account's client", findError.code);
    if (found && found.clients?.deleted_at == null) {
      clientId = found.client_id;
      await apply(scopedDb(admin, found.client_id), found.client_id, stripe, event, account, found);
    }
    else if (!found && PAID_EVENTS.has(event.type)) {
      // no connection holds the account any more (disconnected): our own invoice or link by its Stripe id, recorded from the payload
      for (const payment of snapshotPayments(event)) {
        const { data: ours, error: oursError } = await admin
          .from("invoices")
          .select("client_id, clients(deleted_at)")
          .eq("provider", "stripe")
          .eq("provider_invoice_id", payment.providerInvoiceId!)
          .maybeSingle();
        if (oursError) throw new DbError("find what the payment is for", oursError.code);
        if (!ours || ours.clients?.deleted_at != null) continue;
        clientId = ours.client_id;
        await recordProviderPayment(scopedDb(admin, ours.client_id), ours.client_id, { ...payment, provider: "stripe" });
      }
    }
    const { error: doneError } = await admin.rpc("stripe_event_done", { p_event_id: event.id });
    if (doneError) throw new DbError("mark the event", doneError.code);
    return reply(200);
  } catch (error) {
    const code = failureCode(error);
    console.error("stripe connect event failed", { code, eventId });
    return failedInside(code, reply, { provider: "stripe", clientId, event: eventId, kind: stripeNoticeKind(eventType) });
  }
}

// A delivery that fails inside the app counts toward the health check's "webhooks failing" problem (Task 89); refusals are reported above.
export const POST = watched("stripe", receive);

async function apply(db: ReturnType<typeof scopedDb>, clientId: number, stripe: Stripe, event: Stripe.Event, account: string, connection: { status: string; updated_at: string }) {
  // a stopped connection cannot re-fetch: a paid event is recorded from its own payload (Task 34a), anything else as connectEffects says
  const stopped = connection.status !== "connected";
  const effects = stopped && PAID_EVENTS.has(event.type) ? { payments: snapshotPayments(event) } : await connectEffects(stripe, event, account, stopped);
  if (effects.deauthorized) {
    // review M5: a deauthorization Stripe delivers late, after the connection was saved again (the owner connected the same account
    // again), is older news: skipped. Compared in whole seconds, Stripe's `created` unit.
    if (Math.floor(Date.parse(connection.updated_at) / 1000) > event.created) return;
    const { error } = await db.update("connections", { status: "invalid", last_error_code: "STRIPE_DEAUTHORIZED" }).eq("provider", "stripe").eq("account_ref", account);
    if (error) throw new DbError("mark the Stripe connection", error.code);
    return;
  }
  // Task 37: the client's subscription mirrored; a failed renewal's invoice kept here (when its subscription is mirrored) before the failure
  // is recorded on it, so the failed-payment workflow has an invoice to retry
  if (effects.subscription) await keepSubscription(db, "stripe", effects.subscription);
  if (effects.subscriptionInvoice) {
    const kept = effects.subscriptionInvoice;
    const { error } = await db.rpc("subscription_invoice_keep", {
      p_provider: "stripe",
      p_subscription_id: kept.providerSubscriptionId,
      p_invoice_id: kept.providerInvoiceId,
      p_number: kept.number as string,
      p_total_cents: kept.totalCents,
      p_hosted_url: kept.url as string,
    });
    if (error) throw new DbError("keep the subscription's invoice", error.code);
  }
  for (const payment of effects.payments) {
    // only what Trifecta made: the invoice or link it kept, or for a refund the payment it recorded (Task 92-4 fix round 1, m6: a
    // refund that names an invoice Trifecta does not keep is still ours when its PaymentIntent was recorded here)
    let ours = payment.providerInvoiceId ? await db.select("invoices", "id").eq("provider", "stripe").eq("provider_invoice_id", payment.providerInvoiceId).maybeSingle() : null;
    if (ours?.error) throw new DbError("find what the payment is for", ours.error.code);
    if (!ours?.data && (!payment.providerInvoiceId || payment.type === "refunded")) ours = await db.select("payments", "id").eq("provider", "stripe").eq("provider_payment_id", payment.providerPaymentId).maybeSingle();
    if (ours?.error) throw new DbError("find what the payment is for", ours.error.code);
    if (!ours?.data) continue;
    await recordProviderPayment(db, clientId, { ...payment, provider: "stripe" }); // Task 34b: Stripe's overpaid and void-invoice alerts too
  }
  if (effects.disputed) {
    const { error } = await db.rpc("payment_disputed", { p_provider: "stripe", p_provider_payment_id: effects.disputed });
    if (error) throw new DbError("record the dispute", error.code);
  }
  if (effects.closed) {
    const { error } = await db.rpc("invoice_closed_by_provider", { p_provider: "stripe", p_provider_invoice_id: effects.closed.providerInvoiceId, p_status: effects.closed.status });
    if (error) throw new DbError("close the invoice", error.code);
  }
}

export function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
}
