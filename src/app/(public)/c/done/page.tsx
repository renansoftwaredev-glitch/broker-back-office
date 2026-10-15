import { notFound } from "next/navigation";
import { InviteHeading } from "@/components/connect-invite-page";
import { INVITE_RESULTS, INVITE_STARTERS, type InviteResult, isInviteProvider } from "@/lib/connectors/invites";

// /c/done (engine Task 69): where the /c/ routes send the client, so the provider's code leaves the address bar. It says only what the
// address says (anyone can type it, and it reads nothing). Every result but "connected" tells the client what to do next; with no result
// it is the dead link's 404.
const AGAIN = "Open the link you were sent to try again.";
const WORDS: Record<InviteResult, (label: string) => { title: string; text: string }> = {
  connected: (label) => ({ title: `${label} is connected`, text: "Thank you. You can close this page." }),
  cancelled: (label) => ({ title: `${label} is not connected`, text: "Nothing was connected. To try again, open the link you were sent once more." }),
  failed: (label) => ({ title: `${label} could not be connected`, text: AGAIN }),
  scopes: (label) => ({ title: `${label} was not allowed to do anything`, text: "Open the link you were sent again and leave the boxes ticked." }),
  retry: (label) => ({
    title: `${label} is not connected`,
    text: "This try took too long or was started again somewhere else. Open the link you were sent once more. If it says the link is no longer active, ask for a new one.",
  }),
  unavailable: (label) => ({ title: `${label} cannot be connected right now`, text: "Please try again later. The link you were sent still works." }),
};

export default async function ConnectInviteDone({ searchParams }: PageProps<"/c/done">) {
  const { result, provider } = await searchParams;
  if (!(INVITE_RESULTS as readonly unknown[]).includes(result)) notFound();
  const label = isInviteProvider(provider) ? INVITE_STARTERS[provider].label : "Your account";
  const { title, text } = WORDS[result as InviteResult](label);
  return <InviteHeading title={title} text={text} />;
}
