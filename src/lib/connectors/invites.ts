import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isStatusOnly } from "@/lib/automation/content";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { firstPollAt } from "@/lib/automation/polls";
import { hookBlocked, hookRefused } from "@/lib/automation/webhooks";
import type { Database } from "@/lib/database.types";
import { isLinkToken, tokenHash } from "@/lib/proposals/token";
import { exchangeGoogleCode, googleAuthUrl } from "@/lib/connectors/google/oauth";
import { GOOGLE_CONNECT_SCOPES, GOOGLE_SCOPES, knownScopes } from "@/lib/connectors/google/spec";
import { deauthorizeStripe, exchangeStripeCode, stripeAuthorizeUrl } from "@/lib/connectors/stripe/connect";
import type { ScopedDb } from "@/lib/sync/scoped-db";

// Connect invite links (engine Task 69): a client connects its own Google or Stripe account from a link an owner or admin sent, with no
// sign-in, no account and no password shared. The link is /c/<token> (32 random bytes, only its SHA-256 in connect_invites); its page's one
// button posts to /c/<token>/start, which makes a 10-minute state bound to the invite and sends the browser to the provider's own page with
// the redirect /c/callback/<provider>. The callback takes the state once (connect_invite_finish), then `finish` stores the connection
// exactly as the owner's own callback does: both call storeGoogleConnection or storeStripeConnection below. A later OAuth connector adds
// its entry to INVITE_STARTERS and its redirect to its provider's settings.

/** The words every dead link shows: unknown, used, cancelled or expired. */
export const INVITE_GONE = "This link is no longer active. Ask for a new one.";
export const invitePath = (token: string): string => `/c/${token}`;
export const inviteCallbackPath = (provider: string): string => `/c/callback/${provider}`;

// Every answer of the /c/ routes: never kept by a cache, never indexed (next.config.ts adds the private-link headers in production).
export const INVITE_HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } as const;
export const inviteText = (status: number, words: string, extra: Record<string, string> = {}): Response =>
  new Response(words, { status, headers: { ...INVITE_HEADERS, ...extra, "Content-Type": "text/plain; charset=utf-8" } });
export const inviteTooMany = (): Response => inviteText(429, "Too many tries. Wait a minute, then open the link again.", { "Retry-After": "60" });
export function inviteRedirect(to: string | URL): Response {
  const response = Response.redirect(to, 303);
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(INVITE_HEADERS)) headers.set(name, value);
  return new Response(null, { status: 303, headers });
}
/** What /c/done says (its page words each one); with no result it is the dead link's 404. */
export const INVITE_RESULTS = ["connected", "cancelled", "failed", "scopes", "retry", "unavailable"] as const;
export type InviteResult = (typeof INVITE_RESULTS)[number];
/** A 303 to the branded /c/done page, from a /c/ route: the result (for the provider when it is known), or the dead link's page. */
export const inviteDone = (request: Request, result?: InviteResult, provider?: InviteProvider): Response =>
  inviteRedirect(new URL(result ? `/c/done?result=${result}${provider ? `&provider=${provider}` : ""}` : "/c/done", request.url));
/** A code for a log line: a provider's or the database's code, APP_URL_MISSING, or UNEXPECTED; never a message with data in it. */
export const failureCode = (error: unknown): string =>
  error instanceof ProviderError ? error.code : error instanceof DbError ? `DB_${error.code ?? "unknown"}` : error instanceof Error && error.message === "APP_URL_MISSING" ? error.message : "UNEXPECTED";

export type InviteClient = { id: number; packKey: string | null };
export type InviteStarter = {
  /** The provider's name on the page and the card ("Google"). */
  label: string;
  /** What the connection is for, after "This lets Trifecta ", ending without a full stop. */
  uses: string;
  /** The app's own scope keys the invite asks for (connect_invites.scopes). */
  scopes: string[];
  /** The provider's own page for this state, with the invite's redirect. */
  start(ctx: { scopes: string[]; state: string; redirectUri: string }): Promise<string>;
  /** The provider's code for the connection, stored for the invite's client; the account the provider named. Throws a ProviderError. */
  finish(ctx: { db: ScopedDb; client: InviteClient; code: string; redirectUri: string; scopes: string[] }): Promise<{ accountRef: string }>;
};

