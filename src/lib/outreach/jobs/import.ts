// Task R6a-2 (spec "The import runner"; Rulings EN416, EN430: runner A, in the app; EN428 C13, C19): the import job. Overture Places
// monthly for the areas and trades of Trifecta's own prospecting runs, into private.place_records; the licence files weekly (Florida DBPR
// construction and electrical, Texas TSBPE and TDLR; California deferred) into private.licence_records. Texas licences import even while
// Texas prospecting is off (EN416).
//
// Work is cut into chunks (private.import_chunks): one per (area, trade) and release for Overture (R6a-0: one area per call, never a whole
// state), one per file for DBPR and TSBPE, one per licence type for TDLR. A run claims chunks one at a time until its deadline; a chunk
// writes in batches, each saving how far it got, so a chunk the deadline or a crash cuts off goes on from its last batch in a later run.
// A failed chunk waits 10 minutes and fails on its third try, and is tried again a day later. One import runs at a time anywhere: the job
// takes the database's import lease first (fix round 1, M4). Every database call is a service-role definer of migration outbound_imports:
// these are platform tables, no client's rows, so nothing here goes through scopedDb.
//
// importOverture is the runner-agnostic import of one area box: the job calls it for each wanted area, and so does the command-line entry
// scripts/import-places.ts (runner B's, if a deploy cannot load DuckDB's native module).
import { createHash } from "node:crypto";
import { ProviderError } from "@/lib/automation/errors";
import type { Json } from "@/lib/database.types";
import { defaultSleep } from "@/lib/ghl/throttle";
import { failureCode } from "@/lib/sync/worker";
import { fetchLicence, licenceUrl, type LicenceRow } from "../sources/licences";
import { parseDbpr } from "../sources/licences/florida";
import { parseTdlr, TDLR_TYPES, tdlrUrl, type TdlrType } from "../sources/licences/tdlr";
import { parseTsbpe } from "../sources/licences/tsbpe";
import { latestRelease, overtureArea, overtureRowToPlace, readOverture, TRADES, type OvertureArea, type PlaceRecordInput, type Trade } from "../sources/overture";
import type { Admin, Job, JobReport } from "./index";

const LICENCE_SOURCES = ["dbpr_construction", "dbpr_electrical", "tsbpe", "tdlr"] as const;
const SOURCES = ["overture", ...LICENCE_SOURCES];
const BATCH = 500; // rows per write
const TDLR_PAGE = 5000; // rows per request
const TDLR_DELAY_MS = 1000; // the portal's robots.txt crawl delay, between any two requests of this process
const START_MARGIN_MS = 30_000; // no chunk is claimed in a run's last 30 s
const LEASE_SECONDS = 330; // the import lease of a job run: a little longer than the function may live (maxDuration 300)

// The DBPR and TSBPE files: one download each, parsed whole
const FILES = {
  dbpr_construction: { path: () => licenceUrl("dbpr", "/sto/file_download/extracts/CONSTRUCTIONLICENSE_1.csv"), parse: (csv: string) => parseDbpr(csv, "construction") },
  dbpr_electrical: { path: () => licenceUrl("dbpr", "/sto/file_download/extracts/lic08el.csv"), parse: (csv: string) => parseDbpr(csv, "electrical") },
  tsbpe: { path: () => licenceUrl("tsbpe", "/download-csv/RMP/"), parse: parseTsbpe },
} satisfies Record<string, { path: () => string; parse: (csv: string) => LicenceRow[] }>;

type Chunk = { id: number; source: string; area: string; trade: string; release: string; spec: Json; progress: number; locked_until: string; file_sha256: string | null };
type Outcome = "done" | "paused" | "lost";
export type ImportReport = { planned: number; done: number; paused: number; failed: number; rows: number; skipped: Record<string, number> };
export type ImportOptions = { batch?: number; page?: number; sleep?: (ms: number) => Promise<void> };

