"use client";

import { ChevronDown, ChevronRight, EllipsisVertical, Folder, FolderInput, FolderOpen, FolderPlus, Inbox, Layers } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type DragEvent, type KeyboardEvent, type RefObject, useId, useRef, useState } from "react";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { createFolder, renameFolder } from "@/lib/actions/workflows";
import { buildFolderTree, canAddFolder, type FolderNode, type FolderRecord, type FolderTree, flattenTree, folderPath, pathWords } from "@/lib/automation/folders";
import { formatCount } from "@/lib/format";

// Workflow folders on the list (Task 97, ruling EN206; mock-workflow-folders.html): a folder tree beside the list on wide screens (tree and
// treeitem roles, arrow keys as a file tree), a "Folder" select at the top on narrower ones, breadcrumbs and the current folder's name above
// the list, and the dialogs that make, rename and move folders and move workflows. Dragging a workflow (or a ticked set) or a folder onto a
// folder in the tree is a shortcut only: "Move to…" does the same by keyboard and touch (WCAG 2.5.7).

const UNREACHABLE = "Could not reach the server. Check your connection and try again.";
export const unreachable = () => ({ ok: false as const, error: UNREACHABLE });

/** Where the list is: every workflow, the ones in no folder, or one folder. */
export type FolderPlace = { kind: "all" } | { kind: "none" } | { kind: "folder"; id: number };
/** What a drop or a "Move to…" puts things into: a folder, or none (workflows: no folder; folders: the top). */
export type Target = number | null;

// What a drag carries: workflow ids, or one folder id
export const WORKFLOWS_DRAG = "application/x-trifecta-workflows";
const FOLDER_DRAG = "application/x-trifecta-folder";
const dragging = (event: DragEvent, type: string) => event.dataTransfer.types.includes(type);

const dialogClass = "m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)] max-sm:mb-0 max-sm:max-w-none max-sm:rounded-b-none";

/** A folder's name with its parents', for a select or a sentence: "Leads › Facebook ads". */
export const placeWords = (tree: FolderTree, id: number) => pathWords(folderPath(tree, id));

// ---------------------------------------------------------------- the tree

type Item = { key: string; place: FolderPlace; node?: FolderNode; level: number; parent?: string };

/** The folder tree beside the list. Each item is a link (Enter opens it); ↑ ↓ move, → opens or goes in, ← closes or goes up, Home and End.
 *  One item takes Tab (roving tabindex), the current one at first. Owners and admins drag folders; everyone drags workflows onto them. */
