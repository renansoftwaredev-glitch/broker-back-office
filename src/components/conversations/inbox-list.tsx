"use client";

import {
  Archive, ArchiveRestore, Check, ChevronDown, Inbox, Mail, MailCheck, MailOpen, MessageSquare, Phone, PhoneMissed, SearchX, Star, StarOff, UserRoundPlus, Voicemail,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type KeyboardEvent, type MouseEvent, type ReactElement, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import { changedSince, liveClient, type LiveRow, useLiveConversations } from "@/components/conversations/live";
import { takeCameFrom, THREAD_CLOSED } from "@/components/conversations/thread-focus";
import { EmptyState } from "@/components/empty-state";
import { RowLink } from "@/components/row-link";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { bulkConversations, loadConversations } from "@/lib/actions/conversations";
import type { InboxCounts, InboxRow } from "@/lib/conversations/inbox";
import { snippetParts } from "@/lib/conversations/search";
import { BULK_MAX, CHANNELS, CONVERSATIONS_CHANGED, EMPTY_WORDS, type InboxFilters, inboxHref, isFiltered, TABS } from "@/lib/conversations/words";
import { humanize } from "@/lib/format";

// The inbox's list (Task R4a-1, GHL's left pane): the tabs Mine / Unassigned / All with their unread counts, the chips (Unread, Starred,
// Awaiting reply, a channel, a tag), a search, and the conversations newest first, 50 at a time. The tabs, chips and menus live in the
// address (none is personal data); the search text goes to a server action and never into the address (R48). A row is a link that opens
// the thread (?c=<id>); its name says whether it is unread or starred. The page gives the first 50 (and gives them again when it refreshes);
// Load more and a search add to them here. When the thread marks a conversation read or unread, its "conversations:changed" event updates
// the row's dot here at once.
// Task R4a-3: the search also finds words in messages and notes, and such a row shows the matching text with the words marked. Each row has
// a checkbox named for its contact, and "Select all on this page"; a toolbar then acts on up to 100 [A] at once: Mark read (each up to what
// its row showed, EN261), Mark unread, Star, Unstar, Archive or Bring back, and Assign to a team member or nobody (the contact's owner, as
// the contact page's owner field: any member who reaches the client). What happened is said politely, the choice is cleared and focus
// stays in the toolbar. Live updates (useLiveConversations) refresh the page, keeping the choice, the scroll and the search.
type Found = { q: string; rows: InboxRow[]; more: boolean };
type BulkAction = "read" | "unread" | "star" | "unstar" | "archive" | "unarchive" | "assign";
const DONE: Record<Exclude<BulkAction, "assign">, string> = {
  read: "marked read",
  unread: "marked unread",
  star: "starred",
  unstar: "unstarred",
  archive: "archived",
  unarchive: "brought back to the inbox",
};

export function InboxList({ clientId, base, filters, rows, more, counts, selected, tags, team, drawnAt }: {
  clientId: number;
  base: string;
  filters: InboxFilters;
  rows: InboxRow[];
  more: boolean;
  counts: InboxCounts;
  selected: number | null;
  tags: string[];
  team: { userId: string; email: string }[];
  drawnAt: string; // when the page was drawn (the server's clock), for the live updates' check after a (re)subscription
}) {
  const router = useRouter();
  const [extra, setExtra] = useState<{ rows: InboxRow[]; more: boolean } | null>(null); // pages loaded after the first
  const [found, setFound] = useState<Found | null>(null); // a search's rows, in place of the list
  const [unread, setUnread] = useState<Map<number, number>>(new Map()); // what the thread said since, by conversation
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [picked, setPicked] = useState<Set<number>>(new Set()); // the rows chosen for a bulk action (Task R4a-3)
  const [acting, setActing] = useState(false);
  const allBox = useRef<HTMLInputElement>(null);
  // the toolbar is one tab stop (the ARIA toolbar pattern, C142 k): the control last focused in it, else its first; arrow keys move it
  const bar = useRef<HTMLDivElement>(null);
  const stop = useRef<Element | null>(null);
  useEffect(() => rove(bar.current, stop.current));
  const [status, setStatus] = useState("");
  const latest = useRef(0);
  const fetching = useRef(false); // a search or page on its way, read after an await (C142 n: `busy` there is the render's old value)
  const query = useRef(""); // the search as typed, so a change of filters runs it again
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    const heard = (event: Event) => {
      const detail = (event as CustomEvent<{ id: number; unread: number } | null>).detail;
      if (detail) setUnread((m) => new Map(m).set(detail.id, detail.unread)); // a bulk action or a live update says no row: the page has them
    };
    const closed = (event: Event) => setStatus((event as CustomEvent<string>).detail);
    window.addEventListener(CONVERSATIONS_CHANGED, heard);
    window.addEventListener(THREAD_CLOSED, closed);
    return () => {
      window.removeEventListener(CONVERSATIONS_CHANGED, heard);
      window.removeEventListener(THREAD_CLOSED, closed);
    };
  }, []);
  // the page's own rows come again with every refresh (each change refreshes), so they are always current; what the thread said applies to
  // the rows loaded here (Load more, a search), which no refresh brings
  const fresh = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const listed = useMemo(() => [...rows, ...(extra?.rows.filter((r) => !fresh.has(r.id)) ?? [])], [rows, extra, fresh]);
  // a search's row keeps the text it matched (Task R4a-3): the page's own rows come without a search
  const shown = (found?.rows ?? listed).map((r) => {
    const now = fresh.get(r.id);
    return now ? { ...now, match: r.match } : unread.has(r.id) ? { ...r, unread: unread.get(r.id)! } : r;
  });
  const hasMore = found ? found.more : (extra?.more ?? more);

  // a live change (Task R4a-3): the page again (its rows, the counts, the open thread), the menu's badge, and an open search's rows; the
  // choice, the scroll and the search box stay as they are. A change the page already shows (this person's own action, which refreshed it)
  // reads nothing again.
  const pageRows = useRef(fresh);
  useEffect(() => {
    pageRows.current = fresh;
  });
  const shows = (r: LiveRow) => {
    const row = pageRows.current.get(r.id);
    if ((r.archived_at !== null) !== (filters.tab === "archived")) return !row; // it belongs out of this view
    return !!row && row.unread === r.unread && Date.parse(row.lastAt) === Date.parse(r.last_at) && row.inboundSeq === r.inbound_seq && Date.parse(row.updatedAt) === Date.parse(r.updated_at);
  };
  // "all": the subscription (re)started (fix round 1, I-3), so read the page again if any conversation changed after it was drawn
  const drawn = useRef(drawnAt);
  useEffect(() => {
    drawn.current = drawnAt;
  });
  const live = useLiveConversations(clientId, async (heard) => {
    const asked = latest.current;
    if (heard === "all") {
      const supabase = await liveClient();
      if (supabase && !(await changedSince(supabase, clientId, drawn.current).catch(() => true))) return;
    } else if (heard.every(shows)) return;
    router.refresh();
    window.dispatchEvent(new CustomEvent(CONVERSATIONS_CHANGED));
    // an open search runs again, unless the person's own search is on its way (its answer is newer and says how many matched)
    const q = query.current;
    if (q && !fetching.current && latest.current === asked) void fetchPage(q, undefined).then((page) => page && query.current === q && setFound({ q, ...page }));
  });

  async function fetchPage(q: string, after: InboxRow | undefined) {
    const ticket = ++latest.current;
    fetching.current = true;
    setBusy(true);
    setProblem("");
    // a request that never answers (network, a server error) reads as a failed one, so the list is never left busy (C142 review M-3)
    const result = await loadConversations({ clientId, filters, q, before: after ? { at: after.lastAt, id: after.id } : null }).catch(
      () => ({ ok: false as const, error: "The conversations could not be loaded. Try again." }),
    );
    if (ticket !== latest.current) return null; // a newer search or page was asked for
    fetching.current = false;
    setBusy(false);
    if (!result.ok) {
      setProblem(result.error);
      return null;
    }
    return result.data;
  }

  async function loadMore() {
    const last = shown.at(-1);
    const page = await fetchPage(found?.q ?? "", last);
    if (!page) return;
    if (found) setFound({ ...found, rows: [...found.rows, ...page.rows], more: page.more });
    else setExtra({ rows: [...(extra?.rows ?? []), ...page.rows], more: page.more });
    setStatus(page.rows.length === 0 ? "That is every conversation." : `${page.rows.length} more ${page.rows.length === 1 ? "conversation" : "conversations"} loaded.`);
  }

  function search(text: string, wait: number) {
    clearTimeout(timer.current);
    const q = text.trim();
    query.current = q;
    if (!q) {
      latest.current++; // an answer still on its way is dropped
      fetching.current = false;
      setBusy(false);
      setFound(null);
      setStatus("");
      return;
    }
    timer.current = setTimeout(async () => {
      const page = await fetchPage(q, undefined);
      if (!page) return;
      setFound({ q, ...page });
      setStatus(page.rows.length === 0 ? EMPTY_WORDS.search.title + "." : `${page.rows.length}${page.more ? " or more" : ""} ${page.rows.length === 1 ? "conversation matches" : "conversations match"}.`);
    }, wait);
  }

  // The filters as last asked for (Task R4a-1 pre-review): each change is built on the one before it, even when that one has not been applied
  // yet, so two quick presses apply both. The tabs, chips and menus show what was asked at once; the rows follow when the page arrives. The
  // list stays mounted while the filters change (an open menu stays open); when the page arrives with other filters, what was loaded for
  // the old ones goes (the "store what the last render saw" pattern), and a search runs again for the new ones.
  const asked = useRef(filters);
  const [ui, setUi] = useState(filters);
  const filterKey = inboxHref(base, filters, {});
  const [seen, setSeen] = useState(filterKey);
  if (seen !== filterKey) {
    setSeen(filterKey);
    setUi(filters);
    setExtra(null);
    setStatus("");
    setPicked(new Set());
  }
  useEffect(() => {
    asked.current = filters;
    if (query.current) search(query.current, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per change of filters (filterKey holds them all); search reads this render's
  }, [filterKey]);
  // A refresh whose first page ends on another row (a conversation moved up into it) drops the pages loaded after it, which were cut at the
  // old end: one row would fall between the two and be lost (review L1). Load more then goes on from the new end.
  const pageEnd = `${rows.at(-1)?.id ?? ""} ${rows.at(-1)?.lastAt ?? ""}`;
  const [seenEnd, setSeenEnd] = useState(pageEnd);
  if (seenEnd !== pageEnd) {
    setSeenEnd(pageEnd);
    setExtra(null);
  }
  // a thread just closed (its back link on a phone, Mark unread, Archive, Bring back): focus the row it came from, or the row now in its place
  // (it left this view), or the tabs; and say what happened (review M4, re-review R1-L1)
  const before = useRef<number[]>([]); // the rows of the last render, for the place of a row that has gone
  useEffect(() => {
    if (selected !== null) return;
    const from = takeCameFrom();
    if (from === null) return;
    const at = before.current.indexOf(from);
    const target = shown.some((row) => row.id === from) ? from : (shown[Math.max(at, 0)] ?? shown.at(-1))?.id;
    const row = target === undefined ? null : document.querySelector<HTMLElement>(`[data-conversation="${target}"]`);
    (row ?? document.querySelector<HTMLElement>('[role="tab"][tabindex="0"]'))?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per closing; `shown` is this render's
  }, [selected]);
  useEffect(() => {
    before.current = shown.map((row) => row.id);
  });
  function go(change: Partial<InboxFilters>) {
    asked.current = { ...asked.current, ...change };
    setUi(asked.current);
    router.replace(inboxHref(base, asked.current, { c: selected }), { scroll: false });
  }
  // a link that changes the filters goes through `go` too, unless it is opened in a new tab or window
  function through(event: MouseEvent<HTMLAnchorElement>, change: Partial<InboxFilters>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    go(change);
  }
  // ---- bulk actions (Task R4a-3)
  const chosen = shown.filter((r) => picked.has(r.id));
  const page = shown.slice(0, BULK_MAX);
  const allPicked = page.length > 0 && page.every((r) => picked.has(r.id));
  useEffect(() => {
    if (allBox.current) allBox.current.indeterminate = chosen.length > 0 && !allPicked;
  });
  const pick = (id: number, on: boolean) =>
    setPicked((now) => {
      const next = new Set(now);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  async function act(action: BulkAction, owner: string | null = null) {
    if (acting || chosen.length === 0) return;
    if (chosen.length > BULK_MAX) return setProblem(`Choose ${BULK_MAX} conversations or fewer at a time.`);
    setActing(true);
    setProblem("");
    setStatus(""); // so the same result a second time is announced again (C142 l)
    const result = await bulkConversations({ clientId, action, rows: chosen.map((r) => ({ id: r.id, seen: r.inboundSeq })), owner });
    setActing(false);
    if (!result.ok) return setProblem(result.error);
    const n = result.data.count;
    const who = owner === null ? "nobody" : (team.find((m) => m.userId === owner)?.email ?? "them");
    setStatus(n === 0 ? "Nothing changed: those conversations were not found." : `${n} ${action === "assign" ? `assigned to ${who}` : DONE[action]}.`);
    setPicked(new Set());
    setExtra(null); // pages after the first were read before the change; Load more reads them again
    const q = query.current;
    if (q) void fetchPage(q, undefined).then((found) => found && query.current === q && setFound({ q, ...found }));
    window.dispatchEvent(new CustomEvent(CONVERSATIONS_CHANGED));
    // focus stays in the toolbar (its first box), or the tabs when no row is left
    requestAnimationFrame(() => (allBox.current ?? document.querySelector<HTMLElement>('[role="tab"][tabindex="0"]'))?.focus());
  }

  const channelWords = CHANNELS.find((c) => c.key === ui.channel)?.words ?? "All channels";
  const tabIds = (key: string) => `inbox-tab-${key}`;
  const current = ui.tab === "archived" ? null : ui.tab;
  const empty = found
    ? EMPTY_WORDS.search
    : isFiltered(filters)
      ? filters.unread && !filters.starred && !filters.awaiting && !filters.channel && !filters.tag
        ? EMPTY_WORDS.unread
        : EMPTY_WORDS.filtered
      : filters.tab === "archived"
        ? EMPTY_WORDS.archived
        : filters.tab === "all"
          ? EMPTY_WORDS.none
          : EMPTY_WORDS.tab;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-live={live ? "on" : undefined}>
      <div role="tablist" aria-label="Whose conversations" className="flex gap-5 border-b px-4" onKeyDown={arrowKeys}>
        {TABS.map((tab) => {
          const on = tab.key === current;
          const n = counts[tab.key];
          return (
            <Link
              key={tab.key}
              id={tabIds(tab.key)}
              role="tab"
              aria-selected={on}
              aria-controls="inbox-rows"
              aria-label={n > 0 ? `${tab.words}, ${n} unread` : undefined}
              tabIndex={on || (current === null && tab.key === "all") ? 0 : -1}
              href={inboxHref(base, ui, { tab: tab.key })}
              scroll={false}
              onClick={(event) => through(event, { tab: tab.key })}
              className={cn(
                "inline-flex min-h-11 items-center gap-1.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground",
                on && "text-foreground shadow-[inset_0_-2px_0_var(--foreground)]",
              )}
            >
              {tab.words}
              {n > 0 && (
                <span aria-hidden="true" className="min-w-4.5 rounded-full bg-brand-soft px-1.5 text-center text-[0.6875rem] leading-[1.125rem] font-bold text-brand-strong tabular-nums">
                  {n}
                </span>
              )}
            </Link>
          );
        })}
      </div>

      <div className="flex flex-col gap-2.5 border-b px-4 py-3">
        <form role="search" aria-label="Search conversations" method="post" onSubmit={(e) => {
            e.preventDefault();
            search(String(new FormData(e.currentTarget).get("q") ?? ""), 0);
          }}>
          <label htmlFor="inbox-q" className="sr-only">
            Search conversations by name, phone, email or message
          </label>
          <input
            id="inbox-q"
            name="q"
            type="search"
            autoComplete="off"
            maxLength={100}
            placeholder="Search names, numbers and messages"
            onChange={(e) => search(e.target.value, 300)}
            className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm placeholder:text-muted-foreground"
          />
        </form>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show only">
          {(
            [
              ["unread", "Unread"],
              ["starred", "Starred"],
              ["awaiting", "Awaiting reply"],
            ] as const
          ).map(([key, words]) => (
            <button key={key} type="button" aria-pressed={ui[key]} onClick={() => go({ [key]: !asked.current[key] })} className={chip(ui[key])}>
              {ui[key] && <Check aria-hidden="true" className="size-3.5" />}
              {words}
            </button>
          ))}
          <DropdownMenu>
            <DropdownMenuTrigger className={chip(ui.channel !== null)} aria-label={`Channel: ${channelWords}`}>
              {channelWords}
              <ChevronDown aria-hidden="true" className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-44">
              {[{ key: null, words: "All channels" }, ...CHANNELS].map((c) => (
                <DropdownMenuItem key={c.key ?? "all"} onClick={() => go({ channel: c.key })}>
                  {c.words}
                  {c.key === ui.channel && <Check aria-hidden="true" className="ml-auto" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger className={chip(ui.tag !== null)} aria-label={`Tag: ${ui.tag ? humanize(ui.tag) : "any"}`}>
              {ui.tag ? humanize(ui.tag) : "Any tag"}
              <ChevronDown aria-hidden="true" className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="max-h-72 w-56">
              {[null, ...tags].map((t) => (
                <DropdownMenuItem key={t ?? "any"} onClick={() => go({ tag: t })}>
                  {t ? humanize(t) : "Any tag"}
                  {t === ui.tag && <Check aria-hidden="true" className="ml-auto" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {filters.tab === "archived" && (
          <p className="text-sm">
            Archived conversations.{" "}
            <Link href={inboxHref(base, ui, { tab: "all" })} onClick={(event) => through(event, { tab: "all" })} className="underline underline-offset-4 hover:no-underline">
              Back to all
            </Link>
          </p>
        )}
      </div>

      {shown.length > 0 && (
        <div
          ref={bar}
          role="toolbar"
          aria-label="Act on the chosen conversations"
          aria-controls="inbox-rows"
          onKeyDown={toolbarKeys}
          onFocus={(event) => {
            stop.current = event.target;
            rove(bar.current, stop.current);
          }}
          className="flex min-h-11 flex-wrap items-center gap-x-1 gap-y-1 border-b px-4 py-1.5"
        >
          <label className="inline-flex min-h-8 items-center gap-2 text-sm">
            <input
              ref={allBox}
              type="checkbox"
              className="size-4 accent-primary"
              checked={allPicked}
              onChange={(e) => setPicked(e.target.checked ? new Set(page.map((r) => r.id)) : new Set())}
            />
            <span className={cn(chosen.length > 0 && "sr-only")}>Select all on this page</span>
          </label>
          {/* fix round 1, M-3: the count is said politely as it changes (the region is always there, so the first choice is heard too) */}
          <span aria-live="polite" data-slot="selected-count" className="mr-auto pl-1 text-sm">
            {chosen.length > 0 ? `${chosen.length} selected` : ""}
          </span>
          {chosen.length > 0 && (
            <>
              <BulkButton words="Mark read" busy={acting} onPress={() => act("read")}>
                <MailCheck aria-hidden="true" />
              </BulkButton>
              <BulkButton words="Mark unread" busy={acting} onPress={() => act("unread")}>
                <MailOpen aria-hidden="true" />
              </BulkButton>
              <BulkButton words="Star" busy={acting} onPress={() => act("star")}>
                <Star aria-hidden="true" />
              </BulkButton>
              <BulkButton words="Unstar" busy={acting} onPress={() => act("unstar")}>
                <StarOff aria-hidden="true" />
              </BulkButton>
              {filters.tab === "archived" ? (
                <BulkButton words="Bring back" busy={acting} onPress={() => act("unarchive")}>
                  <ArchiveRestore aria-hidden="true" />
                </BulkButton>
              ) : (
                <BulkButton words="Archive" busy={acting} onPress={() => act("archive")}>
                  <Archive aria-hidden="true" />
                </BulkButton>
              )}
              <DropdownMenu>
                <Tip words="Assign to…">
                  <DropdownMenuTrigger className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }))} aria-label="Assign to…" aria-disabled={acting || undefined}>
                    <UserRoundPlus aria-hidden="true" />
                  </DropdownMenuTrigger>
                </Tip>
                <DropdownMenuContent align="end" className="max-h-72 w-60">
                  <DropdownMenuItem onClick={() => act("assign", null)}>Nobody</DropdownMenuItem>
                  {team.map((m) => (
                    <DropdownMenuItem key={m.userId} onClick={() => act("assign", m.userId)} className="[overflow-wrap:anywhere]">
                      {m.email}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
      )}

      <p role="status" className="meta px-4 empty:sr-only not-empty:pt-2">
        {status}
      </p>
      {problem && (
        <p role="alert" className="px-4 pt-2 text-sm text-destructive">
          {problem}
        </p>
      )}

      <div id="inbox-rows" role="tabpanel" aria-labelledby={current ? tabIds(current) : undefined} aria-label={current ? undefined : "Archived conversations"} className="min-h-0 flex-1 md:overflow-y-auto">
        {shown.length === 0 ? (
          <div className="p-4 [&>[data-slot=empty-state]]:border-0 [&>[data-slot=empty-state]]:shadow-none">
            <EmptyState icon={found || isFiltered(filters) ? SearchX : Inbox} title={empty.title}>
              {empty.text}
            </EmptyState>
          </div>
        ) : (
          <ul aria-label="Conversations" className="flex flex-col">
            {shown.map((row) => (
              <li key={row.id} className="flex border-b">
                <span className="flex items-center pr-1 pl-3">
                  <input
                    type="checkbox"
                    aria-label={`Select ${row.name}`}
                    className="size-4 accent-primary"
                    checked={picked.has(row.id)}
                    onChange={(e) => pick(row.id, e.target.checked)}
                  />
                </span>
                <InboxRowLink row={row} href={inboxHref(base, ui, { c: row.id })} current={row.id === selected} q={found?.q ?? null} />
              </li>
            ))}
          </ul>
        )}
        {hasMore && shown.length > 0 && (
          <div className="flex justify-center border-t p-3">
            <Button variant="outline" size="sm" disabled={busy} onClick={loadMore}>
              {busy ? "Loading…" : "Load more"}
            </Button>
          </div>
        )}
        {filters.tab !== "archived" && !found && (
          <p className="border-t px-4 py-3 text-sm">
            <Link href={inboxHref(base, ui, { tab: "archived" })} onClick={(event) => through(event, { tab: "archived" })} className="text-muted-foreground underline underline-offset-4 hover:text-foreground hover:no-underline">
              Show archived
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}

// The toolbar's controls; `to` (or, when it is gone, the first) is the one in the Tab order.
function rove(bar: HTMLElement | null, to: Element | null) {
  const items = [...(bar?.querySelectorAll<HTMLElement>("input, button") ?? [])];
  const at = items.find((item) => item === to) ?? items[0];
  for (const item of items) item.tabIndex = item === at ? 0 : -1;
}

// The toolbar follows the arrow keys (the ARIA toolbar pattern); focus moving there moves its tab stop.
function toolbarKeys(event: KeyboardEvent<HTMLDivElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("input, button")];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: items.length - 1 }[event.key];
  if (at < 0 || next === undefined) return;
  event.preventDefault();
  items[(next + items.length) % items.length]?.focus();
}

// An icon button of the toolbar with its words as its name and tooltip. While an action is on its way it stays focusable, marked
// aria-disabled, and ignores presses (as the thread's buttons do).
function BulkButton({ words, busy, onPress, children }: { words: string; busy: boolean; onPress: () => void; children: ReactElement }) {
  return (
    <Tip words={words}>
      <button type="button" className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }))} aria-label={words} aria-disabled={busy || undefined} onClick={() => !busy && onPress()}>
        {children}
      </button>
    </Tip>
  );
}

function Tip({ words, children }: { words: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent>{words}</TooltipContent>
    </Tooltip>
  );
}

// The tabs follow the arrow keys (the ARIA tabs pattern): left and right move between them, Home and End go to the ends.
function arrowKeys(event: KeyboardEvent<HTMLDivElement>) {
  const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
  const at = tabs.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  tabs[(next + tabs.length) % tabs.length]?.focus();
}

const chip = (on: boolean) =>
  cn(
    "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[0.8125rem] font-medium transition-colors",
    on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-accent",
  );

const CHANNEL_ICON = { sms: MessageSquare, email: Mail, call: Phone } as const;
const CHANNEL_WORDS = { sms: "Text", email: "Email", call: "Call" } as const;
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((w) => /^\p{L}/u.test(w))
    .slice(0, 2)
    .map((w) => Array.from(w)[0]!.toUpperCase())
    .join("") || "?";

function InboxRowLink({ row, href, current, q }: { row: InboxRow; href: string; current: boolean; q: string | null }) {
  const unread = row.unread > 0;
  // a search that matched words in a message or a note (Task R4a-3): that text, cut around the match, the words marked
  const parts = q && row.match ? snippetParts(row.match, q) : null;
  const Icon = row.channel === "call" && row.preview === "Missed call" ? PhoneMissed : row.channel === "call" && row.preview.startsWith("Voicemail") ? Voicemail : CHANNEL_ICON[row.channel];
  const name = [row.name, unread ? "unread" : null, row.starred ? "starred" : null, `${CHANNEL_WORDS[row.channel]}, ${row.when}`].filter(Boolean).join(", ");
  return (
    <RowLink
      href={href}
      scroll={false}
      aria-current={current ? "page" : undefined}
      aria-label={`${name}: ${row.preview}${parts ? `. Matches: ${parts.map((p) => p.text).join("")}` : ""}`}
      data-unread={unread || undefined}
      data-conversation={row.id}
      className={cn(
        "grid min-w-0 flex-1 grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 py-3 pr-4 pl-3 transition-colors hover:bg-accent",
        current && "bg-secondary",
      )}
    >
      <span
        aria-hidden="true"
        className={cn("row-span-2 flex size-9 items-center justify-center rounded-full text-xs font-semibold", unread ? "bg-brand-soft text-brand-strong" : "bg-muted text-muted-foreground")}
      >
        {initials(row.name)}
      </span>
      <span className={cn("truncate", unread ? "font-bold" : "font-medium")}>{row.name}</span>
      <span className={cn("justify-self-end text-xs whitespace-nowrap tabular-nums", unread ? "font-semibold text-foreground" : "text-muted-foreground")}>{row.when}</span>
      <span className={cn("flex min-w-0 items-center gap-1.5 text-[0.8125rem]", unread ? "text-foreground" : "text-muted-foreground")}>
        <Icon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate">{row.preview}</span>
      </span>
      <span className="flex items-center gap-1.5 justify-self-end">
        {row.starred && <Star aria-hidden="true" className="size-3.5 fill-current text-brand" />}
        {unread && <span aria-hidden="true" data-slot="unread-dot" className="size-2 rounded-full bg-brand" />}
      </span>
      {parts && (
        <span data-slot="match" className="col-span-2 col-start-2 line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {parts.map((p, i) =>
            p.mark ? (
              <mark key={i} className="rounded-sm bg-warning-soft px-0.5 text-foreground">
                {p.text}
              </mark>
            ) : (
              <span key={i}>{p.text}</span>
            ),
          )}
        </span>
      )}
    </RowLink>
  );
}
