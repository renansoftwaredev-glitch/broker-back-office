import { type NextRequest, NextResponse } from "next/server";
import { ProviderError } from "@/lib/automation/errors";
import { isStatusOnly } from "@/lib/automation/content";
import { parseStateParam } from "@/lib/connectors/google/oauth";
import { deauthorizeStripe, exchangeStripeCode } from "@/lib/connectors/stripe/connect";
import type { StripeReturnError } from "@/lib/connectors/stripe/spec";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { scopedDb } from "@/lib/sync/scoped-db";

// GET /api/oauth/stripe/callback (engine Task 26): where Stripe's OAuth page sends the owner back after connecting the client's own Stripe
// account. Behind the proxy, so a signed-in member with MFA reaches it. In order (task-26-verify.md rows 8-12; EN168):
//   1. the state, with the member's own session (oauth_state_consume, Task 20: theirs, unused, under 10 minutes, still an owner or admin of
//      the client); consumed before the code is used, so a reload or a second tab cannot use the code twice; else ?error=stripe_state;
//   2. Stripe's own answer: a refusal (?error=access_denied or any error) → ?error=stripe_denied;
//   3. a funding or credit-repair client → ?error=stripe_not_allowed before the code is used (EN3; the connections trigger, PY001, refuses
//      the row too);
//   4. the code for the account id, once, never retried (a second use revokes the connection, row 11) → else ?error=stripe_failed;
//   5. with the service role, for that client only (scopedDb; ruling 53: the OAuth callbacks): the connection row, connected, holding only
//      stripe_user_id as account_ref (no token is stored, row 9), the member as connected_by (the audit trigger's actor); an account already
//      connected to another client → ?error=stripe_in_use; an earlier account of this client that another replaced is deauthorized at
//      Stripe (review M4, best effort); then the runs held for Stripe woken (engine_connection_restored);
//   6. back to the client's Connections page with ?connected=stripe.
// Every answer is a 303 to the app's own page with no-store; logs carry a code and the client id, never the code or an account id.

const PROVIDER = "stripe";

function back(request: NextRequest, clientId: number | null, outcome: "connected=stripe" | `error=${StripeReturnError}`) {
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
  if (!state) return back(request, clientHint, "error=stripe_state");

  // 1. the state: the member's own, once
  const { data: found, error: stateError } = await supabase.rpc("oauth_state_consume", { p_state: state });
  if (stateError) console.error("stripe callback: state", { code: stateError.code ?? "UNEXPECTED", clientId: clientHint });
  const asked = !stateError && found?.[0]?.provider === PROVIDER ? found[0] : null;
  if (!asked) return back(request, clientHint, "error=stripe_state");
  const clientId = asked.client_id;

  // 2. Stripe's own answer
  if (query.has("error")) return back(request, clientId, "error=stripe_denied");
  const code = query.get("code");
  if (!code) return back(request, clientId, "error=stripe_failed");

  // 3. never for a funding or credit-repair client
  const { data: client, error: clientError } = await supabase.from("clients").select("pack_key").eq("id", clientId).maybeSingle();
  if (clientError || !client) return failed(request, clientId, clientError?.code);
  if (isStatusOnly(client.pack_key)) return back(request, clientId, "error=stripe_not_allowed");

  // 4. the account id, once
  let account: string;
  try {
    account = await exchangeStripeCode(code);
  } catch (error) {
    console.error("stripe callback: no connection", { code: error instanceof ProviderError ? error.code : "UNEXPECTED", clientId });
    return back(request, clientId, "error=stripe_failed");
  }

  // 5. the row, for this client only
  const db = scopedDb(createAdminSupabase(), clientId);
  const before = await db.select("connections", "account_ref").eq("provider", PROVIDER).maybeSingle();
  if (before.error) return failed(request, clientId, before.error.code);
  const replaced = (before.data as { account_ref: string | null } | null)?.account_ref ?? null;
  const saved = await db.upsert(
    "connections",
    { provider: PROVIDER, status: "connected", account_ref: account, scopes: ["read_write"], last_error_code: null, connected_by: auth.user.id, vault_secret_name: null },
    { onConflict: "client_id,provider" },
  );
  if (saved.error?.code === "PY001") return back(request, clientId, "error=stripe_not_allowed");
  if (saved.error?.code === "23505") return back(request, clientId, "error=stripe_in_use");
  if (saved.error) return failed(request, clientId, saved.error.code);
  // review M4: another account replaced the client's earlier one, so Trifecta lets go of the earlier one at Stripe (best effort, a code in
  // the log; the unique index means no other client holds it)
  if (replaced && replaced !== account) {
    await deauthorizeStripe(replaced).catch((error: unknown) =>
      console.error("stripe callback: earlier account not deauthorized", { code: error instanceof ProviderError ? error.code : "UNEXPECTED", clientId }),
    );
  }
  const woken = await db.rpc("engine_connection_restored", { p_provider: PROVIDER });
  if (woken.error) console.error("stripe callback: held runs not woken", { code: `DB_${woken.error.code}`, clientId }); // they go on when their hold ends

  // 6. back to the page
  return back(request, clientId, "connected=stripe");
}

function failed(request: NextRequest, clientId: number, code: string | undefined) {
  console.error("stripe callback: not saved", { code: `DB_${code ?? "unknown"}`, clientId });
  return back(request, clientId, "error=stripe_failed");
}
