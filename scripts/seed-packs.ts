// Usage: npm run seed:packs [packs-dir] [--only <key,key>]   (default: ./packs, every pack; a broker copy seeds --only funding)
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (read from the environment or .env.local).
// Not importing src/lib/supabase/admin.ts: it imports "server-only", which throws outside Next.
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { createClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database.types";
import { loadAllPacks } from "@/lib/packs/load";

/** `--only <key,key>`: seed just those packs (broker P0: a broker copy seeds `--only funding`). No flag: null, every pack. */
export function parseOnly(argv: string[]): string[] | null {
  const at = argv.indexOf("--only");
  if (at === -1) return null;
  const keys = (argv[at + 1] ?? "").split(",").map((key) => key.trim()).filter(Boolean);
  if (!keys.length) throw new Error("--only needs a pack key, for example --only funding");
  return keys;
}

/** The packs folder: the first argument that is not the flag or its value (undefined: ./packs). */
export const packsDir = (argv: string[]): string | undefined => argv.find((arg, i) => !arg.startsWith("--") && argv[i - 1] !== "--only");

async function main() {
  const argv = process.argv.slice(2);
  const only = parseOnly(argv);
  const dir = packsDir(argv);
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // no .env.local: rely on the environment
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");

  const db = createClient<Database>(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  // JSON round trip so the comparison sees exactly what jsonb stores (no undefined keys).
  const all = loadAllPacks(dir);
  const unknown = (only ?? []).filter((key) => !all.some((p) => p.key === key));
  if (unknown.length) throw new Error(`Unknown pack: ${unknown.join(", ")}`);
  const packs = all.filter((p) => only === null || only.includes(p.key)).map((p) => ({ pack: p, definition: JSON.parse(JSON.stringify(p)) as NonNullable<Json> }));
  if (!packs.length) throw new Error(`No packs found in ${dir ?? "./packs"}; refusing to seed nothing`);

  const { data: existing, error } = await db
    .from("packs")
    .select("key, version, definition")
    .in("key", [...new Set(packs.map((p) => p.pack.key))]);
  if (error) throw error;
  const stored = new Map(existing.map((r) => [`${r.key}@${r.version}`, r.definition]));

  const changed = packs.filter(({ pack, definition }) => {
    const current = stored.get(`${pack.key}@${pack.version}`);
    return current !== undefined && !isDeepStrictEqual(current, definition);
  });
  if (changed.length) {
    throw new Error(changed.map(({ pack }) => `Pack ${pack.key} v${pack.version} changed; bump its version`).join("\n"));
  }

  const fresh = packs.filter(({ pack }) => !stored.has(`${pack.key}@${pack.version}`));
  if (fresh.length) {
    const { error: insertError } = await db
      .from("packs")
      .insert(fresh.map(({ pack, definition }) => ({ key: pack.key, version: pack.version, archetype: pack.archetype, name: pack.name, definition })));
    if (insertError) throw insertError;
  }
  console.log(`Seeded ${fresh.length} new pack(s); ${packs.length - fresh.length} already up to date`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
