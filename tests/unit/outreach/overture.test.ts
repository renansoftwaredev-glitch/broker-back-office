// Task R6a-2 (spec "The import runner"; plan Review Focus 1, the parsing half; EN428 C22): an Overture place row as the import stores it.
// Fixture: tests/fixtures/outreach/overture-tampa.json, rows in Overture's own shape (release 2026-10-21.0's columns, R6a-0).
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { latestRelease, OVERTURE_TRADES, overtureArea, overtureRowToPlace, readOverture, type PlaceRecordInput } from "@/lib/outreach/sources/overture";

// A deploy whose function cannot load DuckDB's native module (EN430's first staging check): no test here reads Overture otherwise
vi.mock("@duckdb/node-api", () => {
  throw new Error("Cannot find module '@duckdb/node-bindings-linux-x64/duckdb.node'");
});

const rows = JSON.parse(readFileSync("tests/fixtures/outreach/overture-tampa.json", "utf8")) as Record<string, unknown>[];
const row = (n: number) => rows.find((r) => r.id === `08f2a1c0-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`)!;
const place = (r: unknown) => overtureRowToPlace(r) as PlaceRecordInput;

test("the trades' taxonomy ids are R6a-0's", () => {
  expect(OVERTURE_TRADES).toEqual({ hvac: "hvac_service", plumbing: "plumbing", roofing: "roofing", electrical: "electrician", law: "attorney_or_law_firm" });
});

test("overtureRowToPlace skips malformed rows with reasons", () => {
  expect(overtureRowToPlace(row(3))).toEqual({ skip: "closed" });
  expect(overtureRowToPlace(rows.find((r) => r.id === null))).toEqual({ skip: "no_id" });
  expect(overtureRowToPlace({ ...row(1), id: "" })).toEqual({ skip: "no_id" });
  expect(overtureRowToPlace(row(11))).toEqual({ skip: "no_name" });
  expect(overtureRowToPlace({ ...row(1), taxonomy: { primary: "law_school", hierarchy: ["education", "law_school"] } })).toEqual({ skip: "no_trade" });
  expect(overtureRowToPlace(null)).toEqual({ skip: "no_id" });
  expect(overtureRowToPlace("a string")).toEqual({ skip: "no_id" });
  // a website with a path and a query string is normalised to its host; a non-US phone is dropped to null
  expect(place(row(1))).toMatchObject({ website: "https://www.coolbreeze-ac.example", domain: "coolbreeze-ac.example" });
  expect(place(row(5))).toMatchObject({ website: "http://bayside-comfort.example", domain: "bayside-comfort.example", phone_e164: null });
  expect(place(row(12))).toMatchObject({ website: null, domain: null, phone_e164: null }); // ftp://, and a Canadian number
});

test("a whole row: E.164 phone, the first address, emails as hints, the sources' licence lines", () => {
  expect(place(row(1))).toEqual({
    source_id: "08f2a1c0-0000-4000-8000-000000000001",
    name: "Cool Breeze Air Conditioning",
    category: "hvac",
    address: "100 Kennedy Blvd",
    city: "Tampa",
    state: "FL",
    postal: "33602",
    phone_e164: "+18135550101",
    website: "https://www.coolbreeze-ac.example",
    domain: "coolbreeze-ac.example",
    emails: ["office@coolbreeze-ac.example"],
    brand: null,
    confidence: 0.92,
    operating_status: "open",
    licence_lines: ["meta: CDLA-Permissive-2.0", "Foursquare: Apache-2.0"],
  });
  // no scheme, a phone written 1 813 ..., no status; an address region written US-FL; a brand; an email that is not one
  expect(place(row(2))).toMatchObject({ website: "https://gulfairsystems.example", domain: "gulfairsystems.example", phone_e164: "+18135550102", operating_status: null });
  expect(place(row(5))).toMatchObject({ state: "FL", brand: "Bayside", emails: ["hello@bayside-comfort.example"] });
  expect(place(row(8))).toMatchObject({ website: null, domain: null, phone_e164: "+17275550108", emails: [], licence_lines: ["meta: CDLA-Permissive-2.0"] });
});

test("the trade comes from the hierarchy, so a child category counts as its trade", () => {
  expect(place(row(7)).category).toBe("plumbing"); // backflow_service, under plumbing
  expect(place(row(10)).category).toBe("law"); // personal_injury_law, under attorney_or_law_firm
  expect(place(row(9)).category).toBe("roofing");
});

test("values are cut to the table's limits instead of failing the batch", () => {
  const long = place({ ...row(1), names: { primary: "N".repeat(400) }, addresses: [{ freeform: "A".repeat(400), locality: "C".repeat(200), postcode: "P".repeat(30), region: "Florida", country: "US" }], confidence: 7 });
  expect([long.name.length, long.address?.length, long.city?.length, long.postal?.length, long.state, long.confidence]).toEqual([300, 300, 100, 20, null, null]);
});

test("an area is a metro of counties or a county of its own, with its state", () => {
  expect(overtureArea({ key: "tampa-bay", name: "Tampa Bay", state: "FL" })).toEqual({
    key: "tampa-bay",
    state: "FL",
    counties: ["Hillsborough County", "Pinellas County", "Pasco County"],
  });
  expect(overtureArea({ key: "seminole", name: "Seminole County", state: "FL" })).toEqual({ key: "seminole", state: "FL", counties: ["Seminole County"] });
  expect(overtureArea({ key: "dallas-metro", name: "Dallas area", state: "TX" })).toBeNull(); // not a known metro, not a county
});

test("a function that cannot load DuckDB fails the chunk as OVERTURE_READ, with the kind logged and no message", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(readOverture({ key: "tampa-bay", state: "FL", counties: ["Hillsborough County"] }, "hvac", "2026-10-21.0")).rejects.toMatchObject({ code: "OVERTURE_READ" });
  expect(log.mock.calls).toEqual([["overture read failed", { kind: "native module not loaded" }]]);
  log.mockRestore();
});

// Fix round 1, M5: a host longer than a domain can be (253) would fail the whole chunk's batch at the table's check: only that row is skipped
test("a website whose host is longer than a domain can be skips that row", () => {
  expect(overtureRowToPlace({ ...row(1), websites: [`https://${"a".repeat(300)}.example/`] })).toEqual({ skip: "bad_website" });
  expect(place({ ...row(1), websites: [`https://${"a".repeat(240)}.example/`] }).domain).toHaveLength(248);
});

// M6: the newest release comes from STAC through fetch with a 15 s timeout, as R6a-0's probe read it; DuckDB (mocked above to fail) never loads
test("the newest release is read from STAC with fetch and a 15 s timeout, never through DuckDB", async () => {
  vi.stubEnv("OVERTURE_BASE_URL", "");
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ type: "Catalog", latest: "2026-10-21.0" }));
  try {
    expect(await latestRelease()).toBe("2026-10-21.0");
    expect(fetch.mock.calls[0]![0]).toBe("https://stac.overturemaps.org/catalog.json");
    expect(timeout).toHaveBeenCalledWith(15_000);
    fetch.mockResolvedValue(Response.json({ latest: "not a release" }));
    await expect(latestRelease()).rejects.toMatchObject({ code: "OVERTURE_RELEASE" });
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
});
