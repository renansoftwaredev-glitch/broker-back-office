import { ArrowRight, CircleAlert, Info } from "lucide-react";
import Link from "next/link";
import { CostsForm, RateForm, SeedTestForm, SpamRateForm } from "@/components/prospecting/deliverability";
import { type EmailMode, EmailModeForm, PostalAddressForm, StopAllControl } from "@/components/prospecting/sending-controls";
import { VoiceSection } from "@/components/prospecting/voice-section";
import { AddDomainForm, ConnectMailboxForm, DomainList, type DomainRow, MailboxList, type MailboxRow } from "@/components/prospecting/sending-settings";
import { buttonVariants } from "@/components/ui/button";
import { googleConfigured } from "@/lib/connectors/google/oauth";
import { notFound } from "next/navigation";
import { getClient, getClientPowers, getOwnAccount, parseId, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatDateTime } from "@/lib/format";
import type { SlowReason } from "@/lib/outreach/deliverability/health";
import { canResume, healthChip } from "@/lib/outreach/deliverability/today";
import { recordsToAdd } from "@/lib/outreach/dns-check";
import type { MailboxConnectOutcome } from "@/lib/outreach/mailboxes";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Sending" };

// Settings → Prospecting → Sending (Task R6c-2, owned by lane 1; lead engine spec rev 8 "Sending setup", the tenancy decision; EN428 C23; the
// approved mockup design/mocks/r6/settings-sending.html): where prospecting email comes from, in Trifecta's own account. The outreach domains
// (records checked live, green or red, with what to add) and the mailboxes (connected through the outreach workspace's own app). Every
// member who reaches the account reads it (row-level security); owners and admins change it, and the sender_* functions refuse anyone else
// and any account but Trifecta's own (OB001). The mailbox sign-in comes back here with ?connected=mailbox or ?error=<kind>.
// Task R6c-3 adds the account's prospecting email mode (Screen decision 6), Stop all (H7), the footer's postal address, each domain's link
// address (u.<domain>, else "Links not aligned yet") and Waiting for Send (Screen decision 3). Task R6c-4: Waiting for Send moved to Sending
// today, grouped by mailbox (carry C226), and this page keeps a link to it; each mailbox's health in words, today's cap and newest seed test,
// with Resume; Ramp and caps; the seed test entry; Google's spam rate, weekly; the person-time rate (EN417). Lane 2's VoiceSection (R6b-1's
// stub, R6b-4's content) renders in its slot at the end.

const RETURNED: Record<Exclude<MailboxConnectOutcome, "connected">, string> = {
  state: "That sign-in expired or was already used, so nothing was saved. Connect the mailbox again.",
  denied: "The mailbox was not connected: access was not allowed on the sign-in page. Connect it again and allow sending and reading.",
  no_refresh_token: "The sign-in did not give lasting access, so nothing was saved. Connect the mailbox again and allow access.",
  admin: "The outreach workspace's admin does not allow this app yet. Allow it in the workspace's admin console, then connect again.",
  scopes: "The mailbox was not connected: it needs both sending and reading (bounces and stop replies arrive there). Connect it again and leave both ticked.",
  domain: "The mailbox was not connected: the account signed in to is not on this mailbox's domain. Sign in as the mailbox's own address.",
  address: "The mailbox was not reconnected: sign in as the address it was connected with.",
  in_use: "That address is already another mailbox here.",
  unreadable: "The mailbox was not connected: this app could not read it, and a mailbox sends only while it can be read. Try again in a minute.",
  google: "The mailbox did not finish connecting, so nothing was saved. Try again.",
};
function returnedNotice(query: { connected?: unknown; error?: unknown }): { kind: "status" | "alert"; text: string } | null {
  if (query.connected === "mailbox") return { kind: "status", text: "Mailbox connected. It can send once its cap for today is set." };
  if (typeof query.error === "string" && Object.hasOwn(RETURNED, query.error)) return { kind: "alert", text: RETURNED[query.error as keyof typeof RETURNED] };
  return null;
}

