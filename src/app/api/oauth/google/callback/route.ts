import { type NextRequest, NextResponse } from "next/server";
import { ProviderError } from "@/lib/automation/errors";
import { exchangeGoogleCode, googleRedirectUri, parseStateParam } from "@/lib/connectors/google/oauth";
import { finishPersonConnect, PERSON_PROVIDER, type PersonConnectOutcome } from "@/lib/connectors/google/person";
import type { GoogleReturnError } from "@/lib/connectors/google/spec";
import { storeGoogleConnection } from "@/lib/connectors/invites";
import { finishMailboxConnect, type MailboxConnectOutcome, OUTREACH_PROVIDER } from "@/lib/outreach/mailboxes";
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
// Task R6c-2: a state made by "Connect a mailbox" (provider "outreach") goes to finishMailboxConnect after step 1 instead: the outreach
// workspace's own app, the mailbox's token in Vault, back to Settings → Sending with ?connected=mailbox or ?error=<kind>.
// Task R5c-3: a state made by "Connect my Google" (provider "my_google", any member who reaches the client) goes to finishPersonConnect: the
// member's own calendar, their token in Vault, back to Settings → My calendar with ?connected=google or ?error=<kind>.
// Every answer is a 303 to the app's own page with no-store. No token, code or secret reaches a log, an error or an address (carry 4):
// logs carry a code and the client id.

const PROVIDER = "google";

function back(request: NextRequest, clientId: number | null, outcome: `connected=google` | `error=${GoogleReturnError}`) {
  const path = clientId === null ? `/clients?${outcome}` : `/clients/${clientId}/settings/connections?${outcome}`;
  const response = NextResponse.redirect(new URL(path, request.url), 303);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function personBack(request: NextRequest, clientId: number, outcome: PersonConnectOutcome) {
  const query = outcome === "connected" ? "connected=google" : `error=${outcome}`;
  const response = NextResponse.redirect(new URL(`/clients/${clientId}/settings/my-calendar?${query}`, request.url), 303);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function mailboxBack(request: NextRequest, clientId: number, outcome: MailboxConnectOutcome) {
  const query = outcome === "connected" ? "connected=mailbox" : `error=${outcome}`;
  const response = NextResponse.redirect(new URL(`/clients/${clientId}/settings/sending?${query}`, request.url), 303);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const { clientHint, state } = parseStateParam(query.get("state"));
  const supabase = await createServerSupabase();
  // SEC-1: a full MFA session (aal2), from the session's verified claims, as every action asks; anything else signs in again
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims.aal === "aal2" ? claims.claims.sub : null;
  if (!userId) {
    const response = NextResponse.redirect(new URL("/login", request.url), 303);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
  if (!state) return back(request, clientHint, "error=state");

  // 1. the state: the member's own, once
  const { data: found, error: stateError } = await supabase.rpc("oauth_state_consume", { p_state: state });
  if (stateError) console.error("google callback: state", { code: stateError.code ?? "UNEXPECTED", clientId: clientHint });
  const asked = !stateError && [PROVIDER, OUTREACH_PROVIDER, PERSON_PROVIDER].includes(found?.[0]?.provider ?? "") ? found![0]! : null;
  if (!asked) return back(request, clientHint, "error=state");
  const clientId = asked.client_id;
  if (asked.provider === OUTREACH_PROVIDER) {
    const db = scopedDb(createAdminSupabase(), clientId);
    return mailboxBack(request, clientId, await finishMailboxConnect(db, clientId, { keys: asked.scopes, code: query.get("code"), denied: query.has("error"), userId: userId }));
  }
  if (asked.provider === PERSON_PROVIDER) {
    const db = scopedDb(createAdminSupabase(), clientId);
    return personBack(request, clientId, await finishPersonConnect(db, clientId, userId, { code: query.get("code"), denied: query.has("error") }));
  }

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

  // 4-5. what Google granted of what was asked for, then the row, the token and the email sender, for this client only (shared with the
  // invite's callback, Task 69)
  const db = scopedDb(createAdminSupabase(), clientId);
  const outcome = await storeGoogleConnection(db, clientId, exchanged, asked.scopes, userId, "google callback");
  if (outcome === "scopes") return back(request, clientId, "error=scopes");
  if (outcome !== "saved") return back(request, clientId, "error=google");

  // 6. back to the page
  return back(request, clientId, "connected=google");
}
