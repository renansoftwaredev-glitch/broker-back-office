import { SearchCheck } from "lucide-react";
import Form from "next/form";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { SourceLink } from "@/components/grants/source-line";
import { SaveApplication } from "@/components/grants/application-actions";
import { StatusBadge } from "@/components/grants/status-badge";
import { EmptyState } from "@/components/empty-state";
import { NotInPlan } from "@/components/not-in-plan";
import { Button } from "@/components/ui/button";
import { DataList } from "@/components/ui/data-list";
import { canManageBilling, getClient, getMemberRoles, param, parseId } from "@/lib/data/load";
import { formatCount, plural } from "@/lib/format";
import { BULK_MAX, type BulkGroup, bulkCheck, type BulkRow, GROUP_ORDER, REASON_WORDS } from "@/lib/grants/bulk";
import { getWorkspace } from "@/lib/grants/data";
import { httpsUrl, plainText } from "@/lib/grants/search";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export async function generateMetadata({ params }: PageProps<"/clients/[clientId]/grants/customers/[workspaceId]/find">) {
  const workspace = await getWorkspace(parseId((await params).workspaceId));
  return { title: workspace ? `Find grants: ${workspace.company}` : "Find grants" };
}

const GROUPS: readonly BulkGroup[] = ["eligible", ...GROUP_ORDER];
const groupWords = (g: BulkGroup) => (g === "eligible" ? "Eligible" : REASON_WORDS[g]);

