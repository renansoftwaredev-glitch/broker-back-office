"use client";

import { useRef, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { moveProspectingRun, startRun } from "@/lib/actions/prospecting";
import type { RunStatus } from "@/lib/outreach/types";

// A run's moves on its page (Task R6a-7; spec "How a run moves"): Start a draft (through Review to Running), Pause, Resume, Stop (asks
// first: a stopped run cannot run again). Owners and admins; the database refuses anyone else (CR007). Start and Resume kick the run's
// next find call. A refused start lists what is missing.
const OFFLINE = "Could not reach the server. Check your connection and try again.";

export function RunControls({ clientId, runId, status, admin }: { clientId: number; runId: number; status: RunStatus; admin: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const stop = useRef<HTMLDialogElement>(null);
  if (!admin || status === "done") return null;

  async function act(run: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>) {
    setBusy(true);
    setError(null);
    setMissing([]);
    try {
      const result = await run();
      if (!result.ok) setError(result.error);
      else if (Array.isArray((result.data as { problems?: string[] } | null)?.problems)) setMissing((result.data as { problems: string[] }).problems);
    } catch {
      setError(OFFLINE);
    }
    setBusy(false);
  }
  const move = (to: RunStatus) => act(() => moveProspectingRun({ clientId, runId, to }));

  return (
    <div className="flex flex-col items-end gap-2 max-md:items-start">
      <div className="flex flex-wrap gap-2">
        {(status === "draft" || status === "review") && <Button type="button" disabled={busy} onClick={() => act(() => startRun({ clientId, runId }))}>Start run</Button>}
        {status === "running" && <Button type="button" variant="outline" disabled={busy} onClick={() => move("paused")}>Pause</Button>}
        {status === "paused" && <Button type="button" disabled={busy} onClick={() => move("running")}>Resume</Button>}
        {(status === "running" || status === "paused") && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => stop.current?.showModal()}>Stop</Button>
        )}
      </div>
      {missing.length > 0 && (
        <div role="alert" className="max-w-md rounded-md border border-destructive/40 p-3 text-sm">
          <p className="font-medium text-destructive">Start is off: {missing.length === 1 ? "1 thing is missing" : `${missing.length} things are missing`}.</p>
          <ul className="list-disc pl-6">{missing.map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
      )}
      <FormError id="run-move-error" message={error} />
      <dialog ref={stop} aria-labelledby="stop-title"
        className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]">
        <h2 id="stop-title" className="section-title">Stop this run?</h2>
        <p className="mt-2 text-sm">It finds no more businesses and its waiting emails do not go. Replies are still read. A stopped run cannot run again; start a New run to find more.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => stop.current?.close()}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={async () => { stop.current?.close(); await move("done"); }}>Stop run</Button>
        </div>
      </dialog>
    </div>
  );
}
