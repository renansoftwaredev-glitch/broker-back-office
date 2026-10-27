import "server-only";
import { z } from "zod";
import { appUrl } from "@/lib/app-url";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { providerFetch } from "@/lib/connectors/http";
import { testBase } from "@/lib/connectors/test-override";
import type { ScopedDb } from "@/lib/sync/scoped-db";

// Google sign-in for a client's own Google account (engine Task 20), as https://developers.google.com/identity/protocols/oauth2/web-server
// describes it (read 2026-10-12; task-20-verify.md rows 4a-4d, 5a, 5b). One OAuth app serves every client; its client id and secret are
// GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, read when a call is made, never when this file loads (EN88; no Google Cloud project is named in
// code). The refresh token lives only in Vault (conn_google_<client id>); an access token lives in memory for one tick. A failure leaves
// as a ProviderError with a code: never a token, a code from Google, the secret or Google's own words (carry 4).

const SIGN_IN = "https://accounts.google.com";
const TOKENS = "https://oauth2.googleapis.com";
export const GOOGLE_CALLBACK_PATH = "/api/oauth/google/callback";

// GOOGLE_BASE_URL (tests and the e2e run only): every Google address on that one host, with Google's own paths after it.
export function googleUrl(origin: string, path: string): string {
  const base = testBase("GOOGLE_BASE_URL"); // refused in production (Task 89)
  return `${base || origin}${path}`;
}

// Task R6c-2 (the tenancy decision; EN426): the outreach mailboxes connect through another OAuth client, the outreach workspace's own Internal
// app (OUTREACH_GOOGLE_CLIENT_ID and OUTREACH_GOOGLE_CLIENT_SECRET), so Trifecta's main app never holds a prospecting mailbox. Same endpoints.
export type GoogleApp = "main" | "outreach";
const clientOf = (app: GoogleApp) =>
  app === "outreach"
    ? { id: process.env.OUTREACH_GOOGLE_CLIENT_ID?.trim(), secret: process.env.OUTREACH_GOOGLE_CLIENT_SECRET?.trim() }
    : { id: process.env.GOOGLE_CLIENT_ID?.trim(), secret: process.env.GOOGLE_CLIENT_SECRET?.trim() };

function credentials(app: GoogleApp = "main"): { id: string; secret: string } {
  const { id, secret } = clientOf(app);
  if (!id || !secret) throw new ProviderError("GOOGLE_NOT_SET_UP", null, false, null);
  return { id, secret };
}

/** Whether this app has that Google OAuth client set (both values); without one, Connect fails closed in words (EN88). */
export const googleConfigured = (app: GoogleApp = "main"): boolean => !!clientOf(app).id && !!clientOf(app).secret;

/** Where Google sends the person back (EF14: APP_URL plus the path; throws APP_URL_MISSING without one). */
export const googleRedirectUri = (): string => appUrl(GOOGLE_CALLBACK_PATH);

/**
 * Google's sign-in and consent page for these scopes. Every connect asks for offline access (a refresh token), the consent screen and the
 * scopes already granted (EN87), so a reconnect gets a fresh refresh token where Google gives one and keeps what was allowed before.
 * `redirectUri`: the owner's own callback, or an invite's (/c/callback/google, Task 69); the code exchange must name the same one.
 */
export function googleAuthUrl(state: string, scopes: string[], redirectUri: string = googleRedirectUri(), app: GoogleApp = "main"): string {
  const { id } = credentials(app);
  const params: Record<string, string> = {
    client_id: id,
    redirect_uri: redirectUri,
    response_type: "code",
    // EN96: "openid email" (not sensitive) so the token answer names the account; gmail.send cannot read it later
    scope: [...scopes, "openid", "email"].join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  };
  // encodeURIComponent, so a space between scopes is %20 as in Google's own examples
  const query = Object.entries(params).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&");
  return `${googleUrl(SIGN_IN, "/o/oauth2/v2/auth")}?${query}`;
}

