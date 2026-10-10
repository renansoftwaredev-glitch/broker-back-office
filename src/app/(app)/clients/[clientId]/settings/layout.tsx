import { SettingsSections } from "@/components/client-sections";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { isFundingPack } from "@/lib/funding/authorizations";

export default async function SettingsLayout({ children, params }: LayoutProps<"/clients/[clientId]/settings">) {
  const clientId = parseId((await params).clientId);
  const [roles, client] = await Promise.all([getMemberRoles(), getClient(clientId)]);
  const billing = canManageBilling(roles, client.agency_id); // owners and admins: the Access and Billing tabs
  return (
    <div className="flex flex-col gap-6">
      <h1 className="page-title">Settings</h1>
      <SettingsSections
        clientId={clientId}
        billing={billing}
        authorizations={billing && isFundingPack(client.pack_key)}
        registrations={isFundingPack(client.pack_key)}
        fees={billing && client.pack_key === "funding"}
      />
      {/* The same check makes each settings page read-only (A21); Sync stays usable by staff (spec §8.1). */}
      {!billing && <p className="meta">You can view these settings and start or cancel a GHL sync. Only owners and admins can change them.</p>}
      {children}
    </div>
  );
}
