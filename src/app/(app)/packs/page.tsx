import { AppLink } from "@/components/app-link";
import { rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Packs" };

const th = "border-b px-2 py-2 text-left font-medium";
const td = "border-b px-2 py-2";

// Every industry pack and its versions, read-only. Packs come from the JSON files in the repo (npm run seed:packs).
export default async function PacksPage() {
  const supabase = await createServerSupabase();
  // Highest version first, so the first row seen for a key is its latest version.
  const all = rows(
    await supabase.from("packs").select("key, version, name, archetype").order("key").order("version", { ascending: false }),
    "load the packs",
  );
  const byKey = new Map<string, typeof all>();
  for (const pack of all) byKey.set(pack.key, [...(byKey.get(pack.key) ?? []), pack]);
  const packs = [...byKey.values()].map((versions) => ({ latest: versions[0]!, versions })).sort((a, b) => a.latest.name.localeCompare(b.latest.name));
  // An archetype is the key of a base pack, so it is shown by that pack's name.
  const archetypeName = (archetype: string) => byKey.get(archetype)?.[0]?.name ?? archetype;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Packs</h1>
      <p className="text-sm text-muted-foreground">
        A pack is the starting setup (pipelines, fields, tags, saved segments) a client gets when it is created. A client keeps its own copy, so
        changing a client&apos;s setup never changes a pack.
      </p>
      {packs.length === 0 ? (
        <p>No packs yet. Run npm run seed:packs to load them.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">Packs</caption>
            <thead>
              <tr>
                {["Pack", "Key", "Archetype", "Latest version", "All versions"].map((heading) => (
                  <th key={heading} scope="col" className={th}>{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {packs.map(({ latest, versions }) => (
                <tr key={latest.key}>
                  <th scope="row" className={`${td} text-left font-normal`}>
                    <AppLink href={`/packs/${latest.key}/${latest.version}`}>{latest.name}</AppLink>
                  </th>
                  <td className={td}><code>{latest.key}</code></td>
                  <td className={td}>{archetypeName(latest.archetype)}</td>
                  <td className={td}>{latest.version}</td>
                  <td className={td}>
                    <ul className="flex flex-wrap gap-x-3">
                      {versions.map((pack) => (
                        <li key={pack.version}>
                          <AppLink href={`/packs/${pack.key}/${pack.version}`}>Version {pack.version}</AppLink>
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
