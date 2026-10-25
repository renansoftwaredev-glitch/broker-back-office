// Task R5b-3: an appointment's change links (/b/reschedule/<token>, /b/cancel/<token>) and the link {{business.booking_link}} points to.
// The change token is the invoice link's pattern (invoice-link.ts): the server's HMAC-SHA256 of the appointment's ids under LINK_TOKEN_SECRET,
// 43 base64url characters, so the booking page and every message give one link per appointment; the database keeps its SHA-256 only
// (booking_change_issue, service role). The token is the link's only check: never logged, and stored copies mask it (redact).
import "server-only";
import { createHash, createHmac } from "node:crypto";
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
