// The client's own Resend account (engine Task 58): every call with the client's own key (Vault, read per call), Resend's errors by name,
// one throttle per account, and the email sender. Facts: task-58-verify.md. A failure is a ProviderError with a code; Resend's own words,
// the addresses and the key never go into an error or a log (carry 3).
import "server-only";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { providerFetch } from "@/lib/connectors/http";
import { testBase } from "@/lib/connectors/test-override";
import { checkEmailParts } from "@/lib/connectors/google/gmail";
import { createThrottle, type Throttle } from "@/lib/ghl/throttle";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import type { EmailSender } from "../email";
import { replyAddress } from "./reply-address";
import { replyDomainOf } from "./spec";

const RESEND = "https://api.resend.com";
// The API's address: RESEND_BASE_URL in tests (a mock; it carries no credential), else Resend's. Read at call time.
export const resendUrl = (path: string) => `${testBase("RESEND_BASE_URL") || RESEND}${path}`; // refused in production (Task 89)

// Resend's errors by their name, not the status alone (rows 5, 22, 42). 429 has three kinds: slow down (retry-after), and the Free plan's
// daily quota (resets at midnight UTC) and the monthly quota, which wait for the day or the month. A key used again with another body
// means an earlier try may have gone (never sent again); one still in flight is refused without sending (try again later). 403
// validation_error is a From domain Resend no longer has verified. A key that can only send (401 restricted_api_key) or is turned off (403
// restricted_api_key, suspended_api_key) has its own code (EN137); both stay auth. RESEND_KEY_REUSED is unknown whatever its 409 (errors.ts
// LOST_CODES, review M1). Anything else is RESEND_HTTP_<status> (providerFetch).
export function resendError(status: number, body: unknown): string | null {
  const name = typeof body === "object" && body !== null ? (body as { name?: unknown }).name : undefined;
  if (status === 401 && name === "restricted_api_key") return "RESEND_SEND_ONLY_KEY";
  if (status === 403 && (name === "restricted_api_key" || name === "suspended_api_key")) return "RESEND_KEY_OFF";
  if (status === 429) return name === "daily_quota_exceeded" ? "RESEND_DAILY_QUOTA" : name === "monthly_quota_exceeded" ? "RESEND_MONTHLY_QUOTA" : "RESEND_RATE_LIMIT";
  if (status === 409 && name === "invalid_idempotent_request") return "RESEND_KEY_REUSED";
  if (status === 409 && name === "concurrent_idempotent_requests") return "RESEND_IN_FLIGHT";
  if (status === 403 && name === "validation_error") return "RESEND_DOMAIN_NOT_VERIFIED";
  return null;
}

// ponytail: 10 requests a second per Resend team (row 40), one window per client's account per server instance; N instances can each
// use the full rate, and Resend's own 429 then climbs the engine's ladder. Share the window through the database if instances multiply.
const THROTTLES = new Map<number, Throttle>();
const throttleFor = (clientId: number) => {
  let throttle = THROTTLES.get(clientId);
  if (!throttle) THROTTLES.set(clientId, (throttle = createThrottle({ max: 10, windowMs: 1_000 })));
  return throttle;
};

/**
 * One call to Resend with `key` for the client: JSON in and out. Failures are ProviderErrors by Resend's error name (resendError); the
 * key goes in the Authorization header only. `status` and `body` of a refusal stay readable for the connect action's words (keyWords).
 */
export async function resendCall<T>(
  clientId: number,
  key: string,
  path: string,
  init: { method: "GET" | "POST" | "PATCH"; body?: unknown; idempotencyKey?: string } = { method: "GET" },
): Promise<T> {
  await throttleFor(clientId).take();
  const response = await providerFetch(
    "resend",
    resendUrl(path),
    {
      method: init.method,
      headers: {
        authorization: `Bearer ${key}`,
        accept: "application/json",
        ...(init.body !== undefined && { "content-type": "application/json" }),
        ...(init.idempotencyKey && { "idempotency-key": init.idempotencyKey }),
      },
      ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
    },
    { mapError: resendError },
  );
  const answer = (await response.json().catch(() => null)) as T | null;
  if (answer === null || typeof answer !== "object") throw new ProviderError("RESEND_ANSWER_INVALID", response.status, true, null);
  return answer;
}

/**
 * The client's connection and its key, read for this call only. Not connected (or no key): RESEND_NOT_CONNECTED, auth, nothing sent.
 * Task R6d-3: `receiving` once the reply subdomain's MX record was found (connections.scopes holds "receiving", written by Connect and
 * Check again: what the connection is used for, as Google's scopes say for Google). R6d-3c (C253): `replyDomains`, the reply domains it used
 * before the current one (connections.reply_domains).
 */