export function FolderTreeNav({
  tree, place, all, none, hrefOf, canManage, busy, onDropWorkflows, onDropFolder, onNewFolder,
}: {
  tree: FolderTree;
  place: FolderPlace;
  all: number;
  none: number;
  hrefOf: (place: FolderPlace) => string;
  canManage: boolean;
  busy: boolean;
  onDropWorkflows: (ids: number[], target: Target) => void;
  onDropFolder: (id: number, target: Target) => void;
  onNewFolder: () => void;
}) {
  const titleId = useId();
  const [closed, setClosed] = useState<Set<number>>(new Set());
  const [over, setOver] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLAnchorElement>());
  const keyOf = (p: FolderPlace) => (p.kind === "folder" ? `f${p.id}` : p.kind);
  const items: Item[] = [{ key: "all", place: { kind: "all" }, level: 1 }, { key: "none", place: { kind: "none" }, level: 1 }];
  const visit = (nodes: FolderNode[], parent?: string) => {
    for (const node of nodes) {
      const key = `f${node.id}`;
      items.push({ key, place: { kind: "folder", id: node.id }, node, level: node.depth, parent });
      if (!closed.has(node.id)) visit(node.children, key);
    }
  };
  visit(tree.roots);
  const here = keyOf(place);
  const [focusKey, setFocusKey] = useState(here);
  // the one Tab stop: the item last focused, else the current one, else its nearest open parent (a closed parent hides it), else the first
  const shown = (key: string) => items.some((item) => item.key === key);
  const nearest = () => {
    for (let node = place.kind === "folder" ? tree.byId.get(place.id) : undefined; node; node = node.parent_id === null ? undefined : tree.byId.get(node.parent_id)) {
      if (shown(`f${node.id}`)) return `f${node.id}`;
    }
    return items[0]!.key;
  };
  const tabKey = shown(focusKey) ? focusKey : shown(here) ? here : nearest();
  const toggle = (id: number, open?: boolean) =>
    setClosed((current) => {
      const next = new Set(current);
      if (open ?? next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const go = (key: string | undefined) => {
    if (!key) return;
    setFocusKey(key);
    refs.current.get(key)?.focus();
  };

  function onKeyDown(event: KeyboardEvent, item: Item, index: number) {
    const node = item.node;
    const open = node && node.children.length > 0 && !closed.has(node.id);
    const keys: Record<string, () => void> = {
      ArrowDown: () => go(items[index + 1]?.key),
      ArrowUp: () => go(items[index - 1]?.key),
      Home: () => go(items[0]?.key),
      End: () => go(items.at(-1)?.key),
      ArrowRight: () => {
        if (!node || node.children.length === 0) return;
        if (open) go(items[index + 1]?.key);
        else toggle(node.id, true);
      },
      ArrowLeft: () => {
        if (open && node) toggle(node.id, false);
        else go(item.parent);
      },
    };
    const act = keys[event.key];
    if (!act) return;
    event.preventDefault();
    act();
  }

  // a drop target: the folders, "Not in a folder" for workflows, and "All workflows" for a folder going to the top
  const dropProps = (item: Item) => {
    const target: Target = item.place.kind === "folder" ? item.place.id : null;
    const takes = (event: DragEvent) =>
      (dragging(event, WORKFLOWS_DRAG) && item.place.kind !== "all") || (canManage && dragging(event, FOLDER_DRAG) && item.place.kind !== "none");
    return {
      onDragOver: (event: DragEvent) => {
        if (busy || !takes(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(item.key);
      },
      onDragLeave: () => setOver((current) => (current === item.key ? null : current)),
      onDrop: (event: DragEvent) => {
        setOver(null);
        if (busy || !takes(event)) return;
        event.preventDefault();
        if (dragging(event, WORKFLOWS_DRAG)) {
          const ids = (JSON.parse(event.dataTransfer.getData(WORKFLOWS_DRAG) || "[]") as unknown[]).filter((id): id is number => Number.isSafeInteger(id));
          if (ids.length) onDropWorkflows(ids, target);
        } else {
          const id = Number(event.dataTransfer.getData(FOLDER_DRAG));
          if (Number.isSafeInteger(id) && id !== target) onDropFolder(id, target);
        }
      },
    };
  };

  const row = (item: Item, index: number, children?: FolderNode[]) => {
    const node = item.node;
    const current = item.key === here;
    const hasKids = !!node && node.children.length > 0;
    const isOpen = hasKids && !closed.has(node.id);
    const Icon = item.place.kind === "all" ? Layers : item.place.kind === "none" ? Inbox : current ? FolderOpen : Folder;
    const name = node ? node.name : item.place.kind === "all" ? "All workflows" : "Not in a folder";
    const count = node ? node.total : item.place.kind === "all" ? all : none;
    return (
      <li key={item.key} role="none">
        <Link
          ref={(el) => {
            if (el) refs.current.set(item.key, el);
            else refs.current.delete(item.key);
          }}
          href={hrefOf(item.place)}
          role="treeitem"
          aria-level={item.level}
          aria-expanded={hasKids ? isOpen : undefined}
          // the subfolders' group belongs to this item (it is the link's sibling, inside a presentational <li>)
          aria-owns={isOpen && children ? `${titleId}-g${item.key}` : undefined}
          aria-current={current ? "page" : undefined}
          tabIndex={item.key === tabKey ? 0 : -1}
          draggable={canManage && !!node}
          onDragStart={(event) => {
            if (!node) return;
            event.dataTransfer.setData(FOLDER_DRAG, String(node.id));
            event.dataTransfer.effectAllowed = "move";
          }}
          onFocus={() => setFocusKey(item.key)}
          onKeyDown={(event) => onKeyDown(event, item, index)}
          data-drop={over === item.key ? "" : undefined}
          className="folder-item"
          style={{ paddingLeft: `${item.level - 1}rem` }}
          {...dropProps(item)}
        >
          {/* a 24 px target (C62, WCAG 2.5.8); the row's padding gave way, so the chevron sits where it did */}
          <span
            aria-hidden="true"
            className="flex size-6 shrink-0 items-center justify-center text-muted-foreground"
            onClick={(event) => {
              if (!hasKids) return;
              event.preventDefault(); // the chevron opens and closes; the name opens the folder
              toggle(node.id);
            }}
          >
            {hasKids && (isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />)}
          </span>
          <Icon aria-hidden="true" className="folder-icon size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{name}</span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {formatCount(count)}
            <span className="sr-only"> {count === 1 ? "workflow" : "workflows"}</span>
          </span>
        </Link>
        {isOpen && children && (
          <ul id={`${titleId}-g${item.key}`} role="group" className="flex flex-col gap-0.5 pt-0.5">
            {children.map((child) => {
              const at = items.findIndex((i) => i.key === `f${child.id}`);
              return row(items[at]!, at, child.children);
            })}
          </ul>
        )}
      </li>
    );
  };

  return (
    <aside aria-labelledby={titleId} className="sticky top-20 hidden max-h-[calc(100dvh-6rem)] flex-col gap-1 overflow-y-auto xl:flex">
      <div className="flex h-8 items-center justify-between pr-1 pl-2">
        <h2 id={titleId} className="text-xs font-semibold tracking-[0.05em] text-muted-foreground uppercase">
          Folders
        </h2>
        {canManage && (
          <Button type="button" variant="ghost" size="icon-sm" aria-label="New folder" title="New folder" disabled={busy} onClick={onNewFolder}>
            <FolderPlus aria-hidden="true" />
          </Button>
        )}
      </div>
      <ul role="tree" aria-labelledby={titleId} className="flex flex-col gap-0.5">
        {row(items[0]!, 0)}
        {row(items[1]!, 1)}
        {tree.roots.length > 0 && <li role="none" className="mx-2 my-1.5 h-px bg-border" />}
        {tree.roots.map((root) => {
          const at = items.findIndex((i) => i.key === `f${root.id}`);
          return row(items[at]!, at, root.children);
        })}
      </ul>
    </aside>
  );
}

// ---------------------------------------------------------------- a select that goes somewhere

// C66: on Windows Chrome an arrow key on a closed select sends a change at once, so a select that loads a page on change loaded one on every
// press. A pick with the pointer (or a phone's own picker) goes at once; a change made by a key waits for Enter or for focus to leave.
// A change counts as made by a key only in the same task as the key (fix round 1, M2): on macOS an arrow opens the menu instead, and the
// pick made in it, later, goes at once.
const CHOOSING_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);
type CommitState = { keyed: boolean; waiting: boolean }; // keyed: the change came from a key; waiting: a change by key not yet gone to
type Picked = { currentTarget: HTMLSelectElement };

/** The select's handlers (exported for their test; the page uses useSelectCommit). */
export function selectCommitHandlers(state: CommitState, commit: (select: HTMLSelectElement) => void) {
  const go = (select: HTMLSelectElement) => {
    state.keyed = false;
    state.waiting = false;
    commit(select);
  };
  return {
    onKeyDown: (event: Picked & Pick<KeyboardEvent<HTMLSelectElement>, "key" | "altKey" | "preventDefault">) => {
      if (event.key === "Enter" && state.waiting) {
        event.preventDefault();
        go(event.currentTarget);
      } else if (!event.altKey && (CHOOSING_KEYS.has(event.key) || (event.key.length === 1 && event.key !== " "))) {
        state.keyed = true; // arrows, type-ahead: the change they make comes in this same task
        setTimeout(() => {
          state.keyed = false;
        });
      }
    },
    onChange: (event: Picked) => {
      if (state.keyed) state.waiting = true;
      else go(event.currentTarget);
    },
    onBlur: (event: Picked) => {
      if (state.waiting) go(event.currentTarget);
    },
  };
}

export function useSelectCommit(commit: (select: HTMLSelectElement) => void) {
  const [state] = useState<CommitState>(() => ({ keyed: false, waiting: false }));
  return selectCommitHandlers(state, commit);
}

// ---------------------------------------------------------------- the phone's "Folder" select

/** Under 1280 px: one select of every place, by path, with counts. It opens the place it names (C66: a key's choice on Enter or on leaving). */
export function FolderSelect({ tree, place, all, none, hrefOf }: { tree: FolderTree; place: FolderPlace; all: number; none: number; hrefOf: (place: FolderPlace) => string }) {
  const router = useRouter();
  const value = place.kind === "folder" ? String(place.id) : place.kind;
  // what it shows: the place, or a choice made by key that has not been gone to yet (a new place shows itself)
  const [shown, setShown] = useState({ place: value, choice: value });
  if (shown.place !== value) setShown({ place: value, choice: value });
  const commit = useSelectCommit((select) => {
    const next = select.value;
    if (next !== value) router.push(hrefOf(next === "all" || next === "none" ? { kind: next } : { kind: "folder", id: Number(next) }));
  });
  return (
    <div className="min-w-0 flex-1">
      <SelectField
        id="folder-place"
        label="Folder"
        value={shown.choice}
        {...commit}
        onChange={(event) => {
          setShown({ place: value, choice: event.target.value });
          commit.onChange(event);
        }}
      >
        <option value="all">All workflows ({formatCount(all)})</option>
        <option value="none">Not in a folder ({formatCount(none)})</option>
        {flattenTree(tree.roots).map((node) => (
          <option key={node.id} value={node.id}>
            {placeWords(tree, node.id)} ({formatCount(node.total)})
          </option>
        ))}
      </SelectField>
    </div>
  );
}

// ---------------------------------------------------------------- the folder's own menu

/** Owners and admins: New folder (inside this one), Rename, Move folder…, Delete folder; at All or Not in a folder, New folder only. */
export function FolderMenu({
  place, tree, busy, label, onNew, onRename, onMove, onDelete,
}: {
  place: FolderPlace;
  tree: FolderTree;
  busy: boolean;
  label: "icon" | "words";
  onNew: () => void;
  onRename: () => void;
  onMove: () => void;
  onDelete: () => void;
}) {
  const node = place.kind === "folder" ? tree.byId.get(place.id) : undefined;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={node ? `Folder actions for ${node.name}` : "Folder actions"}
        className={buttonVariants({ variant: "outline", size: label === "icon" ? "icon" : "sm" })}
      >
        <EllipsisVertical aria-hidden="true" />
        {label === "words" && "Folder"}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 max-w-(--available-width)">
        <DropdownMenuItem disabled={busy || (node ? !canAddFolder(tree, node.id) : false)} onClick={onNew}>
          {node ? "New folder inside" : "New folder"}
        </DropdownMenuItem>
        {node && (
          <>
            <DropdownMenuItem disabled={busy} onClick={onRename}>Rename</DropdownMenuItem>
            <DropdownMenuItem disabled={busy} onClick={onMove}>Move folder…</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" disabled={busy} onClick={onDelete}>Delete folder</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------- new folder and rename

/** "New folder" (a name and where it goes) or "Rename" (the name). Owners and admins. After a refusal the name field says why. */
export function FolderNameDialog({
  dialogRef, clientId, tree, mode, onDone, onClose,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  clientId: number;
  tree: FolderTree;
  // a new folder, inside `parent` at first; or a rename of `node`
  mode: { kind: "new"; parent: Target } | { kind: "rename"; node: FolderNode } | null;
  onDone: (words: string, id: number) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const parents = flattenTree(tree.roots).filter((node) => canAddFolder(tree, node.id));
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className={dialogClass}
      onClose={() => {
        setError(null);
        setNameError(null);
        onClose();
      }}
    >
      {mode && (
        <form
          key={mode.kind === "new" ? `new-${mode.parent}` : `rename-${mode.node.id}`}
          method="post"
          noValidate
          onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const name = String(form.get("folder-name") ?? "");
            setBusy(true);
            setError(null);
            setNameError(null);
            const where = String(form.get("folder-parent") ?? "top");
            const parent = where === "top" ? null : Number(where);
            const result = await (mode.kind === "new"
              ? createFolder({ client_id: clientId, name, parent_id: parent })
              : renameFolder({ id: mode.node.id, name })
            ).catch(unreachable);
            setBusy(false);
            if (!result.ok && "fieldErrors" in result && result.fieldErrors?.name) return setNameError(result.fieldErrors.name);
            if (!result.ok) return setError(result.error);
            const words = mode.kind === "new" ? `Made the folder ${name.trim()}${parent === null ? "" : ` in ${placeWords(tree, parent)}`}.` : `Renamed the folder to ${name.trim()}.`;
            onDone(words, result.data.id);
          }}
        >
          <h2 id={titleId} className="section-title [overflow-wrap:anywhere]">
            {mode.kind === "new" ? "New folder" : `Rename ${mode.node.name}`}
          </h2>
          <div className="mt-3 flex flex-col gap-3">
            <TextField
              id="folder-name"
              name="folder-name"
              label="Folder name"
              autoComplete="off"
              maxLength={60}
              defaultValue={mode.kind === "rename" ? mode.node.name : ""}
              error={nameError}
            />
            {mode.kind === "new" && (
              <SelectField id="folder-parent" name="folder-parent" label="Put it in" defaultValue={mode.parent === null ? "top" : String(mode.parent)}>
                <option value="top">The top of the folder list</option>
                {parents.map((node) => (
                  <option key={node.id} value={node.id}>{placeWords(tree, node.id)}</option>
                ))}
              </SelectField>
            )}
            <FormError id={`${titleId}-error`} message={error} />
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => dialogRef.current?.close()}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>{mode.kind === "new" ? "Make folder" : "Rename"}</Button>
          </div>
        </form>
      )}
    </dialog>
  );
}

// ---------------------------------------------------------------- Move to…

/** Where workflows (or a folder) go: one radio per place, indented by level, the place they are in now marked and not offered. Owners and
 *  admins also get "New folder here", which makes a folder inside the chosen one and chooses it. Radios move with the arrow keys. */
export function MoveDialog({
  dialogRef, clientId, tree, subject, canManage, onMove, onClose,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  clientId: number;
  tree: FolderTree;
  // what moves: workflows (`from`: the folder they are all in, when they share one) or a folder (where it may go: canGo)
  subject:
    | { kind: "workflows"; ids: number[]; title: string; from: Target | undefined }
    | { kind: "folder"; node: FolderNode; canGo: (target: Target) => boolean }
    | null;
  canManage: boolean;
  onMove: (target: Target) => Promise<string | null>; // why it did not move, or null (the caller closes the dialog)
  onClose: () => void;
}) {
  const titleId = useId();
  const router = useRouter();
  const [choice, setChoice] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const reset = () => {
    setChoice(null);
    setMaking(false);
    setError(null);
    setNameError(null);
  };
  const here = (target: Target) => (subject?.kind === "workflows" ? subject.from === target : subject?.kind === "folder" ? subject.node.parent_id === target : false);
  const allowed = (target: Target) => !here(target) && (subject?.kind !== "folder" || subject.canGo(target));
  const chosen: Target | undefined = choice === null ? undefined : choice === "none" ? null : Number(choice);
  const topWords = subject?.kind === "folder" ? "The top of the folder list" : "Not in a folder";
  const madeIn = chosen === undefined ? null : chosen;
  const canMake = canManage && subject?.kind === "workflows" && canAddFolder(tree, madeIn);

  async function make() {
    const name = nameRef.current?.value ?? "";
    setBusy(true);
    setNameError(null);
    setError(null);
    const result = await createFolder({ client_id: clientId, name, parent_id: madeIn }).catch(unreachable);
    setBusy(false);
    if (!result.ok && "fieldErrors" in result && result.fieldErrors?.name) return setNameError(result.fieldErrors.name);
    if (!result.ok) return setError(result.error);
    setMaking(false);
    setChoice(String(result.data.id));
    router.refresh(); // the new folder joins the list; it is chosen already
  }

  const option = (target: Target, words: string, level: number, Icon: typeof Folder) => {
    const value = target === null ? "none" : String(target);
    const now = here(target);
    return (
      <label
        key={value}
        className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md pr-2 text-sm font-medium hover:bg-accent has-checked:bg-brand-soft has-disabled:cursor-default has-disabled:text-muted-foreground"
        style={{ paddingLeft: `${0.5 + (level - 1) * 1.25}rem` }}
      >
        <input type="radio" name="move-to" value={value} className="size-4 accent-primary" disabled={!allowed(target)} checked={choice === value} onChange={() => setChoice(value)} />
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          {words}
          {target !== null && level > 1 && <span className="sr-only">, in {placeWords(tree, tree.byId.get(target)!.parent_id!)}</span>}
        </span>
        {now && <span className="meta shrink-0">Now here</span>}
      </label>
    );
  };

  const title = subject?.kind === "folder" ? `Move ${subject.node.name} to…` : subject ? `Move ${subject.title} to…` : "";
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className={`${dialogClass} max-w-lg`}
      onClose={() => {
        reset();
        onClose();
      }}
    >
      {subject && (
        <form
          method="post"
          noValidate
          onSubmit={async (event) => {
            event.preventDefault();
            if (chosen === undefined) return setError("Choose where to move it.");
            setBusy(true);
            setError(null);
            const refused = await onMove(chosen);
            setBusy(false);
            setError(refused);
          }}
        >
          <h2 id={titleId} className="section-title [overflow-wrap:anywhere]">{title}</h2>
          <p className="meta mt-1">
            {subject.kind === "folder"
              ? "Its workflows and subfolders go with it."
              : "Moving changes only where they are listed: they keep running as they are."}
          </p>
          <fieldset className="mt-4 flex max-h-72 flex-col gap-0.5 overflow-y-auto rounded-lg border p-1 max-sm:max-h-64">
            <legend className="sr-only">Where to</legend>
            {option(null, topWords, 1, Inbox)}
            {flattenTree(tree.roots).map((node) => option(node.id, node.name, node.depth, Folder))}
          </fieldset>
          {making && (
            <div className="mt-3 flex flex-col gap-1.5">
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <TextField
                    ref={nameRef}
                    id="move-new-folder"
                    label={madeIn === null ? "New folder at the top" : `New folder in ${placeWords(tree, madeIn)}`}
                    autoComplete="off"
                    maxLength={60}
                    error={nameError}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void make();
                      }
                    }}
                  />
                </div>
                <Button type="button" variant="outline" disabled={busy} onClick={() => void make()} className={nameError ? "mb-7" : undefined}>
                  Make folder
                </Button>
              </div>
            </div>
          )}
          <FormError id={`${titleId}-error`} message={error} />
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {canMake && !making && (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                className="max-sm:mr-auto max-sm:basis-full max-sm:justify-start"
                onClick={() => {
                  setMaking(true);
                  requestAnimationFrame(() => nameRef.current?.focus());
                }}
              >
                <FolderPlus aria-hidden="true" />
                New folder here
              </Button>
            )}
            <span className="flex-1" />
            <Button type="button" variant="outline" disabled={busy} onClick={() => dialogRef.current?.close()}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              <FolderInput aria-hidden="true" />
              Move here
            </Button>
          </div>
        </form>
      )}
    </dialog>
  );
}

