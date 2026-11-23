import { TopBarDialer } from "@/components/dialer";
import { twilioOff } from "@/lib/automation/content";
import { PhoneProvider } from "@/components/phone";
import { UsageNotice } from "@/components/usage-notice";
import { callReadiness } from "@/lib/calls/ready";
import { AppLink } from "@/components/app-link";
import { canManageBilling, getAiOff, getClient, getDemoClient, getMemberRoles, parseId } from "@/lib/data/load";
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
  const supabase = createServerSupabase();
  const [client, { usage }, calling, roles, demo, aiOff] = await Promise.all([
    getClient(clientId),
    getEntitlements(clientId),
    supabase.then((db) => callReadiness(db, clientId)).catch(() => null),
    getMemberRoles(),
    // DS-7 (C537): a demo prospect's client; its contacts hold 555-01xx numbers and a call rang the owner's own phone. DS-9 (C541): asked of
    // client_is_demo, so every member who reaches the client is told (demo_prospects is owner-read); the server refuses its calls anyway.
    // shortcut: a failed read shows the phone button, as before DS-7
    getDemoClient(clientId).catch(() => false),
    // AIO-1 B3: every member sees "AI off" on the client; shortcut: a failed read shows nothing, as before AIO-1 (the doors still refuse)
    getAiOff(clientId).catch(() => false),
  ]);
  const admin = canManageBilling(roles, client.agency_id);
  return (
    <PhoneProvider clientId={clientId} register={!!calling && !calling.demo && calling.missing === null && calling.ways.includes("browser")}>
      {/* no phone button for credit repair, whose texts go through GoHighLevel only (fix round 1, m4; Ruling EN962: funding has one), nor for a demo client */}
      {calling && !demo && !twilioOff(client.pack_key) && <TopBarDialer clientId={clientId} ready={calling} admin={admin} />}
      <div className="flex flex-col gap-6">
        {aiOff && (
          <p role="status" className="rounded-md border border-warning/50 bg-warning-soft/40 px-4 py-2.5 text-sm" data-testid="ai-off-notice">
            <span className="font-semibold">AI off.</span> Nothing AI does runs for this client until an owner or admin turns it back on
            {admin ? <> in <AppLink href={`/clients/${clientId}/settings/ai`}>Settings, AI</AppLink>.</> : " in Settings, AI."}
          </p>
        )}
        <UsageNotice usage={usage} band="high" />
        {children}
      </div>
    </PhoneProvider>
  );
}
