// Stand-ins for the import's outside sources (Task R6a-2), so no test reaches Overture's S3 bucket, Florida DBPR, TSBPE or the Texas Open
// Data Portal.
//  * startLicenceMock(): one HTTP server for the three licence hosts (LICENCE_BASE_URL points at it). It answers each source's own path with
//    its fixture (tests/fixtures/outreach): DBPR's two extracts, TSBPE's RMP list, and TDLR's API, which it pages by $offset and $limit and
//    filters by $where's licence type, keeping only the $select fields, as the portal does. `files` replaces a path's answer (a body, or a
//    status); `requests` keeps each request's path, query and time.
//  * overtureFolder(release, rows): Overture's bucket as a local folder (OVERTURE_BASE_URL points at it): catalog.json naming the release
//    as STAC's "latest", and release/<id>/theme=places/type=place/part-0.parquet holding the rows in Overture's own column shape, written by
//    DuckDB from tests/fixtures/outreach/overture-tampa.json (or the rows given). The import reads it with the same read_parquet call it
//    makes on S3; the rows stand for one area's already clipped scan (no county polygons, no spatial extension, nothing downloaded).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";

const fixture = (name: string) => readFileSync(`tests/fixtures/outreach/${name}`, "utf8");
export const overtureRows = (): Record<string, unknown>[] => JSON.parse(fixture("overture-tampa.json")) as Record<string, unknown>[];
export const tdlrRows = (): Record<string, unknown>[] => JSON.parse(fixture("tdlr.json")) as Record<string, unknown>[];

export const LICENCE_PATHS = {
  construction: "/sto/file_download/extracts/CONSTRUCTIONLICENSE_1.csv",
  electrical: "/sto/file_download/extracts/lic08el.csv",
  tsbpe: "/download-csv/RMP/",
  tdlr: "/resource/7358-krk7.json",
} as const;

export type LicenceMock = {
  url: string;
  requests: { path: string; query: URLSearchParams; at: number }[];
  files: Map<string, string | number>;
  tdlr: Record<string, unknown>[];
  close(): Promise<void>;
};

export async function startLicenceMock(): Promise<LicenceMock> {
  const holder: { server?: Server } = {};
  const mock: LicenceMock = {
    url: "",
    requests: [],
    files: new Map(),
    tdlr: tdlrRows(),
    close: () =>
      new Promise((resolve) => {
        holder.server!.close(() => resolve());
        holder.server!.closeAllConnections();
      }),
  };
  const csv: Record<string, string> = {
    [LICENCE_PATHS.construction]: fixture("dbpr-construction.csv"),
    [LICENCE_PATHS.electrical]: fixture("dbpr-electrical.csv"),
    [LICENCE_PATHS.tsbpe]: fixture("tsbpe-rmp.csv"),
  };
  holder.server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://mock");
    mock.requests.push({ path: url.pathname, query: url.searchParams, at: Date.now() });
    const override = mock.files.get(url.pathname);
    if (typeof override === "number") {
      response.writeHead(override).end();
      return;
    }
    if (url.pathname === LICENCE_PATHS.tdlr) {
      const type = /^license_type='([^']*)'$/.exec(url.searchParams.get("$where") ?? "")?.[1];
      const fields = (url.searchParams.get("$select") ?? "").split(",");
      const offset = Number(url.searchParams.get("$offset") ?? 0);
      const rows = mock.tdlr
        .filter((r) => r.license_type === type)
        .slice(offset, offset + Number(url.searchParams.get("$limit") ?? 1000))
        .map((r) => Object.fromEntries(fields.filter((f) => f in r).map((f) => [f, r[f]])));
      response.writeHead(200, { "content-type": "application/json" }).end(override ?? JSON.stringify(rows));
      return;
    }
    const body = override ?? csv[url.pathname];
    if (body === undefined) response.writeHead(404).end();
    else response.writeHead(200, { "content-type": "text/csv" }).end(body);
  });
  await new Promise<void>((resolve) => holder.server!.listen(0, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(holder.server.address() as AddressInfo).port}`;
  return mock;
}

/** A local folder laid out as Overture's bucket, holding one release of these rows; its path, with forward slashes, for OVERTURE_BASE_URL. */
export async function overtureFolder(release: string, rows: Record<string, unknown>[] = overtureRows(), root?: string): Promise<string> {
  const dir = (root ?? mkdtempSync(join(tmpdir(), "overture-fixture-"))).replaceAll("\\", "/");
  const places = `${dir}/release/${release}/theme=places/type=place`;
  mkdirSync(places, { recursive: true });
  writeFileSync(`${dir}/catalog.json`, JSON.stringify({ type: "Catalog", id: "Overture Releases", latest: release, links: [{ rel: "child", href: `./${release}/catalog.json` }] }));
  const source = `${dir}/rows-${release}.json`; // outside the release's folder, which the import reads whole
  writeFileSync(source, JSON.stringify(rows));
  const instance = await DuckDBInstance.create(":memory:", { autoinstall_known_extensions: "false", autoload_known_extensions: "false" });
  const db = await instance.connect();
  try {
    await db.run(`COPY (SELECT * FROM read_json('${source}')) TO '${places}/part-0.parquet' (FORMAT parquet)`);
  } finally {
    db.closeSync();
    instance.closeSync();
  }
  rmSync(source);
  return dir;
}
