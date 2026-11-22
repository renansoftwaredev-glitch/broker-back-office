"use client";

import { useRef, useState } from "react";
import { useActionStatus } from "@/components/action-status";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { requestBrief, startStrategy, submitBrief } from "@/lib/actions/grant-briefs";
import type { ActionResult } from "@/lib/actions/result";
import { spendWords } from "./ai-limit-notice";
import { startedWords } from "./research-start";

// The Strategy page's primary actions, one per state (spec §15.1, §15.3): Start strategy research and Build the strategy brief spend AI, so
// each first asks for a yes in a modal dialog (it traps focus, closes on Escape and hands focus back), as Research this funder does; Submit for
// approval does not. What happened stays on the page in a status line. Task 42c (Gate 3C carry): the dialog's button leaves the page once the
// action refreshes it, so its words go to the page-level status line (useActionStatus), which outlives the refresh; its own line only where
// the page holds none.

function YesDialog({ name, title, what, yes, primary, run }: {
  name: string; title: string; what: string[]; yes: string; primary: boolean; run: () => Promise<ActionResult<string>>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const say = useActionStatus();
  const key = name.toLowerCase().replaceAll(" ", "-");

  async function go() {
    setBusy(true);
    setError(null);
    try {
      const result = await run();
      if (result.ok) {
        dialog.current?.close();
        if (say) say(result.data);
        else setDone(result.data);
      } else {
        setError(result.error);
      }
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    }
    setBusy(false);
  }

  return (
    <div className="flex min-w-0 flex-col items-end gap-2 max-sm:items-stretch">
      <Button type="button" variant={primary ? "default" : "outline"} onClick={() => { setDone(""); setError(null); dialog.current?.showModal(); }}>{name}</Button>
      <p role="status" className="max-w-[48ch] text-sm empty:sr-only sm:text-right">{done}</p>
      <dialog ref={dialog} aria-labelledby={`${key}-title`} aria-describedby={`${key}-what`}
        className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]">
        <h2 id={`${key}-title`} className="section-title">{title}</h2>
        <div id={`${key}-what`} className="mt-2 flex flex-col gap-2 text-sm">
          {what.map((w, i) => <p key={w} className={i === what.length - 1 ? "font-medium" : undefined}>{w}</p>)}
        </div>
        <div className="mt-2"><FormError id={`${key}-error`} message={error} /></div>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</Button>
          <Button type="button" focusableWhenDisabled disabled={busy} onClick={() => void go()}>{busy ? "Starting…" : yes}</Button>
        </div>
      </dialog>
    </div>
  );
}

// what an action did, in words; a refusal stays in the dialog
async function said<T>(result: Promise<ActionResult<T>>, words: (data: T) => string): Promise<ActionResult<string>> {
  const r = await result;
  return r.ok ? { ok: true, data: words(r.data) } : r;
}

// "Start strategy research": the application moves into strategy work; with no research on the grant yet, funder research starts under the
// same yes (`researched`: the grant already has research, ready or still building, so nothing is read and no AI is spent). Fix round 1 (I-4,
// spec §15.1): owners and admins read the most the first research may cost (`reserveCents`, as Research this funder shows it); staff no figure.
export function StartStrategy({ applicationId, role, researched, reserveCents, primary }: {
  applicationId: number; role: "owner" | "admin" | "staff"; researched: boolean; reserveCents: number | null; primary: boolean;
}) {
  return (
    <YesDialog name="Start strategy research" title="Start strategy research?" yes="Start" primary={primary}
        what={researched
          ? ["We move this application into strategy work. The funder research already exists, so nothing more is read now.", "Continue?"]
          : ["We move this application into strategy work and start reading the funder's official documents and award records. Reading the documents uses AI.", spendWords(role, reserveCents)]}
        run={() => said(startStrategy({ application_id: applicationId }), (d) => {
          if (!d.research) return "Strategy work started.";
          return d.research.ok ? `Strategy work started. ${startedWords(d.research.data)}` : `Strategy work started, but the research did not: ${d.research.error}`;
        })} />
  );
}

// "Build the strategy brief": a building brief, built in the background; the requester is told when it is ready. `again`: after Investigate
// further, "Build the brief again" (fix round 1, T37-c).
export function RequestBrief({ applicationId, role, again = false, primary }: { applicationId: number; role: "owner" | "admin" | "staff"; again?: boolean; primary: boolean }) {
  return (
    <YesDialog name={again ? "Build the brief again" : "Build the strategy brief"} title="Build the strategy brief?" yes="Build the brief" primary={primary}
        what={["We put the funder's rules next to the customer's verified facts, section by section. Building the brief uses AI.", spendWords(role, null)]}
        run={() => said(requestBrief({ application_id: applicationId }), () => "Building the brief started. This page shows it once it is ready, and you are told.")} />
  );
}

// "Submit for approval": the owners and admins are told it waits for them.
export function SubmitBrief({ briefId }: { briefId: number }) {
  const { busy, error, submit } = useSubmit();
  const [done, setDone] = useState("");
  return (
    <div className="flex min-w-0 flex-col items-end gap-2 max-sm:items-stretch">
      <Button type="button" focusableWhenDisabled disabled={busy}
        onClick={async () => { if (await submit(() => submitBrief({ brief_id: briefId }))) setDone("Submitted for approval. The owners and admins are told it waits for them."); }}>
        {busy ? "Submitting…" : "Submit for approval"}
      </Button>
      <p role="status" className="max-w-[48ch] text-sm empty:sr-only sm:text-right">{done}</p>
      <FormError id="submit-brief-error" message={error} />
    </div>
  );
}
