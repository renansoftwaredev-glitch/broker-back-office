import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Details } from "@/components/contact-sections";
import { PackFields, PackFlags, PackPipelines, PackSegments, PackTags } from "@/components/pack-sections";
import { row, rows } from "@/lib/data/load";
import { positiveInt } from "@/lib/ids";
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
  const [versionRows, archetypeRow] = await Promise.all([
    supabase.from("packs").select("version").eq("key", route.key).order("version", { ascending: false }),
    supabase.from("packs").select("name").eq("key", pack.archetype).order("version", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const versions = rows(versionRows, "load the pack versions");
  const archetype = row(archetypeRow, "load the pack archetype")?.name ?? pack.archetype; // a base pack's key is its archetype
  const definition = packSchema.safeParse(pack.definition);
  if (!definition.success) console.error("could not read a pack definition", { key: route.key, version });

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <nav aria-label="Breadcrumb" className="meta flex flex-wrap items-center gap-2">
        <AppLink href="/packs">Packs</AppLink>
        <span aria-hidden="true">/</span>
        <span>{pack.name}</span>
      </nav>
      <h1 className="page-title min-w-0 break-words">{pack.name}</h1>
      <div className="card flex flex-col gap-4 p-5">
        <Details
          items={[
            ["Key", <code key="key">{route.key}</code>],
            ["Version", String(version)],
            ["Archetype", archetype],
            ["Published", new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(pack.published_at))],
          ]}
        />
        <nav aria-label="Versions" className="border-t pt-4">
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
      </div>
      {definition.success ? (
        <>
          <PackPipelines pipelines={definition.data.pipelines} />
          <PackFields fields={definition.data.fields} />
          <PackTags tags={definition.data.tags} />
          <PackSegments segments={definition.data.segments} fields={definition.data.fields} />
          <PackFlags flags={definition.data.compliance_flags} />
        </>
      ) : (
        <p role="alert">This pack&apos;s definition could not be read, so its contents are not shown.</p>
      )}
    </div>
  );
}
