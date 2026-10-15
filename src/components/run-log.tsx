"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef, useState, useTransition } from "react";
import { AppLink } from "@/components/app-link";
import { StatusBadge } from "@/components/status-badge";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/workflow-list";
import { cancelBulkAdd, findContactRuns, removeRuns, retryRuns, skipRuns } from "@/lib/actions/workflows";
import type { BulkRow, RunRow } from "@/lib/automation/load";
import { formatCount, formatDateTime } from "@/lib/format";

// The run log's table (engine Task 14; Task 95l). Owners and admins tick runs (or every run on the page, in the header) and, once one is
// ticked, Retry, Skip this step or Remove them, each after one question that states the count; the result is announced and takes focus.
// Times read as people say them ("5 minutes ago"), with the full date and time as their tooltip. Everyone opens a run's timeline from
// its contact, and finds a contact's runs by name in a box that posts (the words typed never reach an address).

const OFFLINE = "Could not reach the server. Check your connection and try again.";
const runs = (n: number) => `${n} ${n === 1 ? "run" : "runs"}`;

// While the workflow is off, a retried or skipped run waits (paused) until it is switched on: the words say so instead of promising more.
const OFF = " The workflow is off: they wait until it is switched on.";
type Act = "retry" | "skip" | "remove";
const ACTS: Record<Act, { label: string; call: typeof retryRuns; title: (n: number) => string; body: string; done: (n: number, on: boolean) => string; left: string }> = {
  retry: {
    label: "Retry",
    call: retryRuns,
    title: (n) => `Retry ${runs(n)}?`,
    body: "Each run goes back to the step it stopped at. A step that ran, or a message that may have gone out, is never done twice: the run moves past it.",
    done: (n, on) => (on ? `${runs(n)} will try again.` : `${runs(n)} wait for the workflow to be switched on, then go on from the step they stopped at.`),
    left: "only failed or paused runs can be retried; a run paused because the workflow is off goes on once it is switched on; a run that reached 500 steps can only be removed",
  },
  skip: {
    label: "Skip this step",
    call: skipRuns,
    title: (n) => `Skip the current step of ${runs(n)}?`,
    body: "Each run moves on to its next step without doing this one.",
    done: (n, on) => (on ? `${runs(n)} will skip their step.` : `${runs(n)} wait for the workflow to be switched on, then go on to their next step.`),
    left: "only failed or paused runs can skip a step; a run paused because the workflow is off goes on once it is switched on; a run that reached 500 steps can only be removed",
  },
  remove: {
    label: "Remove",
    call: removeRuns,
    title: (n) => `Remove ${runs(n)} from this workflow?`,
    body: "They stop where they are and take no more steps. Their history stays in the log.",
    done: (n) => `${runs(n)} removed.`,
    left: "runs that already ended cannot be removed",
  },
};

// `link` is the run log's address with its filters; a run's timeline opens with run=<id> added.
const withRun = (link: string, id: number) => `${link}${link.includes("?") ? "&" : "?"}run=${id}#timeline`;

