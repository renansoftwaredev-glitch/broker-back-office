import { agencyMenu, clientMenu, clientFooter, hasAudits, type NavItem, settingsFor } from "@/lib/nav";
import { type ModuleAccess, visibleNav } from "@/lib/plans/setup";
import type { SidebarClient } from "@/lib/shell";

// The find-anything palette's index (Task 96c, direction §3.4): pages and settings from the menu, things to do, the client's workflows and
// the clients themselves, matched here in the browser. Contacts and deals come from the database (palette_search, a POST). Client-safe.

export const PALETTE_GROUPS = ["Contacts", "Deals", "Workflows", "Clients", "Pages and settings", "Do something"] as const;
export type PaletteGroup = (typeof PALETTE_GROUPS)[number];
export type PaletteIcon = "contact" | "deal" | "workflow" | "client" | "page" | "settings" | "plus" | "upload" | "message";
// `keywords`: other words for it (a page's synonyms, a thing to do's verbs); `sentence`: a settings page's one line, read only by whole words
// and only when nothing else matches (fix round 2, EN862 N2: "add" is not "address", "new" is not "new numbers")
export type PaletteEntry = { id: string; group: PaletteGroup; label: string; detail?: string; href: string; icon: PaletteIcon; keywords?: string; sentence?: string };

const MAX_QUERY = 100; // palette_search looks at the first 100 characters too

/** The text typed: a leading "/" searches every client the member reaches instead of the current one. */
export function parsePaletteQuery(raw: string): { all: boolean; q: string } {
  const text = raw.trimStart();
  const all = text.startsWith("/");
  return { all, q: (all ? text.slice(1) : text).trim().slice(0, MAX_QUERY) };
}

// Other words people use for a page (glossary §3.6: the screen says one word, but a search should find the others).
const OTHER_WORDS: Record<string, string> = {
  Home: "dashboard start getting started",
  Contacts: "people customers leads",
  Deals: "pipeline pipelines opportunities opportunity board jobs sales",
  Workflows: "automations automation follow-up",
  Payments: "invoices invoice money paid owed transactions",
  Documents: "signatures sign contracts",
  Reviews: "google ratings",
  Connections: "twilio texting sms text email resend google gmail calendar stripe authorize.net webhooks phone numbers a2p",
  "My tasks": "to do todo",
};

// `own`: Trifecta's own account (Prospecting, and the own account's settings pages; Task R6a-7)
type PageContext = { clientId: number | null; funding: boolean; admin: boolean; packKey: string | null; offer: boolean; owner: boolean; demoLine?: boolean; access?: ModuleAccess; own?: boolean };

const fromItem = (item: NavItem, detail: string): PaletteEntry => ({
  id: `page:${item.href}`,
  group: "Pages and settings",
  label: item.label,
  detail,
  href: item.href,
  icon: "page",
  keywords: OTHER_WORDS[item.label],
});

/** Every page and setting the member can open from here, and the things to do. `access`: the client's plan (gated items need it). */
export function pageEntries(ctx: PageContext): PaletteEntry[] {
  const agency = agencyMenu({ offer: ctx.offer, owner: ctx.owner, demoLine: ctx.demoLine }).flatMap((g) => g.items.map((item) => fromItem(item, "Agency")));
  if (ctx.clientId === null) {
    return [...agency, ...(ctx.offer ? [{ id: "do:new-client", group: "Do something" as const, label: "New client", href: "/clients/new", icon: "plus" as const }] : [])];
  }
  const base = `/clients/${ctx.clientId}`;
  const menu = clientMenu(ctx.clientId, { funding: ctx.funding, audits: hasAudits(ctx.packKey, ctx.access), prospecting: ctx.own === true, grants: ctx.funding, grantAdmin: ctx.admin }).flatMap((g) => visibleNav(g.items, ctx.access).map((item) => fromItem(item, g.label ?? "Page")));
  const settings = settingsFor({ admin: ctx.admin, packKey: ctx.packKey, own: ctx.own === true }).flatMap((group) =>
    group.pages.map(
      (page): PaletteEntry => ({
        id: `page:${base}/settings/${page.slug}`,
        group: "Pages and settings",
        label: page.label,
        detail: `Settings · ${group.label}`,
        href: `${base}/settings/${page.slug}`,
        icon: "settings",
        keywords: OTHER_WORDS[page.label],
        sentence: page.does,
      }),
    ),
  );
  const actions: PaletteEntry[] = [
    // fix round 1 (EN860, I2): the words people type for each ("add contact", "create", "upload")
    { id: "do:new-workflow", group: "Do something", label: "New workflow", detail: "Start from a ready-made workflow or build your own", href: `${base}/workflows/new`, icon: "plus", keywords: "add new create workflow automation follow-up" },
    { id: "do:add-contact", group: "Do something", label: "Add a contact", href: `${base}/contacts/new`, icon: "plus", keywords: "add new create contact person lead customer" },
    { id: "do:import", group: "Do something", label: "Import contacts", detail: "From a spreadsheet (CSV)", href: `${base}/contacts/import`, icon: "upload", keywords: "upload import spreadsheet csv excel contacts" },
    { id: "do:texting", group: "Do something", label: "Set up texting", detail: "Settings · Connections", href: `${base}/settings/connections`, icon: "message", keywords: "twilio sms connect" },
  ];
  const settingsHome = fromItem(clientFooter(ctx.clientId)[0]!, "Settings");
  return [...menu, settingsHome, ...settings, ...agency, ...actions];
}

