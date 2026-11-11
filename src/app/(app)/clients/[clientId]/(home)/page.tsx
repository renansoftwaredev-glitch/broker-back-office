import { ChartNoAxesColumn, Search } from "lucide-react";
import Link from "next/link";
import { OpenPaletteButton } from "@/components/command-palette";
import { DuePanel, KeyNumbers, StagePanel } from "@/components/dashboard-panels";
import { GettingStarted, ShowGettingStarted } from "@/components/getting-started";
import { TodayCard, WhereThingsAre } from "@/components/home-panels";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { UsageNotice } from "@/components/usage-notice";
import { isStatusOnly } from "@/lib/automation/content";
import { loadDashboard } from "@/lib/dashboard/load";
import { getClient, getClientPowers, parseId } from "@/lib/data/load";
import { loadHome } from "@/lib/home/load";
import { getEntitlements } from "@/lib/plans/entitlements";
import { cityOf, localPeriod } from "@/lib/time";

export const metadata = { title: "Home" };

// A greeting by the client's own clock.
const greeting = (hour: number) => (hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");

// A client's Home (Task 96d, direction §3.2): while the client is new, a "Get [client] ready to run on its own" checklist built from its own
// data, beside what is waiting today and where things are; then the key numbers (engine and parity tasks), open value by stage and what is
// due. The checklist goes away when all five steps are done, or for this user when they hide it. Dates and periods are the client's own.
export default async function ClientHomePage({ params }: PageProps<"/clients/[clientId]">) {
  const client = await getClient(parseId((await params).clientId));
  const now = new Date(); // read when the page is rendered, which is on every request
  const timeZone = client.timezone;
  const [{ tasks, collectedCents, reviews, ...summary }, powers, home, { usage }] = await Promise.all([
    loadDashboard(client.id, timeZone, now),
    getClientPowers(client.id),
    loadHome(client.id, client.pack_key),
    getEntitlements(client.id),
  ]);
  const show = (options: Intl.DateTimeFormatOptions, date = now) => new Intl.DateTimeFormat("en-US", { ...options, timeZone }).format(date);
  const hour = Number(show({ hour: "numeric", hourCycle: "h23" }));
  const ready = !home.hidden && !home.checklist.complete;
  const today = <TodayCard clientId={client.id} leads={summary.leads.count} tasks={tasks.today + tasks.overdue} deals={home.dealsMine} attention={home.attention} />;
  const due = <DuePanel clientId={client.id} due={tasks.due} total={tasks.today + tasks.overdue} now={now} timeZone={timeZone} />;

  return (
    <div className="flex flex-col gap-6">
      {/* the client's name is the page's h1, so each Home names its client; the greeting goes under it (QA-1 G25) */}
      <PageHeader
        title={client.name}
        intro={`${greeting(hour)} · ${show({ weekday: "long", month: "long", day: "numeric" })} · ${show({ hour: "numeric", minute: "2-digit" })} in ${cityOf(timeZone)}`}
        actions={
          <>
            {/* a hidden checklist that is not done yet can come back (review M8) */}
            {home.hidden && !home.checklist.complete && <ShowGettingStarted clientId={client.id} />}
            {/* what the CRM did for the client last month (engine Task 91) */}
            <Link href={`/clients/${client.id}/results`} className={buttonVariants({ variant: "outline" })}>
              <ChartNoAxesColumn aria-hidden="true" />
              Last month&apos;s results
            </Link>
            <OpenPaletteButton kbd className={`${buttonVariants({ variant: "outline" })} max-md:hidden`}>
              <Search aria-hidden="true" />
              Find anything
            </OpenPaletteButton>
          </>
        }
      />
      {/* The allowance between 80% and 90% shows here and on Plan; from 90% the client layout shows it on every page (decision 3). */}
      <UsageNotice usage={usage} band="near" />
      {ready && (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <GettingStarted title={`Get ${client.name} ready to run on its own`} checklist={home.checklist} hideFor={client.id} />
          <div className="flex flex-col gap-6">
            {today}
            <WhereThingsAre />
          </div>
        </div>
      )}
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
        {ready ? (
          due
        ) : (
          <div className="flex flex-col gap-6">
            {today}
            {due}
          </div>
        )}
      </div>
    </div>
  );
}