// `empty`: what shows when there is no run at all (the page says what to do first); "No runs match." otherwise.
// `subject`: what names a run, "Contact", or "Review" for a workflow for reviews (Task 31b carry, Task 33 review I3).
export function RunTable({
  rows, canManage, enabled, link, empty, subject = "Contact",
}: { rows: RunRow[]; canManage: boolean; enabled: boolean; link: string; empty?: ReactNode; subject?: "Contact" | "Review" }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const tickAll = useRef<HTMLInputElement | null>(null); // the tick for the whole page (focus comes back to it, review m3)
  const tableRef = useRef<HTMLTableElement>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [shownRows, setShownRows] = useState(rows);
  const [act, setAct] = useState<Act | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  // fresh rows after an action: the selection was of the old ones
  if (rows !== shownRows) {
    setShownRows(rows);
    setSelected(new Set());
  }
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  const all = rows.length > 0 && rows.every((row) => selected.has(row.id));
  const toggle = (id: number) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  async function confirm() {
    if (!act) return;
    const ids = [...selected];
    setBusy(true);
    setError(null);
    setNotice(""); // so the same sentence a second time is announced again and takes focus
    const result = await ACTS[act].call({ ids }).catch(() => ({ ok: false as const, error: OFFLINE }));
    setBusy(false);
    if (!result.ok) return setError(result.error);
    dialog.current?.close();
    const left = ids.length - result.data.count;
    setNotice(`${ACTS[act].done(result.data.count, enabled)}${left > 0 ? ` ${runs(left)} could not: ${ACTS[act].left}.` : ""}`);
    router.refresh();
  }

  const some = selected.size > 0 && !all;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {/* Task 95l: the bulk actions show once a run is ticked; their row is kept, so the table never moves under the pointer (review m4) */}
      {canManage && rows.length > 0 && selected.size === 0 && (
        <p className="meta flex min-h-12 items-center rounded-lg border border-dashed px-3 py-2">Tick runs to retry, skip or remove them.</p>
      )}
      {canManage && selected.size > 0 && (
        <div role="group" aria-label="Selected runs" className="flex min-h-12 flex-wrap items-center gap-2 rounded-lg border bg-surface-2 px-3 py-2">
          <span className="text-sm font-medium tabular-nums">{selected.size} selected</span>
          {(Object.keys(ACTS) as Act[]).map((key) => (
            <Button
              key={key}
              type="button"
              variant={key === "remove" ? "destructive" : "outline"}
              size="sm"
              disabled={busy}
              onClick={() => {
                setAct(key);
                setError(null);
                dialog.current?.showModal();
              }}
            >
              {ACTS[key].label}
            </Button>
          ))}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={() => {
              setSelected(new Set());
              // the button goes with the bar: focus goes to the tick for the whole page (on a phone, which hides it, the first run's) (m3)
              requestAnimationFrame(() => {
                const all = tickAll.current;
                (all?.offsetParent ? all : tableRef.current?.querySelector<HTMLInputElement>("tbody input[type=checkbox]"))?.focus();
              });
            }}
          >
            Clear the selection
          </Button>
        </div>
      )}
      <p ref={noticeRef} tabIndex={-1} role="status" aria-live="polite" className="min-h-5 text-sm font-medium outline-offset-2 empty:min-h-0">
        {notice}
      </p>
      {/* kept on the page when no row is left, so the result of an action stays announced */}
      {rows.length === 0 ? (
        (empty ?? <p className="meta">No runs match.</p>)
      ) : (
        /* relative: the screen-reader text in a cell stays inside the scrolling card; under 768 px each run stacks (globals.css .run-table)
           and the table keeps its roles (they are given, not left to the browser) */
        <div className="card relative overflow-x-auto">
          <table ref={tableRef} role="table" className="data-table run-table">
            <caption className="sr-only">Runs</caption>
            <thead role="rowgroup">
              <tr role="row">
                {canManage && (
                  <th role="columnheader" scope="col" className="run-pick">
                    <label className="flex size-6 items-center justify-center">
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={all}
                        ref={(el) => {
                          tickAll.current = el;
                          if (el) el.indeterminate = some;
                        }}
                        onChange={() => setSelected(all ? new Set() : new Set(rows.map((row) => row.id)))}
                      />
                      <span className="sr-only">Select all runs on this page</span>
                    </label>
                  </th>
                )}
                <th role="columnheader" scope="col">{subject}</th>
                <th role="columnheader" scope="col">Status</th>
                <th role="columnheader" scope="col">Why it started</th>
                <th role="columnheader" scope="col">Step now</th>
                <th role="columnheader" scope="col">Next step</th>
                <th role="columnheader" scope="col">Last update</th>
                <th role="columnheader" scope="col">Started</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {rows.map((row) => (
                <tr key={row.id} role="row">
                  {canManage && (
                    <td role="cell" className="run-pick">
                      <label className="flex size-6 items-center justify-center">
                        <input type="checkbox" className="size-4" checked={selected.has(row.id)} onChange={() => toggle(row.id)} />
                        <span className="sr-only">Select the run of {row.contact}</span>
                      </label>
                    </td>
                  )}
                  <th role="rowheader" scope="row" className="run-contact md:min-w-40 [overflow-wrap:anywhere]">
                    <AppLink href={withRun(link, row.id)}>{row.contact}</AppLink>
                    {row.test && (
                      <span className="ml-2 align-middle">
                        <StatusBadge status="Test" />
                      </span>
                    )}
                  </th>
                  <td role="cell" className="run-status md:min-w-40">{row.status}</td>
                  <td role="cell" className="run-reason md:min-w-48">{row.reason}</td>
                  <td role="cell" className="run-step md:min-w-48" data-none={row.step === "—" || undefined}>
                    {row.step}
                  </td>
                  <td role="cell" className="run-next whitespace-nowrap" data-none={row.nextAt === "—" || undefined}>
                    {row.nextFull ? <time title={row.nextFull}>{row.nextAt}</time> : row.nextAt}
                  </td>
                  <td role="cell" className="run-updated whitespace-nowrap">
                    <time title={row.updatedFull}>{row.updated}</time>
                  </td>
                  <td role="cell" className="run-started whitespace-nowrap">
                    <time title={row.startedFull}>{row.started}</time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canManage && (
        <ConfirmDialog dialogRef={dialog} title={act ? ACTS[act].title(selected.size) : ""} confirmLabel={act ? ACTS[act].label : ""} busy={busy} error={error} onConfirm={confirm}>
          <p>
            {act ? ACTS[act].body : ""}
            {act && act !== "remove" && !enabled ? OFF : ""}
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

// "Find a contact's runs": the box posts its words to findContactRuns; the runs found show below it.
export function FindRuns({ workflowId, labels, zone, link }: { workflowId: number; labels: Record<string, string>; zone: string; link: string }) {
  const [found, setFound] = useState<Awaited<ReturnType<typeof findContactRuns>> | null>(null);
  const [busy, setBusy] = useState(false);

  async function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = String(new FormData(event.currentTarget).get("find-contact") ?? "");
    setBusy(true);
    setFound(await findContactRuns({ workflow_id: workflowId, q }).catch(() => ({ ok: false as const, error: OFFLINE })));
    setBusy(false);
  }

  return (
    <section aria-labelledby="find-title" className="card flex min-w-0 flex-col gap-3 p-5">
      <h2 id="find-title" className="section-title">Find a contact&apos;s runs</h2>
      <form method="post" aria-labelledby="find-title" noValidate onSubmit={find} className="flex flex-wrap items-end gap-3">
        <div className="w-full max-w-sm">
          <TextField
            id="find-contact"
            label="Contact"
            hint="Part of a name, an email or a phone number."
            autoComplete="off"
            maxLength={200}
            error={found && !found.ok ? (found.fieldErrors?.q ?? null) : null}
          />
        </div>
        <Button type="submit" variant="outline" disabled={busy}>
          Find runs
        </Button>
      </form>
      <div aria-live="polite" className="min-w-0">
        {found && !found.ok && !found.fieldErrors?.q && <FormError id="find-error" message={found.error} />}
        {found?.ok && found.data.note && <p className="meta">{found.data.note}</p>}
        {found?.ok &&
          (found.data.runs.length === 0 ? (
            <p>No runs of this workflow for a contact like that.</p>
          ) : (
            <ul className="flex flex-col divide-y">
              {found.data.runs.map((run) => (
                <li key={run.id} className="flex flex-col gap-0.5 py-2 text-sm [overflow-wrap:anywhere]">
                  <AppLink href={withRun(link, run.id)} className="w-fit font-medium">
                    {run.contact_name}
                  </AppLink>
                  <span>
                    {run.status}
                    {run.node_id && labels[run.node_id] ? `, at ${labels[run.node_id]}` : ""}
                  </span>
                  <span className="meta">Started {formatDateTime(run.started_at, zone)}</span>
                </li>
              ))}
            </ul>
          ))}
      </div>
    </section>
  );
}

// "Bulk adds" (Task 77): each bulk add of this workflow, newest first, with its list, how many it started, skipped and still holds, when
// the next batch starts and where it stands. Owners and admins cancel the batches still waiting with one click and one confirmation; the
// result is announced and takes focus.
export function BulkAdds({ rows, canManage }: { rows: BulkRow[]; canManage: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const [chosen, setChosen] = useState<BulkRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);
  const contacts = (n: number) => `${formatCount(n)} ${n === 1 ? "contact" : "contacts"}`;

  function confirm() {
    if (!chosen || pending) return;
    setError(null);
    setNotice(""); // so the same sentence a second time is announced again and takes focus
    startTransition(async () => {
      const result = await cancelBulkAdd({ id: chosen.id }).catch(() => ({ ok: false as const, error: OFFLINE }));
      if (!result.ok) return setError(result.error);
      dialog.current?.close();
      setNotice(`${contacts(result.data.count)} will not be added.`);
      router.refresh();
    });
  }

  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="bulk-adds-title" className="flex min-w-0 flex-col gap-3">
      <h2 id="bulk-adds-title" className="section-title">
        Bulk adds
      </h2>
      <p className="meta">
        Skipped: already in this workflow, the workflow was turned off or no longer starts by hand, or the contact was deleted. Turning the
        workflow off stops the batches still waiting.
      </p>
      <p ref={noticeRef} tabIndex={-1} aria-live="polite" className="min-h-5 text-sm font-medium outline-offset-2">
        {notice}
      </p>
      {/* focusable: once nothing is left to cancel, the table has no control a keyboard could scroll it with */}
      <div tabIndex={0} className="card relative overflow-x-auto">
        <table className="data-table">
          <caption className="sr-only">Bulk adds</caption>
          <thead>
            <tr>
              <th scope="col">List</th>
              <th scope="col">Contacts</th>
              <th scope="col">Started</th>
              <th scope="col">Skipped</th>
              <th scope="col">Waiting</th>
              <th scope="col">Next batch</th>
              <th scope="col">Status</th>
              {canManage && (
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <th scope="row" className="min-w-48 font-normal [overflow-wrap:anywhere]">
                  {row.label}
                </th>
                <td className="tabular-nums">{formatCount(row.total)}</td>
                <td className="tabular-nums">{formatCount(row.started)}</td>
                <td className="tabular-nums">{formatCount(row.skipped)}</td>
                <td className="tabular-nums">{formatCount(row.waiting)}</td>
                <td className="whitespace-nowrap">{row.next}</td>
                <td className="min-w-48">{row.state}</td>
                {canManage && (
                  <td>
                    {row.canCancel && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() => {
                          setChosen(row);
                          setError(null);
                          dialog.current?.showModal();
                        }}
                      >
                        Cancel the rest<span className="sr-only"> of {row.label}</span>
                      </Button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canManage && (
        <ConfirmDialog dialogRef={dialog} title={chosen ? `Cancel the rest of ${chosen.label}?` : ""} confirmLabel="Yes, cancel the rest" busy={pending} error={error} onConfirm={confirm}>
          <p>{chosen ? `${contacts(chosen.waiting)} waiting for their batch will not be added. Runs already started go on.` : ""}</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
