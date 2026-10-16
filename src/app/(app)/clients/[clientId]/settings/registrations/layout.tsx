import { notFound } from "next/navigation";
import { getClient, parseId } from "@/lib/data/load";
import { isFundingPack } from "@/lib/funding/authorizations";

// This tab is for funding and credit-repair clients.
// Task 99: checked here, above this tab's loading state, so the address answers 404. The page checks the same; a check only inside the page
// would come after the loading state had started the response with 200.
export default async function Layout({ children, params }: LayoutProps<"/clients/[clientId]/settings/registrations">) {
  if (!isFundingPack((await getClient(parseId((await params).clientId))).pack_key)) notFound();
  return children;
}
