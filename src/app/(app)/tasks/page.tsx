import { ListChecks } from "lucide-react";
import { APP_LINK, AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { DoneButton, TaskEditForm } from "@/components/contact-forms";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { RowLink } from "@/components/row-link";
import { StatusBadge } from "@/components/status-badge";
import { SelectField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { getUserId, one, param, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { contactName } from "@/lib/contacts/phone";
import { formatDateTime } from "@/lib/format";
import { taskReplyLink } from "@/lib/outreach/answer-words";
import { gapTaskLink } from "@/lib/receptionist/knowledge-words";
import { positiveInt } from "@/lib/ids";
import { createServerSupabase } from "@/lib/supabase/server";
import { INTROS } from "@/lib/page-intros";

export const metadata = { title: "My tasks" };

const TASK_LIMIT = 200;
const isPast = (iso: string) => new Date(iso).getTime() < Date.now(); // read when the page is rendered, which is on every request

// The signed-in user's open tasks across every client they can see, soonest due first and undated ones last.
// The client filter is an id, so it lives in the URL.
export default async function TasksPage({ searchParams }: PageProps<"/tasks">) {
  const clientId = positiveInt(param((await searchParams).client));
  const supabase = await createServerSupabase();
  const userId = await getUserId();

  let tasksQuery = supabase
    .from("tasks")
    .select("id, title, due_at, assignee_user_id, client_id, contact_id, opportunity_id, engine_key, clients(name, timezone), contacts(first_name, last_name, email, phone), opportunities(name)")
    .eq("assignee_user_id", userId)
    .is("done_at", null);
  if (clientId) tasksQuery = tasksQuery.eq("client_id", clientId);
  const [clientRows, taskRows] = await Promise.all([
    supabase.from("clients").select("id, name").order("name"),
    tasksQuery.order("due_at", { ascending: true, nullsFirst: false }).order("id").limit(TASK_LIMIT + 1), // one more than shown, to know whether there are more
  ]);
  const clients = rows(clientRows, "load the clients");
  const found = rows(taskRows, "load the tasks");
  const tasks = found.slice(0, TASK_LIMIT);
  // Each task can be edited (Task 86) and handed to someone else on its client's team: one team read per client in the list.
  const clientIds = [...new Set(tasks.map((t) => t.client_id))];
  const teams = new Map(
    (await Promise.all(clientIds.map(getClientTeam))).map((team, i) => [clientIds[i]!, team.map((m) => ({ userId: m.userId, email: m.email }))]),
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="My tasks" intro={INTROS.tasks} />
      <form aria-label="Filter tasks" action="/tasks" method="get" className="flex flex-wrap items-end gap-3">
        <SelectField label="Client" id="client" defaultValue={clientId ? String(clientId) : ""}>
          <option value="">All clients</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </SelectField>
        <Button type="submit" variant="secondary">Apply</Button>
        {clientId && <AppLink href="/tasks" className="self-center text-sm">Clear filter</AppLink>}
      </form>

      {tasks.length === 0 ? (
        <EmptyState icon={ListChecks} title={clientId ? "No open tasks for this client" : "No open tasks"}>
          Tasks assigned to you show here, soonest due first.
        </EmptyState>
      ) : (
        <ul aria-label="Open tasks" className="flex flex-col gap-3">
          {tasks.map((task) => {
            const client = one(task.clients);
            const contact = one(task.contacts);
            const deal = one(task.opportunities);
            const overdue = task.due_at !== null && isPast(task.due_at);
            const reply = taskReplyLink(task.engine_key, task.client_id); // Task R6d-2 fix round (EN479 I3): write again from Replies
            const gaps = gapTaskLink(task.engine_key, task.client_id); // Task RXc-2 fix round 1 (EN542): the receptionist's questions
            return (
              <li key={task.id} className="card flex items-start justify-between gap-4 p-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="font-medium break-words">{task.title}</span>
                  <p className="meta flex flex-wrap items-center gap-2">
                    {overdue && <StatusBadge status="overdue" />}
                    {task.due_at ? `Due ${formatDateTime(task.due_at, client?.timezone ?? "UTC")}` : "No due date"}
                  </p>
                  <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    {client && <RowLink href={`/clients/${task.client_id}`} className={`${APP_LINK} break-words`}>{client.name}</RowLink>}
                    {contact && task.contact_id && <RowLink href={`/clients/${task.client_id}/contacts/${task.contact_id}`} className={`${APP_LINK} break-words`}>{contactName(contact)}</RowLink>}
                    {deal && task.opportunity_id && <RowLink href={`/clients/${task.client_id}/opportunities/${task.opportunity_id}`} className={`${APP_LINK} break-words`}>{deal.name}</RowLink>}
                    {reply && <RowLink href={reply} className={`${APP_LINK} break-words`}>Write it on Replies</RowLink>}
                    {gaps && <RowLink href={gaps} className={`${APP_LINK} break-words`}>Answer them on Knowledge</RowLink>}
                  </p>
                  <Collapsible flat title="Edit" label={`Edit ${task.title}`}>
                    <TaskEditForm clientId={task.client_id} task={task} timeZone={client?.timezone ?? "UTC"} team={teams.get(task.client_id) ?? []} />
                  </Collapsible>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <DoneButton taskId={task.id} title={task.title} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {found.length > TASK_LIMIT && <p className="meta">Showing the first {TASK_LIMIT} tasks.</p>}
    </div>
  );
}
