import { CalendarDays, Search } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { Term } from "@/components/grants/term";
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
  // T12 M4 (ruling T1-a): an assignee still on the client account but no longer on this workspace is named so; owners and admins reach all
  const appIds = [...new Set(items.filter((i) => i.kind === "milestone").map((i) => i.application_id))];
  const apps = appIds.length === 0 ? [] : rows(await supabase.from("grant_applications").select("id, workspace_id").in("id", appIds), "load the applications");
  const workspaceIds = [...new Set(apps.map((a) => a.workspace_id))];
  const staff = workspaceIds.length === 0 ? [] : rows(await supabase.from("grant_workspace_staff").select("workspace_id, user_id").in("workspace_id", workspaceIds), "load the workspaces' staff");
  const workspaceOf = new Map(apps.map((a) => [a.id, a.workspace_id]));
  const onWorkspace = new Set(staff.map((s) => `${s.workspace_id}:${s.user_id}`));
  const admins = new Set(team.filter((m) => m.role !== "staff").map((m) => m.userId));
  const assignee = (applicationId: number, userId: string | null) => {
    if (!userId) return "No one";
    const email = emails.get(userId);
    if (!email) return "A former team member";
    return admins.has(userId) || onWorkspace.has(`${workspaceOf.get(applicationId)}:${userId}`) ? email : `${email} (no longer works on this customer's grants)`;
  };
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
                {list.map((i, n) => {
                  const what = i.kind === "deadline" ? "Funder's deadline" : milestoneWords(i.milestone_kind as MilestoneKind) + (i.milestone_label ? `: ${i.milestone_label}` : "");
                  return (
                    // T12 M1: the reader returns no milestone id and two milestones can share every field, so the row's place makes the key unique
                    <li key={`${i.kind}-${i.application_id}-${n}`} className="flex min-w-0 flex-col gap-1 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-sm [overflow-wrap:anywhere] ${i.kind === "deadline" ? "font-semibold" : "font-medium"}`}>{what}</span>
                        {i.done && <StatusBadge status="done" />}
                        {i.test_data && <TestDataTag />}
                      </div>
                      <p className="meta [overflow-wrap:anywhere]">
                        {funderDeadlineWords(i.at, i.tz, i.due_date)}
                        {i.kind === "milestone" && ` · ${assignee(i.application_id, i.assignee_user_id)}`}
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
