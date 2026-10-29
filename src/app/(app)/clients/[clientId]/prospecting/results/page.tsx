import { CircleAlert, CircleCheck, Flag, Hourglass, Info, Lightbulb } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cn } from "cn";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { SuggestionActions } from "@/components/prospecting/deliverability";
import { ProspectingTabs } from "@/components/prospecting/prospecting-tabs";
import { DataList } from "@/components/ui/data-list";
import { AUDIT_LIGHT_MONTHLY_CAP } from "@/lib/business-audit/thresholds";
import { getClient, getClientPowers, getOwnAccount, parseId, rows } from "@/lib/data/load";
import { formatCount, formatMoney } from "@/lib/format";
import { gate1View, gate2Now, type GateRow } from "@/lib/outreach/deliverability/today";
import { didntRows, HOOK_WORDS } from "@/lib/outreach/lead-words";
import { loadReviewQueue } from "@/lib/outreach/review";
import {
  type BreakdownRow, breakdownRow, costLines, costPerBookedCall, funnelSteps, googleCents, MIN_CONTACTED, PERSON_SECONDS, personMinutes, type RowCounts,
  type SourceKey, sourceRows,
} from "@/lib/outreach/results";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Results" };

// Results (Task R6e-1; lead engine spec rev 8 "R6e — Results and costs", Screen decision 15, Ruling EN417; the approved mockup
// design/mocks/r6/results.html with Screen decision 15's corrections: no website-search or OpenStreetMap rows). Top to bottom: the funnel
// (finding and outreach on their own scales), this month's costs (measured or entered, each labelled), cost per booked call (money only, and
// with person time at the Settings rate), budgets, the pilot gates per domain, then the tables by evidence strength, by source and by hook
// (counts always; a rate only from 100 contacted in the row), and the week's suggested change with Use and Ignore (owners and admins).
// Trifecta's own account only (the Prospecting layout answers 404 elsewhere; outreach_results refuses, OB001). Every figure is from the
// database's counts (public.outreach_results) or an owner's entry; person time is counts times the spec's stated minutes, said with them.

type Counts = {
  finding: { pulled: number; qualified: number; addressed: number; finished: number; by_person: number; didnt: Record<string, number> };
  tiers: Record<string, number>;
  outreach: {
    approved: number; contacted: number; sends: number; replied: number; positive: number; booked: number; held: number; no_show: number; proposals: number;
    won: number; won_cents: number; first_send_at: string | null;
  };
  by_strength: (RowCounts & { key: string })[];
  by_source: (RowCounts & { key: string })[];
  by_hook: (RowCounts & { key: string })[];
  month: {
    start: string; ai_microcents: number; ai_cap_cents: number | null; google: Record<string, number>; light_checks: number; approvals: number; checks: number;
    answers: number; test_calls: number; booked: number; rate_cents_per_hour: number; seats_cents: number | null; domains_cents: number | null; seeds_cents: number | null;
  };
};
type Suggestion = { id: number; run_id: number; step: number; phrase: string; counts: { words?: string }; sample_now: string; sample_suggested: string };

const STRENGTH_WORDS: Record<string, string> = {
  "1": "1: below the bar", "2": "2: a site weakness", "3": "3: automatic findings", "4": "4: a person's call or reviews seen", "5": "5: they asked us", none: "No strength",
};
// the month the costs count, in UTC (as ai_usage and the caps count it), said so (fix round, EN488 M5)
const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const hours = (minutes: number) => {
  const h = Math.round(minutes / 6) / 10;
  return `${h.toLocaleString("en-US")} hour${h === 1 ? "" : "s"}`;
};
const money = (cents: number | null) => (cents === null ? "—" : formatMoney(cents));

