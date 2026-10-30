// Task R5d-1 (D19; EN230): paid bookings, server side. The pay page's view and its one button (the booking's pay link at the client's own
// provider, made once under the booking's idempotency key and kept by booking_pay_keep: a second click, a retry or a second tab gets the same
// link), and the engine tick's part: holds that ran out (booking_holds_release; their Stripe links turned off), and refunds due (a late payment
// whose time was taken, a booking cancelled before it was paid, a paid one cancelled inside the rule), each through the provider that took the
// money under one key per booking, then the booker told once. Card data never touches this app: the provider's hosted page takes it. Logs are
// codes and ids only.
import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appUrl } from "@/lib/app-url";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { readRecipient, sendOneOff } from "@/lib/automation/one-off";
import type { Providers } from "@/lib/automation/run";
import type { Database } from "@/lib/database.types";
import { CAPABILITIES, isPaymentProvider } from "@/lib/payments/capabilities";
import { paymentProvider, paymentRegistry, type PaymentRegistry } from "@/lib/payments/provider";
import { isRecord } from "@/lib/record";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { readPayToken } from "./links";
import { whenWords, zoneTitle } from "./words";

type Admin = SupabaseClient<Database>;
type Log = Pick<Console, "error">;

export type PayState = "pending" | "paid" | "expired" | "void" | "refund_due" | "refunded" | "kept";
export type PayView = {
  state: PayState;
  priceCents: number;
  depositCents: number;
  balanceCents: number;
  holdUntil: string | null;
  refundReason: "late" | "cancelled" | null;
  title: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  business: string;
  phone: string | null;
  logoUrl: string | null;
  changeHours: number;
  url: string | null;
  bookAgain: string | null;
};

const STATES: PayState[] = ["pending", "paid", "expired", "void", "refund_due", "refunded", "kept"];
const text = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : null);
const whole = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) ? v : null);

export function parsePayView(v: unknown): PayView | null {
  if (!isRecord(v) || !STATES.includes(v.state as PayState) || whole(v.deposit_cents) === null || !text(v.business) || !text(v.starts_at)) return null;
  return {
    state: v.state as PayState,
    priceCents: whole(v.price_cents) ?? 0,
    depositCents: v.deposit_cents as number,
    balanceCents: whole(v.balance_cents) ?? 0,
    holdUntil: text(v.hold_until),
    refundReason: v.refund_reason === "late" || v.refund_reason === "cancelled" ? v.refund_reason : null,
    title: text(v.title) ?? "Your booking",
    startsAt: v.starts_at as string,
    endsAt: text(v.ends_at) ?? (v.starts_at as string),
    timeZone: text(v.timezone) ?? "UTC",
    business: v.business as string,
    phone: text(v.phone),
    logoUrl: text(v.logo_url),
    changeHours: whole(v.change_hours) ?? 24,
    url: text(v.url),
    bookAgain: text(v.book_again),
  };
}

/** The booking a pay token names, as its page shows it; null for a token that is not genuine or a booking that is not there (one page). */
export async function payView(token: string): Promise<{ clientId: number; appointmentId: number; view: PayView } | null> {
  const ids = readPayToken(token);
  if (!ids) return null;
  const admin = createAdminSupabase();
  const { data, error } = await admin.rpc("booking_pay_view", { p_client_id: ids.clientId, p_appointment_id: ids.appointmentId });
  if (error) throw Object.assign(new Error("Could not read the booking"), { code: error.code });
  const view = parsePayView(data);
  return view ? { ...ids, view } : null;
}

export type PayNow = { url: string } | { error: "closed" | "no_provider" | "failed" };

/** "Pay now": the booking's pay link, made once at the client's provider (its idempotency key is the booking's) and kept here; the provider's
 *  page brings the booker back to the pay page. Closed when the booking takes no payment now (paid, released, cancelled). */
