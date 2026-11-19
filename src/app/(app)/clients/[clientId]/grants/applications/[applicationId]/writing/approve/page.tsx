import { FileText } from "lucide-react";
import { notFound } from "next/navigation";
import { Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { TermTip } from "@/components/grants/term-tip";
import { TestDataNote } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { Chip } from "@/components/ui/chip";
import { canManageBilling, getClient, getMemberRoles, parseId, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatDateTime, humanize } from "@/lib/format";
import { plainText } from "@/lib/grants/search";
import { getWriting } from "@/lib/grants/writer/data";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { DownloadFile, MakeDraft } from "./files";

type Props = PageProps<"/clients/[clientId]/grants/applications/[applicationId]/writing/approve">;

export async function generateMetadata({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  const found = client.pack_key === "funding" ? await getWriting(client.id, parseId(applicationId)) : null;
  const title = plainText(found?.opportunity?.title ?? "");
  return { title: title ? `Release and files: ${title}` : "Release and files" };
}

// ruling T22-d: from drafting onward, at any later stage (spec §15.1), as grant_export_create allows
const DRAFT_STAGES = new Set(["drafting", "internal_review", "client_review", "ready_to_submit", "submitted", "awarded", "declined", "withdrawn"]);
const NOT_NOW = "A draft file can be made once writing has started, on the platform.";
const TIPS = {
  draft: "For your team only. Every page says \"Draft, not for submission\", each sentence shows its sources, and text still to fill in is highlighted.",
  package: "The files the client reviews, signs and submits: the narrative and budget in DOCX and PDF, a checklist and the evidence index. Made once and kept as it is.",
};
const PURPOSE: Readonly<Record<string, string>> = { internal_draft: "Draft", client_package: "Client package" };

// The Release and files page (grant writer Phase 4 Task 22, spec §15, §18), its files section first: make an internal draft of the current
// text (the one primary action), then every file made so far, newest first, each with who made it and Download (the route rebuilds a draft,
// or reads the stored package, and checks its hash). Task 24 adds the professional points, the hand checks, the integrity report and the
// release above it. Gated as the Writing page: an application the viewer does not reach is the house 404.
export default async function ApprovePage({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const found = await getWriting(client.id, parseId(applicationId));
  if (!found) notFound();
  const { app, proposal, input } = found;
  const writing = `/clients/${client.id}/grants/applications/${app.id}/writing`;
  const header = (
    <PageHeader back={{ href: writing, label: "Writing" }} title="Release and files" meta={<span>Stage: {humanize(app.stage)}</span>}
      intro="Make draft files of the application for your team, and download every file made so far." />
  );
  if (!proposal || !input) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        {header}
        <EmptyState icon={FileText} title="Writing has not started">Writing starts after the strategy brief is approved as Proceed.</EmptyState>
      </div>
    );
  }

  const supabase = await createServerSupabase();
  const [exports, team] = await Promise.all([
    supabase.from("grant_exports").select("id, purpose, format, data_origin, grant_document_id, created_by, created_at")
      .eq("proposal_id", proposal.id).eq("workspace_id", app.workspace_id).order("created_at", { ascending: false }).order("id", { ascending: false }),
    getClientTeam(client.id),
  ]);
  const files = rows(exports, "load the files");
  const emails = new Map(team.map((m) => [m.userId, m.email]));

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {header}
      <TestDataNote dataOrigin={input.data_origin} source="the grant research" />
      {/* Task 24: the professional points, the hand checks, the integrity report and the release go here */}

      <Section id="files" title="Files">
        <p className="max-w-[70ch] text-sm">
          An <TermTip term="internal draft" tip={TIPS.draft} /> holds the current text and is made again from it each time it is downloaded. If that text
          changes, make a new one. The <TermTip term="client package" tip={TIPS.package} /> is made when an owner or admin releases the application to the client.
        </p>
        {DRAFT_STAGES.has(app.stage) ? <MakeDraft clientId={client.id} proposalId={proposal.id} />
          : <p role="note" className="rounded-lg bg-info-soft px-4 py-3 text-sm text-info">{NOT_NOW}</p>}

        <h3 className="mt-2 border-t pt-4 text-sm font-medium">Made so far</h3>
        {files.length === 0 ? (
          <p className="text-sm text-muted-foreground">No files yet. Each draft you make, and the client package once it is made, is listed here to download.</p>
        ) : (
          <ul aria-label="Files made so far" className="flex min-w-0 flex-col">
            {files.map((f) => {
              const kind = `${PURPOSE[f.purpose] ?? "File"}, ${f.format.toUpperCase()}`;
              const when = formatDateTime(f.created_at, client.timezone);
              const who = f.created_by ? (emails.get(f.created_by) ?? "a former team member") : "the platform";
              return (
                <li key={f.id} className="flex min-w-0 flex-col gap-2 border-b py-3 first:pt-0 last:border-b-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                  <div className="flex min-w-0 flex-col gap-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {kind}
                      {f.purpose === "client_package" && f.grant_document_id !== null && <Chip tone="success">Stored for the client</Chip>}
                    </p>
                    <p className="meta [overflow-wrap:anywhere]">Made on {when} by {who}</p>
                    {f.data_origin !== "live" && <p className="meta">Test data: every page is marked not for submission.</p>}
                  </div>
                  <DownloadFile exportId={f.id} label={`the ${kind.toLowerCase().replace(", ", " ")} made on ${when}`} />
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </div>
  );
}
