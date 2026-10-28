import { CircleAlert, Crosshair, Plus } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { ProspectingTabs } from "@/components/prospecting/prospecting-tabs";
import { RunStatusChip } from "@/components/prospecting/run-status";
import { buttonVariants } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { DataList } from "@/components/ui/data-list";
import { getClient, parseId } from "@/lib/data/load";
import { formatCount, plural } from "@/lib/format";
import { yieldWords } from "@/lib/outreach/lead-words";
import { loadReviewQueue } from "@/lib/outreach/review";
import { loadRuns, planOf, type RunCard, todayOf } from "@/lib/outreach/screens";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Prospecting" };

// Prospecting home (Task R6a-7; lead engine spec rev 8 "Screens", Screen decision 1: drawn here first, its states from revision 4's list):
// the runs with today's finished leads, the leads waiting for a person, whether free sources keep up (R6a-5's yield gate) and how many weeks of
// supply are left (find_counts.supply_weeks); what is switched on for the account (open map data, the licence records, Texas, paid contact
// data: not built yet, R6a-9). Trifecta's own account only (layout.tsx).
export default async function ProspectingPage({ params }: PageProps<"/clients/[clientId]/prospecting">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [client, runs, states, queue] = await Promise.all([
    getClient(clientId),
    loadRuns(supabase, clientId),
    supabase.rpc("outbound_state_settings", { p_client_id: clientId }),
    loadReviewQueue(supabase, clientId, 0), // Task R6b-4: how many wait in To review (the counts only)
  ]);
  const texas = (states.data as { texas_prospecting?: boolean } | null)?.texas_prospecting === true;
  const base = `/clients/${clientId}/prospecting`;
  const finishedToday = runs.reduce((s, r) => s + todayOf(r, client.timezone).finished, 0);
  const ready = runs.reduce((s, r) => s + r.ready, 0);
  const low = runs.filter((r) => r.status === "running" && yieldWords(r.yield_gate));
  const short = runs.filter((r) => r.status === "running" && planOf(r).warn);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Prospecting"
        intro="Local businesses found for you each weekday, checked against their own websites, each with a first email. Nothing goes out until a person approves it."
        actions={<Link href={`${base}/new`} className={buttonVariants()}><Plus aria-hidden="true" />New run</Link>}
      />
      {/* Task R6b-4 fix round 1 (EN467, B16): the section's tabs, with To review's count */}
      <ProspectingTabs clientId={clientId} current="runs" toReview={queue.total} />

      {runs.length > 0 && (
        <section aria-labelledby="today-title" className="card flex flex-col gap-3 p-5 max-md:p-4">
          <h2 id="today-title" className="section-title">Today</h2>
          <dl className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1 rounded-lg border px-4 py-3">
              <dt className="meta">Finished leads today</dt>
              <dd className="text-2xl font-semibold tabular-nums">{formatCount(finishedToday)}</dd>
            </div>
            <div className="flex flex-col gap-1 rounded-lg border px-4 py-3">
              <dt className="meta">Ready to approve</dt>
              <dd className="text-2xl font-semibold tabular-nums">{formatCount(ready)}</dd>
            </div>
            <div className="flex flex-col gap-1 rounded-lg border px-4 py-3">
              <dt className="meta">Runs finding</dt>
              <dd className="text-2xl font-semibold tabular-nums">{formatCount(runs.filter((r) => r.status === "running").length)}</dd>
            </div>
          </dl>
          {[...low.map((r) => `${r.name}: ${yieldWords(r.yield_gate)}`), ...short.map((r) => `${r.name}: fewer than 4 weeks of supply left. Add areas or trades to this run.`)].map((words) => (
            <p key={words} className="flex items-start gap-2 text-sm">
              <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
              {words}
            </p>
          ))}
        </section>
      )}

      <section aria-labelledby="runs-title" className="flex flex-col gap-3">
        <h2 id="runs-title" className="section-title">Runs</h2>
        {runs.length === 0 ? (
          <EmptyState icon={Crosshair} title="No runs yet">
            A run finds local businesses in your trades and areas every weekday and writes each one&apos;s first email. Start with New run.
          </EmptyState>
        ) : (
          <DataList<RunCard>
            caption="Runs"
            rows={runs}
            rowKey={(r) => r.id}
            columns={[
              { header: "Run", cell: (r) => <Link href={`${base}/runs/${r.id}`} className="row-link font-medium">{r.name}</Link>, phone: "title" },
              { header: "Status", cell: (r) => <RunStatusChip status={r.status} />, phone: "aside" },
              { header: "Area now", cell: (r) => { const p = planOf(r); return p.areas[p.current]?.name ?? (p.areas.length ? "Every area used" : "No area yet"); }, phone: "meta" },
              { header: "Finished today", cell: (r) => formatCount(todayOf(r, client.timezone).finished), phone: "meta", num: true, unit: "finished today" },
              { header: "Ready to approve", cell: (r) => formatCount(r.ready), phone: "meta", num: true, unit: "ready" },
              { header: "Check these", cell: (r) => formatCount(r.check), phone: "meta", num: true, unit: "to check" },
              {
                header: "Free sources", phone: "below",
                cell: (r) => (yieldWords(r.yield_gate) ? <Chip tone="warning" dot>Running low</Chip> : <Chip tone="success" dot>Keeping up</Chip>),
              },
              {
                header: "Supply", phone: "below",
                cell: (r) => (typeof r.find_counts?.supply_weeks === "number" ? `${plural(Math.floor(r.find_counts.supply_weeks), "week")} left` : "Counted at the first finding"),
              },
            ]}
          />
        )}
      </section>

      <section aria-labelledby="on-title" className="card flex flex-col gap-2 p-5 max-md:p-4">
        <h2 id="on-title" className="section-title">What is switched on</h2>
        <ul className="flex flex-col gap-1.5 text-sm">
          <li><b>Open map data</b>: on. Finds the businesses, free; each is confirmed against its own website.</li>
          <li><b>State licence records</b>: on for Florida, weekly. A licence match only adds a fact; no match drops nothing.</li>
          <li><b>Texas</b>: {texas ? "on." : "off. Texas areas wait for Trifecta's Texas registration or counsel's written confirmation."}</li>
          <li><b>Paid contact data</b>: not turned on. Leads come from free sources only.</li>
          <li><b>Sending</b>: set up in <Link href={`/clients/${clientId}/settings/sending`} className="underline underline-offset-4">Settings, Sending</Link>; the sources are named in <Link href={`/clients/${clientId}/settings/data-sources`} className="underline underline-offset-4">Settings, Data sources</Link>.</li>
        </ul>
      </section>
    </div>
  );
}
