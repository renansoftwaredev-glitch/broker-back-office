// Signed tokens for the public links a message carries (engine Task 21): /u/ unsubscribes from marketing email, /r/ counts a click on
// the review link and goes on to the client's review page, /e/ is an estimate (Task 36). A token is the ids only, never contact data:
// base64url JSON of { c: client, k: contact, m?: message }, a dot, and an HMAC-SHA256 tag over "<kind>.<payload>", so a token of one
// kind never works as another. LINK_TOKEN_SECRET (32 bytes or more) is read when called; without it nothing is signed
// (LINK_SECRET_MISSING) and nothing reads. Every token is a bearer capability: stored copies keep none (redact.ts, EN95).
import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

export type LinkKind = "u" | "r" | "e";
export type LinkIds = { c: number; k: number; m?: number };

const SECRET_MIN_BYTES = 32;
const TOKEN = /^([A-Za-z0-9_-]{1,200})\.([A-Za-z0-9_-]{43})$/;
const id = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function secretOrNull(secret: string | undefined): string | null {
  return secret !== undefined && Buffer.byteLength(secret, "utf8") >= SECRET_MIN_BYTES ? secret : null;
}

// Exactly { c, k } or { c, k, m }, each a positive whole number.
function idsOnly(value: unknown): LinkIds | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { c, k, m, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || !id(c) || !id(k) || (m !== undefined && !id(m))) return null;
  return m === undefined ? { c, k } : { c, k, m };
}

const tag = (secret: string, kind: LinkKind, payload: string) => createHmac("sha256", secret).update(`${kind}.${payload}`).digest("base64url");

/** A token for these ids. Throws LINK_SECRET_MISSING without a usable secret, and refuses anything but ids. */
export function linkToken(kind: LinkKind, payload: LinkIds, secret = process.env.LINK_TOKEN_SECRET): string {
  const key = secretOrNull(secret);
  if (!key) throw new Error("LINK_SECRET_MISSING");
  const ids = idsOnly(payload);
  if (!ids) throw new Error("not link ids");
  const body = Buffer.from(JSON.stringify(ids)).toString("base64url");
  return `${body}.${tag(key, kind, body)}`;
}

/** The ids of a token of this kind signed with LINK_TOKEN_SECRET; null for anything else (a wrong kind, tag or secret, no secret). */
export function readLinkToken(token: string, kind: LinkKind): LinkIds | null {
  const key = secretOrNull(process.env.LINK_TOKEN_SECRET);
  const match = TOKEN.exec(token);
  if (!key || !match) return null;
  const [, body, given] = match as unknown as [string, string, string];
  const expected = Buffer.from(tag(key, kind, body));
  const actual = Buffer.from(given);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    return idsOnly(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
  } catch {
    return null;
  }
}
