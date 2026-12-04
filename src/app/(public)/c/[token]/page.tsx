import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { InviteFacts, InviteHeading } from "@/components/connect-invite-page";
import { buttonVariants } from "@/components/ui/button";
import { getBrand } from "@/lib/brand";
import { INVITE_STARTERS, inviteBlocked, inviteMissed, invitePath, resolveInvite } from "@/lib/connectors/invites";
import { createAdminSupabase } from "@/lib/supabase/admin";

// /c/<token> (engine Task 69): the connect invite link. No account, no sign-in: the token is the only check (connect_invite_resolve). The
// page names the business and the provider and says what the connection is for; nothing else of the client. Reading it records nothing (a
// link scanner GETs it): the one button posts to /c/<token>/start, which works without JavaScript. A dead link, of any kind, is the same 404.
export default async function ConnectInvitePage({ params }: PageProps<"/c/[token]">) {
  const { token } = await params;
  const asked = await headers();
  if (inviteBlocked(asked)) {
    return <InviteHeading title="Too many tries" text="Wait a minute, then open the link again." />;
  }
  const invite = await resolveInvite(createAdminSupabase(), token);
  if (!invite) {
    inviteMissed(asked);
    notFound();
  }
  const starter = INVITE_STARTERS[invite.provider];
  return (
    <>
      <InviteHeading title={`Connect ${starter.label} for ${invite.business}`} text={`This lets ${(await getBrand()).name} ${starter.uses}.`} />
      <form method="post" action={`${invitePath(token)}/start`}>
        <button type="submit" className={buttonVariants({ size: "lg" }) + " min-h-11 w-full px-5 text-base"}>
          Continue to {starter.label}
        </button>
      </form>
      <InviteFacts provider={starter.label} business={invite.business} />
    </>
  );
}
