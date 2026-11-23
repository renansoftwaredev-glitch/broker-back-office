import { SettingsNav, StaffSettingsNote } from "@/components/client-sections";
import { PageHeader } from "@/components/page-header";
import { getOwnAgencyClient } from "@/lib/clients/own-agency";
import { canManageBilling, getClient, getMemberRoles, getOwnAccount, parseId } from "@/lib/data/load";
import { settingsFor } from "@/lib/nav";

// Settings (Task 96f, direction §3.5): one header, then the Settings home's grouped list, or a settings page with Settings' own menu beside it.
// Owners and admins see every page of the client's pack; staff see the ones they may read (Access, Authorizations, the Vault log, Payments,
// Fees, Billing and Plan are for owners and admins only, as before). The same check makes each settings page read-only (A21).
export default async function SettingsLayout({ children, params }: LayoutProps<"/clients/[clientId]/settings">) {
  const clientId = parseId((await params).clientId);
  const [roles, client] = await Promise.all([getMemberRoles(), getClient(clientId)]);
  const admin = canManageBilling(roles, client.agency_id);
  const own = await getOwnAccount(clientId, client.pack_key); // Task R6c-2: Trifecta's own account's pages (Sending)
  const ownAgency = client.pack_key === "funding" && (await getOwnAgencyClient(clientId)); // Ruling EN970: the AI pages on our funding client
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Settings" intro="How this business is set up: details, connections, team and plan." />
      {/* Sync stays usable by staff (spec §8.1). */}
      {!admin && <StaffSettingsNote />}
      <div className="flex min-w-0 flex-col gap-6 lg:flex-row lg:gap-10">
        <SettingsNav clientId={clientId} groups={settingsFor({ admin, packKey: client.pack_key, own, ownAgency })} />
        <div className="flex min-w-0 flex-1 flex-col gap-6">{children}</div>
      </div>
    </div>
  );
}
