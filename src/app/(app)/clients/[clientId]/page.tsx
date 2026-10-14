import { DuePanel, KeyNumbers, StagePanel } from "@/components/dashboard-panels";
import { loadDashboard } from "@/lib/dashboard/load";
import { isStatusOnly } from "@/lib/automation/content";
import { getClient, getClientPowers, parseId } from "@/lib/data/load";
import { cityOf, localPeriod } from "@/lib/time";

export const metadata = { title: "Dashboard" };

// The client at a glance: five key numbers (six with Business Profile reviews, Task 31), open value by stage and what is due today. Dates and periods are the client's own.
export default async function ClientDashboardPage({ params }: PageProps<"/clients/[clientId]">) {
  const client = await getClient(parseId((await params).clientId));
  const now = new Date(); // read when the page is rendered, which is on every request
  const timeZone = client.timezone;
  const [{ tasks, collectedCents, reviews, ...summary }, powers] = await Promise.all([loadDashboard(client.id, timeZone, now), getClientPowers(client.id)]);
  const show = (options: Intl.DateTimeFormatOptions, date = now) => new Intl.DateTimeFormat("en-US", { ...options, timeZone }).format(date);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Dashboard</h1>
        <p className="meta">
          {client.name} · {show({ weekday: "long", month: "long", day: "numeric" })} · {show({ hour: "numeric", minute: "2-digit" })} in {cityOf(timeZone)}
        </p>
      </div>
      <KeyNumbers
        clientId={client.id}
        summary={summary}
        tasks={tasks}
        since={show({ weekday: "short", month: "short", day: "numeric" }, new Date(localPeriod("week", now, timeZone).start))}
        collected={isStatusOnly(client.pack_key) && !powers.money ? null : collectedCents}
        reviews={reviews}
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <StagePanel clientId={client.id} pipeline={summary.pipeline} />
        <DuePanel clientId={client.id} due={tasks.due} total={tasks.today + tasks.overdue} now={now} timeZone={timeZone} />
      </div>
    </div>
  );
}
