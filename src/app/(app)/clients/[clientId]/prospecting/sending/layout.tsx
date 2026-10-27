import { notFound } from "next/navigation";
import { getClient, getOwnAccount, parseId } from "@/lib/data/load";

// Sending today is Trifecta's own account's only (Task R6c-4; the same guard as Settings → Sending, Task R6c-2 fix round 1, EN456 I1), by the
// database's own test: any other account answers 404. Checked here, above this page's loading state, so the address answers 404 (Task 99).
export default async function Layout({ children, params }: LayoutProps<"/clients/[clientId]/prospecting/sending">) {
  const clientId = parseId((await params).clientId);
  const client = await getClient(clientId);
  if (!(await getOwnAccount(clientId, client.pack_key))) notFound();
  return children;
}
