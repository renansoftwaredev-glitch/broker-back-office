import { DbError, ProviderError } from "@/lib/automation/errors";
import { readEvent } from "@/lib/connectors/resend/webhook";
import { failedInside, noteWebhook, watched } from "@/lib/monitoring/webhooks";
import { anetCredentials, anetSignatureOk, notificationEffect, TRANS_ID, transactionDetails } from "@/lib/payments/providers/authorizenet";
import { recordProviderPayment } from "@/lib/payments/record";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// The webhook in one client's own Authorize.net account (engine Task 41, Ruling EN192 2, 3, 6): POST /api/hooks/authorizenet/<hook key>,
// the address connect made in that account (Task 92, C06: the connection's random key, never its number). Outside the proxy's session
// check (src/proxy.ts): the signature guards it. In order:
//   1. the raw body with a 1 MB cap (413);
//   2. the connection by its key, the one cross-client lookup (ruling 53). Task 92 (no oracle): an address that reaches no live
//      connection gets one answer, 200 with nothing read, written or counted: a key of the wrong shape (an old numbered address too), no
//      Authorize.net connection, a connect still in progress (pending), a connection with no keys (C05: never a 500 counted under "app"),
//      and a client in Deleted (EN100: a non-200 burns Authorize.net's retries and then switches the webhook off, verify row 36). Keys gone
//      from Vault while the row still names them are found only when read, after step 3's shape check, and then get the same answer;
//   3. X-ANET-Signature checked on exactly that text with this connection's own Signature Key (401 otherwise; row 30); a header of the
//      wrong shape is 401 before the key is read from Vault;
//   4. a notificationId already applied is 200 (row 38); any event we do not act on is 200 (row 36), and so is a signed body we cannot
//      read (logged by a code);
//   5. the transaction re-fetched with the client's keys (getTransactionDetails, row 35) and what it means (notificationEffect): a
//      payment recorded through payment_record only for our own reference (order.invoiceNumber of an invoice or link Trifecta made, EN160a);
//      a refund counted once through payment_refund_once, a void as a full refund, each only for a payment Trifecta recorded; a payment
//      on a void invoice or above the amount due gives the owners and admins an alert and a task (review C1, C2);
//   6. the notification marked done; 200.
// A failure answers 500 and Authorize.net tries again (up to 10 times over about 4 days, row 36), except one every retry repeats (C81:
// SQLSTATE class 22 or 23), which answers 200. Logs hold codes and ids only: never the body, a key or the signature. Never cached.
// Health (Task 89; Task 41 carry 10, review C8): a refusal counts toward "webhooks failing" only after step 3's check with this connection's
// own Signature Key failed (account: the client's id); a well-signed delivery clears that streak; watched() counts a failure under "app",
// and only this route's own answers to a well-signed delivery clear it (C07, Task 89 re-review 2 R2-1: an anonymous 200 never does).
export const maxDuration = 20;

const MAX_EVENT_BYTES = 1_048_576;
const HOOK_KEY = /^[A-Za-z0-9_-]{32}$/;
const NOTIFICATION_ID = /^[A-Za-z0-9-]{1,100}$/;
const SIGNATURE = /^sha512=[0-9a-f]{128}$/i;
const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
// Task 92: the one answer of an address that reaches no live connection (step 2); it clears nothing
const nothingHere = () => reply(200);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

// the answer to a well-signed delivery: it clears the "app" streak (C07, R2-1: watched() is told not to clear on any 2xx)
const handled = () => {
  noteWebhook("authorize_net", "app", false);
  return reply(200);
};

