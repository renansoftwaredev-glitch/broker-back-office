// The reply address on the client's reply subdomain (Task R6d-3): "r-<contact id in base 36>-<tag>@reply.<domain>", the tag the first 80
// bits (hex) of an HMAC-SHA256 over "reply.<client id>.<contact id>" with LINK_TOKEN_SECRET (32 bytes or more, the app's link secret; read
// when called). The Resend sender puts it in Reply-To (client.ts); a reply that comes from an address no contact has is matched by it
// (inbound.ts). Lower case only, so a mail server that changes the case changes nothing; at most 37 characters before the @ (RFC 5321: 64).
// It names a contact, never an address, and only for its own client: another client's or a changed tag reads as nobody.
import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

const SECRET_MIN_BYTES = 32;
const LOCAL = /^r-([0-9a-z]{1,11})-([0-9a-f]{20})$/;

const usable = (secret: string | undefined) => (secret !== undefined && Buffer.byteLength(secret, "utf8") >= SECRET_MIN_BYTES ? secret : null);
const tag = (secret: string, clientId: number, contactId: number) => createHmac("sha256", secret).update(`reply.${clientId}.${contactId}`).digest("hex").slice(0, 20);

/** The contact's reply address for the client; null without a usable secret. */
export function replyAddress(clientId: number, contactId: number, replyDomain: string, secret = process.env.LINK_TOKEN_SECRET): string | null {
  const key = usable(secret);
  if (!key || !Number.isSafeInteger(contactId) || contactId <= 0) return null;
  return `r-${contactId.toString(36)}-${tag(key, clientId, contactId)}@${replyDomain}`;
}

/** Task R6d-3 (EN478 R1): whether `address` is shaped like a reply address on `replyDomain` (r-<id>-<20 hex>), whoever's tag it holds. */
export function replyShaped(address: string, replyDomain: string): boolean {
  const at = address.lastIndexOf("@");
  return at >= 0 && address.slice(at + 1).toLowerCase() === replyDomain.toLowerCase() && LOCAL.test(address.slice(0, at).toLowerCase());
}

/** The contact a reply address on `replyDomain` names for the client (its tag checked in constant time); null for anything else. */
export function replyContactOf(address: string, clientId: number, replyDomain: string, secret = process.env.LINK_TOKEN_SECRET): number | null {
  const key = usable(secret);
  const at = address.lastIndexOf("@");
  if (!key || at < 0 || address.slice(at + 1).toLowerCase() !== replyDomain.toLowerCase()) return null;
  const match = LOCAL.exec(address.slice(0, at).toLowerCase());
  if (!match) return null;
  const contactId = Number.parseInt(match[1]!, 36);
  if (!Number.isSafeInteger(contactId) || contactId <= 0) return null;
  const expected = Buffer.from(tag(key, clientId, contactId));
  const given = Buffer.from(match[2]!);
  return expected.length === given.length && timingSafeEqual(expected, given) ? contactId : null;
}
