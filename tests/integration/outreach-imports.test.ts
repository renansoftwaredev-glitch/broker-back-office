// Task R6a-2 (spec "The import runner"; EN416, EN430): the import job against the local database, with every outside source a local
// stand-in (tests/integration/mocks/outreach-data.ts): Overture's bucket as a local folder of Parquet built from overture-tampa.json, and
// one HTTP mock for DBPR, TSBPE and the Texas portal. Nothing reaches the network.
import { readFileSync, rmSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { importJob, importOverture, runChunks } from "@/lib/outreach/jobs/import";
import { overtureArea } from "@/lib/outreach/sources/overture";
import { Fixture, localAdmin, ok, superuserExec, superuserQuery } from "./db";
import { LICENCE_PATHS, overtureFolder, overtureRows, startLicenceMock, type LicenceMock } from "./mocks/outreach-data";

const admin = localAdmin();
const RELEASE = "2026-10-21.0";
const TAMPA = overtureArea({ key: "tampa-bay", name: "Tampa Bay", state: "FL" })!;
const later = () => Date.now() + 120_000;
let fx: Fixture;
let licences: LicenceMock;
let folder: string;
let ownerBefore: number | null;

const places = () =>
  superuserQuery("select id, source_id, name, category, release, area, website, phone_e164 from private.place_records order by source_id") as {
    id: number; source_id: string; name: string; category: string; release: string; area: string; website: string | null; phone_e164: string | null;
  }[];
const licenceCounts = () =>
  Object.fromEntries((superuserQuery("select board, count(*)::int as n from private.licence_records group by board") as { board: string; n: number }[]).map((r) => [r.board, r.n]));
const chunks = () =>
  superuserQuery("select source, area, trade, release, status, progress, failures, error_code from private.import_chunks order by id") as {
    source: string; area: string; trade: string; release: string; status: string; progress: number; failures: number; error_code: string | null;
  }[];
const licenceNumbers = (board: string) =>
  (superuserQuery(`select licence_number from private.licence_records where board = '${board}' order by licence_number`) as { licence_number: string }[]).map((r) => r.licence_number);
const constructionLines = () => readFileSync("tests/fixtures/outreach/dbpr-construction.csv", "utf8").split("\n").filter(Boolean);
const clearImports = () => superuserExec("do $$ begin delete from private.import_chunks; delete from private.place_records; delete from private.licence_records; end $$");

beforeAll(async () => {
  fx = await Fixture.create(admin);
  const own = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trifecta", pack_key: "ai-agency", pack_version: 1 }).select("id").single(), "make the client").id;
  await fx.ownAccount(own);
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull(); // Trifecta's agency, for this file
  ok(await admin.from("outbound_runs").insert({
    client_id: own,
    kind: "prospecting",
    name: "Tampa trades",
    trades: ["hvac", "plumbing"],
    coverage_plan: { areas: [{ key: "tampa-bay", name: "Tampa Bay", state: "FL" }], current: 0 },
  }).select("id"), "make the run");
  licences = await startLicenceMock();
  folder = await overtureFolder(RELEASE);
}, 60_000);

beforeEach(() => {
  clearImports();
  vi.stubEnv("LICENCE_BASE_URL", licences.url);
  vi.stubEnv("OVERTURE_BASE_URL", folder);
  licences.files.clear();
  licences.requests.length = 0;
}, 30_000);
afterEach(() => {
  vi.unstubAllEnvs();
  superuserExec("drop trigger if exists test_fail_place on private.place_records");
  superuserExec("drop function if exists public.test_fail_place()");
  superuserExec("drop trigger if exists test_fail_licence on private.licence_records");
  superuserExec("drop function if exists public.test_fail_licence()");
  vi.restoreAllMocks();
}, 30_000);
afterAll(async () => {
  clearImports();
  if (folder) rmSync(folder, { recursive: true, force: true }); // the local stand-in for Overture's bucket
  expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull(); // the demo agency again
  await licences?.close();
  await fx?.cleanup();
}, 60_000);

test("the import job imports the Tampa fixture and the licence files", async () => {
  expect(await importJob.due(new Date(), admin)).toBe(true);
  const report = await importJob.run(admin, new Date(), later());
  // 2 Overture chunks (tampa-bay: hvac, plumbing) and 5 licence chunks; 7 places and 15 licences; three malformed rows skipped
  expect(report).toEqual({ planned: 7, done: 7, paused: 0, failed: 0, rows: 22, skipped: { closed: 1, no_id: 1, no_name: 1 } });
  expect(places().map((p) => `${p.name}:${p.category}:${p.release}:${p.area}`)).toEqual([
    "Cool Breeze Air Conditioning:hvac:2026-10-21.0:tampa-bay",
    "Gulf Air Systems:hvac:2026-10-21.0:tampa-bay",
    "Bayside Comfort:hvac:2026-10-21.0:tampa-bay",
    "Woodlawn Plumbing:plumbing:2026-10-21.0:tampa-bay",
    "Backflow Pros:plumbing:2026-10-21.0:tampa-bay",
    "Harbor Drain & Plumbing:plumbing:2026-10-21.0:tampa-bay",
    "Ybor HVAC:hvac:2026-10-21.0:tampa-bay",
  ]); // the roofer and the law firm are not the run's trades
  expect(places()[0]).toMatchObject({ website: "https://www.coolbreeze-ac.example", phone_e164: "+18135550101" });
  // Texas rows import although Texas prospecting is off (EN416: no client has it on here)
  expect(licenceCounts()).toEqual({ dbpr_construction: 6, dbpr_electrical: 2, tsbpe: 2, tdlr: 5 });
  // never an owner's phone, mailing address or name: not asked for, and not stored
  const tdlrQueries = licences.requests.filter((r) => r.path === LICENCE_PATHS.tdlr).map((r) => r.query.get("$select") ?? "");
  expect(tdlrQueries.length).toBeGreaterThan(0);
  for (const select of tdlrQueries) expect(select).not.toMatch(/owner|mailing|telephone|address/);
  const stored = JSON.stringify(superuserQuery("select * from private.licence_records"));
  for (const value of ["MARKER", "+12145550999", "+12145550998", "SMITH", "VOLT, VERA"]) expect(stored, value).not.toContain(value);
  expect(stored).toContain("+12145550201"); // TSBPE's phone, flagged as possibly personal
  expect(superuserQuery("select phone_personal from private.licence_records where phone_e164 = '+12145550201'")).toEqual([{ phone_personal: true }]);
  expect(await importJob.due(new Date(), admin)).toBe(false); // nothing left this week or this month
}, 120_000);

test("re-running the same release changes no row counts", async () => {
  await importJob.run(admin, new Date(), later());
  const [before, licencesBefore] = [places(), licenceCounts()];
  superuserExec("update private.import_chunks set status = 'queued', progress = 0, done_at = null");
  const again = await importJob.run(admin, new Date(), later());
  expect([again.planned, again.done, again.failed]).toEqual([0, 7, 0]);
  expect(places()).toEqual(before); // the same rows, ids included: upserted by Overture id
  expect(licenceCounts()).toEqual(licencesBefore);
}, 120_000);

test("a new release replaces the area's rows: the same id is updated, a place gone from the release goes", async () => {
  await importJob.run(admin, new Date(), later());
  const [coolBreeze] = places();
  const next = overtureRows()
    .filter((r) => r.id !== "08f2a1c0-0000-4000-8000-000000000002") // Gulf Air Systems is no longer in Overture
    .map((r) => (r.id === "08f2a1c0-0000-4000-8000-000000000001" ? { ...r, names: { primary: "Cool Breeze AC & Heating" } } : r));
  await overtureFolder("2026-11-18.0", next, folder); // the catalog's latest is now 2026-11-18.0
  superuserExec("update private.import_chunks set planned_at = now() - interval '31 days' where source = 'overture'"); // a month later
  const report = await importJob.run(admin, new Date(), later());
  expect([report.planned, report.done, report.failed]).toEqual([2, 2, 0]);
  const now = places();
  expect(now.map((p) => p.release)).toEqual(Array(6).fill("2026-11-18.0"));
  expect(now.some((p) => p.name === "Gulf Air Systems")).toBe(false);
  expect(now.find((p) => p.source_id === coolBreeze!.source_id)).toMatchObject({ id: coolBreeze!.id, name: "Cool Breeze AC & Heating" });
}, 120_000);

test("a chunk interrupted mid-way resumes from its last batch", async () => {
  // the plumbing chunk's rows by id are Woodlawn, Backflow, Harbor; in batches of two, the second batch fails once
  superuserExec(`create function public.test_fail_place() returns trigger language plpgsql as $f$ begin
    if new.name = 'Harbor Drain & Plumbing' then raise exception 'interrupted'; end if; return new; end $f$`);
  superuserExec("create trigger test_fail_place before insert on private.place_records for each row execute function public.test_fail_place()");
  const first = await importOverture(admin, TAMPA, ["plumbing"], RELEASE, later(), { batch: 2 });
  expect([first.planned, first.done, first.failed, first.rows]).toEqual([1, 0, 1, 2]);
  expect(chunks()).toEqual([{ source: "overture", area: "tampa-bay", trade: "plumbing", release: RELEASE, status: "queued", progress: 2, failures: 1, error_code: "DB_P0001" }]);
  expect(places().map((p) => p.name)).toEqual(["Woodlawn Plumbing", "Backflow Pros"]);

  superuserExec("drop trigger test_fail_place on private.place_records");
  superuserExec("update private.import_chunks set locked_until = null"); // its 10-minute wait passed
  const second = await runChunks(admin, later(), ["overture"], { batch: 2 });
  expect([second.done, second.failed, second.rows]).toEqual([1, 0, 1]); // only the batch it had not written
  expect(chunks()[0]).toMatchObject({ status: "done", progress: 3 });
  expect(places().map((p) => p.name)).toEqual(["Woodlawn Plumbing", "Backflow Pros", "Harbor Drain & Plumbing"]);
}, 120_000);

test("TDLR is read a page at a time, at least a second between requests", async () => {
  ok(await admin.rpc("import_chunks_plan", { p_parts: [{ source: "tdlr", trade: "hvac", release: "2026-10-25" }, { source: "tdlr", trade: "electrical", release: "2026-10-25" }] }), "plan");
  const waits: number[] = [];
  const sleep = async (ms: number) => {
    waits.push(ms);
    await new Promise((resolve) => setTimeout(resolve, ms));
  };
  const report = await runChunks(admin, later(), ["tdlr"], { page: 2, sleep });
  expect([report.done, report.rows]).toEqual([2, 5]);
  // each chunk's first request waits a full second, whatever this process did before: another instance may have just asked (fix round 1, M4)
  expect([waits[0], waits[2]]).toEqual([1000, 1000]);
  const asked = licences.requests.filter((r) => r.path === LICENCE_PATHS.tdlr);
  expect(asked.map((r) => `${r.query.get("$where")}@${r.query.get("$offset")}`)).toEqual([
    "license_type='A/C Contractor'@0",
    "license_type='A/C Contractor'@2",
    "license_type='Electrical Contractor'@0",
    "license_type='Electrical Contractor'@2",
  ]);
  for (let i = 1; i < asked.length; i++) expect(asked[i]!.at - asked[i - 1]!.at).toBeGreaterThanOrEqual(990);
  expect(licenceCounts()).toEqual({ tdlr: 5 });
}, 120_000);

test("a licence file that fails or gives nothing keeps last week's rows", async () => {
  await importJob.run(admin, new Date(), later());
  ok(await admin.rpc("import_chunks_plan", { p_parts: [{ source: "dbpr_construction", release: "2026-11-01" }, { source: "tsbpe", release: "2026-11-01" }] }), "plan");
  licences.files.set(LICENCE_PATHS.construction, "");
  licences.files.set(LICENCE_PATHS.tsbpe, 503);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const report = await runChunks(admin, later(), ["dbpr_construction", "tsbpe"]);
  expect([report.done, report.failed]).toEqual([0, 2]);
  expect(chunks().filter((c) => c.release === "2026-11-01").map((c) => `${c.source}:${c.status}:${c.error_code}`)).toEqual([
    "dbpr_construction:queued:IMPORT_EMPTY_FILE",
    "tsbpe:queued:IMPORT_HTTP_503",
  ]);
  expect(licenceCounts()).toMatchObject({ dbpr_construction: 6, tsbpe: 2 });
  vi.restoreAllMocks();
}, 120_000);

// Fix round 1, M3: DBPR refreshes its files weekly (TSBPE daily). A chunk cut off part way that meets a different file starts it again from
// its first row, so no licence is skipped, and the file's rows from the cut-off pass that are no longer in it go when the chunk finishes.
test("a licence file that changed since its chunk was cut off is written again from its first row", async () => {
  superuserExec(`create function public.test_fail_licence() returns trigger language plpgsql as $f$ begin
    if new.licence_number = 'CMC1820003' then raise exception 'interrupted'; end if; return new; end $f$`);
  superuserExec("create trigger test_fail_licence before insert on private.licence_records for each row execute function public.test_fail_licence()");
  ok(await admin.rpc("import_chunks_plan", { p_parts: [{ source: "dbpr_construction", release: "2026-10-25" }] }), "plan");
  vi.spyOn(console, "error").mockImplementation(() => {});
  const first = await runChunks(admin, later(), ["dbpr_construction"], { batch: 2 });
  expect([first.failed, first.rows]).toEqual([1, 2]); // CAC and RA written; the batch with CMC failed
  superuserExec("drop trigger test_fail_licence on private.licence_records");
  superuserExec("update private.import_chunks set locked_until = null"); // its 10-minute wait passed
  licences.files.set(LICENCE_PATHS.construction, constructionLines().filter((line) => !line.includes('"RA"')).join("\n")); // RA left the file
  const second = await runChunks(admin, later(), ["dbpr_construction"], { batch: 2 });
  expect([second.done, second.rows]).toEqual([1, 5]); // the whole new file, from its first row
  expect(licenceNumbers("dbpr_construction")).toEqual(["CAC1810001", "CCC1330006", "CFC1430004", "CMC1820003", "RF0050005"]); // RA gone
}, 120_000);

// M3: a truncated download that still parses never replaces a board with part of it
test("a licence file far shorter than the board's rows never replaces them", async () => {
  await importJob.run(admin, new Date(), later());
  ok(await admin.rpc("import_chunks_plan", { p_parts: [{ source: "dbpr_construction", release: "2026-11-01" }] }), "plan");
  licences.files.set(LICENCE_PATHS.construction, constructionLines().slice(0, 2).join("\n")); // 2 of the file's 6 licences
  vi.spyOn(console, "error").mockImplementation(() => {});
  const report = await runChunks(admin, later(), ["dbpr_construction"]);
  expect([report.done, report.failed]).toEqual([0, 1]);
  expect(chunks().find((c) => c.release === "2026-11-01")).toMatchObject({ status: "queued", error_code: "IMPORT_SHORT_FILE" });
  expect(licenceCounts()).toMatchObject({ dbpr_construction: 6 });
}, 120_000);
