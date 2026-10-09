import Link from "next/link";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { PackFields, PackKeepInMind, PackPipelines, PackSavedLists, PackSummary, PackTags } from "@/components/pack-sections";
import { buttonVariants } from "@/components/ui/button";
import { canManageBilling, getMemberRoles, row, rows } from "@/lib/data/load";
import { positiveInt } from "@/lib/ids";
import { PACK_HELP } from "@/lib/packs/describe";
import { packSchema } from "@/lib/packs/schema";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Pack" };

export default async function PackPage({ params }: PageProps<"/packs/[key]/[version]">) {
  const route = await params;
  const version = positiveInt(route.version) ?? notFound();
  const supabase = await createServerSupabase();
  const pack =
    row(
      await supabase.from("packs").select("name, archetype, definition, published_at").eq("key", route.key).eq("version", version).maybeSingle(),
      "load the pack",
    ) ?? notFound();
  const [versionRows, archetypeRow, roles] = await Promise.all([
    supabase.from("packs").select("version").eq("key", route.key).order("version", { ascending: false }),
    supabase.from("packs").select("name").eq("key", pack.archetype).order("version", { ascending: false }).limit(1).maybeSingle(),
    getMemberRoles(),
  ]);
  const versions = rows(versionRows, "load the pack versions");
  const archetype = row(archetypeRow, "load the pack archetype")?.name ?? pack.archetype; // a base pack's key is its archetype
  const definition = packSchema.safeParse(pack.definition);
  if (!definition.success) console.error("could not read a pack definition", { key: route.key, version });
  // The new-client form offers each pack's newest version, so only that version's page offers it. Owners and admins create clients.
  const canUse = canManageBilling(roles) && versions[0]?.version === version;
  const published = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(pack.published_at));

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <nav aria-label="Breadcrumb" className="meta flex flex-wrap items-center gap-2">
        <AppLink href="/packs">Packs</AppLink>
        <span aria-hidden="true">/</span>
        <span>{pack.name}</span>
      </nav>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="page-title min-w-0 break-words">{`${pack.name} setup`}</h1>
          <p>{PACK_HELP.page}</p>
          <p className="text-sm">{route.key === pack.archetype ? "This is a base setup." : `Based on: ${archetype}`}</p>
          <p className="meta">{`Version ${version} · Published ${published}`}</p>
        </div>
        {canUse && (
          <Link href={`/clients/new?pack=${encodeURIComponent(route.key)}`} className={buttonVariants()}>
            Use this setup
          </Link>
        )}
      </div>
      {versions.length > 1 && (
        <nav aria-label="Versions">
          <ul className="flex flex-wrap gap-x-4 text-sm">
            {versions.map((v) => (
              <li key={v.version}>
                {v.version === version ? (
                  <span aria-current="page" className="font-semibold">Version {v.version}</span>
                ) : (
                  <AppLink href={`/packs/${route.key}/${v.version}`}>Version {v.version}</AppLink>
                )}
              </li>
            ))}
          </ul>
        </nav>
      )}
      {definition.success ? (
        <>
          <nav aria-label="In this setup" className="card px-5 py-3">
            <PackSummary pack={definition.data} links />
          </nav>
          <PackPipelines pipelines={definition.data.pipelines} checklists={definition.data.checklists} />
          <PackFields fields={definition.data.fields} />
          <PackTags tags={definition.data.tags} />
          <PackSavedLists segments={definition.data.segments} fields={definition.data.fields} />
          <PackKeepInMind flags={definition.data.compliance_flags} />
        </>
      ) : (
        <p role="alert">This pack&apos;s definition could not be read, so its contents are not shown.</p>
      )}
    </div>
  );
}