export async function payNow(token: string, registry: PaymentRegistry = paymentRegistry): Promise<PayNow> {
  const found = await payView(token);
  if (!found || found.view.state !== "pending") return { error: "closed" };
  if (found.view.url) return { url: found.view.url };
  const { clientId, appointmentId, view } = found;
  const admin = createAdminSupabase();
  const db = scopedDb(admin, clientId);
  try {
    const [client, booking] = await Promise.all([
      admin.from("clients").select("pack_key").eq("id", clientId).maybeSingle(), // not a scoped table: the client row itself
      db.select("appointments", "contact_id").eq("id", appointmentId).maybeSingle(),
    ]);
    if (client.error || booking.error) throw new DbError("read the booking", (client.error ?? booking.error)!.code);
    const provider = await registry.forClient(db, (client.data as { pack_key: string | null } | null)?.pack_key ?? null);
    if (!provider || (provider.key !== "stripe" && provider.key !== "authorize_net")) return { error: "no_provider" };
    const contactId = (booking.data as { contact_id: number } | null)?.contact_id;
    const person = contactId ? await db.select("contacts", "first_name, last_name, email").eq("id", contactId).maybeSingle() : null;
    if (person?.error) throw new DbError("read the contact", person.error.code);
    const k = person?.data as { first_name: string | null; last_name: string | null; email: string | null } | null;
    const contact = { email: k?.email?.trim() || null, name: [k?.first_name, k?.last_name].filter(Boolean).join(" ").trim() || null };
    const link = await provider.createLink(
      { clientId, db },
      { amountCents: view.depositCents, description: `Deposit for ${view.title}`.slice(0, 200), contact, returnUrl: appUrl(`/b/pay/${token}?back=1`) },
      `booking-pay:${clientId}:${appointmentId}`,
    );
    const { data: kept, error } = await db.rpc("booking_pay_keep", {
      p_appointment_id: appointmentId,
      p_provider: provider.key,
      p_provider_invoice_id: link.providerInvoiceId,
      p_url: link.url,
    });
    if (error) throw new DbError("keep the pay link", error.code);
    return typeof kept === "string" ? { url: kept } : { error: "closed" };
  } catch (failure) {
    const code = failure instanceof ProviderError ? failure.code : failureCode(failure);
    console.error("pay page: the pay link was not made", { code, clientId });
    return { error: code === "CONNECTION_MISSING" || code === "STRIPE_DEAUTHORIZED" ? "no_provider" : "failed" };
  }
}

// ---------------------------------------------------------------- the engine's tick

const RELEASE_BATCH = 50;
const REFUND_BATCH = 10;
export const REFUND_TRIES = 5; // [A] then the team refunds it themselves (they are told)

/** Holds that ran out are released (their Stripe links turned off), then refunds due go through their providers. Never throws. */
export async function runBookingPayments(admin: Admin, { providers, deadline, log }: { providers: Providers; deadline: number; log: Log }): Promise<void> {
  const released = await admin.rpc("booking_holds_release", { p_limit: RELEASE_BATCH });
  if (released.error) log.error("engine: booking holds were not released", { code: `DB_${released.error.code}` });
  for (const link of released.data ?? []) {
    if (Date.now() >= deadline) break;
    // Authorize.net's link is our own /pay/ page, which stops at once for a void invoice; a Stripe link is turned off there. A link that stays
    // on is only a payment the late-payment rule refunds or books again.
    if (link.provider !== "stripe") continue;
    try {
      await paymentProvider("stripe")!.deactivateLink!({ clientId: link.client_id, db: scopedDb(admin, link.client_id) }, link.provider_invoice_id);
    } catch (failure) {
      log.error("engine: a released booking's link stayed on", { code: failure instanceof ProviderError ? failure.code : failureCode(failure), clientId: link.client_id });
    }
  }
  if (Date.now() >= deadline) return;
  const due = await admin.rpc("booking_refunds_claim", { p_limit: REFUND_BATCH });
  if (due.error) return log.error("engine: booking refunds could not be claimed", { code: `DB_${due.error.code}` });
  for (const row of due.data ?? []) {
    if (Date.now() >= deadline) break; // the rest wait for their lease to run out
    const db = scopedDb(admin, row.client_id);
    const ids = { clientId: row.client_id, appointmentId: row.appointment_id };
    const stop = async (code: string) => {
      const { error } = await db.rpc("booking_refund_done", { p_appointment_id: row.appointment_id, p_code: code });
      if (error) log.error("engine: a stopped booking refund was not recorded", { code: `DB_${error.code}`, ...ids });
      log.error("engine: a booking refund stopped", { code, ...ids });
    };
    try {
      const key = row.provider;
      const provider = key && isPaymentProvider(key) && CAPABILITIES[key].refunds ? paymentProvider(key) : null;
      if (!row.provider_payment_id || !(row.cents > 0)) {
        await stop("NO_PAYMENT");
        continue;
      }
      if (!provider?.refund) {
        await stop("REFUND_NOT_SUPPORTED");
        continue;
      }
      try {
        await provider.refund({ clientId: row.client_id, db }, row.provider_payment_id, row.cents, `booking-refund:${row.client_id}:${row.appointment_id}`);
      } catch (failure) {
        const code = failure instanceof ProviderError ? failure.code : failureCode(failure);
        // refused for good (a 4xx that is not a rate limit or a key in use), or tried enough: the team refunds it; else the next lease
        const refused = failure instanceof ProviderError && failure.status !== null && failure.status < 500 && failure.status !== 429 && failure.status !== 409;
        if (refused || row.tries >= REFUND_TRIES) await stop(code);
        else log.error("engine: a booking refund will be tried again", { code, ...ids });
        continue;
      }
      const { data: first, error } = await db.rpc("booking_refund_done", { p_appointment_id: row.appointment_id, p_code: null as unknown as string });
      if (error) throw new DbError("record the booking refund", error.code);
      if (first) await tellRefunded(admin, db, row.appointment_id, row.reason === "late" ? "late" : "cancelled", providers, log);
    } catch (failure) {
      log.error("engine: a booking refund stopped", { code: failureCode(failure), ...ids });
    }
  }
}

