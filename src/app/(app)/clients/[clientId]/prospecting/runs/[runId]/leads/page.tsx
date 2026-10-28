import Link from "next/link";
import { cn } from "cn";
import { PageHeader } from "@/components/page-header";
import { type CheckLead, CheckThese } from "@/components/prospecting/check-these";
import { LeadDrawer } from "@/components/prospecting/lead-drawer";
import { type ReadyLead, ReadyList } from "@/components/prospecting/ready-list";
import { getClient, getClientPowers, param, parseId } from "@/lib/data/load";
import { callReadiness } from "@/lib/calls/ready";
import { formatCount } from "@/lib/format";
import { DIDNT_WORDS, didntRows, endedWords, erasedWords, SOURCE_STOPPED_LINE, strengthWords } from "@/lib/outreach/lead-words";
import { type LeadCard, loadLead, loadLeads, loadRun } from "@/lib/outreach/screens";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export const metadata = { title: "Leads" };

// A run's leads (Task R6a-7; lead engine spec rev 8 "Screens", Screen decisions 2, 4, 11, 13; the mock leads.html): Ready to approve, each
// lead with its first email (?tab=ready, the default), Check these (?tab=check) and Didn't make it today with counts, reasons and samples
// (?tab=didnt). ?lead=<id> opens the lead drawer (lead-drawer.tsx) in place of the queue. Trifecta's own account only (layout.tsx).
const TABS = [["ready", "Ready to approve"], ["check", "Check these"], ["didnt", "Didn't make it today"]] as const;
const SENDS: Record<string, string> = {
  by_hand: "By hand: a person presses Send in Sending today, in the send window",
  automatic: "By itself, in the send window, under the caps",
  off: "Not by email: this run's email is off",
};
const WHY: Record<string, string> = {
  only_phone: "Only a phone after hours: no online booking, and no form, chat or text.",
  no_booking: "No way to book online on their site.",
  site_weakness: "Their site has a weakness a customer meets.",
  called: "A test call rang out.",
  reviews: "Their reviews show customers waiting.",
  asked: "They asked us.",
};

