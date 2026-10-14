"use client";

import {
  BadgeCheck, Building2, ChartNoAxesCombined, Check, ChevronsUpDown, CircleCheck, Compass, FilePenLine, Gauge, HandCoins, Landmark, LayoutDashboard, ListChecks, type LucideIcon, Package, Receipt, ScrollText, Settings, ShieldAlert, SquareKanban, Tags,
  UserCog, Users, Workflow,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef } from "react";
import { cn } from "cn";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLinkItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ModuleKey } from "@/lib/proposals/modules";
import { clientIdIn, clientNav, currentClient, monogram, type SidebarClient } from "@/lib/shell";

// The ink sidebar. `rail` is the always-present sidebar: it is an icon rail from 768 to 1279 px (labels stay for screen readers, a tooltip
// names each icon) and full width from 1280 px. Without `rail` it is full width at any size (the sheet that opens below 768 px).
// `offer`: the user is an owner or admin somewhere, so Plans and prices, Team, Audit log and State rules are in the Agency group.
// `owner`: the user is an owner somewhere, so Incidents is there too (owners only, Funding Task 17).
export function AppSidebar({ clients, offer, owner }: { clients: SidebarClient[]; offer: boolean; owner: boolean }) {
  return (
    <aside className="sticky top-0 hidden h-dvh w-18 shrink-0 border-r border-sidebar-border bg-sidebar md:block xl:w-64">
      <SidebarContent clients={clients} rail offer={offer} owner={owner} />
    </aside>
  );
}

type Current = "page" | "true" | undefined;
// `module`: the item shows only when the client's plan holds it (spec §8); an item without one is always shown. `count`: a number waiting
// there (Approvals, engine Task 32), shown when above zero and part of the link's name.
type Item = { href: string; label: string; icon: LucideIcon; current: Current; module?: ModuleKey; count?: number };

// Client ids whose pages were opened before the layout's client list had them. The refresh is asked for once per id, however many
// sidebars (the rail and the sheet) are on the page and however often they render.
const refreshedFor = new Set<number>();