const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);
const emptyReport = (): ImportReport => ({ planned: 0, done: 0, paused: 0, failed: 0, rows: 0, skipped: {} });
function add(into: ImportReport, from: ImportReport): void {
  for (const key of ["planned", "done", "paused", "failed", "rows"] as const) into[key] += from[key];
  for (const [reason, n] of Object.entries(from.skipped)) into.skipped[reason] = (into.skipped[reason] ?? 0) + n;
}

async function plan(admin: Admin, parts: { source: string; area?: string; trade?: string; release: string; spec?: Json }[]): Promise<number> {
  if (parts.length === 0) return 0;
  const { data, error } = await admin.rpc("import_chunks_plan", { p_parts: parts as Json });
  if (error) throw dbError("plan the import", error);
  return data ?? 0;
}

/** The areas and trades of Trifecta's own prospecting runs. An area that is neither a known metro nor a county keeps no counties: its
 *  chunks fail (OVERTURE_AREA) where a person can see them, instead of being planned again every minute. */
export async function overtureWanted(admin: Admin): Promise<{ area: OvertureArea; trades: Trade[] }[]> {
  const { data, error } = await admin.rpc("import_overture_wanted");
  if (error) throw dbError("read the areas to import", error);
  const wanted = new Map<string, { area: OvertureArea; trades: Trade[] }>();
  for (const { area, trade } of data ?? []) {
    const { key, name, state } = (area ?? {}) as { key?: string; name?: string; state?: string };
    if (!key || !(TRADES as readonly string[]).includes(trade)) continue;
    const entry = wanted.get(key) ?? { area: overtureArea({ key, name: name ?? "", state: state ?? "" }) ?? { key, state: state ?? "", counties: [] }, trades: [] };
    entry.trades.push(trade as Trade);
    wanted.set(key, entry);
  }
  return [...wanted.values()];
}

/** Imports one area box (EN430's runner-agnostic function): plans its (area, trade) chunks of the release, once each, then runs the queued
 *  Overture chunks until none is left or the deadline. */
export async function importOverture(admin: Admin, area: OvertureArea, trades: Trade[], release: string, deadline: number, options: ImportOptions = {}): Promise<ImportReport> {
  const spec = { state: area.state, counties: area.counties };
  const planned = await plan(admin, trades.map((trade) => ({ source: "overture", area: area.key, trade, release, spec })));
  const report = await runChunks(admin, deadline, ["overture"], options);
  report.planned += planned;
  return report;
}

/** Claims and runs chunks of these sources, one at a time, until none is left or the run's time is used. */
export async function runChunks(admin: Admin, deadline: number, sources: readonly string[], options: ImportOptions = {}): Promise<ImportReport> {
  const report = emptyReport();
  while (Date.now() < deadline - START_MARGIN_MS) {
    const { data, error } = await admin.rpc("import_chunk_claim", { p_sources: [...sources] });
    if (error) throw dbError("claim an import chunk", error);
    const chunk = data?.[0];
    if (!chunk) break;
    let outcome: Outcome;
    try {
      outcome = await runChunk(admin, chunk, deadline, options, report);
    } catch (error) {
      const code = error instanceof ProviderError ? error.code : failureCode(error);
      console.error("import chunk failed", { source: chunk.source, area: chunk.area, trade: chunk.trade, code }); // the code only
      await stop(admin, chunk, code);
      report.failed++;
      continue;
    }
    if (outcome === "done") report.done++;
    if (outcome === "paused") {
      await stop(admin, chunk);
      report.paused++;
      break;
    }
    // "lost": the lease ran out and another run holds the chunk now; nothing of this run's to let go of
  }
  return report;
}

async function stop(admin: Admin, chunk: Chunk, code?: string): Promise<void> {
  const { error } = await admin.rpc("import_chunk_stop", { p_chunk: chunk.id, p_lock: chunk.locked_until, p_error: code });
  if (error) throw dbError("let go of an import chunk", error);
}