export const INVITE_STARTERS = {
  google: {
    label: "Google",
    uses: "send email from your Gmail and add events to your Google Calendar",
    // exactly what the Google card's own Connect asks for (review I2); the Business Profile keeps its own Connect until Google approves it
    scopes: [...GOOGLE_CONNECT_SCOPES],
    start: async ({ scopes, state, redirectUri }) =>
      googleAuthUrl(state, scopes.flatMap((key) => (Object.hasOwn(GOOGLE_SCOPES, key) ? [GOOGLE_SCOPES[key as keyof typeof GOOGLE_SCOPES]] : [])), redirectUri),
    async finish({ db, client, code, redirectUri, scopes }) {
      const exchanged = await exchangeGoogleCode(code, redirectUri);
      const outcome = await storeGoogleConnection(db, client.id, exchanged, scopes, null, "google invite");
      if (outcome !== "saved") throw new ProviderError(outcome === "scopes" ? "GOOGLE_SCOPES_REFUSED" : "GOOGLE_NOT_SAVED", null, true, null);
      // a Google answer without a verified address still connected; the card then names the provider only
      return { accountRef: exchanged.email ?? "Google account" };
    },
  },
  stripe: {
    label: "Stripe",
    uses: "take card payments into your own Stripe account",
    scopes: ["read_write"],
    start: async ({ state, redirectUri }) => stripeAuthorizeUrl(state, redirectUri),
    async finish({ db, client, code }) {
      // never for a funding or credit-repair client (EN3), checked before the code is used; the connections trigger (PY001) refuses it too
      if (isStatusOnly(client.packKey)) throw new ProviderError("STRIPE_NOT_ALLOWED", null, false, null);
      const account = await exchangeStripeCode(code);
      const outcome = await storeStripeConnection(db, client.id, account, null, "stripe invite");
      if (outcome !== "saved") throw new ProviderError(`STRIPE_${outcome.toUpperCase()}`, null, true, null);
      return { accountRef: account };
    },
  },
} as const satisfies Record<string, InviteStarter>;
export type InviteProvider = keyof typeof INVITE_STARTERS;
export const isInviteProvider = (value: unknown): value is InviteProvider => typeof value === "string" && Object.hasOwn(INVITE_STARTERS, value);

/** The open invite a link's token names (connect_invite_resolve: unused, not cancelled, not expired, its client live), or null. */
export async function resolveInvite(admin: SupabaseClient<Database>, token: string) {
  if (!isLinkToken(token)) return null;
  const { data, error } = await admin.rpc("connect_invite_resolve", { p_token_sha256: tokenHash(token) });
  if (error) throw new DbError("resolve the invite", error.code);
  const row = data?.[0];
  return row && isInviteProvider(row.provider) ? { ...row, provider: row.provider as InviteProvider } : null;
}

// Dead links a minute one caller may open before the /c/ pages answer "Too many tries" (the webhooks' counter, Task 45/47). Only misses
// count, so the client with a live link is never slowed. ponytail: in memory, per server instance; the Vercel Firewall rule on /c/*
// (docs/go-live.md section 6) is the shared guard.
const callerOf = (headers: Headers): string => `c:${headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "unknown"}`;
export const inviteBlocked = (headers: Headers): boolean => hookBlocked(callerOf(headers));
export const inviteMissed = (headers: Headers): void => hookRefused(callerOf(headers));

export type StoreOutcome = "saved" | "scopes" | "not_allowed" | "in_use" | "failed";

function notSaved(where: string, clientId: number, code: string | undefined): StoreOutcome {
  console.error(`${where}: not saved`, { code: `DB_${code ?? "unknown"}`, clientId });
  return "failed";
}

/**
 * The client's Google connection from Google's answer (engine Task 20, shared with Task 69's invite): at least one asked-for scope granted
 * (else "scopes", nothing stored); the row first, holding the secret's name (a new row is 'pending'), so a secret is never stored without a
 * row whose delete removes it; the refresh token into Vault as conn_google_<client id>; the row connected with the scopes granted, the
 * account's address and `connectedBy` (the member, whose connect the audit trigger records; null for an invite, audited by
 * connect_invite_connected); Gmail as the email sender when none is chosen; the runs held for Google woken. Logs carry codes and the id.
 */
