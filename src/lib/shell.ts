import { hasModule, type ModuleAccess, visibleNav } from "@/lib/plans/setup";
import type { ModuleKey } from "@/lib/proposals/modules";
import { cityOf } from "@/lib/time";

// What the app shell (sidebar, top bar) needs to know about a client. `pack` is the industry, "HVAC" (QA-1 G24: never the pack's version, as
// the Clients list); `packKey` is the pack's key
// ("funding" shows the Lenders link). `demo`: the client's agency is the demo workspace (agencies.is_demo). `entitlements`: the
// modules the client's plan turns on (never its usage counts: these props reach the browser), filled by the (app) layout; absent when it
// could not be read, which leaves the core items only. `approvals`: the approvals waiting for this user in the client (engine Task 32).
// `admin`: the user is an owner or admin of this client's agency (the owner-and-admin settings, Task 96 review M5); filled by the layout.
// `trifecta`: the client is Trifecta's own account (the database's private.is_trifecta_account): its menu has Prospecting (Task R6a-7).
// `prospect`: the client is a demo prospect's, on the owner's demo line (Task DS-4); the switcher leaves it out (switcherClients).
export type SidebarClient = {
  id: number;
  name: string;
  city: string;
  pack: string | null;
  packKey: string | null;
  demo: boolean;
  entitlements?: ModuleAccess;
  approvals?: number;
  admin?: boolean;
  trifecta?: boolean;
  prospect?: boolean;
};

// `agencies` is the `agencies(is_demo)` embed of the client list read (src/lib/data/load.ts): an object, or a list in the generated types.
type ClientRow = {
  id: number;
  agency_id?: number;
  name: string;
  timezone: string;
  pack_key: string | null;
  pack_version: number | null;
  agencies?: { is_demo: boolean } | { is_demo: boolean }[] | null;
};

// `packs` lists the newest version of a key first, so the first name seen for a key is the current one. `prospects`: the clients of the
// owner's demo prospects (Task DS-4).
export function toSidebarClients(clients: ClientRow[], packs: { key: string; name: string }[], prospects: ReadonlySet<number> = new Set()): SidebarClient[] {
  const names = new Map<string, string>();
  for (const pack of packs) if (!names.has(pack.key)) names.set(pack.key, pack.name);
  return clients.map((client) => ({
    id: client.id,
    name: client.name,
    city: cityOf(client.timezone),
    pack: client.pack_key ? (names.get(client.pack_key) ?? client.pack_key) : null,
    packKey: client.pack_key,
    demo: [client.agencies ?? []].flat().some((agency) => agency.is_demo),
    ...(prospects.has(client.id) && { prospect: true }),
  }));
}

// Task DS-4 (demo-sprint-spec.md §8, §12 risk 4): the clients the switcher lists. A demo prospect's client is left out, so no prospect's name
// shows on a screen share; the one whose page is open stays, so its own pages keep their name.
export const switcherClients = (clients: SidebarClient[], current: SidebarClient | undefined): SidebarClient[] =>
  clients.filter((client) => !client.prospect || client.id === current?.id);

// The id in a client page's address (/clients/12, /clients/12/contacts/7), whether or not the user's client list holds it yet.
export function clientIdIn(pathname: string): number | undefined {
  const id = Number(/^\/clients\/(\d+)(?:\/|$)/.exec(pathname)?.[1]);
  return Number.isSafeInteger(id) ? id : undefined;
}

// The listed client whose pages the address belongs to. The list comes from the (app) layout, which Next does not render again on a
// client-side navigation, so a client created meanwhile (another tab, another person) is in the address but not in the list.
export function currentClient(pathname: string, clients: SidebarClient[]): SidebarClient | undefined {
  const id = clientIdIn(pathname);
  return id === undefined ? undefined : clients.find((client) => client.id === id);
}

// The client whose menu the sidebar draws (QA-1 G1): the one in the address, unless the client list, read while the address named that client
// (`readFor`: with the page itself, or by the sidebar's one refresh), does not hold it. The user cannot see that client then, so the agency
// menu is drawn, not a menu of links that each answer 404. Before such a read the client may simply be new (made in another tab). A list
// that could not be read (null: the shell read failed) proves nothing, so the client's menu stays (fix round 1, M2).
export function menuClientId(pathname: string, clients: SidebarClient[] | null, readFor: number | undefined): number | undefined {
  const id = clientIdIn(pathname);
  return id !== undefined && clients !== null && id === readFor && !clients.some((client) => client.id === id) ? undefined : id;
}

// A client's menu: only the items with no module, or whose module the client's plan holds (spec §8). A client the list does not hold yet
// has no entitlements, so it gets the core items only.
export const clientNav = <T extends { module?: ModuleKey }>(items: T[], client: SidebarClient | undefined): T[] => visibleNav(items, client?.entitlements);

// Grant intelligence Task 22 fix round 1 (review 1, Minor 9): the grants Review count is asked for only where its item shows: an owner or
// admin of a funding client whose plan has the grant desk (no plan read: not asked)
export const asksGrantReview = (client: SidebarClient | undefined): boolean => client?.admin === true && asksGrantPrograms(client);
// Phase 3 Task 44: the Programs to verify count, for every member, where its item shows: a funding client whose plan has the grant desk
export const asksGrantPrograms = (client: SidebarClient | undefined): boolean =>
  client?.packKey === "funding" && client.entitlements !== undefined && hasModule(client.entitlements, "grant_desk");

// Whether the top bar shows the "Demo data" badge. On a client's page it follows that client's own agency. On the agency-level pages (HQ,
// All clients, My tasks, Packs) the page lists every client the user can reach, so the badge shows only when all of them are demo clients:
// a user who reaches both a demo and a real agency (which the demo guide forbids) never sees real data under the badge or demo data
// pretending to be real. A client page whose client is not in the list yet (made in another tab) shows no badge. An agency with no
// clients has no row to carry the flag, which is fine: the demo seed always makes clients.
export function showDemoBadge(pathname: string, clients: SidebarClient[]): boolean {
  if (clientIdIn(pathname) !== undefined) return currentClient(pathname, clients)?.demo === true;
  return clients.length > 0 && clients.every((client) => client.demo);
}

// The initials of the first two words of a name: each word's first letter, past any punctuation ("TD" for "Trifecta (Demo)", QA-1 G24); a
// word with no letter ("&", "123") is skipped.
export const monogram = (name: string): string =>
  name
    .split(/\s+/)
    .map((word) => /\p{L}/u.exec(word)?.[0])
    .filter((letter) => letter !== undefined)
    .slice(0, 2)
    .map((letter) => letter.toUpperCase())
    .join("");
