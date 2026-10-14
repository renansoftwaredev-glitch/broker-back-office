import { DbError } from "@/lib/automation/errors";
import { readEvent } from "@/lib/connectors/resend/webhook";
import { noteWebhook, watched } from "@/lib/monitoring/webhooks";
import { anetCredentials, anetSignatureOk, notificationEffect, TRANS_ID, transactionDetails } from "@/lib/payments/providers/authorizenet";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// The webhook in one client's own Authorize.net account (engine Task 41, Ruling EN192 2, 3, 6): POST /api/hooks/authorizenet/<connection
// id>, the address connect made in that account. Outside the proxy's session check (src/proxy.ts): the signature guards it. In order:
//   1. the raw body with a 1 MB cap (413);
//   2. the connection by its id, the one cross-client lookup (ruling 53): not an Authorize.net connection is 404; a client in Deleted is
//      200 with nothing written (EN100: a non-200 burns Authorize.net's retries and then switches the webhook off, verify row 36);
//   3. X-ANET-Signature checked on exactly that text with this connection's own Signature Key (401 otherwise; row 30); a header of the
//      wrong shape is 401 before the key is read from Vault;
//   4. a notificationId already applied is 200 (row 38); any event we do not act on is 200 (row 36), and so is a signed body we cannot
//      read (logged by a code);
//   5. the transaction re-fetched with the client's keys (getTransactionDetails, row 35) and what it means (notificationEffect): a
//      payment recorded through payment_record only for our own reference (order.invoiceNumber of an invoice or link Trifecta made, EN160a);
//      a refund counted once through payment_refund_once, a void as a full refund, each only for a payment Trifecta recorded; a payment
//      on a void invoice or above the amount due gives the owners and admins an alert and a task (review C1, C2);
//   6. the notification marked done; 200.
// A failure answers 500 and Authorize.net tries again (up to 10 times over about 4 days, row 36). Logs hold codes and ids only: never the
// body, a key or the signature. Never cached.
// Health (Task 89; Task 41 carry 10, review C8): a refusal counts toward "webhooks failing" only after step 3's check with this connection's
// own Signature Key failed (account: the client's id); a well-signed delivery clears that streak; watched() counts a 500 under "app".
export const maxDuration = 20;

const MAX_EVENT_BYTES = 1_048_576;
const CONNECTION_ID = /^[1-9][0-9]{0,17}$/;
const NOTIFICATION_ID = /^[A-Za-z0-9-]{1,100}$/;
const SIGNATURE = /^sha512=[0-9a-f]{128}$/i;
const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

async function receive(request: Request, context: RouteContext<"/api/hooks/authorizenet/[connectionId]">) {
  let clientId: number | undefined;
  try {
    const raw = await readEvent(request, MAX_EVENT_BYTES);
    if (raw === null) return reply(413);
    const { connectionId } = await context.params;
    if (!CONNECTION_ID.test(connectionId)) return reply(404);
    const admin = createAdminSupabase();
    const { data: found, error } = await admin.from("connections").select("client_id, provider, clients(deleted_at)").eq("id", Number(connectionId)).maybeSingle();
    if (error) throw new DbError("find the connection", error.code);
    if (!found || found.provider !== "authorize_net") return reply(404);
    if (found.clients?.deleted_at != null) return reply(200);
    clientId = found.client_id;
    // review M5: no signature of the right shape, no Vault read
    const signature = request.headers.get("x-anet-signature");
    if (!SIGNATURE.test(signature?.trim() ?? "")) return reply(401);
    const db = scopedDb(admin, found.client_id);
    const creds = await anetCredentials(db, { stopped: true });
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
      return reply(200);
    }
    const transId = isRecord(note.payload) && (typeof note.payload.id === "string" || typeof note.payload.id === "number") ? String(note.payload.id) : null;
    const seen = await db.rpc("provider_event_seen", { p_provider: "authorize_net", p_event_id: note.notificationId });
    if (seen.error) throw new DbError("check the notification", seen.error.code);
    if (seen.data) return reply(200);

    const tx = transId && TRANS_ID.test(transId) && note.eventType.startsWith("net.authorize.payment.") ? await transactionDetails(creds, transId) : null;
    const effect = tx ? notificationEffect(note.eventType, tx) : { kind: "none" as const };
    if (effect.kind === "payment") {
      const ours = await db.select("invoices", "id").eq("provider", "authorize_net").eq("provider_invoice_id", effect.event.providerInvoiceId!).maybeSingle();
      if (ours.error) throw new DbError("find what the payment is for", ours.error.code);
      if (ours.data) {
        const { error: recordError } = await db.rpc("payment_record", { p_event: { ...effect.event, provider: "authorize_net" } });
        if (recordError) throw new DbError("record the payment", recordError.code);
        if (effect.event.type === "succeeded") await flagOddPayment(db, found.client_id, (ours.data as { id: number }).id);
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
    return reply(200);
  } catch (error) {
    console.error("authorize.net event failed", { code: failureCode(error), clientId });
    return reply(500);
  }
}

export const POST = watched("authorize_net", receive);

// Review C1, C2 (Ruling EN193): money that lands where nobody expects it is made visible. A payment on an invoice that is void here (a
// hosted page opened before the void stays usable for 15 minutes), or one that takes an invoice past its total (paid twice from two tabs),
// gives the client's owners and admins one alert each and one task, each made once per invoice (their keys). The words name the invoice
// only, never an amount (EN10).
async function flagOddPayment(db: ReturnType<typeof scopedDb>, clientId: number, invoiceId: number) {
  const read = await db.select("invoices", "number, status, total_cents, amount_paid_cents, contact_id").eq("id", invoiceId).maybeSingle();
  if (read.error) throw new DbError("read the paid invoice", read.error.code);
  const inv = read.data as { number: string | null; status: string; total_cents: number; amount_paid_cents: number; contact_id: number | null } | null;
  if (!inv) return;
  const number = inv.number ?? "an invoice";
  const odd =
    inv.status === "void"
      ? { kind: "void", text: `Payment received on void invoice ${number}` }
      : inv.total_cents > 0 && inv.amount_paid_cents > inv.total_cents
        ? { kind: "over", text: `Payment above the amount due on ${number}` }
        : null;
  if (!odd) return;
  const task = await db.upsert(
    "tasks",
    { contact_id: inv.contact_id, title: odd.text, due_at: new Date().toISOString(), assignee_user_id: null, engine_key: `payment-${odd.kind}:${invoiceId}` },
    { onConflict: "client_id,engine_key", ignoreDuplicates: true },
  );
  if (task.error) throw new DbError("make the payment's task", task.error.code);
  const people = await db.rpc("engine_owners_and_admins", {});
  if (people.error) throw new DbError("read the owners and admins", people.error.code);
  const link = inv.contact_id !== null ? `/clients/${clientId}/contacts/${inv.contact_id}` : `/clients/${clientId}/invoices`;
  for (const user of ((people.data as string[] | null) ?? []).slice(0, 50)) {
    const { error } = await db.rpc("notification_add", { p_user_id: user, p_text: odd.text, p_link: link, p_engine_key: `payment-${odd.kind}:${invoiceId}:${user}` });
    if (error) throw new DbError("add the alert in the app", error.code);
  }
}

export function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
}