async function receive(request: Request, context: RouteContext<"/api/hooks/authorizenet/[hookKey]">) {
  let clientId: number | undefined;
  let event: string | undefined; // the notification's id, once read (fix round 2: the Health problem names it)
  try {
    const raw = await readEvent(request, MAX_EVENT_BYTES);
    if (raw === null) return reply(413);
    const { hookKey } = await context.params;
    if (!HOOK_KEY.test(hookKey)) return nothingHere();
    const admin = createAdminSupabase();
    const { data: found, error } = await admin
      .from("connections")
      .select("client_id, status, account_ref, vault_secret_name, clients(deleted_at)")
      .eq("hook_key", hookKey)
      .eq("provider", "authorize_net")
      .maybeSingle();
    if (error) throw new DbError("find the connection", error.code);
    // C05: a connect in progress, or a connection with no keys, has nothing to check with; a client in Deleted is skipped (EN100)
    if (!found || found.status === "pending" || !found.vault_secret_name || !found.account_ref || found.clients?.deleted_at != null) return nothingHere();
    clientId = found.client_id;
    // review M5: no signature of the right shape, no Vault read
    const signature = request.headers.get("x-anet-signature");
    if (!SIGNATURE.test(signature?.trim() ?? "")) return reply(401);
    const db = scopedDb(admin, found.client_id);
    let creds: Awaited<ReturnType<typeof anetCredentials>>;
    try {
      creds = await anetCredentials(db, { stopped: true });
    } catch (failure) {
      if (failure instanceof ProviderError && failure.code === "CONNECTION_MISSING") return nothingHere(); // C05: no keys in Vault
      throw failure;
    }
    if (!anetSignatureOk(raw, signature, creds.signatureKey)) {
      noteWebhook("authorize_net", String(found.client_id), true);
      return reply(401);
    }
    noteWebhook("authorize_net", String(found.client_id), false);

    // review M6: a signed body we cannot read is Authorize.net's own; 200 (a non-200 burns its retries), with a code in the log
    let note: unknown;
    try {
      note = JSON.parse(raw);
    } catch {
      note = null;
    }
    if (!isRecord(note) || typeof note.notificationId !== "string" || !NOTIFICATION_ID.test(note.notificationId) || typeof note.eventType !== "string") {
      console.error("authorize.net event not read", { code: "ANET_EVENT_UNREADABLE", clientId });
      return handled();
    }
    event = note.notificationId;
    const transId = isRecord(note.payload) && (typeof note.payload.id === "string" || typeof note.payload.id === "number") ? String(note.payload.id) : null;
    const seen = await db.rpc("provider_event_seen", { p_provider: "authorize_net", p_event_id: note.notificationId });
    if (seen.error) throw new DbError("check the notification", seen.error.code);
    if (seen.data) return handled();

    const tx = transId && TRANS_ID.test(transId) && note.eventType.startsWith("net.authorize.payment.") ? await transactionDetails(creds, transId) : null;
    const effect = tx ? notificationEffect(note.eventType, tx) : { kind: "none" as const };
    if (effect.kind === "payment") {
      const ours = await db.select("invoices", "id").eq("provider", "authorize_net").eq("provider_invoice_id", effect.event.providerInvoiceId!).maybeSingle();
      if (ours.error) throw new DbError("find what the payment is for", ours.error.code);
      if (ours.data) {
        await recordProviderPayment(db, found.client_id, { ...effect.event, provider: "authorize_net" }); // with the overpaid or void-invoice alert
      }
    } else if (effect.kind === "refund") {
      const { error: refundError } = await db.rpc("payment_refund_once", {
        p_provider: "authorize_net",
        p_refund_id: effect.refundId,
        p_payment_ref: effect.paymentRef,
        p_cents: effect.cents,
        p_at: effect.at ?? new Date().toISOString(),
      });
      if (refundError) throw new DbError("record the refund", refundError.code);
    } else if (effect.kind === "void") {
      const paid = await db.select("payments", "amount_cents").eq("provider", "authorize_net").eq("provider_payment_id", effect.paymentRef).maybeSingle();
      if (paid.error) throw new DbError("find the voided payment", paid.error.code);
      const amount = (paid.data as { amount_cents: number } | null)?.amount_cents;
      if (amount) {
        const voided = { type: "refunded", providerPaymentId: effect.paymentRef, providerInvoiceId: null, amountCents: amount, refundedCents: amount, method: "card", occurredAt: new Date().toISOString() };
        const { error: voidError } = await db.rpc("payment_record", { p_event: { ...voided, provider: "authorize_net" } });
        if (voidError) throw new DbError("record the void", voidError.code);
      }
    }
    const done = await db.rpc("provider_event_done", { p_provider: "authorize_net", p_event_id: note.notificationId });
    if (done.error) throw new DbError("mark the notification", done.error.code);
    return handled();
  } catch (error) {
    const code = failureCode(error);
    console.error("authorize.net event failed", { code, clientId });
    return failedInside(code, reply, { provider: "authorize_net", clientId, event, kind: "payment" }); // net.authorize.payment.* only
  }
}

export const POST = watched("authorize_net", receive, false);

export function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
}
