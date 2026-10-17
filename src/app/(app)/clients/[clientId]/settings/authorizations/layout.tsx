import { notFound } from "next/navigation";
import { FundingOnly } from "@/components/funding-only";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { isFundingPack } from "@/lib/funding/authorizations";

// This tab is for funding and credit-repair clients, for owners and admins of the agency (FR7).
// Task 99: checked here, above this tab's loading state, so the address answers 404. The page checks the same; a check only inside the page
// would come after the loading state had started the response with 200.
export default async function Layout({ children, params }: LayoutProps<"/clients/[clientId]/settings/authorizations">) {
  const [client, roles] = await Promise.all([getClient(parseId((await params).clientId)), getMemberRoles()]);
  if (!isFundingPack(client.pack_key)) return <FundingOnly clientId={client.id} what="Authorization texts" />; // Task 98-4e: said, not a 404
  if (!canManageBilling(roles, client.agency_id)) notFound();
  return children;
}