export async function storeGoogleConnection(
  db: ScopedDb,
  clientId: number,
  exchanged: { refreshToken: string; scopes: string[]; email: string | null },
  askedKeys: readonly string[],
  connectedBy: string | null,
  where: string,
): Promise<StoreOutcome> {
  const provider = "google";
  const scopes = knownScopes(exchanged.scopes);
  const wanted = askedKeys.flatMap((key) => (Object.hasOwn(GOOGLE_SCOPES, key) ? [GOOGLE_SCOPES[key as keyof typeof GOOGLE_SCOPES]] : []));
  if (!wanted.some((scope) => scopes.includes(scope))) return "scopes";
  const secretName = `conn_${provider}_${clientId}`;
  const named = await db.upsert("connections", { provider, vault_secret_name: secretName }, { onConflict: "client_id,provider" });
  if (named.error) return notSaved(where, clientId, named.error.code);
  const stored = await db.rpc("connection_secret_store", { p_name: secretName, p_secret: exchanged.refreshToken });
  if (stored.error) return notSaved(where, clientId, stored.error.code);
  const saved = await db
    .update("connections", {
      status: "connected",
      scopes,
      account_ref: exchanged.email,
      last_error_code: null,
      connected_by: connectedBy, // the audit trigger's actor (connection.connected); null writes no member's connect
      next_poll_at: firstPollAt(provider, Date.now()),
    })
    .eq("provider", provider);
  if (saved.error) return notSaved(where, clientId, saved.error.code);
  // Task R5b-1 fix round 2 (R2): asked for busy times and unticked them on Google's page: the client's "Block busy times from Google"
  // switch goes off, so nothing is read, raised or emailed for them until an owner or admin turns it on again (Settings says so)
  if (askedKeys.includes("busy") && !scopes.includes(GOOGLE_SCOPES.busy)) {
    const off = await db.rpc("engine_busy_switch_off", {});
    if (off.error) console.error(`${where}: busy times switch not turned off`, { code: `DB_${off.error.code}`, clientId });
  }
  if (scopes.includes(GOOGLE_SCOPES.gmail)) {
    // a new settings row, or the email sender of one that has none; an owner's own choice is never changed
    const chosen = await db.upsert("messaging_settings", { email_provider: "gmail" }, { onConflict: "client_id", ignoreDuplicates: true });
    const unset = chosen.error ? chosen : await db.update("messaging_settings", { email_provider: "gmail" }).is("email_provider", null);
    if (unset.error) console.error(`${where}: email sender not chosen`, { code: `DB_${unset.error.code}`, clientId }); // the owner can choose it
  }
  const woken = await db.rpc("engine_connection_restored", { p_provider: provider });
  if (woken.error) console.error(`${where}: held runs not woken`, { code: `DB_${woken.error.code}`, clientId }); // they go on when their hold ends
  return "saved";
}

/**
 * The client's Stripe connection from the account id (engine Task 26, shared with Task 69's invite): connected, holding only stripe_user_id
 * as account_ref (no token is stored), `connectedBy` as the audit trigger's actor (null for an invite). An account already connected to
 * another client is "in_use"; a funding or credit-repair client "not_allowed" (PY001; the account is let go at Stripe then, best effort). An
 * earlier account of this client that another replaced is deauthorized at Stripe (review M4, best effort); then the runs held for Stripe
 * are woken.
 */
export async function storeStripeConnection(db: ScopedDb, clientId: number, account: string, connectedBy: string | null, where: string): Promise<StoreOutcome> {
  const provider = "stripe";
  const letGo = (acct: string, what: string) =>
    deauthorizeStripe(acct).catch((error: unknown) =>
      console.error(`${where}: ${what} not deauthorized`, { code: error instanceof ProviderError ? error.code : "UNEXPECTED", clientId }),
    );
  const before = await db.select("connections", "account_ref").eq("provider", provider).maybeSingle();
  if (before.error) return notSaved(where, clientId, before.error.code);
  const replaced = (before.data as { account_ref: string | null } | null)?.account_ref ?? null;
  const saved = await db.upsert(
    "connections",
    { provider, status: "connected", account_ref: account, scopes: ["read_write"], last_error_code: null, connected_by: connectedBy, vault_secret_name: null },
    { onConflict: "client_id,provider" },
  );
  if (saved.error?.code === "PY001") {
    await letGo(account, "refused account"); // the code was used, so Stripe connected it: let it go
    return "not_allowed";
  }
  if (saved.error?.code === "23505") return "in_use";
  if (saved.error) return notSaved(where, clientId, saved.error.code);
  if (replaced && replaced !== account) await letGo(replaced, "earlier account");
  const woken = await db.rpc("engine_connection_restored", { p_provider: provider });
  if (woken.error) console.error(`${where}: held runs not woken`, { code: `DB_${woken.error.code}`, clientId }); // they go on when their hold ends
  return "saved";
}
