"use client";

import { ArrowRightLeft, CircleAlert, CircleCheck, Play } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useId, useMemo, useState } from "react";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import {
  chooseGate2, decideSuggestion, keepDomain, liftSourceStop, moveLeads, type NotMoved, recordSeedTest, resumeMailbox, retireDomain, saveOutreachCosts, saveRate, saveSpamRate,
} from "@/lib/actions/deliverability";
import { moveProspectingRun } from "@/lib/actions/prospecting";
import { GATE2_CHOICES } from "@/lib/outreach/deliverability/gates";

// Task R6c-4 (spec "Deliverability plan", "Today's sends", Screen decisions 10 and 12; mocks todays-sends and settings-sending): Resume and Move
// on Sending today; the seed test entry, Google's spam rate and the person-time rate on Settings → Sending. Words and a shape for every state;
// refusals in words from the actions.

/** Resume a paused mailbox (owners and admins): its cap for today comes back at once. */
export function ResumeButton({ clientId, mailboxId, address }: { clientId: number; mailboxId: number; address: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const errorId = useId();
  async function resume() {
    if ((await submit(() => resumeMailbox({ client_id: clientId, mailbox_id: mailboxId }))) !== null) router.refresh();
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <Button type="button" disabled={busy} aria-label={`Resume ${address}`} aria-describedby={error ? errorId : undefined} onClick={resume}>
        <Play aria-hidden="true" />
        {busy ? "Resuming…" : "Resume"}
      </Button>
      <FormError id={errorId} message={error} />
    </div>
  );
}

/** Lifts a stopped address source (owners and admins; fix round 2, EN465 N1): its Ready leads are released again from the next window. */
export function LiftSourceButton({ clientId, source, label }: { clientId: number; source: string; label: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const errorId = useId();
  async function lift() {
    if ((await submit(() => liftSourceStop({ client_id: clientId, source }))) !== null) router.refresh();
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <Button type="button" variant="outline" disabled={busy} aria-label={`Lift the stop on ${label}`} aria-describedby={error ? errorId : undefined} onClick={lift}>
        {busy ? "Lifting…" : "Lift the stop"}
      </Button>
      <FormError id={errorId} message={error} />
    </div>
  );
}

/**
 * An owner's decision on a domain gate 1 stopped (fix round 2, EN465 N3): Keep this domain (gate 1 is judged again on the next 200 sends) or
 * Retire this domain (prospecting email from it stays off for good; asked twice, as it cannot be undone).
 */
export function DomainDecision({ clientId, domainId, domain }: { clientId: number; domainId: number; domain: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [confirming, setConfirming] = useState(false);
  const errorId = useId();
  async function decide(action: typeof keepDomain) {
    if ((await submit(() => action({ client_id: clientId, domain_id: domainId }))) !== null) router.refresh();
  }
  return (
    <div className="flex flex-col gap-2">
      {confirming ? (
        <div role="group" aria-label={`Retire ${domain}`} className="flex flex-col gap-2">
          <p className="text-sm font-medium">{`Retire ${domain} for good? Prospecting email from it stays off, and this cannot be undone.`}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" disabled={busy} aria-describedby={error ? errorId : undefined} onClick={() => decide(retireDomain)}>
              {busy ? "Retiring…" : "Retire for good"}
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy} aria-label={`Keep ${domain}`} aria-describedby={error ? errorId : undefined} onClick={() => decide(keepDomain)}>
            {busy ? "Keeping…" : "Keep this domain"}
          </Button>
          <Button type="button" variant="outline" disabled={busy} aria-label={`Retire ${domain}`} onClick={() => setConfirming(true)}>Retire this domain</Button>
        </div>
      )}
      <FormError id={errorId} message={error} />
    </div>
  );
}

export type MoveTarget = { id: number; address: string; room: number }; // room: today, under its own cap (EN463 D11)
export type MovableLead = { leadId: number; business: string };

const WHY: Record<NotMoved["why"], string> = {
  busy: "its run is being worked on right now; try again in a minute",
  paused: "its run is paused; resume the run first",
};
const withRoom = (t: MoveTarget) => `${t.address} (room for ${t.room} today)`;

/**
 * Move a paused or unreadable mailbox's waiting leads to a healthy mailbox on the same domain (Screen decision 12): all of them at once, or
 * one at a time from the list. Each moved lead's next email is written from the new mailbox. Fix round 1 (Ruling EN463): the targets offered
 * are those with room today, with their room shown, and all at once only to one with room for every lead (D11); a lead whose run is busy or
 * paused stays, listed with why (D4).
 */
export function MoveLeads({ clientId, from, fromAddress, targets, leads }: { clientId: number; from: number; fromAddress: string; targets: MoveTarget[]; leads: MovableLead[] }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [to, setTo] = useState(0);
  const [status, setStatus] = useState("");
  const [stayed, setStayed] = useState<NotMoved[]>([]);
  const errorId = useId();
  const target = targets.find((t) => t.id === to) ?? targets[0];
  const bulk = targets.filter((t) => t.room >= leads.length); // all at once: only a mailbox with room for every one of them
  // the outcome stays said after the list refreshes, also once no lead is left to move
  const said = (
    <div className="flex flex-col gap-1">
      <p role="status" className="min-h-5 text-sm">{status}</p>
      {stayed.length > 0 && (
        <ul aria-label="Leads not moved" className="flex flex-col text-sm">
          {stayed.map((n) => <li key={n.leadId} className="[overflow-wrap:anywhere]">{`${n.business || "A lead"} was not moved: ${WHY[n.why]}.`}</li>)}
        </ul>
      )}
    </div>
  );
  if (leads.length === 0) return <div className="flex flex-col gap-1"><p className="meta">No waiting lead to move: none of its leads was emailed and is still in its sequence without a reply.</p>{said}</div>;
  if (!target) return <div className="flex flex-col gap-1"><p className="meta">No healthy mailbox on this domain has room for its leads today.</p>{said}</div>;

  async function move(into: MoveTarget, ids: number[] | null, what: string) {
    setStatus("");
    setStayed([]);
    const moved = await submit(() => moveLeads({ client_id: clientId, from, to: into.id, lead_ids: ids }));
    if (moved === null) return;
    setStayed(moved.notMoved);
    const how = moved.moved === 1 ? "Its" : "Their";
    setStatus(moved.moved === 0 ? "No lead moved." : `${ids === null ? `${moved.moved} lead${moved.moved === 1 ? "" : "s"}` : what} moved to ${into.address}. ${how} next email is written from that mailbox.`);
    router.refresh();
  }

  const all = leads.length === 1 ? "its waiting lead" : `its ${leads.length} waiting leads`;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {targets.length > 1 ? (
        <div className="w-full max-w-sm">
          <SelectField id={`move-to-${from}`} label="Move to" value={String(target.id)} onChange={(e) => setTo(Number(e.currentTarget.value))} disabled={busy}>
            {targets.map((t) => <option key={t.id} value={t.id}>{withRoom(t)}</option>)}
          </SelectField>
        </div>
      ) : (
        <p className="text-sm [overflow-wrap:anywhere]">{`Moves to ${withRoom(target)}.`}</p>
      )}
      <div>
        {target.room >= leads.length ? (
          <Button type="button" variant="outline" disabled={busy} aria-describedby={error ? errorId : undefined} onClick={() => move(target, null, "")}
            className="h-auto min-h-9 whitespace-normal text-left">
            <ArrowRightLeft aria-hidden="true" />
            {`Move ${all} to ${target.address}`}
          </Button>
        ) : (
          <p className="meta">{bulk.length > 0
            ? `${target.address} has room for ${target.room} today, fewer than ${leads.length}. Choose ${bulk.map((t) => t.address).join(" or ")} to move them all at once, or move them one at a time.`
            : `No mailbox on this domain has room for all ${leads.length} today. Move them one at a time, up to each mailbox's room.`}</p>
        )}
      </div>
      <details className="group">
        <summary className="cursor-pointer text-sm font-medium">{`Or move one at a time (${leads.length})`}</summary>
        <ul aria-label={`Waiting leads of ${fromAddress}`} className="mt-2 flex flex-col divide-y rounded-md border">
          {leads.map((l) => (
            <li key={l.leadId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{l.business || "A lead"}</span>
              <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={`Move ${l.business || "this lead"} to ${target.address}`}
                onClick={() => move(target, [l.leadId], l.business || "The lead")}>
                Move
              </Button>
            </li>
          ))}
        </ul>
      </details>
      <FormError id={errorId} message={error} />
      {said}
    </div>
  );
}

// ---------------------------------------------------------------- Settings → Sending: the seed test entry

const SEEDS = [
  ["gmail_1", "Gmail 1"],
  ["gmail_2", "Gmail 2"],
  ["google_workspace", "Google Workspace"],
  ["outlook_1", "Outlook.com 1"],
  ["outlook_2", "Outlook.com 2"],
  ["microsoft_365", "Microsoft 365 business"],
  ["godaddy", "GoDaddy mailbox"],
  ["yahoo", "Yahoo"],
] as const;
const MAJOR = new Set(["gmail_1", "gmail_2", "google_workspace", "outlook_1", "outlook_2", "microsoft_365"]);
const PLACES = [
  ["inbox", "Inbox"],
  ["promotions", "Promotions or another tab"],
  ["spam", "Spam"],
  ["not_arrived", "Not arrived"],
] as const;
type Place = (typeof PLACES)[number][0];

// "YYYY-MM-DDTHH:MM" now in this browser's own time, for the sent-at field
const localNow = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** What the results mean, said as they are chosen: only Spam counts; one Gmail or Microsoft seed holds the ramp; two or more pause. */
function seedVerdict(results: Partial<Record<string, Place>>): { tone: "ok" | "warn" | "bad"; words: string } {
  const spam = Object.entries(results).filter(([, p]) => p === "spam");
  if (spam.length >= 2) return { tone: "bad", words: `${spam.length} in Spam: the mailbox pauses` };
  if (spam.some(([k]) => MAJOR.has(k))) return { tone: "warn", words: "1 in Spam: ramp held" };
  if (spam.length === 1) return { tone: "ok", words: "1 in Spam (not Gmail or Microsoft): passes, kept as a trend" };
  return { tone: "ok", words: "None in Spam: passes" };
}

export function SeedTestForm({ clientId, mailboxes }: { clientId: number; mailboxes: { id: number; address: string }[] }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [results, setResults] = useState<Partial<Record<string, Place>>>({});
  const [status, setStatus] = useState("");
  const errorId = useId();
  const verdict = useMemo(() => seedVerdict(results), [results]);
  if (mailboxes.length === 0) return <p className="border-t px-5 py-4 text-sm max-md:px-4">Seed tests are recorded once an outreach mailbox is connected.</p>;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const form = new FormData(event.currentTarget);
    const sent = String(form.get("seed_sent_at") ?? "");
    const saved = await submit(() => recordSeedTest({
      client_id: clientId,
      mailbox_id: Number(form.get("seed_mailbox")),
      sent_at: sent && !Number.isNaN(Date.parse(sent)) ? new Date(sent).toISOString() : "",
      results: results as Record<string, string>,
    }));
    if (!saved) return;
    const later = saved.checked ? "" : " The mailbox's health is checked at the next health time.";
    const how = saved.updated ? "Seed test updated (its results were replaced):" : "Seed test saved:"; // EN465 N5: a correction says so
    setStatus(`${how} ${saved.passed ? "it passed." : `${saved.spam} in Spam. The mailbox's ramp holds or it pauses, as said above.`}${later}`);
    setResults({});
    formRef.current?.reset();
    router.refresh();
  }

  const missing = SEEDS.filter(([k]) => !results[k]).length;
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate aria-labelledby="seed-form-title" className="flex flex-col gap-4 border-t px-5 py-4 max-md:px-4">
      <h3 id="seed-form-title" className="font-semibold">Record a seed test</h3>
      <p className="meta max-w-prose">The current first email, with a test lead&apos;s facts, goes from the mailbox to the 8 seed inboxes. Where did each copy land?</p>
      <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
        <SelectField id="seed_mailbox" label="Mailbox that sent it" defaultValue={String(mailboxes[0]!.id)} error={fieldErrors.mailbox_id} disabled={busy}>
          {mailboxes.map((m) => <option key={m.id} value={m.id}>{m.address}</option>)}
        </SelectField>
        <TextField id="seed_sent_at" type="datetime-local" label="Sent at" defaultValue={localNow()} error={fieldErrors.sent_at} disabled={busy} />
      </div>
      <div className="flex flex-col divide-y rounded-md border">
        {SEEDS.map(([key, label]) => (
          <fieldset key={key} className="px-3 py-2.5" disabled={busy} aria-invalid={fieldErrors[`results.${key}`] ? true : undefined}>
            <legend className="sr-only">{label}</legend>
            <div className="grid gap-2 md:grid-cols-[11rem_minmax(0,1fr)] md:items-center">
            <span aria-hidden="true" className="text-sm font-medium">{label}</span>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {PLACES.map(([value, words]) => (
                <label key={value} className="inline-flex min-h-6 cursor-pointer items-center gap-2 text-sm">
                  <input type="radio" name={`seed_${key}`} value={value} className="size-4" checked={results[key] === value}
                    onChange={() => setResults((r) => ({ ...r, [key]: value }))} />
                  {words}
                </label>
              ))}
            </div>
            </div>
          </fieldset>
        ))}
      </div>
      <p className="meta max-w-prose">
        Seeds are an alarm, not a placement rate: eight inboxes can&apos;t say how a prospect&apos;s filter treats us. One Gmail or Microsoft seed in Spam holds the ramp;
        two or more pause the mailbox.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <p aria-live="polite" className="flex items-center gap-1.5 text-sm font-medium">
          {verdict.tone === "ok" ? <CircleCheck aria-hidden="true" className="size-4 text-success" />
            : <CircleAlert aria-hidden="true" className={`size-4 ${verdict.tone === "bad" ? "text-destructive" : "text-warning"}`} />}
          {missing > 0 ? `${missing} of 8 still to choose. ${verdict.words}` : verdict.words}
        </p>
        <Button type="submit" disabled={busy} aria-describedby={error ? errorId : undefined}>{busy ? "Saving…" : "Save result"}</Button>
      </div>
      <FormError id={errorId} message={error} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}

// ---------------------------------------------------------------- Settings → Sending: Google's spam rate, weekly

export function SpamRateForm({ clientId, domains, weeks }: { clientId: number; domains: { id: number; domain: string }[]; weeks: { value: string; label: string }[] }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [none, setNone] = useState(false);
  const [status, setStatus] = useState("");
  const errorId = useId();
  if (domains.length === 0) return <p className="border-t px-5 py-4 text-sm max-md:px-4">Google&apos;s spam rate is entered once an outreach domain is added.</p>;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const form = new FormData(event.currentTarget);
    const saved = await submit(() => saveSpamRate({
      client_id: clientId, domain_id: Number(form.get("rate_domain")), week_start: String(form.get("rate_week") ?? ""), rate: none ? null : String(form.get("spam_rate") ?? ""),
    }));
    if (!saved) return;
    setStatus(saved.checked ? "Saved. The domain's mailboxes were checked against it now." : "Saved. The domain's mailboxes are checked against it at the next health time.");
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate aria-labelledby="rate-form-title" className="flex flex-col gap-3 border-t px-5 py-4 max-md:px-4">
      <h3 id="rate-form-title" className="font-semibold">Google&apos;s spam rate, weekly</h3>
      <p className="meta max-w-prose">Copy the number Google shows for the domain. Due every Monday, for the week before.</p>
      <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
        <SelectField id="rate_domain" label="Domain" defaultValue={String(domains[0]!.id)} error={fieldErrors.domain_id} disabled={busy}>
          {domains.map((d) => <option key={d.id} value={d.id}>{d.domain}</option>)}
        </SelectField>
        <SelectField id="rate_week" label="Week" defaultValue={weeks[0]?.value} error={fieldErrors.week_start} disabled={busy}>
          {weeks.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
        </SelectField>
      </div>
      <div className="flex max-w-xs items-end gap-2">
        <TextField id="spam_rate" label="Spam rate, in percent" inputMode="decimal" placeholder="0.04" disabled={busy || none} error={fieldErrors.rate} />
        <span aria-hidden="true" className="pb-2 text-sm">%</span>
      </div>
      <p className="meta max-w-prose">Below 0.10% keeps the ramp. 0.10% or more slows the domain; 0.30% or more stops it.</p>
      <label className="inline-flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4" checked={none} onChange={(e) => setNone(e.currentTarget.checked)} disabled={busy} />
        Google shows no number this week (too few messages).
      </label>
      <div>
        <Button type="submit" disabled={busy} aria-describedby={error ? errorId : undefined}>{busy ? "Saving…" : "Save"}</Button>
      </div>
      <FormError id={errorId} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}

// ---------------------------------------------------------------- Settings → Sending: the person-time rate (EN417)

export function RateForm({ clientId, cents, admin }: { clientId: number; cents: number; admin: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const errorId = useId();
  const dollars = (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
  if (!admin) return <p className="px-5 pb-4 text-sm max-md:px-4">{`$${dollars} an hour. Owners and admins change it.`}</p>;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const saved = await submit(() => saveRate({ client_id: clientId, dollars: String(new FormData(event.currentTarget).get("rate_dollars") ?? "") }));
    if (!saved) return;
    setStatus("Saved. Cost per booked call with person time uses it.");
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2 px-5 pb-4 max-md:px-4">
      <div className="flex max-w-xs items-end gap-2">
        <span aria-hidden="true" className="pb-2 text-sm">$</span>
        <TextField id="rate_dollars" label="Dollars an hour" inputMode="decimal" defaultValue={dollars} error={fieldErrors.dollars} disabled={busy} />
      </div>
      <div>
        <Button type="submit" variant="outline" disabled={busy} aria-describedby={error && !fieldErrors.dollars ? errorId : undefined}>{busy ? "Saving…" : "Save the rate"}</Button>
      </div>
      <FormError id={errorId} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}

const dollarsOf = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2));

/** The month's entered costs (Task R6e-1; spec "Costs"): seats, domains and seed inboxes, each in dollars a month or blank (not entered). */
export function CostsForm({ clientId, costs, admin }: { clientId: number; costs: { seats: number | null; domains: number | null; seeds: number | null }; admin: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const errorId = useId();
  if (!admin) {
    const said = (cents: number | null) => (cents === null ? "not entered" : `$${dollarsOf(cents)}`);
    return <p className="px-5 pb-4 text-sm max-md:px-4">{`Seats ${said(costs.seats)}, domains ${said(costs.domains)}, seed inboxes ${said(costs.seeds)} a month. Owners and admins change them.`}</p>;
  }
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    if (!(await submit(() => saveOutreachCosts({ client_id: clientId, seats: text("cost_seats"), domains: text("cost_domains"), seeds: text("cost_seeds") })))) return;
    setStatus("Saved. Results counts them as entered costs.");
    router.refresh();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2 px-5 pb-4 max-md:px-4">
      <div className="grid max-w-2xl gap-3 sm:grid-cols-3">
        <TextField id="cost_seats" label="Workspace seats, $ a month" inputMode="decimal" defaultValue={dollarsOf(costs.seats)} error={fieldErrors.seats} disabled={busy} />
        <TextField id="cost_domains" label="Domains, $ a month" inputMode="decimal" defaultValue={dollarsOf(costs.domains)} error={fieldErrors.domains} disabled={busy} />
        <TextField id="cost_seeds" label="Seed inboxes, $ a month" inputMode="decimal" defaultValue={dollarsOf(costs.seeds)} error={fieldErrors.seeds} disabled={busy} />
      </div>
      <p className="meta">Leave one blank when you do not know it: Results then says it is not entered.</p>
      <div>
        <Button type="submit" variant="outline" disabled={busy} aria-describedby={error && Object.keys(fieldErrors).length === 0 ? errorId : undefined}>{busy ? "Saving…" : "Save the costs"}</Button>
      </div>
      <FormError id={errorId} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}

/**
 * Gate 2's owner choice (Task R6e-1, carry C233; mock todays-sends "Gate 2 failed: the owner chooses the next step"): one of the three, then
 * Choose. Owners; the database refuses anyone else. The strength 4 choice says its person time at the account's rate. Fix round (EN488 M1):
 * stop email asks first, as Retire this domain does: it cannot be undone.
 */
export function Gate2Choice({ clientId, domainId, domain, rateCents }: { clientId: number; domainId: number; domain: string; rateCents: number }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [choice, setChoice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const errorId = useId();
  const name = useId();
  // [A] spec "Person time": about 71 leads at 20 minutes each, about 24 person-hours once
  const people = `About 24 person-hours once (about 71 leads at 20 minutes each, an estimate), about $${dollarsOf(24 * rateCents)} at $${dollarsOf(rateCents)} an hour.`;
  const stop = GATE2_CHOICES[2]; // stop email
  async function send() {
    if (choice === null) return;
    if ((await submit(() => chooseGate2({ client_id: clientId, domain_id: domainId, choice }))) !== null) router.refresh();
  }
  async function choose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (choice === "stop_email") return setConfirming(true);
    await send();
  }
  if (confirming) {
    return (
      <div role="group" aria-label={`Stop email on ${domain}`} className="flex flex-col gap-2">
        <p className="text-sm font-medium">{stop.confirm.replace("this domain", domain)}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="destructive" disabled={busy} aria-describedby={error ? errorId : undefined} onClick={send}>{busy ? "Stopping…" : "Stop email for good"}</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
        </div>
        <FormError id={errorId} message={error} />
      </div>
    );
  }
  return (
    <form onSubmit={choose} noValidate className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-semibold">{`What happens next for ${domain}`}</legend>
        {GATE2_CHOICES.map((c) => (
          <label key={c.value} className="flex items-start gap-2 rounded-md border p-3 text-sm has-[:checked]:border-primary">
            <input type="radio" name={name} value={c.value} checked={choice === c.value} onChange={() => setChoice(c.value)} className="mt-0.5 size-4 shrink-0" disabled={busy} />
            <span className="flex min-w-0 flex-col gap-0.5">
              <b>{c.label}</b>
              <span className="meta whitespace-normal">{c.value === "strength_4" ? `${c.detail} ${people}` : c.detail}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div>
        <Button type="submit" disabled={busy || choice === null} aria-describedby={error ? errorId : undefined}>{busy ? "Saving…" : "Choose"}</Button>
      </div>
      <FormError id={errorId} message={error} />
    </form>
  );
}

/** Stop email on a domain whose later gate 2 round is still pending (Task R6e-1 fix round 2, EN489): the same confirm as the choice. Owners. */
export function StopEmailButton({ clientId, domainId, domain }: { clientId: number; domainId: number; domain: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [confirming, setConfirming] = useState(false);
  const errorId = useId();
  async function stop() {
    if ((await submit(() => chooseGate2({ client_id: clientId, domain_id: domainId, choice: "stop_email" }))) !== null) router.refresh();
  }
  return (
    <div className="flex flex-col gap-2">
      {confirming ? (
        <div role="group" aria-label={`Stop email on ${domain}`} className="flex flex-col gap-2">
          <p className="text-sm font-medium">{GATE2_CHOICES[2].confirm.replace("this domain", domain)}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" disabled={busy} aria-describedby={error ? errorId : undefined} onClick={stop}>{busy ? "Stopping…" : "Stop email for good"}</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div><Button type="button" variant="outline" onClick={() => setConfirming(true)}>Stop email on this domain</Button></div>
      )}
      <FormError id={errorId} message={error} />
    </div>
  );
}

/** Use or Ignore a weekly suggestion (Task R6e-1; spec "Weekly grading"). Owners and admins. */
export function SuggestionActions({ clientId, suggestionId }: { clientId: number; suggestionId: number }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const errorId = useId();
  async function decide(use: boolean) {
    if ((await submit(() => decideSuggestion({ client_id: clientId, suggestion_id: suggestionId, use }))) !== null) router.refresh();
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={busy} aria-describedby={error ? errorId : undefined} onClick={() => decide(true)}>{busy ? "Saving…" : "Use the suggestion"}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => decide(false)}>Ignore</Button>
      </div>
      <FormError id={errorId} message={error} />
    </div>
  );
}

/** Pause a run, or resume it, from Sending today (Task R6e-1, carry C233; mock todays-sends "Pause a run"). Owners and admins. */
export function RunPauseButton({ clientId, runId, name, paused }: { clientId: number; runId: number; name: string; paused: boolean }) {
  const { busy, error, submit } = useSubmit();
  const errorId = useId();
  // the action refreshes the page itself (as RunControls' moves do); its answer carries no data
  const move = () => submit(() => moveProspectingRun({ clientId, runId, to: paused ? "running" : "paused" }));
  return (
    <div className="flex flex-col gap-1">
      <Button type="button" variant={paused ? "default" : "outline"} disabled={busy} aria-label={`${paused ? "Resume" : "Pause"} ${name}`} aria-describedby={error ? errorId : undefined} onClick={move}>
        {busy ? "Saving…" : paused ? "Resume run" : "Pause run"}
      </Button>
      <FormError id={errorId} message={error} />
    </div>
  );
}
