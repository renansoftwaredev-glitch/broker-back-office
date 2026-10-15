import { notFound } from "next/navigation";
import { InviteHeading } from "@/components/connect-invite-page";
import { INVITE_STARTERS, isInviteProvider } from "@/lib/connectors/invites";

// /c/done (engine Task 69): where an invite's callback sends the client, so the provider's code leaves the address bar. It says only what
// the address says (anyone can type it, and it reads nothing): connected, not connected (Cancel on the provider's page; the link still
// works), or could not connect (the link is spent; a new one is needed). Anything else is the dead link's 404.
const WORDS = {
  connected: (label: string) => ({ title: `${label} is connected`, text: "Thank you. You can close this page." }),
  cancelled: (label: string) => ({ title: `${label} is not connected`, text: "Nothing was connected. To try again, open the link you were sent once more." }),
  failed: (label: string) => ({ title: `${label} could not be connected`, text: "Something went wrong on our side. Ask for a new link to try again." }),
} as const;

export default async function ConnectInviteDone({ searchParams }: PageProps<"/c/done">) {
  const { result, provider } = await searchParams;
  if (typeof result !== "string" || !Object.hasOwn(WORDS, result) || !isInviteProvider(provider)) notFound();
  const { title, text } = WORDS[result as keyof typeof WORDS](INVITE_STARTERS[provider].label);
  return <InviteHeading title={title} text={text} />;
}
