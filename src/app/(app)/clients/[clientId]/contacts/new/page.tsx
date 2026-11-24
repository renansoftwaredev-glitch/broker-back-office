import { PageHeader } from "@/components/page-header";
import { ContactForm } from "@/components/contact-form";
import { getClient, parseId, row, rows } from "@/lib/data/load";
import { toFieldDefs } from "@/lib/fields/form";
import { isFundingPack } from "@/lib/funding/authorizations";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Add contact" };

export default async function NewContactPage({ params }: PageProps<"/clients/[clientId]/contacts/new">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [client, defs, inUse] = await Promise.all([
    getClient(clientId),
    supabase.from("field_definitions").select("key, label, type, options, required").eq("client_id", clientId).eq("object", "contact").order("position"),
    supabase.rpc("client_tags_in_use", { p_client_id: clientId }), // QF-2 review I1: the picker offers the tags in use too
  ]);
  const fields = toFieldDefs(rows(defs, "load the custom fields"));
  const tags = [...new Set([...client.tag_options, ...(row(inUse, "load the tags in use") ?? [])])];
  return (
    <div className="flex flex-col gap-4">
      <PageHeader back={{ href: `/clients/${clientId}/contacts`, label: "Contacts" }} title="Add contact" />
      <ContactForm clientId={clientId} fields={fields} tagOptions={tags} dobInVault={isFundingPack(client.pack_key)} />
    </div>
  );
}
