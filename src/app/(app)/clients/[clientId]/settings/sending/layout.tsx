import { notFound } from "next/navigation";
import { getClient, getOwnAccount, parseId } from "@/lib/data/load";

// Settings → Sending is Trifecta's own account's only (Task R6c-2 fix round 1, EN456 I1), by the database's own test: any other account
// answers 404, as the menu never offers it there. Checked here, above this tab's loading state, so the address answers 404 (Task 99).
export default async function Layout({ children, params }: LayoutProps<"/clients/[clientId]/settings/sending">) {
  const clientId = parseId((await params).clientId);
  const client = await getClient(clientId);
  if (!(await getOwnAccount(clientId, client.pack_key))) notFound();
  return children;
}
