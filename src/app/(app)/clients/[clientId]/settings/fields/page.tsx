import { FieldsEditor } from "@/components/fields-editor";
import { canManageBilling, getClient, getMemberRoles, parseId, rows } from "@/lib/data/load";
import { toFieldDefs } from "@/lib/fields/form";
import { OBJECTS } from "@/lib/settings/labels";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Field settings" };

export default async function FieldsSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/fields">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [client, roles, defRows] = await Promise.all([
    getClient(clientId),
    getMemberRoles(),
    supabase.from("field_definitions").select("id, object, key, label, type, options, required").eq("client_id", clientId).order("position").order("id"),
  ]);
  const readOnly = !canManageBilling(roles, client.agency_id); // staff: the database refuses their settings writes
  const defs = rows(defRows, "load the custom fields");
  // toFieldDefs keeps only the strings of the options; the id and object travel alongside.
  const fields = defs.map((def) => ({ ...toFieldDefs([def])[0]!, id: def.id, object: def.object }));
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">
        Custom fields appear on the forms for contacts, companies and opportunities, in this order. A field&apos;s key and type are fixed once it is created.
      </p>
      {OBJECTS.map(([object, label]) => (
        <FieldsEditor
          key={object}
          clientId={clientId}
          object={object}
          title={`${label} fields`}
          fields={fields.filter((field) => field.object === object)}
          readOnly={readOnly}
        />
      ))}
    </div>
  );
}
