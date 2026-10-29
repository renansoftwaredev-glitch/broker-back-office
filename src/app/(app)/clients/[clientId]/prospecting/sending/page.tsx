import { CircleAlert, CircleCheck, CircleDashed, CircleX, FlaskConical, Flag, Hourglass, Info, OctagonPause, Pause, Plug, TrendingDown, TrendingUp } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "cn";
import { PageHeader } from "@/components/page-header";
import { DomainDecision, Gate2Choice, LiftSourceButton, MoveLeads, ResumeButton, RunPauseButton, StopEmailButton } from "@/components/prospecting/deliverability";
import { WaitingForSend, type WaitingRow } from "@/components/prospecting/sending-controls";
import { buttonVariants } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { pausedWords, reasonText } from "@/lib/automation/describe";
import { getClient, getClientPowers, getMemberRoles, getOwnAccount, getUserId, parseId, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatDateTime } from "@/lib/format";
import type { SlowReason } from "@/lib/outreach/deliverability/health";
import type { RampHeld } from "@/lib/outreach/deliverability/ramp";
import {
  accountLine, type GateCondition, gate1View, gate2Now, type GateRow, heldEndWords, LIFT_ONLY_WHEN, mailboxView, type SourceStop, sourceLabel, stoppedWords, stopWords,
  type TodayMailbox,
} from "@/lib/outreach/deliverability/today";
import { roundWaitWords } from "@/lib/outreach/deliverability/gates";
import { pausedWords as runPausedWords } from "@/lib/outreach/lead-words";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Sending today" };

// Sending today (Task R6c-4; lead engine spec rev 8 "Today's sends", Screen decisions 3 and 12; the approved mockup design/mocks/r6/todays-sends.html):
// Trifecta's own account's outreach mailboxes today. The account's sends and the room left under the three caps; Waiting for Send, grouped by
// mailbox (carry C226: moved here from Settings → Sending); then each outreach domain: its mailboxes with their health in words, cap, sends,
// what is held and why, the next try, why one is slowed, the ramp's next step, a paused one's reason with Move (per lead and in bulk) and
// Resume, a broken one's way back; and the pilot gates' progress (gate 1 deliverability, gate 2 with its leads still waiting). Every member
// who reaches the account reads it; owners and admins resume and move (the definers refuse anyone else). Fix round 1 (Ruling EN463): each
// mailbox's last seed test (D12); Move offers only targets with room for the leads and shows it (D11); gate 1's rounds and the address
// sources stopped for bounces (D3); when held leads end, from the job's own computation (D6); a failed settings read is an error (D13).
// Fix round 2 (Ruling EN465): the stopped address sources once, for the account, each with how many Ready leads wait and its Lift (owners and
// admins; N1, N4); a domain gate 1 stopped shows an owner's decision, Keep this domain or Retire this domain (N3).
// Task R6e-1 (carry C233): gate 2's rounds; a failed one shows an owner's choice (a new offer and another 1,000 sends, strength 4 for the next 200,
// or stop email on the domain), and the choice made since; each running or paused run with Pause run or Resume run (owners and admins).
const INTRO = "Each outreach mailbox today: what it sent, what waits and why, and the pilot gates. Nothing goes out until a person approves it.";

type BoxRead = {
  id: number; domain_id: number; address: string | null; first_name: string; last_name: string; status: string; readable: boolean; paused_reason: string | null; paused_kind: string | null;
  paused_at: string | null; cap_today: number; ramp_cap: number; ramp_at: string | null; ramp_held: string | null; connected_at: string | null;
  slowed_until: string | null; slowed_reason: string | null; signals: TodayMailbox["signals"];
};
type TodayRead = {
  mailbox_id: number; sent_today: number; room: number; held: TodayMailbox["held"]; next_at: string | null; movable: { lead_id: number; business: string }[]; seed_required: boolean;
};
type GateRead = GateRow & { domain_id: number; gate: number; round: number; checked_at: string };
type SeedRead = { mailbox_id: number; sent_at: string; passed: boolean; major_spam: number; spam: number };
type WaitingRead = { check_id: number; business: string; step: number | null; approved_by: string | null; approved_at: string; mailbox: string | null; sent_by: string | null;
  held: string | null; held_until: string | null; can_send: boolean; failed: string | null; paused: string | null; ends_at: string | null };

