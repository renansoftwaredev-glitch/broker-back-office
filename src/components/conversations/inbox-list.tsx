"use client";

import { Check, ChevronDown, Inbox, Mail, MessageSquare, Phone, PhoneMissed, SearchX, Star, Voicemail } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type KeyboardEvent, type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import { takeCameFrom, THREAD_CLOSED } from "@/components/conversations/thread-focus";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { loadConversations } from "@/lib/actions/conversations";
import type { InboxCounts, InboxRow } from "@/lib/conversations/inbox";
import { CHANNELS, CONVERSATIONS_CHANGED, EMPTY_WORDS, type InboxFilters, inboxHref, isFiltered, TABS } from "@/lib/conversations/words";
import { humanize } from "@/lib/format";

// The inbox's list (Task R4a-1, GHL's left pane): the tabs Mine / Unassigned / All with their unread counts, the chips (Unread, Starred,
// Awaiting reply, a channel, a tag), a search, and the conversations newest first, 50 at a time. The tabs, chips and menus live in the
// address (none is personal data); the search text goes to a server action and never into the address (R48). A row is a link that opens
// the thread (?c=<id>); its name says whether it is unread or starred. The page gives the first 50 (and gives them again when it refreshes);
// Load more and a search add to them here. When the thread marks a conversation read or unread, its "conversations:changed" event updates
// the row's dot here at once.
type Found = { q: string; rows: InboxRow[]; more: boolean };

export function InboxList({ clientId, base, filters, rows, more, counts, selected, tags }: {
  clientId: number;
  base: string;
  filters: InboxFilters;
  rows: InboxRow[];
  more: boolean;
  counts: InboxCounts;
  selected: number | null;
  tags: string[];
}) {
  const router = useRouter();
  const [extra, setExtra] = useState<{ rows: InboxRow[]; more: boolean } | null>(null); // pages loaded after the first
  const [found, setFound] = useState<Found | null>(null); // a search's rows, in place of the list
  const [unread, setUnread] = useState<Map<number, number>>(new Map()); // what the thread said since, by conversation
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [status, setStatus] = useState("");
  const latest = useRef(0);
  const query = useRef(""); // the search as typed, so a change of filters runs it again
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    const heard = (event: Event) => {
      const { id, unread: n } = (event as CustomEvent<{ id: number; unread: number }>).detail;
      setUnread((m) => new Map(m).set(id, n));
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
  const shown = (found?.rows ?? listed).map((r) => fresh.get(r.id) ?? (unread.has(r.id) ? { ...r, unread: unread.get(r.id)! } : r));
  const hasMore = found ? found.more : (extra?.more ?? more);

  async function fetchPage(q: string, after: InboxRow | undefined) {
    const ticket = ++latest.current;
    setBusy(true);
    setProblem("");
    const result = await loadConversations({ clientId, filters, q, before: after ? { at: after.lastAt, id: after.id } : null });
    if (ticket !== latest.current) return null; // a newer search or page was asked for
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
    <div className="flex min-h-0 flex-1 flex-col">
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
            Search conversations by name, phone or email
          </label>
          <input
            id="inbox-q"
            name="q"
            type="search"
            autoComplete="off"
            maxLength={100}
            placeholder="Search name, phone or email"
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
              <li key={row.id}>
                <InboxRowLink row={row} href={inboxHref(base, ui, { c: row.id })} current={row.id === selected} />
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

function InboxRowLink({ row, href, current }: { row: InboxRow; href: string; current: boolean }) {
  const unread = row.unread > 0;
  const Icon = row.channel === "call" && row.preview === "Missed call" ? PhoneMissed : row.channel === "call" && row.preview.startsWith("Voicemail") ? Voicemail : CHANNEL_ICON[row.channel];
  const name = [row.name, unread ? "unread" : null, row.starred ? "starred" : null, `${CHANNEL_WORDS[row.channel]}, ${row.when}`].filter(Boolean).join(", ");
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={current ? "page" : undefined}
      aria-label={`${name}: ${row.preview}`}
      data-unread={unread || undefined}
      data-conversation={row.id}
      className={cn(
        "grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-b px-4 py-3 transition-colors hover:bg-accent",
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
    </Link>
  );
}
