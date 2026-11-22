// Task SEC-1 (M1): the customer links of invoices (/i/), estimates (/e/) and appointments (/b/reschedule/, /b/cancel/, /b/pay/). A link
// is the server's HMAC-SHA256, under LINK_TOKEN_SECRET, of its kind, the record's ids and the record's own random key, which only the
// database holds (public.link_key, made on the record's first link). So a leaked secret alone opens nothing, the database alone makes no
// link, and one record keeps one link: Send again, Copy link and every reminder give the link the customer already has. A record linked
// before SEC-1 has no key (null): its link is the HMAC of the ids alone, as before, so the links already sent keep working. "Make a new
// link" gives the record a new key (invoice_link_renew). The database keeps only each link's SHA-256; the token is never logged.
import "server-only";
import { createHmac } from "node:crypto";
import { tokenHash } from "@/lib/proposals/token";
import type { ScopedDb } from "@/lib/sync/scoped-db";

const SECRET_MIN_BYTES = 32;

/** The link's token, 43 base64url characters. `label` is its kind ("i", "e", "b", "bpay"). Throws LINK_SECRET_MISSING without a secret. */
export function keyedToken(label: string, clientId: number, recordId: number, key: string | null, secret = process.env.LINK_TOKEN_SECRET): string {
  if (secret === undefined || Buffer.byteLength(secret, "utf8") < SECRET_MIN_BYTES) throw new Error("LINK_SECRET_MISSING");
  const ids = `${label}.${clientId}.${recordId}`;
  return createHmac("sha256", secret).update(key === null ? ids : `${ids}.${key}`).digest("base64url");
}

/** The record's key (64 hex characters), made on its first link; null for a record linked before SEC-1. Throws LINK_KEY with the code. */
export async function linkKey(db: ScopedDb, kind: "invoice" | "appointment", recordId: number): Promise<string | null> {
  const { data, error } = await db.rpc("link_key", { p_kind: kind, p_id: recordId });
  if (error) throw Object.assign(new Error("LINK_KEY"), { code: error.code });
  return typeof data === "string" ? data : null;
}

/**
 * An invoice's ("i") or estimate's ("e") token, its hash stored with the key it was made with (SEC-1 fix round 1). The database refuses a
 * key that changed since it was read (40001, M2: a new link came between): once more with the new key. A closed link (paid, voided,
 * accepted, declined or expired more than 30 days ago) is never issued again (PY004, I1): LINK_EXPIRED, and only "Make a new link" opens
 * it. Any other refusal throws INVOICE_LINK or ESTIMATE_LINK with its code.
 */
export async function issueInvoiceToken(db: ScopedDb, label: "i" | "e", clientId: number, invoiceId: number): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const key = await linkKey(db, "invoice", invoiceId);
    const token = keyedToken(label, clientId, invoiceId, key);
    const args = { p_invoice_id: invoiceId, p_token_hash: tokenHash(token), p_key: key as string }; // null: a record linked before SEC-1
    const { error } = await (label === "i" ? db.rpc("invoice_issue_link", args) : db.rpc("estimate_issue_link", args));
    if (!error) return token;
    if (error.code === "40001" && attempt === 0) continue;
    if (error.code === "PY004") throw new Error("LINK_EXPIRED");
    throw Object.assign(new Error(label === "i" ? "INVOICE_LINK" : "ESTIMATE_LINK"), { code: error.code });
  }
}