async function runChunk(admin: Admin, chunk: Chunk, deadline: number, options: ImportOptions, report: ImportReport): Promise<Outcome> {
  const batch = options.batch ?? BATCH;
  if (chunk.source === "overture") {
    const spec = (chunk.spec ?? {}) as { state?: string; counties?: string[] };
    const area = { key: chunk.area, state: spec.state ?? "", counties: Array.isArray(spec.counties) ? spec.counties : [] };
    const places: PlaceRecordInput[] = [];
    for (const raw of await readOverture(area, chunk.trade as Trade, chunk.release)) {
      const place = overtureRowToPlace(raw);
      if ("skip" in place) report.skipped[place.skip] = (report.skipped[place.skip] ?? 0) + 1;
      else places.push(place);
    }
    return write(admin, "place_records_import", chunk, places, batch, deadline, report);
  }
  if (chunk.source === "tdlr") return tdlr(admin, chunk, deadline, options, report);
  if (!Object.hasOwn(FILES, chunk.source)) throw new ProviderError("IMPORT_SOURCE", null, false, null);
  const file = FILES[chunk.source as keyof typeof FILES];
  const text = await (await fetchLicence(file.path(), deadline)).text();
  const rows = file.parse(text);
  // a file that gives nothing (a new format, an empty download) never replaces last week's rows with nothing
  if (rows.length === 0) throw new ProviderError("IMPORT_EMPTY_FILE", null, true, null);
  // the same file goes on from where the chunk got; a different one (DBPR refreshes weekly, TSBPE daily) starts over (fix round 1, M3)
  const sha256 = createHash("sha256").update(text).digest("hex");
  return write(admin, "licence_records_import", { ...chunk, progress: chunk.file_sha256 === sha256 ? chunk.progress : 0 }, rows, batch, deadline, report, sha256);
}

// The rows from the chunk's progress on, in batches; the deadline pauses it between two batches.
async function write(admin: Admin, fn: "place_records_import" | "licence_records_import", chunk: Chunk, rows: (PlaceRecordInput | LicenceRow)[], batch: number,
                     deadline: number, report: ImportReport, sha256?: string): Promise<Outcome> {
  let at = Math.min(chunk.progress, rows.length);
  do {
    if (at > chunk.progress && Date.now() >= deadline) return "paused";
    const part = rows.slice(at, at + batch);
    const outcome = await save(admin, fn, chunk, part, at + part.length, at + part.length >= rows.length, report, sha256);
    if (outcome !== "done") return outcome;
    at += part.length;
  } while (at < rows.length);
  return "done";
}

async function save(admin: Admin, fn: "place_records_import" | "licence_records_import", chunk: Chunk, rows: unknown[], progress: number, done: boolean,
                    report: ImportReport, sha256?: string): Promise<Outcome> {
  const args = { p_chunk: chunk.id, p_lock: chunk.locked_until, p_rows: rows as Json, p_progress: progress, p_done: done };
  const { data, error } =
    fn === "place_records_import" ? await admin.rpc("place_records_import", args) : await admin.rpc("licence_records_import", { ...args, p_file_sha256: sha256 });
  if (error) throw dbError("write imported rows", error);
  if (data === null) return "lost";
  // fewer than half of the board's rows: a truncated file never replaces them (the batch's own rows are real licences and stay)
  if (data === -1) throw new ProviderError("IMPORT_SHORT_FILE", null, true, null);
  report.rows += data;
  return "done";
}