const date = (at: string | null) => (at === null ? null : new Date(at));
const TONE_ICON: Record<ChipTone, typeof CircleCheck> = { success: CircleCheck, warning: TrendingDown, danger: Pause, info: TrendingUp, neutral: CircleDashed, brand: CircleCheck };

function Conditions({ list }: { list: GateCondition[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {list.map((c) => (
        <li key={c.name} className="flex min-w-0 flex-col">
          <span className={cn("flex items-center gap-1.5 text-sm font-semibold", c.ok ? "text-success" : "text-destructive")}>
            {c.ok ? <CircleCheck aria-hidden="true" className="size-4 shrink-0" /> : <CircleX aria-hidden="true" className="size-4 shrink-0" />}
            {c.name}
          </span>
          <span className="meta whitespace-normal">{`${c.words}${c.ok ? "" : " (failing)"}`}</span>
        </li>
      ))}
    </ul>
  );
}

function Bar({ value, of, tone = "primary", label }: { value: number; of: number; tone?: "primary" | "warning" | "danger"; label?: string }) {
  const width = of > 0 ? Math.min(100, Math.round((value / of) * 1000) / 10) : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary" {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      <i className={cn("block h-full rounded-full", tone === "warning" ? "bg-warning" : tone === "danger" ? "bg-destructive" : "bg-primary")} style={{ width: `${width}%` }} />
    </div>
  );
}

function Panel({ tone, icon, children }: { tone: "danger" | "info" | "warning"; icon: ReactNode; children: ReactNode }) {
  return (
    <div className={cn("flex items-start gap-3 rounded-lg border p-3 text-sm", tone === "danger" ? "border-destructive/40 bg-destructive/5" : tone === "warning" ? "border-warning/40 bg-warning/5" : "bg-secondary/40")}>
      <span aria-hidden="true" className={cn("mt-0.5 shrink-0", tone === "danger" ? "text-destructive" : tone === "warning" ? "text-warning" : "text-info")}>{icon}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-3">{children}</div>
    </div>
  );
}

