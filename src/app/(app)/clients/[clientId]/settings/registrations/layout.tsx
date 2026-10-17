import { FundingOnly } from "@/components/funding-only";
import { getClient, parseId } from "@/lib/data/load";
import { isFundingPack } from "@/lib/funding/authorizations";

// This tab is for funding and credit-repair clients; any other client is told so (Task 98-4e), never a bare 404.
// Task 99: checked here, above this tab's loading state, so the address answers 404. The page checks the same; a check only inside the page
// would come after the loading state had started the response with 200.
export default async function Layout({ children, params }: LayoutProps<"/clients/[clientId]/settings/registrations">) {
  const client = await getClient(parseId((await params).clientId));
  if (!isFundingPack(client.pack_key)) return <FundingOnly clientId={client.id} what="State registrations" />;
  return children;
}
