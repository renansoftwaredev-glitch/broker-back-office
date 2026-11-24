import {
  Archive, Ban, BadgeCheck, Briefcase, Building2, CalendarDays, Crosshair, ChartNoAxesColumn, ChartNoAxesCombined, CircleCheck, ClipboardCheck, Compass, Database, FilePenLine, Gauge, HandCoins, Handshake, Headset, House, Kanban, Landmark, Library, ListChecks, ListTodo, type LucideIcon, MapPinned, MessageSquareText, Package, Receipt, ScanSearch, Search, SearchCheck, ScrollText,
  Settings, ShieldAlert, SquareKanban, Star, Tags, Undo2, UserCog, Users, Workflow,
} from "lucide-react";
import type { ModuleAccess } from "@/lib/plans/setup";
import type { ModuleKey } from "@/lib/proposals/modules";

// The app's menu, by job (Task 96, direction §3.1). The client switcher decides which tree shows: inside a client, that client's work (Home,
// the funding pack's own group, Customers, Automate, Get paid) with Settings and Agency HQ pinned at the bottom; at agency level, the
// agency's work and, by role, its admin. Routes keep their names ("pipelines", "invoices"); only the words on screen change (§3.6).
// Plan gating stays clientNav's (`module`). Pure: the sidebar, the find-anything palette and the tests read the same lists.

// `below`: the item is also the menu home of the pages under it (a contact's page under Contacts). `also`: other address prefixes it is the
// home of (a deal's page under Deals). `count`: which waiting number the sidebar shows on it.
export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  below?: boolean;
  also?: string[];
  module?: ModuleKey;
  count?: "approvals" | "attention" | "unread" | "prospecting" | "grantReview" | "grantPrograms";
};
export type NavGroup = { label: string | null; items: NavItem[] };

/** Audits run only in the agency's own account on the ai-agency pack (Audit Task 8; refresh G7: own account = every module on). */
export const hasAudits = (packKey: string | null | undefined, access: ModuleAccess | undefined): boolean => packKey === "ai-agency" && access?.all === true;

/** One client's menu. `funding`: the client is on the funding pack (its own group; its hub items stay plan-gated). `audits`: hasAudits.
 *  `grants`: show the Grants group (funding clients; the plan's grant_desk gates each item); `grantAdmin`: owners and admins, who also get Review, Sources and Retention
 *  (grant spec §3.3). `prospecting`: Trifecta's own account (the database's private.is_trifecta_account, Task R6a-7, EN458): Find customers, with Prospecting. */