// The state Google carries back is "<client id>.<state>": the client id only says which client's page to return to when the state is
// refused (the database's answer decides everything else); the 43 characters after the dot are the session-bound, single-use state.
export const stateParam = (clientId: number, state: string): string => `${clientId}.${state}`;
export function parseStateParam(value: string | null | undefined): { clientHint: number | null; state: string | null } {
  const match = /^([1-9][0-9]{0,17})\.([A-Za-z0-9_-]{43})$/.exec(value ?? "");
  return match ? { clientHint: Number(match[1]), state: match[2]! } : { clientHint: null, state: null };
}

// Google's token answer, of which only these fields are read ("ignore any unrecognized fields").
const tokenAnswer = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
  id_token: z.string().optional(),
});

// The Google account's address from the ID token of a token answer (EN96). The answer came straight from Google's token endpoint over
// TLS, so its signature is not checked again (OpenID Connect Core 3.1.3.7); only a verified address counts. Nothing of the token is kept.
function accountEmail(idToken: string | undefined): string | null {
  try {
    const claims = JSON.parse(Buffer.from(idToken?.split(".")[1] ?? "", "base64url").toString("utf8")) as { email?: unknown; email_verified?: unknown };
    return typeof claims.email === "string" && claims.email_verified === true && /^[^\s@]+@[^\s@]+$/.test(claims.email) ? claims.email : null;
  } catch {
    return null;
  }
}

// Google's error codes that are not "try again later": invalid_grant (a revoked or expired refresh token, a used or wrong code) and the
// app's own client being refused.
const tokenErrorCode = (invalidGrant: string) => (_status: number, body: unknown): string | null => {
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : null;
  if (error === "invalid_grant") return invalidGrant;
  if (error === "invalid_client" || error === "unauthorized_client") return "GOOGLE_CLIENT_INVALID";
  // a Google Workspace admin restricted a service the app's scopes use (verify row 5a)
  if (error === "admin_policy_enforced") return "GOOGLE_ADMIN_BLOCKED";
  return null;
};

async function tokenCall(form: Record<string, string>, invalidGrant: string, app: GoogleApp = "main") {
  const { id, secret } = credentials(app);
  const body = new URLSearchParams({ ...form, client_id: id, client_secret: secret });
  const response = await providerFetch(
    "google",
    googleUrl(TOKENS, "/token"),
    { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body },
    { mapError: tokenErrorCode(invalidGrant) },
  );
  const parsed = tokenAnswer.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new ProviderError("GOOGLE_ANSWER_INVALID", null, false, null);
  return parsed.data;
}

/**
 * The callback's exchange of Google's one-time code for the client's refresh token and the scopes Google granted. Google promises a
 * refresh token only "the first time" (verify row 4c), so an answer without one is GOOGLE_NO_REFRESH_TOKEN and nothing is kept (EN87).
 * `email`: the account's verified address from the ID token (EN96), or null; it becomes the From of every Gmail send.
 */
export async function exchangeGoogleCode(
  code: string,
  redirectUri: string,
  app: GoogleApp = "main",
): Promise<{ refreshToken: string; accessToken: string; scopes: string[]; email: string | null }> {
  const answer = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: redirectUri }, "GOOGLE_CODE_INVALID", app);
  if (!answer.refresh_token) throw new ProviderError("GOOGLE_NO_REFRESH_TOKEN", null, true, null);
  // the access token is used once, at once (R6c-2 reads the outreach mailbox with it), and never kept
  return { refreshToken: answer.refresh_token, accessToken: answer.access_token, scopes: (answer.scope ?? "").split(" ").filter(Boolean), email: accountEmail(answer.id_token) };
}

// One access token per tick: the engine gives each step its own ScopedDb for the tick, and nothing keeps the token after that handle is
// gone. A failed exchange is not kept, so the next step asks again.
const tokens = new WeakMap<ScopedDb, Promise<string>>();

