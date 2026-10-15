import { appUrl } from "@/lib/app-url";
import { DbError } from "@/lib/automation/errors";
import {
  failureCode,
  INVITE_GONE,
  INVITE_STARTERS,
  inviteBlocked,
  inviteCallbackPath,
  inviteDone,
  inviteMissed,
  inviteText,
  inviteTooMany,
  isInviteProvider,
} from "@/lib/connectors/invites";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";

// GET /c/callback/<provider> (engine Task 69): where Google or Stripe sends the client back after its own page, for an invite. Outside the
// proxy: no sign-in, no cookie; the state is the only check. In order:
//   1. a caller with too many dead links this minute → 429;
//   2. a provider that takes invites and a state of the right shape → else a plain 404, counted;
//   3. the provider's own refusal (Cancel, or no code): nothing is taken and the invite stays open → /c/done?result=cancelled;
//   4. the state, once, for this provider only (connect_invite_finish: an invite's state, under 10 minutes, its invite still open, which it
//      marks used: the first callback wins). A state that does not finish (too slow, replaced by a second tab, already used, another
//      provider's) → /c/done?result=retry, counted: the link may still work, and its page says when it does not (review I3);
//   5. the code for the connection, stored for the invite's client only (scopedDb) by the same code as the owner's own callback. When it
//      does not connect, the invite opens again (connect_invite_reopen, review I1) → result=scopes (every permission unticked) or failed,
//      both "open the link once more";
//   6. the account the provider named noted on the invite and audited (connect_invite_connected, tried twice) → result=connected.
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
  const code = query.get("code");
  if (query.has("error") || !code) return inviteDone(request, "cancelled", provider);

  const admin = createAdminSupabase();
  const { data, error } = await admin.rpc("connect_invite_finish", { p_state: state, p_provider: provider });
  if (error) {
    console.error("connect invite: not finished", { code: `DB_${error.code ?? "unknown"}` });
    return inviteDone(request, "failed", provider);
  }
  const invite = data?.[0];
  if (!invite) {
    inviteMissed(request.headers);
    return inviteDone(request, "retry", provider);
  }

  const clientId = invite.client_id;
  const db = scopedDb(admin, clientId);
  let accountRef: string;
  try {
    const client = await admin.from("clients").select("pack_key").eq("id", clientId).maybeSingle();
    if (client.error || !client.data) throw new DbError("read the client", client.error?.code ?? "none");
    const redirectUri = appUrl(inviteCallbackPath(provider));
    ({ accountRef } = await INVITE_STARTERS[provider].finish({ db, client: { id: clientId, packKey: client.data.pack_key }, code, redirectUri, scopes: invite.scopes }));
  } catch (failure) {
    const why = failureCode(failure);
    console.error("connect invite: not connected", { code: why, clientId });
    // the same link works again (the state is gone, so a reload cannot try twice); a failed reopen leaves it spent, as before
    const reopened = await db.rpc("connect_invite_reopen", { p_invite_id: invite.id });
    if (reopened.error || !reopened.data) console.error("connect invite: not reopened", { code: reopened.error ? `DB_${reopened.error.code ?? "unknown"}` : "NOT_REOPENED", clientId });
    return inviteDone(request, why === "GOOGLE_SCOPES_REFUSED" ? "scopes" : "failed", provider);
  }
  const args = { p_invite_id: invite.id, p_account_ref: accountRef.slice(0, 320) };
  let noted = await db.rpc("connect_invite_connected", args);
  if (noted.error) noted = await db.rpc("connect_invite_connected", args); // once more: the audit of this connection is this row (review M2)
  if (noted.error) console.error("connect invite: account not noted", { code: `DB_${noted.error.code ?? "unknown"}`, clientId }); // connected anyway
  return inviteDone(request, "connected", provider);
}
