"use client";

import { ChevronRight, CircleAlert, CircleCheck, CirclePause, EllipsisVertical, Folder, FolderInput, FolderOpen, LayoutTemplate, Search, Workflow } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ComponentProps, type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Chip, chipClass } from "@/components/ui/chip";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLinkItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  FolderMenu, FolderNameDialog, type FolderPlace, FolderSelect, FolderTreeNav, MoveDialog, placeWords, type Target, unreachable, useSelectCommit,
  WORKFLOWS_DRAG,
} from "@/components/workflow-folders";
import { TriggerIcon } from "@/components/workflow-icons";
import { deleteFolder, deleteWorkflow, duplicateWorkflow, moveFolder, moveToFolder, restoreWorkflow, setWorkflowEnabled } from "@/lib/actions/workflows";
import {
  buildFolderTree, canAddFolder, canMoveFolder, type FolderRecord, type FolderTree, deletedWords, deleteWords, folderPath, folderSummary,
} from "@/lib/automation/folders";
import { type ListParams, listHref } from "@/lib/automation/list-filter";
import type { WorkflowRow } from "@/lib/automation/load";
import type { ProblemLine } from "@/lib/automation/problems";
import { formatCount } from "@/lib/format";

// The Workflows list (engine Task 13; laid out again in Task 95b, direction §2.1): every workflow as one row with an icon for what starts it,
// its name, "When … · 6 steps", a status chip (On, Off or Draft), its runs, a setup chip ("2 to set up" opens the list of needs, or Ready),
// the switch (owners and admins; staff see the chip only) and a menu. Under 768 px a row stacks (globals.css, .wf-table). A new workflow
// starts on its own page (/workflows/new). Switching on asks once, because a live workflow sends real messages; a draft never published has
// no switch to press, and says so.
// Task 78: owners and admins delete a workflow that is off after one question; the Deleted view lists the trash with Restore.
// Task 97: folders beside the list (workflow-folders.tsx); the list shows the folder chosen, and every member moves workflows into folders.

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
// a workflow's name inside a sentence, so the sentence still reads when the name is words too ("Moved “Speed to lead” to Leads.", C63)
const quoted = (name: string) => `“${name}”`;

// `pausedReason`: the client's workflows are paused (Settings → Connections, Task 15; GHL row O16), and why.
// `problems`: every reason Agency HQ's "Workflow failing" counts for this client, each with where to act (EN61; problemLines).
// Task 78: `rows` are the ones the filters keep, `total` how many workflows the client has outside the trash, `deleted` the Deleted view
// and `filters` the views, search and selects the page renders above the list.
// Task 95b: `more` is the sentence under the list that leads to the start page (how many ready-made workflows the client has not added).
// Task 97: `folders` the client's folders, how many workflows each holds (outside the trash), where the list is, and its address (null
// while the start page stands in for the list).
export type ListFolders = { records: FolderRecord[]; counts: [number | null, number][]; place: FolderPlace; base: string; params: ListParams };

