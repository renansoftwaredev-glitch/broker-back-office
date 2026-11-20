import { FileSearch } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { CONFIDENCE_LEVELS, CONFIDENCE_TIP, MATCH_TIP, PACKAGE_TIP } from "@/components/grants/assessments-row";
import { StatusBadge } from "@/components/grants/status-badge";
import { TermTip } from "@/components/grants/term-tip";
import { NotInPlan } from "@/components/not-in-plan";
import { RowLink } from "@/components/row-link";
import { buttonVariants } from "@/components/ui/button";
import { DataList } from "@/components/ui/data-list";
import { canManageBilling, getClient, getMemberRoles, one, param, parseId } from "@/lib/data/load";
import { humanize } from "@/lib/format";
import { compareByMatch, matchWords, packageWords } from "@/lib/grants/assess";
import { type AssessmentShown, getWorkspace, loadApplicationAssessments, loadApplications } from "@/lib/grants/data";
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
// Task 38 (spec §11; ruling T38-e): each row's three assessments, read for all rows at once and shown by assessmentShown's rule; Sort by
// match (?sort=match) orders them by compareByMatch, an INELIGIBLE row last with no number.
export default async function ApplicationsPage({ params, searchParams }: PageProps<"/clients/[clientId]/grants/customers/[workspaceId]/applications">) {
  const { clientId, workspaceId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const workspace = await getWorkspace(parseId(workspaceId));
  if (!workspace || workspace.clientId !== client.id) notFound();
  const byMatch = param((await searchParams).sort) === "match";
  const supabase = await createServerSupabase();
  const found = await loadApplications(supabase, workspace.id);
  const [reviewed, assessments] = found.length > 0
    ? await Promise.all([reviewedDeadlines(supabase, client.agency_id, [...new Set(found.map((a) => a.opportunity_id))]), loadApplicationAssessments(supabase, found)])
    : [new Map(), new Map<number, AssessmentShown>()];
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
      checkedAt: one(a.grant_eligibility_checks)?.checked_at ?? null, final: neverRechecked(a.stage, closed.closed), assessment: assessments.get(a.id) ?? NOT_ASSESSED,
    }];
  });
  // an INELIGIBLE decision sorts last even while its assessment is being recalculated (spec §11.1)
  const matchOf = (a: (typeof list)[number]) => ({
    match_points: a.assessment.assessment?.match_points ?? null,
    match_hidden_reason: a.decision === "ineligible" ? ("ineligible" as const) : (a.assessment.assessment?.match_hidden_reason ?? null),
  });
  if (byMatch) list.sort((x, y) => compareByMatch(matchOf(x), matchOf(y)) || y.id - x.id);
  const applications = `/clients/${client.id}/grants/applications`;
  const here = `/clients/${client.id}/grants/customers/${workspace.id}/applications`;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <p className="max-w-[65ch] text-sm text-muted-foreground">
        Each grant {workspace.company} is pursuing, with its eligibility decision, the grant&apos;s status now and three assessments:{" "}
        <TermTip term="Grant Match" tip={MATCH_TIP} />, <TermTip term="Application Readiness" tip={PACKAGE_TIP} /> and{" "}
        <TermTip term="Research Confidence" tip={CONFIDENCE_TIP} />. A change to the grant, or a confirmed change to the customer&apos;s facts,
        checks it again on its own until the grant closes.
      </p>
      {list.length > 1 && (
        <p className="text-sm">
          {byMatch ? "Sorted by match: an ineligible grant is always last." : "Newest first."}{" "}
          <AppLink href={byMatch ? here : `${here}?sort=match`}>{byMatch ? "Sort by newest" : "Sort by match"}</AppLink>
        </p>
      )}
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
            { header: "Assessments", phone: "below", className: "md:min-w-52", cell: (a) => <Assessments data={a.assessment} /> },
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

const NOT_ASSESSED: AssessmentShown = { shown: "none", assessment: null, packageMissing: [], byHand: [], reasons: [] };

// One row's three assessments in the application page's own words (AssessmentsRow); the reasons and parts are on that page
function Assessments({ data }: { data: AssessmentShown }) {
  const a = data.assessment;
  if (!a) return <span className="text-muted-foreground">{data.shown === "recalculating" ? "Being recalculated" : "Not assessed yet"}</span>;
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span>{matchWords(a)}</span>
      <span>Application Readiness: {packageWords(a)}</span>
      <span>Research Confidence: {CONFIDENCE_LEVELS[a.research_confidence] ?? a.research_confidence}</span>
    </span>
  );
}
