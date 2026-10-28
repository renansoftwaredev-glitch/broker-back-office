"use client";

import { ChevronDown, ChevronUp, OctagonPause, PencilLine } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { EmailView } from "@/components/prospecting/email-view";
import { SkipDialog } from "@/components/prospecting/skip-dialog";
import { control, FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { approveFirstEmails } from "@/lib/actions/prospecting";
import { formatCount } from "@/lib/format";
import { APPROVE_MAX, approvableShown, approveAllOf, firstEmailWords, SOURCE_STOPPED_LINE } from "@/lib/outreach/lead-words";
import { STALE_WORDS } from "@/lib/outreach/review-rules";
import type { EmailCheck } from "@/lib/outreach/screens";

// Ready to approve (Task R6a-7; Screen decisions 2 and 4; the mock leads.html): each finished lead with its first email, drawn closed.
// "Read email" opens one; "Show every email in full (up to 20)" opens the first 20; Approve exists only on an opened email that passed both
// checks, and "Approve all shown" approves only the opened ones, after a question that names them. Skip asks a reason (Screen decision 13).
// Task R6b-4: "Edit email" opens the structured editor; a lead whose email is in To review (a check flagged it, or a person edited it) says
// so and links there, never approved here (one draft, one queue: Screen decision 2). Carry C231 (the mock): the banner with "Start with the
// first", and the filters (search, strength, trade, area; the page is one run's, so there is no run filter).
export type ReadyLead = {
  id: number; name: string; meta: string; why: string | null; strength: string; email1: EmailCheck | null; to: string | null; emailFailed: boolean;
  toReview: boolean; level: number | null; trade: string | null; area: string | null;
  sourceStopped: boolean; // R6c-4 (C232): its first email waits for the lift of its address source's stop
};
const SHOW_MAX = 20;
const OFFLINE = "Could not reach the server. Check your connection and try again.";
const ANY = "";

export function ReadyList({ clientId, leadsHref, reviewHref, leads, sends, approvedToday }: {
  clientId: number; leadsHref: string; reviewHref: string; leads: ReadyLead[]; sends: string; approvedToday: number;
}) {
  const [opened, setOpened] = useState<number[]>([]); // in the order they were opened
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [skipping, setSkipping] = useState<{ id: number; name: string } | null>(null);
  const [search, setSearch] = useState("");
  const [minLevel, setMinLevel] = useState(ANY);
  const [trade, setTrade] = useState(ANY);
  const [area, setArea] = useState(ANY);
  const skipDialog = useRef<HTMLDialogElement>(null);
  const confirm = useRef<HTMLDialogElement>(null);
  const shownLeads = leads.filter((l) =>
    (!search.trim() || l.name.toLowerCase().includes(search.trim().toLowerCase())) && (minLevel === ANY || (l.level ?? 0) >= Number(minLevel))
    && (trade === ANY || l.trade === trade) && (area === ANY || l.area === area));
  const here = shownLeads.filter((l) => !l.toReview); // a lead whose email is in To review is approved there
  const open = opened.filter((id) => here.some((l) => l.id === id));
  const shown = approvableShown(here, open); // Screen decision 4: only opened emails
  const approvable = (l: ReadyLead) => shown.includes(l);
  const all = approveAllOf(shown); // merge gate (EN469, N2): Approve all shown takes 20; each card keeps its own Approve
  const trades = [...new Set(leads.map((l) => l.trade).filter((t): t is string => t !== null))].sort();
  const areas = [...new Set(leads.map((l) => l.area).filter((a): a is string => a !== null))].sort();
  const waiting = leads.filter((l) => l.email1 && !l.toReview);

  const toggle = (id: number) => setOpened((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
  function startFirst() {
    const first = here.find((l) => l.email1);
    if (!first) return;
    setOpened((o) => (o.includes(first.id) ? o : [first.id, ...o]));
    document.getElementById(`lead-${first.id}`)?.scrollIntoView({ block: "start" });
    document.getElementById(`read-${first.id}`)?.focus();
  }
  async function approve(ids: number[], what: string) {
    setBusy(true);
    setError(null);
    setStatus("");
    try {
      const result = await approveFirstEmails({ clientId, checkIds: ids });
      if (!result.ok) setError(result.error);
      else {
        setStatus(what);
        if (result.data.refused.length) setError(result.data.refused.map((r) => r.error).join(" "));
      }
    } catch {
      setError(OFFLINE);
    }
    setBusy(false);
  }

  return (
    <section aria-labelledby="ready-title" className="flex flex-col gap-3">
      {waiting.length > 0 && (
        <div className="card flex flex-wrap items-center justify-between gap-3 border-primary p-4">
          <p className="text-sm">
            <b>{formatCount(waiting.length)} finished {waiting.length === 1 ? "lead is" : "leads are"} waiting, each with its first email.</b>
            {approvedToday > 0 && ` ${formatCount(approvedToday)} approved earlier today.`}
          </p>
          <Button type="button" onClick={startFirst}>Start with the first</Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="ready-title" className="section-title">Ready to approve</h2>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={here.length === 0}
            onClick={() => setOpened(here.filter((l) => l.email1).slice(0, SHOW_MAX).map((l) => l.id))}>
            Show every email in full (up to {SHOW_MAX})
          </Button>
          <Button type="button" size="sm" disabled={busy || all.length === 0} onClick={() => confirm.current?.showModal()}>
            Approve all shown ({all.length})
          </Button>
        </div>
      </div>
      {leads.length > 1 && (
        <div role="search" aria-label="Filter leads" className="flex flex-wrap gap-2">
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search leads" aria-label="Search leads" className={`h-9 min-w-0 flex-1 basis-48 ${control}`} />
          <select aria-label="Strength" value={minLevel} onChange={(e) => setMinLevel(e.target.value)} className={`h-9 ${control}`}>
            <option value={ANY}>Any strength</option>
            <option value="4">4 and up</option>
            <option value="3">3 and up</option>
          </select>
          {trades.length > 1 && (
            <select aria-label="Trade" value={trade} onChange={(e) => setTrade(e.target.value)} className={`h-9 ${control}`}>
              <option value={ANY}>Any trade</option>
              {trades.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          )}
          {areas.length > 1 && (
            <select aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)} className={`h-9 ${control}`}>
              <option value={ANY}>Any area</option>
              {areas.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          )}
        </div>
      )}
      {shown.length > APPROVE_MAX && <p className="meta">Approve all shown takes {APPROVE_MAX} at a time: the first {APPROVE_MAX} you opened.</p>}
      <p role="status" className="text-sm font-medium">{status}</p>
      <FormError id="ready-error" message={error} />
      {leads.length === 0 ? (
        <p className="card p-5 text-sm text-muted-foreground">No finished leads are waiting. New ones come each weekday morning.</p>
      ) : shownLeads.length === 0 ? (
        <p className="card p-5 text-sm text-muted-foreground">No lead fits these filters.</p>
      ) : (
        <ul aria-label="Ready to approve" className="flex flex-col gap-3">
          {shownLeads.map((l) => {
            const isOpen = open.includes(l.id);
            return (
              <li key={l.id}>
                <article aria-labelledby={`lead-${l.id}`} className="card flex min-w-0 flex-col gap-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <h3 id={`lead-${l.id}`} className="scroll-mt-24 font-semibold [overflow-wrap:anywhere]">{l.name}</h3>
                      <p className="meta">{l.meta}</p>
                    </div>
                    <Chip tone="brand">{l.strength}</Chip>
                  </div>
                  {l.why && <p className="text-sm">{l.why}</p>}
                  {l.email1?.stale && !l.toReview && <p className="text-sm font-medium">{STALE_WORDS}</p>}
                  {l.sourceStopped && <p className="flex items-start gap-1.5 text-sm font-medium"><OctagonPause aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />{`${SOURCE_STOPPED_LINE}: its first email waits until the stop is lifted on Sending today.`}</p>}
                  <div className="flex flex-wrap items-center gap-2">
                    {l.email1 && l.toReview ? (
                      <span className="text-sm">
                        Its email is in To review.{" "}
                        <Link href={`${reviewHref}/${l.email1.id}`} className="underline underline-offset-4" aria-label={`Review the email to ${l.name}`}>Review it</Link>
                      </span>
                    ) : l.email1 ? (
                      <Button id={`read-${l.id}`} type="button" variant="outline" size="sm" aria-expanded={isOpen} aria-controls={`email-${l.id}`} onClick={() => toggle(l.id)}>
                        {isOpen ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                        {isOpen ? "Hide email" : "Read email"}
                      </Button>
                    ) : (
                      <span className="meta">{firstEmailWords("ready", l.emailFailed)}</span>
                    )}
                    {approvable(l) && (
                      <Button type="button" size="sm" disabled={busy} onClick={() => approve([l.email1!.id], `${l.name} approved.`)}>Approve</Button>
                    )}
                    <Button type="button" variant="outline" size="sm" onClick={() => { setSkipping({ id: l.id, name: l.name }); skipDialog.current?.showModal(); }}>Skip</Button>
                    {l.email1 && !l.toReview && (
                      <Link href={`${reviewHref}/${l.email1.id}`} className="inline-flex items-center gap-1 text-sm underline underline-offset-4" aria-label={`Edit the email to ${l.name}`}>
                        <PencilLine aria-hidden="true" className="size-4" />Edit email
                      </Link>
                    )}
                    <Link href={`${leadsHref}&lead=${l.id}`} className="text-sm underline underline-offset-4">Open the lead</Link>
                  </div>
                  {isOpen && l.email1 && (
                    <div id={`email-${l.id}`} className="border-t pt-3">
                      <EmailView email={l.email1} to={l.to} sends={sends} />
                    </div>
                  )}
                </article>
              </li>
            );
          })}
        </ul>
      )}
      <SkipDialog dialog={skipDialog} clientId={clientId} lead={skipping} onSkipped={(name) => { setStatus(`${name} skipped.`); setSkipping(null); }} />
      <dialog ref={confirm} aria-labelledby="approve-title"
        className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]">
        <h2 id="approve-title" className="section-title">Approve {all.length === 1 ? "1 email" : `${all.length} emails`}?</h2>
        <p className="mt-2 text-sm">Each one is shown in full on the page. Nothing else is approved. Every one still passes the caps, the send window and the stop list when it goes.</p>
        <ul className="mt-3 list-disc pl-5 text-sm">{all.map((l) => <li key={l.id}>{l.name}</li>)}</ul>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => confirm.current?.close()}>Cancel</Button>
          <Button type="button" disabled={busy} onClick={async () => {
            const ids = all.map((l) => l.email1!.id);
            confirm.current?.close();
            await approve(ids, ids.length === 1 ? "1 email approved." : `${ids.length} emails approved.`);
          }}>
            Approve {all.length}
          </Button>
        </div>
      </dialog>
    </section>
  );
}
