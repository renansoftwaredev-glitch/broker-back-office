import { InviteHeading } from "@/components/connect-invite-page";
import { INVITE_GONE } from "@/lib/connectors/invites";

// Every dead invite link reads the same (unknown, used, cancelled, expired, or a callback that does not finish), so the page tells nobody
// which it was.
export default function ConnectInviteNotFound() {
  const [title, text] = INVITE_GONE.split(". ");
  return <InviteHeading title={title!} text={text!} />;
}
