// R6a-0 spike: can the monthly Overture Places import run inside the app? Measures one bounding-box read from the public Overture
// GeoParquet on S3 (anonymous, DuckDB + httpfs, no full download). Local measuring only; excluded from the typecheck gate because the
// package is installed with `npm i --no-save @duckdb/node-api` (the dependency ruling is still open).
//
//   npx tsx scripts/spikes/overture-probe.ts --area tampa-bay --trades hvac_service,plumbing
//   npx tsx scripts/spikes/overture-probe.ts --area all --trades hvac_service,plumbing,roofing,electrician,attorney_or_law_firm
//   options: --release <id> (default: the STAC catalog's latest)  --memory-limit 512MB  --threads 2  --cold (fresh extension dir)
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { DuckDBInstance } from "@duckdb/node-api";

// Boxes [xmin, ymin, xmax, ymax]. Boxes over-reach into neighbouring counties at the edges; counts are upper bounds. [A]
const AREAS: Record<string, readonly [number, number, number, number]> = {
  "tampa-bay": [-82.85, 27.55, -82.05, 28.45], // Hillsborough, Pinellas, Pasco
  orlando: [-81.66, 28.34, -81.07, 28.8], // Orange County
  jacksonville: [-82.05, 30.1, -81.38, 30.6], // Duval County
  florida: [-87.7, 24.4, -79.8, 31.1], // the whole pilot state (the box also reaches into Georgia, Alabama and the sea); not part of "all"
};
const BUDGET = { seconds: 300, megabytes: 1024 }; // [A], from the brief
const S3 = (release: string) => `s3://overturemaps-us-west-2/release/${release}/theme=places/type=place/*`;

const { values } = parseArgs({
  options: {
    area: { type: "string", default: "tampa-bay" },
    trades: { type: "string", default: "hvac_service,plumbing" },
    release: { type: "string" },
    "memory-limit": { type: "string" },
    threads: { type: "string" },
    cold: { type: "boolean", default: false },
  },
});

const trades = (values.trades ?? "").split(",").filter(Boolean);
if (trades.length === 0 || !trades.every((t) => /^[a-z_]+$/.test(t))) throw new Error("--trades: comma-separated lowercase ids");
const areas = values.area === "all" ? Object.keys(AREAS).filter((a) => a !== "florida") : [values.area ?? ""];
for (const a of areas) if (!AREAS[a]) throw new Error(`--area: one of ${Object.keys(AREAS).join(", ")}, all (the three metros)`);
for (const [flag, re] of [["memory-limit", /^\d+(MB|GB|MiB|GiB)$/], ["threads", /^\d+$/]] as const) {
  const v = values[flag];
  if (v && !re.test(v)) throw new Error(`--${flag}: bad value`);
}

const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);
const peakRssMb = () => Math.round(process.resourceUsage().maxRSS / 1024); // Windows: PeakWorkingSetSize, in KB
const secs = (ms: number) => (ms / 1000).toFixed(1);
const list = trades.map((t) => `'${t}'`).join(", ");

async function latestRelease(): Promise<string> {
  const res = await fetch("https://stac.overturemaps.org/catalog.json");
  if (!res.ok) throw new Error(`STAC catalog: HTTP ${res.status}`);
  const latest = ((await res.json()) as { latest?: unknown }).latest;
  if (typeof latest !== "string" || !/^\d{4}-\d{2}-\d{2}\.\d+$/.test(latest)) throw new Error("STAC catalog: no latest release id");
  return latest;
}

