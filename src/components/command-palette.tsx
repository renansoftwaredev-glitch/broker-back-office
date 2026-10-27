"use client";

import {
  Building2, CornerDownLeft, FileText, type LucideIcon, MessageSquareText, Plus, Search, Settings, SquareKanban, Upload, Users, Workflow,
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { type KeyboardEvent, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "cn";
import { clientEntries, filterEntries, groupEntries, pageEntries, type PaletteEntry, type PaletteIcon, parsePaletteQuery, workflowEntries } from "@/lib/palette";
import { clientIdIn, currentClient, type SidebarClient } from "@/lib/shell";
import { askSearch, askWorkflows } from "@/lib/shell-client";

// Find anything (Task 96c, direction §3.4): a modal <dialog> holding a combobox that drives a listbox (aria-activedescendant). It opens from
// the top bar's box, from Ctrl K or ⌘K anywhere, from "/" when the focus is not in a field, and from any OpenPalette button (Home). Pages,
// settings, things to do, workflows and clients are matched in the browser; contacts and deals come from palette_search through POST
// /api/shell, so the text typed is never in an address (ruling 48), and a search never holds up a save. Esc closes it and focus goes back.

const OPEN_EVENT = "trifecta:open-palette";
/** Opens the palette from anywhere on the page (Home's "Find anything"). */
export const openPalette = () => window.dispatchEvent(new Event(OPEN_EVENT));

const ICONS: Record<PaletteIcon, LucideIcon> = {
  contact: Users,
  deal: SquareKanban,
  workflow: Workflow,
  client: Building2,
  page: FileText,
  settings: Settings,
  plus: Plus,
  upload: Upload,
  message: MessageSquareText,
};

const DEBOUNCE_MS = 180;

// Whether the keyboard has ⌘ (Apple) rather than Ctrl, read in the browser; the server draws "Ctrl K".
const noSubscribe = () => () => {};
const useMac = () => useSyncExternalStore(noSubscribe, () => /Mac|iPhone|iPad/.test(navigator.platform), () => false);

/** A key as printed on a keyboard. */
export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd className={cn("inline-flex h-5 items-center rounded border border-b-2 bg-card px-1 font-sans text-[0.6875rem] font-medium text-muted-foreground", className)}>
      {children}
    </kbd>
  );
}
const inField = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

