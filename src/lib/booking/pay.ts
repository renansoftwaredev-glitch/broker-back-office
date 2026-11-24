// Task R5d-1 (D19; EN230): paid bookings, server side. The pay page's view and its one button (the booking's pay link at the client's own
// provider, made once under the booking's idempotency key and kept by booking_pay_keep: a second click, a retry or a second tab gets the same
// link), and the engine tick's part: holds that ran out (booking_holds_release; their Stripe links turned off), and refunds due (a late payment
// whose time was taken, a booking cancelled before it was paid, a paid one cancelled), each through the provider that took the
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
import { isLinkToken, tokenHash } from "@/lib/proposals/token";
import { isRecord } from "@/lib/record";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { readPayToken } from "./links";
import { type RefundReason, refundMessage, whenWords, zoneTitle } from "./words";

type Admin = SupabaseClient<Database>;
type Log = Pick<Console, "error">;

export type PayState = "pending" | "paid" | "expired" | "void" | "refund_due" | "refunded";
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
  round: number; // the link's round (its idempotency key's part: a deposit asked afresh gets a new link)
};

const STATES: PayState[] = ["pending", "paid", "expired", "void", "refund_due", "refunded"];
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
    round: whole(v.round) ?? 0,
  };
}

// SEC-1: the booking a pay token opens: by its kept hash, or an old-style token's signed ids for a booking made before SEC-1 only
async function payIds(admin: Admin, token: string): Promise<{ clientId: number; appointmentId: number } | null> {
  if (isLinkToken(token)) {
    const { data, error } = await admin.rpc("booking_pay_find", { p_hash: tokenHash(token) });
    if (error) throw Object.assign(new Error("Could not read the booking"), { code: error.code });
    const found = data as { client_id?: unknown; appointment_id?: unknown } | null;
    return typeof found?.client_id === "number" && typeof found.appointment_id === "number" ? { clientId: found.client_id, appointmentId: found.appointment_id } : null;
  }
  const ids = readPayToken(token);
  if (!ids) return null;
  const { data, error } = await admin.rpc("booking_pay_legacy", { p_client_id: ids.clientId, p_appointment_id: ids.appointmentId });
  if (error) throw Object.assign(new Error("Could not read the booking"), { code: error.code });
  return data === true ? ids : null;
}

/** The booking a pay token names, as its page shows it; null for a token that is not genuine or a booking that is not there (one page). */
export async function payView(token: string): Promise<{ clientId: number; appointmentId: number; view: PayView } | null> {
  const admin = createAdminSupabase();
  const ids = await payIds(admin, token);
  if (!ids) return null;
  const { data, error } = await admin.rpc("booking_pay_view", { p_client_id: ids.clientId, p_appointment_id: ids.appointmentId });
  if (error) throw Object.assign(new Error("Could not read the booking"), { code: error.code });
  const view = parsePayView(data);
  return view ? { ...ids, view } : null;
}

export type PayNow = { url: string } | { error: "closed" | "no_provider" | "failed" };

/** "Pay now": the booking's pay link, made once at the client's provider (its idempotency key is the booking's and its round's) and kept
 *  here; the provider's page brings the booker back to the pay page. Closed when the booking takes no payment now (paid, released,
 *  cancelled). */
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
      `booking-pay:${clientId}:${appointmentId}:${view.round}`,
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

const reasonOf = (v: string): RefundReason => (v === "late" || v === "extra" ? v : "cancelled");

/** Holds that ran out are released and their Stripe links turned off (link_off once Stripe confirms; M3), then refunds due go through
 *  their providers, one per payment. Never throws. */
