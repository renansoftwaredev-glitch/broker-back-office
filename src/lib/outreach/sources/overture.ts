// Task R6a-2 (spec "The import runner"; R6a-0's spike and its taxonomy ids): Overture Places for one area and one trade, and the row the
// import stores in private.place_records. The read is DuckDB over Overture's public GeoParquet: httpfs for the anonymous S3 bucket, spatial
// for the county clip, both installed on a cold start into the function's writable /tmp. DuckDB's native module is imported only inside the
// read (EN430), so the worker route and its other jobs never load it.
//
// Tests: with OVERTURE_BASE_URL set (tests only; refused in production) the root is a local folder laid out as the bucket is
// (<root>/catalog.json, <root>/release/<id>/theme=places/type=place/*.parquet), read with DuckDB's built-in parquet and json readers. Nothing
// is downloaded then: no extension, no S3. The fixture rows stand for one area's clipped scan, so the county clip (spatial) is skipped.
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";
import { ProviderError } from "@/lib/automation/errors";
import { testBase } from "@/lib/connectors/test-override";
import { normalizeUsPhone } from "@/lib/contacts/phone";

export const TRADES = ["hvac", "plumbing", "roofing", "electrical", "law"] as const;
export type Trade = (typeof TRADES)[number];

// R6a-0 (taxonomy 2026-09-23.0, current for release 2026-10-21.0). Matched anywhere in taxonomy.hierarchy, so a child category
// (backflow_service under plumbing, personal_injury_law under attorney_or_law_firm) counts as its trade.
export const OVERTURE_TRADES: Record<Trade, string> = {
  hvac: "hvac_service",
  plumbing: "plumbing",
  roofing: "roofing",
  electrical: "electrician",
  law: "attorney_or_law_firm",
};

/** A place_records row as the import writes it (source, release and area come from the import chunk). */
export type PlaceRecordInput = {
  source_id: string;
  name: string;
  category: Trade;
  address: string | null;
  city: string | null;
  state: string | null;
  postal: string | null;
  phone_e164: string | null;
  website: string | null;
  domain: string | null;
  emails: string[];
  brand: string | null;
  confidence: number | null;
  operating_status: string | null;
  licence_lines: string[];
};

const record = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const first = (v: unknown): unknown => (Array.isArray(v) ? v[0] : undefined);
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

// The site's root: a path, a query or a fragment goes (Review Focus 1); no scheme reads as https; anything but http(s) is no website. A
// host longer than a domain can be (253) is "bad": the row is skipped, never its chunk's whole batch (fix round 1, M5).
function site(raw: unknown): { website: string; domain: string } | "bad" | null {
  const value = text(raw, 2048);
  if (!value) return null;
  const href = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
  if (!URL.canParse(href)) return null;
  const url = new URL(href);
  if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname.includes(".")) return null;
  if (url.hostname.length > 253) return "bad";
  return { website: url.origin, domain: url.hostname.replace(/^www\./, "").replace(/\.$/, "") };
}

