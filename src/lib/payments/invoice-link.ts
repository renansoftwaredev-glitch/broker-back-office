// The customer's invoice link, /i/<token> (engine Task 34a). The server makes the token, never a member (EN153/EN154): since SEC-1 the
// HMAC-SHA256 of the invoice's ids and the invoice's own key (src/lib/link-key.ts), 43 base64url characters, the shape every private link
// has. The database keeps only its SHA-256 (invoices.link_token_hash), set by invoice_issue_link with the service role; invoice_view
// hashes what the page passes the same way. One invoice has one token, so "Send again" and "Copy link" give the link the customer already
// has, and an earlier message's link keeps working until an owner makes a new link. The token is the link's only check, so it is never
// logged and stored copies mask it ([invoice link], EN14).
import "server-only";
import { appUrl } from "@/lib/app-url";
import { issueInvoiceToken, keyedToken } from "@/lib/link-key";
import type { ScopedDb } from "@/lib/sync/scoped-db";

/** The invoice's token under its key (null: linked before SEC-1). Throws LINK_SECRET_MISSING without a usable secret. */
export const invoiceToken = (clientId: number, invoiceId: number, key: string | null, secret = process.env.LINK_TOKEN_SECRET): string =>
  keyedToken("i", clientId, invoiceId, key, secret);

/** The invoice's absolute link, its hash made the invoice's own (an invoice of this client, not void). Throws on a database refusal, and
 *  LINK_EXPIRED for a link closed more than 30 days ago (only "Make a new link" opens it again). */
export async function issueInvoiceLink(db: ScopedDb, clientId: number, invoiceId: number): Promise<string> {
  return appUrl(`/i/${await issueInvoiceToken(db, "i", clientId, invoiceId)}`);
}