export function clientMenu(clientId: number, { funding, audits = false, prospecting = false, grants = false, grantAdmin = false }: { funding: boolean; audits?: boolean; prospecting?: boolean; grants?: boolean; grantAdmin?: boolean }): NavGroup[] {
  const base = `/clients/${clientId}`;
  return [
    {
      label: null,
      items: [
        { href: base, label: "Home", icon: House },
        // what the CRM did for the client each month (engine Task 91)
        { href: `${base}/results`, label: "Results", icon: ChartNoAxesColumn },
      ],
    },
    // a funding client's own group comes first: it is that business's day (Funding Task 29, spec §9.3)
    ...(funding
      ? [
          {
            label: "Funding",
            items: [
              { href: `${base}/funding`, label: "Funding HQ", icon: ChartNoAxesCombined, also: [`${base}/funding/apply`] }, // F1-4: New application
              { href: `${base}/funding/lenders`, label: "Lenders", icon: HandCoins, below: true, module: "lender_hub" as const },
              { href: `${base}/funding/programs`, label: "Programs", icon: Compass, below: true, module: "lender_hub" as const },
              { href: `${base}/funding/profile`, label: "Broker profile", icon: BadgeCheck, below: true, module: "lender_hub" as const },
              // the partner portal's staff side (Task 94a): partners who refer businesses; not part of the lender hub's plan
              { href: `${base}/funding/partners`, label: "Partners", icon: Handshake, below: true },
            ],
          },
        ]
      : []),
    // grant research and eligibility (grant spec §3.3): Review, Sources and Retention are for owners and admins; the database refuses everyone else
    ...(funding && grants
      ? [
          {
            label: "Grants",
            items: [
              { href: `${base}/grants`, label: "Grant Finder", icon: Search, below: true, module: "grant_desk" as const }, // a grant's page is under it (Task 21)
              { href: `${base}/grants/customers`, label: "Grant customers", icon: Briefcase, below: true, module: "grant_desk" as const },
              // Phase 5 (spec §4.4, Tasks 12 and 13): the agency board with its Deadlines tab, each person's own grant work, and Grant analytics
              // (owners and admins only)
              { href: `${base}/grants/board`, label: "Applications", icon: Kanban, below: true, module: "grant_desk" as const },
              { href: `${base}/grants/my-work`, label: "My grant work", icon: ListTodo, module: "grant_desk" as const },
              ...(grantAdmin ? [{ href: `${base}/grants/analytics`, label: "Grant analytics", icon: ChartNoAxesColumn, module: "grant_desk" as const }] : []),
              // Phase 3 Task 44 (spec §12.2, §16.1): program leads and changed programs, checked against their official page by any staff member;
              // its count is what waits there (grant_program_queue_count)
              { href: `${base}/grants/programs`, label: "Programs to verify", icon: SearchCheck, below: true, module: "grant_desk" as const, count: "grantPrograms" as const },
              // Phase 3 Task 8 (spec §16.1): the official documents and playbooks, searched; every member reads it, owners and admins add and review
              { href: `${base}/grants/knowledge`, label: "Knowledge", icon: Library, module: "grant_desk" as const },
              // Phase 3 Task 46 (spec §12.5): what we cover, by state and kind of program; every member reads it
              { href: `${base}/grants/coverage`, label: "Coverage", icon: MapPinned, module: "grant_desk" as const },
              ...(grantAdmin
                ? [
                    // Task 22: its count is what waits there for an owner or admin
                    { href: `${base}/grants/review`, label: "Review", icon: ClipboardCheck, below: true, module: "grant_desk" as const, count: "grantReview" as const },
                    { href: `${base}/grants/sources`, label: "Sources", icon: Database, below: true, module: "grant_desk" as const },
                    // grant spec §10 (Task 12): owners and admins only, as Review and Sources
                    { href: `${base}/grants/retention`, label: "Retention", icon: Archive, module: "grant_desk" as const },
                  ]
                : []),
            ],
          },
        ]
      : []),
    {
      label: "Customers",
      items: [
        { href: `${base}/contacts`, label: "Contacts", icon: Users, below: true },
        // "Deals" on screen; the board and its tables keep "pipelines" and "opportunities" (direction §3.1)
        { href: `${base}/pipelines`, label: "Deals", icon: SquareKanban, below: true, also: [`${base}/opportunities`] },
        // a prospect's website, listing and phone answers checked before a sales call (Audit Task 8): Trifecta's own account only
        ...(audits ? [{ href: `${base}/business-audits`, label: "Audits", icon: ScanSearch, below: true }] : []),
        // the Calendar (Task R5a-3): a core module (EN368 #5), so every client has it
        { href: `${base}/calendar`, label: "Calendar", icon: CalendarDays, module: "calendar" },
        // the inbox (Task R4a-1): its count is the client's unread conversations; a core module (Ruling EN260), so every client has it
        { href: `${base}/conversations`, label: "Conversations", icon: MessageSquareText, module: "inbox", count: "unread" },
        { href: `${base}/reviews`, label: "Reviews", icon: Star, below: true },
      ],
    },
    // local businesses found each weekday, each with its first email (Task R6a-7, lead engine spec "Screens"): Trifecta's own account only
    // Task R6b-4 (carry C231): its count is what waits for a person: Ready leads and the follow-ups in To review
    ...(prospecting ? [{ label: "Find customers", items: [{ href: `${base}/prospecting`, label: "Prospecting", icon: Crosshair, below: true, count: "prospecting" as const }] }] : []),
    {
      label: "Automate",
      items: [
        { href: `${base}/workflows`, label: "Workflows", icon: Workflow, below: true, count: "attention" },
        // messages workflows wait on before they send them (engine Task 32)
        { href: `${base}/approvals`, label: "Approvals", icon: CircleCheck, below: true, count: "approvals" },
        // past customers who gave marketing consent, emailed; the rest a call list (Task R6a-8, lead engine spec "Win-back audiences")
        { href: `${base}/win-back`, label: "Win-back", icon: Undo2, module: "campaigns" },
      ],
    },
    {
      label: "Get paid",
      items: [
        { href: `${base}/invoices`, label: "Payments", icon: Receipt, below: true },
        { href: `${base}/documents`, label: "Documents", icon: FilePenLine, below: true },
      ],
    },
  ];
}

