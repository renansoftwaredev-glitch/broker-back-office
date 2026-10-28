import { CircleAlert, Info } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { RunControls } from "@/components/prospecting/run-controls";
import { RunStatusChip } from "@/components/prospecting/run-status";
import { buttonVariants } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { DataList } from "@/components/ui/data-list";
import { getClient, getClientPowers, parseId } from "@/lib/data/load";
import { dayWords, formatCount, plural } from "@/lib/format";
import { didntRows, pausedWords, START_PROBLEM_WORDS, tradesWords, yieldWords } from "@/lib/outreach/lead-words";
import { loadRun, loadRuns, planOf, todayOf } from "@/lib/outreach/screens";
import { createServerSupabase } from "@/lib/supabase/server";
import { cityOf } from "@/lib/time";

export const metadata = { title: "Prospecting run" };
export const maxDuration = 120; // Start and Resume kick the run's next find call after the answer

// A run's page (Task R6a-7; lead engine spec rev 8 "How a run moves", R6a-5's report "For R6a-7"): its state and moves, what stops it
// starting (private.outbound_start_problems), whether free sources keep up (yield_gate), its plan's areas with the weeks of supply left and
// the warning under 4 weeks (coverage_plan.warn), a Texas area skipped while Texas is off (find_counts.skipped, OB017), today's pull
// (find_day, find_left) and its funnel, and Didn't make it by reason with a person's skips (find_counts.total, by_person). Its leads have
// their own page.
const MODE_WORDS: Record<string, string> = { by_hand: "By hand", automatic: "Automatic", off: "Off" };