type DomainRead = { id: number; domain: string; status: DomainRow["status"]; records: DomainRow["records"]; checked_at: string | null; links_aligned_at: string | null };
type SettingsRead = {
  outreach_stopped: boolean; outreach_email_mode: EmailMode; postal_address: string | null; rate_cents_per_hour: number;
  cost_seats_cents: number | null; cost_domains_cents: number | null; cost_seeds_cents: number | null; // Task R6e-1: the entered costs
};
type MailboxRead = { id: number; domain_id: number; address: string | null; first_name: string; last_name: string; status: MailboxRow["status"]; readable: boolean; paused_reason: string | null;
  paused_kind: string | null; cap_today: number; paused_at: string | null; connected_at: string | null; ramp_cap: number; slowed_until: string | null; slowed_reason: string | null };
type SeedRead = { id: number; mailbox_id: number; sent_at: string; spam: number; major_spam: number; passed: boolean };
type RateRead = { id: number; domain_id: number; week_start: string; rate: number | null };

const day = (iso: string, zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, month: "short", day: "numeric" }).format(new Date(iso));
const dateDay = (ymd: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${ymd}T12:00:00Z`));
/** A week the database offers (postmaster_weeks: exactly the weeks postmaster_entry_save accepts, EN463 D7), from its Monday: "Dec 7 to Dec 13". */
const weekOption = (start: string): { value: string; label: string } => {
  const end = new Date(Date.parse(`${start}T12:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
  return { value: start, label: `${dateDay(start)} to ${dateDay(end)}` };
};
const RAMP = [
  ["Weeks 1–2", "Warm-up", "real mail only"],
  ["Week 3", "5", "a day"],
  ["Week 4", "10", "a day"],
  ["Week 5", "15", "a day"],
  ["Week 6", "20", "a day"],
  ["Week 7 on", "25", "a day, the cap"],
] as const;

