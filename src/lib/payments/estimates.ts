// Estimates (engine Task 36): the customer's link /e/<token>, the message that carries it, and the invoice an acceptance makes, made at
// the provider and opened. Server code only, not a "use server" file: the member's Send (actions/payments.ts), the engine's "Send an
// estimate" step (automation/step.ts) and the page's answer route use it, and none of it is callable from the browser.
//
// The token is made by the server only (EN153/EN154), as the invoice's /i/ token is (invoice-link.ts): an HMAC-SHA256 of the estimate's
// ids under LINK_TOKEN_SECRET, 43 base64url characters, a kind of its own ("e."), so an invoice token never opens an estimate. The
// database keeps only its SHA-256 (estimate_issue_token, the service role). One estimate has one link: "Send again" sends the same one.
// The token is the link's only check: never logged, and stored copies mask it ([estimate link], EN14).
import "server-only";
import { createHmac } from "node:crypto";
import { appUrl } from "@/lib/app-url";
import { formatMoney } from "@/lib/money";
import { issueInvoiceLink } from "@/lib/payments/invoice-link";
import { type PaymentRegistry, paymentRegistry } from "@/lib/payments/provider";
import { hostInvoice, SEND_COLUMNS, type SendableInvoice } from "@/lib/payments/send";
import { tokenHash } from "@/lib/proposals/token";
import type { ScopedDb } from "@/lib/sync/scoped-db";

const SECRET_MIN_BYTES = 32;

/** The estimate's token. Throws LINK_SECRET_MISSING without a usable secret. */
export function estimateToken(clientId: number, estimateId: number, secret = process.env.LINK_TOKEN_SECRET): string {
  if (secret === undefined || Buffer.byteLength(secret, "utf8") < SECRET_MIN_BYTES) throw new Error("LINK_SECRET_MISSING");
  return createHmac("sha256", secret).update(`e.${clientId}.${estimateId}`).digest("base64url");
}

/** The estimate's absolute link, its hash made the estimate's own (an estimate of this client, not void). Throws on a database refusal. */
export async function issueEstimateLink(db: ScopedDb, clientId: number, estimateId: number): Promise<string> {
  const token = estimateToken(clientId, estimateId);
  const { error } = await db.rpc("estimate_issue_token", { p_invoice_id: estimateId, p_token_hash: tokenHash(token) });
  if (error) throw Object.assign(new Error("ESTIMATE_LINK"), { code: error.code });
  return appUrl(`/e/${token}`);
}

const dayWords = (day: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${day}T00:00:00Z`));

/** The message's words (staff typed only `description`; the copy rules run on it for a status-only client). */
export function estimateMessage(estimate: { title: string | null; description: string | null; expires_on: string | null }, channel: "sms" | "email") {
  const what = estimate.description ? ` for ${estimate.description}` : "";
  const until = estimate.expires_on ? ", valid until {{event.valid}}" : "";
  return {
    channel,
    subject: `${estimate.title ?? "Estimate"} {{event.number}} from {{business.name}}`,
    body:
      channel === "sms"
        ? `{{business.name}}: estimate {{event.number}}${what}, {{event.amount}}${until}. See it and accept or decline it here: {{event.link}}`
        : `Hello,

Here is estimate {{event.number}}${what}: {{event.amount}}${until}.

See it, and accept or decline it, here: {{event.link}}

{{business.name}}`,
  };
}

export function estimateValues(estimate: { number: string | null; total_cents: number; expires_on: string | null }, link: string): Record<string, string> {
  return { number: estimate.number ?? "", amount: formatMoney(estimate.total_cents), link, ...(estimate.expires_on && { valid: dayWords(estimate.expires_on) }) };
}

/**
 * The invoice an accepted estimate made (estimate_decide), made at the client's default provider when it hosts invoices (each payment of
 * a split one is its own provider invoice), its /i/ link made, and opened as sent: the customer's page links it at once, and invoice.sent
 * starts its reminders. Only the request that recorded the acceptance calls this, so two never race. A provider that cannot be used, or a
 * refusal, throws: the invoice stays a draft and the caller tells the owners to send it from the contact page.
 */
export async function openAcceptedInvoice(db: ScopedDb, invoiceId: number, packKey: string | null, deps: { payments?: PaymentRegistry } = {}): Promise<void> {
  const read = async (query: PromiseLike<{ data: unknown; error: { code?: string } | null }>) => {
    const { data, error } = await query;
    if (error) throw Object.assign(new Error("ESTIMATE_INVOICE_READ"), { code: error.code });
    return data;
  };
  const invoice = (await read(db.select("invoices", `${SEND_COLUMNS}, split_plan`).eq("id", invoiceId).maybeSingle())) as (SendableInvoice & { split_plan: unknown }) | null;
  if (!invoice || invoice.status !== "draft" || invoice.contact_id === null) return;
  const provider = await (deps.payments ?? paymentRegistry).forClient(db, packKey);
  if (!provider || (provider.key !== "manual" && !provider.createInvoice)) throw new Error("CONNECTION_MISSING");
  const parts = invoice.split_plan
    ? ((await read(db.select("invoices", SEND_COLUMNS).eq("installment_of", invoiceId).order("installment_seq"))) as SendableInvoice[])
    : [];
  if (provider.key !== invoice.provider) {
    const { error } = await db.update("invoices", { provider: provider.key }).or(`id.eq.${invoiceId},installment_of.eq.${invoiceId}`).eq("status", "draft").is("provider_invoice_id", null);
    if (error) throw Object.assign(new Error("ESTIMATE_INVOICE_PROVIDER"), { code: error.code });
  }
  if (provider.key !== "manual") {
    const person = (await read(db.select("contacts", "first_name, last_name, email").eq("id", invoice.contact_id).maybeSingle())) as { first_name: string | null; last_name: string | null; email: string | null } | null;
    const contact = person ?? { first_name: null, last_name: null, email: null };
    for (const part of invoice.split_plan ? parts : [invoice]) if (!part.provider_invoice_id) await hostInvoice(db, { ...part, provider: provider.key }, provider, contact);
  }
  await issueInvoiceLink(db, invoice.client_id, invoiceId);
  const now = new Date().toISOString();
  for (const [filter, value] of [["installment_of", invoiceId], ["id", invoiceId]] as const) {
    const opened = await db.update("invoices", { status: "open" }).eq(filter, value).eq("status", "draft");
    if (opened.error) throw Object.assign(new Error("ESTIMATE_INVOICE_OPEN"), { code: opened.error.code });
    const first = await db.update("invoices", { sent_at: now }).eq(filter, value).is("sent_at", null);
    if (first.error) throw Object.assign(new Error("ESTIMATE_INVOICE_OPEN"), { code: first.error.code });
  }
}

// The answer route's limit: at most ANSWER_LIMIT posts a minute per link (a token is unguessable, so only a holder of the link is slowed).
// ponytail: in memory, per server instance; Vercel Firewall rate limits on /e/* at go-live (spec "Abuse") are the shared guard.
export const ANSWER_LIMIT = 10;
const answers = new Map<string, { start: number; count: number }>();
/** Counts one post to this link; true when it is over the limit this minute. Keyed by the token's hash, never the token. */
export function answerLimited(token: string, now = Date.now()): boolean {
  const key = tokenHash(token);
  const hit = answers.get(key);
  if (!hit || now - hit.start >= 60_000) {
    if (answers.size > 10_000) answers.clear(); // bounded: a flood of tokens cannot grow it without end
    answers.set(key, { start: now, count: 1 });
    return false;
  }
  hit.count += 1;
  return hit.count > ANSWER_LIMIT;
}