/** Pinned at the bottom of a client's menu. Agency HQ leaves the client. */
export const clientFooter = (clientId: number): NavItem[] => [
  { href: `/clients/${clientId}/settings`, label: "Settings", icon: Settings, below: true },
  { href: "/hq", label: "Agency HQ", icon: Gauge },
];

/** The agency's menu. `offer`: an owner or admin somewhere (Plans and prices, Team, Records and compliance); `owner`: Incidents too.
 *  `demoLine`: the Sales group's Demo line (Task DS-4, demo-sprint-spec.md §2 D-b, D-c: owners only; the home of every page under
 *  /agency/demo), only for an owner of our own agency (AIO-1 fix round 1: demo_line_open, as the page and Start ask it). */
export function agencyMenu({ offer, owner, demoLine = false }: { offer: boolean; owner: boolean; demoLine?: boolean }): NavGroup[] {
  return [
    {
      label: null,
      items: [
        { href: "/hq", label: "HQ", icon: Gauge, also: ["/alerts"] },
        { href: "/clients", label: "Clients", icon: Building2, also: ["/clients/new"] },
        { href: "/tasks", label: "My tasks", icon: ListChecks },
      ],
    },
    ...(owner && demoLine ? [{ label: "Sales", items: [{ href: "/agency/demo", label: "Demo line", icon: Headset, below: true }] }] : []),
    {
      label: "Run the agency",
      items: [
        ...(offer
          ? [
              { href: "/agency/offer", label: "Plans and prices", icon: Tags },
              { href: "/agency/team", label: "Team", icon: UserCog },
            ]
          : []),
        { href: "/packs", label: "Industry packs", icon: Package, below: true },
      ],
    },
    ...(offer
      ? [
          {
            label: "Records and compliance",
            items: [
              { href: "/agency/audit", label: "Audit log", icon: ScrollText },
              { href: "/agency/state-rules", label: "State rules", icon: Landmark },
              // the sites that asked the audit's reader not to read them (Audit Task 8)
              { href: "/agency/site-optouts", label: "Site opt-outs", icon: Ban },
              ...(owner ? [{ href: "/agency/incidents", label: "Incidents", icon: ShieldAlert }] : []),
            ],
          },
        ]
      : []),
  ];
}

// ---- Folding (UI-1, EN858; fix round 1, EN860 I3, I4): each named group of the menu folds and unfolds, and the person's choice is kept in
// one cookie for a year, so the server draws the menu as they left it. The group holding the page opens on arrival whatever was saved, and
// folds for that view only (`foldedHere`). With no choice, a short menu is open; a long one (more than FOLD_ABOVE links above Settings: a
// funding client's, Trifecta's own) opens only the group holding the page, or on a page none holds the first, so it fits a 1366x768
// laptop's page (about 650 px).
export const NAV_COOKIE = "nav-groups";
const FOLD_ABOVE = 13;

/** Whether a named group is open. `holding`: the group whose link is the page (null: none); `first`: the menu's first named group. */
export function groupOpen(
  label: string,
  { saved, holding, foldedHere, links, first }: { saved: Record<string, boolean>; holding: string | null; foldedHere: string | null; links: number; first: string | null },
): boolean {
  if (label === holding) return foldedHere !== label;
  return saved[label] ?? (links <= FOLD_ABOVE || (holding === null && label === first));
}

/** The cookie's value as written by navCookie (URL-encoded or not): group label to open; anything else is dropped. */
export function readNavCookie(raw: string | undefined): Record<string, boolean> {
  try {
    const value: unknown = JSON.parse(raw?.startsWith("%") ? decodeURIComponent(raw) : (raw ?? ""));
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, open]) => typeof open === "boolean")) as Record<string, boolean>;
  } catch {
    return {};
  }
}

/** The Set-Cookie line (document.cookie) that keeps the choices. */
export const navCookie = (state: Record<string, boolean>): string => `${NAV_COOKIE}=${encodeURIComponent(JSON.stringify(state))}; Path=/; Max-Age=31536000; SameSite=Lax`;

