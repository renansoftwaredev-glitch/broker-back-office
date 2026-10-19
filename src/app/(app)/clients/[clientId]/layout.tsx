import { TopBarDialer } from "@/components/dialer";
import { isStatusOnly } from "@/lib/automation/content";
import { PhoneProvider } from "@/components/phone";
import { UsageNotice } from "@/components/usage-notice";
import { callReadiness } from "@/lib/calls/ready";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getEntitlements } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

// The client's pages are reached from the sidebar, whose switcher names the client; each page's header says where it sits (PageHeader's back
// link, Task 96e). Above the page: how much of the month's allowance is used, on every page only at 90% or more (Home and Plan say it from
// 80%). The entitlements read is shared (cache) with every gated page of the same render; getClient answers 404 for a client the user
// cannot reach. Task R4b-2: the client's calls in this browser (PhoneProvider) live here, so a call goes on while the person moves between the
// client's pages; it registers for calls in only for a person who takes calls in the browser on a client that can call (never a demo
// agency), and a failed read only leaves it unregistered. Task R4b-4: the top bar's phone button (TopBarDialer) lives here too, inside the
// PhoneProvider, so its calls run as any Call press; a failed read leaves it out.
export default async function ClientLayout({ children, params }: LayoutProps<"/clients/[clientId]">) {
  const clientId = parseId((await params).clientId);
  const [client, { usage }, calling, roles] = await Promise.all([
    getClient(clientId),
    getEntitlements(clientId),
    createServerSupabase().then((supabase) => callReadiness(supabase, clientId)).catch(() => null),
    getMemberRoles(),
  ]);
  return (
    <PhoneProvider clientId={clientId} register={!!calling && !calling.demo && calling.missing === null && calling.ways.includes("browser")}>
      {/* no phone button for funding and credit repair, whose texts go through GoHighLevel only (fix round 1, m4) */}
      {calling && !isStatusOnly(client.pack_key) && <TopBarDialer clientId={clientId} ready={calling} admin={canManageBilling(roles, client.agency_id)} />}
      <div className="flex flex-col gap-6">
        <UsageNotice usage={usage} band="high" />
        {children}
      </div>
    </PhoneProvider>
  );
}
