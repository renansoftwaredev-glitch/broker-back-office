import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { type AssignmentItem, AssignForm, AssignmentList, PolicyForm, RetentionDocuments, type RetentionItem } from "@/components/grants/retention-forms";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Chip } from "@/components/ui/chip";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { dayIn, plural } from "@/lib/format";
import { loadRetention, type RetentionPolicy } from "@/lib/grants/data";
import { DOC_KIND_LABELS, type GrantDocKind } from "@/lib/grants/documents";
import { appliesWords, assignmentScope, BASIS_LABELS, EVENT_LABELS, keepView, periodWords, type RetentionBasis, type RetentionEvent, type RetentionRow } from "@/lib/grants/retention";
import { plainText } from "@/lib/grants/search";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Retention" };

const kindWords = (kind: string | null) => (kind !== null && Object.hasOwn(DOC_KIND_LABELS, kind) ? DOC_KIND_LABELS[kind as GrantDocKind] : "Other");
// "36 months (3 years) from the final financial report date"
const terms = (p: RetentionPolicy) => `${periodWords(p.period_months)} from the ${EVENT_LABELS[p.starts_on_event as RetentionEvent] ?? "event"} date`;

// Retention (grant spec §4.3.2, §10, §11; R4, F5; rulings T12-b, T12-c, T12-e; Task 20 review M-7): owners and admins only (staff get the house 404; the
// database refuses them too, GR004). The agency's rule library, which rules apply to each grant customer and document with the dates
// they count from, and each document's keep-until with its reasons: the policy that decided it and the date it counts from, every policy
// that applies, a legal hold, and whether it is due for disposal (grant_retention_documents, the database's own rule). No period is ever
// assumed: a document with no rule says so and is kept, and so is one whose date is not entered yet. Disposal is offered only on a document
// that is due, and needs the owner's or admin's note. A client off the funding pack is a 404, and so is the page for staff, before the plan
// is read (fix round 1, M5); an owner or admin without the grant desk gets the locked page. A rule can wait for an application to reach a
// stage ("Applications that reached Awarded"), and an application's own assignment is listed, dated and removed as that application's.
export default async function RetentionPage({ params }: PageProps<"/clients/[clientId]/grants/retention">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!admin) notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const { policies, assignments, workspaces, documents, applications } = await loadRetention(await createServerSupabase(), client.id, client.agency_id);
  const byId = new Map(policies.map((p) => [p.id, p]));
  const companyOf = new Map(workspaces.map((w) => [w.id, w.company]));
  const fileOf = new Map(documents.map((d) => [d.vault_document_id, d.file_name]));

  // the event date a document's assignment of a policy holds: the latest of the workspace's and its own, which gives the later date
  const eventDate = (doc: RetentionRow) => (policyId: number) =>
    assignments
      .filter((a) => a.policy_id === policyId && a.workspace_id === doc.workspace_id && (a.vault_document_id === null || a.vault_document_id === doc.vault_document_id))
      .reduce<string | null>((latest, a) => (a.event_date !== null && (latest === null || a.event_date > latest) ? a.event_date : latest), null);
  const items: RetentionItem[] = documents
    .map((d) => ({ id: d.vault_document_id, fileName: d.file_name, company: d.company, kind: kindWords(d.kind), view: keepView(d, byId, eventDate(d)), due: d.due }))
    .sort((a, b) => Number(b.due) - Number(a.due) || a.company.localeCompare(b.company, "en") || a.fileName.localeCompare(b.fileName, "en"));
  const due = items.filter((i) => i.due).length;
  const byWorkspace = (workspaceId: number): AssignmentItem[] =>
    assignments
      .filter((a) => a.workspace_id === workspaceId)
      .flatMap((a) => {
        const p = byId.get(a.policy_id);
        // a document no longer kept (disposed of) has nothing left to date or remove (fix round 1, M6)
        if (!p || (a.vault_document_id !== null && !fileOf.has(a.vault_document_id))) return [];
        // M-7: an application's own assignment is that application's, named by its grant, never the workspace's
        const application = a.application_id === null ? null : plainText(applications.get(a.application_id) ?? "") || "A grant application";
        const scope = assignmentScope(a.vault_document_id === null ? null : fileOf.get(a.vault_document_id)!, application);
        return [{
          workspaceId, company: companyOf.get(workspaceId) ?? "", policyId: p.id, rule: p.name, event: p.starts_on_event as RetentionEvent,
          terms: `${scope} · ${terms(p)}`, active: p.active, documentId: a.vault_document_id, applicationId: a.application_id, eventDate: a.event_date,
        }];
      });

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Retention"
        intro="How long each grant document is kept, and why. Each rule counts from the date of an event, and when several apply, the longest wins. A document with no rule, or whose date is not entered yet, is kept; a legal hold keeps it whatever the dates say. Nothing is disposed of until an owner or admin confirms it."
        meta={`${plural(policies.length, "rule")} · ${due > 0 ? `${plural(due, "document")} due for disposal` : "nothing due for disposal"}`}
      />

      <Section id="documents" title={`Documents (${items.length})`}>
        <RetentionDocuments items={items} />
      </Section>

      <Section id="rules" title={`Rules (${policies.length})`}>
        {policies.length === 0 ? (
          <p className="text-sm text-muted-foreground">No rules yet. Add the rules that bind your customers&apos; documents below: no period is assumed for you.</p>
        ) : (
          <ul className="flex flex-col" aria-label="Rules">
            {policies.map((p) => (
              <li key={p.id} aria-labelledby={`rule-${p.id}-name`} className="flex min-w-0 flex-col gap-1.5 border-b py-4 first:pt-0 last:border-b-0 last:pb-0">
                <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <h3 id={`rule-${p.id}-name`} className="min-w-0 font-medium [overflow-wrap:anywhere]">
                    {p.name}
                  </h3>
                  <Chip tone={p.active ? "success" : "neutral"}>{p.active ? "On" : "Off"}</Chip>
                </div>
                <p className="text-sm [overflow-wrap:anywhere]">
                  {BASIS_LABELS[p.basis as RetentionBasis] ?? "Rule"} · {terms(p)} · {appliesWords(p)}
                </p>
                {(p.citation || p.citation_url) && (
                  <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    Citation:{" "}
                    {p.citation_url ? (
                      <a href={p.citation_url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                        {p.citation ?? p.citation_url}
                      </a>
                    ) : (
                      p.citation
                    )}
                  </p>
                )}
                <p className="text-sm text-muted-foreground">
                  {p.active && p.approved_at ? `Turned on by an owner or admin, ${dayIn(p.approved_at, client.timezone)}` : "Off: it keeps no document until an owner or admin turns it on."}
                </p>
                <details className="pt-0.5">
                  <summary className="w-fit cursor-pointer text-sm font-medium underline-offset-2 hover:underline">Edit {p.name}</summary>
                  <div className="pt-3">
                    <PolicyForm clientId={client.id} policy={p} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="assignments" title="Where rules apply">
        {workspaces.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No grant customers yet. Rules apply to a customer&apos;s grant workspace: start one under{" "}
            <AppLink href={`/clients/${client.id}/grants/customers`}>Grant customers</AppLink>.
          </p>
        ) : (
          <div className="flex flex-col gap-5">
            {workspaces.map((w) => {
              const list = byWorkspace(w.id);
              return (
                <div key={w.id} role="group" aria-labelledby={`rules-for-${w.id}-name`} className="flex min-w-0 scroll-mt-24 flex-col gap-2">
                  <h3 id={`rules-for-${w.id}-name`} className="flex flex-wrap items-center gap-2 font-medium [overflow-wrap:anywhere]">
                    {w.company}
                    {w.archived && <StatusBadge status="archived" />}
                  </h3>
                  <AssignmentList company={w.company} items={list} />
                </div>
              );
            })}
          </div>
        )}
      </Section>

      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-2">
        <Section id="new-rule" title="Add a rule">
          <PolicyForm clientId={client.id} />
        </Section>
        <Section id="apply" title="Apply a rule">
          {workspaces.length === 0 || policies.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {policies.length === 0 ? "Add a rule first, then apply it to a grant customer here." : "Start a grant workspace under Grant customers first, then apply rules to it here."}
            </p>
          ) : (
            <AssignForm
              workspaces={workspaces.map((w) => ({ id: w.id, label: w.archived ? `${w.company} (archived)` : w.company }))}
              policies={policies.map((p) => ({ id: p.id, label: p.active ? p.name : `${p.name} (off: applies to nothing)` }))}
              documents={documents.map((d) => ({ id: d.vault_document_id, workspaceId: d.workspace_id, label: d.file_name }))}
            />
          )}
        </Section>
      </div>
    </div>
  );
}
