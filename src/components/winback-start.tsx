"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { startWinbackAction } from "@/lib/actions/winback";
import type { WinbackStarted } from "@/lib/automation/winback-start";
import { formatCount } from "@/lib/format";
import type { SegmentFilter } from "@/lib/segments/schema";

// Start win-back (Task R6b-4; lead engine spec rev 8 "Win-back audiences"; EN428 C17; carry C222): owners and admins start "Win-back, 2
// emails" for the picked audience's customers who can be emailed, after a question that says how many and what happens. More than 10,000,
// or nobody, and Start is off with the reason beside it. Fix round 1 (EN467, B2): while a win-back of the template still runs, the screen
// says so ("Already running: started {day} for N customers") with its workflow, and Start stays off, on load and after a press.
const OFFLINE = "Could not reach the server. Check your connection and try again.";
const customers = (n: number) => `${formatCount(n)} ${n === 1 ? "customer" : "customers"}`;

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

export function WinbackStart({ clientId, audience, filter, emailable, why, running }: {
  clientId: number; audience: string; filter: SegmentFilter; emailable: number; why: string | null; running: { workflowId: number; enrolled: number; startedAt: string } | null;
}) {
  const confirm = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState<WinbackStarted | null>(running ? { ...running, running: true } : null);
  const link = (workflowId: number) => <Link href={`/clients/${clientId}/workflows/${workflowId}`} className="underline underline-offset-4">Open the workflow</Link>;

  async function start() {
    confirm.current?.close();
    setBusy(true);
    setError(null);
    try {
      const result = await startWinbackAction({ client_id: clientId, filter });
      if (!result.ok) setError(result.error);
      else setStarted(result.data);
    } catch {
      setError(OFFLINE);
    }
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-2 border-t pt-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={busy || why !== null || started !== null} aria-describedby={why ? "winback-why" : undefined} onClick={() => confirm.current?.showModal()}>
          Start win-back
        </Button>
        {why && <span id="winback-why" className="meta">{why}</span>}
      </div>
      <p role="status" className="text-sm font-medium">
        {started && !started.running && <>Started for {customers(started.enrolled)}. {link(started.workflowId)}</>}
        {started?.running && (
          <>
            Already running: started {started.startedAt ? DAY.format(new Date(started.startedAt)) : "earlier"} for {customers(started.enrolled)}. Another can start when it
            finishes. {link(started.workflowId)}
          </>
        )}
      </p>
      <FormError id="winback-error" message={error} />
      <dialog ref={confirm} aria-labelledby="winback-start-title"
        className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]">
        <h2 id="winback-start-title" className="section-title">Start the win-back for {customers(emailable)}?</h2>
        <p className="mt-2 text-sm">
          &ldquo;Win-back, 2 emails&rdquo; is copied into a workflow of its own for &ldquo;{audience}&rdquo; and switched on. It emails only the customers who said
          yes to marketing email, from your own email, under your sending rules. The call list is not emailed.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => confirm.current?.close()}>Cancel</Button>
          <Button type="button" disabled={busy} onClick={start}>Start</Button>
        </div>
      </dialog>
    </div>
  );
}
