import { ListChecks } from "lucide-react";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { DoneButton } from "@/components/contact-forms";
import { Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { Term } from "@/components/grants/term";
import { TestDataTag } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { canManageBilling, getClient, getMemberRoles, parseId, rows } from "@/lib/data/load";
import { humanize, plural } from "@/lib/format";
import type { MilestoneKind } from "@/lib/grants/ops/contract";
import { funderDeadlineWords, milestoneWords, USE_RELEASED } from "@/lib/grants/ops/words";
import { plainText } from "@/lib/grants/search";
import { zonedWords } from "@/lib/grants/time";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "My grant work" };

const ROW = "flex min-w-0 flex-col gap-1 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0";

// My grant work (spec §10; rulings T11-c, T1-a, T11-a, C-8): one read (public.grant_ops_my_work) under the viewer's row-level security: their
// open milestone tasks (overdue first, then by due time, each in its own zone), the applications they lead, and for owners and admins the
// final files waiting for the agency's approval and (bridge B4, fix round 1, M7) the released packages that are no version yet. Each milestone is a CRM task, so Mark done here ticks it there too. Funding clients only
// (404 otherwise); the grant desk gates it.
export default async function MyGrantWorkPage({ params }: PageProps<"/clients/[clientId]/grants/my-work">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const supabase = await createServerSupabase();
  const work = rows(await supabase.rpc("grant_ops_my_work", { p_client_id: client.id }), "load your grant work");
  const tasks = work.filter((w) => w.kind === "task");
  const leads = work.filter((w) => w.kind === "lead");
  const approvals = work.filter((w) => w.kind === "approval");
  const packages = work.filter((w) => w.kind === "package");
  const overdue = tasks.filter((t) => t.overdue).length;
  const app = (id: number, hash = "") => `/clients/${client.id}/grants/applications/${id}${hash}`;
  const where = (w: (typeof work)[number]) => (
    <p className="text-sm [overflow-wrap:anywhere]">
      <AppLink href={app(w.application_id)}>{plainText(w.grant_title)}</AppLink>
      <span className="text-muted-foreground"> · {w.company}</span>
    </p>
  );

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="My grant work"
        intro="Your milestone tasks, the applications you lead and the approvals waiting on you, so you know what to do first."
        meta={tasks.length > 0 ? `${plural(tasks.length, "open task")}${overdue > 0 ? `, ${overdue} overdue` : ""}` : undefined}
      />

      {work.length === 0 ? (
        <EmptyState icon={ListChecks} title="Nothing waiting on you">
          Milestone tasks given to you, the applications you lead and, for owners and admins, final files to approve and released packages to use show here.
        </EmptyState>
      ) : (
        <>
          {tasks.length > 0 && (
            <Section id="my-tasks" title="My milestone tasks">
              <p className="meta max-w-[70ch]">
                Each <Term term="milestone">milestone</Term> is also a task in the CRM task list. Overdue ones come first.
              </p>
              <ul aria-label="My milestone tasks" className="flex flex-col">
                {tasks.map((t) => {
                  const title = milestoneWords(t.milestone_kind as MilestoneKind) + (t.milestone_label ? `: ${t.milestone_label}` : "");
                  return (
                    <li key={t.task_id} className={ROW}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium [overflow-wrap:anywhere]">{title}</span>
                        {t.overdue && <StatusBadge status="overdue" />}
                        {t.test_data && <TestDataTag />}
                      </div>
                      <p className="meta">Due {funderDeadlineWords(t.at, t.tz, null)}</p>
                      {where(t)}
                      <div>
                        <DoneButton taskId={t.task_id} title={title} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}

          {approvals.length > 0 && (
            <Section id="my-approvals" title="Approvals waiting on me">
              <p className="meta max-w-[70ch]">
                These final files wait for the agency&apos;s <Term term="approval">approval</Term>. Open each one to read it and approve it.
              </p>
              <ul aria-label="Approvals waiting on me" className="flex flex-col">
                {approvals.map((a) => (
                  <li key={`${a.application_id}-${a.version_no}`} className={ROW}>
                    <div className="flex flex-wrap items-center gap-2">
                      <AppLink href={app(a.application_id, "#ops-versions")} className="text-sm font-medium">
                        Version {a.version_no}: approve it inside the agency
                      </AppLink>
                      {a.test_data && <TestDataTag />}
                    </div>
                    <p className="meta">Registered {a.at ? zonedWords(new Date(a.at), client.timezone) : "at a time not recorded"}</p>
                    {where(a)}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {packages.length > 0 && (
            <Section id="my-packages" title="Released packages to use">
              <p className="meta max-w-[70ch]">
                These client packages were released but are not a version yet, so the client cannot approve them. Open each one and press {USE_RELEASED}.
              </p>
              <ul aria-label="Released packages to use" className="flex flex-col">
                {packages.map((r) => (
                  <li key={r.application_id} className={ROW}>
                    <AppLink href={app(r.application_id, "#ops-versions")} className="w-fit text-sm font-medium">{USE_RELEASED}</AppLink>
                    <p className="meta">Released {r.at ? zonedWords(new Date(r.at), client.timezone) : "at a time not recorded"}</p>
                    {where(r)}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {leads.length > 0 && (
            <Section id="my-leads" title="Applications I lead">
              <p className="meta max-w-[70ch]">
                You are the <Term term="lead">lead</Term> of these applications: their reminders come to you.
              </p>
              <ul aria-label="Applications I lead" className="flex flex-col">
                {leads.map((l) => (
                  <li key={l.application_id} className={ROW}>
                    {where(l)}
                    <p className="meta">
                      Stage: {humanize(l.stage)} · Funder&apos;s deadline: {funderDeadlineWords(l.at, l.tz, l.due_date)}
                    </p>
                    {l.test_data && <TestDataTag />}
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
    </div>
  );
}
