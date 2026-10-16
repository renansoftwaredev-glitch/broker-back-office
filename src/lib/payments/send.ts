// Sending an invoice (engine Tasks 34a, 35): its provider's hosted invoice, its message, and Trifecta's own send of a repeating invoice's
// next one. Server code only, not a "use server" file: the member's "Send" (actions/payments.ts) and the engine tick (automation/run.ts)
// both use it, and none of it is callable from the browser.
import "server-only";
import { createHash } from "node:crypto";
import { classify, DbError, ProviderError } from "@/lib/automation/errors";
import { type OneOffResult, type Recipient, sendOneOff } from "@/lib/automation/one-off";
import type { EmailSender } from "@/lib/connectors/email";
import { dbFailure, fail } from "@/lib/actions/common";
import { formatMoney } from "@/lib/money";
import { PROVIDER_NAMES } from "@/lib/payments/capabilities";
import { issueInvoiceLink } from "@/lib/payments/invoice-link";
import { type Discount, type Line, percentWords, rateWords } from "@/lib/payments/invoice-math";
import { type InvoiceItem, type PaymentProvider, type PaymentRegistry, paymentRegistry } from "@/lib/payments/provider";
import type { ScopedDb } from "@/lib/sync/scoped-db";

/** The invoice columns sending reads. */
export const SEND_COLUMNS =
  "id, client_id, contact_id, number, kind, status, provider, provider_invoice_id, provider_tried_at, total_cents, amount_paid_cents, description, due_on, title, hosted_url, sent_at, lines, discount, discount_cents, coupon_code, coupon_cents, taxes, tax_inclusive";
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

/**
 * The provider's own hosted invoice for our draft (Task 26): its page becomes the invoice's pay button, its number goes to provider_number
 * (EN169; ours stays the only number). The keys are the row's, and the values are figured from the first try (provider_tried_at, N1), so a
 * repeat makes nothing twice. Review M1: a failure before the provider was called (no connection) leaves the draft as it was; a refusal
 * Stripe will repeat (N1) says so, and the owner removes the draft; anything else (a timeout, our own write after the provider finished)
 * keeps the draft, and sending again finishes it. Task 35: the lines, discount, coupon and taxes go as the hosted invoice's items.
 */
