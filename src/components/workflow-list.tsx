"use client";

import { CirclePause, Copy, TriangleAlert, Workflow } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, type RefObject, useId, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { createWorkflow, duplicateWorkflow, setWorkflowEnabled } from "@/lib/actions/workflows";
import type { WorkflowRow } from "@/lib/automation/load";
import type { ProblemLine } from "@/lib/automation/problems";

// The Workflows list (engine Task 13): a new workflow by name, then every workflow with its switch (owners and admins; staff see On or
// Off in words), version, run counts and what it still needs. Switching on asks once, because a live workflow sends real messages.

// A modal <dialog> that asks before something that matters: it traps focus, closes on Escape and hands focus back to what opened it.
export function ConfirmDialog({
  dialogRef, title, children, confirmLabel, busy, error, onConfirm,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
}) {
  const titleId = useId();
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
    >
      <h2 id={titleId} className="section-title">{title}</h2>
      <div className="mt-2">{children}</div>
      <div className="mt-2">
        <FormError id={`${titleId}-error`} message={error} />
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => dialogRef.current?.close()}>
          Cancel
        </Button>
        <Button type="button" disabled={busy} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}

const runsHref = (clientId: number, id: number) => `/clients/${clientId}/workflows/${id}/runs?status=failed`;

// `pausedReason`: the client's workflows are paused (Settings → Connections, Task 15; GHL row O16), and why.
// `problems`: every reason Agency HQ's "Workflow failing" counts for this client, each with where to act (EN61; problemLines).
export function WorkflowList({
  clientId, rows, canManage, pausedReason = null, problems = [],
}: { clientId: number; rows: WorkflowRow[]; canManage: boolean; pausedReason?: string | null; problems?: ProblemLine[] }) {
  return (
    <div className="flex flex-col gap-6">
      {pausedReason !== null && (
        <section aria-label="Paused" className="card flex items-start gap-2 border-destructive p-4 text-sm">
          <CirclePause aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
          <p className="[overflow-wrap:anywhere]">Workflows are paused for this client: {pausedReason}. Nothing runs until they are resumed.</p>
        </section>
      )}
      {problems.length > 0 && (
        <section aria-label="Workflow problems" className="card flex items-start gap-2 border-destructive p-4 text-sm">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
          <ul className="flex min-w-0 flex-col gap-1">
            {problems.map((line) => (
              <li key={line.key} className="[overflow-wrap:anywhere]">
                {line.text}
                {line.links.map((link, i) => (
                  <span key={link.href}>
                    {i > 0 && ", "}
                    <AppLink href={link.href}>{link.text}</AppLink>
                  </span>
                ))}
                {line.then}
              </li>
            ))}
          </ul>
        </section>
      )}
      <NewWorkflowForm clientId={clientId} />
      {rows.length === 0 ? (
        <EmptyState icon={Workflow} title="No workflows yet">
          Name one above and press Create workflow.
        </EmptyState>
      ) : (
        <WorkflowTable clientId={clientId} rows={rows} canManage={canManage} />
      )}
    </div>
  );
}

function NewWorkflowForm({ clientId }: { clientId: number }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const titleId = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("workflow-name") ?? "");
    const made = await submit(() => createWorkflow({ client_id: clientId, name }), true);
    if (made) router.push(`/clients/${clientId}/workflows/${made.id}`);
  }

  return (
    <form ref={formRef} method="post" aria-labelledby={titleId} onSubmit={onSubmit} noValidate className="card flex flex-col gap-3 p-5">
      <h2 id={titleId} className="section-title">New workflow</h2>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full max-w-sm">
          <TextField id="workflow-name" label="Name" autoComplete="off" maxLength={120} error={fieldErrors.name} />
        </div>
        <Button type="submit" disabled={busy}>Create workflow</Button>
      </div>
      <FormError id={`${titleId}-error`} message={error && !fieldErrors.name ? error : null} />
    </form>
  );
}

