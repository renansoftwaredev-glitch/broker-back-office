// Sending an invoice (engine Tasks 34a, 35): its provider's hosted invoice, its message, and Trifecta's own send of a repeating invoice's
// next one. Server code only, not a "use server" file: the member's "Send" (actions/payments.ts) and the engine tick (automation/run.ts)
// both use it, and none of it is callable from the browser.
import "server-only";
import { createHash } from "node:crypto";
import { ownFunding } from "@/lib/automation/content";
import { classify, DbError, IDEMPOTENCY_SAFE_MS, ProviderError } from "@/lib/automation/errors";
import { type OneOffResult, type Recipient, sendOneOff } from "@/lib/automation/one-off";
import type { EmailSender } from "@/lib/connectors/email";
import { ActionError, dbFailure, fail } from "@/lib/actions/common";
import { formatMoney } from "@/lib/money";
import { PROVIDER_NAMES } from "@/lib/payments/capabilities";
import { issueInvoiceLink } from "@/lib/payments/invoice-link";
import { type Discount, type Line, percentWords, rateWords } from "@/lib/payments/invoice-math";
import { type InvoiceItem, type PaymentProvider, type PaymentRegistry, paymentRegistry } from "@/lib/payments/provider";
import type { ScopedDb } from "@/lib/sync/scoped-db";

/** The invoice columns sending reads. */
export const SEND_COLUMNS =
  "id, client_id, contact_id, number, kind, status, provider, provider_invoice_id, provider_tried_at, total_cents, amount_paid_cents, description, due_on, title, hosted_url, sent_at, lines, discount, discount_cents, coupon_id, coupon_code, coupon_cents, taxes, tax_inclusive";
export type SendableInvoice = {
  id: number;
  client_id: number;
  contact_id: number | null;
  number: string | null;
  kind: string;
  status: string;
  provider: string;
  provider_invoice_id: string | null;
  provider_tried_at: string | null;
  total_cents: number;
  amount_paid_cents: number;
  description: string | null;
  due_on: string | null;
  title: string | null;
  hosted_url: string | null;
  sent_at: string | null;
  lines: Line[];
  discount: Discount | null;
  discount_cents: number;
  coupon_id: number | null;
  coupon_code: string | null;
  coupon_cents: number;
  taxes: { label: string; rate_ppm: number; cents: number }[];
  tax_inclusive: boolean;
};

/** The parts the provider's hosted invoice shows (Task 35, the 34b carry): each line, the discount and the coupon below 0, each tax (none
 *  when the prices include it). None for an invoice that is one total. */
export function invoiceItems(invoice: SendableInvoice): InvoiceItem[] | undefined {
  if (!invoice.lines.length) return undefined;
  const items: InvoiceItem[] = invoice.lines.map((line) => ({ description: line.description, amountCents: line.quantity * line.unit_cents, quantity: line.quantity, unitCents: line.unit_cents }));
  if (invoice.discount_cents > 0) items.push({ description: `Discount${invoice.discount?.kind === "percent" ? ` ${percentWords(invoice.discount.bp)}` : ""}`, amountCents: -invoice.discount_cents });
  if (invoice.coupon_cents > 0) items.push({ description: `Coupon ${invoice.coupon_code ?? ""}`.trim(), amountCents: -invoice.coupon_cents });
  if (!invoice.tax_inclusive) for (const tax of invoice.taxes) if (tax.cents > 0) items.push({ description: `${tax.label} ${rateWords(tax.rate_ppm)}`, amountCents: tax.cents });
  return items;
}

/** The words when an invoice or an estimate changed between its read and its write (C134 fix round 1, N-1: the one definition). */
export const changedWords = (kind: string) => `This ${kind === "estimate" ? "estimate" : "invoice"} changed meanwhile. Reload the page and try again.`;
export const CHANGED_MEANWHILE = changedWords("invoice");

/** Task C166: the words when another send holds the draft's lease (it is in the middle of sending it, or stopped less than 15 minutes ago). */
export const BEING_SENT = "This is being sent right now. Try again in a minute.";
/** Another send holds the draft's lease until `until` (the database's clock): nothing was claimed, nothing goes. `requestId`: the holder's. */
export class BeingSent extends ActionError {
  constructor(
    readonly until: string,
    readonly requestId: string | null,
  ) {
    super({ ok: false, error: BEING_SENT });
  }
}
export type Claim<T> = { invoice: T; requestId: string | null; until: string; release: () => Promise<void>; keep: () => Promise<void>; end: () => Promise<void> };

