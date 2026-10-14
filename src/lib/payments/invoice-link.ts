// The customer's invoice link, /i/<token> (engine Task 34a). The server makes the token, never a member (EN153/EN154): an HMAC-SHA256 of
// the invoice's ids under LINK_TOKEN_SECRET, 43 base64url characters, the shape every private link has. The database keeps only its
// SHA-256 (invoices.link_token_hash), set by invoice_issue_token with the service role; invoice_view hashes what the page passes the same
// way. One invoice has one token, so "Send again" and "Copy link" give the link the customer already has, and an earlier message's link
// keeps working. The token is the link's only check, so it is never logged and stored copies mask it ([invoice link], EN14).
import "server-only";
import { createHmac } from "node:crypto";
import { appUrl } from "@/lib/app-url";
import { tokenHash } from "@/lib/proposals/token";
import type { ScopedDb } from "@/lib/sync/scoped-db";

const SECRET_MIN_BYTES = 32;

/** The invoice's token. Throws LINK_SECRET_MISSING without a usable secret. */
export function invoiceToken(clientId: number, invoiceId: number, secret = process.env.LINK_TOKEN_SECRET): string {
  if (secret === undefined || Buffer.byteLength(secret, "utf8") < SECRET_MIN_BYTES) throw new Error("LINK_SECRET_MISSING");
  return createHmac("sha256", secret).update(`i.${clientId}.${invoiceId}`).digest("base64url");
}

/** The invoice's absolute link, its hash made the invoice's own (an invoice of this client, not void). Throws on a database refusal. */
export async function issueInvoiceLink(db: ScopedDb, clientId: number, invoiceId: number): Promise<string> {
  const token = invoiceToken(clientId, invoiceId);
  const { error } = await db.rpc("invoice_issue_token", { p_invoice_id: invoiceId, p_token_hash: tokenHash(token) });
  if (error) throw Object.assign(new Error("INVOICE_LINK"), { code: error.code });
  return appUrl(`/i/${token}`);
}
