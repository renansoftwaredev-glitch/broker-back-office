// The client's own Calendly account (engine Task 48; facts in ./spec.ts): who the token belongs to, and our one webhook subscription.
// Every call goes to Calendly's API host (or the test mock, CALENDLY_BASE_URL) with the client's token as a bearer; a URI Calendly
// answers with is never called as it is: only its uuid is put after our own host, so a token can never be sent anywhere else. No token,
// signing key or invitee detail goes into an error or a log (providerFetch throws codes only).
import "server-only";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { appUrl } from "@/lib/app-url";
import { providerFetch } from "@/lib/connectors/http";
import { testBase } from "@/lib/connectors/test-override";
import type { PollSpec } from "@/lib/automation/polls";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { CALENDLY_EVENTS } from "./spec";

const base = () => testBase("CALENDLY_BASE_URL") ?? "https://api.calendly.com";
const API_URI = /^https:\/\/api\.calendly\.com\/(users|organizations|webhook_subscriptions)\/([A-Za-z0-9-]{1,64})$/;

/** The uuid of one of Calendly's own URIs of `kind`, or null for anything else. */
export function calendlyUuid(uri: unknown, kind: "users" | "organizations" | "webhook_subscriptions"): string | null {
  const match = typeof uri === "string" ? API_URI.exec(uri) : null;
  return match && match[1] === kind ? match[2]! : null;
}

const headers = (token: string, json = false) => ({ authorization: `Bearer ${token}`, accept: "application/json", ...(json && { "content-type": "application/json" }) });
const resource = async (response: Response): Promise<Record<string, unknown>> => {
  const body = (await response.json().catch(() => null)) as { resource?: unknown } | null;
  return typeof body?.resource === "object" && body.resource !== null ? (body.resource as Record<string, unknown>) : {};
};

export type CalendlyMe = { user: string; organization: string };

/** Who the token belongs to (GET /users/me). Throws CALENDLY_HTTP_401 for a token Calendly does not take. */
export async function calendlyMe(token: string): Promise<CalendlyMe> {
  const me = await resource(await providerFetch("calendly", `${base()}/users/me`, { method: "GET", headers: headers(token) }));
  if (!calendlyUuid(me.uri, "users") || !calendlyUuid(me.current_organization, "organizations")) throw new ProviderError("CALENDLY_ANSWER_INVALID", null, true, null);
  return { user: me.uri as string, organization: me.current_organization as string };
}

const create = (token: string, me: CalendlyMe, url: string, signingKey: string) =>
  providerFetch("calendly", `${base()}/webhook_subscriptions`, {
    method: "POST",
    headers: headers(token, true),
    body: JSON.stringify({ url, events: CALENDLY_EVENTS, organization: me.organization, user: me.user, scope: "user", signing_key: signingKey }),
  });

/**
 * Adds our webhook for the token's own bookings (scope "user": any member's token may, an owner's too) with our signing key, and returns
 * its URI. A 409 means one with this address is there already (its signing key is not ours to know): it is deleted and made again, once.
 */
export async function addCalendlyWebhook(token: string, me: CalendlyMe, url: string, signingKey: string): Promise<string> {
  let response: Response;
  try {
    response = await create(token, me, url, signingKey);
  } catch (error) {
    if (!(error instanceof ProviderError) || error.status !== 409) throw error;
    const query = new URLSearchParams({ organization: me.organization, user: me.user, scope: "user", count: "100" });
    const list = await providerFetch("calendly", `${base()}/webhook_subscriptions?${query}`, { method: "GET", headers: headers(token) });
    const found = ((await list.json().catch(() => null)) as { collection?: { uri?: unknown; callback_url?: unknown }[] } | null)?.collection ?? [];
    const same = Array.isArray(found) ? found.find((w) => w?.callback_url === url) : undefined;
    if (!same) throw error;
    await removeCalendlyWebhook(token, same.uri);
    response = await create(token, me, url, signingKey);
  }
  const made = await resource(response);
  if (!calendlyUuid(made.uri, "webhook_subscriptions")) throw new ProviderError("CALENDLY_ANSWER_INVALID", null, true, null);
  return made.uri as string;
}

