// Calls to Twilio's REST API with the client's own Account SID and Auth Token as HTTP Basic auth (task-27-verify.md row 16), through the
// one provider door (providerFetch: a code and a status, never a URL, a header or a body). TWILIO_BASE_URL, read at call time, replaces
// Twilio's three hosts for tests (the mock); it carries no credentials and is unset in production. The Auth Token is read from Vault for
// one call and never returned, logged or put into an error.
import "server-only";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { providerFetch } from "@/lib/connectors/http";
import { testBase } from "@/lib/connectors/test-override";
import type { ScopedDb } from "@/lib/sync/scoped-db";

export type TwilioAuth = { accountSid: string; authToken: string };

const HOSTS = { api: "https://api.twilio.com", messaging: "https://messaging.twilio.com", pricing: "https://pricing.twilio.com", trusthub: "https://trusthub.twilio.com", intelligence: "https://intelligence.twilio.com" } as const; // intelligence: call transcripts (R4b-3)

export function twilioUrl(host: keyof typeof HOSTS, path: string): string {
  const base = testBase("TWILIO_BASE_URL"); // refused in production (Task 89)
  return `${base || HOSTS[host]}${path}`;
}

/** Twilio's own error code from its error body ({code, message, more_info, status}) as TWILIO_<code>; else the status (TWILIO_HTTP_<n>). */
export function twilioError(status: number, body: unknown): string | null {
  const code = typeof body === "object" && body !== null ? (body as { code?: unknown }).code : undefined;
  return typeof code === "number" && Number.isInteger(code) && code > 0 ? `TWILIO_${code}` : null;
}

// Answers that mean Twilio will not act for this account until its owner fixes something there (EN111: a wrong or changed token
// 20003, "Account not active" 20005 whatever its cause, an account suspended after it queued a text 30002; EN112: no approved business
// profile 21608). To the engine they are auth: the connection is marked and the step waits for Connect or Check again, never failed.
const INACTIVE = new Set(["TWILIO_HTTP_401", "TWILIO_20003", "TWILIO_20005", "TWILIO_30002"]);
export const inactiveCode = (code: string): string | null => (INACTIVE.has(code) ? "TWILIO_ACCOUNT_INACTIVE" : code === "TWILIO_21608" ? code : null);

/** A failure as the engine must read it: a "not active" answer becomes the hold code with status 401 (auth), anything else as it is. */
export function asHold(error: unknown): unknown {
  if (!(error instanceof ProviderError)) return error;
  const held = inactiveCode(error.code);
  return held ? new ProviderError(held, 401, error.reached, null) : error;
}

type Call = { method?: "GET" | "POST" | "DELETE"; form?: Record<string, string>; query?: Record<string, string>; deadline?: number };

/** One call to Twilio for this account; its JSON answer (a DELETE: {}, Twilio answers 204 with no body). Throws ProviderError
 *  (TWILIO_<code>, TWILIO_HTTP_<n>, TWILIO_TIMEOUT …). */
export async function twilioCall<T>(auth: TwilioAuth, host: keyof typeof HOSTS, path: string, { method = "GET", form, query, deadline }: Call = {}): Promise<T> {
  const url = twilioUrl(host, path) + (query ? `?${new URLSearchParams(query)}` : "");
  const headers: Record<string, string> = {
    authorization: `Basic ${Buffer.from(`${auth.accountSid}:${auth.authToken}`).toString("base64")}`,
    accept: "application/json",
  };
  if (form) headers["content-type"] = "application/x-www-form-urlencoded";
  const response = await providerFetch("twilio", url, { method, headers, ...(form && { body: new URLSearchParams(form).toString() }) }, { mapError: twilioError, deadline });
  if (method === "DELETE") {
    await response.body?.cancel();
    return {} as T;
  }
  const answer = (await response.json().catch(() => null)) as T | null;
  if (answer === null || typeof answer !== "object") throw new ProviderError("TWILIO_ANSWER_INVALID", response.status, true, null);
  return answer;
}

/** The client's stored account, Messaging Service and Auth Token (from Vault, for this call only). Not connected: TWILIO_NOT_CONNECTED
 *  (401, nothing sent: the step waits for the owner). A database failure before anything is sent is not reached either. */
// `shared` (F2-O, EN964): the service is an existing registered one the client shares with another app (GoHighLevel), never changed here.
export async function twilioCredentials(db: ScopedDb, opts: { connected?: boolean } = {}): Promise<{ auth: TwilioAuth; serviceSid: string | null; shared: boolean }> {
  const [connection, settings] = await Promise.all([
    db.select("connections", "status, vault_secret_name").eq("provider", "twilio").maybeSingle(),
    db.select("messaging_settings", "twilio_account_sid, messaging_service_sid, twilio_service_shared").maybeSingle(),
  ]);
  for (const result of [connection, settings]) if (result.error) throw notReached(new DbError("read the Twilio connection", result.error.code));
  const row = connection.data as { status: string; vault_secret_name: string | null } | null;
  const ids = settings.data as { twilio_account_sid: string | null; messaging_service_sid: string | null; twilio_service_shared: boolean } | null;
  const needsConnected = opts.connected ?? true;
  if (!row?.vault_secret_name || !ids?.twilio_account_sid || (needsConnected && row.status !== "connected")) {
    throw new ProviderError("TWILIO_NOT_CONNECTED", 401, false, null);
  }
  const secret = await db.rpc("connection_secret_read", { p_name: row.vault_secret_name });
  if (secret.error) throw notReached(new DbError("read the Twilio token", secret.error.code));
  if (!secret.data) throw new ProviderError("TWILIO_NOT_CONNECTED", 401, false, null);
  return { auth: { accountSid: ids.twilio_account_sid, authToken: secret.data }, serviceSid: ids.messaging_service_sid, shared: ids.twilio_service_shared === true };
}

// A database error before anything left: a code on the ladder, not reached (gmail.ts's rule).
export function notReached(error: unknown): unknown {
  if (!(error instanceof DbError)) return error;
  return new ProviderError(error.code && /^[0-9A-Z]{5}$/.test(error.code) ? `DB_${error.code}` : "UNEXPECTED", null, false, null);
}
