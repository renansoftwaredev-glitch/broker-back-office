import { CalendarDays, Search } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { TestDataTag } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { buttonVariants } from "@/components/ui/button";
import { canManageBilling, getClient, getMemberRoles, parseId, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { plural } from "@/lib/format";
import type { MilestoneKind } from "@/lib/grants/ops/contract";
import { funderDeadlineWords, milestoneWords } from "@/lib/grants/ops/words";
import { plainText } from "@/lib/grants/search";
import { dateWords } from "@/lib/grants/time";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { addDays } from "@/lib/time";
import { Term } from "../../applications/[applicationId]/ops-form";
import { BoardTabs } from "../board-tabs";

export const metadata = { title: "Deadlines" };

const DEADLINES_WINDOW_DAYS = 60;
// the Monday of a YYYY-MM-DD day's week
const monday = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

// Deadlines (spec §10; rulings T11-c, T2-b, T11-a, C-8): the next 60 days by week (Monday to Sunday), one read
// (public.grant_ops_deadlines): the funder deadlines of applications not yet submitted and the milestone tasks due, each with its
// application, under the viewer's row-level security (staff: their workspaces only). Each date shows in its own zone (F2), a deadline with
// no stated time as its day. Funding clients only (404 otherwise); the grant desk gates it.
export default async function DeadlinesPage({ params }: PageProps<"/clients/[clientId]/grants/board/deadlines">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const supabase = await createServerSupabase();
  const now = new Date();
  const [items, team] = await Promise.all([
    supabase.rpc("grant_ops_deadlines", { p_client_id: client.id, p_from: now.toISOString(), p_to: new Date(now.getTime() + DEADLINES_WINDOW_DAYS * 86_400_000).toISOString() })
      .then((r) => rows(r, "load the deadlines")),
    getClientTeam(client.id),
  ]);
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const weeks = new Map<string, typeof items>(); // not Map.groupBy: Next 16 still runs on Node 20 (review M7)
  for (const i of items) weeks.set(monday(i.due_date), [...(weeks.get(monday(i.due_date)) ?? []), i]);
  const base = `/clients/${client.id}/grants/board`;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Deadlines"
        intro="The funder deadlines and milestone dates of the next 60 days by week, so nothing due comes as a surprise."
        meta={items.length > 0 ? plural(items.length, "date") : undefined}
        actions={
          <Link
            href={`/clients/${client.id}/grants`}
            data-pinned-bar
            className={`${buttonVariants()} max-md:fixed max-md:inset-x-4 max-md:bottom-4 max-md:z-20 max-md:h-12 max-md:shadow-md`}
          >
            <Search aria-hidden="true" />
            Find grants
          </Link>
        }
      />
      <BoardTabs base={base} current="deadlines" />

      {items.length === 0 ? (
        <EmptyState icon={CalendarDays} title="No dates planned">
          Plan the dates from the funder&apos;s deadline.
        </EmptyState>
      ) : (
        <>
          <p className="meta max-w-[70ch]">
            Each week lists the funder&apos;s <Term term="deadline">deadlines</Term> and the <Term term="milestone">milestones</Term> due, each with
            its application. Weeks run Monday to Sunday.
          </p>
          {[...weeks].map(([week, list]) => (
            <Section key={week} id={`week-${week}`} title={`Week of ${dateWords(week)}`}>
              <ul aria-label={`Week of ${dateWords(week)}`} className="flex flex-col">
                {list.map((i) => {
                  const what = i.kind === "deadline" ? "Funder's deadline" : milestoneWords(i.milestone_kind as MilestoneKind) + (i.milestone_label ? `: ${i.milestone_label}` : "");
                  return (
                    <li key={`${i.kind}-${i.application_id}-${i.milestone_kind}-${i.at}`} className="flex min-w-0 flex-col gap-1 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-sm [overflow-wrap:anywhere] ${i.kind === "deadline" ? "font-semibold" : "font-medium"}`}>{what}</span>
                        {i.done && <StatusBadge status="Done" />}
                        {i.test_data && <TestDataTag />}
                      </div>
                      <p className="meta [overflow-wrap:anywhere]">
                        {funderDeadlineWords(i.at, i.tz, i.due_date)}
                        {i.kind === "milestone" && ` · ${i.assignee_user_id ? (emails.get(i.assignee_user_id) ?? "A former team member") : "No one"}`}
                      </p>
                      <p className="text-sm [overflow-wrap:anywhere]">
                        <AppLink href={`/clients/${client.id}/grants/applications/${i.application_id}`}>{plainText(i.grant_title)}</AppLink>
                        <span className="text-muted-foreground"> · {i.company}</span>
                      </p>
                    </li>
                  );
                })}
              </ul>
            </Section>
          ))}
        </>
      )}
    </div>
  );
}