/** "page" on the item's own page; "true" on a page it is the menu home of; undefined elsewhere. */
export function currentOf(item: Pick<NavItem, "href" | "below" | "also">, pathname: string): "page" | "true" | undefined {
  if (pathname === item.href) return "page";
  const under = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  if ((item.below && under(item.href)) || item.also?.some(under)) return "true";
  return undefined;
}

/** The menu item a page belongs to (itself or its parent), or undefined when no item is. The most specific one wins (Lenders over Funding HQ). */
export function menuHome(pathname: string, items: NavItem[]): NavItem | undefined {
  const matches = items.filter((item) => currentOf(item, pathname) !== undefined);
  return matches.sort((a, b) => b.href.length - a.href.length)[0];
}

// ---- Settings (Task 96f, direction §3.5): a home grouped by job instead of a row of 15 tabs. One list feeds the home, its sub-menu, the
// palette and the route test. `admin`: owners and admins only (today's Access, Billing and Plan tabs); `packs`: only on those packs.

// `own`: Trifecta's own account only (the database's private.is_trifecta_account, Task R6c-2 fix round 1). `ai`: an AI page, never for a
// funding or credit-repair client but a funding client of Trifecta's own agency (Ruling EN970; aiOff in src/lib/automation/content.ts).
export type SettingsPage = { slug: string; label: string; does: string; admin?: boolean; packs?: readonly string[]; notPacks?: readonly string[]; money?: boolean; own?: boolean; ai?: boolean };
export type SettingsGroup = { label: string; pages: SettingsPage[] };

const FUNDING_AND_CREDIT = ["funding", "credit-repair"] as const;