export default async function SendingPage({ params, searchParams }: PageProps<"/clients/[clientId]/settings/sending">) {
  const clientId = parseId((await params).clientId);
  const returned = returnedNotice(await searchParams);
  // the layout answers 404 for any other account; the page renders beside it, so it asks too (cached) before the own account's reads
  if (!(await getOwnAccount(clientId, (await getClient(clientId)).pack_key))) notFound();
  const supabase = await createServerSupabase();
  const [client, powers, domainRead, mailboxRead, team, settingsRead, seedRead, rateRead, weekRead] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    supabase.from("sender_domains").select("id, domain, status, records, checked_at, links_aligned_at").eq("client_id", clientId).order("domain"),
    supabase.from("sender_mailboxes")
      .select("id, domain_id, address, first_name, last_name, status, readable, paused_reason, paused_kind, cap_today, paused_at, connected_at, ramp_cap, slowed_until, slowed_reason")
      .eq("client_id", clientId).order("id"),
    getClientTeam(clientId),
    supabase.from("messaging_settings").select("outreach_stopped, outreach_email_mode, postal_address, rate_cents_per_hour, cost_seats_cents, cost_domains_cents, cost_seeds_cents")
      .eq("client_id", clientId).maybeSingle(),
    supabase.from("seed_tests").select("id, mailbox_id, sent_at, spam, major_spam, passed").eq("client_id", clientId).order("sent_at", { ascending: false }).limit(50),
    supabase.from("postmaster_entries").select("id, domain_id, week_start, rate").eq("client_id", clientId).order("week_start", { ascending: false }).limit(12),
    supabase.rpc("postmaster_weeks", { p_client_id: clientId }),
  ]);
  if (settingsRead.error) throw new Error(`could not load the sending settings (${settingsRead.error.code})`);
  const settings: SettingsRead = (settingsRead.data as SettingsRead | null) ?? {
    outreach_stopped: false, outreach_email_mode: "by_hand", postal_address: null, rate_cents_per_hour: 2500, cost_seats_cents: null, cost_domains_cents: null, cost_seeds_cents: null,
  };
  const zone = client.timezone;
  const now = new Date();
  const seeds = rows(seedRead, "load the seed tests") as SeedRead[];
  const entries = rows(rateRead, "load Google's spam rates") as RateRead[];
  const weeks = (rows(weekRead, "load the weeks for Google's spam rate") as string[]).map(weekOption);
  const boxes = rows(mailboxRead, "load the mailboxes") as MailboxRead[];
  const domainRows = rows(domainRead, "load the domains") as DomainRead[];
  const domains: DomainRow[] = domainRows.map((d) => ({
    id: d.id,
    domain: d.domain,
    status: d.status,
    records: d.records,
    checkedAt: d.checked_at ? formatDateTime(d.checked_at, client.timezone) : null,
    mailboxes: boxes.filter((m) => m.domain_id === d.id).length,
    toAdd: recordsToAdd(d.domain),
    linksAligned: d.links_aligned_at !== null,
  }));
  const nameOf = new Map(domainRows.map((d) => [d.id, d.domain]));
  const mailboxes: MailboxRow[] = boxes.map((m) => {
    const slowed = m.slowed_until !== null && Date.parse(m.slowed_until) > now.getTime();
    const seed = seeds.find((s) => s.mailbox_id === m.id);
    const chip = healthChip({
      id: m.id, domainId: m.domain_id, address: m.address, name: "", connected: m.status === "connected", readable: m.readable, pausedReason: m.paused_reason,
      pausedKind: m.paused_kind, pausedAt: null, cap: m.cap_today, rampCap: m.ramp_cap, rampAt: null, rampHeld: null, connectedAt: m.connected_at ? new Date(m.connected_at) : null,
      slowedUntil: m.slowed_until ? new Date(m.slowed_until) : null, slowedReason: m.slowed_reason as SlowReason | null, signals: null, sentToday: 0, room: 0, held: [], nextAt: null,
      seed: null, seedRequired: false,
    }, now);
    return {
      id: m.id,
      address: m.address,
      name: `${m.first_name} ${m.last_name}`,
      domain: nameOf.get(m.domain_id) ?? "",
      status: m.status,
      readable: m.readable,
      pausedReason: m.paused_reason,
      resumable: canResume(m.paused_kind), // EN466 P2: a gate_stop pause is an owner's decision on Sending today
      capToday: m.cap_today,
      health: { label: chip.label, tone: chip.tone },
      capText: m.paused_reason ? `0: paused${m.paused_at ? ` ${day(m.paused_at, zone)}` : ""}` : slowed ? `${m.cap_today} a day until ${day(m.slowed_until!, zone)}`
        : m.cap_today > 0 ? `${m.cap_today} a day` : "None yet",
      lastSeed: seed ? `${day(seed.sent_at, zone)}: ${seed.spam === 0 ? "none" : seed.spam} of 8 in Spam` : "None yet",
      todayHref: `/clients/${clientId}/prospecting/sending`,
    };
  });
  const connectedBoxes = mailboxes.filter((m) => m.status === "connected" && m.address).map((m) => ({ id: m.id, address: m.address! }));
  const sendable = mailboxes.some((m) => m.status === "connected" && m.readable && !m.pausedReason);

  return (
    <section aria-labelledby="sending-title" className="flex min-w-0 flex-col gap-5">
      <div className="min-w-0">
        <h2 id="sending-title" className="font-heading text-[1.375rem] leading-[1.875rem] font-semibold tracking-[-0.008em]">
          Sending
        </h2>
        <p className="mt-1 max-w-[62ch] text-[0.9375rem] leading-6 text-muted-foreground">
          Where prospecting email comes from: the outreach domains, the mailboxes on them and how much each may send.
        </p>
      </div>
      {returned && (
        <p role={returned.kind} className={`card flex max-w-3xl items-start gap-2 p-4 text-sm font-medium${returned.kind === "alert" ? " text-destructive" : ""}`}>
          {returned.kind === "alert" && <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
          {returned.text}
        </p>
      )}
      {!sendable && (
        <div className="card flex max-w-3xl items-start gap-3 p-4 text-sm">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
          <p>
            <b>Prospecting email is off until an outreach mailbox is connected.</b> Finding, drafting, approving and test calls work without it. Prospecting
            email goes out only from a separate outreach workspace on its own domains, never from Trifecta&apos;s main email.
          </p>
        </div>
      )}

      <section aria-labelledby="mode-title" className="card flex min-w-0 flex-col">
        <div className="px-5 pt-4 pb-3 max-md:px-4">
          <h2 id="mode-title" className="section-title">
            Prospecting email
          </h2>
          <p className="meta max-w-prose">The mode for every run of this account. Each run picks its own, never above this one; lowering it lowers every run.</p>
        </div>
        <EmailModeForm clientId={clientId} mode={settings.outreach_email_mode} admin={powers.admin} />
      </section>

      <section aria-labelledby="stop-title" className="card flex min-w-0 flex-col">
        <div className="px-5 pt-4 pb-3 max-md:px-4">
          <h2 id="stop-title" className="section-title">
            Stop all prospecting email
          </h2>
        </div>
        <StopAllControl clientId={clientId} stopped={settings.outreach_stopped} admin={powers.admin} />
      </section>

      <section aria-labelledby="waiting-title" className="card flex min-w-0 flex-col gap-3 px-5 py-4 max-md:px-4">
        <h2 id="waiting-title" className="section-title">
          Waiting for Send
        </h2>
        <p className="meta max-w-prose">
          Approved emails of runs that send by hand wait on Sending today, grouped by the mailbox they go from, with each mailbox&apos;s cap, holds and the pilot gates.
        </p>
        <div>
          <Link href={`/clients/${clientId}/prospecting/sending`} className={buttonVariants({ variant: "outline" })}>
            Open Sending today
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
      </section>

      <section aria-labelledby="postal-title" className="card flex min-w-0 flex-col">
        <div className="px-5 pt-4 pb-3 max-md:px-4">
          <h2 id="postal-title" className="section-title">
            Footer
          </h2>
          <p className="meta max-w-prose">
            Every prospecting email ends with the sender, Trifecta and this postal address, why the business got it, and a link that stops our email.
          </p>
        </div>
        <PostalAddressForm clientId={clientId} address={settings.postal_address} admin={powers.admin} />
      </section>

      <section aria-labelledby="domains-title" className="card flex min-w-0 flex-col">
        <div className="px-5 pt-4 pb-3 max-md:px-4">
          <h2 id="domains-title" className="section-title">
            Outreach domains
          </h2>
          <p className="meta max-w-prose">
            Each needs four records where it is registered: MX, SPF, DKIM and DMARC. They are checked when a domain is added and when you check again.
          </p>
        </div>
        <DomainList clientId={clientId} domains={domains} admin={powers.admin} />
        {powers.admin && <AddDomainForm clientId={clientId} />}
      </section>

      <section aria-labelledby="mailboxes-title" className="card flex min-w-0 flex-col">
        <div className="px-5 pt-4 pb-3 max-md:px-4">
          <h2 id="mailboxes-title" className="section-title">
            Mailboxes
          </h2>
          <p className="meta max-w-prose">
            A mailbox may send only while we can read it: bounces and stop replies arrive there. Each sends at most 25 a day, each domain 50, this
            account 100.
          </p>
        </div>
        <MailboxList clientId={clientId} mailboxes={mailboxes} admin={powers.admin} />
        {powers.admin && (
          <ConnectMailboxForm
            clientId={clientId}
            domains={domains.filter((d) => d.status === "passing").map((d) => ({ id: d.id, domain: d.domain }))}
            people={team.map((m) => ({ userId: m.userId, email: m.email }))}
            ready={googleConfigured("outreach")}
          />
        )}
      </section>

      <section aria-labelledby="ramp-title" className="card flex min-w-0 flex-col gap-3 px-5 py-4 max-md:px-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="ramp-title" className="section-title">
            Ramp and caps
          </h2>
          <p className="meta">Per mailbox, from the week it was connected.</p>
        </div>
        <ol aria-label="The ramp, week by week" className="grid grid-cols-3 gap-x-4 gap-y-3 md:grid-cols-6">
          {RAMP.map(([week, cap, words]) => (
            <li key={week} className="flex flex-col border-t-2 border-foreground pt-2">
              <span className="text-xs font-semibold">{week}</span>
              <span className="text-lg font-semibold">{cap}</span>
              <span className="meta whitespace-normal">{words}</span>
            </li>
          ))}
        </ol>
        <p className="meta max-w-prose">A step up needs a clean week and a passed seed test. A slowed mailbox sends half its cap for 7 days.</p>
        <dl className="grid gap-3 sm:grid-cols-3">
          {[["Each mailbox", "25 a day"], ["Each domain", "50 a day"], ["This account", "100 a day"]].map(([what, cap]) => (
            <div key={what} className="flex flex-col"><dt className="meta">{what}</dt><dd className="text-lg font-semibold">{cap}</dd></div>
          ))}
        </dl>
        <p className="meta max-w-prose">Fixed, and enforced when each email goes. A third domain raises the account cap only when an owner changes it.</p>
      </section>

      <section aria-labelledby="seed-tests-title" className="card flex min-w-0 flex-col">
        <div className="px-5 pt-4 pb-3 max-md:px-4">
          <h2 id="seed-tests-title" className="section-title">
            Seed tests
          </h2>
          <p className="meta max-w-prose">
            Before a mailbox&apos;s first prospecting email, before each step up past 10 a day, and every 2 weeks: 8 inboxes you own (2 Gmail, 1 Google Workspace, 2 Outlook.com,
            1 Microsoft 365 business, 1 GoDaddy, 1 Yahoo). Only Spam counts.
          </p>
        </div>
        {seeds.length > 0 && (
          <ul aria-label="Recent seed tests" className="flex flex-col border-t">
            {seeds.slice(0, 6).map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-2.5 text-sm last:border-b-0 max-md:px-4">
                <span className="[overflow-wrap:anywhere]">{`${mailboxes.find((m) => m.id === t.mailbox_id)?.address ?? "A mailbox"}, ${formatDateTime(t.sent_at, zone)}`}</span>
                <span className={t.passed ? "font-medium" : "font-medium text-destructive"}>
                  {`${t.spam === 0 ? "None" : t.spam} of 8 in Spam: ${t.passed ? "passed" : t.spam >= 2 ? "the mailbox paused" : "ramp held"}`}
                </span>
              </li>
            ))}
          </ul>
        )}
        <SeedTestForm clientId={clientId} mailboxes={connectedBoxes} />
      </section>

      <section aria-labelledby="spam-rate-title" className="card flex min-w-0 flex-col">
        <div className="px-5 pt-4 pb-3 max-md:px-4">
          <h2 id="spam-rate-title" className="section-title">
            Google&apos;s spam rate
          </h2>
          <p className="meta max-w-prose">The rate Google shows for each outreach domain, entered once a week.</p>
        </div>
        {entries.length > 0 && (
          <ul aria-label="Recent spam rates" className="flex flex-col border-t">
            {entries.slice(0, 6).map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-2.5 text-sm last:border-b-0 max-md:px-4">
                <span className="[overflow-wrap:anywhere]">{`${nameOf.get(e.domain_id) ?? "A domain"}, week of ${dateDay(e.week_start)}`}</span>
                <span className="font-medium">{e.rate === null ? "No number shown" : `${Number(e.rate).toFixed(2)}%`}</span>
              </li>
            ))}
          </ul>
        )}
        <SpamRateForm clientId={clientId} domains={domainRows.map((d) => ({ id: d.id, domain: d.domain }))} weeks={weeks} />
      </section>

      <section aria-labelledby="person-time-title" className="card flex min-w-0 flex-col">
        <div className="px-5 pt-4 pb-3 max-md:px-4">
          <h2 id="person-time-title" className="section-title">
            Person time
          </h2>
          <p className="meta max-w-prose">What an hour of a person&apos;s time costs. Results shows cost per booked call with money only and with person time at this rate.</p>
        </div>
        <RateForm clientId={clientId} cents={settings.rate_cents_per_hour} admin={powers.admin} />
      </section>

      {/* Task R6e-1 (spec "Costs"): what Results counts as entered: the outreach workspace seats, the domains and the seed inboxes */}
      <section aria-labelledby="costs-title" className="card flex min-w-0 flex-col">
        <div className="px-5 pt-4 pb-3 max-md:px-4">
          <h2 id="costs-title" className="section-title">Costs you pay each month</h2>
          <p className="meta max-w-prose">Results adds these, marked Entered, to the costs it measures (AI use and site checks).</p>
        </div>
        <CostsForm clientId={clientId} costs={{ seats: settings.cost_seats_cents, domains: settings.cost_domains_cents, seeds: settings.cost_seeds_cents }} admin={powers.admin} />
      </section>

      {/* EN428 C23: lane 2's writing voice (R6b-4), in its slot; it renders nothing until R6b-4 fills it */}
      <div data-slot="voice-section" className="contents">
        <VoiceSection clientId={clientId} />
      </div>
    </section>
  );
}