export function WorkflowList({
  clientId, rows, canManage, pausedReason = null, problems = [], total = rows.length, deleted = false, folders = null, filters = null, more = null, empty = null,
}: {
  clientId: number;
  rows: WorkflowRow[];
  canManage: boolean;
  pausedReason?: string | null;
  problems?: ProblemLine[];
  total?: number;
  deleted?: boolean;
  folders?: ListFolders | null;
  filters?: ReactNode;
  more?: string | null;
  empty?: ReactNode; // what a client with no workflow sees in place of the list (the start page, Task 95m)
}) {
  const router = useRouter();
  // one place where what happened is said (a refusal in red), kept while the rows below change
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const [notice, setNotice] = useState({ text: "", error: true, focus: 0 });
  const say: Say = (text, error = true, focus = false) => setNotice((current) => ({ text, error, focus: focus ? current.focus + 1 : current.focus }));
  useEffect(() => {
    if (notice.focus) noticeRef.current?.focus();
  }, [notice.focus]);

  // ---- folders (Task 97)
  const records = folders?.records;
  const counts = folders?.counts;
  const tree = useMemo(() => buildFolderTree(records ?? [], new Map(counts ?? [])), [records, counts]);
  const place: FolderPlace = folders?.place ?? { kind: "all" };
  const node = place.kind === "folder" ? tree.byId.get(place.id) : undefined;
  const hrefOf = (to: FolderPlace) =>
    folders ? listHref(folders.base, { ...folders.params, folder: to.kind === "all" ? undefined : to.kind === "none" ? "none" : String(to.id), sub: undefined }) : "";
  const countOf = (key: number | null) => counts?.find(([id]) => id === key)?.[1] ?? 0;
  const allCount = (counts ?? []).reduce((sum, [, n]) => sum + n, 0);
  const nameDialog = useRef<HTMLDialogElement>(null);
  const moveDialog = useRef<HTMLDialogElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null); // what a folder dialog gives focus back to when it closes without a change
  const settled = useRef(false);
  const [busy, setBusy] = useState(false);
  const [nameMode, setNameMode] = useState<ComponentProps<typeof FolderNameDialog>["mode"]>(null);
  const [moving, setMoving] = useState<ComponentProps<typeof MoveDialog>["subject"]>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const open = (ref: RefObject<HTMLDialogElement | null>) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    settled.current = false;
    ref.current?.showModal();
  };
  const closed = () => {
    if (settled.current) settled.current = false;
    else if (opener.current?.isConnected) opener.current.focus();
  };
  const finish = (ref: RefObject<HTMLDialogElement | null>) => {
    settled.current = true;
    ref.current?.close();
  };
  const where = (target: Target) => (target === null ? null : placeWords(tree, target));
  const nameOf = (id: number) => rows.find((row) => row.id === id)?.name;

  // Workflows into a folder (null: out of any): from the dialog, a drop or a row. Says what moved; focus goes to that sentence, since the
  // rows may leave this folder. The refusal comes back to the dialog that asked, or is said here after a drop. `done` closes the dialog
  // first, so its own focus return does not take focus from the sentence.
  async function moveWorkflows(ids: number[], target: Target, done?: () => void): Promise<string | null> {
    setBusy(true);
    say("");
    const result = await moveToFolder({ client_id: clientId, ids, folder_id: target }).catch(unreachable);
    setBusy(false);
    if (!result.ok) return result.error;
    const one = ids.length === 1 ? nameOf(ids[0]!) : undefined;
    const what = one === undefined ? `${formatCount(result.data.count)} ${result.data.count === 1 ? "workflow" : "workflows"}` : quoted(one);
    const to = where(target);
    const left = ids.length - result.data.count;
    done?.();
    say(
      `${to === null ? `Took ${what} out of ${one || result.data.count === 1 ? "its folder" : "their folders"}.` : `Moved ${what} to ${to}.`}${left > 0 ? ` ${formatCount(left)} could not be moved: they were deleted or are not yours to edit.` : ""}`,
      false,
      true,
    );
    router.refresh();
    return null;
  }

  async function moveFolderTo(id: number, target: Target, done?: () => void): Promise<string | null> {
    const moved = tree.byId.get(id);
    if (!moved) return null;
    setBusy(true);
    say("");
    const result = await moveFolder({ client_id: clientId, id, parent_id: target }).catch(unreachable);
    setBusy(false);
    if (!result.ok) return result.error;
    done?.();
    say(target === null ? `Moved the folder ${moved.name} to the top.` : `Moved the folder ${moved.name} into ${where(target)}.`, false, true);
    router.refresh();
    return null;
  }

  const openMove = (ids: number[], title: string, from: Target | undefined) => {
    setMoving({ kind: "workflows", ids, title, from });
    open(moveDialog);
  };
  // owners and admins manage folders (the folder's menu and the tree's New folder)
  const manage = !!folders && canManage;
  function newFolder() {
    setNameMode({ kind: "new", parent: node && canAddFolder(tree, node.id) ? node.id : null });
    open(nameDialog);
  }
  function renameHere() {
    if (!node) return;
    setNameMode({ kind: "rename", node });
    open(nameDialog);
  }
  function moveHere() {
    if (!node) return;
    setMoving({ kind: "folder", node, canGo: (target) => canMoveFolder(tree, node, target) });
    open(moveDialog);
  }
  function deleteHere() {
    setDeleteError(null);
    open(deleteDialog);
  }

  const list = (
    <div className="flex min-w-0 flex-col gap-2">
      <p ref={noticeRef} tabIndex={-1} aria-live="polite" className={`text-sm [overflow-wrap:anywhere] ${notice.error ? "text-destructive" : ""}`}>
        {notice.text}
      </p>
      {deleted ? (
        <DeletedTable rows={rows} canManage={canManage} say={say} />
      ) : total === 0 && empty ? (
        empty
      ) : total === 0 ? (
        // no workflow at all, wherever the list is (C70: never "Every workflow is in a folder." then)
        <EmptyState icon={Workflow} title="Nothing runs on its own yet. Pick what should.">
          Start from a ready-made workflow, or build your own from what starts it. Press New workflow.
        </EmptyState>
      ) : rows.length === 0 && folders && place.kind !== "all" && !folders.params.q && !folders.params.status && !folders.params.trigger ? (
        <EmptyState icon={FolderOpen} title={node ? `Nothing in ${node.name} yet.` : "Every workflow is in a folder."}>
          {node ? "Tick workflows in another folder and press Move to…, or drag them onto this folder." : "Workflows you take out of their folders show here."}
        </EmptyState>
      ) : rows.length === 0 ? (
        <p className="meta">No workflows match. Change the search or the filters above.</p>
      ) : (
        <WorkflowTable
          clientId={clientId}
          rows={rows}
          canManage={canManage}
          say={say}
          tree={tree}
          place={place}
          busy={busy}
          onMove={openMove}
        />
      )}
    </div>
  );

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
      {folders ? (
        <div className="grid min-w-0 items-start gap-7 xl:grid-cols-[15rem_minmax(0,1fr)]">
          <FolderTreeNav
            tree={tree}
            place={place}
            all={allCount}
            none={countOf(null)}
            hrefOf={hrefOf}
            canManage={canManage}
            busy={busy}
            onDropWorkflows={(ids, target) =>
              void moveWorkflows(ids, target).then((refused) => {
                if (refused) say(`Nothing was moved: ${refused}`);
              })
            }
            onDropFolder={(id, target) =>
              void moveFolderTo(id, target).then((refused) => {
                if (refused) say(`The folder was not moved: ${refused}`);
              })
            }
            onNewFolder={newFolder}
          />
          <section aria-labelledby="folder-here" className="flex min-w-0 flex-col gap-4">
            <div className="flex items-end gap-2 xl:hidden">
              <FolderSelect tree={tree} place={place} all={allCount} none={countOf(null)} hrefOf={hrefOf} />
              {manage && <FolderMenu place={place} tree={tree} busy={busy} label="icon" onNew={newFolder} onRename={renameHere} onMove={moveHere} onDelete={deleteHere} />}
            </div>
            <div className="flex flex-col gap-1">
              {place.kind !== "all" && (
                <nav aria-label="Folder path">
                  <ol className="flex flex-wrap items-center gap-1 text-[0.8125rem] text-muted-foreground">
                    <li>
                      <Link href={hrefOf({ kind: "all" })} className="underline decoration-border underline-offset-4 hover:text-foreground hover:decoration-current">
                        Workflows
                      </Link>
                    </li>
                    {(node ? folderPath(tree, node.id) : []).map((step) => (
                      <li key={step.id} className="flex items-center gap-1">
                        <ChevronRight aria-hidden="true" className="size-3.5" />
                        {step.id === node?.id ? (
                          <span aria-current="page" className="font-medium text-foreground [overflow-wrap:anywhere]">{step.name}</span>
                        ) : (
                          <Link href={hrefOf({ kind: "folder", id: step.id })} className="underline decoration-border underline-offset-4 [overflow-wrap:anywhere] hover:text-foreground hover:decoration-current">
                            {step.name}
                          </Link>
                        )}
                      </li>
                    ))}
                    {place.kind === "none" && (
                      <li className="flex items-center gap-1">
                        <ChevronRight aria-hidden="true" className="size-3.5" />
                        <span aria-current="page" className="font-medium text-foreground">Not in a folder</span>
                      </li>
                    )}
                  </ol>
                </nav>
              )}
              <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
                <div className="min-w-0">
                  <h2 id="folder-here" className="font-heading text-[1.375rem] leading-7 font-medium [overflow-wrap:anywhere]">
                    {node ? node.name : place.kind === "none" ? "Not in a folder" : "All workflows"}
                  </h2>
                  <p className="meta">
                    {node
                      ? folderSummary(node)
                      : `${formatCount(place.kind === "none" ? countOf(null) : allCount)} ${(place.kind === "none" ? countOf(null) : allCount) === 1 ? "workflow" : "workflows"}`}
                  </p>
                </div>
                {manage && (
                  <div className="max-xl:hidden">
                    <FolderMenu place={place} tree={tree} busy={busy} label="words" onNew={newFolder} onRename={renameHere} onMove={moveHere} onDelete={deleteHere} />
                  </div>
                )}
              </div>
            </div>
            {filters}
            {list}
          </section>
        </div>
      ) : (
        <>
          {filters}
          {list}
        </>
      )}
      {more && !deleted && total > 0 && (
        <section aria-labelledby="more-title" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-lg border border-dashed border-flow-line bg-card px-5 py-4">
          <div className="min-w-0">
            <h2 id="more-title" className="font-semibold">Need another one?</h2>
            <p className="meta">{more}</p>
          </div>
          <Link href={`/clients/${clientId}/workflows/new${place.kind === "folder" ? `?folder=${place.id}` : ""}`} className={buttonVariants({ variant: "outline" })}>
            <LayoutTemplate aria-hidden="true" />
            Browse ready-made workflows
          </Link>
        </section>
      )}
      {folders && (
        <>
          <MoveDialog
            dialogRef={moveDialog}
            clientId={clientId}
            tree={tree}
            subject={moving}
            canManage={canManage}
            onClose={closed}
            onMove={async (target) => {
              if (!moving) return null;
              const done = () => finish(moveDialog);
              return moving.kind === "workflows" ? moveWorkflows(moving.ids, target, done) : moveFolderTo(moving.node.id, target, done);
            }}
          />
          {canManage && (
            <FolderNameDialog
              dialogRef={nameDialog}
              clientId={clientId}
              tree={tree}
              mode={nameMode}
              onClose={closed}
              onDone={(words, id) => {
                finish(nameDialog);
                say(words, false, true);
                // a new folder opens; a renamed one stays open
                if (nameMode?.kind === "new") router.push(hrefOf({ kind: "folder", id }));
                else router.refresh();
              }}
            />
          )}
          {canManage && node && (
            <ConfirmDialog
              dialogRef={deleteDialog}
              title={`Delete the folder ${node.name}?`}
              confirmLabel={node.total > 0 || node.children.length > 0 ? "Move them up and delete the folder" : "Delete folder"}
              busy={busy}
              error={deleteError}
              onClose={closed}
              onConfirm={async () => {
                setBusy(true);
                setDeleteError(null);
                const result = await deleteFolder({ id: node.id }).catch(unreachable);
                setBusy(false);
                if (!result.ok) return setDeleteError(result.error);
                finish(deleteDialog);
                const up: FolderPlace = node.parent_id === null ? { kind: "all" } : { kind: "folder", id: node.parent_id };
                say(deletedWords(tree, node), false, true); // what it held and where that went (C69)
                router.push(hrefOf(up));
              }}
            >
              {/* what goes where, said apart: its own workflows, then its subfolders with what is in them (fix round 1, I1) */}
              <div className="flex flex-col gap-2">
                {deleteWords(tree, node).map((sentence) => (
                  <p key={sentence} className="[overflow-wrap:anywhere]">{sentence}</p>
                ))}
              </div>
            </ConfirmDialog>
          )}
        </>
      )}
    </div>
  );
}

