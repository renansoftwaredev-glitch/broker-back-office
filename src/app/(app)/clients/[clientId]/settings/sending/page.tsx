import { CircleAlert, Info } from "lucide-react";
import { type EmailMode, EmailModeForm, PostalAddressForm, StopAllControl, WaitingForSend, type WaitingRow } from "@/components/prospecting/sending-controls";
import { VoiceSection } from "@/components/prospecting/voice-section";
import { AddDomainForm, ConnectMailboxForm, DomainList, type DomainRow, MailboxList, type MailboxRow } from "@/components/prospecting/sending-settings";
import { pausedWords, reasonText } from "@/lib/automation/describe";
import { googleConfigured } from "@/lib/connectors/google/oauth";
import { getClient, getClientPowers, getUserId, parseId, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatDateTime } from "@/lib/format";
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
// address (u.<domain>, else "Links not aligned yet") and Waiting for Send (Screen decision 3; R6c-4's Sending today takes it over). Seed tests
// and Google's spam rate are R6c-4's; lane 2's VoiceSection (R6b-1's stub, R6b-4's content) renders in its slot at the end.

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
type SettingsRead = { outreach_stopped: boolean; outreach_email_mode: EmailMode; postal_address: string | null };
type WaitingRead = { check_id: number; business: string; step: number | null; approved_by: string | null; approved_at: string; mailbox: string | null; sent_by: string | null;
  held: string | null; held_until: string | null; can_send: boolean; failed: string | null; paused: string | null };
type MailboxRead = { id: number; domain_id: number; address: string | null; first_name: string; last_name: string; status: MailboxRow["status"]; readable: boolean; paused_reason: string | null; cap_today: number };

export default async function SendingPage({ params, searchParams }: PageProps<"/clients/[clientId]/settings/sending">) {
  const clientId = parseId((await params).clientId);
  const returned = returnedNotice(await searchParams);
  const supabase = await createServerSupabase();
  const [client, powers, domainRead, mailboxRead, team, settingsRead, waitingRead, me] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    supabase.from("sender_domains").select("id, domain, status, records, checked_at, links_aligned_at").eq("client_id", clientId).order("domain"),
    supabase.from("sender_mailboxes").select("id, domain_id, address, first_name, last_name, status, readable, paused_reason, cap_today").eq("client_id", clientId).order("id"),
    getClientTeam(clientId),
    supabase.from("messaging_settings").select("outreach_stopped, outreach_email_mode, postal_address").eq("client_id", clientId).maybeSingle(),
    supabase.rpc("outbound_waiting", { p_client_id: clientId }),
    getUserId(),
  ]);
  if (settingsRead.error) throw new Error(`could not load the sending settings (${settingsRead.error.code})`);
  const settings: SettingsRead = (settingsRead.data as SettingsRead | null) ?? { outreach_stopped: false, outreach_email_mode: "by_hand", postal_address: null };
  const emailOf = (id: string | null) => (id === me ? "you" : (team.find((m) => m.userId === id)?.email ?? "a person"));
  const waiting: WaitingRow[] = (rows(waitingRead, "load the emails waiting for Send") as WaitingRead[]).map((w) => ({
    checkId: w.check_id,
    business: w.business,
    step: w.step,
    approved: `Approved by ${emailOf(w.approved_by)}, ${formatDateTime(w.approved_at, client.timezone)}.`,
    mailbox: w.mailbox,
    pressedBy: w.sent_by ? emailOf(w.sent_by) : null,
    // the run's hold, once Send was pressed (before that it waits for the person, which the state already says)
    // fix round 1 (EN457 M3): a paused mailbox's hold says why it is paused
    held: w.sent_by && w.held && w.held !== "WAITING_FOR_SEND"
      ? `${w.held === "OB011" && w.paused ? pausedWords(w.paused) : reasonText(w.held)}${w.held_until ? ` (until ${formatDateTime(w.held_until, client.timezone)})` : ""}`
      : null,
    canSend: w.can_send,
    failed: w.failed ? reasonText(w.failed) : null, // fix round 1 (EN457 M4): its last send failed, so it waits again
  }));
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
  const mailboxes: MailboxRow[] = boxes.map((m) => ({
    id: m.id,
    address: m.address,
    name: `${m.first_name} ${m.last_name}`,
    domain: nameOf.get(m.domain_id) ?? "",
    status: m.status,
    readable: m.readable,
    pausedReason: m.paused_reason,
    capToday: m.cap_today,
  }));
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

      <section aria-labelledby="waiting-title" className="card flex min-w-0 flex-col">
        <div className="px-5 pt-4 pb-3 max-md:px-4">
          <h2 id="waiting-title" className="section-title">
            Waiting for Send
          </h2>
          <p className="meta max-w-prose">
            Approved emails of runs that send by hand. Each Send runs every check again at that moment: the window, the caps and the blocks.
          </p>
        </div>
        <WaitingForSend clientId={clientId} rows={waiting} stopped={settings.outreach_stopped} />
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

      {/* EN428 C23: lane 2's writing voice (R6b-4), in its slot; it renders nothing until R6b-4 fills it */}
      <div data-slot="voice-section" className="contents">
        <VoiceSection clientId={clientId} />
      </div>
    </section>
  );
}
