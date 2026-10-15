import { Package, Plus } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { type PackItem, PackList } from "@/components/pack-list";
import { buttonVariants } from "@/components/ui/button";
import { canManageBilling, getClients, getMemberRoles, rows } from "@/lib/data/load";
import { PACK_HELP, packHelps } from "@/lib/packs/describe";
import { HELD_PACKS, isInternalPack, packSchema } from "@/lib/packs/schema";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Industry packs" };

// Every pack, read-only, at its newest version (Task 98-1a): industries as cards, the base setups as rows, Trifecta's own packs closed at the
// bottom. "In use" counts the viewer's clients on each pack (clients.pack_key, through row-level security). Packs come from the JSON files in
// the repo (npm run seed:packs).
export default async function PacksPage() {
  const supabase = await createServerSupabase();
  // Highest version first, so the first row seen for a key is its latest version.
  const [result, roles, clientRows] = await Promise.all([
    supabase.from("packs").select("key, version, name, archetype, definition").order("key").order("version", { ascending: false }),
    getMemberRoles(),
    getClients(),
  ]);
  const all = rows(result, "load the packs");
  const latest = new Map<string, (typeof all)[number]>();
  for (const pack of all) if (!latest.has(pack.key)) latest.set(pack.key, pack);
  const inUse = new Map<string, number>();
  // active clients only (review M-7): an archived client no longer uses its pack
  for (const client of rows(clientRows, "load the clients")) if (client.pack_key && client.status === "active") inUse.set(client.pack_key, (inUse.get(client.pack_key) ?? 0) + 1);
  const canCreate = canManageBilling(roles); // owners and admins create clients

  const packs: PackItem[] = [...latest.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((pack) => {
      const parsed = packSchema.safeParse(pack.definition);
      if (!parsed.success) console.error("could not read a pack definition", { key: pack.key, version: pack.version });
      const def = parsed.data;
      const internal = isInternalPack(pack.definition); // FR33: never offered for a new client from here
      return {
        key: pack.key,
        version: pack.version,
        name: pack.name,
        group: internal ? "internal" : pack.key === pack.archetype ? "base" : "industry",
        helps: def ? packHelps(def).map((help, i) => ({ title: help.title, full: def.roi!.estimates[i]!.need })) : [],
        workflows: Object.keys(def?.workflows ?? {}).length,
        pipelines: def?.pipelines.length ?? 0,
        fields: def?.fields.length ?? 0,
        clients: inUse.get(pack.key) ?? 0,
        canUse: canCreate && !internal && !HELD_PACKS.includes(pack.key),
      };
    });

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        title="Industry packs"
        intro={PACK_HELP.list}
        actions={
          canCreate && (
            <Link
              href="/clients/new"
              data-pinned-bar
              className={`${buttonVariants()} max-md:fixed max-md:inset-x-4 max-md:bottom-4 max-md:z-20 max-md:h-12 max-md:shadow-md`}
            >
              <Plus aria-hidden="true" />
              New client
            </Link>
          )
        }
      />
      {packs.length === 0 ? (
        <EmptyState icon={Package} title="No packs yet">Run npm run seed:packs to load them.</EmptyState>
      ) : (
        <PackList packs={packs} internalNote={PACK_HELP.internal} />
      )}
    </div>
  );
}