/**
 * Ruling EN250 (Task 92-5), for every send (Task C134: Send, Mark as sent, an estimate's Send, the engine's repeating send and the provider's
 * hosted invoice): a draft about to be sent is claimed (still a draft, not yet tried at a provider) on the provider it goes out on, in one
 * guarded update that returns the row it took. A save that landed after the send's first read is what goes out, and none lands after the
 * claim (a draft tried at a provider is not saved). A draft tried before (a send cut off) is used only while that same claim holds: it is
 * read again under that claim's time (C134 fix round 1, M-4, Ruling EN290), so a claim let go and a save made in between are "changed
 * meanwhile", never an old amount sent. Another send's claim made after the first read is "changed meanwhile" too.
 * Task C166 (Ruling EN343, option A): the claim carries a lease (invoice_claim: 15 minutes on the database's clock, taken in the same guarded
 * update). A draft another send holds a live lease on is BEING_SENT, and nothing goes. A lapsed one is taken again under the same claim:
 * the provider's keys (the tried time) and the request id of the message it sends (`requestId`, the caller's own when the claim had none)
 * stay, so a message that went is never sent again. A Manual invoice or an estimate whose lapsed claim sent no message is let go to this
 * send as its own fresh claim (one release() can let go).
 * - release() lets a fresh claim go while nothing reached a provider or the customer, so the draft can be changed again.
 * - keep() is the point of no return: every use of a coupon the claimed row does not carry is freed (two saves at once can each record one),
 *   so the coupon that goes out is the only one counted. Not earlier (re-review R-3): a send refused before then leaves alone the use
 *   another tab's save has just recorded. A failure here stops nothing: a use left counts its coupon once more (it can be used once
 *   fewer), never a discount the invoice does not carry.
 * - end() ends the lease when the send returns, whatever its outcome (callers run it in `finally`). A failure here only leaves the lease
 *   to run out.
 * - until: the lease's end, which names it (Task C174: Remove passes it to invoice_remove_draft, so its own lease is not refused).
 */
export async function claimDraft<T extends { id: number; client_id: number; kind: string; provider_tried_at: string | null; coupon_id: number | null }>(
  db: ScopedDb,
  read: T,
  providerKey: string,
  columns: string,
  requestId: string | null,
): Promise<Claim<T>> {
  const ids = { clientId: read.client_id, invoiceId: read.id };
  const { data, error } = await db.rpc("invoice_claim", {
    p_invoice_id: read.id,
    p_provider: providerKey,
    p_tried_at: read.provider_tried_at as string,
    p_request_id: requestId as string,
  });
  if (error) throw dbFailure(error, "save the invoice");
  const taken = data as { taken: boolean; fresh?: boolean; tried_at?: string; until?: string; request_id?: string | null };
  if (!taken.taken) throw taken.until ? new BeingSent(taken.until, taken.request_id ?? null) : fail(changedWords(read.kind));
  const until = taken.until!;
  const end = async () => {
    const { error } = await db.update("invoices", { claim_until: null }).eq("id", read.id).eq("claim_until", until);
    if (error) console.error("invoice: lease not ended", { code: error.code, ...ids });
  };
  // the row the claim took (no other send takes it while the lease lives, and a tried draft is not saved)
  const { data: rows, error: readError } = await db.select("invoices", columns).eq("id", read.id).eq("claim_until", until);
  if (readError || !rows?.length) {
    await end();
    throw readError ? dbFailure(readError, "read the invoice") : fail(changedWords(read.kind));
  }
  const invoice: T = { ...read, ...(rows[0] as unknown as T) };
  const claimedAt = taken.fresh ? taken.tried_at! : null;
  const release = async () => {
    if (!claimedAt) return;
    const { error } = await db
      .update("invoices", { provider_tried_at: null, claim_until: null, claim_request_id: null })
      .eq("id", invoice.id)
      .eq("provider_tried_at", claimedAt)
      .is("provider_invoice_id", null);
    if (error) console.error("invoice: claim not let go", { code: error.code, ...ids });
  };
  const keep = async () => {
    const stray = db.delete("coupon_redemptions").eq("invoice_id", invoice.id);
    const { error } = await (invoice.coupon_id === null ? stray : stray.neq("coupon_id", invoice.coupon_id));
    if (error) console.error("invoice: a stray coupon use not freed", { code: error.code, ...ids });
  };
  return { invoice, requestId: taken.request_id ?? null, until, release, keep, end };
}