/** Deletes our webhook. One that is gone already (404) or a URI that is not Calendly's own is nothing to do. */
export async function removeCalendlyWebhook(token: string, uri: unknown): Promise<void> {
  const uuid = calendlyUuid(uri, "webhook_subscriptions");
  if (!uuid) return;
  try {
    await providerFetch("calendly", `${base()}/webhook_subscriptions/${uuid}`, { method: "DELETE", headers: headers(token) });
  } catch (error) {
    if (!(error instanceof ProviderError) || error.status !== 404) throw error;
  }
}

/** The address our webhook posts to for this connection's hook key (fix round 1, I1). Throws when APP_URL is not set. */
export const calendlyHookUrl = (hookKey: string) => appUrl(`/api/hooks/calendly/${hookKey}`);

// ---------------------------------------------------------------- what Vault keeps

/** The connection's Vault secret: the token, our signing key and our webhook's URI, as JSON. */
export type CalendlySecret = { token: string; signingKey: string; webhook: string | null };
export const calendlySecretName = (clientId: number) => `conn_calendly_${clientId}`;

export function readCalendlySecret(secret: unknown): CalendlySecret | null {
  if (typeof secret !== "string") return null;
  try {
    const value = JSON.parse(secret) as Partial<Record<keyof CalendlySecret, unknown>>;
    if (typeof value.token !== "string" || typeof value.signingKey !== "string") return null;
    return { token: value.token, signingKey: value.signingKey, webhook: typeof value.webhook === "string" ? value.webhook : null };
  } catch {
    return null;
  }
}

/** The client's saved Calendly secret, or null when there is none (never connected, or the row has no secret yet). */
export async function calendlySecret(db: ScopedDb, clientId: number): Promise<CalendlySecret | null> {
  const { data, error } = await db.rpc("connection_secret_read", { p_name: calendlySecretName(clientId) });
  if (error) throw new DbError("read the Calendly token", error.code);
  return readCalendlySecret(data);
}

// ---------------------------------------------------------------- the daily check (fix round 1, I2)

/**
 * Our webhook as Calendly has it now, once a day (with up to an hour's jitter), as Twilio's daily account check: Calendly disables a
 * webhook after 24 hours of failed deliveries and tells no one (webhook-errors page), and an owner can delete it or the token in Calendly.
 * A webhook that is not active or is gone is CALENDLY_WEBHOOK_DISABLED; a token Calendly no longer takes (401, or 403) is CALENDLY_TOKEN_REVOKED. Both
 * are "auth" failures (401), so run.ts marks the connection invalid and the card says what to do. Anything else (Calendly down, a 429)
 * leaves the connection as it is, and the next check is a day later.
 */
export const calendlyWebhookPoll: PollSpec = {
  provider: "calendly",
  everyMs: 24 * 3_600_000,
  jitterMs: 3_600_000,
  async run({ db, connection }) {
    const saved = await calendlySecret(db, connection.client_id);
    const uuid = calendlyUuid(saved?.webhook, "webhook_subscriptions");
    if (!saved || !uuid) throw new ProviderError("CALENDLY_WEBHOOK_DISABLED", 401, false, null);
    let state: unknown;
    try {
      state = (await resource(await providerFetch("calendly", `${base()}/webhook_subscriptions/${uuid}`, { method: "GET", headers: headers(saved.token) }))).state;
    } catch (error) {
      // a token deleted (401) or one that lost its permission (403, re-review N2)
      if (error instanceof ProviderError && (error.status === 401 || error.status === 403)) throw new ProviderError("CALENDLY_TOKEN_REVOKED", 401, true, null);
      if (error instanceof ProviderError && error.status === 404) state = "gone";
      else throw error;
    }
    if (state !== "active") throw new ProviderError("CALENDLY_WEBHOOK_DISABLED", 401, true, null);
    return { cursor: null };
  },
};
