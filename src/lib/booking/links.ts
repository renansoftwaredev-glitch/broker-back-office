// Task R5b-3: an appointment's change links (/b/reschedule/<token>, /b/cancel/<token>) and the link {{business.booking_link}} points to.
// The change token is the invoice link's pattern (invoice-link.ts): the server's HMAC-SHA256 of the appointment's ids under LINK_TOKEN_SECRET,
// 43 base64url characters, so the booking page and every message give one link per appointment; the database keeps its SHA-256 only
// (booking_change_issue, service role). The token is the link's only check: never logged, and stored copies mask it (redact).
import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { appUrl } from "@/lib/app-url";
import { tokenHash } from "@/lib/proposals/token";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { changePaths } from "./words";

const SECRET_MIN_BYTES = 32;

/** The appointment's change token. Throws LINK_SECRET_MISSING without a usable secret. */
export function changeToken(clientId: number, appointmentId: number, secret = process.env.LINK_TOKEN_SECRET): string {
  if (secret === undefined || Buffer.byteLength(secret, "utf8") < SECRET_MIN_BYTES) throw new Error("LINK_SECRET_MISSING");
  return createHmac("sha256", secret).update(`b.${clientId}.${appointmentId}`).digest("base64url");
}

/** The appointment's change token, its hash made the appointment's own. Throws on a database refusal (CHANGE_LINK). */
export async function issueChangeToken(db: ScopedDb, clientId: number, appointmentId: number): Promise<string> {
  const token = changeToken(clientId, appointmentId);
  const { error } = await db.rpc("booking_change_issue", { p_appointment_id: appointmentId, p_hash: tokenHash(token) });
  if (error) throw Object.assign(new Error("CHANGE_LINK"), { code: error.code });
  return token;
}

/** The absolute reschedule and cancel links of an appointment (EF14). */
export async function changeLinks(db: ScopedDb, clientId: number, appointmentId: number): Promise<{ reschedule: string; cancel: string }> {
  const paths = changePaths(await issueChangeToken(db, clientId, appointmentId));
  return { reschedule: appUrl(paths.reschedule), cancel: appUrl(paths.cancel) };
}

/** The event's UID in a calendar file: the same for every file of the appointment (a moved one replaces the first), never its token. */
export function eventUid(token: string): string {
  let host = "booking.invalid"; // never throws: a booking already made must still get its answer
  try {
    host = new URL(appUrl("/")).host;
  } catch {}
  return `${createHash("sha256").update(`uid|${token}`, "utf8").digest("hex").slice(0, 32)}@${host}`;
}

/** {{business.booking_link}}: the client's default booking page (client_booking_path's "/b/<client>/<calendar>") on the app's address, else
 *  the booking link saved in its sending rules (clients.booking_url), as before. */
export const bookingLink = (path: string | null | undefined, saved: string | null): string | null => (path ? appUrl(path) : saved);

// ---------------------------------------------------------------- the pay page (/b/pay/<token>, Task R5d-1)

// "<base64url of client.appointment>.<HMAC>" under LINK_TOKEN_SECRET with its own label (never a change token): the page reads the booking's
// ids from it and the database's booking_pay_view decides the rest. A booking has one pay link, so a message and the page give the same one.
const PAY_TOKEN = /^([A-Za-z0-9_-]{1,40})\.([A-Za-z0-9_-]{43})$/;
const payTag = (secret: string, body: string) => createHmac("sha256", secret).update(`bpay.${body}`).digest("base64url");
const usable = (secret: string | undefined): secret is string => secret !== undefined && Buffer.byteLength(secret, "utf8") >= SECRET_MIN_BYTES;

/** The booking's pay token. Throws LINK_SECRET_MISSING without a usable secret. */
export function payToken(clientId: number, appointmentId: number, secret = process.env.LINK_TOKEN_SECRET): string {
  if (!usable(secret)) throw new Error("LINK_SECRET_MISSING");
  const body = Buffer.from(`${clientId}.${appointmentId}`).toString("base64url");
  return `${body}.${payTag(secret, body)}`;
}

/** The token's client and booking, or null for anything else (a changed token, another secret, no secret). */
export function readPayToken(token: string): { clientId: number; appointmentId: number } | null {
  const secret = process.env.LINK_TOKEN_SECRET;
  const match = PAY_TOKEN.exec(token);
  if (!usable(secret) || !match) return null;
  const [, body, given] = match as unknown as [string, string, string];
  const expected = Buffer.from(payTag(secret, body));
  if (expected.length !== Buffer.byteLength(given) || !timingSafeEqual(expected, Buffer.from(given))) return null;
  const ids = /^([1-9]\d{0,15})\.([1-9]\d{0,15})$/.exec(Buffer.from(body, "base64url").toString("utf8"));
  return ids ? { clientId: Number(ids[1]), appointmentId: Number(ids[2]) } : null;
}

/** The booking's pay page, on the app's address. */
export const payLink = (clientId: number, appointmentId: number) => appUrl(`/b/pay/${payToken(clientId, appointmentId)}`);