export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    label: "Business",
    pages: [
      { slug: "locations", label: "Locations", does: "Each location's address, phone number and time zone." },
      // Task R4c-2 (EN339): when the business answers; Auto-pilot replies only inside these hours
      { slug: "business-hours", label: "Business hours", does: "When the business is open each week. Closed days count as closed." },
      { slug: "closed-days", label: "Closed days", does: "Holidays and time off, once or every year." },
      // Task R5a-2: calendars, services and everyone's hours for owners and admins; each person's own hours for everyone
      { slug: "calendars", label: "Calendars", does: "Booking calendars, the services customers book, the hours each is open and the booking rules.", admin: true },
      { slug: "my-availability", label: "My availability", does: "The hours you take bookings on this client, and your days off." },
      // Task R5c-4: each person's own appointment alerts by email and by text, and the cell a code checked
      { slug: "my-alerts", label: "My appointment alerts", does: "Which booking changes reach you by email and by text. Yours alone, on every client." },
      // Task R5c-3: each person's own Google Calendar on this client: their bookings in it (with Meet links), their busy times kept out
      { slug: "my-calendar", label: "My calendar", does: "Your own Google Calendar: your bookings go into it, with Meet links, and its busy times stay out of your booking times." },
      { slug: "registrations", label: "State registrations", does: "Where the business is registered, with renewal dates and bonds.", packs: FUNDING_AND_CREDIT },
    ],
  },
  {
    label: "Sales setup",
    pages: [
      { slug: "pipelines", label: "Pipelines", does: "The stages a deal moves through." },
      { slug: "fields", label: "Fields", does: "Extra details kept on contacts and deals." },
      { slug: "tags", label: "Tags", does: "The labels that sort contacts." },
      { slug: "scoring", label: "Scoring", does: "Points for what contacts do, added up into one score." },
    ],
  },
  {
    label: "Messages and connections",
    pages: [
      { slug: "connections", label: "Connections", does: "Texting, email, calendar, payments and webhooks, with phone numbers and texting registration." },
      // Task R4b-4 (EN345): not for credit repair, whose texts go through GoHighLevel only (no Twilio numbers); Ruling EN962: funding has it
      { slug: "phone-numbers", label: "Phone numbers", does: "The numbers this business texts and calls from: names, the default, call settings and new numbers.", notPacks: ["credit-repair"] },
      { slug: "saved-replies", label: "Saved replies", does: "Short replies to insert by typing / when you write to a customer." },
      // Task R4c-2: never for funding and credit repair (their texts are status only, and AI replies are never theirs); Ruling EN970: but ours
      { slug: "ai-replies", label: "AI replies", does: "Auto-pilot for texts, and a suggested reply when a text comes in.", ai: true },
      { slug: "my-calls", label: "My calls", does: "The cell we ring when you press Call. Yours alone, on every client." },
    ],
  },
  {
    // AIO-1 B3, B4: one press turns all AI off for the client, and what AI ran with its cost; owners and admins, on every pack
    label: "AI",
    pages: [
      { slug: "ai", label: "AI", does: "Turn all AI off for this client with one press, and see what AI ran, when, whether it worked and what it cost.", admin: true },
    ],
  },
  {
    label: "Receptionist",
    pages: [
      // Task RXc-1: what the receptionist answers callers from; owners and admins only (the database lets staff add questions and notes, off);
      // never for funding and credit repair, which have no receptionist (RC001); Ruling EN970: but our own agency's funding client
      { slug: "receptionist-knowledge", label: "Knowledge", does: "What the receptionist tells callers: questions and answers, notes and pages of your website.", admin: true, ai: true },
    ],
  },
  {
    label: "Prospecting",
    pages: [
      // Task R6c-2: Trifecta's own account's outreach domains and mailboxes; never another account's menu (fix round 1, EN456 I1; the database
      // refuses any other account, OB001)
      { slug: "sending", label: "Sending", does: "Where prospecting email comes from: the outreach domains, their mailboxes and what each may send.", own: true },
      // Task R6a-7 (Screen decision 14, EN458): the only page that names the data's providers, with the company facts and the credits
      { slug: "data-sources", label: "Data sources", does: "Where prospecting data comes from, what each source may be used for, and the facts emails may state about Trifecta.", own: true },
    ],
  },
  {
    label: "Payments",
    pages: [
      { slug: "payments", label: "Payment settings", does: "Which account takes payments, and what invoices say by default.", admin: true },
    ],
  },
  {
    label: "Team and access",
    pages: [
      { slug: "access", label: "Access", does: "Who on the team reaches this client, and what they may see.", admin: true },
      { slug: "authorizations", label: "Authorizations", does: "The authorization texts customers sign.", admin: true, packs: FUNDING_AND_CREDIT },
      { slug: "vault-log", label: "Vault log", does: "Who opened stored identity documents, and why.", admin: true, packs: FUNDING_AND_CREDIT },
    ],
  },
  {
    label: "Plan and billing",
    pages: [
      { slug: "plan", label: "Plan", does: "The plan, add-ons and what is switched on now.", admin: true },
      { slug: "billing", label: "Billing", does: "The monthly fee and this month's AI use.", admin: true },
    ],
  },
  {
    label: "Import and sync",
    pages: [
      { slug: "ghl", label: "GoHighLevel", does: "The GoHighLevel account this client's data comes from." },
      { slug: "sync", label: "Sync", does: "Bring contacts, deals and tasks in from GoHighLevel." },
    ],
  },
];

/** The settings groups this member sees on this client: pages for other packs, owner-and-admin pages for staff, and Trifecta's own account's
 *  pages on any other account (`own`) are left out. `ownAgency`: the client is one of Trifecta's own agency's (Ruling EN970), so a funding
 *  one has the AI pages. */
export function settingsFor({ admin, packKey, own = false, ownAgency = false }: { admin: boolean; packKey: string | null; own?: boolean; ownAgency?: boolean }): SettingsGroup[] {
  // aiOff's rule, kept here so the menu (and the palette in the browser) pulls in no content checks; tests/unit/funding/own-agency.test.ts
  const aiOff = packKey !== null && (FUNDING_AND_CREDIT as readonly string[]).includes(packKey) && !(ownAgency && packKey === "funding");
  return SETTINGS_GROUPS.map((group) => ({
    label: group.label,
    pages: group.pages.filter(
      (page) =>
        (!page.admin || admin) && (!page.own || own) && (!page.packs || (packKey !== null && page.packs.includes(packKey))) && !(packKey !== null && page.notPacks?.includes(packKey)) &&
        !(page.ai && aiOff),
    ),
  })).filter((group) => group.pages.length > 0);
}

// ---- Words (Task 96g, direction §3.6): one word per thing on screen. The menu never uses a word the glossary replaced.
export const REPLACED_WORDS = ["Dashboard", "Pipelines", "Opportunities", "Opportunity", "Invoices", "Trigger", "Template", "Templates", "All clients", "Workspace"] as const;