export async function runBookingPayments(admin: Admin, { providers, deadline, log }: { providers: Providers; deadline: number; log: Log }): Promise<void> {
  const released = await admin.rpc("booking_holds_release", { p_limit: RELEASE_BATCH });
  if (released.error) log.error("engine: booking holds were not released", { code: `DB_${released.error.code}` });
  // Stripe links only (an Authorize.net link is our own page, closed at once by its void invoice). A link that stays on is named again on
  // the next tick, up to 5 tries; meanwhile a payment on it is only one the late-payment rule refunds or books again.
  for (const link of released.data ?? []) {
    if (Date.now() >= deadline) break;
    const db = scopedDb(admin, link.client_id);
    try {
      await paymentProvider("stripe")!.deactivateLink!({ clientId: link.client_id, db }, link.provider_invoice_id);
      const { error } = await db.rpc("booking_link_off", { p_appointment_id: link.appointment_id, p_provider_invoice_id: link.provider_invoice_id });
      if (error) throw new DbError("record the link off", error.code);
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
    const finish = async (code: string | null) => {
      const { data, error } = await db.rpc("booking_refund_done", { p_payment_id: row.payment_id, p_code: code as string });
      if (error) throw new DbError("record the booking refund", error.code);
      return data === true;
    };
    try {
      const key = row.provider;
      const provider = key && isPaymentProvider(key) && CAPABILITIES[key].refunds ? paymentProvider(key) : null;
      // M5: nothing left of it (refunded already, by hand or by an earlier try whose record was lost): done, and the booker told
      if (!(row.cents > 0)) {
        if (await finish(null)) await tellRefunded(admin, db, row, providers, log);
        continue;
      }
      if (!row.provider_payment_id || !provider?.refund) {
        await finish(row.provider_payment_id ? "REFUND_NOT_SUPPORTED" : "NO_PAYMENT");
        log.error("engine: a booking refund stopped", { code: row.provider_payment_id ? "REFUND_NOT_SUPPORTED" : "NO_PAYMENT", ...ids });
        continue;
      }
      try {
        // one key per payment (EN505 (5)): no path refunds a payment twice. Stripe saves the first answer to a key, a 500 too, so a retry
        // under the same key helps after a lost answer, a 409 or a 429; an unclear 500 ends with the team told (M11)
        await provider.refund({ clientId: row.client_id, db }, row.provider_payment_id, row.cents, `booking-refund:${row.client_id}:${row.payment_id}`);
      } catch (failure) {
        const code = failure instanceof ProviderError ? failure.code : failureCode(failure);
        // refused for good (a 4xx that is not a rate limit or a key in use), or tried enough: the team refunds it; else the next lease
        const refused = failure instanceof ProviderError && failure.status !== null && failure.status < 500 && failure.status !== 429 && failure.status !== 409;
        if (refused || row.tries >= REFUND_TRIES) {
          await finish(code);
          log.error("engine: a booking refund stopped", { code, ...ids });
        } else log.error("engine: a booking refund will be tried again", { code, ...ids });
        continue;
      }
      if (await finish(null)) await tellRefunded(admin, db, row, providers, log);
    } catch (failure) {
      log.error("engine: a booking refund stopped", { code: failureCode(failure), ...ids });
    }
  }
}

// A UUID of the refunded payment's own (the one-off send's request id), so a tick that stopped after its send never sends it twice.
const requestIdOf = (paymentId: number) => {
  const h = createHash("sha256").update(`booking-refund:${paymentId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${(8 | (parseInt(h[16]!, 16) & 3)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

type Refunded = { appointment_id: number; payment_id: number; reason: string };
/** The booker told of one refunded payment: a booking system email (EN505 (6)), so a booker who is also a prospect is told too. */
export async function tellRefunded(admin: Admin, db: ScopedDb, row: Refunded, providers: Providers, log: Log): Promise<void> {
  try {
    const { data, error } = await db.select("appointments", "contact_id, title, starts_at, timezone").eq("id", row.appointment_id).maybeSingle();
    if (error) throw new DbError("read the booking", error.code);
    const a = data as { contact_id: number; title: string; starts_at: string; timezone: string | null } | null;
    const to = a ? await readRecipient(admin, a.contact_id) : null;
    if (!a || !to) return; // the booking or its contact is gone: the refund went, nobody to tell
    const zone = a.timezone ?? to.client.timezone;
    const channel = to.contact.email ? "email" : "sms";
    const words = refundMessage(reasonOf(row.reason), a.title, `${whenWords(a.starts_at, zone)} (${zoneTitle(zone)})`, channel);
    const sent = await sendOneOff(db, to, {
      channel, ...words, requestId: requestIdOf(row.payment_id), userId: null, contentClass: "appointment", sendAnyway: false,
      system: "booking", appointmentId: row.appointment_id, // the contact's own booking (message_begin checks it holds a deposit)
    }, {
      email: providers.email,
      sms: providers.sms,
    });
    if (!sent.ok) log.error("engine: the booker was not told of a refund", { code: sent.code, clientId: to.clientId });
  } catch (failure) {
    log.error("engine: the booker was not told of a refund", { code: failureCode(failure) });
  }
}