export function SidebarContent({ clients, rail, offer, owner }: { clients: SidebarClient[]; rail: boolean; offer: boolean; owner: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const id = clientIdIn(pathname);
  const client = currentClient(pathname, clients);
  // The list comes from the (app) layout, which a client-side navigation does not render again, so a client created meanwhile is in the
  // address but not in the list. The pages are built from the address (they answer 404 for a client the user cannot see); the refresh
  // brings the list, and with it the name in the switcher.
  useEffect(() => {
    if (id === undefined || client || refreshedFor.has(id)) return;
    refreshedFor.add(id);
    router.refresh();
  }, [id, client, router]);
  // "page" on the page itself; "true" on a page below it (or, for a section, anywhere in it).
  const mark = (href: string, below = false): Current => (pathname === href ? "page" : below && pathname.startsWith(`${href}/`) ? "true" : undefined);
  const base = `/clients/${id}`;
  const clientItems: Item[] =
    id === undefined
      ? []
      : [
          // a funding client's Funding HQ comes first (Funding Task 29, spec §9.3)
          ...(client?.packKey === "funding" ? [{ href: `${base}/funding`, label: "Funding HQ", icon: ChartNoAxesCombined, current: mark(`${base}/funding`) }] : []),
          { href: base, label: "Dashboard", icon: LayoutDashboard, current: mark(base) },
          { href: `${base}/contacts`, label: "Contacts", icon: Users, current: mark(`${base}/contacts`, true) },
          { href: `${base}/pipelines`, label: "Pipelines", icon: SquareKanban, current: mark(`${base}/pipelines`, true) },
          { href: `${base}/workflows`, label: "Workflows", icon: Workflow, current: mark(`${base}/workflows`, true) },
          // messages workflows wait on before they send them (engine Task 32), with how many wait for this user
          { href: `${base}/approvals`, label: "Approvals", icon: CircleCheck, current: mark(`${base}/approvals`), count: client?.approvals ?? 0 },
          // documents sent for signature (engine Task 84b)
          { href: `${base}/documents`, label: "Documents", icon: FilePenLine, current: mark(`${base}/documents`, true) },
          // the client's invoices, their totals and its payments (engine Task 34a)
          { href: `${base}/invoices`, label: "Invoices", icon: Receipt, current: mark(`${base}/invoices`, true) },
          // a funding client's lenders (Funding Task 21), program hub and broker profile (Task 22); not on credit-repair or any other pack,
          // and only when the client's plan holds the lender hub (plans spec §9.4)
          ...(client?.packKey === "funding"
            ? [
                { href: `${base}/funding/lenders`, label: "Lenders", icon: HandCoins, current: mark(`${base}/funding/lenders`, true), module: "lender_hub" as const },
                { href: `${base}/funding/programs`, label: "Programs", icon: Compass, current: mark(`${base}/funding/programs`), module: "lender_hub" as const },
                { href: `${base}/funding/profile`, label: "Broker profile", icon: BadgeCheck, current: mark(`${base}/funding/profile`), module: "lender_hub" as const },
              ]
            : []),
          {
            href: `${base}/settings/locations`,
            label: "Settings",
            icon: Settings,
            current: pathname.startsWith(`${base}/settings/`) ? "true" : undefined,
          },
        ];
  const workspace = clientNav(clientItems, client);
  const agency: Item[] = [
    { href: "/hq", label: "HQ", icon: Gauge, current: mark("/hq") },
    { href: "/clients", label: "All clients", icon: Building2, current: mark("/clients") },
    { href: "/tasks", label: "My tasks", icon: ListChecks, current: mark("/tasks") },
    { href: "/packs", label: "Industry packs", icon: Package, current: mark("/packs", true) },
    ...(offer
      ? [
          { href: "/agency/offer", label: "Plans and prices", icon: Tags, current: mark("/agency/offer") },
          { href: "/agency/team", label: "Team", icon: UserCog, current: mark("/agency/team") },
          { href: "/agency/audit", label: "Audit log", icon: ScrollText, current: mark("/agency/audit") },
          { href: "/agency/state-rules", label: "State rules", icon: Landmark, current: mark("/agency/state-rules") },
        ]
      : []),
    ...(owner ? [{ href: "/agency/incidents", label: "Incidents", icon: ShieldAlert, current: mark("/agency/incidents") }] : []),
  ];
  return (
    <div ref={root} className="flex h-full min-h-0 flex-col gap-4 bg-sidebar px-3 py-4 text-sidebar-foreground [--ring:var(--sidebar-ring)]">
      <Logo rail={rail} />
      {/* In the sheet (a modal <dialog>, which sits above everything else) the menu has to open inside it to be seen. */}
      <ClientSwitcher clients={clients} current={client} rail={rail} menuContainer={rail ? undefined : root} />
      <nav aria-label="Main" className="-m-1 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-1">
        {workspace.length > 0 && <NavGroup label="Workspace" items={workspace} rail={rail} />}
        <NavGroup label="Agency" items={agency} rail={rail} />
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
      {name ? monogram(name) : <Building2 className="size-5" />}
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

function NavGroup({ label, items, rail }: { label: string; items: Item[]; rail: boolean }) {
  const id = useId();
  return (
    <div className={cn(rail && "max-xl:not-first:border-t max-xl:not-first:border-sidebar-border max-xl:not-first:pt-4")}>
      <p id={id} className={cn("px-3 pb-1.5 text-xs font-medium tracking-wide text-sidebar-muted uppercase", rail && "max-xl:sr-only")}>
        {label}
      </p>
      <ul aria-labelledby={id} className="flex flex-col gap-0.5">
        {items.map((item) => (
          <li key={item.href}>
            <NavLink item={item} rail={rail} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function NavLink({ item: { href, label, icon: Icon, current, count }, rail }: { item: Item; rail: boolean }) {
  const className = cn(
    "flex h-9 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors",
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
          <span className="sr-only"> ({count} waiting)</span>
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
        {count ? `${label} (${count} waiting)` : label}
      </TooltipContent>
    </Tooltip>
  );
}
