import { appUrl } from "@/lib/app-url";
import { failureCode, INVITE_STARTERS, inviteBlocked, inviteCallbackPath, inviteDone, inviteMissed, inviteRedirect, inviteTooMany, resolveInvite } from "@/lib/connectors/invites";
import { createAdminSupabase } from "@/lib/supabase/admin";

// POST /c/<token>/start (engine Task 69): the connect invite page's one button. Outside the proxy (src/proxy.ts): no sign-in, no cookie;
// the token is the only check. In order:
//   1. a caller with too many dead links this minute → 429 (only misses count);
//   2. the open invite for the token (connect_invite_resolve: unused, not cancelled, not expired, its client live) → else the branded
//      dead-link page (/c/done with no result, a 404), counted;
//   3. a fresh 10-minute state bound to the invite (connect_invite_state; it replaces the invite's earlier one);
//   4. 303 to the provider's own page, its redirect /c/callback/<provider> on APP_URL (EF14).
// A database failure → /c/done?result=failed, a provider not set up here → result=unavailable (the link stays open for both). Every
// answer is no-store and noindex. Logs carry a code and the client id: never the token or the state.
export async function POST(request: Request, { params }: RouteContext<"/c/[token]/start">) {
  if (inviteBlocked(request.headers)) return inviteTooMany();
  const admin = createAdminSupabase();
  let invite;
  try {
    invite = await resolveInvite(admin, (await params).token);
  } catch (error) {
    console.error("connect invite: not resolved", { code: failureCode(error) });
    return inviteDone(request, "failed");
  }
  if (!invite) {
    inviteMissed(request.headers);
    return inviteDone(request);
  }

  const { data: state, error } = await admin.rpc("connect_invite_state", { p_invite_id: invite.id });
  if (error) {
    console.error("connect invite: no state", { code: `DB_${error.code ?? "unknown"}`, clientId: invite.client_id });
    return inviteDone(request, "failed", invite.provider);
  }
  if (!state) return inviteDone(request); // used, cancelled or expired since the lookup

  try {
    return inviteRedirect(await INVITE_STARTERS[invite.provider].start({ scopes: invite.scopes, state, redirectUri: appUrl(inviteCallbackPath(invite.provider)) }));
  } catch (error) {
    // the provider is not set up here (no OAuth client, no APP_URL): the link stays open for when it is
    console.error("connect invite: not started", { code: failureCode(error), clientId: invite.client_id });
    return inviteDone(request, "unavailable", invite.provider);
  }
}
