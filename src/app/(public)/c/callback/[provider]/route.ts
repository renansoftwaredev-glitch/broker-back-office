import { appUrl } from "@/lib/app-url";
import {
  failureCode,
  INVITE_GONE,
  INVITE_STARTERS,
  inviteBlocked,
  inviteCallbackPath,
  inviteFailed,
  inviteMissed,
  inviteRedirect,
  inviteText,
  inviteTooMany,
  isInviteProvider,
} from "@/lib/connectors/invites";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";

// GET /c/callback/<provider> (engine Task 69): where Google or Stripe sends the client back after its own page, for an invite. Outside the
// proxy: no sign-in, no cookie; the state is the only check. In order:
//   1. a caller with too many dead links this minute → 429;
//   2. a provider that takes invites and a state of the right shape → else 404, counted;
//   3. the provider's own refusal (Cancel, or no code): nothing is taken and the invite stays open → /c/done?result=cancelled, so the
//      client can open the link again;
//   4. the state, once (connect_invite_finish: an invite's state, under 10 minutes, its invite still open, which it marks used: the first
//      callback wins) for this provider → else 404, nothing stored, counted;
//   5. the code for the connection, stored for the invite's client only (scopedDb) by the same code as the owner's own callback; a failure
//      → /c/done?result=failed (the invite is spent; the owner sends a new one);
//   6. the account the provider named noted on the invite and audited (connect_invite_connected) → /c/done?result=connected.
// The redirect to /c/done also takes the code out of the address bar. Every answer is no-store and noindex; logs carry a code and the
// client id, never the state, the code or a token.
const STATE = /^[A-Za-z0-9_-]{43}$/;

export async function GET(request: Request, { params }: RouteContext<"/c/callback/[provider]">) {
  if (inviteBlocked(request.headers)) return inviteTooMany();
  const { provider } = await params;
  const query = new URL(request.url).searchParams;
  const state = query.get("state") ?? "";
  if (!isInviteProvider(provider) || !STATE.test(state)) {
    inviteMissed(request.headers);
    return inviteText(404, INVITE_GONE);
  }
  const done = (result: "connected" | "cancelled" | "failed") => inviteRedirect(new URL(`/c/done?result=${result}&provider=${provider}`, request.url));
  const code = query.get("code");
  if (query.has("error") || !code) return done("cancelled");

  const admin = createAdminSupabase();
  const { data, error } = await admin.rpc("connect_invite_finish", { p_state: state, p_provider: provider });
  if (error) {
    console.error("connect invite: not finished", { code: `DB_${error.code ?? "unknown"}` });
    return inviteFailed();
  }
  const invite = data?.[0];
  if (!invite || invite.provider !== provider) {
    inviteMissed(request.headers);
    return inviteText(404, INVITE_GONE);
  }

  const clientId = invite.client_id;
  const client = await admin.from("clients").select("pack_key").eq("id", clientId).maybeSingle();
  if (client.error || !client.data) {
    console.error("connect invite: client not read", { code: `DB_${client.error?.code ?? "none"}`, clientId });
    return done("failed");
  }
  const db = scopedDb(admin, clientId);
  let accountRef: string;
  try {
    const redirectUri = appUrl(inviteCallbackPath(provider));
    ({ accountRef } = await INVITE_STARTERS[provider].finish({ db, client: { id: clientId, packKey: client.data.pack_key }, code, redirectUri, scopes: invite.scopes }));
  } catch (failure) {
    console.error("connect invite: not connected", { code: failureCode(failure), clientId });
    return done("failed");
  }
  const noted = await db.rpc("connect_invite_connected", { p_invite_id: invite.id, p_account_ref: accountRef.slice(0, 320) });
  if (noted.error) console.error("connect invite: account not noted", { code: `DB_${noted.error.code ?? "unknown"}`, clientId }); // connected anyway
  return done("connected");
}
