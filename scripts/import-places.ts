// Usage: npx tsx scripts/import-places.ts [--area <key> --name <area name> --state <ST> --trades hvac,plumbing] [--release <id>]
// Runner B's entry (Ruling EN430): the same Overture import the outreach worker's import job runs (importOverture, one area box per call),
// from a command line, for when a deploy cannot load DuckDB's native module. Without --area it imports the areas and trades of Trifecta's
// own prospecting runs; with it, that one area (a known metro key such as tampa-bay, or a county: --name "Seminole County" --state FL).
// The release is STAC's newest unless --release names one. It takes the database's import lease first (one import anywhere at a time),
// imports one area at a time, and prints each area's counts, the wall time and the process's peak memory. Chunks already done for that
// release are not run again; an interrupted one goes on from its last batch. Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
// (environment or .env.local). The GitHub workflow that would run it monthly is added only if the first staging deploy shows runner A
// cannot work (docs/go-live.md section 3: the job's Overture chunks are then turned off).
import { parseArgs } from "node:util";
import { importOverture, overtureWanted, withImportLease } from "@/lib/outreach/jobs/import";
import { latestRelease, overtureArea, TRADES, type Trade } from "@/lib/outreach/sources/overture";
import { serviceClient } from "./shared";

const AREA_BUDGET_MS = 30 * 60_000; // no web function's limit here; a stuck area still ends
const LEASE_SECONDS = 4 * 60 * 60; // the import lease for the whole command (the database caps it at 4 hours)

async function main() {
  const started = Date.now();
  const { values } = parseArgs({
    options: { area: { type: "string" }, name: { type: "string" }, state: { type: "string" }, trades: { type: "string" }, release: { type: "string" } },
  });
  const admin = serviceClient();
  const release = values.release ?? (await latestRelease());
  let wanted = await overtureWanted(admin);
  if (values.area) {
    const area = overtureArea({ key: values.area, name: values.name ?? "", state: values.state ?? "FL" });
    const trades = (values.trades ?? "").split(",").filter(Boolean);
    if (!area || trades.length === 0 || !trades.every((t) => (TRADES as readonly string[]).includes(t))) {
      throw new Error('Usage: --area <metro key, or a county with --name "... County" --state ST> --trades <hvac,plumbing,roofing,electrical,law>');
    }
    wanted = [{ area, trades: trades as Trade[] }];
  }
  console.log(`release ${release}`);
  const done = await withImportLease(admin, LEASE_SECONDS, async () => {
    for (const { area, trades } of wanted) {
      const report = await importOverture(admin, area, trades, release, Date.now() + AREA_BUDGET_MS);
      console.log(`${area.key} (${trades.join(", ")}): ${JSON.stringify(report)}`);
    }
    return true;
  });
  if (!done) throw new Error("Another import is running (the database's import lease is held); try again when it ends.");
  const peakMb = Math.round(process.resourceUsage().maxRSS / 1024); // kilobytes on every platform
  console.log(`wall ${((Date.now() - started) / 1000).toFixed(1)} s, peak memory ${peakMb} MB`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
