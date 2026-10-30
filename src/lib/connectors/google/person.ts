// Task R5c-3 (spec R5c "team and connections", D20 and D22): a person's own Google Calendar on a client, connected from Settings → My
// calendar through the app's one Google OAuth client (the same callback, a state of provider "my_google"), asking for calendar events only
// (developers.google.com/workspace/calendar/api/auth, read 2026-10-24: "View and edit events on all your calendars"): their own events are
// read for their busy times (busy.ts), and their bookings are written to their primary calendar (calendar.ts). The refresh token is the Vault
// secret pgc_<client>_<person>, read for one call (person_google_secret_read), never logged; an access token lives for one tick.
import "server-only";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { providerFetch } from "@/lib/connectors/http";
import { accessFromRefresh, exchangeGoogleCode, googleAuthUrl, googleRedirectUri, googleUrl } from "./oauth";
import { GOOGLE_SCOPES, knownScopes } from "./spec";

/** The OAuth state's provider key for "Connect my Google" (private.oauth_states.provider). */
export const PERSON_PROVIDER = "my_google";
/** Google's sign-in for a person's own calendar: calendar events only. */
export const personAuthUrl = (state: string): string => googleAuthUrl(state, [GOOGLE_SCOPES.calendar]);

/** How "Connect my Google" ended: Settings → My calendar's ?connected=google or ?error=<kind>. */
export type PersonConnectOutcome = "connected" | "denied" | "no_refresh_token" | "admin" | "scopes" | "google";

const codeOf = (error: unknown): string => (error instanceof ProviderError ? error.code : error instanceof DbError ? `DB_${error.code ?? "unknown"}` : "UNEXPECTED");

/**
 * The callback's half of "Connect my Google", for the client of `db` (the service role through scopedDb, after the member's own state was
 * taken): Google's answer, the code for a refresh token, calendar events granted; then the person's row connected and the token into Vault in
 * one call (person_google_connected: only someone who works on the client, never a demo client). Nothing is kept on any failure. Logs carry
 * a code and the client id only.
 */
export async function finishPersonConnect(db: ScopedDb, clientId: number, userId: string, input: { code: string | null; denied: boolean }): Promise<PersonConnectOutcome> {
  if (input.denied) return "denied";
  if (!input.code) return "google";
  const fail = (outcome: PersonConnectOutcome, error: unknown): PersonConnectOutcome => {
    console.error("my google: not connected", { code: codeOf(error), clientId });
    return outcome;
  };
  let exchanged: Awaited<ReturnType<typeof exchangeGoogleCode>>;
  try {
    exchanged = await exchangeGoogleCode(input.code, googleRedirectUri());
  } catch (error) {
    const code = codeOf(error);
    return fail(code === "GOOGLE_NO_REFRESH_TOKEN" ? "no_refresh_token" : code === "GOOGLE_ADMIN_BLOCKED" ? "admin" : "google", error);
  }
  const scopes = knownScopes(exchanged.scopes);
  if (!scopes.includes(GOOGLE_SCOPES.calendar)) return "scopes";
  const { error } = await db.rpc("person_google_connected", { p_user: userId, p_scopes: scopes, p_account: exchanged.email ?? "", p_secret: exchanged.refreshToken });
  if (error) return fail("google", new DbError("save my Google", error.code));
  return "connected";
}

// One access token per person per tick, as googleAccessToken's (oauth.ts): kept with the tick's ScopedDb, never after it
const tokens = new WeakMap<ScopedDb, Map<string, Promise<string>>>();

/** An access token for `userId`'s own Google on the client of `db`; PERSON_GOOGLE_NOT_CONNECTED (401) while there is none that works. */
export function personToken(db: ScopedDb, userId: string): Promise<string> {
  const mine = tokens.get(db) ?? new Map<string, Promise<string>>();
  tokens.set(db, mine);
  let token = mine.get(userId);
  if (!token) {
    token = (async () => {
      const { data: secret, error } = await db.rpc("person_google_secret_read", { p_user: userId });
      if (error) throw new DbError("read my Google token", error.code);
      if (!secret) throw new ProviderError("PERSON_GOOGLE_NOT_CONNECTED", 401, false, null);
      return accessFromRefresh(secret, "main");
    })();
    mine.set(userId, token);
    token.catch(() => mine.delete(userId));
  }
  return token;
}

/** Google refused the person's token or a call with it (an auth failure): their own Google reads broken until they connect it again. */
export async function personFailed(db: ScopedDb, userId: string, code: string): Promise<void> {
  const { error } = await db.rpc("person_google_failed", { p_user: userId, p_code: /^[A-Z0-9_]{1,64}$/.test(code) ? code : "UNEXPECTED" });
  if (error) console.error("my google: not marked broken", { code: `DB_${error.code}` });
}

/** Disconnect (as oauth.ts revokeGoogle): the person's refresh token revoked at Google's revoke endpoint, read from Vault for this one call,
 *  before their row and its secret are removed. Nothing to revoke once Google stopped it. Fix round (EN497 I1): Google's revoke ends the
 *  app's grant for the whole account, so nothing is revoked while another connection of the app holds the same account (another person's
 *  own Google, or a client's Google connection) or the account is not known: only our copy goes. Best effort: the caller logs a failure. */
export async function revokePerson(db: ScopedDb, userId: string): Promise<void> {
  const { data: shared, error: sharedError } = await db.rpc("person_google_account_shared", { p_user: userId });
  if (sharedError) throw new DbError("check who else holds the Google account", sharedError.code);
  if (shared !== false) return;
  const { data: secret, error } = await db.rpc("person_google_secret_read", { p_user: userId });
  if (error) throw new DbError("read my Google token", error.code);
  if (!secret) return;
  await providerFetch("google", googleUrl("https://oauth2.googleapis.com", "/revoke"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: secret }),
  });
}
