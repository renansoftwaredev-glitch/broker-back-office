"use client";

import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { CirclePause, Copy, EllipsisVertical, TriangleAlert, Workflow } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { FormError, TextField } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useSubmit } from "@/components/use-submit";
import { createWorkflow, deleteWorkflow, duplicateWorkflow, moveToFolder, restoreWorkflow, setWorkflowEnabled } from "@/lib/actions/workflows";
import type { WorkflowRow } from "@/lib/automation/load";
import type { ProblemLine } from "@/lib/automation/problems";
import { formatCount } from "@/lib/format";

// The Workflows list (engine Task 13): a new workflow from a template (the gallery, Task 80) or blank by name, then every workflow with its
// switch (owners and admins; staff see On or Off in words), version, run counts and what it still needs. Switching on asks once, because a
// live workflow sends real messages.
// Task 78: the rows sit under their folder's heading ("No folder" first); each row's menu moves it to a folder (whoever may edit it) and,
// for owners and admins on a workflow that is off, deletes it after one question. The Deleted view lists the trash with Restore.

const UNREACHABLE = "Could not reach the server. Check your connection and try again.";
const unreachable = () => ({ ok: false as const, error: UNREACHABLE });

// A modal <dialog> that asks before something that matters: it traps focus, closes on Escape and hands focus back to what opened it
// (or, with `onClose`, to where the caller says).
export function ConfirmDialog({
  dialogRef, title, children, confirmLabel, busy, error, onConfirm, onClose,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose?: () => void;
}) {
  const titleId = useId();
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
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

// `focus`: the row that was acted on is gone or has moved, so focus goes to the sentence (fix round 1, M2: never lost to the page)
type Say = (text: string, error?: boolean, focus?: boolean) => void;

// `pausedReason`: the client's workflows are paused (Settings → Connections, Task 15; GHL row O16), and why.
// `problems`: every reason Agency HQ's "Workflow failing" counts for this client, each with where to act (EN61; problemLines).
// Task 78: `rows` are the ones the filters keep, `total` how many workflows the client has outside the trash, `deleted` the Deleted view,
// `folders` the client's folder names (the menu's choices) and `filters` the search, selects and views the page renders above the list.
export function WorkflowList({
  clientId, rows, canManage, pausedReason = null, problems = [], total = rows.length, deleted = false, folders = [], filters = null,
}: {
  clientId: number;
  rows: WorkflowRow[];
  canManage: boolean;
  pausedReason?: string | null;
  problems?: ProblemLine[];
  total?: number;
  deleted?: boolean;
  folders?: string[];
  filters?: ReactNode;
}) {
  // one place where what happened is said (a refusal in red), kept while the rows below change
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const [notice, setNotice] = useState({ text: "", error: true, focus: 0 });
  const say: Say = (text, error = true, focus = false) => setNotice((current) => ({ text, error, focus: focus ? current.focus + 1 : current.focus }));
  useEffect(() => {
    if (notice.focus) noticeRef.current?.focus();
  }, [notice.focus]);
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
      {filters}
      <div className="flex flex-col gap-2">
        <p ref={noticeRef} tabIndex={-1} aria-live="polite" className={`min-h-5 text-sm [overflow-wrap:anywhere] ${notice.error ? "text-destructive" : ""}`}>
          {notice.text}
        </p>
        {deleted ? (
          <DeletedTable rows={rows} canManage={canManage} say={say} />
        ) : total === 0 ? (
          <EmptyState icon={Workflow} title="No workflows yet">
            Browse templates above, or name one and press Create workflow.
          </EmptyState>
        ) : rows.length === 0 ? (
          <p className="meta">No workflows match. Change the search or the filters above.</p>
        ) : (
          <WorkflowTable clientId={clientId} rows={rows} canManage={canManage} folders={folders} say={say} />
        )}
      </div>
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

  // Two starts, as GoHighLevel's landing page offers: a ready-made template from the gallery (Task 80), or a blank workflow by name.
  return (
    <form ref={formRef} method="post" aria-labelledby={titleId} onSubmit={onSubmit} noValidate className="card flex flex-col gap-4 p-5">
      <h2 id={titleId} className="section-title">New workflow</h2>
      <div className="grid min-w-0 gap-x-8 gap-y-6 md:grid-cols-2">
        <div className="flex min-w-0 flex-col items-start gap-2">
          <h3 className="font-medium">Start from a template</h3>
          <p className="meta">Ready-made workflows from every pack. One is added switched off, as a draft, for you to review.</p>
          <Link href={`/clients/${clientId}/workflows/templates`} className={buttonVariants({ variant: "outline" })}>
            Browse templates
          </Link>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="font-medium">Start blank</h3>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-full max-w-sm">
              <TextField id="workflow-name" label="Name" autoComplete="off" maxLength={120} error={fieldErrors.name} />
            </div>
            <Button type="submit" disabled={busy}>Create workflow</Button>
          </div>
          <FormError id={`${titleId}-error`} message={error && !fieldErrors.name ? error : null} />
        </div>
      </div>
    </form>
  );
}

// The rows by folder: "No folder" first, then the folders by name.
function byFolder(rows: WorkflowRow[]) {
  const groups = new Map<string | null, WorkflowRow[]>([[null, []]]);
  for (const name of [...new Set(rows.flatMap((row) => (row.folder === null ? [] : [row.folder])))].sort((a, b) => a.localeCompare(b, "en"))) groups.set(name, []);
  for (const row of rows) groups.get(row.folder)!.push(row);
  return [...groups].filter(([, list]) => list.length > 0);
}

// Owners and admins switch a workflow off at once and on after one question. A refusal (WF003: never published) says why, in the
// question for on and above the table for off. They also copy one ("Duplicate", Task 18): the copy is off and unpublished, in the same
// folder, and opens. Every member files a workflow in a folder from its menu; owners and admins delete one that is off from there too. After
// a refusal, focus is back on that row's menu button; after a move or a delete (the row moves or goes), on the sentence that says so.
function WorkflowTable({ clientId, rows, canManage, folders, say }: { clientId: number; rows: WorkflowRow[]; canManage: boolean; folders: string[]; say: Say }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const folderDialog = useRef<HTMLDialogElement>(null);
  const menus = useRef(new Map<number, HTMLElement>());
  const settled = useRef(false); // a dialog closes after its action went through: focus goes to the sentence, not back to the menu
  const [asking, setAsking] = useState<WorkflowRow | null>(null);
  const [target, setTarget] = useState<WorkflowRow | null>(null); // the row a Delete or New folder question is about
  // a switch the server has not confirmed yet, shown until fresh rows arrive: new rows always win (Task 13 carry)
  const [switched, setSwitched] = useState<Record<number, boolean>>({});
  const [shownRows, setShownRows] = useState(rows);
  if (rows !== shownRows) {
    setShownRows(rows);
    setSwitched({});
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const isOn = (row: WorkflowRow) => switched[row.id] ?? row.enabled;
  const focusMenu = (row: WorkflowRow | null) => row && menus.current.get(row.id)?.focus();
  // a dialog's close: back to the row's menu button (Cancel, Escape, a refusal), unless its action went through
  const afterDialog = () => {
    if (settled.current) settled.current = false;
    else focusMenu(target);
  };
  const closeSettled = (ref: RefObject<HTMLDialogElement | null>) => {
    if (!ref.current?.open) return;
    settled.current = true;
    ref.current.close();
  };
  const grouped = rows.some((row) => row.folder !== null);
  const inUse = (row: WorkflowRow) => row.active + row.failed; // what Delete ends (EN78): live runs that are not paused

  async function turn(row: WorkflowRow, enabled: boolean) {
    setBusy(true);
    setError(null);
    say("");
    const result = await setWorkflowEnabled({ id: row.id, enabled }).catch(unreachable);
    setBusy(false);
    if (!result.ok) {
      if (enabled) setError(result.error);
      else say(`${row.name} is still on: ${result.error}`);
      return false;
    }
    setSwitched((current) => ({ ...current, [row.id]: enabled }));
    router.refresh();
    return true;
  }

  async function copy(row: WorkflowRow) {
    setBusy(true);
    say("");
    const result = await duplicateWorkflow({ id: row.id }).catch(unreachable);
    if (result.ok) return router.push(`/clients/${clientId}/workflows/${result.data.id}`); // leaving: the table stays busy
    setBusy(false);
    say(`${row.name} was not copied: ${result.error}`);
  }

  async function move(row: WorkflowRow, folder: string | null) {
    setBusy(true);
    setFolderError(null);
    say("");
    const result = await moveToFolder({ id: row.id, folder }).catch(unreachable);
    setBusy(false);
    if (!result.ok && "fieldErrors" in result && result.fieldErrors?.folder) return setFolderError(result.fieldErrors.folder); // a name to fix
    if (!result.ok) {
      folderDialog.current?.close();
      say(`${row.name} was not moved: ${result.error}`);
      return focusMenu(row);
    }
    closeSettled(folderDialog);
    say(folder === null ? `Took ${row.name} out of its folder.` : `Moved ${row.name} to ${folder}.`, false, true);
    router.refresh();
  }

  async function remove(row: WorkflowRow) {
    setBusy(true);
    say("");
    const result = await deleteWorkflow({ id: row.id }).catch(unreachable);
    setBusy(false);
    if (!result.ok) {
      deleteDialog.current?.close(); // focus goes back to the row's menu button (afterDialog)
      return say(`${row.name} was not deleted: ${result.error}`);
    }
    closeSettled(deleteDialog);
    say(`Deleted ${row.name}. You can restore it from Deleted for 90 days.`, false, true);
    router.refresh();
  }

  function ask(ref: RefObject<HTMLDialogElement | null>, row: WorkflowRow) {
    setTarget(row);
    setFolderError(null);
    ref.current?.showModal();
  }

  const rowOf = (row: WorkflowRow) => (
    <tr key={row.id}>
      <th scope="row" className="min-w-48">
        <AppLink href={`/clients/${clientId}/workflows/${row.id}`} className="font-medium [overflow-wrap:anywhere]">{row.name}</AppLink>
        {row.triggers.length > 0 && <p className="meta [overflow-wrap:anywhere]">{row.triggers.join(" or ")}</p>}
        {row.unpublished && <p className="meta font-medium">Has unpublished changes</p>}
      </th>
      <td>
        <div className="flex items-center gap-2">
          {canManage ? (
            <>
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
            </>
          ) : isOn(row) ? (
            "On"
          ) : (
            "Off"
          )}
          <DropdownMenu>
            <DropdownMenuTrigger
              ref={(el: HTMLElement | null) => {
                if (el) menus.current.set(row.id, el);
                else menus.current.delete(row.id);
              }}
              aria-label={`Actions for ${row.name}`}
              title={`Actions for ${row.name}`}
              className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
            >
              <EllipsisVertical aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60 max-w-(--available-width)">
              {/* Base UI's own group, label and separator, with the classes the shared wrappers had (refactor 1735a67 dropped those from ui/dropdown-menu) */}
              <MenuPrimitive.Group>
                <MenuPrimitive.GroupLabel className="px-1.5 py-1 text-xs font-medium text-muted-foreground">Move to folder</MenuPrimitive.GroupLabel>
                {folders.filter((folder) => folder !== row.folder).map((folder) => (
                  <DropdownMenuItem key={folder} disabled={busy} className="[overflow-wrap:anywhere]" onClick={() => void move(row, folder)}>
                    {folder}
                  </DropdownMenuItem>
                ))}
                {row.folder !== null && (
                  <DropdownMenuItem disabled={busy} onClick={() => void move(row, null)}>
                    No folder
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem disabled={busy} onClick={() => ask(folderDialog, row)}>
                  New folder…
                </DropdownMenuItem>
              </MenuPrimitive.Group>
              {canManage && !isOn(row) && (
                <>
                  <MenuPrimitive.Separator className="-mx-1 my-1 h-px bg-border" />
                  <DropdownMenuItem variant="destructive" disabled={busy} onClick={() => ask(deleteDialog, row)}>
                    Delete
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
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
  );

  return (
    <>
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
          {byFolder(rows).map(([folder, list]) => (
            <tbody key={folder ?? ""}>
              {grouped && (
                <tr>
                  <th scope="rowgroup" colSpan={8} className="bg-muted/50 text-left font-semibold [overflow-wrap:anywhere]">
                    {folder ?? "No folder"}
                  </th>
                </tr>
              )}
              {list.map(rowOf)}
            </tbody>
          ))}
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
      {canManage && (
        <ConfirmDialog
          dialogRef={deleteDialog}
          title={`Delete ${target?.name ?? ""}?`}
          confirmLabel="Delete"
          busy={busy}
          error={null}
          onClose={afterDialog}
          onConfirm={() => target && void remove(target)}
        >
          <p>
            You can restore it for 90 days.
            {target && inUse(target) > 0 && ` ${formatCount(inUse(target))} ${inUse(target) === 1 ? "contact" : "contacts"} still in it will be removed.`}
          </p>
        </ConfirmDialog>
      )}
      <NewFolderDialog dialogRef={folderDialog} row={target} busy={busy} error={folderError} onClose={afterDialog} onMove={(row, name) => void move(row, name)} />
    </>
  );
}

// "New folder" from a row's menu: its name, then Move. One level of folders, 1 to 60 characters.
function NewFolderDialog({
  dialogRef, row, busy, error, onClose, onMove,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  row: WorkflowRow | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onMove: (row: WorkflowRow, name: string) => void;
}) {
  const titleId = useId();
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
    >
      <form
        key={row?.id ?? 0}
        method="post"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (row) onMove(row, String(new FormData(event.currentTarget).get("folder-name") ?? ""));
        }}
      >
        <h2 id={titleId} className="section-title [overflow-wrap:anywhere]">Move {row?.name ?? ""} to a new folder</h2>
        <div className="mt-3">
          <TextField id="folder-name" label="Folder name" autoComplete="off" error={error} />
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialogRef.current?.close()}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>Move</Button>
        </div>
      </form>
    </dialog>
  );
}

// The trash: each workflow with when it was deleted and when it goes for good; owners and admins bring one back, off, with one click.
// Restore keeps focus while it works (focusableWhenDisabled), so after a refusal focus is still on it; after a restore the row goes, and
// focus moves to the sentence that says so.
function DeletedTable({ rows, canManage, say }: { rows: WorkflowRow[]; canManage: boolean; say: Say }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (rows.length === 0) return <p className="meta">Nothing is in Deleted. A deleted workflow waits here for 90 days, then goes for good.</p>;

  async function restore(row: WorkflowRow) {
    setBusy(true);
    say("");
    const result = await restoreWorkflow({ id: row.id }).catch(unreachable);
    setBusy(false);
    if (!result.ok) return say(`${row.name} was not restored: ${result.error}`);
    say(`Restored ${row.name}. It is off.`, false, true);
    router.refresh();
  }

  return (
    <div className="card relative overflow-x-auto">
      <table className="data-table">
        <caption className="sr-only">Deleted workflows</caption>
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">In the trash</th>
            {canManage && (
              <th scope="col">
                <span className="sr-only">Restore</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <th scope="row" className="min-w-48 font-medium [overflow-wrap:anywhere]">{row.name}</th>
              <td className="min-w-56">{row.deleted}</td>
              {canManage && (
                <td>
                  <Button type="button" variant="outline" size="sm" focusableWhenDisabled disabled={busy} onClick={() => void restore(row)}>
                    Restore<span className="sr-only"> {row.name}</span>
                  </Button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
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
