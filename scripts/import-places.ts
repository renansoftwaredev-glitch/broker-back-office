// Usage: npx tsx scripts/import-places.ts
// Runner B's entry (Ruling EN430): the same Overture import the outreach worker's import job runs (importOverture, one area box per call),
// from a command line, for when a deploy cannot load DuckDB's native module. It imports the newest release for the areas and trades of
// Trifecta's own prospecting runs, one area at a time, and prints each area's counts. Chunks already done for that release are not run
// again; an interrupted one goes on from its last batch. Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (environment or
// .env.local). The GitHub workflow that would run it monthly is added only if the first staging deploy shows runner A cannot work.
import { importOverture, overtureWanted } from "@/lib/outreach/jobs/import";
import { latestRelease } from "@/lib/outreach/sources/overture";
import { serviceClient } from "./shared";

const AREA_BUDGET_MS = 30 * 60_000; // no web function's limit here; a stuck area still ends

async function main() {
  if (process.argv.length > 2) throw new Error("Usage: npx tsx scripts/import-places.ts");
  const admin = serviceClient();
  const release = await latestRelease();
  console.log(`release ${release}`);
  for (const { area, trades } of await overtureWanted(admin)) {
    const report = await importOverture(admin, area, trades, release, Date.now() + AREA_BUDGET_MS);
    console.log(`${area.key} (${trades.join(", ")}): ${JSON.stringify(report)}`);
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
