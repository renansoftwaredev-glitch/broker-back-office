import { notFound } from "next/navigation";
import { FundingOnly } from "@/components/funding-only";
import { getClient, getClientPowers, parseId } from "@/lib/data/load";

// This tab is for funding clients, for owners and admins with the money power.
// Task 99: checked here, above this tab's loading state, so the address answers 404. The page checks the same; a check only inside the page
// would come after the loading state had started the response with 200.
export default async function Layout({ children, params }: LayoutProps<"/clients/[clientId]/settings/fees">) {
  const id = parseId((await params).clientId);
  const [client, powers] = await Promise.all([getClient(id), getClientPowers(id)]);
  if (client.pack_key !== "funding") return <FundingOnly clientId={client.id} what="Default fees" />; // Task 98-4e: said, not a 404
  if (!powers.admin || !powers.money) notFound();
  return children;
}
