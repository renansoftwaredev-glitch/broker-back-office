import { cityOf } from "@/lib/time";

// What the app shell (sidebar, top bar) needs to know about a client. `pack` reads "HVAC pack v1".
export type SidebarClient = { id: number; name: string; city: string; pack: string | null };

type ClientRow = { id: number; name: string; timezone: string; pack_key: string | null; pack_version: number | null };

// `packs` lists the newest version of a key first, so the first name seen for a key is the current one.
export function toSidebarClients(clients: ClientRow[], packs: { key: string; name: string }[]): SidebarClient[] {
  const names = new Map<string, string>();
  for (const pack of packs) if (!names.has(pack.key)) names.set(pack.key, pack.name);
  return clients.map((client) => ({
    id: client.id,
    name: client.name,
    city: cityOf(client.timezone),
    pack: client.pack_key ? `${names.get(client.pack_key) ?? client.pack_key} pack${client.pack_version ? ` v${client.pack_version}` : ""}` : null,
  }));
}

// True when the user's agency is the demo workspace (agencies.is_demo), read from the client list's `agencies(is_demo)` embed. A to-one
// embed arrives as an object; the generated types also allow a list. An agency with no clients has no row to carry the flag, which is
// fine: the demo seed always makes clients.
export const inDemoAgency = (clients: { agencies?: { is_demo: boolean } | { is_demo: boolean }[] | null }[]): boolean =>
  clients.some((client) => [client.agencies ?? []].flat().some((agency) => agency.is_demo));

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

// The initials of the first two words of a name.
export const monogram = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0]!.toUpperCase())
    .join("");