// A UUID of the booking's own (the one-off send's request id), so a tick that stopped after its send never sends it twice.
const requestIdOf = (appointmentId: number) => {
  const h = createHash("sha256").update(`booking-refund:${appointmentId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${(8 | (parseInt(h[16]!, 16) & 3)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

/** The booker's words when their money went back (by email when they have an address, else by text), through the send gate. */
export function refundMessage(reason: "late" | "cancelled", what: string, when: string, channel: "sms" | "email"): { subject: string; body: string } {
  const subject = "Your refund from {{business.name}}";
  if (channel === "sms")
    return {
      subject,
      body: reason === "late"
        ? `{{business.name}}: your payment for ${what} on ${when} came after the time was released, and it is booked now, so we refunded it in full.`
        : `{{business.name}}: your booking for ${what} on ${when} is cancelled, and we refunded your deposit in full.`,
    };
  return {
    subject,
    body: reason === "late"
      ? `Hello,\n\nYour payment for ${what} on ${when} came after the time was released, and someone else has booked that time, so we refunded your payment in full.\n\nTo book another time, reply to this email or call us.\n\n{{business.name}}`
      : `Hello,\n\nYour booking for ${what} on ${when} is cancelled, and we refunded your deposit in full.\n\n{{business.name}}`,
  };
}

async function tellRefunded(admin: Admin, db: ScopedDb, appointmentId: number, reason: "late" | "cancelled", providers: Providers, log: Log): Promise<void> {
  try {
    const { data, error } = await db.select("appointments", "contact_id, title, starts_at, timezone").eq("id", appointmentId).maybeSingle();
    if (error) throw new DbError("read the booking", error.code);
    const a = data as { contact_id: number; title: string; starts_at: string; timezone: string | null } | null;
    const to = a ? await readRecipient(admin, a.contact_id) : null;
    if (!a || !to) return;
    const zone = a.timezone ?? to.client.timezone;
    const channel = to.contact.email ? "email" : "sms";
    const words = refundMessage(reason, a.title, `${whenWords(a.starts_at, zone)} (${zoneTitle(zone)})`, channel);
    const sent = await sendOneOff(db, to, { channel, ...words, requestId: requestIdOf(appointmentId), userId: null, contentClass: "appointment", sendAnyway: false }, {
      email: providers.email,
      sms: providers.sms,
    });
    if (!sent.ok) log.error("engine: the booker was not told of a refund", { code: sent.code, clientId: to.clientId });
  } catch (failure) {
    log.error("engine: the booker was not told of a refund", { code: failureCode(failure) });
  }
}
