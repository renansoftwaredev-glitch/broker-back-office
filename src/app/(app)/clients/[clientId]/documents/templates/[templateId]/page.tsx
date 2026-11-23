import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { type EditorTemplate, SigningFieldEditor } from "@/components/signing-field-editor";
import { getClientPowers, getUserId, parseId, row, signingContracts } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { EXCLUDED_KINDS } from "@/lib/signing/disclosure";
import { writtenSchema } from "@/lib/signing/document";
import { rolesSchema } from "@/lib/signing/signers";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Template" };

// One signing template (engine Task 85b), "new" for a template not saved yet: its document, signers and fields in the field editor. Owners
// and admins only (staff are sent back to the list's words: they send templates, they do not change them); the database checks again.
// Task 88: a template written in the app opens with its content and logo, and the page says its version.
export default async function TemplatePage({ params, searchParams }: PageProps<"/clients/[clientId]/documents/templates/[templateId]">) {
  const route = await params;
  const clientId = parseId(route.clientId);
  const isNew = route.templateId === "new";
  const id = isNew ? null : parseId(route.templateId);
  const saved = (await searchParams).saved === "1";
  const supabase = await createServerSupabase();
  const [powers, userId, team, found, written] = await Promise.all([
    getClientPowers(clientId),
    getUserId(),
    getClientTeam(clientId),
    id === null
      ? null
      : supabase
          .from("signing_templates")
          .select("id, name, title, document_id, roles, expires_in_days, remind_every_days, version, revision, signing_fields(signer_position, kind, page, x, y, w, h, required, label, prefill, options)")
          .eq("client_id", clientId)
          .eq("id", id)
          .is("archived_at", null)
          .maybeSingle(),
    id === null ? null : supabase.from("signing_template_contents").select("content, logo").eq("client_id", clientId).eq("template_id", id).maybeSingle(),
  ]);
  if (!powers.admin) notFound();
  const template = found === null ? null : (row(found, "load the template") ?? notFound());
  const contracts = await signingContracts(supabase, clientId, powers.vault, userId);
  const roles = template ? rolesSchema.safeParse(template.roles) : null;
  const stored = written === null ? null : row(written, "load the written document");
  const content = stored ? writtenSchema.safeParse(stored.content) : null;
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
          fields: [...template.signing_fields].map((f) => ({ ...f, kind: f.kind as EditorTemplate["fields"][number]["kind"], options: f.options as string[] | null, x: Number(f.x), y: Number(f.y), w: Number(f.w), h: Number(f.h) })),
          content: content?.success ? content.data : null,
          logo: stored?.logo ? Buffer.from(stored.logo.replace(/^\\x/, ""), "hex").toString("base64") : null,
          revision: template.revision, // Task ES-2b: the editor saves as you go from this one
        }
      : null;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-2">
        <PageHeader
          back={{ href: `/clients/${clientId}/documents/templates`, label: "Templates" }}
          title={template ? template.name : "New template"}
          intro={template ? `Version ${template.version}. Documents already sent keep the version they were sent with.` : undefined}
        />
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
