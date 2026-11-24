"use client";

import { Building2, Check, ChevronDown, ChevronsUpDown } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "cn";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLinkItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { agencyMenu, clientFooter, clientMenu, currentOf, groupOpen, hasAudits, menuHome, NAV_COOKIE, type NavItem, navCookie, readNavCookie } from "@/lib/nav";
import { asksGrantPrograms, asksGrantReview, clientIdIn, clientNav, currentClient, menuClientId, monogram, type SidebarClient, switcherClients } from "@/lib/shell";
import { CONVERSATIONS_CHANGED } from "@/lib/conversations/words";
import { askAttention, askGrantPrograms, askGrantReview, askProspecting, askUnread } from "@/lib/shell-client";

// The ink sidebar. `rail` is the always-present sidebar: it is an icon rail from 768 to 1279 px (labels stay for screen readers, a tooltip
// names each icon) and full width from 1280 px. Without `rail` it is full width at any size (the sheet that opens below 768 px).
// The menu is split by job (Task 96, src/lib/nav.ts): the client switcher decides which tree shows. Inside a client, that client's work,
// with Settings and Agency HQ pinned at the bottom; at agency level, the agency's work and, by role, its admin.
// `offer`: the user is an owner or admin somewhere, so Plans and prices, Team, Audit log and State rules are there.
// `owner`: the user is an owner somewhere, so Incidents is there too (owners only, Funding Task 17).
// `clients`: null when the shell read failed (an unknown list, not an empty one: fix round 1, M2).
// `navGroups`: the groups the person folded or opened (UI-1, EN858: the nav-groups cookie, read by the layout so the menu is drawn as they
// left it).
export function AppSidebar({ clients, offer, owner, demoLine, navGroups }: { clients: SidebarClient[] | null; offer: boolean; owner: boolean; demoLine: boolean; navGroups: Record<string, boolean> }) {
  return (
    // The column stretches to the page's full height (its ink reaches the bottom of a long page); the menu inside stays in view as the page
    // scrolls.
    <aside className="hidden w-18 shrink-0 self-stretch border-r border-sidebar-border bg-sidebar md:block xl:w-64">
      <div className="sticky top-0 h-dvh">
        <SidebarContent clients={clients} rail offer={offer} owner={owner} demoLine={demoLine} navGroups={navGroups} />
      </div>
    </aside>
  );
}

type Current = "page" | "true" | undefined;
// A menu item as drawn. `count`: a number waiting there (approvals for this user, workflows needing attention), shown when above zero and
// part of the link's name with `countWords`.
type Item = { href: string; label: string; icon: NavItem["icon"]; current: Current; count?: number; countWords?: string };

// Client ids whose pages were opened before the layout's client list had them. The refresh is asked for once per id and list, however many
// sidebars (the rail and the sheet) are on the page and however often they render; a new list empties it, so a later visit after another
// refresh asks again (fix round 1, M3(b)). `refreshedList` is the list the set was emptied for: the first sidebar to see a new list empties
// it, the others find it already emptied (QF-1 re-review m1: each emptied it, so two sidebars asked twice).
const refreshedFor = new Set<number>();
let refreshedList: SidebarClient[] | null | undefined;

