import Link from "next/link";
import { AppLink } from "@/components/app-link";
import { PackSummary } from "@/components/pack-sections";
import { StatusBadge } from "@/components/status-badge";
import { buttonVariants } from "@/components/ui/button";
import { canManageBilling, getMemberRoles, rows } from "@/lib/data/load";
import { INTERNAL_PACK_LABEL, PACK_HELP } from "@/lib/packs/describe";
import { isInternalPack, packSchema } from "@/lib/packs/schema";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Packs" };


// Every industry pack, read-only: a card per pack with its newest version. Packs come from the JSON files in the repo (npm run seed:packs).
export default async function PacksPage() {
  const supabase = await createServerSupabase();
  // Highest version first, so the first row seen for a key is its latest version.
  const [result, roles] = await Promise.all([
    supabase.from("packs").select("key, version, name, archetype, definition").order("key").order("version", { ascending: false }),
    getMemberRoles(),
  ]);
  const all = rows(result, "load the packs");
  const latest = new Map<string, (typeof all)[number]>();
  for (const pack of all) if (!latest.has(pack.key)) latest.set(pack.key, pack);
  const packs = [...latest.values()].sort((a, b) => a.name.localeCompare(b.name));
  // An archetype is the key of a base pack, so it is shown by that pack's name.
  const archetypeName = (archetype: string) => latest.get(archetype)?.name ?? archetype;
  const canUse = canManageBilling(roles); // owners and admins create clients

  return (
    <div className="flex flex-col gap-6">
      <h1 className="page-title">Packs</h1>
      <p className="meta max-w-prose">{PACK_HELP.list}</p>
      {packs.length === 0 ? (
        <p className="meta">No packs yet. Run npm run seed:packs to load them.</p>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {packs.map((pack) => {
            const definition = packSchema.safeParse(pack.definition);
            const internal = isInternalPack(pack.definition); // FR33: labelled, and never offered for a new client from here
            return (
              <li key={pack.key} className="card flex min-w-0 flex-col gap-3 p-5">
                <h2 className="section-title break-words">{pack.name}</h2>
                {internal && (
                  <div className="flex flex-col items-start gap-1">
                    <StatusBadge status={INTERNAL_PACK_LABEL} />
                    <p className="meta">{PACK_HELP.internal}</p>
                  </div>
                )}
                <p className="text-sm">{pack.key === pack.archetype ? "This is a base setup." : `Based on: ${archetypeName(pack.archetype)}`}</p>
                {definition.success ? <PackSummary pack={definition.data} /> : <p className="meta">Its contents could not be read.</p>}
                <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
                  <AppLink href={`/packs/${pack.key}/${pack.version}`} className="text-sm font-medium">
                    View setup<span className="sr-only">{` of ${pack.name}`}</span>
                  </AppLink>
                  {canUse && !internal && (
                    <Link href={`/clients/new?pack=${encodeURIComponent(pack.key)}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                      Use this setup<span className="sr-only">{` of ${pack.name}`}</span>
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