export function CommandPalette({ clients, offer, owner }: { clients: SidebarClient[]; offer: boolean; owner: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const mobileTrigger = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const leaving = useRef(false); // an entry was chosen: the next page takes the focus
  const [isOpen, setOpen] = useState(false);
  const listId = useId();
  const statusId = useId();
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const [workflows, setWorkflows] = useState<{ clientId: number; list: { id: number; name: string }[] } | null>(null);
  const [found, setFound] = useState<{ key: string; entries: PaletteEntry[]; error: boolean } | null>(null);
  const mac = useMac();
  const asked = useRef(0);

  const clientId = clientIdIn(pathname) ?? null;
  const client = currentClient(pathname, clients);
  const { all, q } = parsePaletteQuery(text);
  // At agency level there is no current client: the search spans every client the member reaches.
  const scope = all || clientId === null ? null : clientId;
  const searchKey = q.length >= 2 ? `${scope ?? "all"} ${q}` : "";

  const open = useCallback(() => {
    const node = dialog.current;
    if (!node || node.open) return;
    returnTo.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    setText("");
    setActive(0);
    leaving.current = false;
    node.showModal();
    setOpen(true);
    input.current?.focus();
  }, []);
  const close = () => dialog.current?.close();

  // Ctrl K / ⌘K anywhere; "/" only when the focus is not in a field (where it is a character).
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        open();
      } else if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !inField(event.target) && !dialog.current?.open) {
        event.preventDefault();
        open();
      }
    };
    document.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, open);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, open);
    };
  }, [open]);
  useEffect(() => dialog.current?.close(), [pathname]);

  // The client's workflows, once per client, when the palette first opens there.
  const workflowsAsked = useRef<number | null>(null);
  useEffect(() => {
    if (!isOpen || clientId === null || workflowsAsked.current === clientId) return;
    workflowsAsked.current = clientId;
    askWorkflows(clientId).then(
      (list) => setWorkflows({ clientId, list }),
      () => (workflowsAsked.current = null),
    );
  }, [isOpen, clientId]);

  // Contacts and deals, a moment after typing stops. An answer to text that has changed since is dropped.
  useEffect(() => {
    if (!searchKey) return;
    const ticket = ++asked.current;
    const timer = setTimeout(() => {
      askSearch(scope, q).then(
        (entries) => ticket === asked.current && setFound({ key: searchKey, entries, error: false }),
        () => ticket === asked.current && setFound({ key: searchKey, entries: [], error: true }),
      );
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchKey, scope, q]);

  const local = useMemo(
    () => [
      // owner-and-admin settings only for an owner or admin of this client's agency (review M5); the agency's pages by role anywhere
      ...pageEntries({ clientId, funding: client?.packKey === "funding", admin: client?.admin === true, packKey: client?.packKey ?? null, offer, owner, access: client?.entitlements, own: client?.trifecta === true }),
      ...(clientId !== null && workflows?.clientId === clientId ? workflowEntries(clientId, workflows.list) : []),
      ...(scope === null ? clientEntries(clients) : []),
    ],
    [clientId, client, offer, owner, workflows, scope, clients],
  );
  const remote = searchKey && found?.key === searchKey ? found.entries : [];
  const searching = !!searchKey && found?.key !== searchKey;
  const groups = groupEntries([...remote, ...filterEntries(local, q)]);
  const options = groups.flatMap((g) => g.entries);
  const current = Math.min(active, Math.max(options.length - 1, 0));
  const optionId = (i: number) => `${listId}-option-${i}`;

  const go = (entry: PaletteEntry | undefined) => {
    if (!entry) return;
    leaving.current = true; // the page changes: focus goes to the new page, not back to the trigger
    close();
    router.push(entry.href);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const move = (to: number) => {
      event.preventDefault();
      setActive(to);
      document.getElementById(optionId(to))?.scrollIntoView({ block: "nearest" });
    };
    if (event.key === "ArrowDown" && options.length) move((current + 1) % options.length);
    else if (event.key === "ArrowUp" && options.length) move((current - 1 + options.length) % options.length);
    else if (event.key === "Home" && options.length && event.ctrlKey) move(0);
    else if (event.key === "End" && options.length && event.ctrlKey) move(options.length - 1);
    else if (event.key === "Enter") {
      event.preventDefault();
      go(options[current]);
    }
  };

  const failed = !!searchKey && found?.key === searchKey && found.error;
  const status = searching
    ? "Searching…"
    : failed
      ? "Contacts and deals could not be searched. Pages and settings are still listed."
      : q && options.length === 0
        ? "Nothing matches. Try a name, a phone number or a page."
        : q
          ? `${options.length} result${options.length === 1 ? "" : "s"}`
          : "";
  // a count is for screen readers; searching, nothing found and a failure are said on screen too
  const loud = searching || failed || (!!q && options.length === 0);
  const shortcut = mac ? "⌘K" : "Ctrl K";
  // each group's first option's place in the whole list (the ids aria-activedescendant names)
  const starts = groups.map((_, g) => groups.slice(0, g).reduce((n, group) => n + group.entries.length, 0));

  return (
    <>
      {/* The top bar's box: a button that looks like a field (768 px and up), and an icon button below that. */}
      <button
        ref={trigger}
        type="button"
        onClick={open}
        aria-keyshortcuts="Control+K Meta+K /"
        className="hidden h-9 w-full max-w-[28rem] min-w-0 items-center gap-2 rounded-md border bg-surface-2 pr-1.5 pl-3 text-sm text-muted-foreground transition-colors hover:border-input md:flex"
      >
        <Search aria-hidden="true" className="size-4 shrink-0" />
        <span className="flex-1 truncate text-left">Find a contact, deal, workflow or page…</span>
        <Kbd>{shortcut}</Kbd>
      </button>
      <button
        ref={mobileTrigger}
        type="button"
        onClick={open}
        aria-label="Find anything"
        className="flex size-10 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-accent md:hidden"
      >
        <Search aria-hidden="true" className="size-5" />
      </button>

      <dialog
        ref={dialog}
        aria-label="Find anything"
        onClose={() => {
          setOpen(false);
          workflowsAsked.current = null; // read again on the next open: a workflow made or renamed meanwhile is found (review M3)
          setText("");
          // back where it was, or to whichever trigger is on screen when the palette opened from a shortcut with nothing focused
          const shown = [trigger.current, mobileTrigger.current].find((b) => b && b.offsetParent !== null);
          if (!leaving.current) (returnTo.current?.isConnected ? returnTo.current : shown)?.focus();
          returnTo.current = null;
        }}
        // a click on the backdrop lands on the dialog itself
        onClick={(event) => event.target === event.currentTarget && close()}
        className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0 bg-card p-0 text-card-foreground backdrop:bg-sidebar/45 open:flex open:flex-col md:top-[12vh] md:bottom-auto md:mx-auto md:h-auto md:max-h-[min(34rem,76vh)] md:w-[min(40rem,calc(100%-2rem))] md:rounded-xl md:shadow-[0_24px_60px_-12px_oklch(0.205_0.032_262/0.45)]"
      >
        <div className="flex h-14 shrink-0 items-center gap-3 border-b px-4">
          <Search aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
          <input
            ref={input}
            role="combobox"
            aria-expanded={options.length > 0}
            aria-controls={listId}
            aria-activedescendant={options.length ? optionId(current) : undefined}
            aria-autocomplete="list"
            aria-describedby={statusId}
            aria-label="Find a contact, deal, workflow, page or action"
            placeholder="Find a contact, deal, workflow or page…"
            autoComplete="off"
            spellCheck={false}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
          />
          <button
            type="button"
            onClick={close}
            aria-label="Close (Esc)"
            className="-mr-2 flex h-11 shrink-0 items-center justify-center rounded-md px-3 text-sm font-medium hover:bg-accent md:mr-0 md:size-8 md:px-0"
          >
            <span className="md:hidden">Close</span>
            <Kbd className="max-md:hidden">Esc</Kbd>
          </button>
        </div>
        <div id={listId} role={options.length ? "listbox" : undefined} aria-label={options.length ? "Results" : undefined} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
          {groups.map((group, g) => (
            <div key={group.label} role="group" aria-labelledby={`${listId}-group-${g}`} className="pb-1">
              <div id={`${listId}-group-${g}`} role="presentation" className="px-2.5 pt-2 pb-1 text-xs font-semibold text-muted-foreground">
                {group.label}
              </div>
              {group.entries.map((entry, e) => {
                const i = starts[g]! + e;
                const Icon = ICONS[entry.icon];
                const selected = i === current;
                return (
                  <div
                    key={entry.id}
                    id={optionId(i)}
                    role="option"
                    aria-selected={selected}
                    onMouseMove={() => i !== current && setActive(i)}
                    onClick={() => go(entry)}
                    className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5", selected && "bg-accent")}
                  >
                    <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-secondary-foreground">
                      <Icon className="size-4" />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-medium">{entry.label}</span>
                      {entry.detail && <span className="truncate text-[0.78rem] leading-5 text-muted-foreground">{entry.detail}</span>}
                    </span>
                    {selected && (
                      <span aria-hidden="true" className="ml-auto hidden items-center gap-1 text-xs text-muted-foreground sm:flex">
                        <CornerDownLeft className="size-3.5" />
                        Enter
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <p id={statusId} role="status" className={cn("shrink-0 px-4 pb-2 text-sm text-muted-foreground", !loud && "sr-only")}>
          {status}
        </p>
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t px-4 py-2 text-xs text-muted-foreground max-md:hidden">
          <span>
            <Kbd>↑</Kbd> <Kbd>↓</Kbd> move
          </span>
          <span>
            <Kbd>Enter</Kbd> open
          </span>
          <span>
            {clientId === null ? (
              "Searches every client."
            ) : (
              <>
                Searches this client. Type <Kbd>/</Kbd> first for all clients.
              </>
            )}
          </span>
        </div>
      </dialog>
    </>
  );
}

/** A button elsewhere on the page that opens the palette (Home's "Find anything"). `kbd`: show the shortcut beside the words. */
export function OpenPaletteButton({ className, children, kbd = false }: { className?: string; children: React.ReactNode; kbd?: boolean }) {
  const mac = useMac();
  return (
    <button type="button" onClick={openPalette} aria-keyshortcuts="Control+K Meta+K /" className={className}>
      {children}
      {kbd && <Kbd className="max-md:hidden">{mac ? "⌘K" : "Ctrl K"}</Kbd>}
    </button>
  );
}
