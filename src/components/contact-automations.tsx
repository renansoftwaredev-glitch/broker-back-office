"use client";

import { type FormEvent, useState } from "react";
import { AppLink } from "@/components/app-link";
import { FormError, SelectField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { startManualRun } from "@/lib/actions/workflows";

// The contact page's "Automations" (engine Task 14): the contact's runs (workflow, status in words, step now, a link to the run's
// timeline) and "Start a workflow" for any member, offering the workflows that are on and start "from a contact".

type Run = { id: number; workflow: string; status: string; step: string; href: string };

export function ContactAutomations({ contactId, runs, startable }: { contactId: number; runs: Run[]; startable: { id: number; name: string }[] }) {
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
    const result = await startManualRun({ workflow_id: id, contact_id: contactId }).catch(() => ({ ok: false as const, error: "Could not reach the server. Check your connection and try again." }));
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
            </li>
          ))}
        </ul>
      )}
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
      <p aria-live="polite" className="text-sm empty:hidden">
        {notice}
      </p>
    </div>
  );
}