/**
 * The provider's own hosted invoice for our draft (Task 26): its page becomes the invoice's pay button, its number goes to provider_number
 * (EN169; ours stays the only number). The keys are the row's, and the values are figured from the first try (provider_tried_at, N1), so a
 * repeat makes nothing twice. Review M1: a failure before the provider was called (no connection) leaves the draft as it was; a refusal
 * Stripe will repeat (N1) says so, and the owner removes the draft; anything else (a timeout, our own write after the provider finished)
 * keeps the draft, and sending again finishes it. Task 35: the lines, discount, coupon and taxes go as the hosted invoice's items.
 */
export async function hostInvoice(
  db: ScopedDb,
  read: SendableInvoice,
  provider: PaymentProvider,
  person: { first_name: string | null; last_name: string | null; email: string | null },
  claimed = false,
): Promise<string> {
  // Task 92-5 fix round 1 (review M-5, Ruling EN250; re-review R-2): the provider gets the row the claim took, never the caller's earlier
  // read (a save may have landed between them; none lands after the claim). Task C166: a caller that claimed already passes the claimed row
  // (`claimed`: its own lease covers this call); any other (an installment, an accepted estimate's invoice) is claimed here and its lease
  // ended when this returns.
  const own = claimed ? null : await claimDraft(db, read, read.provider, SEND_COLUMNS, null);
  try {
    return await hostClaimed(db, { ...(own?.invoice ?? read), provider: read.provider }, provider, person);
  } finally {
    await own?.end();
  }
}

async function hostClaimed(db: ScopedDb, invoice: SendableInvoice, provider: PaymentProvider, person: { first_name: string | null; last_name: string | null; email: string | null }): Promise<string> {
  const name = PROVIDER_NAMES[provider.key];
  const triedAt = invoice.provider_tried_at!;
  // Task C164 (C144, C134 review N-3): Stripe keeps an idempotency key for 24 hours, so a call cut off before that may have made an invoice
  // the same keys would no longer find: none is made again (an owner removes the draft; Stripe never emails the one it may hold)
  if (provider.key === "stripe" && Date.now() - Date.parse(triedAt) > IDEMPOTENCY_SAFE_MS)
    throw fail(`${name} may have made this invoice about a day ago, so it is not made again. An owner or admin can remove the draft and make a new one.`);
  try {
    const contact = { email: person.email?.trim() || null, name: [person.first_name, person.last_name].filter(Boolean).join(" ").trim() || null };
    const made = await provider.createInvoice!(
      { clientId: invoice.client_id, db },
      { amountCents: invoice.total_cents, description: invoice.description ?? invoice.title ?? "Invoice", dueOn: invoice.due_on, triedAt, contact, items: invoiceItems(invoice) },
      `invoice:${invoice.client_id}:${invoice.id}`,
    );
    const { error } = await db.update("invoices", { provider_invoice_id: made.providerInvoiceId, hosted_url: made.url, provider_number: made.number || null }).eq("id", invoice.id);
    if (error) throw new DbError("keep the invoice's page", error.code);
    return made.url;
  } catch (failure) {
    const code = failure instanceof ProviderError ? failure.code : failure instanceof DbError ? "DB" : "UNEXPECTED";
    console.error("invoice: not hosted", { code, clientId: invoice.client_id, invoiceId: invoice.id });
    if (code === "CONNECTION_MISSING") {
      // nothing reached the provider: the draft can still be changed
      await db
        .update("invoices", { provider_tried_at: null, claim_until: null, claim_request_id: null })
        .eq("id", invoice.id)
        .eq("provider_tried_at", triedAt)
        .is("provider_invoice_id", null);
      throw fail("The default payment provider is not connected. An owner or admin can choose one in Settings → Payments.");
    }
    if (code === "STRIPE_DEAUTHORIZED" || code === "STRIPE_DISCONNECTING") throw fail(`${name} access was removed. Connect it again on the Connections page, then send the invoice again.`);
    if (failure instanceof ProviderError && classify(failure, "idempotent_key") === "permanent")
      throw fail(`${name} refused this invoice. An owner or admin can remove the draft and make a new one.`); // N1
    throw fail(`${name} may have made this invoice, so it is kept as a draft. Send it again to finish it.`);
  }
}

