import { PageHeader } from "@/components/page-header";
import { ContactForm } from "@/components/contact-form";
import { getClient, parseId, rows } from "@/lib/data/load";
import { toFieldDefs } from "@/lib/fields/form";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Add contact" };

export default async function NewContactPage({ params }: PageProps<"/clients/[clientId]/contacts/new">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [client, defs] = await Promise.all([
    getClient(clientId),
    supabase.from("field_definitions").select("key, label, type, options, required").eq("client_id", clientId).eq("object", "contact").order("position"),
  ]);
  const fields = toFieldDefs(rows(defs, "load the custom fields"));
  return (
    <div className="flex flex-col gap-4">
      <PageHeader back={{ href: `/clients/${clientId}/contacts`, label: "Contacts" }} title="Add contact" />
      <ContactForm clientId={clientId} fields={fields} tagOptions={client.tag_options} />
    </div>
  );
}