/** One Overture place row (its own column shape) as a place record, or why it is skipped: no_id, closed, no_name, no_trade, bad_website. */
export function overtureRowToPlace(row: unknown): PlaceRecordInput | { skip: string } {
  const r = record(row);
  if (typeof r.id !== "string" || !r.id.trim() || r.id.trim().length > 100) return { skip: "no_id" };
  if (r.operating_status === "permanently_closed") return { skip: "closed" };
  const name = text(record(r.names).primary, 300);
  if (!name) return { skip: "no_name" };
  const hierarchy = record(r.taxonomy).hierarchy;
  const category = TRADES.find((t) => Array.isArray(hierarchy) && hierarchy.includes(OVERTURE_TRADES[t]));
  if (!category) return { skip: "no_trade" };
  const address = record(first(r.addresses));
  const region = typeof address.region === "string" ? /^(?:US-)?([A-Z]{2})$/.exec(address.region.trim().toUpperCase())?.[1] : undefined;
  const found = site(first(r.websites));
  if (found === "bad") return { skip: "bad_website" };
  const emails = (Array.isArray(r.emails) ? r.emails : []).flatMap((e) => {
    const value = text(e, 254)?.toLowerCase();
    return value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? [value] : [];
  });
  const lines = (Array.isArray(r.sources) ? r.sources : []).map(record).flatMap((s) => {
    const [dataset, licence] = [text(s.dataset, 80), text(s.license, 80)];
    return dataset && licence ? [`${dataset}: ${licence}`] : [];
  });
  return {
    source_id: r.id.trim(),
    name,
    category,
    address: text(address.freeform, 300),
    city: text(address.locality, 100),
    state: region && (address.country ?? "US") === "US" ? region : null,
    postal: text(address.postcode, 20),
    phone_e164: normalizeUsPhone(first(r.phones)),
    website: found?.website ?? null,
    domain: found?.domain ?? null,
    emails: [...new Set(emails)].slice(0, 10),
    brand: text(record(record(r.brand).names).primary, 200),
    confidence: typeof r.confidence === "number" && r.confidence >= 0 && r.confidence <= 1 ? r.confidence : null,
    operating_status: text(r.operating_status, 40),
    licence_lines: [...new Set(lines)].slice(0, 10),
  };
}

export type OvertureArea = { key: string; state: string; counties: string[] };

// R6a-0's metro areas, each the exact county polygons of Overture's division_area. Any other coverage-plan area is one county, named as
// Overture names it ("Seminole County"), in the area's state.
const METROS: Record<string, { state: string; counties: string[] }> = {
  "tampa-bay": { state: "FL", counties: ["Hillsborough County", "Pinellas County", "Pasco County"] },
  orlando: { state: "FL", counties: ["Orange County"] },
  jacksonville: { state: "FL", counties: ["Duval County"] },
};

/** A coverage-plan area ({key, name, state}) as the counties the import clips to, or null when it is neither a known metro nor a county. */
export function overtureArea(area: { key: string; name: string; state: string }): OvertureArea | null {
  if (Object.hasOwn(METROS, area.key)) return { key: area.key, ...METROS[area.key]! };
  return / County$/.test(area.name) && /^[A-Z]{2}$/.test(area.state) ? { key: area.key, state: area.state, counties: [area.name] } : null;
}

const RELEASE_ID = /^\d{4}-\d{2}-\d{2}\.\d+$/;
const STAC = "https://stac.overturemaps.org/catalog.json"; // its "latest" names the newest release (R6a-0)
const BUCKET = "s3://overturemaps-us-west-2";
// A serverless function may write only under the OS temp folder (/tmp): DuckDB keeps its extensions there and spills there.
const EXTENSIONS = join(tmpdir(), "duckdb-extensions");
const SPILL = join(tmpdir(), "duckdb-spill");
const COLUMNS = "p.id, p.names, p.taxonomy, p.websites, p.emails, p.phones, p.addresses, p.operating_status, p.confidence, p.brand, p.sources";
const lit = (value: string) => `'${value.replaceAll("'", "''")}'`;

async function withDuckDb<T>(read: (db: DuckDBConnection, root: string | null) => Promise<T>): Promise<T> {
  const root = testBase("OVERTURE_BASE_URL");
  const duckdb = await import("@duckdb/node-api").catch(() => null);
  if (!duckdb) {
    console.error("overture read failed", { kind: "native module not loaded" }); // the first staging deploy's check (EN430)
    throw new ProviderError("OVERTURE_READ", null, false, null);
  }
  let instance: InstanceType<typeof duckdb.DuckDBInstance> | undefined;
  let db: DuckDBConnection | undefined;
  try {
    // No extension is fetched or loaded unless asked for here: in tests nothing leaves the machine
    instance = await duckdb.DuckDBInstance.create(":memory:", {
      autoinstall_known_extensions: "false",
      autoload_known_extensions: "false",
      home_directory: tmpdir(), // a serverless function often has no usable home directory (fix round 1)
      extension_directory: EXTENSIONS,
      temp_directory: SPILL,
    });
    db = await instance.connect();
    if (!root) await db.run("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region = 'us-west-2'");
    return await read(db, root);
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    // DuckDB's kind of error only ("IO Error", "HTTP Error", ...): the code is what the chunk keeps
    console.error("overture read failed", { kind: /^[A-Za-z ]{1,40}Error/.exec(error instanceof Error ? error.message : "")?.[0] ?? "unknown" });
    throw new ProviderError("OVERTURE_READ", null, true, null);
  } finally {
    db?.closeSync();
    instance?.closeSync();
  }
}

