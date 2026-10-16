import { notFound } from "next/navigation";
import { getClientPowers, parseId } from "@/lib/data/load";

// This tab is for owners and admins of the client (client_powers).
// Task 99: checked here, above this tab's loading state, so the address answers 404. The page checks the same; a check only inside the page
// would come after the loading state had started the response with 200.
export default async function Layout({ children, params }: LayoutProps<"/clients/[clientId]/settings/payments">) {
  if (!(await getClientPowers(parseId((await params).clientId))).admin) notFound();
  return children;
}
