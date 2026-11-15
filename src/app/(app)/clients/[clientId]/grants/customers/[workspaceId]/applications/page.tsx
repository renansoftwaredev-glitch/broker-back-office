import { FileSearch } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { StatusBadge } from "@/components/grants/status-badge";
import { NotInPlan } from "@/components/not-in-plan";
import { RowLink } from "@/components/row-link";
import { buttonVariants } from "@/components/ui/button";
import { DataList } from "@/components/ui/data-list";
import { canManageBilling, getClient, getMemberRoles, one, parseId } from "@/lib/data/load";
import { humanize } from "@/lib/format";
import { getWorkspace, loadApplications } from "@/lib/grants/data";
import { deadlineSourceWords, plainText, reviewedDeadlines, statusInput } from "@/lib/grants/search";
import { checkedWords, closedOn, grantStatus, neverRechecked } from "@/lib/grants/status";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export async function generateMetadata({ params }: PageProps<"/clients/[clientId]/grants/customers/[workspaceId]/applications">) {
  const workspace = await getWorkspace(parseId((await params).workspaceId));
  return { title: workspace ? `Applications: ${workspace.company}` : "Applications" };
}

const DECISION: Readonly<Record<string, string>> = { eligible: "Eligible", ineligible: "Ineligible", needs_verification: "Needs verification" };

// A customer's grant applications (grant spec §9.4, §10; R1, R3, F4): each grant with its stage, the latest check's decision, the grant's
// status now (test data as test data) and its deadline, newest first. They start from Find grants or a grant's page. The layout checks the
// same as here (funding client, grant desk on the plan, a workspace the viewer reaches, else the house 404); this page also renders alone.
export default async function ApplicationsPage({ params }: PageProps<"/clients/[clientId]/grants/customers/[workspaceId]/applications">) {
  const { clientId, workspaceId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const workspace = await getWorkspace(parseId(workspaceId));
  if (!workspace || workspace.clientId !== client.id) notFound();
  const supabase = await createServerSupabase();
  const found = await loadApplications(supabase, workspace.id);
  const reviewed = found.length > 0 ? await reviewedDeadlines(supabase, client.agency_id, [...new Set(found.map((a) => a.opportunity_id))]) : new Map();
  const now = new Date();
  const list = found.flatMap((a) => {
    const r = one(a.grant_opportunities);
    if (!r) return [];
    const input = statusInput(r, reviewed);
    const status = grantStatus(input, now);
    const closed = closedOn(input, status, now);
    return [{
      id: a.id, stage: a.stage, decision: a.eligibility_decision, title: plainText(r.title), funder: r.funder_name ? plainText(r.funder_name) : "", status, lastVerifiedAt: r.last_verified_at,
      deadline: r.record_type === "program" ? "A program: no deadline of its own" : closed.on ? `Closed on ${closed.on}: the deadline has passed` : deadlineSourceWords(input, r),
      checkedAt: one(a.grant_eligibility_checks)?.checked_at ?? null, final: neverRechecked(a.stage, closed.closed),
    }];
  });
  const applications = `/clients/${client.id}/grants/applications`;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <p className="max-w-[65ch] text-sm text-muted-foreground">
        Each grant {workspace.company} is pursuing, with its eligibility decision and the grant&apos;s status now. A change to the grant, or a
        confirmed change to the customer&apos;s facts, checks it again on its own until the grant closes.
      </p>
      {list.length > 0 ? (
        <DataList
          caption="Applications"
          rows={list}
          rowKey={(a) => a.id}
          columns={[
            {
              header: "Grant",
              phone: "title",
              className: "md:min-w-72",
              cell: (a) => (
                <span className="flex min-w-0 flex-col gap-1">
                  <RowLink href={`${applications}/${a.id}`} className="row-link font-medium [overflow-wrap:anywhere]">{a.title}</RowLink>
                  {a.funder && <span className="text-sm font-normal text-muted-foreground [overflow-wrap:anywhere]">{a.funder}</span>}
                </span>
              ),
            },
            { header: "Stage", phone: "meta", cell: (a) => humanize(a.stage) },
            { header: "Decision", phone: "meta", cell: (a) => (a.decision ? DECISION[a.decision] : "Not checked yet") },
            { header: "Grant status", phone: "below", className: "md:max-w-56", cell: (a) => <StatusBadge status={a.status} lastVerifiedAt={a.lastVerifiedAt} timeZone={client.timezone} /> },
            { header: "Deadline", phone: "below", className: "md:min-w-44", cell: (a) => a.deadline },
            // F-A4: "Checked <date>", or "This result may be out of date" once the check is over 36 hours old (never for one the daily
            // re-check leaves alone by design: I-N3)
            { header: "Last checked", phone: "meta", cell: (a) => checkedWords(a.checkedAt, now, client.timezone, a.final).words },
          ]}
        />
      ) : (
        <EmptyState icon={FileSearch} title="No applications yet">
          Find grants checks the open and upcoming grants against {workspace.company}&apos;s facts; Save on one starts its application here.
          {!workspace.archived && (
            <span className="mt-3 block">
              <Link href={`/clients/${client.id}/grants/customers/${workspace.id}/find`} className={buttonVariants()}>Find grants for {workspace.company}</Link>
            </span>
          )}
        </EmptyState>
      )}
    </div>
  );
}
