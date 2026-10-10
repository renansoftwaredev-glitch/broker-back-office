import { ClientBreadcrumb } from "@/components/client-sections";
import { UsageNotice } from "@/components/usage-notice";
import { getClient, parseId } from "@/lib/data/load";
import { getEntitlements } from "@/lib/plans/entitlements";

// The client's pages are reached from the sidebar; the layout only shows where the page sits, and above the page how much of the month's
// allowance is used when that is near its cap. The entitlements read is shared (cache) with every gated page of the same request.
export default async function ClientLayout({ children, params }: LayoutProps<"/clients/[clientId]">) {
  const clientId = parseId((await params).clientId);
  const [client, { usage }] = await Promise.all([getClient(clientId), getEntitlements(clientId)]);
  return (
    <div className="flex flex-col gap-6">
      <ClientBreadcrumb clientId={client.id} name={client.name} />
      <UsageNotice usage={usage} />
      {children}
    </div>
  );
}