function Funnel({ title, steps, label }: { title: string; steps: { label: string; count: number }[]; label: string }) {
  const top = Math.max(1, steps[0]?.count ?? 0);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      <ol aria-label={label} className="flex flex-col gap-2">
        {funnelSteps(steps).map((s) => (
          <li key={s.label} className="grid min-w-0 grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto] items-center gap-3 max-sm:grid-cols-[minmax(0,1fr)_auto]">
            <span className="text-sm">{s.label}</span>
            <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-secondary max-sm:col-span-2 max-sm:row-start-2">
              <i className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, Math.round((s.count / top) * 1000) / 10)}%` }} />
            </span>
            <span className="text-right text-sm tabular-nums">
              <b>{formatCount(s.count)}</b>
              {s.share && <span className="meta ml-2">{s.share}</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Breakdown({ caption, head, rows: list, licensed = false }: { caption: string; head: string; rows: BreakdownRow[]; licensed?: boolean }) {
  return (
    <DataList<BreakdownRow>
      caption={caption}
      rows={list}
      rowKey={(r) => r.label}
      columns={[
        { header: head, cell: (r) => <span className="font-medium">{r.label}</span>, phone: "title" },
        { header: "Contacted", cell: (r) => formatCount(r.contacted), phone: "meta", num: true, unit: "contacted" },
        ...(licensed ? [{ header: "Licence confirmed", cell: (r: BreakdownRow) => formatCount(r.licensed ?? 0), phone: "meta" as const, num: true, unit: "licence confirmed" }] : []),
        { header: "Replied", cell: (r) => formatCount(r.replied), phone: "meta", num: true, unit: "replied" },
        { header: "Positive", cell: (r) => formatCount(r.positive), phone: "meta", num: true, unit: "positive" },
        { header: "Booked", cell: (r) => formatCount(r.booked), phone: "meta", num: true, unit: "booked" },
        { header: "Reply rate", cell: (r) => r.rate, phone: "below", num: true },
      ]}
    />
  );
}

export default async function ResultsPage({ params, searchParams }: PageProps<"/clients/[clientId]/prospecting/results">) {
  const clientId = parseId((await params).clientId);
  // the layout answers 404 for any other account; the page and the layout render side by side, so the page asks too (cached) before reading
  if (!(await getOwnAccount(clientId, (await getClient(clientId)).pack_key))) notFound();
  const run = Number((await searchParams).run);
  const runId = Number.isSafeInteger(run) && run > 0 ? run : null;
  const supabase = await createServerSupabase();
  const [client, powers, read, runRead, gateRead, domainRead, suggestionRead, queue] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    supabase.rpc("outreach_results", { p_client_id: clientId, ...(runId ? { p_run_id: runId } : {}) }),
    supabase.from("outbound_runs").select("id, name").eq("client_id", clientId).eq("kind", "prospecting").order("id"),
    supabase.from("outreach_gates").select("domain_id, gate, round, result, counts, decided_at, choice, choice_phrase, chosen_at").eq("client_id", clientId),
    supabase.from("sender_domains").select("id, domain, gate_stopped_at, retired_at").eq("client_id", clientId).order("domain"),
    supabase.from("outreach_suggestions").select("id, run_id, step, phrase, counts, sample_now, sample_suggested").eq("client_id", clientId).eq("status", "open").order("id"),
    loadReviewQueue(supabase, clientId, 0),
  ]);
  if (read.error) throw new Error(`could not load the results (${read.error.code})`);
  const c = read.data as unknown as Counts;
  const runs = rows(runRead, "load the runs") as { id: number; name: string }[];
  const gates = rows(gateRead, "load the gates") as (GateRow & { domain_id: number; gate: number })[];
  const domains = rows(domainRead, "load the domains") as { id: number; domain: string; gate_stopped_at: string | null; retired_at: string | null }[];
  const suggestions = (rows(suggestionRead, "load the suggestions") as Suggestion[]).filter((s) => runId === null || s.run_id === runId);
  const zone = client.timezone;
  const base = `/clients/${clientId}/prospecting`;
  const o = c.outreach;
  const m = c.month;

  // this month's money (measured or entered) and person time (counts times the stated minutes)
  const costs = costLines({
    seatsCents: m.seats_cents, domainsCents: m.domains_cents, seedsCents: m.seeds_cents, aiMicrocents: Number(m.ai_microcents), googleCents: googleCents(m.google),
    lightChecks: m.light_checks,
  });
  const minutes = personMinutes({ approvals: m.approvals, checks: m.checks, answers: m.answers, testCalls: m.test_calls });
  const perCall = costPerBookedCall(costs.totalCents, minutes, m.rate_cents_per_hour, m.booked);
  const monthStart = DAY.format(new Date(m.start));
  const rate = formatMoney(m.rate_cents_per_hour);
  const peopleCents = Math.round((minutes * m.rate_cents_per_hour) / 60);
  // EN488 M5: the first send's day in the account's own zone
  const first = o.first_send_at ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: zone }).format(new Date(o.first_send_at)) : null;
  const headline = o.contacted === 0
    ? "No prospecting email has gone yet. The finding numbers count from the first day."
    : `${formatCount(o.booked)} booked call${o.booked === 1 ? "" : "s"} from ${formatCount(o.contacted)} business${o.contacted === 1 ? "" : "es"} contacted since the first send on ${first}. ` +
      (perCall.moneyOnlyCents === null
        ? `No call booked since ${monthStart} (UTC), so this month has no cost per booked call yet.`
        : `Since ${monthStart} (UTC), a booked call cost ${formatMoney(perCall.moneyOnlyCents)} in money, ${formatMoney(perCall.withPeopleCents!)} with person time.`);
  const didnt = didntRows(c.finding.didnt, c.finding.by_person);
  const tiers = Object.entries(c.tiers).sort(([, a], [, b]) => b - a);
  const keyed = (list: (RowCounts & { key: string })[]) => new Map(list.map((r) => [r.key, r]));
  const strength = [...keyed(c.by_strength)].sort(([a], [b]) => a.localeCompare(b)).map(([k, r]) => breakdownRow(STRENGTH_WORDS[k] ?? `Strength ${k}`, r));
  const hooks = [...keyed(c.by_hook)].map(([k, r]) => breakdownRow(HOOK_WORDS[k] ?? k, r));
  const sources = sourceRows(Object.fromEntries(c.by_source.map((r) => [r.key, r])) as Partial<Record<SourceKey, RowCounts>>, false);
  const aiUsedCents = Math.round(Number(m.ai_microcents) / 1_000_000);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader title="Results" intro="Whether prospecting pays: what was found, what was sent, what came back, and what it cost. Every figure is measured or entered, and says which." />
      <ProspectingTabs clientId={clientId} current="results" toReview={queue.total} />

      <p className="max-w-[72ch] text-[1.0625rem] leading-7 font-medium">{headline}</p>
      {runs.length > 1 && (
        <nav aria-label="Results for" className="flex flex-wrap gap-2">
          {[{ id: null, name: "All runs" }, ...runs].map((r) => (
            <Link key={r.id ?? 0} href={r.id ? `${base}/results?run=${r.id}` : `${base}/results`} aria-current={r.id === runId ? "page" : undefined}
              className={cn("rounded-full border px-3 py-1 text-sm", r.id === runId ? "border-primary bg-primary/10 font-medium" : "text-muted-foreground hover:text-foreground")}>
              {r.name}
            </Link>
          ))}
        </nav>
      )}

      <section aria-labelledby="funnel-title" className="card flex min-w-0 flex-col gap-4 p-5 max-md:p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="funnel-title" className="section-title">From found to won</h2>
          <p className="meta">{`Each step's share of the step before, once that step has ${MIN_CONTACTED}`}</p>
        </div>
        <div className="grid min-w-0 gap-6 lg:grid-cols-2">
          <Funnel title="Finding (one scale)" label="Finding" steps={[
            { label: "Businesses pulled", count: c.finding.pulled }, { label: "Fit the run", count: c.finding.qualified },
            { label: "Email on their own site", count: c.finding.addressed }, { label: "Finished leads", count: c.finding.finished },
          ]} />
          {o.contacted === 0 ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">Outreach (its own scale)</h3>
              <p className="text-sm">{`No emails sent yet. ${formatCount(o.approved)} lead${o.approved === 1 ? "" : "s"} approved so far; outreach results start with the first send.`}</p>
            </div>
          ) : (
            <Funnel title="Outreach (its own scale)" label="Outreach" steps={[
              // fix round 3 (EN490): "Ever approved", as approvals a new offer took back since still count
              { label: "Ever approved", count: o.approved }, { label: "Contacted", count: o.contacted }, { label: "Replied", count: o.replied }, { label: "Positive", count: o.positive },
              { label: "Booked", count: o.booked }, { label: "Call held", count: o.held }, { label: "Proposal sent", count: o.proposals }, { label: "Won", count: o.won },
            ]} />
          )}
        </div>
        {o.contacted > 0 && (
          <p className="text-sm">
            {`${formatCount(o.sends)} email${o.sends === 1 ? "" : "s"} sent. Won: ${formatCount(o.won)} deal${o.won === 1 ? "" : "s"}, ${formatMoney(o.won_cents)}. `}
            {`Booked, did not join: ${formatCount(o.no_show)}.`}
          </p>
        )}
        <div className="grid min-w-0 gap-4 md:grid-cols-2">
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-medium">{`Why businesses didn't make it (${formatCount(didnt.reduce((n, r) => n + r.count, 0))})`}</summary>
            {didnt.length === 0 ? <p className="meta mt-2">None yet.</p> : (
              <ul className="mt-2 flex flex-col gap-1">{didnt.map((r) => <li key={r.words} className="flex justify-between gap-3 text-sm"><span>{r.words}</span><b className="tabular-nums">{formatCount(r.count)}</b></li>)}</ul>
            )}
          </details>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-medium">{`Finished leads by hook (${formatCount(tiers.reduce((n, [, v]) => n + v, 0))})`}</summary>
            {tiers.length === 0 ? <p className="meta mt-2">None yet.</p> : (
              <ul className="mt-2 flex flex-col gap-1">{tiers.map(([k, v]) => <li key={k} className="flex justify-between gap-3 text-sm"><span>{HOOK_WORDS[k] ?? k}</span><b className="tabular-nums">{formatCount(v)}</b></li>)}</ul>
            )}
          </details>
        </div>
      </section>

      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section aria-labelledby="costs-title" className="card flex min-w-0 flex-col">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4 pb-3 max-md:px-4">
            <h2 id="costs-title" className="section-title">Costs this month (UTC)</h2>
            <p className="meta">{`Since ${monthStart} (UTC)`}</p>
          </div>
          <table className="data-table w-full">
            <caption className="sr-only">Costs this month</caption>
            <thead><tr><th scope="col">Item</th><th scope="col">How we know</th><th scope="col" className="num">Amount</th></tr></thead>
            <tbody>
              {costs.lines.map((l) => (
                <tr key={l.item}>
                  <th scope="row" className="font-normal whitespace-normal">{l.item}</th>
                  <td>{l.how}</td>
                  <td className="num tabular-nums">{l.how === "Off" ? "Off" : money(l.cents)}</td>
                </tr>
              ))}
              <tr><th scope="row">Total</th><td>{costs.missing.length ? "Without what is not entered" : "Measured and entered"}</td><td className="num font-semibold tabular-nums">{formatMoney(costs.totalCents)}</td></tr>
            </tbody>
          </table>
          <div className="flex flex-col gap-2 border-t px-5 py-4 max-md:px-4">
            <p className="meta">The costs above include the agency&apos;s site checks and all of the account&apos;s AI use.</p>
            <h3 className="text-sm font-semibold">{`Cost per booked call (${formatCount(m.booked)} booked this month, UTC)`}</h3>
            <dl className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border px-3 py-2"><dt className="meta">Money only</dt><dd className="text-xl font-semibold tabular-nums">{money(perCall.moneyOnlyCents)}</dd></div>
              <div className="rounded-lg border px-3 py-2"><dt className="meta">With person time</dt><dd className="text-xl font-semibold tabular-nums">{money(perCall.withPeopleCents)}</dd></div>
            </dl>
            <p className="text-sm">
              {`${formatMoney(costs.totalCents)} of money, plus about ${hours(minutes)} of person time at ${rate} an hour, ${formatMoney(peopleCents)}. `}
              {`Person time is counted, not timed (estimates): ${formatCount(m.approvals)} approval${m.approvals === 1 ? "" : "s"} at ${PERSON_SECONDS.approval} seconds, ${formatCount(m.checks)} lead decision${m.checks === 1 ? "" : "s"} at ${PERSON_SECONDS.check} seconds, `}
              {`${formatCount(m.answers)} answer${m.answers === 1 ? "" : "s"} at ${PERSON_SECONDS.answer / 60} minutes and ${formatCount(m.test_calls)} test call${m.test_calls === 1 ? "" : "s"} at ${PERSON_SECONDS.testCall / 60} minutes.`}
            </p>
            {costs.missing.length > 0 && <p className="flex items-start gap-2 text-sm"><CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />{`Not entered: ${costs.missing.join(", ")}. The total and the cost per booked call leave them out.`}</p>}
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <Link href={`/clients/${clientId}/settings/sending#person-time-title`} className="font-medium underline underline-offset-2">Change the hourly rate</Link>
              <Link href={`/clients/${clientId}/settings/sending#costs-title`} className="font-medium underline underline-offset-2">Enter the costs</Link>
            </p>
          </div>
        </section>

        <section aria-labelledby="budgets-title" className="card flex min-w-0 flex-col gap-3 p-5 max-md:p-4">
          <h2 id="budgets-title" className="section-title">Budgets this month (UTC)</h2>
          <p className="meta">Each stops what it pays for when it is reached; nothing goes over.</p>
          <ul className="flex flex-col gap-3">
            <li className="flex flex-col gap-1">
              <span className="flex justify-between gap-3 text-sm"><span>AI use</span><b className="tabular-nums">{m.ai_cap_cents === null ? `${formatMoney(aiUsedCents)}, no limit set` : `${formatMoney(aiUsedCents)} of ${formatMoney(m.ai_cap_cents)}`}</b></span>
            </li>
            <li className="flex flex-col gap-1">
              <span className="flex justify-between gap-3 text-sm"><span>Light site checks (the agency&apos;s)</span><b className="tabular-nums">{`${formatCount(m.light_checks)} of ${formatCount(AUDIT_LIGHT_MONTHLY_CAP)}`}</b></span>
            </li>
            <li className="text-sm"><span>Paid contact data</span>: off for every run, so every figure here is from free sources.</li>
          </ul>
        </section>
      </div>

      <section aria-labelledby="gates-title" className="card flex min-w-0 flex-col">
        <div className="flex flex-col gap-1 px-5 pt-4 pb-3 max-md:px-4">
          <h2 id="gates-title" className="section-title">Pilot gates per domain</h2>
          <p className="meta max-w-prose">Enforced by the system for each domain. Gate 1 checks deliverability after 200 sends; gate 2 counts the leads behind the first 1,000 sends, each once its sequence has finished and 10 business days have passed.</p>
        </div>
        {domains.length === 0 ? <p className="border-t px-5 py-4 text-sm max-md:px-4">No outreach domain yet.</p> : (
          <ul aria-label="Pilot gates" className="flex flex-col">
            {domains.map((d) => {
              const one = gate1View(gates.filter((g) => g.domain_id === d.id && g.gate === 1), zone, { stoppedAt: d.gate_stopped_at, retiredAt: d.retired_at });
              const two = one.chip ? gate2Now(gates.filter((g) => g.domain_id === d.id && g.gate === 2), zone) : null;
              const lines = [
                one.chip ? { ok: true, text: one.chip } : one.failed ? { ok: false, text: one.failed } : { ok: null, text: one.title },
                ...(two?.view ? [two.view.chip ? { ok: true, text: two.view.chip } : two.view.failed ? { ok: false, text: two.view.failed } : { ok: null, text: `${two.view.title}. ${two.view.pending ?? ""}`.trim() }] : []),
                ...(two?.chose ? [{ ok: null, text: two.chose }] : []),
              ];
              return (
                <li key={d.id} className="flex min-w-0 flex-col gap-2 border-t px-5 py-4 max-md:px-4">
                  <h3 className="font-semibold [overflow-wrap:anywhere]">{d.domain}</h3>
                  {lines.map((l) => (
                    <p key={l.text} className="flex items-start gap-2 text-sm">
                      {l.ok === true ? <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" /> : l.ok === false ? <Flag aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
                        : <Hourglass aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
                      <span>{l.text}</span>
                    </p>
                  ))}
                </li>
              );
            })}
          </ul>
        )}
        <p className="border-t px-5 py-3 text-sm max-md:px-4"><Link href={`${base}/sending`} className="font-medium underline underline-offset-2">Sending today</Link> shows each gate&apos;s counts and an owner&apos;s choices.</p>
      </section>

      <section aria-labelledby="strength-title" className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="strength-title" className="section-title">By evidence strength</h2>
          <p className="meta">{`A rate shows once a row has ${MIN_CONTACTED} contacted leads`}</p>
        </div>
        {strength.length === 0 ? <EmptyState icon={Info} title="No lead contacted yet">Each row fills in as leads are emailed.</EmptyState> : <Breakdown caption="Results by evidence strength" head="Strength" rows={strength} />}
      </section>
      <section aria-labelledby="source-title" className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="source-title" className="section-title">By source</h2>
          <p className="meta">{`A rate shows once a row has ${MIN_CONTACTED} contacted leads`}</p>
        </div>
        <Breakdown caption="Results by source" head="Source" rows={sources} licensed />
        <p className="meta">Paid contact data gets its own row when an owner turns it on.</p>
      </section>
      <section aria-labelledby="hook-title" className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="hook-title" className="section-title">By hook</h2>
          <p className="meta">The finding a lead&apos;s first email leads with; the weaker hook leaves the default only at the gates, after 200 sends each.</p>
        </div>
        {hooks.length === 0 ? <EmptyState icon={Info} title="No lead contacted yet">Each row fills in as leads are emailed.</EmptyState> : <Breakdown caption="Results by hook" head="Hook" rows={hooks} />}
      </section>

      <section aria-labelledby="suggest-title" className="card flex min-w-0 flex-col">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4 pb-3 max-md:px-4">
          <h2 id="suggest-title" className="section-title">Suggested change, this week</h2>
          <p className="meta">{`Only steps with ${MIN_CONTACTED} or more sends are graded`}</p>
        </div>
        {suggestions.length === 0 ? (
          <p className="border-t px-5 py-4 text-sm max-md:px-4">No change suggested. Grading runs every Monday on each step with 100 or more sends.</p>
        ) : (
          <ul aria-label="Suggested changes" className="flex flex-col">
            {suggestions.map((s) => (
              <li key={s.id} className="flex min-w-0 flex-col gap-3 border-t px-5 py-4 max-md:px-4">
                <p className="flex items-start gap-2 text-sm"><Lightbulb aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />{s.counts.words ?? `Try email ${s.step} without one of its phrases.`}</p>
                <div className="grid min-w-0 gap-3 md:grid-cols-2">
                  <figure className="flex min-w-0 flex-col gap-1 rounded-lg border p-3">
                    <figcaption className="meta">Now</figcaption>
                    <p className="text-sm whitespace-pre-line [overflow-wrap:anywhere]">{s.sample_now}</p>
                  </figure>
                  <figure className="flex min-w-0 flex-col gap-1 rounded-lg border border-primary/40 p-3">
                    <figcaption className="meta">Suggested</figcaption>
                    <p className="text-sm whitespace-pre-line [overflow-wrap:anywhere]">{s.sample_suggested}</p>
                  </figure>
                </div>
                {powers.admin ? <SuggestionActions clientId={clientId} suggestionId={s.id} /> : <p className="meta">An owner or admin uses or ignores it.</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
