"use client";

import { CircleAlert, CircleCheck, CirclePause, EllipsisVertical, LayoutTemplate, Search, Workflow } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { FormError, TextField } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Chip, chipClass } from "@/components/ui/chip";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuLinkItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TriggerIcon } from "@/components/workflow-icons";
import { deleteWorkflow, duplicateWorkflow, moveToFolder, restoreWorkflow, setWorkflowEnabled } from "@/lib/actions/workflows";
import type { ListParams } from "@/lib/automation/list-filter";
import type { WorkflowRow } from "@/lib/automation/load";
import type { ProblemLine } from "@/lib/automation/problems";
import { formatCount } from "@/lib/format";

// The Workflows list (engine Task 13; laid out again in Task 95b, direction §2.1): every workflow as one row with an icon for what starts it,
// its name, "When … · 6 steps", a status chip (On, Off or Draft), its runs, a setup chip ("2 to set up" opens the list of needs, or Ready),
// the switch (owners and admins; staff see the chip only) and a menu. Under 768 px a row stacks (globals.css, .wf-table). A new workflow
// starts on its own page (/workflows/new). Switching on asks once, because a live workflow sends real messages; a draft never published has
// no switch to press, and says so.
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

const runsHref = (clientId: number, id: number, status?: string) => `/clients/${clientId}/workflows/${id}/runs${status ? `?status=${status}` : ""}`;

// `focus`: the row that was acted on is gone or has moved, so focus goes to the sentence (fix round 1, M2: never lost to the page)
type Say = (text: string, error?: boolean, focus?: boolean) => void;

// `pausedReason`: the client's workflows are paused (Settings → Connections, Task 15; GHL row O16), and why.
// `problems`: every reason Agency HQ's "Workflow failing" counts for this client, each with where to act (EN61; problemLines).
// Task 78: `rows` are the ones the filters keep, `total` how many workflows the client has outside the trash, `deleted` the Deleted view,
// `folders` the client's folder names (the menu's choices) and `filters` the views, search and selects the page renders above the list.
// Task 95b: `more` is the sentence under the list that leads to the start page (how many ready-made workflows the client has not added).
export function WorkflowList({
  clientId, rows, canManage, pausedReason = null, problems = [], total = rows.length, deleted = false, folders = [], filters = null, more = null, empty = null,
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
  more?: string | null;
  empty?: ReactNode; // what a client with no workflow sees in place of the list (the start page, Task 95m)
}) {
  // one place where what happened is said (a refusal in red), kept while the rows below change
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const [notice, setNotice] = useState({ text: "", error: true, focus: 0 });
  const say: Say = (text, error = true, focus = false) => setNotice((current) => ({ text, error, focus: focus ? current.focus + 1 : current.focus }));
  useEffect(() => {
    if (notice.focus) noticeRef.current?.focus();
  }, [notice.focus]);
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {pausedReason !== null && (
        <section aria-label="Paused" className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-3.5 text-sm">
          <CirclePause aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
          <p className="[overflow-wrap:anywhere]">Workflows are paused for this client: {pausedReason}. Nothing runs until they are resumed.</p>
        </section>
      )}
      {problems.length > 0 && (
        <section aria-label="Workflow problems" className="flex items-start gap-3 rounded-lg border border-warning/30 bg-warning-soft px-4 py-3.5 text-sm">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
          <ul className="flex min-w-0 flex-col gap-1">
            {problems.map((line) => (
              <li key={line.key} className="[overflow-wrap:anywhere]">
                {line.text}
                {line.links.map((link, i) => (
                  <span key={link.href}>
                    {i > 0 && ", "}
                    <AppLink href={link.href} className="font-medium">{link.text}</AppLink>
                  </span>
                ))}
                {line.then}
              </li>
            ))}
          </ul>
        </section>
      )}
      {filters}
      <div className="flex flex-col gap-2">
        <p ref={noticeRef} tabIndex={-1} aria-live="polite" className={`text-sm [overflow-wrap:anywhere] ${notice.error ? "text-destructive" : ""}`}>
          {notice.text}
        </p>
        {deleted ? (
          <DeletedTable rows={rows} canManage={canManage} say={say} />
        ) : total === 0 && empty ? (
          empty
        ) : total === 0 ? (
          <EmptyState icon={Workflow} title="Nothing runs on its own yet. Pick what should.">
            Start from a ready-made workflow, or build your own from what starts it. Press New workflow.
          </EmptyState>
        ) : rows.length === 0 ? (
          <p className="meta">No workflows match. Change the search or the filters above.</p>
        ) : (
          <WorkflowTable clientId={clientId} rows={rows} canManage={canManage} folders={folders} say={say} />
        )}
      </div>
      {more && !deleted && total > 0 && (
        <section aria-labelledby="more-title" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-lg border border-dashed border-flow-line bg-card px-5 py-4">
          <div className="min-w-0">
            <h2 id="more-title" className="font-semibold">Need another one?</h2>
            <p className="meta">{more}</p>
          </div>
          <Link href={`/clients/${clientId}/workflows/new`} className={buttonVariants({ variant: "outline" })}>
            <LayoutTemplate aria-hidden="true" />
            Browse ready-made workflows
          </Link>
        </section>
      )}
    </div>
  );
}