// Owners and admins switch a workflow off at once and on after one question. A refusal (WF003: never published) says why, in the
// question for on and above the table for off. They also copy one ("Duplicate", Task 18): the copy is off and unpublished, and opens.
function WorkflowTable({ clientId, rows, canManage }: { clientId: number; rows: WorkflowRow[]; canManage: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [asking, setAsking] = useState<WorkflowRow | null>(null);
  // a switch the server has not confirmed yet, shown until fresh rows arrive: new rows always win (Task 13 carry)
  const [switched, setSwitched] = useState<Record<number, boolean>>({});
  const [shownRows, setShownRows] = useState(rows);
  if (rows !== shownRows) {
    setShownRows(rows);
    setSwitched({});
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const isOn = (row: WorkflowRow) => switched[row.id] ?? row.enabled;

  async function turn(row: WorkflowRow, enabled: boolean) {
    setBusy(true);
    setError(null);
    setMessage("");
    const result = await setWorkflowEnabled({ id: row.id, enabled }).catch(() => ({ ok: false as const, error: "Could not reach the server. Check your connection and try again." }));
    setBusy(false);
    if (!result.ok) {
      if (enabled) setError(result.error);
      else setMessage(`${row.name} is still on: ${result.error}`);
      return false;
    }
    setSwitched((current) => ({ ...current, [row.id]: enabled }));
    router.refresh();
    return true;
  }

  async function copy(row: WorkflowRow) {
    setBusy(true);
    setMessage("");
    const result = await duplicateWorkflow({ id: row.id }).catch(() => ({ ok: false as const, error: "Could not reach the server. Check your connection and try again." }));
    if (result.ok) return router.push(`/clients/${clientId}/workflows/${result.data.id}`); // leaving: the table stays busy
    setBusy(false);
    setMessage(`${row.name} was not copied: ${result.error}`);
  }

  return (
    <div className="flex flex-col gap-2">
      <p aria-live="polite" className="min-h-5 text-sm text-destructive">{message}</p>
      {/* relative: the screen-reader text in a cell stays inside the scrolling card instead of widening the page */}
      <div className="card relative overflow-x-auto">
        <table className="data-table">
          <caption className="sr-only">Workflows</caption>
          <thead>
            <tr>
              <th scope="col">Name and triggers</th>
              <th scope="col">On or off</th>
              <th scope="col">Version</th>
              <th scope="col" className="num">Active</th>
              <th scope="col" className="num">Waiting</th>
              <th scope="col" className="num">Failed</th>
              <th scope="col">Last run</th>
              <th scope="col">Needs</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <th scope="row" className="min-w-48">
                  <AppLink href={`/clients/${clientId}/workflows/${row.id}`} className="font-medium [overflow-wrap:anywhere]">{row.name}</AppLink>
                  {row.triggers.length > 0 && <p className="meta [overflow-wrap:anywhere]">{row.triggers.join(" or ")}</p>}
                  {row.unpublished && <p className="meta font-medium">Has unpublished changes</p>}
                </th>
                <td>
                  {canManage ? (
                    <div className="flex items-center gap-2">
                      <Switch
                        name={row.name}
                        on={isOn(row)}
                        busy={busy}
                        onClick={() => {
                          if (isOn(row)) return void turn(row, false);
                          setAsking(row);
                          setError(null);
                          dialog.current?.showModal();
                        }}
                      />
                      <Button type="button" variant="ghost" size="icon-sm" disabled={busy} aria-label={`Duplicate ${row.name}`} title={`Duplicate ${row.name}`} onClick={() => void copy(row)}>
                        <Copy aria-hidden="true" />
                      </Button>
                    </div>
                  ) : isOn(row) ? (
                    "On"
                  ) : (
                    "Off"
                  )}
                </td>
                <td className="whitespace-nowrap">{row.version === null ? "Draft only" : `v${row.version}`}</td>
                <td className="num">{row.active}</td>
                <td className="num">{row.waiting}</td>
                <td className="num">
                  {row.failed > 0 ? (
                    <AppLink href={runsHref(clientId, row.id)}>
                      {row.failed}
                      <span className="sr-only"> failed runs of {row.name}</span>
                    </AppLink>
                  ) : (
                    0
                  )}
                </td>
                <td className="whitespace-nowrap">{row.lastRun ?? "Never"}</td>
                <td className="min-w-56">
                  {row.needs.length === 0 ? (
                    "Ready"
                  ) : (
                    <ul className="flex list-disc flex-col gap-1 pl-4">
                      {row.needs.map((need) => <li key={need}>{need}</li>)}
                    </ul>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canManage && (
        <ConfirmDialog
          dialogRef={dialog}
          title={`Turn on ${asking?.name ?? ""}?`}
          confirmLabel="Turn on"
          busy={busy}
          error={error}
          onConfirm={async () => {
            if (asking && (await turn(asking, true))) dialog.current?.close();
          }}
        >
          <p>It will send real messages to customers who match.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

// A 24 px switch: its name says the state in words ("Speed to lead is off"), and "On" or "Off" stands beside it.
export function Switch({ name, on, busy, onClick }: { name: string; on: boolean; busy: boolean; onClick: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`${name} is ${on ? "on" : "off"}`}
        disabled={busy}
        onClick={onClick}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent transition-colors disabled:opacity-50 ${on ? "bg-primary" : "bg-input"}`}
      >
        <span aria-hidden="true" className={`size-5 rounded-full bg-card shadow-xs transition-transform ${on ? "translate-x-5" : "translate-x-0"}`} />
      </button>
      <span aria-hidden="true" className="text-sm">{on ? "On" : "Off"}</span>
    </div>
  );
}