export async function hostInvoice(db: ScopedDb, read: SendableInvoice, provider: PaymentProvider, person: { first_name: string | null; last_name: string | null; email: string | null }): Promise<string> {
  const name = PROVIDER_NAMES[provider.key];
  let invoice = read;
  let triedAt = read.provider_tried_at;
  if (!triedAt) {
    triedAt = new Date().toISOString();
    const { data: marked, error } = await db.update("invoices", { provider_tried_at: triedAt }).eq("id", read.id).is("provider_tried_at", null).select(SEND_COLUMNS);
    if (error) throw dbFailure(error, "save the invoice");
    if (!marked?.length) throw fail("This invoice changed meanwhile. Reload the page and try again.");
    // Task 92-5 fix round 1 (review M-5, Ruling EN250): the provider gets the row this claim took, never the caller's earlier read (a save
    // may have landed between them; none lands after the claim). The provider stays the caller's (it may be moving the draft onto it).
    invoice = { ...read, ...(marked[0] as unknown as SendableInvoice), provider: read.provider };
  }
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
      await db.update("invoices", { provider_tried_at: null }).eq("id", invoice.id).eq("provider_tried_at", triedAt).is("provider_invoice_id", null);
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
function requestId(invoiceId: number): string {
  const h = createHash("sha256").update(`invoice-auto:${invoiceId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${(8 | (parseInt(h[16]!, 16) & 3)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export type IssuedSend = { outcome: "sent" | "failed" | "held" | "dropped"; code?: string; until?: string }; // dropped: voided before it went

/**
 * Trifecta's own send of a repeating invoice's next one (Task 35; the engine tick claims it from private.invoice_send_queue): by email,
 * the link to its page, made first at the client's default provider when that provider hosts invoices, as a member's Send does. A held
 * email (a closed day) waits until it may go; a refusal (no email, no consent, no provider) is given to the owners and admins; a send that
 * may have gone is never sent again. A status-only client's stored copy leaves out the amount (EN10); every stored copy masks the link.
 */
export async function sendIssuedInvoice(
  db: ScopedDb,
  invoiceId: number,
  client: Pick<Recipient["client"], "name" | "timezone" | "booking_url" | "review_url" | "pack_key" | "demo"> & { location: Recipient["location"]; settings: Recipient["settings"]; statusOnly: boolean },
  deps: { payments?: PaymentRegistry; email?: EmailSender } = {},
): Promise<IssuedSend> {
  const { data, error } = await db.select("invoices", SEND_COLUMNS).eq("id", invoiceId).maybeSingle();
  if (error) throw new DbError("read the invoice", error.code);
  const invoice = data as SendableInvoice | null;
  if (invoice?.status === "void") return { outcome: "dropped", code: "VOIDED" }; // review M-5: voided meanwhile, nothing to send or tell
  if (!invoice || invoice.kind !== "invoice" || invoice.contact_id === null) return { outcome: "failed", code: "NO_INVOICE" };
  if (invoice.sent_at) return { outcome: "sent" }; // a member sent it meanwhile
  const { data: person, error: personError } = await db.select("contacts", "first_name, last_name, email").eq("id", invoice.contact_id).maybeSingle();
  if (personError) throw new DbError("read the contact", personError.code);
  if (!person) return { outcome: "failed", code: "NO_CONTACT" };
  const contact = person as { first_name: string | null; last_name: string | null; email: string | null };
  const to: Recipient = {
    clientId: invoice.client_id,
    contactId: invoice.contact_id,
    client: { name: client.name, timezone: client.timezone, booking_url: client.booking_url, review_url: client.review_url, pack_key: client.pack_key, demo: client.demo },
    contact: { first_name: contact.first_name?.trim() || null, last_name: contact.last_name?.trim() || null, email: contact.email?.trim() || null },
    location: client.location,
    settings: client.settings,
  };

  let payable = !!invoice.hosted_url;
  if (invoice.status === "draft" && !invoice.provider_invoice_id) {
    const provider = await (deps.payments ?? paymentRegistry).forClient(db, client.pack_key);
    if (!provider || (provider.key !== "manual" && !provider.createInvoice)) return { outcome: "failed", code: "CONNECTION_MISSING" };
    if (provider.key !== invoice.provider) {
      const { error: moveError } = await db.update("invoices", { provider: provider.key }).eq("id", invoice.id).eq("status", "draft").is("provider_tried_at", null);
      if (moveError) throw new DbError("save the invoice", moveError.code);
    }
    if (provider.key !== "manual") {
      // a failure here goes up: the claim is tried again (its keys are the invoice's, so nothing is made twice), and after its last try
      // the owners and admins are told
      await hostInvoice(db, { ...invoice, provider: provider.key }, provider, contact);
      payable = true;
    }
  }
  const link = await issueInvoiceLink(db, invoice.client_id, invoice.id);
  const message = invoiceMessage(invoice, "email", payable);
  const sent: OneOffResult = await sendOneOff(
    db,
    to,
    {
      ...message,
      requestId: requestId(invoice.id),
      userId: null,
      sendAnyway: false, // the engine's send waits for a closed day to end
      values: messageValues(invoice, link),
      masked: { link: "[invoice link]", ...(client.statusOnly && { amount: "[amount]" }) },
    },
    { email: deps.email },
  );
  const mayHaveGone = sent.ok || sent.code === "SEND_UNKNOWN";
  if (mayHaveGone) {
    const opened = await db.update("invoices", { status: "open" }).eq("id", invoice.id).eq("status", "draft");
    if (opened.error) throw new DbError("open the invoice", opened.error.code);
    const first = await db.update("invoices", { sent_at: new Date().toISOString() }).eq("id", invoice.id).is("sent_at", null);
    if (first.error) throw new DbError("record the send", first.error.code);
    return { outcome: "sent", ...(!sent.ok && { code: sent.code }) };
  }
  if (sent.until) return { outcome: "held", code: sent.code, until: sent.until };
  return { outcome: "failed", code: sent.code };
}
