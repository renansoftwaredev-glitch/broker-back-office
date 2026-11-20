import { Briefcase, Plus } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { WHO } from "@/components/grants/guide-steps";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { RowLink } from "@/components/row-link";
import { StatusBadge } from "@/components/status-badge";
import { buttonVariants } from "@/components/ui/button";
import { DataList } from "@/components/ui/data-list";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { plural } from "@/lib/format";
import { loadJudgementsWaiting, loadNextSteps, loadWorkspaces } from "@/lib/grants/data";
import { ELIGIBILITY_KEYS } from "@/lib/grants/facts";
import { buildProfile, completeness, factsToReview, reviewWords } from "@/lib/grants/profile";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export const metadata = { title: "Grant customers" };

// Grant customers (grant spec §10): the workspaces the viewer reaches (owners and admins: every one of the client; staff: the ones they are
// assigned to, by row-level security), each with its staff, how much of what eligibility checks need is confirmed, and the facts waiting
// for review (facts, and staff judgements waiting for an owner or admin: fix round 1, M-1), and its open applications (Task 23b: not submitted, awarded, declined or withdrawn; counted through the same row-level security,
// so staff see only their workspaces' counts, R1). Task 38 (spec §13.1): above the list, the customers with a step waiting on you, each with
// the grant, the step and its action (loadNextSteps, one set of reads for all). Funding clients only (404 otherwise); without the grant desk
// on the plan, the locked page. Owners and admins add customers.
export default async function GrantCustomersPage({ params }: PageProps<"/clients/[clientId]/grants/customers">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const supabase = await createServerSupabase();
  const [workspaces, team, waiting] = await Promise.all([loadWorkspaces(supabase, client.id), getClientTeam(client.id), loadJudgementsWaiting(supabase, client.id)]);
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const today = localDate(new Date(), client.timezone);
  const base = `/clients/${client.id}/grants/customers`;
  const list = workspaces.map((w) => {
    const { have, unconfirmed } = completeness(buildProfile(w.facts, today), ELIGIBILITY_KEYS);
    // fix round 1 (M-1): the judgements waiting for an owner or admin count with the facts to review
    return { ...w, have: have.length, unconfirmed: unconfirmed.length, toReview: reviewWords(factsToReview(w.facts), waiting.filter((j) => j.workspace_id === w.id).length) };
  });
  // Task 38 (ruling T38-c): the active customers whose next step has an action, in the list's order
  const steps = await loadNextSteps(supabase, client.id, list.filter((w) => !w.archived).map((w) => w.id));
  const yours = list.flatMap((w) => {
    const step = steps.get(w.id);
    return step?.action ? [{ w, step, action: step.action }] : [];
  });

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Grant customers"
        intro={
          admin
            ? "Companies with a private grant workspace: what each profile still needs for eligibility checks, the facts waiting for review and the applications still open."
            : "The grant workspaces you are assigned to: what each profile still needs for eligibility checks, the facts waiting for review and the applications still open."
        }
        meta={list.length > 0 ? plural(list.filter((w) => !w.archived).length, "active workspace") : undefined}
        actions={
          admin && (
            <Link
              href={`${base}/new`}
              data-pinned-bar
              className={`${buttonVariants()} max-md:fixed max-md:inset-x-4 max-md:bottom-4 max-md:z-20 max-md:h-12 max-md:shadow-md`}
            >
              <Plus aria-hidden="true" />
              Add customer
            </Link>
          )
        }
      />
      {yours.length > 0 && (
        <Section id="waiting" title={`${plural(yours.length, "customer")} ${yours.length === 1 ? "has" : "have"} a step waiting on you`}>
          <ul className="flex flex-col" aria-label="Customers with a step waiting">
            {yours.map(({ w, step, action }) => (
              <li key={w.id} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                <AppLink href={`${base}/${w.id}`} className="w-fit font-medium [overflow-wrap:anywhere]">{w.company}</AppLink>
                <span className="text-sm [overflow-wrap:anywhere]">
                  {step.grantTitle || "A grant"}: {step.title}
                  {step.who && <span className="text-muted-foreground"> · {WHO[step.who]}</span>}
                </span>
                <AppLink href={action.href} className="w-fit text-sm" aria-label={`${action.label}: ${w.company}`}>{action.label}</AppLink>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {list.length > 0 ? (
        <DataList
          caption="Grant customers"
          rows={list}
          rowKey={(w) => w.id}
          columns={[
            {
              header: "Customer",
              phone: "title",
              className: "md:min-w-56",
              cell: (w) => (
                <span className="flex flex-wrap items-center gap-2">
                  <RowLink href={`${base}/${w.id}`} className="row-link font-medium [overflow-wrap:anywhere]">
                    {w.company}
                  </RowLink>
                  {w.archived && <StatusBadge status="archived" />}
                </span>
              ),
            },
            {
              header: "Assigned staff",
              phone: "below",
              cell: (w) =>
                w.staff.length > 0 ? w.staff.map((id) => emails.get(id) ?? "A former team member").join(", ") : <span className="text-muted-foreground">Owners and admins only</span>,
            },
            {
              header: "Needed for eligibility checks",
              phone: "meta",
              wrapHeader: true,
              cell: (w) => `${w.have} of ${ELIGIBILITY_KEYS.length} confirmed${w.unconfirmed > 0 ? `, ${w.unconfirmed} to confirm` : ""}`,
            },
            {
              header: "Facts to review",
              phone: "meta",
              cell: (w) => w.toReview,
            },
            {
              header: "Open applications",
              phone: "meta",
              wrapHeader: true,
              cell: (w) =>
                w.openApplications > 0 ? (
                  <AppLink href={`${base}/${w.id}/applications`} aria-label={`${plural(w.openApplications, "open application")}: ${w.company}`}>
                    {plural(w.openApplications, "open application")}
                  </AppLink>
                ) : (
                  <span className="text-muted-foreground">None open</span>
                ),
            },
          ]}
        />
      ) : admin ? (
        <EmptyState icon={Briefcase} title="No grant customers yet">
          Add customer starts a private workspace for one company and tells the staff you assign. A contact page&apos;s Grants card starts one too.
        </EmptyState>
      ) : (
        <EmptyState icon={Briefcase} title="No grant workspace is assigned to you yet">
          An owner or admin assigns staff to a grant workspace. You are told when they assign you, and it shows here.
        </EmptyState>
      )}
    </div>
  );
}
