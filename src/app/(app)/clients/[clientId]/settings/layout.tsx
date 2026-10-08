import { SettingsSections } from "@/components/client-sections";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";

export default async function SettingsLayout({ children, params }: LayoutProps<"/clients/[clientId]/settings">) {
  const clientId = parseId((await params).clientId);
  const [roles, client] = await Promise.all([getMemberRoles(), getClient(clientId)]);
  const billing = canManageBilling(roles, client.agency_id);
  return (
    <div className="flex flex-col gap-6">
      <h1 className="page-title">Settings</h1>
      <SettingsSections clientId={clientId} billing={billing} />
      {children}
    </div>
  );
}