// ---------------------------------------------------------------- the start page's "Save it in"

/** The start page (Task 97): the folder a new workflow is saved in, the one it came from at first. The choice lives in the address. */
export function SaveIn({ base, folders, folder }: { base: string; folders: FolderRecord[]; folder: number | null }) {
  const router = useRouter();
  const tree = buildFolderTree(folders);
  const value = folder === null ? "none" : String(folder);
  // as FolderSelect: a key's choice shows at once and goes on Enter or on leaving (C66; C142 f)
  const [shown, setShown] = useState({ place: value, choice: value });
  if (shown.place !== value) setShown({ place: value, choice: value });
  const commit = useSelectCommit((select) => {
    if (select.value !== value) router.replace(select.value === "none" ? base : `${base}?folder=${select.value}`, { scroll: false });
  });
  return (
    <div className="w-full sm:w-72">
      <SelectField
        id="save-in"
        label="Save it in"
        value={shown.choice}
        {...commit}
        onChange={(event) => {
          setShown({ place: value, choice: event.target.value });
          commit.onChange(event);
        }}
      >
        <option value="none">Not in a folder</option>
        {flattenTree(tree.roots).map((node) => (
          <option key={node.id} value={node.id}>{placeWords(tree, node.id)}</option>
        ))}
      </SelectField>
    </div>
  );
}
