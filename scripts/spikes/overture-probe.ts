// R6a-0 spike: can the monthly Overture Places import run inside the app? Measures one area read from the public Overture GeoParquet on
// S3 (anonymous, DuckDB + httpfs + spatial; the bytes actually fetched are counted from DuckDB's HTTP log). Local measuring only;
// excluded from the typecheck gate because the package is installed with `npm i --no-save @duckdb/node-api` (the dependency ruling is
// still open).
//
//   npx tsx scripts/spikes/overture-probe.ts --area tampa-bay --trades hvac_service,plumbing
//   npx tsx scripts/spikes/overture-probe.ts --area all --trades hvac_service,plumbing,roofing,electrician,attorney_or_law_firm
//   options: --release <id> (default: the STAC catalog's latest)  --memory-limit 512MB  --threads 2  --cold (fresh extension dir)
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { DuckDBInstance } from "@duckdb/node-api";

// Metro areas are the county polygons in Overture's own division_area (exact county edges, territorial-waters polygon where a county
// has one). The polygons' bounding box only prunes the Parquet scan; the places are then clipped to the polygons.
const COUNTIES: Record<string, readonly string[]> = {
  "tampa-bay": ["Hillsborough County", "Pinellas County", "Pasco County"],
  orlando: ["Orange County"],
  jacksonville: ["Duval County"],
};
// The whole pilot state as a plain box, no clip: it also takes in south Georgia, south Alabama and the sea. Not part of "all". [xmin, ymin, xmax, ymax]
const FLORIDA_BOX = [-87.7, 24.4, -79.8, 31.1] as const;
const BUDGET = { seconds: 300, megabytes: 1024 }; // [A], from the brief
// --cold keeps DuckDB's extensions in this one folder inside the OS temp dir. It is emptied at the start of every --cold run; it cannot be
// emptied at the end on Windows, which locks the loaded extension files until the process exits.
const COLD_DIR = join(tmpdir(), "overture-probe-ext");
const RELEASE_ID = /^\d{4}-\d{2}-\d{2}\.\d+$/;
const theme = (release: string, name: string, type: string) => `s3://overturemaps-us-west-2/release/${release}/theme=${name}/type=${type}/*`;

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
const areas = values.area === "all" ? Object.keys(COUNTIES) : [values.area ?? ""];
for (const a of areas) if (!(a in COUNTIES) && a !== "florida") throw new Error(`--area: one of ${Object.keys(COUNTIES).join(", ")}, florida, all (the three metros)`);
for (const [flag, re] of [["memory-limit", /^\d+(MB|GB|MiB|GiB)$/], ["threads", /^\d+$/]] as const) {
  const v = values[flag];
  if (v && !re.test(v)) throw new Error(`--${flag}: bad value`);
}

const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);
const peakRssMb = () => Math.round(process.resourceUsage().maxRSS / 1024); // Windows: PeakWorkingSetSize, in KB
const secs = (ms: number) => (ms / 1000).toFixed(1);
const list = trades.map((t) => `'${t}'`).join(", ");
// "Open" = not marked permanently closed; most rows carry no status at all, so this is "not known to be closed". Website/email = first entry non-empty.
const OPEN = "coalesce(operating_status, 'open') <> 'permanently_closed'";
const SITE = "coalesce(websites[1], '') <> ''";
const MAIL = "coalesce(emails[1], '') <> ''";
const SITE_KEY = "lower(regexp_extract(websites[1], '^(?:[a-zA-Z]+://)?(?:www\\.)?([^/:?#]+)', 1))"; // host, to count distinct sites