export const workflowEntries = (clientId: number, workflows: { id: number; name: string }[]): PaletteEntry[] =>
  workflows.map((w) => ({ id: `workflow:${w.id}`, group: "Workflows", label: w.name, detail: "Workflow", href: `/clients/${clientId}/workflows/${w.id}`, icon: "workflow" }));

export const clientEntries = (clients: SidebarClient[]): PaletteEntry[] =>
  clients.map((c) => ({ id: `client:${c.id}`, group: "Clients", label: c.name, detail: [c.city, c.pack].filter(Boolean).join(" · "), href: `/clients/${c.id}`, icon: "client" }));

// 0: the name starts with the text; 1: a word of the name does; 2: the name holds it; 3: the detail or another word for it does; 4 (fix
// round 1, EN860 I2): every word typed starts a word of the name, the detail or the other words ("add contact", "connect google"); 5 (fix
// round 2, EN862 N2): every word typed is a whole word of the page's sentence ("holidays").
const LAST_RESORT = 5;
const lower = (text: string | undefined) => (text ?? "").toLocaleLowerCase("en-US");
function rank(entry: PaletteEntry, q: string): number | null {
  const label = lower(entry.label);
  if (label.startsWith(q)) return 0;
  if (label.split(/[\s/·-]+/).some((word) => word.startsWith(q))) return 1;
  if (label.includes(q)) return 2;
  const more = `${lower(entry.detail)} ${lower(entry.keywords)}`;
  if (more.includes(q)) return 3;
  const typed = q.split(/\s+/);
  const own = `${label} ${more}`.split(/[\s/·,()-]+/);
  if (typed.length > 1 && typed.every((word) => own.some((w) => w.startsWith(word)))) return 4;
  const sentence = lower(entry.sentence).split(/[^\p{L}\p{N}'-]+/u);
  if (entry.sentence && typed.every((word) => sentence.includes(word))) return LAST_RESORT;
  return null;
}

/** The entries that match the text, best first. With no text the things to do are all there is; with text they are filtered like the rest
 *  (UI-1, EN858: "lender" offers no unrelated action). A page found only by its sentence is offered only when nothing else is (EN862). */
export function filterEntries(entries: PaletteEntry[], text: string): PaletteEntry[] {
  const q = text.trim().toLocaleLowerCase("en-US");
  if (!q) return entries.filter((e) => e.group === "Do something");
  const ranked = entries
    .flatMap((entry) => {
      const r = rank(entry, q);
      return r === null ? [] : [{ entry, r }];
    })
    .sort((a, b) => a.r - b.r);
  const named = ranked.filter(({ r }) => r < LAST_RESORT);
  return (named.length > 0 ? named : ranked).map(({ entry }) => entry);
}

/** The entries in the palette's group order, each group at most `max` long. */
export function groupEntries(entries: PaletteEntry[], max = 6): { label: PaletteGroup; entries: PaletteEntry[] }[] {
  return PALETTE_GROUPS.flatMap((label) => {
    const mine = entries.filter((e) => e.group === label).slice(0, max);
    return mine.length ? [{ label, entries: mine }] : [];
  });
}