export default async function LeadsPage({ params, searchParams }: PageProps<"/clients/[clientId]/prospecting/runs/[runId]/leads">) {
  const { clientId: rawClient, runId: rawRun } = await params;
  const query = await searchParams;
  const clientId = parseId(rawClient);
  const runId = parseId(rawRun);
  const tab = TABS.some(([t]) => t === param(query.tab)) ? param(query.tab) : "ready";
  const leadId = Number(param(query.lead));
  const supabase = await createServerSupabase();
  const [client, powers, run] = await Promise.all([getClient(clientId), getClientPowers(clientId), loadRun(supabase, clientId, runId)]);
  const now = new Date();
  const base = `/clients/${clientId}/prospecting/runs/${runId}/leads`;
  const backHref = `${base}?tab=${tab}`;
  const sends = SENDS[run.email_mode] ?? SENDS.by_hand!;
  const today = localDate(now, client.timezone);
  const found = (iso: string) => (localDate(new Date(iso), client.timezone) === today ? "Found today" : `Found ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: client.timezone }).format(new Date(iso))}`);
  const tradeName = (t: string | null) => (t ? (t === "hvac" ? "HVAC" : t[0]!.toUpperCase() + t.slice(1)) : null);
  const meta = (l: LeadCard) => [tradeName(l.trade), l.city, found(l.createdAt)].filter(Boolean).join(" · ");

  if (Number.isSafeInteger(leadId) && leadId > 0) {
    const [lead, ready] = await Promise.all([loadLead(supabase, clientId, runId, leadId, now), callReadiness(supabase, clientId)]);
    return (
      <div className="flex flex-col gap-6">
        <PageHeader back={{ href: `/clients/${clientId}/prospecting/runs/${runId}`, label: run.name }} title="Leads" />
        {lead ? (
          <LeadDrawer clientId={clientId} lead={{ ...lead, trade: tradeName(lead.trade) }} runBar={run.min_strength} zone={client.timezone}
            backHref={backHref} sends={sends} ready={ready} admin={powers.admin} now={now} />
        ) : (
          <p className="card p-5 text-sm">This lead is not here any more: it was erased, or it belongs to another run. <Link href={backHref} className="underline underline-offset-4">Back to leads</Link></p>
        )}
      </div>
    );
  }

  const data = await loadLeads(supabase, clientId, run, client.timezone, now);
  const counts: Record<string, number> = { ready: data.ready.length, check: data.check.length, didnt: data.total };
  const readyLeads: ReadyLead[] = data.ready.map((l) => ({
    id: l.id, name: l.name, meta: meta(l), why: l.tier ? (WHY[l.tier] ?? null) : null, strength: l.strength === null ? "Strength not set" : strengthWords(l.strength, l.tier),
    email1: l.email1, to: l.email, emailFailed: l.emailFailed, sourceStopped: l.sourceStopped,
    // Task R6b-4 (Screen decision 2; carry C231): its email in To review, and what the filters read
    toReview: l.toReview, level: l.strength, trade: tradeName(l.trade), area: l.county ?? l.city,
  }));
  // Task R6b-4 (carry C231): the banner's count of first emails approved today, in the account's zone
  const approvedToday = data.approved.filter((l) => l.email1?.approvedAt && localDate(new Date(l.email1.approvedAt), client.timezone) === today).length;
  const checkLeads: CheckLead[] = data.check.map((l) => ({ id: l.id, name: l.name, meta: meta(l), why: l.why }));
  const rows = didntRows(data.didnt, data.byPerson);
  // fix round 1 (EN462, R2): what Erase removed and what stayed, and why (its reason codes in the query, never an address)
  const erased = param(query.erased) === "1" ? erasedWords({ contact: param(query.contact) || undefined, company: param(query.company) || undefined }) : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        back={{ href: `/clients/${clientId}/prospecting/runs/${runId}`, label: run.name }}
        title="Leads"
        intro="Finished leads wait here, each with its first email. Nothing goes out until a person approves it."
      />
      {erased && (
        <div role="status" className="card flex flex-col gap-1 p-4 text-sm">
          {erased.map((line, i) => <p key={line} className={i === 0 ? "font-medium" : undefined}>{line}</p>)}
        </div>
      )}
      <nav aria-label="Lead queues" className="flex flex-wrap gap-2">
        {TABS.map(([key, label]) => (
          <Link key={key} href={`${base}?tab=${key}`} aria-current={tab === key ? "page" : undefined}
            className={cn("rounded-full border px-3 py-1 text-sm", tab === key ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent")}>
            {label} <span className="tabular-nums">{formatCount(counts[key] ?? 0)}</span>
          </Link>
        ))}
      </nav>

      {tab === "ready" && (
        <>
          <ReadyList clientId={clientId} leadsHref={backHref} reviewHref={`/clients/${clientId}/prospecting/review`} leads={readyLeads} sends={sends} approvedToday={approvedToday} />
          {data.approved.length > 0 && (
            <section aria-labelledby="approved-title" className="flex flex-col gap-2">
              <h2 id="approved-title" className="section-title">Approved, waiting to go</h2>
              <p className="meta">{run.email_mode === "by_hand" ? "Each waits in Sending today for a person to press Send." : "Each goes in the send window, under the caps."}</p>
              <ul aria-labelledby="approved-title" className="card flex flex-col divide-y">
                {data.approved.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                    <span className="min-w-0">
                      <span className="font-medium">{l.name}</span><span className="meta block">{meta(l)}</span>
                      {l.sourceStopped && <span className="block text-sm font-medium">{`${SOURCE_STOPPED_LINE}: it waits until the stop is lifted on Sending today.`}</span>}
                    </span>
                    <Link href={`${backHref}&lead=${l.id}`} aria-label={`Open the lead: ${l.name}`} className="underline underline-offset-4">Open the lead</Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data.ended.length > 0 && (
            <section aria-labelledby="ended-title" className="flex flex-col gap-2">
              <h2 id="ended-title" className="section-title">Ended before its email went</h2>
              <ul aria-labelledby="ended-title" className="card flex flex-col divide-y">
                {data.ended.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                    <span className="min-w-0"><span className="font-medium">{l.name}</span><span className="meta block">{endedWords(l.reason)}</span></span>
                    <Link href={`${backHref}&lead=${l.id}`} aria-label={`Open the lead: ${l.name}`} className="underline underline-offset-4">Open the lead</Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data.checking > 0 && <p className="meta">{formatCount(data.checking)} more {data.checking === 1 ? "business is" : "businesses are"} being checked; finished ones join this list.</p>}
        </>
      )}

      {tab === "check" && <CheckThese clientId={clientId} leads={checkLeads} />}

      {tab === "didnt" && (
        <section aria-labelledby="didnt-title" className="card flex flex-col gap-3 p-5 max-md:p-4">
          <h2 id="didnt-title" className="section-title">Didn&apos;t make it today: {formatCount(data.total)}</h2>
          {rows.length === 0 ? (
            <p className="meta">Nothing yet today.</p>
          ) : (
            <ul aria-labelledby="didnt-title" className="flex flex-col gap-2 text-sm">
              {rows.map((r) => {
                const samples = Object.entries(DIDNT_WORDS).filter(([, words]) => words === r.words).flatMap(([reason]) => data.samples[reason] ?? []).slice(0, 3);
                return (
                  <li key={r.words} className="flex flex-col gap-0.5 border-b pb-2 last:border-0">
                    <span className="flex justify-between gap-3"><span>{r.words}</span><span className="font-medium tabular-nums">{formatCount(r.count)}</span></span>
                    {samples.length > 0 && <span className="meta">Samples: {samples.join(" · ")}</span>}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="meta">Each business is skipped for 12 months so it is not checked every day.</p>
        </section>
      )}
    </div>
  );
}
