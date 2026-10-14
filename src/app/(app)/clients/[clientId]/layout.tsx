import { UsageNotice } from "@/components/usage-notice";
import { getClient, parseId } from "@/lib/data/load";
import { getEntitlements } from "@/lib/plans/entitlements";

// The client's pages are reached from the sidebar, whose switcher names the client; each page's header says where it sits (PageHeader's back
// link, Task 96e). Above the page: how much of the month's allowance is used, on every page only at 90% or more (Home and Plan say it from
// 80%). The entitlements read is shared (cache) with every gated page of the same render; getClient answers 404 for a client the user
// cannot reach.
export default async function ClientLayout({ children, params }: LayoutProps<"/clients/[clientId]">) {
  const clientId = parseId((await params).clientId);
  const [, { usage }] = await Promise.all([getClient(clientId), getEntitlements(clientId)]);
  return (
    <div className="flex flex-col gap-6">
      <UsageNotice usage={usage} band="high" />
      {children}
    </div>
  );
}
