// What Resend reports about the client's emails (engine Task 58, EN139, EN140): its webhook, signed the Svix way (Standard Webhooks under
// Svix's header names, task-58-verify.md rows 32-37) with the signing secret Resend gave when the webhook was made (Vault,
// conn_hook_<endpoint id>). The signature is checked on the raw body before anything is read or written; then resend_event applies the
// event in one transaction, once per svix-id (Resend retries, row 31). Task R6d-3: an email.received (a reply to the client's reply
// subdomain) goes to inbound.ts instead, once per email.
import "server-only";
import { DbError } from "@/lib/automation/errors";
import { verifyStandardWebhook } from "@/lib/automation/webhooks";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { receiveResendInbound } from "./inbound";

// 64 KB [A]: an email event is a few hundred bytes (rows 27-29).
export const MAX_EVENT_BYTES = 65_536;

/** The raw body, read before anything parses it and cut off past `max` (a sender that sends no length cannot make it read more); null when longer. */
export async function readEvent(request: Request, max = MAX_EVENT_BYTES): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new TextDecoder().decode(Buffer.concat(chunks));
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max = 320) => (typeof value === "string" && value.length >= 1 && value.length <= max ? value : null);

/**
 * One delivery of the client's webhook: 401 for a signature that does not verify with this endpoint's own secret (another client's secret
 * included) or a time more than 5 minutes off [A]; 400 for a body that is not an event; null when the endpoint has no secret (Task 92);
 * else 200, whatever the event did. `nowSec` is the clock (EN140: injectable).
 */
export async function receiveResendEvent(
  db: ScopedDb,
  endpointId: number,
  headers: Headers,
  raw: string,
  nowSec: number,
  // Task 89 (review I2): told whether a signed, timely delivery matched the endpoint's own secret; not called for an unsigned or stale one
  onCheck?: (matched: boolean) => void,
  // Task R6d-3: the endpoint's client (an email.received is read with its key) and a call when a reply was stored (the route kicks the engine)
  inbound?: { clientId: number; onReply?: () => void },
): Promise<200 | 400 | 401 | null> {
  const { data: secret, error } = await db.rpc("connection_secret_read", { p_name: `conn_hook_${endpointId}` });
  if (error) throw new DbError("read the webhook's secret", error.code);
  if (!secret) return null; // no secret: the route answers as for an unknown address (Task 92)
  const verified = verifyStandardWebhook(secret, headers, raw, nowSec);
  if (!verified.ok && verified.code === "BAD_SIGNATURE") onCheck?.(false);
  if (!verified.ok) return 401;
  onCheck?.(true);

  let event: unknown;
  try {
    event = JSON.parse(raw);
  } catch {
    return 400;
  }
  const data = isRecord(event) && isRecord(event.data) ? event.data : null;
  const type = isRecord(event) ? text(event.type, 64) : null;
  const emailId = data ? text(data.email_id, 200) : null;
  if (!type || !emailId || !/^[A-Za-z0-9_-]{1,200}$/.test(verified.id)) return 400;
  if (type === "email.received") {
    if (!inbound || !/^[A-Za-z0-9_-]{1,200}$/.test(emailId)) return 400;
    if ((await receiveResendInbound(db, inbound.clientId, emailId, data!)) === "stored") inbound.onReply?.();
    return 200;
  }
  const to = data && Array.isArray(data.to) ? text(data.to[0]) : null;
  const bounce = data && isRecord(data.bounce) ? text(data.bounce.type, 40) : null;
  const applied = await db.rpc("resend_event", { p_event_id: verified.id, p_type: type, p_email_id: emailId, p_to: to as string, p_bounce_type: bounce as string });
  if (applied.error) throw new DbError("record the Resend event", applied.error.code);
  return 200;
}