export async function resendKey(db: ScopedDb, opts: { connected?: boolean } = {}): Promise<{ key: string; from: string; status: string; receiving: boolean; replyDomains: string[] }> {
  const { data, error } = await db.select("connections", "status, account_ref, vault_secret_name, scopes, reply_domains").eq("provider", "resend").maybeSingle();
  if (error) throw notReached(new DbError("read the Resend connection", error.code));
  const connection = data as { status: string; account_ref: string | null; vault_secret_name: string | null; scopes: string[] | null; reply_domains: string[] | null } | null;
  const off = new ProviderError("RESEND_NOT_CONNECTED", 401, false, null);
  if (!connection?.vault_secret_name || !connection.account_ref || ((opts.connected ?? true) && connection.status !== "connected")) throw off;
  const secret = await db.rpc("connection_secret_read", { p_name: connection.vault_secret_name });
  if (secret.error) throw notReached(new DbError("read the Resend key", secret.error.code));
  if (!secret.data) throw off;
  return { key: secret.data, from: connection.account_ref, status: connection.status, receiving: connection.scopes?.includes("receiving") ?? false, replyDomains: connection.reply_domains ?? [] };
}

// Task R6d-3: the Reply-To of the client's email when its replies are read: the reply address of the contact it goes to, so a reply lands in
// that contact's Conversations thread even from another address (inbound.ts). EN477 M7: only for mail the caller sends to a named contact
// (`contactId`: a workflow's email step, a message from Conversations), never found by the To address, so an alert to an owner who is also
// a contact keeps replies to From; and only when the caller gave none (an owner's own Reply-To, Task 81, stays).
const contactReplyTo = (clientId: number, from: string, contactId: number) =>
  replyAddress(clientId, contactId, replyDomainOf(from.slice(from.lastIndexOf("@") + 1))) ?? undefined;

// The From header Resend takes: "Name <address>" (row 20), the name quoted with \ and " escaped; Resend encodes a name that is not ASCII.
const fromField = (address: string, name: string | undefined) => (name === undefined ? address : `"${name.replace(/[\\"]/g, "\\$&")}" <${address}>`);

/**
 * The sender for the client of `db`: its connected Resend account and verified domain; From is the address saved at connect, on that
 * domain (the from-name beside it, Task 81). The step's idempotency key goes in the Idempotency-Key header (row 22: kept 24 hours), so a
 * retry of one step sends once. Plain text, as Gmail's; List-Unsubscribe and its one-click pair as headers on marketing mail (row 21).
 */
export function resendSender(db: ScopedDb): EmailSender {
  return {
    async send({ clientId, to, subject, body, headers, fromName, replyTo: given, idempotencyKey, cc, bcc, contactId }) {
      const { key, from, receiving } = await resendKey(db);
      const replyTo = given ?? (receiving && contactId !== undefined ? contactReplyTo(clientId, from, contactId) : undefined);
      let extra: [string, string][];
      try {
        extra = checkEmailParts({ from, to, subject, headers, fromName, replyTo, cc, bcc });
      } catch {
        throw new ProviderError("RESEND_BAD_MESSAGE", 400, false, null);
      }
      const message = {
        from: fromField(from, fromName),
        to: [to],
        ...(cc?.length && { cc }),
        ...(bcc?.length && { bcc }),
        subject,
        text: body,
        ...(replyTo !== undefined && { reply_to: replyTo }),
        ...(extra.length > 0 && { headers: Object.fromEntries(extra) }),
      };
      const answer = await resendCall<{ id?: unknown }>(clientId, key, "/emails", { method: "POST", body: message, idempotencyKey }).catch(asHold);
      if (typeof answer.id !== "string" || !answer.id) throw new ProviderError("RESEND_ANSWER_INVALID", 200, true, null);
      return { providerId: answer.id };
    },
  };
}

// A refused request that did nothing is safe to repeat: one still in flight under the same key (409) is "not reached", so the ladder tries
// again with the same key; a key reused with another body is final (permanent, never sent again).
function asHold(error: unknown): never {
  if (error instanceof ProviderError && error.code === "RESEND_IN_FLIGHT") throw new ProviderError(error.code, null, false, error.retryAfterMs);
  throw error;
}

// A database error before anything left: a code on the ladder, not reached (a send step's thrown error is otherwise "unknown").
function notReached(error: DbError): ProviderError {
  return new ProviderError(error.code && /^[0-9A-Z]{5}$/.test(error.code) ? `DB_${error.code}` : "UNEXPECTED", null, false, null);
}