/**
 * An access token for the client of `db`: its Google connection's refresh token, read from Vault for this one call, exchanged with Google.
 * A refresh token Google no longer takes (revoked, unused for 6 months, a Testing app's 7 days: verify rows 5a, 5b) is
 * GOOGLE_AUTH_REVOKED with status 401, so the step holds with CONNECTION_INVALID until the owner connects Google again. No connection is
 * GOOGLE_NOT_CONNECTED, the same way, and a Workspace admin's block is GOOGLE_ADMIN_BLOCKED (403). Nothing of the step was sent yet, so
 * every failure here is "not reached".
 */
export function googleAccessToken(db: ScopedDb): Promise<string> {
  let token = tokens.get(db);
  if (!token) {
    token = refreshAccess(db);
    tokens.set(db, token);
    token.catch(() => tokens.delete(db));
  }
  return token;
}

async function refreshAccess(db: ScopedDb): Promise<string> {
  const { data: connection, error } = await db.select("connections", "status, vault_secret_name").eq("provider", "google").maybeSingle();
  if (error) throw new DbError("read the Google connection", error.code);
  const row = connection as { status: string; vault_secret_name: string | null } | null;
  if (row?.status !== "connected" || !row.vault_secret_name) throw new ProviderError("GOOGLE_NOT_CONNECTED", 401, false, null);
  const { data: secret, error: readError } = await db.rpc("connection_secret_read", { p_name: row.vault_secret_name });
  if (readError) throw new DbError("read the Google token", readError.code);
  if (!secret) throw new ProviderError("GOOGLE_NOT_CONNECTED", 401, false, null);
  return accessFromRefresh(secret, "main");
}

/** An access token for a refresh token of that app's client, with refreshAccess's codes (Task R6c-2: an outreach mailbox's token too). */
export async function accessFromRefresh(refreshToken: string, app: GoogleApp): Promise<string> {
  try {
    return (await tokenCall({ grant_type: "refresh_token", refresh_token: refreshToken }, "GOOGLE_AUTH_REVOKED", app)).access_token;
  } catch (failure) {
    if (!(failure instanceof ProviderError)) throw failure;
    if (failure.code === "GOOGLE_AUTH_REVOKED") throw new ProviderError("GOOGLE_AUTH_REVOKED", 401, false, null);
    // the client's admin blocked the app: auth, so the step waits for the owner (the card says what to ask for) and a reconnect
    if (failure.code === "GOOGLE_ADMIN_BLOCKED") throw new ProviderError("GOOGLE_ADMIN_BLOCKED", 403, false, null);
    // the app's own OAuth client refused: Renan's setup, not the client's connection, so it waits on the ladder and marks nothing
    if (failure.code === "GOOGLE_CLIENT_INVALID") throw new ProviderError("GOOGLE_CLIENT_INVALID", null, false, null);
    throw new ProviderError(failure.code, failure.status, false, failure.retryAfterMs);
  }
}


/**
 * Disconnect (Task 26; Task 20's carry: the refresh token otherwise stays valid at Google): the saved refresh token is revoked at Google's
 * revoke endpoint, read from Vault for this one call, before the connection and its secret are deleted. Best effort: the caller logs a
 * failure by code and deletes anyway. No token or answer leaves this function.
 */
export async function revokeGoogle(db: ScopedDb): Promise<void> {
  const { data: connection, error } = await db.select("connections", "vault_secret_name").eq("provider", "google").maybeSingle();
  if (error) throw new DbError("read the Google connection", error.code);
  const name = (connection as { vault_secret_name: string | null } | null)?.vault_secret_name;
  if (!name) return;
  const { data: secret, error: readError } = await db.rpc("connection_secret_read", { p_name: name });
  if (readError) throw new DbError("read the Google token", readError.code);
  if (!secret) return;
  await providerFetch("google", googleUrl(TOKENS, "/revoke"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: secret }),
  });
}
