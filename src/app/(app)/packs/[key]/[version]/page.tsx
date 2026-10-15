import { Plus } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { PackTile } from "@/components/pack-icon";
import { PackContents, PackFields, PackHelps, PackKeepInMind, PackPipelines, PackSavedLists, PackTags, PackWorkflows } from "@/components/pack-sections";
import { PageHeader } from "@/components/page-header";
import { Chip } from "@/components/ui/chip";
import { buttonVariants } from "@/components/ui/button";
import { canManageBilling, getClients, getMemberRoles, row, rows } from "@/lib/data/load";
import { dayWords } from "@/lib/format";
import { positiveInt } from "@/lib/ids";
import { INTERNAL_PACK_LABEL, PACK_HELP, packHelps } from "@/lib/packs/describe";
import { HELD_PACKS, isInternalPack, packSchema } from "@/lib/packs/schema";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Industry pack" };

const USED_BY_SHOWN = 3;

// One pack version, read-only (Task 98-1b, mock-98-pack-setup): what it helps with, then its ready-made workflows by goal, then its parts.
// "Used by" names the viewer's clients on this pack (clients.pack_key, through row-level security).
export default async function PackPage({ params }: PageProps<"/packs/[key]/[version]">) {
  const route = await params;
  const version = positiveInt(route.version) ?? notFound();
  const supabase = await createServerSupabase();
  const pack =
    row(
      await supabase.from("packs").select("name, archetype, definition, published_at").eq("key", route.key).eq("version", version).maybeSingle(),
      "load the pack",
    ) ?? notFound();
  const [versionRows, archetypeRow, roles, clientRows] = await Promise.all([
    supabase.from("packs").select("version").eq("key", route.key).order("version", { ascending: false }),
    supabase.from("packs").select("name").eq("key", pack.archetype).order("version", { ascending: false }).limit(1).maybeSingle(),
    getMemberRoles(),
    getClients(),
  ]);
  const versions = rows(versionRows, "load the pack versions");
  const archetype = row(archetypeRow, "load the pack archetype")?.name ?? pack.archetype; // a base pack's key is its archetype
  const definition = packSchema.safeParse(pack.definition);
  if (!definition.success) console.error("could not read a pack definition", { key: route.key, version });
  // The new-client form offers each pack's newest version, so only that version's page offers it. Owners and admins create clients.
  // An internal pack (FR33) and a pack on hold (FR56) are never offered from here.
  const internal = isInternalPack(pack.definition);
  const canUse = canManageBilling(roles) && versions[0]?.version === version && !internal && !HELD_PACKS.includes(route.key);
  const usedBy = rows(clientRows, "load the clients").filter((client) => client.pack_key === route.key && client.status === "active"); // review M-7
  const def = definition.success ? definition.data : null;

  const meta = (
    <>
      {`Version ${version} · Published ${dayWords(pack.published_at)} · `}
      {route.key === pack.archetype ? "This is a base setup" : `Built on ${archetype}`}
      {usedBy.length > 0 && (
        <>
          {" · Used by "}
          {usedBy.slice(0, USED_BY_SHOWN).map((client, i) => (
            <span key={client.id}>
              {i > 0 && ", "}
              <AppLink href={`/clients/${client.id}`}>{client.name}</AppLink>
            </span>
          ))}
          {usedBy.length > USED_BY_SHOWN && ` and ${usedBy.length - USED_BY_SHOWN} more`}
        </>
      )}
    </>
  );
  const contents = def
    ? [
        ...(packHelps(def).length ? [{ id: "helps", label: "What it helps with" }] : []),
        ...(Object.keys(def.workflows ?? {}).length ? [{ id: "workflows", label: "Ready-made workflows", count: Object.keys(def.workflows ?? {}).length }] : []),
        { id: "pipelines", label: "Pipelines", count: def.pipelines.length },
        { id: "fields", label: "Fields", count: def.fields.length },
        { id: "tags", label: "Tags", count: def.tags.length },
        { id: "saved-lists", label: "Saved lists", count: def.segments.length },
        { id: "keep-in-mind", label: "Keep in mind", count: def.compliance_flags.length },
      ]
    : [];

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: "/packs", label: "Industry packs" }}
        title={
          <span className="flex items-center gap-3">
            <PackTile packKey={route.key} quiet={route.key === pack.archetype} className="size-11 [&_svg]:size-5" />
            {pack.name}
          </span>
        }
        intro={internal ? `${PACK_HELP.page} ${PACK_HELP.internal}` : PACK_HELP.page}
        meta={
          <div className="flex flex-col items-start gap-2">
            <p>{meta}</p>
            {internal && <Chip tone="brand">{INTERNAL_PACK_LABEL}</Chip>}
          </div>
        }
        actions={
          canUse && (
            <Link
              href={`/clients/new?pack=${encodeURIComponent(route.key)}`}
              data-pinned-bar
              className={`${buttonVariants()} max-md:fixed max-md:inset-x-4 max-md:bottom-4 max-md:z-20 max-md:h-12 max-md:shadow-md`}
            >
              <Plus aria-hidden="true" />
              Use for a new client
            </Link>
          )
        }
      />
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
      {def ? (
        <>
          <PackContents items={contents} variant="chips" />
          <div className="grid items-start gap-8 xl:grid-cols-[13.5rem_minmax(0,1fr)]">
            <PackContents items={contents} variant="side" />
            <div className="flex min-w-0 flex-col gap-5">
              <PackHelps pack={def} />
              <PackWorkflows pack={{ key: route.key, name: pack.name, definition: pack.definition }} />
              <PackPipelines pipelines={def.pipelines} checklists={def.checklists} />
              <PackFields fields={def.fields} />
              <PackTags tags={def.tags} />
              <PackSavedLists segments={def.segments} fields={def.fields} />
              <PackKeepInMind flags={def.compliance_flags} />
            </div>
          </div>
        </>
      ) : (
        <p role="alert">This pack&apos;s definition could not be read, so its contents are not shown.</p>
      )}
    </div>
  );
}
