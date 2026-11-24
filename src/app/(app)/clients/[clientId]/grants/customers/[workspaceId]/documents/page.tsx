import { notFound } from "next/navigation";
import { Section } from "@/components/contact-sections";
import { DocumentRow } from "@/components/grants/document-row";
import { DocumentUpload } from "@/components/grants/document-upload";
import { LinkDocumentForm } from "@/components/grants/link-document-form";
import { NotInPlan } from "@/components/not-in-plan";
import { canManageBilling, getClient, getClientPowers, getMemberRoles, parseId } from "@/lib/data/load";
import { getWorkspace, linkableDocuments, loadApplicationTitles, loadDocuments, loadUnscannedPolicy } from "@/lib/grants/data";
import { documentView, type UnscannedPolicy } from "@/lib/grants/documents";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export async function generateMetadata({ params }: PageProps<"/clients/[clientId]/grants/customers/[workspaceId]/documents">) {
  const workspace = await getWorkspace(parseId((await params).workspaceId));
  return { title: workspace ? `Documents: ${workspace.company}` : "Documents" };
}

// What the agency's rule for files not scanned for malware means here (spec §4.3.1, F3); no scanner is connected in Phases 1-2.
const POLICY_WORDS: Record<UnscannedPolicy, string> = {
  ask: "No malware scanner is connected yet, so every file shows Not scanned for malware. Your agency reads such a file's facts only after someone chooses Read it anyway.",
  block: "No malware scanner is connected yet, so every file shows Not scanned for malware. Your agency does not read files that have not been scanned for malware: enter their facts by hand.",
  allow: "No malware scanner is connected yet, so every file shows Not scanned for malware. Your agency reads such files' facts without asking first.",
};

// The Documents tab (grant spec §9.3, §10; rulings T11-a, T11-h, T11-i): the company's linked documents with where each one's reading
// stands, an upload into the vault bound to the company (the onboarding wizard's step 5 leads here), and "Use an existing document" for a
// vault document of this company. Facts read from a document wait in Evidence, filtered to it by its row's link. The layout checks the
// same as here; this page also renders on its own.
export default async function DocumentsPage({ params }: PageProps<"/clients/[clientId]/grants/customers/[workspaceId]/documents">) {
  const { clientId, workspaceId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const workspace = await getWorkspace(parseId(workspaceId));
  if (!workspace || workspace.clientId !== client.id) notFound();
  const supabase = await createServerSupabase();
  const [records, policy, powers, linkable, applications] = await Promise.all([
    loadDocuments(supabase, workspace.id),
    loadUnscannedPolicy(supabase, client.agency_id),
    getClientPowers(client.id),
    workspace.archived ? [] : linkableDocuments(supabase, workspace.id),
    loadApplicationTitles(supabase, workspace.id),
  ]);
  const base = `/clients/${client.id}/grants/customers/${workspace.id}`;
  const titles = new Map(applications.map((a) => [a.id, a.label]));
  const views = records.map((r) => documentView(r, { policy, archived: workspace.archived, timeZone: client.timezone, applications: titles }));
  // Task 39: a signed permission form is one of the customer's documents that can be opened (stored, not blocked)
  const forms = views.filter((v) => v.canOpen).map((v) => ({ id: v.id, label: `${v.name} (${v.kind})` }));

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <p className="max-w-[65ch] text-sm text-muted-foreground">
        {workspace.archived
          ? "This workspace is archived: its documents can be read and opened, not added or read for facts again."
          : `The facts read from these documents wait in Evidence to be confirmed. ${POLICY_WORDS[policy]}`}
      </p>
      <Section id="documents" title={`Documents (${views.length})`}>
        {views.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No documents yet. Upload {workspace.company}&apos;s business plan, financial statements or registrations{workspace.archived ? "" : " below"}, and their facts are read for review.
          </p>
        ) : (
          <ul className="flex flex-col" aria-label="Documents">
            {views.map((doc) => (
              <DocumentRow key={doc.id} doc={doc} workspaceId={workspace.id} evidenceHref={`${base}/evidence`} documents={forms} applications={applications} />
            ))}
          </ul>
        )}
      </Section>
      {!workspace.archived && (
        <div className="grid min-w-0 items-start gap-6 lg:grid-cols-2">
          <Section id="upload" title="Upload a document">
            <DocumentUpload workspaceId={workspace.id} />
          </Section>
          <Section id="existing" title="Use an existing document">
            {!powers.vault ? (
              <p className="text-sm text-muted-foreground">
                Only owners, admins and staff with vault access can use an existing vault document as grant evidence. Upload a copy here instead.
              </p>
            ) : linkable.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No vault document of {workspace.company} is left to use. Only a stored PDF or Word file whose contact or deal is this company&apos;s can be
                used.
              </p>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  A PDF or Word file already in the vault whose contact or deal is {workspace.company}&apos;s. Documents of other companies are not listed.
                </p>
                <LinkDocumentForm workspaceId={workspace.id} documents={linkable} />
              </>
            )}
          </Section>
        </div>
      )}
    </div>
  );
}
