import { LocationsEditor } from "@/components/locations-editor";
import { formatPhone } from "@/lib/contacts/phone";
import { canManageBilling, getClient, getMemberRoles, parseId, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Location settings" };

export default async function LocationsSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/locations">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [client, roles, locations] = await Promise.all([
    getClient(clientId),
    getMemberRoles(),
    supabase.from("locations").select("id, name, address, phone, timezone").eq("client_id", clientId).order("id"),
  ]);
  // The same list the settings action accepts (see timeZone in lib/actions/common.ts).
  const timeZones = [...Intl.supportedValuesOf("timeZone"), "UTC"];
  return (
    <LocationsEditor
      clientId={clientId}
      clientTimeZone={client.timezone}
      timeZones={timeZones}
      locations={rows(locations, "load the locations").map((location) => ({ ...location, phone: formatPhone(location.phone) }))}
      readOnly={!canManageBilling(roles, client.agency_id)} // staff: the database refuses their settings writes
    />
  );
}
