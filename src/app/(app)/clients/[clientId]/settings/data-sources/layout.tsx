import { notFound } from "next/navigation";
import { getClient, getOwnAccount, parseId } from "@/lib/data/load";

// Settings → Data sources is Trifecta's own account's only (Task R6a-7, Ruling EN458), by the database's own test, as Settings → Sending
// (R6c-2 fix round 1, EN456 I1): any other account answers 404, above this tab's loading state, and the menu never offers it there.
export default async function Layout({ children, params }: LayoutProps<"/clients/[clientId]/settings/data-sources">) {
  const clientId = parseId((await params).clientId);
  const client = await getClient(clientId);
  if (!(await getOwnAccount(clientId, client.pack_key))) notFound();
  return children;
}
