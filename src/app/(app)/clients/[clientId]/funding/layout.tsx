import { notFound } from "next/navigation";
import { getClient, parseId } from "@/lib/data/load";

// The Funding pages are the funding pack's. Task 99: checked here, above their loading states, so another client's address answers 404.
// Each page checks the same; a check only inside a page would come after its loading state had started the response with 200.
export default async function FundingLayout({ children, params }: LayoutProps<"/clients/[clientId]/funding">) {
  if ((await getClient(parseId((await params).clientId))).pack_key !== "funding") notFound();
  return children;
}