async function latestRelease(): Promise<string> {
  const res = await fetch("https://stac.overturemaps.org/catalog.json", { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`STAC catalog: HTTP ${res.status}`);
  const latest = ((await res.json()) as { latest?: unknown }).latest;
  if (typeof latest !== "string" || !RELEASE_ID.test(latest)) throw new Error("STAC catalog: no latest release id");
  return latest;
}

async function main() {
  const t0 = Date.now(); // run wall starts here: after process start, tsx and the import of the native binding
  const rssStart = mb(process.memoryUsage().rss);
  const release = values.release ?? (await latestRelease());
  if (!RELEASE_ID.test(release)) throw new Error("--release: like 2026-10-21.0");

  const instance = await DuckDBInstance.create(":memory:");
  const db = await instance.connect();
  if (values.cold) {
    rmSync(COLD_DIR, { recursive: true, force: true });
    mkdirSync(COLD_DIR);
  }
  try {
    const q = async (sql: string) => (await db.runAndReadAll(sql)).getRowObjectsJson();
    if (values.cold) await db.run(`SET extension_directory='${COLD_DIR.replaceAll("\\", "/").replaceAll("'", "''")}'`);
    if (values["memory-limit"]) await db.run(`SET memory_limit='${values["memory-limit"]}'`);
    if (values.threads) await db.run(`SET threads=${values.threads}`);
    const tExt = Date.now();
    // Without --cold, INSTALL writes the extensions to DuckDB's default folder under the home directory (once).
    await db.run("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2'; CALL enable_logging('HTTP')");
    const extMs = Date.now() - tExt;
    const [{ v: duckdbVersion }] = (await q("select version() as v")) as [{ v: string }];

    console.log(`release ${release}  duckdb ${duckdbVersion}  trades ${trades.join(",")}  limit ${values["memory-limit"] ?? "default"}  threads ${values.threads ?? "default"}`);
    console.log(`start rss ${rssStart} MB  httpfs+spatial install+load ${secs(extMs)} s${values.cold ? " (cold extension dir)" : ""}`);

    for (const area of areas) {
      const counties = COUNTIES[area];
      let box: readonly number[] = FLORIDA_BOX;
      const tArea = Date.now();
      if (counties) {
        await db.run("DROP TABLE IF EXISTS area");
        await db.run(`CREATE TEMP TABLE area AS SELECT names.primary AS name, geometry, bbox
          FROM read_parquet('${theme(release, "divisions", "division_area")}', hive_partitioning=1)
          WHERE subtype = 'county' AND region = 'US-FL' AND country = 'US' AND is_territorial
            AND names.primary IN (${counties.map((c) => `'${c}'`).join(", ")})`);
        const [b] = await q("SELECT count(*) AS n, min(bbox.xmin) AS x0, min(bbox.ymin) AS y0, max(bbox.xmax) AS x1, max(bbox.ymax) AS y1 FROM area");
        if (Number(b?.n) !== counties.length) throw new Error(`${area}: expected ${counties.length} county polygons, found ${b?.n}`);
        box = [Number(b?.x0), Number(b?.y0), Number(b?.x1), Number(b?.y1)];
        if (!box.every(Number.isFinite)) throw new Error(`${area}: bad county bounding box`);
      }
      const [x0, y0, x1, y1] = box;
      const areaMs = Date.now() - tArea;
      const rssAfterPolygons = peakRssMb();

      // One scan per area. taxonomy.primary is the last entry of taxonomy.hierarchy, so the hierarchy filter reads the primary matches too
      // (and, for parent ids such as attorney_or_law_firm, the children whose primary is a more specific id).
      const tScan = Date.now();
      await db.run("DROP TABLE IF EXISTS scan");
      await db.run(`CREATE TEMP TABLE scan AS
        SELECT id, names.primary AS name, websites, emails, phones, operating_status, confidence, brand.names.primary AS brand,
               taxonomy.primary AS cat, taxonomy.hierarchy AS hier, geometry AS geom
        FROM read_parquet('${theme(release, "places", "place")}', hive_partitioning=1)
        WHERE bbox.xmin >= ${x0} AND bbox.xmax <= ${x1} AND bbox.ymin >= ${y0} AND bbox.ymax <= ${y1}
          AND list_has_any(taxonomy.hierarchy, [${list}])`);
      const scanMs = Date.now() - tScan;
      const tClip = Date.now();
      await db.run("DROP TABLE IF EXISTS hits");
      await db.run(`CREATE TEMP TABLE hits AS SELECT * EXCLUDE (geom) FROM scan
        ${counties ? "WHERE EXISTS (SELECT 1 FROM area a WHERE ST_Within(scan.geom, a.geometry))" : ""}`);
      const clipMs = Date.now() - tClip;
      const [{ n: inBox }] = (await q("SELECT count(*) AS n FROM scan")) as [{ n: string }];
      await db.run("DROP TABLE scan");

      const [total] = await q(`SELECT count(*) AS by_primary, (SELECT count(*) FROM hits) AS by_hierarchy FROM hits WHERE cat IN (${list})`);
      console.log(`\n== ${area}  ${counties ? counties.join(" + ") : "plain box, no clip"}  scan box ${box.map((n) => n.toFixed(2)).join(",")}`);
      console.log(`   rows in box (hierarchy match) ${inBox}  inside the area ${total?.by_hierarchy}  inside the area with taxonomy.primary in list: ${total?.by_primary}`);
      console.log(`   wall: polygons ${secs(areaMs)} s + places scan ${secs(scanMs)} s + clip ${secs(clipMs)} s  peak rss after polygons ${rssAfterPolygons} MB, after scan ${peakRssMb()} MB`);

      // Per trade. prim_* = taxonomy.primary equals the trade; hier_* = the trade is anywhere in the hierarchy (children included).
      const rows = await q(`
        SELECT t AS trade,
          count(*) FILTER (WHERE cat = t) AS prim_rows,
          count(*) FILTER (WHERE cat = t AND ${OPEN}) AS prim_open,
          count(*) AS hier_rows,
          count(*) FILTER (WHERE ${OPEN}) AS hier_open,
          count(*) FILTER (WHERE operating_status = 'open') AS hier_status_open,
          count(*) FILTER (WHERE ${OPEN} AND ${SITE}) AS hier_open_website,
          count(DISTINCT ${SITE_KEY}) FILTER (WHERE ${OPEN} AND ${SITE}) AS hier_open_distinct_sites,
          count(*) FILTER (WHERE ${OPEN} AND ${MAIL}) AS hier_open_email_field,
          count(*) FILTER (WHERE ${OPEN} AND ${SITE} AND ${MAIL}) AS hier_open_both
        FROM hits, unnest([${list}]) AS u(t)
        WHERE list_contains(hier, t)
        GROUP BY t ORDER BY t`);
      console.table(rows);

      if (area === areas[0]) {
        const sample = await q(`
          SELECT id, name, websites[1] AS website, phones[1] AS phone, operating_status, round(confidence, 3) AS confidence, brand
          FROM hits WHERE cat IN (${list}) ORDER BY id LIMIT 5`);
        console.table(sample);
      }
    }

    const wallMs = Date.now() - t0;
    const peak = peakRssMb();
    const [mem] = await q("SELECT round(sum(memory_usage_bytes) / 1048576) AS duckdb_mb, round(sum(temporary_storage_bytes) / 1048576) AS spill_mb FROM duckdb_memory()");
    const [net] = await q(`SELECT count(*) AS requests, round(coalesce(sum(try_cast(regexp_extract(message, 'Content-Length=(\\d+)', 1) AS BIGINT)), 0) / 1048576) AS mb
      FROM duckdb_logs() WHERE type = 'HTTP'`);
    const fits = wallMs / 1000 <= BUDGET.seconds && peak <= BUDGET.megabytes;
    console.log(`\nTOTAL run wall ${secs(wallMs)} s (excludes process start and module load; process uptime ${secs(process.uptime() * 1000)} s)  peak rss ${peak} MB  duckdb memory now ${mem?.duckdb_mb} MB  spilled ${mem?.spill_mb} MB`);
    console.log(`fetched from S3: ${net?.requests} requests, ${net?.mb} MB`);
    console.log(`budget ${BUDGET.seconds} s / ${BUDGET.megabytes} MB: ${fits ? "within" : "OVER"} (local PC only; loads on Vercel: unverified)`);
  } finally {
    db.closeSync();
    instance.closeSync();
    if (values.cold) {
      try {
        rmSync(COLD_DIR, { recursive: true, force: true, maxRetries: 2 });
      } catch {
        console.log(`left ${COLD_DIR} (Windows locks the loaded extension files until exit); the next --cold run clears it`);
      }
    }
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
