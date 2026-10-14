"use client";

import { type FormEvent, useState } from "react";
import { AppLink } from "@/components/app-link";
import { FormError, SelectField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { markReplied, startManualRun } from "@/lib/actions/workflows";

// The contact page's "Automations" (engine Task 14): the contact's runs (workflow, status in words, step now, a link to the run's
// timeline) and "Start a workflow" for any member, offering the workflows that are on and start "from a contact". While a run is going,
// "Mark replied" (Task 23) sits beside them.

type Run = { id: number; workflow: string; status: string; step: string; href: string; approval: string | null };

const OFFLINE = "Could not reach the server. Check your connection and try again.";

// Task 23: email replies land in the owner's inbox (the app sends email but cannot read replies), so a person marks a reply here. One click
// records it; the engine's next tick (within a minute) resumes runs waiting for a reply and ends the follow-ups that stop on one.
export function MarkReplied({ contactId }: { contactId: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  async function press() {
    setBusy(true);
    setError(null);
    setNotice("");
    const result = await markReplied({ contact_id: contactId }).catch(() => ({ ok: false as const, error: OFFLINE }));
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setNotice("Marked as replied. Their follow-ups stop within a minute.");
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" disabled={busy} onClick={press} aria-describedby={`mark-replied-hint-${contactId}`}>
          Mark replied
        </Button>
        <span id={`mark-replied-hint-${contactId}`} className="meta">
          They answered your email? Their follow-ups stop.
        </span>
      </div>
      <FormError id={`mark-replied-error-${contactId}`} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {notice}
      </p>
    </div>
  );
}

export function ContactAutomations({ contactId, runs, startable, open }: { contactId: number; runs: Run[]; startable: { id: number; name: string }[]; open: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = Number(new FormData(event.currentTarget).get("start-workflow"));
    const workflow = startable.find((w) => w.id === id);
    if (!workflow) return setError("Choose a workflow.");
    setBusy(true);
    setError(null);
    setNotice("");
    const result = await startManualRun({ workflow_id: id, contact_id: contactId }).catch(() => ({ ok: false as const, error: OFFLINE }));
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setNotice(`${workflow.name} starts for this contact within a minute. If they are already in it, its "Runs again" setting decides.`);
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {runs.length === 0 ? (
        <p className="meta">Not in any workflow yet.</p>
      ) : (
        <ul aria-label="Workflow runs" className="flex flex-col divide-y text-sm">
          {runs.map((run) => (
            <li key={run.id} className="flex flex-col gap-0.5 py-2 [overflow-wrap:anywhere]">
              <AppLink href={run.href} className="w-fit font-medium">
                {run.workflow}
              </AppLink>
              <span>{run.status}</span>
              {run.step !== "—" && <span className="meta">{run.step}</span>}
              {run.approval && (
                <AppLink href={run.approval} className="w-fit">
                  Waiting for approval: open Approvals
                </AppLink>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && <MarkReplied contactId={contactId} />}
      {startable.length === 0 ? (
        <p className="meta">No workflow can be started by hand. One can when it is on and starts from a contact.</p>
      ) : (
        <form method="post" aria-label="Start a workflow" noValidate onSubmit={start} className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <SelectField id="start-workflow" label="Start a workflow" defaultValue="" errorId={error ? "start-error" : undefined}>
              <option value="" disabled>
                Choose a workflow
              </option>
              {startable.map((workflow) => (
                <option key={workflow.id} value={workflow.id}>
                  {workflow.name}
                </option>
              ))}
            </SelectField>
          </div>
          <Button type="submit" variant="outline" disabled={busy}>
            Start
          </Button>
        </form>
      )}
      <FormError id="start-error" message={error} />
      <p aria-live="polite" className="min-h-5 text-sm">
        {notice}
      </p>
    </div>
  );
}
