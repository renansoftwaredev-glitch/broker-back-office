import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { type EditorTemplate, SigningFieldEditor } from "@/components/signing-field-editor";
import { getClientPowers, getUserId, parseId, row, signingContracts } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { EXCLUDED_KINDS } from "@/lib/signing/disclosure";
import { rolesSchema } from "@/lib/signing/signers";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Template" };

// One signing template (engine Task 85b), "new" for a template not saved yet: its document, signers and fields in the field editor. Owners
// and admins only (staff are sent back to the list's words: they send templates, they do not change them); the database checks again.
export default async function TemplatePage({ params, searchParams }: PageProps<"/clients/[clientId]/documents/templates/[templateId]">) {
  const route = await params;
  const clientId = parseId(route.clientId);
  const isNew = route.templateId === "new";
  const id = isNew ? null : parseId(route.templateId);
  const saved = (await searchParams).saved === "1";
  const supabase = await createServerSupabase();
  const [powers, userId, team, found] = await Promise.all([
    getClientPowers(clientId),
    getUserId(),
    getClientTeam(clientId),
    id === null
      ? null
      : supabase
          .from("signing_templates")
          .select("id, name, title, document_id, roles, expires_in_days, remind_every_days, signing_fields(signer_position, kind, page, x, y, w, h, required, label, prefill)")
          .eq("client_id", clientId)
          .eq("id", id)
          .is("archived_at", null)
          .maybeSingle(),
  ]);
  if (!powers.admin) notFound();
  const template = found === null ? null : (row(found, "load the template") ?? notFound());
  const contracts = await signingContracts(supabase, clientId, powers.vault, userId);
  const roles = template ? rolesSchema.safeParse(template.roles) : null;
  const editing: EditorTemplate | null =
    template && roles?.success
      ? {
          id: template.id,
          name: template.name,
          title: template.title,
          document_id: template.document_id,
          roles: roles.data,
          expires_in_days: template.expires_in_days,
          remind_every_days: template.remind_every_days,
          fields: [...template.signing_fields].map((f) => ({ ...f, kind: f.kind as EditorTemplate["fields"][number]["kind"], x: Number(f.x), y: Number(f.y), w: Number(f.w), h: Number(f.h) })),
        }
      : null;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-2">
        <AppLink href={`/clients/${clientId}/documents/templates`} className="w-fit text-sm">Back to templates</AppLink>
        <h1 className="page-title min-w-0 break-words">{template ? template.name : "New template"}</h1>
        {saved && (
          <p role="status" className="text-sm font-medium">
            Saved the template. Send it from a contact or a deal, or from a workflow step.
          </p>
        )}
      </div>
      <SigningFieldEditor
        clientId={clientId}
        template={editing}
        contracts={contracts}
        team={team.map((m) => ({ userId: m.userId, email: m.email }))}
        excluded={EXCLUDED_KINDS}
      />
    </div>
  );
}