// Find grants for one customer (grant spec §9.5, §10; R2, R3, F4; rulings T21-a, T23-a, T23-b): "Check all open and upcoming grants" runs
// the bounded bulk check (bulkCheck) and lists the eligible ones, then those that need verification grouped by why, each once; Ineligible
// ones are counted, and Show ineligible (closed by default) lists them with the rules they fail. Nothing is stored until Save starts an application (startApplication), which lands in Applications. The check
// runs on this page's address (?check=1), so a Save that refreshes the page shows the grant as saved. The layout checks the same as here.
export default async function FindGrantsPage({ params, searchParams }: PageProps<"/clients/[clientId]/grants/customers/[workspaceId]/find">) {
  const { clientId, workspaceId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const workspace = await getWorkspace(parseId(workspaceId));
  if (!workspace || workspace.clientId !== client.id) notFound();
  const run = param((await searchParams).check) === "1" && !workspace.archived;
  const result = run ? await bulkCheck(await createServerSupabase(), workspace.id) : null;
  const listed = result ? GROUPS.reduce((n, g) => n + result.groups[g].length, 0) : 0;
  const wsBase = `/clients/${client.id}/grants/customers/${workspace.id}`;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {/* Task 38 (spec §13.1): what the screen is for */}
      <p className="max-w-[65ch] text-sm text-muted-foreground">
        Checks every open and upcoming grant against {workspace.company}&apos;s facts at once, so you can save the ones worth pursuing.
      </p>
      {workspace.archived ? (
        <p className="max-w-[65ch] text-sm text-muted-foreground">This workspace is archived, so no application can start. An owner or admin can restore it.</p>
      ) : (
        <Form action={`${wsBase}/find`} className="card flex min-w-0 flex-col gap-3 p-5 max-md:p-4">
          <input type="hidden" name="check" value="1" />
          <p className="max-w-[70ch] text-sm text-muted-foreground">
            Up to {formatCount(BULK_MAX)} are checked, closing soonest first. Only grants whose listed applicant types certainly leave out its confirmed
            type of organization are skipped. Nothing is saved until you choose Save, which starts the application in Applications.
          </p>
          <div>
            <Button type="submit">{run ? "Check all open and upcoming grants again" : "Check all open and upcoming grants"}</Button>
          </div>
        </Form>
      )}

      {result && (
        <>
          <p role="status" className="text-sm">
            {listed === 0 && result.ineligible === 0
              ? "No open or upcoming grant matched."
              : `${plural(result.groups.eligible.length, "grant")} eligible, ${formatCount(listed - result.groups.eligible.length)} to verify, ${formatCount(result.ineligible)} ineligible.`}
            {result.ineligible > 0 && ` Ineligible grants fail a rule on ${workspace.company}'s confirmed facts: Show ineligible lists them.`}
            {result.truncated && ` More than ${formatCount(BULK_MAX)} grants matched, so only the ${formatCount(BULK_MAX)} closing soonest were checked.`}
          </p>
          {listed === 0 && result.ineligible === 0 ? (
            <EmptyState icon={SearchCheck} title="Nothing to list">
              Confirm more of {workspace.company}&apos;s facts in <AppLink href={`${wsBase}/evidence`}>Evidence</AppLink>, or search the{" "}
              <AppLink href={`/clients/${client.id}/grants`}>Grant Finder</AppLink> for a grant by name.
            </EmptyState>
          ) : (
            <>
              {GROUPS.filter((g) => result.groups[g].length > 0).map((g) => (
                <section key={g} aria-labelledby={`group-${g}-heading`} className="flex min-w-0 flex-col gap-2">
                  <h2 id={`group-${g}-heading`} className="section-title">{groupWords(g)} ({formatCount(result.groups[g].length)})</h2>
                  <GroupList rows={result.groups[g]} group={g} caption={groupWords(g)} workspaceId={workspace.id} clientId={client.id} timeZone={client.timezone} />
                </section>
              ))}
              {result.ineligible > 0 && (
                <Ineligible rows={result.ineligibleRows} skipped={result.skipped} company={workspace.company} clientId={client.id} timeZone={client.timezone} />
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function GroupList({ rows, group, caption, workspaceId, clientId, timeZone }: { rows: BulkRow[]; group: BulkGroup; caption: string; workspaceId: number; clientId: number; timeZone: string }) {
  const grants = `/clients/${clientId}/grants`;
  return (
    <DataList
      caption={caption}
      rows={rows}
      rowKey={(r) => r.id}
      columns={[
        {
          header: "Grant",
          phone: "title",
          className: "md:min-w-72",
          cell: (r) => {
            const also = r.reasons.filter((x) => x !== group).map((x) => REASON_WORDS[x]);
            return (
              <span className="flex min-w-0 flex-col gap-1">
                <AppLink href={`${grants}/${r.id}`} className="font-medium [overflow-wrap:anywhere]">{r.title}</AppLink>
                {r.funder && <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{r.funder}</span>}
                {also.length > 0 && <span className="text-sm text-muted-foreground">Also: {also.join("; ")}</span>}
              </span>
            );
          },
        },
        { header: "Status", phone: "below", className: "md:max-w-56", cell: (r) => <StatusBadge status={r.status} lastVerifiedAt={r.lastVerifiedAt} timeZone={timeZone} /> },
        { header: "Deadline", phone: "meta", className: "md:min-w-44", cell: (r) => r.deadline },
        { header: "Award", phone: "meta", cell: (r) => r.award },
        {
          header: "Application",
          phone: "below",
          cell: (r) => <SaveApplication workspaceId={workspaceId} opportunityId={r.id} title={r.title} applications={`${grants}/applications`} applicationId={r.applicationId} />,
        },
      ]}
    />
  );
}

// Show ineligible (ruling T23-b; spec §9.5): closed by default; each grant with every hard rule it fails, its explanation and its citation.
// Fix wave B (Minor 5): its count includes the grants skipped before the check, whose listed applicant types leave out the customer's type.
function Ineligible({ rows, skipped, company, clientId, timeZone }: { rows: BulkRow[]; skipped: number; company: string; clientId: number; timeZone: string }) {
  return (
    <Collapsible title={`Show ineligible (${formatCount(rows.length + skipped)})`}>
      {skipped > 0 && (
        <p className="mb-3 max-w-[70ch] text-sm text-muted-foreground">
          {plural(skipped, "more grant")} {skipped === 1 ? "lists" : "list"} applicant types that leave out {company}&apos;s confirmed type of organization, so{" "}
          {skipped === 1 ? "it was" : "they were"} skipped before the check and {skipped === 1 ? "is" : "are"} not listed here.
        </p>
      )}
      {rows.length > 0 && (
      <ul aria-label="Ineligible grants" className="flex flex-col">
        {rows.map((r) => (
          <li key={r.id} className="flex min-w-0 flex-col gap-1.5 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
            <AppLink href={`/clients/${clientId}/grants/${r.id}`} className="w-fit font-medium [overflow-wrap:anywhere]">{r.title}</AppLink>
            <span className="flex flex-wrap items-start gap-x-4 gap-y-1 text-sm">
              <StatusBadge status={r.status} lastVerifiedAt={r.lastVerifiedAt} timeZone={timeZone} />
              <span className="text-muted-foreground">{r.deadline}</span>
            </span>
            <ul className="flex flex-col gap-1 text-sm">
              {r.failed.map((f, i) => {
                const cite = httpsUrl(f.citation_url);
                return (
                  <li key={i} className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
                    <span><span className="font-medium">Not met:</span> {plainText(f.requirement_text)}</span>
                    <span className="text-muted-foreground">
                      {f.explanation}
                      {(cite || f.citation_section) && <> · {cite ? <SourceLink href={cite}>{f.citation_section || "Citation"}</SourceLink> : f.citation_section}</>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
      )}
    </Collapsible>
  );
}