// A count the sidebar asks the shell for (POST /api/shell, so it never holds up a save), read once per client and page for both sidebars (the
// rail and the sheet are both mounted): the workflows needing attention (the list's "Needs attention" rule counted without building the list,
// countNeedsAttention, EN205) and the unread conversations (Task R4a-1: also read again when the inbox changes one, its
// "conversations:changed" event). A failed read shows no count, never a wrong one.
const asked = new Map<string, { key: string; count: Promise<number> }>();
// Task R6b-4 (carry C231): the Prospecting count, asked only in Trifecta's own account (`on`)
// grant Task 22: the grants Review count, asked only of owners and admins of a funding client; Task 44: the Programs to verify count, of every member
const ASK = { attention: askAttention, unread: askUnread, prospecting: askProspecting, grantReview: askGrantReview, grantPrograms: askGrantPrograms } as const;
function useShellCount(what: keyof typeof ASK, id: number | undefined, pathname: string, on = true): number {
  const [count, setCount] = useState<{ id: number; n: number } | null>(null);
  const [changed, setChanged] = useState(0);
  useEffect(() => {
    if (what !== "unread") return;
    const bump = () => setChanged((n) => n + 1);
    window.addEventListener(CONVERSATIONS_CHANGED, bump);
    return () => window.removeEventListener(CONVERSATIONS_CHANGED, bump);
  }, [what]);
  useEffect(() => {
    if (id === undefined || !on) return;
    const key = `${id} ${pathname} ${changed}`;
    let entry = asked.get(what);
    if (entry?.key !== key) {
      entry = { key, count: ASK[what](id).catch(() => 0) };
      asked.set(what, entry);
    }
    let live = true;
    entry.count.then(
      (n) => live && setCount({ id, n }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [what, id, pathname, changed, on]);
  return on && count && count.id === id ? count.n : 0;
}

// The menu's folded and opened groups (UI-1), one state for the sidebar and the phone's menu (fix round 1, EN860 M5: both stay mounted):
// read from the cookie once in the browser, kept in it on every change (where the layout reads it), and every menu told.
let folds: Record<string, boolean> | null = null;
const foldWatchers = new Set<() => void>();
const readFolds = () => (folds ??= readNavCookie(document.cookie.split("; ").find((c) => c.startsWith(`${NAV_COOKIE}=`))?.slice(NAV_COOKIE.length + 1)));
function keepFolds(state: Record<string, boolean>) {
  folds = state;
  document.cookie = navCookie(state);
  for (const watcher of foldWatchers) watcher();
}
const watchFolds = (watcher: () => void) => {
  foldWatchers.add(watcher);
  return () => void foldWatchers.delete(watcher);
};

export function SidebarContent({ clients, rail, offer, owner, demoLine, navGroups }: {
  clients: SidebarClient[] | null;
  rail: boolean;
  offer: boolean;
  owner: boolean;
  demoLine: boolean; // AIO-1 fix round 1: the Demo line only for an owner of our own agency (demo_line_open)
  navGroups: Record<string, boolean>;
}) {
  const pathname = usePathname();
  // UI-1 (EN858): the folded and opened groups (the server draws them from the layout's read of the cookie); fix round 1 (EN860 I3): the
  // group holding the page folded on this page only, until the page changes
  const saved = useSyncExternalStore(watchFolds, readFolds, () => navGroups);
  const [here, setHere] = useState<{ path: string; label: string | null }>({ path: pathname, label: null });
  // fix round 2 (EN862, N1): a new page forgets it, so coming back (Back, the palette) opens the holding group again
  if (here.path !== pathname && here.label !== null) setHere({ path: pathname, label: null });
  const foldedHere = here.path === pathname ? here.label : null;
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const named = clientIdIn(pathname);
  // The client the address named when this list came: the layout renders it with the page, and the refresh below brings it again. A list
  // read there that lacks the client means the user cannot see it: the agency menu then, not that client's menu of 404s (QA-1 G1).
  const [readFor, setReadFor] = useState({ clients, id: named });
  if (readFor.clients !== clients) setReadFor({ clients, id: named });
  const id = menuClientId(pathname, clients, readFor.id);
  const listed = clients ?? [];
  const client = currentClient(pathname, listed);
  const attentionCount = useShellCount("attention", id, pathname);
  const unreadCount = useShellCount("unread", id, pathname);
  const prospectingCount = useShellCount("prospecting", id, pathname, client?.trifecta === true);
  const grantReviewCount = useShellCount("grantReview", id, pathname, asksGrantReview(client));
  const grantProgramsCount = useShellCount("grantPrograms", id, pathname, asksGrantPrograms(client));
  // The list comes from the (app) layout, which a client-side navigation does not render again, so a client created meanwhile is in the
  // address but not in the list. The pages are built from the address (they answer 404 for a client the user cannot see); the refresh
  // brings the list, and with it the name in the switcher. A list already read for this address needs none, unless it could not be read.
  useEffect(() => {
    if (clients !== refreshedList) {
      refreshedFor.clear();
      refreshedList = clients;
    }
    if (named === undefined || client || (clients !== null && readFor.id === named) || refreshedFor.has(named)) return;
    refreshedFor.add(named);
    router.refresh();
  }, [named, client, clients, readFor.id, router]);
  // Inside a client: its groups, each with only what the client's plan holds (clientNav); a group left empty is not drawn.
  const menu =
    id === undefined
      ? agencyMenu({ offer, owner, demoLine })
      : clientMenu(id, { funding: client?.packKey === "funding", audits: hasAudits(client?.packKey, client?.entitlements), prospecting: client?.trifecta === true, grants: client?.packKey === "funding", grantAdmin: client?.admin === true })
          .map((g) => ({ label: g.label, items: clientNav(g.items, client) }));
  const footer = id === undefined ? [] : clientFooter(id);
  // only the page's menu home is marked, the most specific item (Task 21: Grant customers, not also the Grant Finder above it)
  const home = menuHome(pathname, [...menu.flatMap((g) => g.items), ...footer]);
  const draw = (item: NavItem): Item => ({
    href: item.href,
    label: item.label,
    icon: item.icon,
    current: item.href === home?.href ? currentOf(item, pathname) : undefined,
    count: item.count === "approvals" ? (client?.approvals ?? 0) : item.count === "attention" ? attentionCount : item.count === "unread" ? unreadCount
      : item.count === "prospecting" ? prospectingCount : item.count === "grantReview" ? grantReviewCount : item.count === "grantPrograms" ? grantProgramsCount : 0,
    countWords: item.count === "attention" ? "need attention" : item.count === "unread" ? "unread" : "waiting",
  });
  const groups = menu.map((g) => ({ label: g.label, items: g.items.map(draw) })).filter((g) => g.items.length > 0);
  const links = groups.reduce((n, g) => n + g.items.length, 0);
  const holding = groups.find((g) => g.label !== null && g.items.some((item) => item.current))?.label ?? null;
  const first = groups.find((g) => g.label !== null)?.label ?? null;
  const toggle = (label: string, open: boolean) => {
    keepFolds({ ...readFolds(), [label]: open });
    if (label === holding) setHere({ path: pathname, label: open ? null : label });
  };
  return (
    // UI-1 (EN858): tighter than before (rows of 32 px, smaller gaps), so with its long groups folded a funding client's menu fits 1366x768
    // fix round 1 (EN860 I4): tighter again on a short screen (the `short` variant, at most 700 px tall): rows of 28 px, smaller gaps
    <div ref={root} className="flex h-full min-h-0 flex-col gap-3 bg-sidebar px-3 py-3 text-sidebar-foreground [--ring:var(--sidebar-ring)] short:gap-2 short:py-2">
      <Logo rail={rail} />
      {/* In the sheet (a modal <dialog>, which sits above everything else) the menu has to open inside it to be seen. */}
      {/* Task DS-4: no demo prospect's client is listed (switcherClients) */}
      <ClientSwitcher clients={switcherClients(listed, client)} current={client} rail={rail} menuContainer={rail ? undefined : root} />
      <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col gap-2">
        {/* Only the groups scroll. `relative`: the labels kept for screen readers (sr-only, absolutely placed) stay inside this box, so they
            neither stretch the page below the ink column nor escape the scroll (QA-1 G19, C488). The scrollbar is thin and in the ink's colours,
            its thumb the muted ink (about 6.7:1; fix round 1, I2: a control the page styles needs 3:1 to be seen). */}
        <div className="relative -m-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-1 [scrollbar-color:var(--sidebar-muted)_transparent] [scrollbar-width:thin] short:gap-2">
          {groups.map((group) =>
            group.label === null ? (
              // the top group has no heading on screen; screen readers still hear a name for its list
              <NavGroupList key="top" label={id === undefined ? "Agency" : "Start"} quiet items={group.items} rail={rail} />
            ) : (
              <NavGroupList
                key={group.label}
                label={group.label}
                items={group.items}
                rail={rail}
                open={groupOpen(group.label, { saved, holding, foldedHere, links, first })}
                onToggle={(open) => toggle(group.label!, open)}
              />
            ),
          )}
        </div>
        {/* Pinned at the bottom of a client's menu, outside the scroll (QA-1 G3): its Settings, and Agency HQ, which leaves the client. */}
        {id !== undefined && (
          <div className={cn("relative shrink-0 border-t border-sidebar-border pt-2", rail && "max-xl:pt-4")}>
            <NavGroupList label="Settings and agency" quiet items={footer.map(draw)} rail={rail} />
          </div>
        )}
      </nav>
    </div>
  );
}

function Logo({ rail }: { rail: boolean }) {
  return (
    <Link href="/hq" className={cn("flex h-9 shrink-0 items-center rounded-md", rail && "max-xl:justify-center")}>
      <Image
        src="/brand/logo-horizontal-white.png"
        alt="Trifecta home"
        width={1153}
        height={288}
        sizes="136px" // the drawn width (34 px high): the browser fetches a 256 or 384 px copy, not the 1153 px source
        loading={rail ? "eager" : "lazy"}
        className={cn("h-[34px] w-auto", rail && "max-xl:hidden")}
      />
      {rail && (
        <Image src="/brand/logo-mark-white.png" alt="Trifecta home" width={638} height={523} sizes="42px" loading="eager" className="hidden h-[34px] w-auto max-xl:block" />
      )}
    </Link>
  );
}

function Tile({ name, className }: { name?: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-slot="client-monogram"
      className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg bg-sidebar font-heading text-[0.9375rem] font-semibold text-sidebar-primary", className)}
    >
      {/* a name with no letter ("360") has no monogram: the building icon then (fix round 1, M4) */}
      {(name && monogram(name)) || <Building2 className="size-5" />}
    </span>
  );
}

function ClientSwitcher({
  clients,
  current,
  rail,
  menuContainer,
}: {
  clients: SidebarClient[];
  current: SidebarClient | undefined;
  rail: boolean;
  menuContainer?: React.RefObject<HTMLElement | null>;
}) {
  const detail = (client: SidebarClient) => [client.city, client.pack].filter(Boolean).join(" · ");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={current ? `Switch client. Current client: ${current.name}` : "Choose a client"}
        className={cn(
          "flex w-full shrink-0 items-center gap-3 rounded-lg border border-sidebar-border bg-sidebar-accent p-2 text-left transition-colors hover:border-sidebar-muted",
          rail && "max-xl:justify-center max-xl:border-0 max-xl:bg-transparent max-xl:p-0",
        )}
      >
        <Tile name={current?.name} />
        <span className={cn("flex min-w-0 flex-1 flex-col", rail && "max-xl:hidden")}>
          <span className="truncate text-sm font-semibold text-sidebar-accent-foreground">{current?.name ?? "Choose a client"}</span>
          {current && <span className="truncate text-xs text-sidebar-muted">{detail(current)}</span>}
        </span>
        <ChevronsUpDown aria-hidden="true" className={cn("size-4 shrink-0 text-sidebar-muted", rail && "max-xl:hidden")} />
      </DropdownMenuTrigger>
      {/* The menu is a light surface: inside the ink sheet it takes the page's brass ring back (--brand is the same colour as --ring). */}
      <DropdownMenuContent
        side="bottom"
        align="start"
        sideOffset={6}
        container={menuContainer}
        className="w-72 max-w-(--available-width) [--ring:var(--brand)]"
      >
        {clients.length === 0 ? (
          <DropdownMenuItem disabled>No clients yet</DropdownMenuItem>
        ) : (
          clients.map((client) => (
            <DropdownMenuLinkItem
              key={client.id}
              label={client.name}
              closeOnClick
              aria-current={client.id === current?.id ? "true" : undefined}
              render={<Link href={`/clients/${client.id}`} />}
              className="gap-3 py-2"
            >
              <Tile name={client.name} className="size-9 bg-secondary text-secondary-foreground" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium [overflow-wrap:anywhere]">{client.name}</span>
                <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{detail(client)}</span>
              </span>
              {client.id === current?.id && <Check aria-hidden="true" className="size-4 shrink-0" />}
            </DropdownMenuLinkItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// A group of the menu: a list named by its heading. `quiet`: the heading is for screen readers only (the top group, the pinned items). A named
// group's heading is a button that folds and opens it (UI-1, EN858: `open`, `onToggle`); folded, it shows what waits inside. On the icon
// rail (768 to 1279 px) every group is open and its button is gone: the list keeps its name.
function NavGroupList({ label, items, rail, quiet = false, open = true, onToggle }: {
  label: string;
  items: Item[];
  rail: boolean;
  quiet?: boolean;
  open?: boolean;
  onToggle?: (open: boolean) => void;
}) {
  const id = useId();
  const waiting = items.reduce((n, item) => n + (item.count ?? 0), 0);
  return (
    <div className={cn(rail && "max-xl:not-first:border-t max-xl:not-first:border-sidebar-border max-xl:not-first:pt-4")}>
      {quiet || !onToggle ? (
        <p id={id} className={cn("px-3 pb-1 text-xs font-medium tracking-wide text-sidebar-muted uppercase", rail && "max-xl:sr-only", quiet && "sr-only")}>
          {label}
        </p>
      ) : (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          onClick={() => onToggle(!open)}
          className={cn(
            "flex h-6 w-full items-center gap-1.5 rounded-md px-3 text-left text-xs font-medium tracking-wide text-sidebar-muted uppercase transition-colors hover:text-sidebar-foreground",
            rail && "max-xl:hidden",
          )}
        >
          <span id={id}>{label}</span>
          {!open && waiting > 0 && (
            <>
              <span aria-hidden="true" className="rounded-full bg-sidebar-primary px-1.5 text-xs leading-5 font-semibold tracking-normal text-sidebar normal-case">
                {waiting}
              </span>
              <span className="sr-only"> ({waiting} waiting)</span>
            </>
          )}
          <ChevronDown aria-hidden="true" className={cn("ml-auto size-3.5 shrink-0 transition-transform motion-reduce:transition-none", !open && "-rotate-90")} />
        </button>
      )}
      <ul id={`${id}-list`} aria-labelledby={id} className={cn("flex flex-col", !open && "hidden", !open && rail && "max-xl:flex")}>
        {items.map((item) => (
          <li key={item.href}>
            <NavLink item={item} rail={rail} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function NavLink({ item: { href, label, icon: Icon, current, count, countWords }, rail }: { item: Item; rail: boolean }) {
  const className = cn(
    "flex h-8 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors short:h-7",
    current
      ? "bg-sidebar-accent text-sidebar-accent-foreground shadow-[inset_0_0_0_1px_var(--sidebar-border)]"
      : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
    rail && "max-xl:justify-center max-xl:px-0",
  );
  const content = (
    <>
      <Icon aria-hidden="true" className={cn("size-[18px] shrink-0", current ? "text-sidebar-primary" : "text-sidebar-muted")} />
      <span className={cn("truncate", rail && "max-xl:sr-only")}>{label}</span>
      {!!count && (
        <>
          <span aria-hidden="true" className={cn("ml-auto rounded-full bg-sidebar-primary px-1.5 text-xs leading-5 font-semibold text-sidebar", rail && "max-xl:hidden")}>
            {count}
          </span>
          <span className="sr-only"> ({count} {countWords})</span>
        </>
      )}
    </>
  );
  if (!rail)
    return (
      <Link href={href} aria-current={current} className={className}>
        {content}
      </Link>
    );
  return (
    <Tooltip>
      <TooltipTrigger render={<Link href={href} aria-current={current} className={className} />}>{content}</TooltipTrigger>
      <TooltipContent side="right" className="xl:hidden">
        {count ? `${label} (${count} ${countWords})` : label}
      </TooltipContent>
    </Tooltip>
  );
}
