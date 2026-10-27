import { notFound } from "next/navigation";
import { getClient, getOwnAccount, parseId } from "@/lib/data/load";

// Prospecting is Trifecta's own account's only (Task R6a-7, Ruling EN458; spec "Run kinds"), by the database's own test
// (private.is_trifecta_account through public.is_trifecta_account, as Settings → Sending's layout): every page under it answers 404 for any
// other account, and the menu never offers it there. The database refuses every other account itself (OB001, OB018).
export default async function Layout({ children, params }: LayoutProps<"/clients/[clientId]/prospecting">) {
  const clientId = parseId((await params).clientId);
  const client = await getClient(clientId);
  if (!(await getOwnAccount(clientId, client.pack_key))) notFound();
  return children;
}
