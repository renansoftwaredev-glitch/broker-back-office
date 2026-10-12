import { type NextRequest, NextResponse } from "next/server";
import { ProviderError } from "@/lib/automation/errors";
import { firstPollAt } from "@/lib/automation/polls";
import { exchangeGoogleCode, googleRedirectUri, parseStateParam } from "@/lib/connectors/google/oauth";
import { GOOGLE_SCOPES, type GoogleReturnError, knownScopes } from "@/lib/connectors/google/spec";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { scopedDb } from "@/lib/sync/scoped-db";

// GET /api/oauth/google/callback (engine Task 20): where Google sends the owner back after its consent page. Behind the proxy, so a
// signed-in member with MFA reaches it (the proxy sends anyone else to sign in). In order:
//   1. the state, with the member's own session (oauth_state_consume: theirs, unused, under 10 minutes, still an owner or admin of the
//      client); anything else goes back with ?error=state and nothing stored;
//   2. Google's own answer: Cancel (?error=access_denied, or any error) goes back with ?error=denied;
//   3. the code for a refresh token (exchangeGoogleCode); none given (EN87) → ?error=no_refresh_token; a failure → ?error=google;
//   4. at least one scope that was asked for, granted (Google lets the person untick them) → else ?error=scopes;
//   5. with the service role, for that client only (scopedDb; ruling 53: the OAuth callbacks): the connection row first, holding the
//      secret's name (a new row is 'pending'), so a secret is never stored without a row whose delete removes it (fix round 1, M2); then
//      the refresh token into Vault as conn_google_<client id>; then the row marked connected with the scopes granted, the member and the
//      Google account's address (account_ref: the From of every Gmail send, EN96; never logged); with Gmail allowed and no email sender
//      chosen yet, Gmail becomes the client's email sender (Task 21); then the runs held for Google woken (engine_connection_restored);
//   6. back to the client's Connections page with ?connected=google ("Google connected").
// Every answer is a 303 to the app's own page with no-store. No token, code or secret reaches a log, an error or an address (carry 4):
// logs carry a code and the client id.

const PROVIDER = "google";

function back(request: NextRequest, clientId: number | null, outcome: `connected=google` | `error=${GoogleReturnError}`) {
  const path = clientId === null ? `/clients?${outcome}` : `/clients/${clientId}/settings/connections?${outcome}`;
  const response = NextResponse.redirect(new URL(path, request.url), 303);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const { clientHint, state } = parseStateParam(query.get("state"));
  const supabase = await createServerSupabase();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) {
    const response = NextResponse.redirect(new URL("/login", request.url), 303);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
  if (!state) return back(request, clientHint, "error=state");

  // 1. the state: the member's own, once
  const { data: found, error: stateError } = await supabase.rpc("oauth_state_consume", { p_state: state });
  if (stateError) console.error("google callback: state", { code: stateError.code ?? "UNEXPECTED", clientId: clientHint });
  const asked = !stateError && found?.[0]?.provider === PROVIDER ? found[0] : null;
  if (!asked) return back(request, clientHint, "error=state");
  const clientId = asked.client_id;

  // 2. Google's own answer
  if (query.has("error")) return back(request, clientId, "error=denied");
  const code = query.get("code");
  if (!code) return back(request, clientId, "error=google");

  // 3. the refresh token
  let exchanged: { refreshToken: string; scopes: string[]; email: string | null };
  try {
    exchanged = await exchangeGoogleCode(code, googleRedirectUri());
  } catch (error) {
    // a code only: a ProviderError's message is its code; anything else (APP_URL_MISSING included) is named by its known code or none
    const why = error instanceof ProviderError ? error.code : error instanceof Error && error.message === "APP_URL_MISSING" ? error.message : "UNEXPECTED";
    console.error("google callback: no connection", { code: why, clientId });
    return back(request, clientId, why === "GOOGLE_NO_REFRESH_TOKEN" ? "error=no_refresh_token" : why === "GOOGLE_ADMIN_BLOCKED" ? "error=admin" : "error=google");
  }

  // 4. what Google granted of what was asked for
  const scopes = knownScopes(exchanged.scopes);
  const wanted = asked.scopes.flatMap((key) => (Object.hasOwn(GOOGLE_SCOPES, key) ? [GOOGLE_SCOPES[key as keyof typeof GOOGLE_SCOPES]] : []));
  if (!wanted.some((scope) => scopes.includes(scope))) return back(request, clientId, "error=scopes");

  // 5. the row (with the secret's name), the token into Vault, then the row connected; for this client only. An existing row keeps its
  // status until the last write; a new one starts 'pending' (never used by a step, and its delete removes the secret).
  const db = scopedDb(createAdminSupabase(), clientId);
  const secretName = `conn_${PROVIDER}_${clientId}`;
  const named = await db.upsert("connections", { provider: PROVIDER, vault_secret_name: secretName }, { onConflict: "client_id,provider" });
  if (named.error) return failed(request, clientId, named.error.code);
  const stored = await db.rpc("connection_secret_store", { p_name: secretName, p_secret: exchanged.refreshToken });
  if (stored.error) return failed(request, clientId, stored.error.code);
  const saved = await db
    .update("connections", {
      status: "connected",
      scopes,
      account_ref: exchanged.email,
      last_error_code: null,
      connected_by: auth.user.id, // the audit trigger's actor (connection.connected)
      next_poll_at: firstPollAt(PROVIDER, Date.now()),
    })
    .eq("provider", PROVIDER);
  if (saved.error) return failed(request, clientId, saved.error.code);
  if (scopes.includes(GOOGLE_SCOPES.gmail)) {
    // a new settings row, or the email sender of one that has none; an owner's own choice is never changed
    const chosen = await db.upsert("messaging_settings", { email_provider: "gmail" }, { onConflict: "client_id", ignoreDuplicates: true });
    const unset = chosen.error ? chosen : await db.update("messaging_settings", { email_provider: "gmail" }).is("email_provider", null);
    if (unset.error) console.error("google callback: email sender not chosen", { code: `DB_${unset.error.code}`, clientId }); // the owner can choose it
  }
  const woken = await db.rpc("engine_connection_restored", { p_provider: PROVIDER });
  if (woken.error) console.error("google callback: held runs not woken", { code: `DB_${woken.error.code}`, clientId }); // they go on when their hold ends

  // 6. back to the page
  return back(request, clientId, "connected=google");
}

function failed(request: NextRequest, clientId: number, code: string | undefined) {
  console.error("google callback: not saved", { code: `DB_${code ?? "unknown"}`, clientId });
  return back(request, clientId, "error=google");
}