// The views (All, On, Off, Drafts, Needs attention, Deleted, each with how many it opens), a search that applies as you type and the folder
// and trigger selects that apply on change. All of it lives in the address (names, statuses, folder names and trigger kinds only, never
// contact data, Task 78), so a bookmark is a saved view. Without script the form still works: Enter sends it.
export function ListFilters({
  base, filters, views, folders, triggers,
}: {
  base: string;
  filters: ListParams;
  views: { status?: ListParams["status"]; words: string; count: number | null }[];
  folders: string[];
  triggers: { kind: string; label: string }[];
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const href = (next: ListParams) => {
    const search = new URLSearchParams();
    for (const key of ["q", "status", "folder", "trigger"] as const) {
      const value = next[key];
      if (value) search.set(key, value);
    }
    return search.size ? `${base}?${search}` : base;
  };
  const apply = (wait: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const form = formRef.current;
      if (!form) return;
      const data = new FormData(form);
      const read = (key: string) => String(data.get(key) ?? "").trim() || undefined;
      router.replace(href({ q: read("q"), status: filters.status, folder: read("folder"), trigger: read("trigger") }), { scroll: false });
    }, wait);
  };
  const select = "h-9 min-w-0 flex-1 rounded-md border border-input bg-card px-2 text-sm md:flex-none";
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <nav aria-label="Workflow views" className="max-w-full min-w-0 overflow-x-auto">
          <ul className="flex gap-5 border-b">
            {views.map(({ status, words, count }) => (
              <li key={words} className="shrink-0">
                <Link
                  href={href({ ...filters, status })}
                  aria-current={filters.status === status ? "page" : undefined}
                  className="tab-link -mb-px gap-1.5 text-sm font-medium whitespace-nowrap"
                >
                  {words}
                  {count !== null && " "}
                  {count !== null && <span className="text-xs font-normal text-muted-foreground tabular-nums">{formatCount(count)}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <form
          ref={formRef}
          role="search"
          aria-label="Find workflows"
          action={base}
          method="get"
          className="flex w-full min-w-0 flex-wrap gap-2 md:w-auto"
          onSubmit={(event) => {
            event.preventDefault();
            apply(0);
          }}
        >
          {filters.status && <input type="hidden" name="status" value={filters.status} />}
          <div className="relative min-w-0 basis-full md:w-64 md:basis-auto">
            <label htmlFor="q" className="sr-only">Search workflows</label>
            <Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
            <input
              id="q"
              name="q"
              type="search"
              autoComplete="off"
              maxLength={80}
              placeholder="Search workflows"
              defaultValue={filters.q ?? ""}
              onChange={() => apply(300)}
              className="h-9 w-full rounded-md border border-input bg-card pr-3 pl-8 text-sm placeholder:text-muted-foreground"
            />
          </div>
          {folders.length > 0 && (
            <>
              <label htmlFor="folder" className="sr-only">Folder</label>
              <select id="folder" name="folder" defaultValue={filters.folder ?? ""} onChange={() => apply(0)} className={select}>
                <option value="">All folders</option>
                {folders.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </>
          )}
          <label htmlFor="trigger" className="sr-only">Trigger</label>
          <select id="trigger" name="trigger" defaultValue={filters.trigger ?? ""} onChange={() => apply(0)} className={select}>
            <option value="">Any trigger</option>
            {triggers.map(({ kind, label }) => <option key={kind} value={kind}>{label}</option>)}
          </select>
        </form>
      </div>
      {filters.status === "attention" && <p className="meta">Needs attention: failed runs, or something it needs while on.</p>}
    </div>
  );
}

// The rows by folder: "No folder" first, then the folders by name.
function byFolder(rows: WorkflowRow[]) {
  const groups = new Map<string | null, WorkflowRow[]>([[null, []]]);
  for (const name of [...new Set(rows.flatMap((row) => (row.folder === null ? [] : [row.folder])))].sort((a, b) => a.localeCompare(b, "en"))) groups.set(name, []);
  for (const row of rows) groups.get(row.folder)!.push(row);
  return [...groups].filter(([, list]) => list.length > 0);
}

// The status in words: On, Off (published, switched off) or Draft (never published), and the version under it.
function StatusCell({ row, on }: { row: WorkflowRow; on: boolean }) {
  return (
    <div className="flex flex-col items-start gap-1">
      {row.version === null ? (
        <Chip tone="info" dot>Draft</Chip>
      ) : on ? (
        <Chip tone="success" dot>On</Chip>
      ) : (
        <Chip tone="neutral" dot>Off</Chip>
      )}
      <span className="meta whitespace-nowrap">{row.version === null ? "Not published" : `Version ${row.version}`}</span>
      {row.unpublished && <span className="meta font-medium whitespace-nowrap text-foreground">Changes not published</span>}
    </div>
  );
}

// What it needs before it can do everything it says: "Ready" (with the notes that stop nothing), or "2 to set up", which opens the list.
function SetupCell({ row, draftNoteId }: { row: WorkflowRow; draftNoteId: string }) {
  return (
    <div className="flex flex-col items-start gap-1">
      {row.needs.length === 0 ? (
        <span className="inline-flex h-6 items-center gap-1 text-[0.8125rem] font-medium text-success">
          <CircleCheck aria-hidden="true" className="size-3.5" />
          Ready
        </span>
      ) : (
        <Popover>
          <PopoverTrigger className={`${chipClass("warning")} cursor-pointer hover:brightness-95`}>
            <CircleAlert aria-hidden="true" />
            {formatCount(row.needs.length)} to set up<span className="sr-only"> for {row.name}</span>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] p-4">
            <p className="font-medium [overflow-wrap:anywhere]">What {row.name} still needs</p>
            <ul aria-label={`What ${row.name} still needs`} className="flex list-disc flex-col gap-1 pl-4 [overflow-wrap:anywhere]">
              {row.needs.map((need) => <li key={need}>{need}</li>)}
            </ul>
          </PopoverContent>
        </Popover>
      )}
      {row.needs.length === 0 && row.hints.map((hint) => <span key={hint} className="meta">{hint}</span>)}
      {row.version === null && <span id={draftNoteId} className="meta">Publish to switch it on</span>}
    </div>
  );
}

function RunsCell({ clientId, row }: { clientId: number; row: WorkflowRow }) {
  const now = [row.active > 0 && `${formatCount(row.active)} active`, row.waiting > 0 && `${formatCount(row.waiting)} waiting`].filter(Boolean).join(" · ");
  if (!row.lastRun && !now && !row.failed) return <span className="text-muted-foreground">Not run yet</span>;
  return (
    <div className="flex flex-col">
      {(now || row.failed > 0) && (
        <span>
          {now}
          {now && row.failed > 0 && " · "}
          {row.failed > 0 && (
            <AppLink href={runsHref(clientId, row.id, "failed")} className="font-medium text-destructive">
              {formatCount(row.failed)} failed<span className="sr-only"> runs of {row.name}</span>
            </AppLink>
          )}
        </span>
      )}
      <span className="meta">{row.lastRun ? `Last run ${row.lastRun}` : "Not run yet"}</span>
    </div>
  );
}

// The table's roles are explicit: under 768 px its rows become a grid, and some browsers drop table roles when display changes (95-1 M6).
// Owners and admins switch a workflow off at once and on after one question. A refusal says why, in the question for on and above the table
// for off. They also copy one ("Duplicate", Task 18): the copy is off and unpublished, in the same folder, and opens. Every member files a
// workflow in a folder from its menu; owners and admins delete one that is off from there too. After a refusal, focus is back on that row's
// menu button; after a move or a delete (the row moves or goes), on the sentence that says so.
function WorkflowTable({ clientId, rows, canManage, folders, say }: { clientId: number; rows: WorkflowRow[]; canManage: boolean; folders: string[]; say: Say }) {
  const router = useRouter();
  const ids = useId();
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
  const columns = canManage ? 6 : 5;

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
    focusMenu(row);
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

  const rowOf = (row: WorkflowRow) => {
    const draftNoteId = `${ids}-draft-${row.id}`;
    return (
      <tr key={row.id} role="row">
        <th scope="row" role="rowheader" className="wf-main min-w-0">
          <div className="flex min-w-0 items-center gap-3">
            <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
              <TriggerIcon kind={row.kinds[0]} className="size-[1.125rem]" />
            </span>
            <div className="flex min-w-0 flex-col">
              <Link href={`/clients/${clientId}/workflows/${row.id}`} className="w-fit rounded-sm text-[0.9375rem] leading-5 font-semibold underline-offset-4 hover:underline [overflow-wrap:anywhere]">
                {row.name}
              </Link>
              <span className="meta [overflow-wrap:anywhere]">
                {row.starts} · {row.steps === 1 ? "1 step" : `${formatCount(row.steps)} steps`}
              </span>
            </div>
          </div>
        </th>
        <td role="cell" className="wf-status">
          <StatusCell row={row} on={isOn(row)} />
        </td>
        <td role="cell" className="wf-runs">
          <RunsCell clientId={clientId} row={row} />
        </td>
        <td role="cell" className="wf-setup">
          <SetupCell row={row} draftNoteId={draftNoteId} />
        </td>
        {canManage && (
          <td role="cell" className="wf-switch">
            <Switch
              name={row.name}
              on={isOn(row)}
              busy={busy || row.version === null}
              word={false}
              describedBy={row.version === null ? draftNoteId : undefined}
              onClick={() => {
                if (isOn(row)) return void turn(row, false);
                setAsking(row);
                setError(null);
                dialog.current?.showModal();
              }}
            />
          </td>
        )}
        <td role="cell" className="wf-menu">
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
              <DropdownMenuGroup>
                <DropdownMenuLinkItem render={<Link href={runsHref(clientId, row.id)} />}>Run log</DropdownMenuLinkItem>
                {canManage && (
                  <DropdownMenuItem disabled={busy} onClick={() => void copy(row)}>
                    Duplicate
                  </DropdownMenuItem>
                )}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel>Move to folder</DropdownMenuLabel>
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
              </DropdownMenuGroup>
              {canManage && !isOn(row) && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" disabled={busy} onClick={() => ask(deleteDialog, row)}>
                    Delete
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </td>
      </tr>
    );
  };

  return (
    <>
      {/* relative: the screen-reader text in a cell stays inside the card instead of widening the page */}
      <div className="card relative overflow-x-auto max-md:overflow-x-visible">
        <table role="table" className="data-table wf-table">
          <caption className="sr-only">Workflows</caption>
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">Workflow</th>
              <th scope="col" role="columnheader">Status</th>
              <th scope="col" role="columnheader">Runs</th>
              <th scope="col" role="columnheader">Setup</th>
              {canManage && <th scope="col" role="columnheader">On or off</th>}
              <th scope="col" role="columnheader">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          {byFolder(rows).map(([folder, list]) => (
            <tbody key={folder ?? ""} role="rowgroup">
              {grouped && (
                <tr role="row" className="wf-group">
                  <th scope="rowgroup" role="rowheader" colSpan={columns} className="bg-muted/50 text-left font-semibold [overflow-wrap:anywhere]">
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

// A 24 px switch: its name says the state in words ("Speed to lead is off"), and "On" or "Off" stands beside it unless the row says it
// already (`word`: false, the list's status chip). `describedBy`: why it cannot be pressed (a draft never published).
export function Switch({
  name, on, busy, onClick, word = true, describedBy,
}: {
  name: string;
  on: boolean;
  busy: boolean;
  onClick: () => void;
  word?: boolean;
  describedBy?: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`${name} is ${on ? "on" : "off"}`}
        aria-describedby={describedBy}
        disabled={busy}
        onClick={onClick}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent transition-colors disabled:opacity-50 ${on ? "bg-primary" : "bg-input"}`}
      >
        <span aria-hidden="true" className={`size-5 rounded-full bg-card shadow-xs transition-transform ${on ? "translate-x-5" : "translate-x-0"}`} />
      </button>
      {word && <span aria-hidden="true" className="text-sm">{on ? "On" : "Off"}</span>}
    </div>
  );
}