/** The newest Overture release id, from the STAC catalog: fetched with a 15 s timeout, as R6a-0's probe read it (fix round 1, M6), so
 *  DuckDB loads only for a scan. With the test root set, the folder's own catalog.json. */
export async function latestRelease(): Promise<string> {
  const root = testBase("OVERTURE_BASE_URL");
  let catalog: unknown;
  try {
    catalog = root ? JSON.parse(readFileSync(`${root}/catalog.json`, "utf8")) : await (await fetch(STAC, { signal: AbortSignal.timeout(15_000) })).json();
  } catch {
    throw new ProviderError("OVERTURE_RELEASE", null, true, null);
  }
  const latest = (catalog as { latest?: unknown } | null)?.latest;
  if (typeof latest !== "string" || !RELEASE_ID.test(latest)) throw new ProviderError("OVERTURE_RELEASE", null, true, null);
  return latest;
}

/** One area's places of one trade in one release, in Overture's own row shape, ordered by id (so a resumed chunk skips the same rows). */
// ponytail: one scan per (area, trade) chunk, so an area of five trades reads its row groups five times (R6a-0: 7 to 28 s a scan); one scan
// per area writing every trade's chunk is the upgrade if S3 time or cost matters.
export async function readOverture(area: OvertureArea, trade: Trade, release: string): Promise<unknown[]> {
  if (!RELEASE_ID.test(release) || !/^[A-Z]{2}$/.test(area.state) || area.counties.length === 0) throw new ProviderError("OVERTURE_AREA", null, false, null);
  return withDuckDb(async (db, root) => {
    const files = (theme: string, type: string) => `read_parquet(${lit(`${root ?? BUCKET}/release/${release}/theme=${theme}/type=${type}/*`)}, hive_partitioning = 1)`;
    const hit = `list_contains(p.taxonomy.hierarchy, ${lit(OVERTURE_TRADES[trade])})`;
    if (root) return (await db.runAndReadAll(`SELECT ${COLUMNS} FROM ${files("places", "place")} p WHERE ${hit} ORDER BY p.id`)).getRowObjectsJson();
    // R6a-0's probe: the counties' polygons (one territorial polygon each); their bounding box prunes the scan, then each place is clipped
    await db.run(`CREATE TEMP TABLE area AS SELECT geometry, bbox FROM ${files("divisions", "division_area")}
      WHERE subtype = 'county' AND country = 'US' AND region = ${lit(`US-${area.state}`)} AND is_territorial
        AND names.primary IN (${area.counties.map(lit).join(", ")})`);
    const [b] = (await db.runAndReadAll("SELECT count(*)::INT AS n, min(bbox.xmin) AS x0, min(bbox.ymin) AS y0, max(bbox.xmax) AS x1, max(bbox.ymax) AS y1 FROM area")).getRowObjectsJson();
    const [x0, y0, x1, y1] = [b?.x0, b?.y0, b?.x1, b?.y1].map(Number);
    if (b?.n !== area.counties.length || ![x0, y0, x1, y1].every(Number.isFinite)) throw new ProviderError("OVERTURE_COUNTIES", null, true, null);
    return (
      await db.runAndReadAll(`SELECT ${COLUMNS} FROM ${files("places", "place")} p
        WHERE p.bbox.xmin >= ${x0} AND p.bbox.xmax <= ${x1} AND p.bbox.ymin >= ${y0} AND p.bbox.ymax <= ${y1} AND ${hit}
          AND EXISTS (SELECT 1 FROM area a WHERE ST_Within(p.geometry, a.geometry))
        ORDER BY p.id`)
    ).getRowObjectsJson();
  });
}
