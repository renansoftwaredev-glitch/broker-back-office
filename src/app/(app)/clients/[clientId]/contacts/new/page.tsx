import { AppLink } from "@/components/app-link";
import { ContactForm } from "@/components/contact-form";
import { getClient, parseId, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Add contact" };

export default async function NewContactPage({ params }: PageProps<"/clients/[clientId]/contacts/new">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [client, defs] = await Promise.all([
    getClient(clientId),
    supabase.from("field_definitions").select("key, label, type, options, required").eq("client_id", clientId).eq("object", "contact").order("position"),
  ]);
  const fields = rows(defs, "load the custom fields").map((def) => ({
    key: def.key,
    label: def.label,
    type: def.type,
    options: Array.isArray(def.options) ? def.options.filter((o): o is string => typeof o === "string") : [],
    required: def.required,
  }));
  return (
    <div className="flex flex-col gap-4">
      <div>
        <AppLink href={`/clients/${clientId}/contacts`} className="text-sm">Back to contacts</AppLink>
        <h1 className="mt-2 text-2xl font-semibold">Add contact</h1>
      </div>
      <ContactForm clientId={clientId} fields={fields} tagOptions={client.tag_options} />
    </div>
  );
}