export default async function SendingTodayPage({ params }: PageProps<"/clients/[clientId]/prospecting/sending">) {
  const clientId = parseId((await params).clientId);
  // the layout answers 404 for any other account; the page and the layout render side by side, so the page asks too (cached) before reading
  if (!(await getOwnAccount(clientId, (await getClient(clientId)).pack_key))) notFound();
  const supabase = await createServerSupabase();
  const [client, powers, team, me, roles, domainRead, boxRead, todayRead, gateRead, seedRead, settingsRead, waitingRead, stopRead, runRead, attentionRead] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    getClientTeam(clientId),
    getUserId(),
    getMemberRoles(),
    supabase.from("sender_domains").select("id, domain, gate_stopped_at, retired_at").eq("client_id", clientId).order("domain"),
    supabase.from("sender_mailboxes")
      .select("id, domain_id, address, first_name, last_name, status, readable, paused_reason, paused_kind, paused_at, cap_today, ramp_cap, ramp_at, ramp_held, connected_at, slowed_until, slowed_reason, signals")
      .eq("client_id", clientId).order("id"),
    supabase.rpc("outreach_sending_today", { p_client_id: clientId }),
    supabase.from("outreach_gates").select("domain_id, gate, round, result, counts, decided_at, checked_at, choice, choice_phrase, chosen_at").eq("client_id", clientId),
    supabase.from("seed_tests").select("mailbox_id, sent_at, passed, major_spam, spam").eq("client_id", clientId).order("sent_at", { ascending: false }).limit(200),
    supabase.from("messaging_settings").select("outreach_stopped, rate_cents_per_hour").eq("client_id", clientId).maybeSingle(),
    supabase.rpc("outbound_waiting", { p_client_id: clientId }),
    supabase.from("outreach_source_stops").select("address_source, reason, stopped_at").eq("client_id", clientId).is("lifted_at", null).order("stopped_at"),
    supabase.from("outbound_runs").select("id, name, status, paused_reason").eq("client_id", clientId).eq("kind", "prospecting").in("status", ["running", "paused"]).order("id"),
    supabase.rpc("outreach_attention", { p_client_id: clientId }), // EN489: each later gate 2 round still pending and the leads it waits for
  ]);
  const zone = client.timezone;
  const now = new Date();
  // Stop all decides whether Send is offered: a failed read is an error, never "not stopped" (EN463 D13)
  if (settingsRead.error) throw new Error(`could not load the sending settings (${settingsRead.error.code})`);
  const stopped = Boolean((settingsRead.data as { outreach_stopped?: boolean } | null)?.outreach_stopped);
  const rateCents = (settingsRead.data as { rate_cents_per_hour?: number } | null)?.rate_cents_per_hour ?? 2500;
  const runs = rows(runRead, "load the runs") as { id: number; name: string; status: string; paused_reason: string | null }[];
  if (attentionRead.error) throw new Error(`could not load the pending gate rounds (${attentionRead.error.code})`);
  const rounds = ((attentionRead.data as { rounds?: { domain: string; opened_by: string; ready: number }[] } | null)?.rounds ?? []);
  const stops = rows(stopRead, "load the stopped address sources") as SourceStop[];
  const domains = rows(domainRead, "load the domains") as { id: number; domain: string; gate_stopped_at: string | null; retired_at: string | null }[];
  const owner = roles.some((r) => r.role === "owner" && r.agency_id === client.agency_id); // the domain decision is an owner's (EN465 N3)
  // each stopped source's Ready leads that wait for the lift: approved, not released yet
  const waitingOn = await Promise.all(stops.map(async (s) => {
    const query = supabase.from("outbound_leads").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("state", "approved").is("released_at", null);
    const { count, error } = await (s.address_source === "unknown" ? query.is("address_source", null) : query.eq("address_source", s.address_source));
    if (error) throw new Error(`could not count the leads of a stopped address source (${error.code})`);
    return count ?? 0;
  }));
  const today = new Map((rows(todayRead, "load today's sends") as TodayRead[]).map((t) => [t.mailbox_id, t]));
  const seeds = new Map<number, SeedRead>();
  for (const s of rows(seedRead, "load the seed tests") as SeedRead[]) if (!seeds.has(s.mailbox_id)) seeds.set(s.mailbox_id, s);
  const gates = rows(gateRead, "load the gates") as GateRead[];
  const boxes: TodayMailbox[] = (rows(boxRead, "load the mailboxes") as BoxRead[]).map((b) => {
    const t = today.get(b.id);
    const seed = seeds.get(b.id);
    return {
      id: b.id, domainId: b.domain_id, address: b.address, name: `${b.first_name} ${b.last_name}`, connected: b.status === "connected", readable: b.readable,
      pausedReason: b.paused_reason, pausedKind: b.paused_kind, pausedAt: date(b.paused_at), cap: b.cap_today, rampCap: b.ramp_cap, rampAt: date(b.ramp_at), rampHeld: b.ramp_held as RampHeld | null,
      connectedAt: date(b.connected_at), slowedUntil: date(b.slowed_until), slowedReason: b.slowed_reason as SlowReason | null, signals: b.signals,
      sentToday: t?.sent_today ?? 0, room: t?.room ?? 0, held: t?.held ?? [], nextAt: t?.next_at ?? null,
      seed: seed ? { sentAt: new Date(seed.sent_at), passed: seed.passed, majorSpam: seed.major_spam, spam: seed.spam } : null, seedRequired: t?.seed_required ?? false,
    };
  });
  const connected = boxes.filter((b) => b.connected);
  const movable = new Map([...today.values()].map((t) => [t.mailbox_id, t.movable.map((l) => ({ leadId: l.lead_id, business: l.business }))]));

  const emailOf = (id: string | null) => (id === me ? "you" : (team.find((m) => m.userId === id)?.email ?? "a person"));
  const waiting = (rows(waitingRead, "load the emails waiting for Send") as WaitingRead[]).map((w): WaitingRow & { from: string } => ({
    checkId: w.check_id,
    business: w.business,
    step: w.step,
    approved: `Approved by ${emailOf(w.approved_by)}, ${formatDateTime(w.approved_at, zone)}.`,
    mailbox: w.mailbox,
    pressedBy: w.sent_by ? emailOf(w.sent_by) : null,
    held: w.sent_by && w.held && w.held !== "WAITING_FOR_SEND"
      ? `${w.held === "OB011" && w.paused ? pausedWords(w.paused) : reasonText(w.held)}${w.held_until ? ` (until ${formatDateTime(w.held_until, zone)})` : ""}`
      : null,
    ends: w.ends_at ? `Unless it goes, its run ends ${formatDateTime(w.ends_at, zone)}, 5 business days after it was held.` : null,
    canSend: w.can_send,
    failed: w.failed ? reasonText(w.failed) : null,
    from: w.mailbox ?? "No mailbox yet",
  }));
  const groups = [...new Set(waiting.map((w) => w.from))].map((from) => ({ from, rows: waiting.filter((w) => w.from === from) }));

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Sending today"
        intro={INTRO}
        actions={
          <>
            <Link href={`/clients/${clientId}/prospecting/replies`} className={buttonVariants({ variant: "outline" })}>Replies</Link>
            <Link href={`/clients/${clientId}/settings/sending`} className={buttonVariants({ variant: "outline" })}>Sending settings</Link>
          </>
        }
      />

      {connected.length === 0 ? (
        <section aria-labelledby="none-title" className="card flex max-w-3xl flex-col gap-2 p-5 max-md:p-4">
          <h2 id="none-title" className="section-title">No outreach mailbox yet</h2>
          <p className="text-sm">
            Prospecting email goes out only from mailboxes in the separate outreach workspace, each on its own domain. Add a domain and connect a mailbox on Settings, Sending;
            each mailbox then warms up for 14 days, sending real mail by hand, before prospecting email starts at 5 a day.
          </p>
          <div><Link href={`/clients/${clientId}/settings/sending`} className={buttonVariants({ variant: "outline" })}>Set up sending</Link></div>
        </section>
      ) : (
        <p className="max-w-[72ch] text-[1.0625rem] leading-7 font-medium">{accountLine(connected, now, zone)}</p>
      )}

      {stopped && (
        <p role="status" className="card flex max-w-3xl items-start gap-2 p-4 text-sm">
          <OctagonPause aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
          <span><b>All prospecting email is stopped.</b> Nothing sends from any run until an owner or admin turns it back on in Settings, Sending. Finding, drafting and replies go on.</span>
        </p>
      )}

      {runs.length > 0 && (
        <section aria-labelledby="runs-title" className="card flex min-w-0 flex-col">
          <div className="flex flex-col gap-1 px-5 pt-4 pb-3 max-md:px-4">
            <h2 id="runs-title" className="section-title">Runs</h2>
            <p className="meta max-w-prose">Pause a run to turn it off: nothing sends from it and no new leads are found. Its approved emails wait; replies are still read.</p>
          </div>
          <ul aria-label="Running and paused runs" className="flex flex-col">
            {runs.map((r) => (
              <li key={r.id} className="flex min-w-0 flex-col gap-3 border-t px-5 py-4 md:flex-row md:items-start md:justify-between max-md:px-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <Link href={`/clients/${clientId}/prospecting/runs/${r.id}`} className="font-semibold [overflow-wrap:anywhere] underline-offset-2 hover:underline">{r.name}</Link>
                  {r.status === "paused" ? (
                    <p className="flex items-start gap-2 text-sm"><Pause aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
                      <span>{`${r.paused_reason && r.paused_reason !== "manual" ? (runPausedWords(r.paused_reason) ?? "Paused.") : "Paused by a person."} Its run is off: nothing sends and no new leads are found. Approved emails wait here; replies are still read.`}</span>
                    </p>
                  ) : (
                    <p className="flex items-center gap-2 text-sm"><CircleCheck aria-hidden="true" className="size-4 shrink-0 text-success" />Running</p>
                  )}
                </div>
                {powers.admin ? <RunPauseButton clientId={clientId} runId={r.id} name={r.name} paused={r.status === "paused"} /> : <p className="meta">An owner or admin pauses or resumes a run.</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {stops.length > 0 && (
        <section aria-labelledby="stops-title" className="card flex min-w-0 flex-col">
          <div className="flex flex-col gap-1 px-5 pt-4 pb-3 max-md:px-4">
            <h2 id="stops-title" className="section-title">{`Stopped address sources: ${stops.length}`}</h2>
            <p className="meta max-w-prose">For the whole account: a stopped source&apos;s leads get no first email from any mailbox until the stop is lifted.</p>
          </div>
          <ul aria-label="Stopped address sources" className="flex flex-col">
            {stops.map((s, i) => (
              <li key={s.address_source} className="flex min-w-0 flex-col gap-3 border-t px-5 py-4 md:flex-row md:items-start md:justify-between max-md:px-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="flex items-start gap-2 text-sm"><OctagonPause aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />{stopWords(s, zone)}</p>
                  <p className="meta">{waitingOn[i] === 1 ? "1 Ready lead waits." : `${waitingOn[i]} Ready leads wait.`}</p>
                </div>
                {powers.admin ? (
                  <div className="flex shrink-0 flex-col items-start gap-1">
                    <p className="meta">{LIFT_ONLY_WHEN}</p>
                    <LiftSourceButton clientId={clientId} source={s.address_source} label={sourceLabel(s.address_source)} />
                  </div>
                ) : (
                  <p className="meta">An owner or admin lifts the stop.</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="waiting-title" className="card flex min-w-0 flex-col">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 pt-4 pb-3 max-md:px-4">
          <h2 id="waiting-title" className="section-title">{`Waiting for you to press Send: ${waiting.length}`}</h2>
          <p className="meta max-w-prose">These runs send by hand. Each Send runs every check again at that moment: the window, the caps and the blocks.</p>
        </div>
        {groups.length === 0 ? (
          <p className="border-t px-5 py-4 text-sm max-md:px-4">No email is waiting for Send.</p>
        ) : (
          groups.map((g, i) => (
            <div key={g.from} className="flex min-w-0 flex-col border-t">
              <h3 className="px-5 pt-3 text-sm font-semibold [overflow-wrap:anywhere] max-md:px-4">{`From ${g.from}`}</h3>
              <WaitingForSend clientId={clientId} rows={g.rows} stopped={stopped} notice={i === 0} caption={`Approved emails from ${g.from} waiting for a person to press Send`} />
            </div>
          ))
        )}
      </section>

      {domains.map((d) => {
        const mine = connected.filter((b) => b.domainId === d.id);
        if (mine.length === 0) return null;
        const g1 = gates.filter((g) => g.domain_id === d.id && g.gate === 1).sort((a, b) => b.round - a.round);
        const g2 = gates.filter((g) => g.domain_id === d.id && g.gate === 2); // Task R6e-1 (C233): its rounds
        const one = gate1View(g1, zone, { stoppedAt: d.gate_stopped_at, retiredAt: d.retired_at });
        const now2 = one.chip ? gate2Now(g2, zone) : null;
        const two = now2?.view ?? null;
        // Move's targets: healthy mailboxes on the domain with room today under their own cap (the database's rule, outreach_mailbox_room)
        const healthyTargets = (from: number) => mine
          .filter((b) => b.id !== from && b.readable && b.pausedReason === null && !(b.slowedUntil && b.slowedUntil > now) && b.room > 0 && b.address)
          .map((b) => ({ id: b.id, address: b.address!, room: b.room }));
        return (
          <section key={d.id} aria-labelledby={`domain-${d.id}`} className="card flex min-w-0 flex-col">
            <div className="flex flex-wrap items-center gap-2 px-5 pt-4 pb-3 max-md:px-4">
              <h2 id={`domain-${d.id}`} className="section-title [overflow-wrap:anywhere]">{d.domain}</h2>
              {one.chip && <Chip tone="success"><CircleCheck aria-hidden="true" />{one.chip}</Chip>}
              {two?.chip && <Chip tone="success"><CircleCheck aria-hidden="true" />{two.chip}</Chip>}
            </div>
            <ul aria-label={`Mailboxes on ${d.domain}`} className="flex flex-col">
              {mine.map((b) => {
                const v = mailboxView(b, now, zone);
                const Icon = TONE_ICON[v.tone];
                const address = b.address ?? b.name;
                return (
                  <li key={b.id} aria-label={address} className="flex min-w-0 flex-col gap-3 border-t px-5 py-4 max-md:px-4">
                    <div className="grid min-w-0 gap-x-6 gap-y-3 md:grid-cols-[minmax(0,1.3fr)_auto_minmax(8rem,0.9fr)_minmax(0,1.3fr)_auto] md:items-start">
                      <div className="flex min-w-0 flex-col">
                        <span className="font-semibold [overflow-wrap:anywhere]">{address}</span>
                        <span className="meta">{b.name}</span>
                      </div>
                      <div><Chip tone={v.tone}><Icon aria-hidden="true" />{v.label}</Chip></div>
                      <div className="flex min-w-0 flex-col gap-1.5">
                        <span className="text-sm">{v.used}</span>
                        <Bar value={b.sentToday} of={b.cap} tone={v.tone === "danger" ? "danger" : v.tone === "warning" ? "warning" : "primary"} />
                      </div>
                      <div className="flex min-w-0 flex-col">
                        {v.held.length === 0 ? (
                          <span className="meta">Nothing held</span>
                        ) : (
                          <>
                            <span className="text-sm font-semibold">{`${b.held.reduce((n, h) => n + h.n, 0)} held`}</span>
                            <ul className="flex flex-col">{v.held.map((h) => <li key={h} className="meta whitespace-normal">{h}</li>)}</ul>
                          </>
                        )}
                      </div>
                      <span className="meta whitespace-nowrap max-md:whitespace-normal">{v.next}</span>
                    </div>
                    {v.why && (
                      <p className="flex items-start gap-2 text-sm"><Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />{v.why}</p>
                    )}
                    {v.ramp && (
                      <p className="flex flex-wrap items-start gap-x-2 gap-y-1 text-sm">
                        <TrendingUp aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
                        <span className="min-w-0 flex-1">{v.ramp}</span>
                      </p>
                    )}
                    <p className="flex flex-wrap items-start gap-x-2 gap-y-1 text-sm">
                      <FlaskConical aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1">{`${v.seed}.`}</span>
                      {v.seedDue && (
                        <Link href={`/clients/${clientId}/settings/sending#seed-tests-title`} className="font-medium underline underline-offset-2">Seed test due: record it</Link>
                      )}
                    </p>
                    {!v.paused && b.held.length > 0 && <p className="meta">{heldEndWords(b, zone)}</p>}
                    {v.paused && (
                      <Panel tone="danger" icon={<Pause className="size-4" />}>
                        <p>{v.paused}</p>
                        {powers.admin ? (
                          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                            <MoveLeads clientId={clientId} from={b.id} fromAddress={address} targets={healthyTargets(b.id)} leads={movable.get(b.id) ?? []} />
                            {v.resumable && <ResumeButton clientId={clientId} mailboxId={b.id} address={address} />}
                          </div>
                        ) : (
                          <p className="meta">An owner or admin moves its leads or resumes it.</p>
                        )}
                      </Panel>
                    )}
                    {v.label === "Broken: reconnect" && (
                      <Panel tone="danger" icon={<Plug className="size-4" />}>
                        <p>
                          <b>We can&apos;t read this mailbox,</b> so sending from it is held: bounces and stop replies arrive there. Usually the connection needs signing in again.
                        </p>
                        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                          {powers.admin && <MoveLeads clientId={clientId} from={b.id} fromAddress={address} targets={healthyTargets(b.id)} leads={movable.get(b.id) ?? []} />}
                          <Link href={`/clients/${clientId}/settings/sending`} className={buttonVariants({ variant: "outline" })}>Reconnect on Sending settings</Link>
                        </div>
                      </Panel>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="flex min-w-0 flex-col gap-3 border-t bg-secondary/30 px-5 py-4 max-md:px-4">
              {one.failed && (
                <Panel tone="danger" icon={<Flag className="size-4" />}>
                  <p>{one.failed}</p>
                  {one.decision && (owner ? <DomainDecision clientId={clientId} domainId={d.id} domain={d.domain} /> : <p className="meta">An owner keeps or retires this domain.</p>)}
                </Panel>
              )}
              {one.failed && !one.again ? null : !one.chip ? (
                <>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="flex items-center gap-1.5 font-semibold"><Flag aria-hidden="true" className="size-4" />{one.title}</h3>
                    <span className="meta">{g1[0] ? `Checked daily; last ${formatDateTime(g1[0].checked_at, zone)}` : "Checked daily"}</span>
                  </div>
                  <Bar value={Number(g1[0]?.result === "fail" ? 0 : (g1[0]?.counts.sends ?? 0))} of={200} label={one.title} />
                  <Conditions list={one.conditions} />
                  <p className="meta">Gate 1 checks deliverability only. Replies are judged at Gate 2, after 1,000 sends.</p>
                </>
              ) : two ? (
                two.failed ? (
                  <Panel tone="danger" icon={<Flag className="size-4" />}>
                    <p>{two.failed}</p>
                    {now2?.choose && (owner ? <Gate2Choice clientId={clientId} domainId={d.id} domain={d.domain} rateCents={rateCents} /> : <p className="meta">An owner chooses what happens next.</p>)}
                  </Panel>
                ) : d.retired_at ? (
                  <Panel tone="danger" icon={<Flag className="size-4" />}><p>{stoppedWords(d.retired_at, zone)}</p></Panel>
                ) : two.chip ? (
                  <p className="flex items-start gap-1.5 text-sm"><CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />Both pilot gates passed.</p>
                ) : (
                  <>
                    <h3 className="flex items-center gap-1.5 font-semibold"><Flag aria-hidden="true" className="size-4" />{two.title}</h3>
                    {now2?.chose && <p className="flex items-start gap-1.5 text-sm"><Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" /><span>{now2.chose}</span></p>}
                    <p className="flex items-start gap-1.5 text-sm"><Hourglass aria-hidden="true" className="mt-0.5 size-4 shrink-0" /><span>{two.pending}</span></p>
                    {/* EN489: a later round still pending says what it waits for; an owner may stop email on the domain instead */}
                    {rounds.filter((r) => r.domain === d.domain).map((r) => (
                      <div key={r.domain} className="flex flex-col gap-2">
                        <p className="flex items-start gap-1.5 text-sm"><CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" /><span>{roundWaitWords(r.opened_by, r.ready)}</span></p>
                        {owner && <StopEmailButton clientId={clientId} domainId={d.id} domain={d.domain} />}
                      </div>
                    ))}
                    <p className="meta">{`The gate counts the leads behind the round's first ${two.size.toLocaleString("en-US")} sends, each once its sequence has finished and 10 business days have passed.`}</p>
                    <Bar value={two.sends} of={two.size} label={two.title} />
                    <Conditions list={two.conditions} />
                  </>
                )
              ) : (
                <p className="flex items-start gap-1.5 text-sm"><CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />Gate 2 is counted daily, from the next check.</p>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
