// A provider's payment recorded, the one path every provider webhook takes (Task 41 carry, Task 34b): payment_record through the client's
// scopedDb, then, for a payment that succeeded on one of our invoices, the team is told when it landed on a void invoice or took the
// invoice above its total (the payment stays recorded: money taken is never dropped). One task (engine_key payment-<kind>:<invoice>, on
// the invoice's contact and deal) and one in-app alert per owner and admin (key payment-<kind>:<invoice>:<user>), so a repeated event adds
// nothing. No amount in the words (EN10).
import "server-only";
import { DbError } from "@/lib/automation/errors";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import type { PaymentEvent } from "./provider";

export async function recordProviderPayment(db: ScopedDb, clientId: number, event: PaymentEvent & { provider: string }): Promise<number> {
  const { data: id, error } = await db.rpc("payment_record", { p_event: event });
  if (error) throw new DbError("record the payment", error.code);
  if (event.type === "succeeded") await flagOddPayment(db, clientId, id as number);
  return id as number;
}

async function flagOddPayment(db: ScopedDb, clientId: number, paymentId: number) {
  const paid = await db.select("payments", "invoice_id").eq("id", paymentId).maybeSingle();
  if (paid.error) throw new DbError("read the payment", paid.error.code);
  const invoiceId = (paid.data as { invoice_id: number | null } | null)?.invoice_id;
  if (!invoiceId) return;
  const read = await db.select("invoices", "number, status, total_cents, amount_paid_cents, contact_id, opportunity_id").eq("id", invoiceId).maybeSingle();
  if (read.error) throw new DbError("read the paid invoice", read.error.code);
  const inv = read.data as { number: string | null; status: string; total_cents: number; amount_paid_cents: number; contact_id: number | null; opportunity_id: number | null } | null;
  if (!inv) return;
  // Task R5d-1: a booking's deposit paid after its booking was released or cancelled is refunded by itself (booking/pay.ts): no alert. Only
  // its one payment: the refund takes one, so another payment on that link is the team's to refund (never lost)
  if (inv.status === "void") {
    const [booking, paid] = await Promise.all([
      db.select("booking_payments", "state").eq("invoice_id", invoiceId).in("state", ["refund_due", "refunded"]).maybeSingle(),
      db.select("payments", "id").eq("invoice_id", invoiceId).in("status", ["succeeded", "partially_refunded", "refunded"]).limit(2),
    ]);
    if (booking.error || paid.error) throw new DbError("read the booking's deposit", (booking.error ?? paid.error)!.code);
    if (booking.data && (paid.data ?? []).length === 1) return;
  }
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
    {
      contact_id: inv.contact_id,
      opportunity_id: inv.opportunity_id, // Task 41 re-review: an invoice with no contact still shows on its deal
      title: odd.text,
      due_at: new Date().toISOString(),
      assignee_user_id: null,
      engine_key: `payment-${odd.kind}:${invoiceId}`,
    },
    { onConflict: "client_id,engine_key", ignoreDuplicates: true },
  );
  if (task.error) throw new DbError("make the payment's task", task.error.code);
  const people = await db.rpc("engine_owners_and_admins", {});
  if (people.error) throw new DbError("read the owners and admins", people.error.code);
  const link =
    inv.contact_id !== null
      ? `/clients/${clientId}/contacts/${inv.contact_id}`
      : inv.opportunity_id !== null
        ? `/clients/${clientId}/opportunities/${inv.opportunity_id}`
        : `/clients/${clientId}/invoices`;
  for (const user of ((people.data as string[] | null) ?? []).slice(0, 50)) {
    const { error } = await db.rpc("notification_add", { p_user_id: user, p_text: odd.text, p_link: link, p_engine_key: `payment-${odd.kind}:${invoiceId}:${user}` });
    if (error) throw new DbError("add the alert in the app", error.code);
  }
}
