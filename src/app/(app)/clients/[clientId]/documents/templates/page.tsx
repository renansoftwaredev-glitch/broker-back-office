import { FileStack } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { ArchiveTemplateButton } from "@/components/signing-buttons";
import { buttonVariants } from "@/components/ui/button";
import { getClient, getClientPowers, parseId, rows } from "@/lib/data/load";
import { formatDateTime } from "@/lib/format";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Templates" };

// The client's signing templates (engine Task 85b): a saved document with who signs it and the fields each fills. Owners and admins make,
// change and archive them; anyone on the client sends one from a contact or a deal, or a workflow does ("Send a document for signature").
// Row-level security limits the list to clients the member reaches.
export default async function TemplatesPage({ params }: PageProps<"/clients/[clientId]/documents/templates">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [client, powers, list] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    supabase.from("signing_templates").select("id, name, title, roles, updated_at, signing_fields(count)").eq("client_id", clientId).is("archived_at", null).order("name").order("id"),
  ]);
  const templates = rows(list, "load the templates");
  const base = `/clients/${clientId}/documents/templates`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <AppLink href={`/clients/${clientId}/documents`} className="w-fit text-sm">Back to documents</AppLink>
        <h1 className="page-title">Templates</h1>
        <p className="meta">A template is a document with its signers and fields placed, ready to send from a contact, a deal or a workflow.</p>
      </div>
      {powers.admin ? (
        <AppLink href={`${base}/new`} className={buttonVariants() + " w-fit"}>
          New template
        </AppLink>
      ) : (
        <p className="text-sm">Owners and admins make and change templates. You can send one from a contact or a deal.</p>
      )}
      {templates.length === 0 ? (
        <EmptyState icon={FileStack} title="No templates yet">
          {powers.admin ? "Choose New template, pick a contract and place its fields." : "Ask an owner or admin to make one."}
        </EmptyState>
      ) : (
        <div className="card overflow-x-auto p-4">
          <table className="w-full min-w-[32rem] text-sm">
            <caption className="sr-only">Signing templates</caption>
            <thead>
              <tr className="text-left">
                <th scope="col" className="py-2 pr-3 font-medium">Name</th>
                <th scope="col" className="py-2 pr-3 font-medium">Signers</th>
                <th scope="col" className="py-2 pr-3 font-medium">Fields</th>
                <th scope="col" className="py-2 pr-3 font-medium">Changed</th>
                {powers.admin && <th scope="col" className="py-2 font-medium"><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {templates.map((t) => (
                <tr key={t.id} className="border-t align-top">
                  <td className="py-2 pr-3 [overflow-wrap:anywhere]">
                    {powers.admin ? <AppLink href={`${base}/${t.id}`}>{t.name}</AppLink> : t.name}
                    <span className="meta block">{t.title}</span>
                  </td>
                  <td className="py-2 pr-3">{Array.isArray(t.roles) ? t.roles.length : 0}</td>
                  <td className="py-2 pr-3">{t.signing_fields[0]?.count ?? 0}</td>
                  <td className="py-2 pr-3">{formatDateTime(t.updated_at, client.timezone)}</td>
                  {powers.admin && (
                    <td className="py-2">
                      <ArchiveTemplateButton clientId={clientId} templateId={t.id} name={t.name} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