// TDLR: one licence type a page at a time from the chunk's progress (the API's offset), a second after the last answer before the next.
// A chunk's first request always waits a full second: the run before it may have been on another instance (fix round 1, M4).
// ponytail: paging by $offset over the portal's :id order; rows added or removed between two pages can shift a row past a page, so it is
// missing until the next week's import (DBPR and TSBPE start over on a changed file; the portal gives no file to compare).
let lastTdlrRequest = 0;
async function tdlr(admin: Admin, chunk: Chunk, deadline: number, options: ImportOptions, report: ImportReport): Promise<Outcome> {
  const type = (Object.keys(TDLR_TYPES) as TdlrType[]).find((t) => TDLR_TYPES[t] === chunk.trade);
  if (!type) throw new ProviderError("IMPORT_SOURCE", null, false, null);
  const page = options.page ?? TDLR_PAGE;
  const sleep = options.sleep ?? defaultSleep;
  for (let offset = chunk.progress; ; ) {
    await sleep(offset === chunk.progress ? TDLR_DELAY_MS : Math.max(0, lastTdlrRequest + TDLR_DELAY_MS - Date.now()));
    if (offset > chunk.progress && Date.now() >= deadline) return "paused";
    let answer: unknown;
    try {
      answer = await (await fetchLicence(tdlrUrl(type, offset, page), deadline)).json().catch(() => null);
    } finally {
      lastTdlrRequest = Date.now(); // from its answer, not its start: a slow connection never shortens the gap the portal sees
    }
    if (!Array.isArray(answer)) throw new ProviderError("IMPORT_BAD_FILE", null, true, null);
    if (answer.length === 0 && offset === 0) throw new ProviderError("IMPORT_EMPTY_FILE", null, true, null);
    const done = answer.length < page;
    const outcome = await save(admin, "licence_records_import", chunk, parseTdlr(answer), offset + answer.length, done, report);
    if (outcome !== "done" || done) return outcome;
    offset += answer.length;
  }
}

async function importDue(admin: Admin): Promise<{ chunks: boolean; licences: boolean; overture: boolean }> {
  const { data, error } = await admin.rpc("import_due");
  if (error) throw dbError("read what to import", error);
  const due = (data ?? {}) as { chunks?: boolean; licences?: boolean; overture?: boolean };
  return { chunks: due.chunks === true, licences: due.licences === true, overture: due.overture === true };
}

// The week's licence chunks, named by the day they are planned.
const licenceParts = (now: Date) => {
  const release = now.toISOString().slice(0, 10);
  return [
    { source: "dbpr_construction", release },
    { source: "dbpr_electrical", release },
    { source: "tsbpe", release },
    ...Object.values(TDLR_TYPES).map((trade) => ({ source: "tdlr", trade, release })),
  ];
};

/** Runs `work` while this import holds the database's import lease (one import anywhere, M4); null when another import holds it. */
export async function withImportLease<T>(admin: Admin, seconds: number, work: () => Promise<T>): Promise<T | null> {
  const { data: token, error } = await admin.rpc("import_run_take", { p_seconds: seconds });
  if (error) throw dbError("take the import lease", error);
  if (!token) return null;
  try {
    return await work();
  } finally {
    const { error: releaseError } = await admin.rpc("import_run_release", { p_token: token });
    if (releaseError) console.error("import lease not let go", { code: `DB_${releaseError.code}` }); // it runs out by itself
  }
}

// One import per process (two requests may share one instance; a DuckDB scan is near the memory budget, R6a-0): checked and set before
// any await, so two runs in one process never both start. The database's lease keeps imports on other instances out.
let busy = false;

export const importJob: Job = {
  async due(_now, admin) {
    if (busy) return false;
    const due = await importDue(admin);
    return due.chunks || due.licences || due.overture;
  },
  async run(admin, now, deadline): Promise<JobReport> {
    if (busy) return { skipped: "busy" };
    busy = true;
    try {
      return (await withImportLease(admin, LEASE_SECONDS, () => importRun(admin, now, deadline))) ?? { skipped: "another import runs" };
    } finally {
      busy = false;
    }
  },
};

// The import itself: the week's licence chunks and the month's areas planned when due, then the chunks run until the deadline.
async function importRun(admin: Admin, now: Date, deadline: number): Promise<JobReport> {
  const due = await importDue(admin);
  const report = emptyReport();
  if (due.licences) report.planned += await plan(admin, licenceParts(now));
  let overture: string | null = null;
  if (due.overture) {
    try {
      const release = await latestRelease();
      for (const { area, trades } of await overtureWanted(admin)) add(report, await importOverture(admin, area, trades, release, deadline));
    } catch (error) {
      overture = error instanceof ProviderError ? error.code : failureCode(error); // the licence files still run
      console.error("overture planning failed", { code: overture });
    }
  }
  add(report, await runChunks(admin, deadline, SOURCES));
  return { ...report, ...(overture ? { overture_failed: overture } : {}) };
}