export default async function RunPage({ params }: PageProps<"/clients/[clientId]/prospecting/runs/[runId]">) {
  const { clientId: rawClient, runId: rawRun } = await params;
  const clientId = parseId(rawClient);
  const runId = parseId(rawRun);
  const supabase = await createServerSupabase();
  const [client, powers, run, cards] = await Promise.all([getClient(clientId), getClientPowers(clientId), loadRun(supabase, clientId, runId), loadRuns(supabase, clientId)]);
  const card = cards.find((r) => r.id === runId);
  const problems = run.status === "draft" || run.status === "review"
    ? ((await supabase.rpc("outbound_run_start_problems", { p_client_id: clientId, p_run_id: runId })).data ?? []).map((p) => START_PROBLEM_WORDS[p] ?? p)
    : [];
  const plan = planOf(run);
  const today = todayOf(run, client.timezone);
  const left = run.find_day === today.day ? run.find_left : 0;
  const total = run.find_counts?.total;
  const reasons = didntRows(total?.didnt ?? {}, run.find_counts?.by_person ?? 0);
  const base = `/clients/${clientId}/prospecting`;
  const notices = [
    yieldWords(run.yield_gate),
    plan.warn ? "Fewer than 4 weeks of supply left: add areas or trades to this run." : null,
    run.find_counts?.skipped === "OB017" ? "Texas is off: this run's Texas area is skipped until Trifecta's Texas registration or counsel's written confirmation turns it on. Its other areas go on." : null,
    run.status === "paused" ? pausedWords(run.paused_reason) : null,
  ].filter((n): n is string => n !== null);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        back={{ href: base, label: "Prospecting" }}
        title={run.name}
        meta={<span className="flex flex-wrap items-center gap-2"><RunStatusChip status={run.status} /><span>Strength {run.min_strength} and up · email {MODE_WORDS[run.email_mode]?.toLowerCase() ?? run.email_mode}</span></span>}
        actions={
          <>
            <Link href={`${base}/runs/${runId}/leads`} className={buttonVariants({ variant: "outline" })}>Leads</Link>
            {(run.status === "draft" || run.status === "review") && <Link href={`${base}/new?run=${runId}`} className={buttonVariants({ variant: "outline" })}>Edit setup</Link>}
            {/* Task R6b-4 (carry C231; spec "How a run moves", Done): a new draft with this run's settings; nothing is saved until its first Next */}
            <Link href={`${base}/new?from=${runId}`} className={buttonVariants({ variant: "outline" })}>Duplicate run</Link>
            <RunControls clientId={clientId} runId={runId} status={run.status} admin={powers.admin} />
          </>
        }
      />

      {notices.map((n) => (
        <p key={n} className="card flex max-w-3xl items-start gap-2 p-4 text-sm">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
          {n}
        </p>
      ))}
      {problems.length > 0 && (
        <div className="card flex max-w-3xl flex-col gap-1 p-4 text-sm">
          <p className="flex items-center gap-2 font-medium"><Info aria-hidden="true" className="size-4 text-info" />Before it can start, it needs:</p>
          <ul className="list-disc pl-6">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}

      <section aria-labelledby="today-title" className="card flex flex-col gap-3 p-5 max-md:p-4">
        <h2 id="today-title" className="section-title">Today</h2>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {([["Businesses checked", today.pulled], ["Finished", today.finished], ["Still to check today", left], ["Being checked", card?.checking ?? 0]] as const).map(([label, n]) => (
            <div key={label} className="flex flex-col gap-1 rounded-lg border px-4 py-3">
              <dt className="meta">{label}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{formatCount(n)}</dd>
            </div>
          ))}
        </dl>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <Link href={`${base}/runs/${runId}/leads?tab=ready`} className="underline underline-offset-4">Ready to approve: {formatCount(card?.ready ?? 0)}</Link>
          <Link href={`${base}/runs/${runId}/leads?tab=check`} className="underline underline-offset-4">Check these: {formatCount(card?.check ?? 0)}</Link>
          <Link href={`${base}/runs/${runId}/leads?tab=didnt`} className="underline underline-offset-4">Didn&apos;t make it today</Link>
        </p>
        <p className="meta">It finds new businesses every weekday from 5 a.m. {cityOf(client.timezone)} time, only as many as this week&apos;s target needs.</p>
      </section>

      <section aria-labelledby="areas-title" className="flex flex-col gap-3">
        <h2 id="areas-title" className="section-title">Areas, in the order to work through</h2>
        <DataList
          caption="Areas, in the order to work through"
          rows={plan.areas.map((a, i) => ({ ...a, i }))}
          rowKey={(a) => a.key}
          columns={[
            { header: "Area", cell: (a) => `${a.name}, ${a.state}`, phone: "title" },
            { header: "Now", cell: (a) => (a.i === plan.current ? <Chip tone="info" dot>Working here</Chip> : a.i < plan.current ? <Chip dot>Used up</Chip> : <Chip dot>Next</Chip>), phone: "aside" },
            { header: "Supply left", cell: (a) => (typeof a.weeks === "number" ? `${plural(Math.floor(a.weeks), "week")}` : "Not counted yet"), phone: "meta" },
            { header: "Checked", cell: (a) => formatCount(run.find_counts?.areas?.[a.key]?.candidates ?? 0), phone: "meta", num: true, unit: "checked" },
            { header: "Finished", cell: (a) => formatCount(run.find_counts?.areas?.[a.key]?.finished ?? 0), phone: "meta", num: true, unit: "finished" },
          ]}
        />
      </section>

      <section aria-labelledby="didnt-title" className="card flex flex-col gap-3 p-5 max-md:p-4">
        <h2 id="didnt-title" className="section-title">Didn&apos;t make it, since the run started</h2>
        {reasons.length === 0 ? (
          <p className="meta">Nothing yet.</p>
        ) : (
          <ul aria-labelledby="didnt-title" className="flex flex-col gap-1 text-sm">
            {reasons.map((r) => (
              <li key={r.words} className="flex justify-between gap-3 border-b py-1 last:border-0"><span>{r.words}</span><span className="font-medium tabular-nums">{formatCount(r.count)}</span></li>
            ))}
          </ul>
        )}
        <p className="meta">
          {formatCount(total?.finished ?? 0)} finished of {formatCount(total?.candidates ?? 0)} businesses checked. Each business skipped is not checked again for 12 months.
        </p>
      </section>

      <section aria-labelledby="setup-title" className="card flex flex-col gap-2 p-5 text-sm max-md:p-4">
        <h2 id="setup-title" className="section-title">Setup</h2>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
          <dt className="meta">Trades</dt><dd>{tradesWords(run.trades)}</dd>
          <dt className="meta">Evidence</dt><dd>Strength {run.min_strength} and up (no online booking, or only a phone, is strength 3)</dd>
          <dt className="meta">Finished leads a week</dt><dd>{run.weekly_target ?? "36 until the mailboxes set the pace"}</dd>
          <dt className="meta">Email</dt><dd>{MODE_WORDS[run.email_mode] ?? run.email_mode}{run.daily_cap ? `, at most ${run.daily_cap} a day` : ""}</dd>
          <dt className="meta">Ends</dt><dd>{run.ends_on ? dayWords(run.ends_on) : "No end date"}</dd>
        </dl>
      </section>
    </div>
  );
}
