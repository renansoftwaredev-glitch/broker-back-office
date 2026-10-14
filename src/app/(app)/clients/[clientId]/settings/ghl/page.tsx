import { GhlConnection } from "@/components/ghl-connection";
import { canManageBilling, getClient, getMemberRoles, parseId, row } from "@/lib/data/load";
import { formatDateTime } from "@/lib/format";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "GoHighLevel settings" };

export default async function GhlSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/ghl">) {
  const [client, roles] = await Promise.all([getClient(parseId((await params).clientId)), getMemberRoles()]);
  const supabase = await createServerSupabase();
  // Never the token: it is in Vault, and this page has no way to read it.
  const connection = row(
    await supabase.from("ghl_connections").select("ghl_location_id, status, last_checked_at").eq("client_id", client.id).maybeSingle(),
    "load the GoHighLevel connection",
  );
  return (
    <GhlConnection
      clientId={client.id}
      locationId={connection?.ghl_location_id ?? ""}
      status={connection ? (connection.status === "invalid" ? "invalid" : "connected") : null}
      checkedAt={connection?.last_checked_at ? formatDateTime(connection.last_checked_at, client.timezone) : null}
      readOnly={!canManageBilling(roles, client.agency_id)} // staff: saving is owner/admin-only (requireClientAdmin)
    />
  );
}
