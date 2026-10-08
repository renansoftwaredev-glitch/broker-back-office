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

// The client whose pages the address belongs to, if the user can see it.
export function currentClient(pathname: string, clients: SidebarClient[]): SidebarClient | undefined {
  const id = /^\/clients\/(\d+)(?:\/|$)/.exec(pathname)?.[1];
  return id === undefined ? undefined : clients.find((client) => client.id === Number(id));
}

// The initials of the first two words of a name.
export const monogram = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0]!.toUpperCase())
    .join("");
