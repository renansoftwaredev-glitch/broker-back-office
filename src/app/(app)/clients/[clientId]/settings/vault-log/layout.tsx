import { notFound } from "next/navigation";
import { FundingOnly } from "@/components/funding-only";
import { getClient, getClientPowers, parseId } from "@/lib/data/load";
import { isFundingPack } from "@/lib/funding/authorizations";

// This tab is for funding and credit-repair clients, for owners and admins.
// Task 99: checked here, above this tab's loading state, so the address answers 404. The page checks the same; a check only inside the page
// would come after the loading state had started the response with 200.
export default async function Layout({ children, params }: LayoutProps<"/clients/[clientId]/settings/vault-log">) {
  const id = parseId((await params).clientId);
  const [client, powers] = await Promise.all([getClient(id), getClientPowers(id)]);
  if (!isFundingPack(client.pack_key)) return <FundingOnly clientId={client.id} what="Vault access logs" />; // Task 98-4e: said, not a 404
  if (!powers.admin) notFound();
  return children;
}