const dueWords = (dueOn: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${dueOn}T00:00:00Z`));

/** A plan's words for the message (Task 35): "in 3 payments; the first, $900.00, is due Oct 15, 2026". */
export const planWords = (count: number, first: { amount_cents: number; due_on: string }) =>
  ` in ${count} payments; the first, ${formatMoney(first.amount_cents)}, is due ${dueWords(first.due_on)}`;

/** The message's words. Typed by staff only in `description` (the copy rules run on it for a status-only client). */
export function invoiceMessage(invoice: SendableInvoice, channel: "sms" | "email", payable: boolean, plan?: string) {
  const action = payable ? "View and pay it here" : "View it here";
  const due = plan ? "{{event.plan}}" : invoice.due_on ? ", due {{event.due}}" : "";
  const what = invoice.description ? ` for ${invoice.description}` : "";
  return {
    channel,
    subject: `${invoice.title ?? "Invoice"} {{event.number}} from {{business.name}}`,
    body:
      channel === "sms"
        ? `{{business.name}}: invoice {{event.number}}${what}, {{event.amount}}${due}. ${action}: {{event.link}}`
        : `Hello,

Here is invoice {{event.number}}${what}: {{event.amount}}${due}.

${action}: {{event.link}}

{{business.name}}`,
  };
}

export function messageValues(invoice: SendableInvoice, link: string, plan?: string): Record<string, string> {
  return {
    number: invoice.number ?? "",
    amount: formatMoney(Math.max(invoice.total_cents - invoice.amount_paid_cents, 0)),
    link,
    ...(invoice.due_on && { due: dueWords(invoice.due_on) }),
    ...(plan && { plan }),
  };
}

// The engine's own requests are named by the invoice, so a send cut off and tried again is the same message (message_begin answers it).
export function requestId(invoiceId: number): string {
  const h = createHash("sha256").update(`invoice-auto:${invoiceId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${(8 | (parseInt(h[16]!, 16) & 3)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// dropped: voided before it went; busy: its own earlier try's lease lives until `until` (a try the route stopped), so it waits for it
export type IssuedSend = { outcome: "sent" | "failed" | "held" | "dropped" | "busy"; code?: string; until?: string };

/**
 * Trifecta's own send of a repeating invoice's next one (Task 35; the engine tick claims it from private.invoice_send_queue): by email,
 * the link to its page, made first at the client's default provider when that provider hosts invoices, as a member's Send does. A held
 * email (a closed day) waits until it may go; a refusal (no email, no consent, no provider) is given to the owners and admins; a send that
 * may have gone is never sent again. A status-only client's stored copy leaves out the amount (EN10), but our own agency's funding client's
 * (`own`, Ruling EN970); every stored copy masks the link.
 * Task C134 (Ruling EN250): a draft is claimed first, and the provider's invoice and the email are the row the claim took; a refused Manual
 * send lets the claim go.
 */
export async function sendIssuedInvoice(
  db: ScopedDb,
  invoiceId: number,
  client: Pick<Recipient["client"], "name" | "timezone" | "booking_url" | "review_url" | "pack_key" | "demo"> & { location: Recipient["location"]; settings: Recipient["settings"]; statusOnly: boolean; own?: boolean },
  deps: { payments?: PaymentRegistry; email?: EmailSender } = {},
): Promise<IssuedSend> {
  const { data, error } = await db.select("invoices", SEND_COLUMNS).eq("id", invoiceId).maybeSingle();
  if (error) throw new DbError("read the invoice", error.code);
  const read = data as SendableInvoice | null;
  if (read?.status === "void") return { outcome: "dropped", code: "VOIDED" }; // review M-5: voided meanwhile, nothing to send or tell
  if (!read || read.kind !== "invoice" || read.contact_id === null) return { outcome: "failed", code: "NO_INVOICE" };
  if (read.sent_at) return { outcome: "sent" }; // a member sent it meanwhile
  const { data: person, error: personError } = await db.select("contacts", "first_name, last_name, email").eq("id", read.contact_id).maybeSingle();
  if (personError) throw new DbError("read the contact", personError.code);
  if (!person) return { outcome: "failed", code: "NO_CONTACT" };
  const contact = person as { first_name: string | null; last_name: string | null; email: string | null };
  const to: Recipient = {
    clientId: read.client_id,
    contactId: read.contact_id,
    client: { name: client.name, timezone: client.timezone, booking_url: client.booking_url, review_url: client.review_url, pack_key: client.pack_key, demo: client.demo },
    contact: { first_name: contact.first_name?.trim() || null, last_name: contact.last_name?.trim() || null, email: contact.email?.trim() || null },
    location: client.location,
    settings: client.settings,
  };

  // Task C166: every draft is claimed with a lease, a hosted one not yet opened too (a member's Send of it may be in flight); one another
  // send holds waits until that lease ends (held, not a try), and the message goes under the claim's request id (a member's send that
  // stopped after its email is answered again, not sent twice)
  let lease: Claim<SendableInvoice> | null = null;
  try {
    let invoice = read;
    let claim: Claim<SendableInvoice> | null = null;
    let payable = !!read.hosted_url;
    if (read.status === "draft") {
      let provider: PaymentProvider | null = null;
      if (!read.provider_invoice_id) {
        provider = await (deps.payments ?? paymentRegistry).forClient(db, client.pack_key);
        if (!provider || (provider.key !== "manual" && !provider.createInvoice)) return { outcome: "failed", code: "CONNECTION_MISSING" };
        // Task C164 (C144, C134 review N-3): a draft started on another provider is never finished on this one (Send refuses it too)
        if (read.provider_tried_at && provider.key !== read.provider) return { outcome: "failed", code: "PROVIDER_CHANGED" };
      }
      // claimed on the default provider (a draft not yet tried moves onto it); changed meanwhile goes up and the next try reads it again
      try {
        lease = await claimDraft(db, read, provider?.key ?? read.provider, SEND_COLUMNS, requestId(read.id));
      } catch (error) {
        // a member's send in flight is waited for (held); the engine's own lease, left by a try of its own the route stopped, is waited
        // for as no try (busy: the drain gives the claim's try back, re-review I-1)
        if (error instanceof BeingSent)
          return error.requestId === requestId(read.id) ? { outcome: "busy", code: "BEING_SENT", until: error.until } : { outcome: "held", code: "BEING_SENT", until: error.until };
        throw error;
      }
      claim = lease;
      invoice = lease.invoice;
      if (provider && provider.key !== "manual") {
        const hosted = claim;
        claim = null; // the point of no return: from here only hostInvoice lets the draft go (when nothing reached the provider)
        // a failure here goes up: the claim is tried again (its keys are the invoice's, so nothing is made twice), and after its last try
        // the owners and admins are told
        await hostInvoice(db, { ...invoice, provider: provider.key }, provider, contact, true);
        await hosted.keep(); // fix round 1 (M-2): only once hostInvoice can no longer let the draft go
        payable = true;
      }
    }
    let link: string;
    try {
      link = await issueInvoiceLink(db, invoice.client_id, invoice.id);
    } catch (error) {
      await claim?.release(); // Task C164 (C147): a Manual send stopped before its message lets go, so the owners can still change the draft
      throw error;
    }
    const message = invoiceMessage(invoice, "email", payable);
    const sent: OneOffResult = await sendOneOff(
      db,
      to,
      {
        ...message,
        requestId: lease?.requestId ?? requestId(invoice.id),
        userId: null,
        system: "invoice", // Task R6f-3 fix round (EN503): a system email, which reaches a prospect too (C249)
        sendAnyway: false, // the engine's send waits for a closed day to end
        values: messageValues(invoice, link),
        masked: { link: "[invoice link]", ...(client.statusOnly && !ownFunding(client.pack_key, client.own === true) && { amount: "[amount]" }) },
      },
      { email: deps.email },
    );
    const mayHaveGone = sent.ok || sent.code === "SEND_UNKNOWN";
    if (mayHaveGone) {
      await claim?.keep(); // Manual: the point of no return
      const opened = await db.update("invoices", { status: "open" }).eq("id", invoice.id).eq("status", "draft");
      if (opened.error) throw new DbError("open the invoice", opened.error.code);
      const first = await db.update("invoices", { sent_at: new Date().toISOString() }).eq("id", invoice.id).is("sent_at", null);
      if (first.error) throw new DbError("record the send", first.error.code);
      return { outcome: "sent", ...(!sent.ok && { code: sent.code }) };
    }
    await claim?.release();
    if (sent.until) return { outcome: "held", code: sent.code, until: sent.until };
    return { outcome: "failed", code: sent.code };
  } finally {
    await lease?.end();
  }
}
