"use client";

import { ChevronDown, ChevronUp, OctagonPause } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { EmailView } from "@/components/prospecting/email-view";
import { SkipDialog } from "@/components/prospecting/skip-dialog";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { approveFirstEmails } from "@/lib/actions/prospecting";
import { approvableShown, firstEmailWords, SOURCE_STOPPED_LINE } from "@/lib/outreach/lead-words";
import type { EmailCheck } from "@/lib/outreach/screens";

// Ready to approve (Task R6a-7; Screen decisions 2 and 4; the mock leads.html): each finished lead with its first email, drawn closed.
// "Read email" opens one; "Show every email in full (up to 20)" opens the first 20; Approve exists only on an opened email that passed both
// checks, and "Approve all shown" approves only the opened ones, after a question that names them. Skip asks a reason (Screen decision 13).
export type ReadyLead = {
  id: number; name: string; meta: string; why: string | null; strength: string; email1: EmailCheck | null; to: string | null; emailFailed: boolean;
  sourceStopped: boolean; // R6c-4 (C232): its first email waits for the lift of its address source's stop
};
const SHOW_MAX = 20;
const OFFLINE = "Could not reach the server. Check your connection and try again.";

export function ReadyList({ clientId, leadsHref, leads, sends }: { clientId: number; leadsHref: string; leads: ReadyLead[]; sends: string }) {
  const [opened, setOpened] = useState<number[]>([]); // in the order they were opened
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [skipping, setSkipping] = useState<{ id: number; name: string } | null>(null);
  const skipDialog = useRef<HTMLDialogElement>(null);
  const confirm = useRef<HTMLDialogElement>(null);
  const open = opened.filter((id) => leads.some((l) => l.id === id));
  const shown = approvableShown(leads, open); // Screen decision 4: only opened emails
  const approvable = (l: ReadyLead) => shown.includes(l);

  const toggle = (id: number) => setOpened((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="ready-title" className="section-title">Ready to approve</h2>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={leads.length === 0}
            onClick={() => setOpened(leads.filter((l) => l.email1).slice(0, SHOW_MAX).map((l) => l.id))}>
            Show every email in full (up to {SHOW_MAX})
          </Button>
          <Button type="button" size="sm" disabled={busy || shown.length === 0} onClick={() => confirm.current?.showModal()}>
            Approve all shown ({shown.length})
          </Button>
        </div>
      </div>
      <p role="status" className="text-sm font-medium">{status}</p>
      <FormError id="ready-error" message={error} />
      {leads.length === 0 ? (
        <p className="card p-5 text-sm text-muted-foreground">No finished leads are waiting. New ones come each weekday morning.</p>
      ) : (
        <ul aria-label="Ready to approve" className="flex flex-col gap-3">
          {leads.map((l) => {
            const isOpen = open.includes(l.id);
            return (
              <li key={l.id}>
                <article aria-labelledby={`lead-${l.id}`} className="card flex min-w-0 flex-col gap-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <h3 id={`lead-${l.id}`} className="font-semibold [overflow-wrap:anywhere]">{l.name}</h3>
                      <p className="meta">{l.meta}</p>
                    </div>
                    <Chip tone="brand">{l.strength}</Chip>
                  </div>
                  {l.why && <p className="text-sm">{l.why}</p>}
                  {l.sourceStopped && <p className="flex items-start gap-1.5 text-sm font-medium"><OctagonPause aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />{`${SOURCE_STOPPED_LINE}: its first email waits until the stop is lifted on Sending today.`}</p>}
                  <div className="flex flex-wrap items-center gap-2">
                    {l.email1 ? (
                      <Button type="button" variant="outline" size="sm" aria-expanded={isOpen} aria-controls={`email-${l.id}`} onClick={() => toggle(l.id)}>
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
        <h2 id="approve-title" className="section-title">Approve {shown.length === 1 ? "1 email" : `${shown.length} emails`}?</h2>
        <p className="mt-2 text-sm">Each one is shown in full on the page. Nothing else is approved. Every one still passes the caps, the send window and the stop list when it goes.</p>
        <ul className="mt-3 list-disc pl-5 text-sm">{shown.map((l) => <li key={l.id}>{l.name}</li>)}</ul>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => confirm.current?.close()}>Cancel</Button>
          <Button type="button" disabled={busy} onClick={async () => {
            const ids = shown.map((l) => l.email1!.id);
            confirm.current?.close();
            await approve(ids, ids.length === 1 ? "1 email approved." : `${ids.length} emails approved.`);
          }}>
            Approve {shown.length}
          </Button>
        </div>
      </dialog>
    </section>
  );
}
