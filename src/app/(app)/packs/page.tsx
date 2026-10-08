import { AppLink } from "@/components/app-link";
import { rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Packs" };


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
    <div className="flex flex-col gap-6">
      <h1 className="page-title">Packs</h1>
      <p className="meta">
        A pack is the starting setup (pipelines, fields, tags, saved segments) a client gets when it is created. A client keeps its own copy, so
        changing a client&apos;s setup never changes a pack.
      </p>
      {packs.length === 0 ? (
        <p className="meta">No packs yet. Run npm run seed:packs to load them.</p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="data-table">
            <caption className="sr-only">Packs</caption>
            <thead>
              <tr>
                {["Pack", "Key", "Archetype", "Latest version", "All versions"].map((heading) => (
                  <th key={heading} scope="col">{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {packs.map(({ latest, versions }) => (
                <tr key={latest.key}>
                  <th scope="row">
                    <AppLink href={`/packs/${latest.key}/${latest.version}`} className="font-medium">{latest.name}</AppLink>
                  </th>
                  <td><code>{latest.key}</code></td>
                  <td>{archetypeName(latest.archetype)}</td>
                  <td className="tabular-nums">{latest.version}</td>
                  <td>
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