async function main() {
  const t0 = Date.now();
  const rssStart = mb(process.memoryUsage().rss);
  const release = values.release ?? (await latestRelease());
  if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(release)) throw new Error("--release: like 2026-10-21.0");

  const instance = await DuckDBInstance.create(":memory:");
  const db = await instance.connect();
  const q = async (sql: string) => (await db.runAndReadAll(sql)).getRowObjectsJson();
  if (values.cold) await db.run(`SET extension_directory='${join(mkdtempSync(join(tmpdir(), "duck-ext-")), "ext").replaceAll("\\", "/")}'`);
  if (values["memory-limit"]) await db.run(`SET memory_limit='${values["memory-limit"]}'`);
  if (values.threads) await db.run(`SET threads=${values.threads}`);
  const tExt = Date.now();
  await db.run("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';");
  const extMs = Date.now() - tExt;
  const [{ v: duckdbVersion }] = (await q("select version() as v")) as [{ v: string }];

  console.log(`release ${release}  duckdb ${duckdbVersion}  trades ${trades.join(",")}  limit ${values["memory-limit"] ?? "default"}  threads ${values.threads ?? "default"}`);
  console.log(`start rss ${rssStart} MB  httpfs install+load ${secs(extMs)} s${values.cold ? " (cold extension dir)" : ""}`);

  for (const area of areas) {
    const [x0, y0, x1, y1] = AREAS[area] as readonly [number, number, number, number];
    const tq = Date.now();
    // One scan per area. taxonomy.primary is the last entry of taxonomy.hierarchy, so the hierarchy filter reads the primary matches too
    // (and, for parent ids such as attorney_or_law_firm, the children whose primary is a more specific id).
    await db.run("DROP TABLE IF EXISTS hits");
    await db.run(`CREATE TEMP TABLE hits AS
      SELECT id, names.primary AS name, websites, emails, phones, operating_status, confidence, brand.names.primary AS brand,
             taxonomy.primary AS cat, taxonomy.hierarchy AS hier
      FROM read_parquet('${S3(release)}', hive_partitioning=1)
      WHERE bbox.xmin >= ${x0} AND bbox.xmax <= ${x1} AND bbox.ymin >= ${y0} AND bbox.ymax <= ${y1}
        AND list_has_any(taxonomy.hierarchy, [${list}])`);
    const queryMs = Date.now() - tq;

    const [total] = await q(`SELECT count(*) AS by_primary FROM hits WHERE cat IN (${list})`);
    console.log(`\n== ${area}  box ${AREAS[area]?.join(",")}  rows (taxonomy.primary in list): ${total?.by_primary}  scan wall ${secs(queryMs)} s  peak rss ${peakRssMb()} MB`);

    // Per trade. open = not permanently closed. website/email = first entry present and non-empty.
    const rows = await q(`
      SELECT t AS trade,
        count(*) FILTER (WHERE cat = t) AS primary_rows,
        count(*) FILTER (WHERE cat = t AND coalesce(operating_status, 'open') <> 'permanently_closed') AS primary_open,
        count(*) AS hierarchy_rows,
        count(*) FILTER (WHERE coalesce(operating_status, 'open') <> 'permanently_closed') AS hierarchy_open,
        count(*) FILTER (WHERE coalesce(operating_status, 'open') <> 'permanently_closed' AND coalesce(websites[1], '') <> '') AS open_with_website,
        count(*) FILTER (WHERE coalesce(operating_status, 'open') <> 'permanently_closed' AND coalesce(emails[1], '') <> '') AS open_with_email_field,
        count(*) FILTER (WHERE coalesce(operating_status, 'open') <> 'permanently_closed' AND coalesce(websites[1], '') <> '' AND coalesce(emails[1], '') <> '') AS open_with_both
      FROM hits, unnest([${list}]) AS u(t)
      WHERE list_contains(hier, t)
      GROUP BY t ORDER BY t`);
    console.table(rows);

    if (areas.length === 1 || area === "tampa-bay") {
      const sample = await q(`
        SELECT id, name, websites[1] AS website, phones[1] AS phone, operating_status, round(confidence, 3) AS confidence, brand
        FROM hits WHERE cat IN (${list}) ORDER BY id LIMIT 5`);
      console.table(sample);
    }
  }

  const wallMs = Date.now() - t0;
  const peak = peakRssMb();
  const [mem] = await q("SELECT round(sum(memory_usage_bytes) / 1048576) AS duckdb_mb, round(sum(temporary_storage_bytes) / 1048576) AS spill_mb FROM duckdb_memory()");
  const fits = wallMs / 1000 <= BUDGET.seconds && peak <= BUDGET.megabytes;
  console.log(`\nTOTAL wall ${secs(wallMs)} s  peak rss ${peak} MB  duckdb memory now ${mem?.duckdb_mb} MB  spilled ${mem?.spill_mb} MB`);
  console.log(`budget ${BUDGET.seconds} s / ${BUDGET.megabytes} MB: ${fits ? "within" : "OVER"} (local PC only; loads on Vercel: unverified)`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
