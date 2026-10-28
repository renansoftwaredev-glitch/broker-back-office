import { ArrowLeft, Check, Eye, OctagonPause } from "lucide-react";
import Link from "next/link";
import { CallButton, CallOutcome } from "@/components/calls";
import { EmailView } from "@/components/prospecting/email-view";
import { GooglePanel } from "@/components/prospecting/google-panel";
import { ApproveEmail, LeadActions } from "@/components/prospecting/lead-actions";
import { Chip } from "@/components/ui/chip";
import type { CallReady } from "@/lib/calls/ready";
import { outcomeLocked, outcomeOffered } from "@/lib/calls/words";
import { formatPhone } from "@/lib/contacts/phone";
import { formatDateTime } from "@/lib/format";
import { callBackWatch, endedWords, factSource, firstEmailWords, SOURCE_STOPPED_LINE, STRENGTHS, strengthWords } from "@/lib/outreach/lead-words";
import { STALE_WORDS } from "@/lib/outreach/review-rules";
import type { LeadDetail } from "@/lib/outreach/screens";

// The lead drawer (Task R6a-7; lead engine spec rev 8 "Screens"; the mock lead-drawer.html; EN428 C14; EN434 M1): why the lead is ready, the
// evidence scale, its facts numbered as its email cites them, each with where it came from and the credit its licence asks for (Screen
// decision 14), the first email, the test call (call_start with purpose test: never recorded, the business's published main line, 8 a.m. to
// 9 p.m. their time) and the 48-hour call-back watch (Screen decision 9), Show on Google live, and Do not contact, Do not call and Erase.
const SCRIPT = "Listen for who answers. If someone does, ask whether they can book a visit this week, then thank them and end the call.";
const STATE_WORDS: Record<string, string> = {
  check: "Check these", kept: "Being checked", finding: "Being checked", ready: "Ready to approve", approved: "Approved, waiting to go", skipped: "Didn't make it",
  contacted: "Emailed", done: "Done",
};
const day = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T12:00:00Z`));

export function LeadDrawer({ clientId, lead, runBar, zone, backHref, sends, ready, admin, now }: {
  clientId: number; lead: LeadDetail; runBar: number; zone: string; backHref: string; sends: string; ready: CallReady; admin: boolean; now: Date;
}) {
  const numbers = new Map(lead.facts.map((f) => [f.id, f.n]));
  const has = (key: string) => lead.facts.some((f) => f.key === key);
  const why = [
    lead.trade && `Trade and area match the run: ${lead.trade}${lead.city ? ` in ${lead.city}` : ""}.`,
    has("licence") && "Licence confirmed in the state record.",
    has("website") && "Website confirmed: their own site shows the same phone or licence number.",
    has("email_found") && "Email address published on their own site, with no notice against sharing it.",
    lead.strength !== null && `Evidence strength ${lead.strength}, at or above the run's bar of ${runBar}.`,
  ].filter((w): w is string => typeof w === "string");
  const watch = lead.testFact ? callBackWatch(lead.testFact, lead.callBack, now) : null;
  const phone = lead.phone ? formatPhone(lead.phone) : null;

  return (
    <section aria-label="Lead details" className="flex min-w-0 flex-col gap-5">
      <Link href={backHref} className="flex w-fit items-center gap-1 text-sm underline-offset-4 hover:underline"><ArrowLeft aria-hidden="true" className="size-4" />Back to leads</Link>
      <header className="flex flex-col gap-1">
        <h2 className="font-heading text-[1.5rem] leading-8 font-semibold [overflow-wrap:anywhere]">{lead.name}</h2>
        <p className="meta">{[lead.trade, lead.city, phone].filter(Boolean).join(" · ")}</p>
        <p className="flex flex-wrap gap-2">
          <Chip tone={lead.state === "ended" ? "warning" : "info"} dot>{lead.state === "ended" ? endedWords(lead.reason) : (STATE_WORDS[lead.state] ?? lead.state)}</Chip>
          {lead.sourceStopped && <Chip tone="warning"><OctagonPause aria-hidden="true" />{SOURCE_STOPPED_LINE}</Chip>}
          {lead.strength !== null && <Chip tone="brand">{strengthWords(lead.strength, lead.tier)}</Chip>}
        </p>
      </header>

      <div className="grid gap-5 xl:grid-cols-2">
        <section aria-labelledby="why-title" className="card flex flex-col gap-2 p-5 max-md:p-4">
          <h3 id="why-title" className="section-title">Why it&apos;s ready</h3>
          <ul className="flex flex-col gap-1 text-sm">{why.map((w) => <li key={w} className="flex gap-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />{w}</li>)}</ul>
          <h4 className="mt-2 text-sm font-medium">Evidence strength</h4>
          <ol aria-label="Evidence strength" className="flex flex-wrap gap-1.5">
            {STRENGTHS.map(([n, words]) => (
              <li key={n} aria-current={n === lead.strength ? "true" : undefined}
                className={`rounded-md border px-2 py-1 text-xs ${n === lead.strength ? "border-primary bg-brand-soft font-medium" : "text-muted-foreground"}`}>
                {n} {words}
              </li>
            ))}
          </ol>
          <p className="meta">Strength 3 is a fact the owner can check in a minute, not proof of lost customers. Many trades book by phone on purpose.</p>
        </section>

        <section aria-labelledby="facts-title" className="card flex flex-col gap-2 p-5 max-md:p-4">
          <h3 id="facts-title" className="section-title">Facts, with where each came from</h3>
          <ol aria-label="Facts, with where each came from" className="flex flex-col gap-2 text-sm">
            {lead.facts.map((f) => {
              const from = f.source.startsWith("finding:") ? { source: f.source === "finding:full" ? "Full site check" : "Light site check", credit: null } : factSource(f.source, f.credit);
              return (
                <li key={f.id} className="flex gap-2">
                  <span aria-hidden="true" className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-medium">{f.n}</span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="[overflow-wrap:anywhere]"><span className="sr-only">Fact {f.n}: </span>{f.text}</span>
                    <span className="meta">{[from.source, day(f.date), from.credit, f.stale ? "over 30 days old: checked again before an email quotes it" : null].filter(Boolean).join(" · ")}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      </div>

      <section aria-labelledby="email-title" className="card flex flex-col gap-3 p-5 max-md:p-4">
        <h3 id="email-title" className="section-title">The first email</h3>
        {lead.email1 ? (
          <>
            <EmailView email={lead.email1} to={lead.email} sends={sends} numbers={numbers} />
            {lead.state === "ready" && lead.email1.passed && lead.email1.approvedAt === null && !lead.toReview && !lead.email1.stale && <ApproveEmail clientId={clientId} checkId={lead.email1.id} name={lead.name} />}
            {lead.email1.stale && !lead.email1.approvedAt && <p className="text-sm font-medium">{STALE_WORDS}</p>}
            {lead.email1.approvedAt && <p className="text-sm">Approved {formatDateTime(lead.email1.approvedAt, zone)}.</p>}
            {/* Task R6b-4: the structured editor; an email a check flagged or a person edited waits in To review (Screen decision 2) */}
            {/* fix round 1 (EN467, B11): only while the lead waits for its email */}
            {!lead.email1.approvedAt && (lead.state === "ready" || lead.state === "kept") && (
              <p className="text-sm">
                {lead.toReview && "Its email is in To review. "}
                <Link href={`/clients/${clientId}/prospecting/review/${lead.email1.id}`} className="underline underline-offset-4">{lead.toReview ? "Review it" : "Edit email"}</Link>
              </p>
            )}
          </>
        ) : (
          <p className="meta">{firstEmailWords(lead.state, lead.emailFailed)}</p>
        )}
      </section>

      <div className="grid gap-5 xl:grid-cols-2">
        <section aria-labelledby="test-title" className="card flex flex-col gap-3 p-5 max-md:p-4">
          <h3 id="test-title" className="section-title">Test call and the call-back watch</h3>
          {lead.contactId && lead.phone ? (
            <>
              <div><CallButton clientId={clientId} contactId={lead.contactId} phone={phone!} ready={ready} admin={admin} label="Test call" purpose="test" script={SCRIPT} /></div>
              <p className="meta">One test call per business, to its published main line. Calling hours are 8 a.m. to 9 p.m. their time. A test call is never recorded.</p>
              {lead.lastCall && outcomeOffered({ ...lead.lastCall, status: lead.lastCall.status ?? null }, now) && (
                <CallOutcome callId={lead.lastCall.id} outcome={lead.lastCall.outcome} locked={outcomeLocked(lead.lastCall.outcome_at, now)} />
              )}
            </>
          ) : (
            <p className="meta">Test calls open once the lead is ready: its contact holds the business&apos;s published main line.</p>
          )}
          {watch && (
            <div className="flex items-start gap-2 rounded-md border p-3 text-sm">
              <Eye aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {watch.state === "watching" ? (
                <p><b>Watching for a call back</b>: {watch.left}, until {formatDateTime(watch.until, zone)}. A call from {phone} to our number marks it called back.</p>
              ) : watch.state === "called_back" ? (
                <p><b>They called back</b> {formatDateTime(watch.at, zone)}.</p>
              ) : watch.state === "none" ? (
                <p><b>No call came back within 48 hours.</b> The email may say so.</p>
              ) : watch.state === "waiting" ? (
                <p><b>The 48 hours are over.</b> The watch&apos;s answer comes within minutes.</p>
              ) : (
                <p><b>The test call was answered.</b> There is nothing to watch.</p>
              )}
            </div>
          )}
        </section>

        <section aria-labelledby="google-title" className="card flex flex-col gap-3 p-5 max-md:p-4">
          <h3 id="google-title" className="section-title">On Google</h3>
          <GooglePanel clientId={clientId} leadId={lead.id} hasPlace={lead.placeId !== null} />
        </section>

        {/* Task R6b-4 (spec "Voice, LinkedIn"): a note a person sends on LinkedIn themselves, built and checked like the email */}
        <section aria-labelledby="linkedin-title" className="card flex flex-col gap-2 p-5 max-md:p-4">
          <h3 id="linkedin-title" className="section-title">LinkedIn</h3>
          {lead.contactId !== null ? (
            <>
              <p className="meta">A short note you send on LinkedIn yourself, from phrases and sentences tied to these facts. We never send on LinkedIn.</p>
              <Link href={`/clients/${clientId}/prospecting/review/note/${lead.id}`} className="w-fit text-sm underline underline-offset-4">Write a LinkedIn note</Link>
            </>
          ) : (
            <p className="meta">A LinkedIn note can be written once this lead has its contact, at Ready to approve.</p>
          )}
        </section>
      </div>

      <section aria-labelledby="ask-title" className="card flex flex-col gap-2 p-5 max-md:p-4">
        <h3 id="ask-title" className="section-title">If they ask</h3>
        <p className="meta">Each asks first. Blocks are kept for good.</p>
        <LeadActions clientId={clientId} leadId={lead.id} name={lead.name} address={lead.email} domain={lead.domain} phone={phone} admin={admin}
          contact={lead.contactId !== null} made={lead.createdByFinder} blocked={lead.blocked} backHref={backHref} />
      </section>
    </section>
  );
}