// The views (All, On, Off, Drafts, Needs attention, Deleted, each with how many it opens), a search that applies as you type and the folder
// and trigger selects that apply on change. All of it lives in the address (names, statuses, folder names and trigger kinds only, never
// contact data, Task 78), so a bookmark is a saved view. Without script the form still works: Enter sends it.
// Task 97: inside a folder the search says so, and "Include subfolders" (on by default) shows its subfolders' workflows too.
export function ListFilters({
  base, filters, views, triggers, folder = null,
}: {
  base: string;
  filters: ListParams;
  views: { status?: ListParams["status"]; words: string; count: number | null }[];
  triggers: { kind: string; label: string }[];
  folder?: { name: string; subfolders: boolean } | null;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const href = (next: ListParams) => listHref(base, next);
  const apply = (wait: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const form = formRef.current;
      if (!form) return;
      const data = new FormData(form);
      const read = (key: string) => String(data.get(key) ?? "").trim() || undefined;
      const sub = form.elements.namedItem("sub");
      router.replace(href({ q: read("q"), status: filters.status, folder: filters.folder, trigger: read("trigger"), sub: sub instanceof HTMLInputElement && !sub.checked ? false : undefined }), {
        scroll: false,
      });
    }, wait);
  };
  const select = "h-9 min-w-0 flex-1 rounded-md border border-input bg-card px-2 text-sm md:flex-none";
  const triggerCommit = useSelectCommit(() => apply(0)); // C66: a key's choice applies on Enter or on leaving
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
          {filters.folder && <input type="hidden" name="folder" value={filters.folder} />}
          <div className="relative min-w-0 basis-full md:w-64 md:basis-auto">
            <label htmlFor="q" className="sr-only">Search workflows</label>
            <Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
            <input
              id="q"
              name="q"
              type="search"
              autoComplete="off"
              maxLength={80}
              placeholder={folder ? `Search in ${folder.name}` : "Search workflows"}
              defaultValue={filters.q ?? ""}
              onChange={() => apply(300)}
              className="h-9 w-full rounded-md border border-input bg-card pr-3 pl-8 text-sm placeholder:text-muted-foreground"
            />
          </div>
          <label htmlFor="trigger" className="sr-only">Trigger</label>
          <select id="trigger" name="trigger" defaultValue={filters.trigger ?? ""} {...triggerCommit} className={select}>
            <option value="">Any trigger</option>
            {triggers.map(({ kind, label }) => <option key={kind} value={kind}>{label}</option>)}
          </select>
          {folder?.subfolders && (
            <label className="flex h-9 basis-full items-center gap-2 text-[0.8125rem] md:basis-auto">
              <input type="checkbox" name="sub" value="1" defaultChecked={filters.sub !== false} onChange={() => apply(0)} className="size-4 accent-primary" />
              Include subfolders
            </label>
          )}
        </form>
      </div>
      {filters.status === "attention" && <p className="meta">Needs attention: failed runs, or something it needs while on.</p>}
    </div>
  );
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
  if (!row.lastRun && !now && !row.failed) return <span className="whitespace-nowrap text-muted-foreground">Not run yet</span>;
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
// for off. They also copy one ("Duplicate", Task 18): the copy is off and unpublished, in the same folder, and opens. Owners and admins
// delete one that is off from its menu. After a refusal, focus is back on that row's menu button; after a delete (the row goes), on the
// sentence that says so.
// Task 97: every member ticks workflows (or every row shown, in the header) and moves them with "Move to…" in the bar that shows once one
// is ticked (its row is kept, so the table never moves under the pointer, as the run log's), or one from its menu. On a wide screen a row,
// or the ticked set it belongs to, drags onto a folder in the tree. A row in a subfolder of the one shown (or in any folder, under All
// workflows) says which.
function WorkflowTable({
  clientId, rows, canManage, say, tree, place, busy: moving, onMove,
}: {
  clientId: number;
  rows: WorkflowRow[];
  canManage: boolean;
  say: Say;
  tree: FolderTree;
  place: FolderPlace;
  busy: boolean;
  onMove: (ids: number[], title: string, from: Target | undefined) => void;
}) {
  const router = useRouter();
  const ids = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const menus = useRef(new Map<number, HTMLElement>());
  const tickAll = useRef<HTMLInputElement | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const settled = useRef(false); // a dialog closes after its action went through: focus goes to the sentence, not back to the menu
  const [asking, setAsking] = useState<WorkflowRow | null>(null);
  const [target, setTarget] = useState<WorkflowRow | null>(null); // the row a Delete question is about
  // a switch the server has not confirmed yet, shown until fresh rows arrive: new rows always win (Task 13 carry)
  const [switched, setSwitched] = useState<Record<number, boolean>>({});
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [shownRows, setShownRows] = useState(rows);
  if (rows !== shownRows) {
    setShownRows(rows);
    setSwitched({});
    // fresh rows: ticks of rows that are still here stay (a move elsewhere takes them away)
    setSelected((current) => new Set(rows.filter((row) => current.has(row.id)).map((row) => row.id)));
  }
  const [busyHere, setBusy] = useState(false);
  const busy = busyHere || moving;
  const [error, setError] = useState<string | null>(null);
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
  const inUse = (row: WorkflowRow) => row.active + row.failed; // what Delete ends (EN78): live runs that are not paused
  const all = rows.length > 0 && rows.every((row) => selected.has(row.id));
  const some = selected.size > 0 && !all;
  const toggle = (id: number) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  // the folder they all share (the dialog marks it "Now here"); undefined when they are in different ones
  const sharedFolder = (list: WorkflowRow[]): Target | undefined => (list.every((row) => row.folderId === list[0]?.folderId) ? (list[0]?.folderId ?? null) : undefined);
  const moveSelected = () => {
    const list = rows.filter((row) => selected.has(row.id));
    onMove(list.map((row) => row.id), list.length === 1 ? list[0]!.name : `${formatCount(list.length)} workflows`, sharedFolder(list));
  };
  // where a row is when it is not right in the folder shown: its own folder's name
  const shownFolder = place.kind === "folder" ? place.id : null;
  const elsewhere = (row: WorkflowRow) => (row.folderId !== null && row.folderId !== shownFolder ? tree.byId.get(row.folderId)?.name : undefined);

  async function turn(row: WorkflowRow, enabled: boolean) {
    setBusy(true);
    setError(null);
    say("");
    const result = await setWorkflowEnabled({ id: row.id, enabled }).catch(unreachable);
    setBusy(false);
    if (!result.ok) {
      if (enabled) setError(result.error);
      else say(`${quoted(row.name)} is still on: ${result.error}`);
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
    say(`${quoted(row.name)} was not copied: ${result.error}`);
    focusMenu(row);
  }

  async function remove(row: WorkflowRow) {
    setBusy(true);
    say("");
    const result = await deleteWorkflow({ id: row.id }).catch(unreachable);
    setBusy(false);
    if (!result.ok) {
      deleteDialog.current?.close(); // focus goes back to the row's menu button (afterDialog)
      return say(`${quoted(row.name)} was not deleted: ${result.error}`);
    }
    closeSettled(deleteDialog);
    say(`Deleted ${quoted(row.name)}. You can restore it from Deleted for 90 days.`, false, true);
    router.refresh();
  }

  function ask(ref: RefObject<HTMLDialogElement | null>, row: WorkflowRow) {
    setTarget(row);
    ref.current?.showModal();
  }

  const rowOf = (row: WorkflowRow) => {
    const draftNoteId = `${ids}-draft-${row.id}`;
    const inside = elsewhere(row);
    return (
      <tr
        key={row.id}
        role="row"
        data-ticked={selected.has(row.id) ? "" : undefined}
        // a shortcut for a mouse: the row, or every ticked row when it is one of them, drags onto a folder in the tree (Move to… does the same)
        draggable={!busy}
        onDragStart={(event) => {
          if ((event.target as HTMLElement).closest?.("button, input, [role=switch]")) return event.preventDefault();
          const moved = selected.has(row.id) ? rows.filter((r) => selected.has(r.id)).map((r) => r.id) : [row.id];
          event.dataTransfer.setData(WORKFLOWS_DRAG, JSON.stringify(moved));
          event.dataTransfer.setData("text/plain", moved.length === 1 ? row.name : `${moved.length} workflows`);
          event.dataTransfer.effectAllowed = "move";
        }}
      >
        <td role="cell" className="wf-pick">
          <label className="flex size-6 items-center justify-center">
            <input type="checkbox" className="size-4 accent-primary" checked={selected.has(row.id)} onChange={() => toggle(row.id)} />
            <span className="sr-only">Select {row.name}</span>
          </label>
        </td>
        <th scope="row" role="rowheader" className="wf-main min-w-0">
          <div className="flex min-w-0 items-center gap-3">
            <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
              <TriggerIcon kind={row.kinds[0]} className="size-[1.125rem]" />
            </span>
            <div className="flex min-w-0 flex-col">
              <Link href={`/clients/${clientId}/workflows/${row.id}`} draggable={false} className="w-fit rounded-sm text-[0.9375rem] leading-5 font-semibold underline-offset-4 hover:underline [overflow-wrap:anywhere]">
                {row.name}
              </Link>
              <span className="meta [overflow-wrap:anywhere]">
                {row.starts} · {row.steps === 1 ? "1 step" : `${formatCount(row.steps)} steps`}
              </span>
              {inside && (
                <span className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  <Folder aria-hidden="true" className="size-3.5 shrink-0" />
                  In {inside}
                </span>
              )}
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
              busy={busy}
              locked={row.version === null}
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
                <DropdownMenuItem disabled={busy} onClick={() => onMove([row.id], row.name, row.folderId)}>
                  Move to…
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
      {/* the bar shows once a workflow is ticked; its row is kept, so the table never moves under the pointer (as the run log's) */}
      {selected.size === 0 ? (
        <p className="meta flex min-h-12 items-center rounded-lg border border-dashed px-3 py-2">
          <span className="xl:hidden">Tick workflows to move them to a folder.</span>
          <span className="max-xl:hidden">Tick workflows to move them, or drag them onto a folder.</span>
        </p>
      ) : (
        <div role="group" aria-label="Selected workflows" className="flex min-h-12 flex-wrap items-center gap-2 rounded-lg border bg-surface-2 px-3 py-2">
          <span className="text-sm font-medium whitespace-nowrap tabular-nums">{formatCount(selected.size)} selected</span>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={moveSelected}>
            <FolderInput aria-hidden="true" />
            Move to…
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={() => {
              setSelected(new Set());
              // the button goes with the bar: focus goes to the tick for every row (on a phone, which hides it, the first row's)
              requestAnimationFrame(() => {
                const every = tickAll.current;
                (every?.offsetParent ? every : tableRef.current?.querySelector<HTMLInputElement>("tbody input[type=checkbox]"))?.focus();
              });
            }}
          >
            Clear the selection
          </Button>
        </div>
      )}
      {/* relative: the screen-reader text in a cell stays inside the card instead of widening the page */}
      <div className="card relative overflow-x-auto max-md:overflow-x-visible">
        <table ref={tableRef} role="table" className="data-table wf-table">
          <caption className="sr-only">Workflows</caption>
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader" className="wf-pick">
                <label className="flex size-6 items-center justify-center">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={all}
                    ref={(el) => {
                      tickAll.current = el;
                      if (el) el.indeterminate = some;
                    }}
                    onChange={() => setSelected(all ? new Set() : new Set(rows.map((row) => row.id)))}
                  />
                  <span className="sr-only">Select every workflow shown</span>
                </label>
              </th>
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
          <tbody role="rowgroup">{rows.map(rowOf)}</tbody>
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
    </>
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
    if (!result.ok) return say(`${quoted(row.name)} was not restored: ${result.error}`);
    say(`Restored ${quoted(row.name)}. It is off.`, false, true);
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
// `busy` (something is on its way) keeps it in the Tab order and keeps focus on it, so after a refusal focus is still there (C104);
// `locked` (it cannot be pressed at all, a draft never published) takes it out.
export function Switch({
  name, on, busy, locked = false, onClick, word = true, describedBy,
}: {
  name: string;
  on: boolean;
  busy: boolean;
  locked?: boolean;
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
        aria-disabled={busy || undefined}
        disabled={locked}
        onClick={busy ? undefined : onClick}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent transition-colors disabled:opacity-50 aria-disabled:opacity-50 ${on ? "bg-primary" : "bg-input"}`}
      >
        <span aria-hidden="true" className={`size-5 rounded-full bg-card shadow-xs transition-transform ${on ? "translate-x-5" : "translate-x-0"}`} />
      </button>
      {word && <span aria-hidden="true" className="text-sm">{on ? "On" : "Off"}</span>}
    </div>
  );
}
