import { FileStack } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { BulkSendForm } from "@/components/bulk-send-form";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { getClientPowers, getDemoClient, parseId, rows } from "@/lib/data/load";
import { DEMO_WORDS } from "@/lib/demo/words";
import { getClientTeam } from "@/lib/data/team";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Send to many" };

type Role = { position: number; role: string; signer: "contact" | { user_id: string } | { name: string; email: string } };

// "Send to many" (Task 87, EN175): one template to many contacts, each their own document with their own values. Only templates the contact
// signs are offered (the database refuses others, SG019). Owners and admins send; staff see who it would reach. Row-level security decides
// what the member reads.
export default async function BulkSendPage({ params }: PageProps<"/clients/[clientId]/documents/bulk/new">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [powers, team, templateRows, listRows, fieldRows, demo] = await Promise.all([
    getClientPowers(clientId),
    getClientTeam(clientId),
    supabase.from("signing_templates").select("id, name, roles").eq("client_id", clientId).is("archived_at", null).order("name").order("id"),
    supabase.from("segments").select("id, name").eq("client_id", clientId).order("name"),
    supabase.from("field_definitions").select("object, key, label, type, options").eq("client_id", clientId).eq("object", "contact"),
    getDemoClient(clientId), // DS-10 (C551): a typed demo client sends nothing, so no form, for every role
  ]);
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const all = rows(templateRows, "load the templates").map((t) => ({ ...t, roles: (t.roles as Role[] | null) ?? [] }));
  // the signers in words, in order: "Signs: 1. Client (the contact), then 2. Owner (Pat Rivera)"
  const templates = all
    .filter((t) => t.roles.some((r) => r.signer === "contact"))
    .map((t) => ({
      id: t.id,
      name: t.name,
      signers: `Signs: ${[...t.roles]
        .sort((a, b) => a.position - b.position)
        .map((r) => `${r.position}. ${r.role} (${r.signer === "contact" ? "each contact" : "user_id" in r.signer ? (emails.get(r.signer.user_id) ?? "a team member") : r.signer.name})`)
        .join(", then ")}. Values filled in from the record are each contact's own.`,
    }));
  const base = `/clients/${clientId}/documents`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        back={{ href: base, label: "Documents" }}
        title="Send to many"
        intro="One template to many contacts. Each gets their own document with their own details filled in, and every email follows the sending rules."
      />
      {demo ? (
        <p className="meta">{DEMO_WORDS.noLive}</p>
      ) : templates.length === 0 ? (
        <EmptyState icon={FileStack} title="No template that each contact signs">
          {all.length > 0 ? "Send to many uses a template the contact signs. " : ""}
          <AppLink href={`${base}/templates`}>Open the templates</AppLink>
          {powers.admin ? " and make one with the contact as a signer." : ", or ask an owner or admin to make one."}
        </EmptyState>
      ) : (
        <BulkSendForm
          clientId={clientId}
          templates={templates}
          lists={rows(listRows, "load the saved lists")}
          fields={rows(fieldRows, "load the custom fields")}
          canSend={powers.admin}
        />
      )}
    </div>
  );
}
