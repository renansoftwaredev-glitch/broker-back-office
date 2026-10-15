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
  resolveInvite,
} from "@/lib/connectors/invites";
import { createAdminSupabase } from "@/lib/supabase/admin";

// POST /c/<token>/start (engine Task 69): the connect invite page's one button. Outside the proxy (src/proxy.ts): no sign-in, no cookie;
// the token is the only check. In order:
//   1. a caller with too many dead links this minute → 429 (only misses count);
//   2. the open invite for the token (connect_invite_resolve: unused, not cancelled, not expired, its client live) → else 404, counted;
//   3. a fresh 10-minute state bound to the invite (connect_invite_state; it replaces the invite's earlier one);
//   4. 303 to the provider's own page, its redirect /c/callback/<provider> on APP_URL (EF14).
// Every answer is no-store and noindex. Logs carry a code and the client id: never the token or the state.
export async function POST(request: Request, { params }: RouteContext<"/c/[token]/start">) {
  if (inviteBlocked(request.headers)) return inviteTooMany();
  const admin = createAdminSupabase();
  let invite;
  try {
    invite = await resolveInvite(admin, (await params).token);
  } catch (error) {
    console.error("connect invite: not resolved", { code: failureCode(error) });
    return inviteFailed();
  }
  if (!invite) {
    inviteMissed(request.headers);
    return inviteText(404, INVITE_GONE);
  }

  const { data: state, error } = await admin.rpc("connect_invite_state", { p_invite_id: invite.id });
  if (error) {
    console.error("connect invite: no state", { code: `DB_${error.code ?? "unknown"}`, clientId: invite.client_id });
    return inviteFailed();
  }
  if (!state) return inviteText(404, INVITE_GONE); // used, cancelled or expired since the lookup

  const starter = INVITE_STARTERS[invite.provider];
  try {
    return inviteRedirect(await starter.start({ scopes: invite.scopes, state, redirectUri: appUrl(inviteCallbackPath(invite.provider)) }));
  } catch (error) {
    // the provider is not set up here (no OAuth client, no APP_URL): the link stays open for when it is
    console.error("connect invite: not started", { code: failureCode(error), clientId: invite.client_id });
    return inviteText(503, `${starter.label} cannot be connected right now. Please try again later.`);
  }
}
