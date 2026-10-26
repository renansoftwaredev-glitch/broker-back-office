// Task R6a-2 (spec "The import runner", "Licence records import"): the licence-file parsers. Confirm-only rows; never an owner telephone, a
// mailing address or an owner's full name (spec R6a "Sources"). Fixtures: tests/fixtures/outreach/{dbpr-*.csv,tsbpe-rmp.csv,tdlr.json}.
import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { expect, test, vi } from "vitest";
import { fetchLicence } from "@/lib/outreach/sources/licences";
import { parseDbpr } from "@/lib/outreach/sources/licences/florida";
import { parseTdlr, tdlrUrl } from "@/lib/outreach/sources/licences/tdlr";
import { parseTsbpe } from "@/lib/outreach/sources/licences/tsbpe";

const fixture = (name: string) => readFileSync(`tests/fixtures/outreach/${name}`, "utf8");
const construction = () => parseDbpr(fixture("dbpr-construction.csv"), "construction");
const electrical = () => parseDbpr(fixture("dbpr-electrical.csv"), "electrical");
const tsbpe = () => parseTsbpe(fixture("tsbpe-rmp.csv"));
const tdlr = () => parseTdlr(JSON.parse(fixture("tdlr.json")) as unknown[]);

test("parseDbpr maps CAC to hvac and drops NULL & VOID rows", () => {
  const rows = construction();
  expect(rows.find((r) => r.licence_number === "CAC1810001")).toEqual({
    state: "FL",
    board: "dbpr_construction",
    licence_type: "CAC",
    trade: "hvac",
    licence_number: "CAC1810001",
    business_name: "COOL BREEZE AIR CONDITIONING LLC",
    address: "TAMPA, FL 33602",
    county: "HILLSBOROUGH",
    phone_e164: null,
    phone_personal: false,
    expires_on: "2026-08-31",
  });
  // RA, CMC (and RM) are HVAC; CFC and RF plumbing; CCC (and RC) roofing; a general contractor, a NULL & VOID and an inactive row go
  expect(rows.map((r) => `${r.licence_type}:${r.trade}`)).toEqual(["CAC:hvac", "RA:hvac", "CMC:hvac", "CFC:plumbing", "RF:plumbing", "CCC:roofing"]);
  expect(rows.some((r) => r.business_name === "VOIDED AIR LLC" || r.business_name === "SLEEPY AIR" || r.licence_type === "CGC")).toBe(false);
});

test("parseDbpr never keeps a street line (a sole proprietor's address of record can be a home): the city, the ZIP and the county only", () => {
  const rows = construction();
  expect(rows.find((r) => r.licence_type === "RA")).toMatchObject({ address: "CLEARWATER, FL 33755", county: "PINELLAS" });
  expect(JSON.stringify([...rows, ...electrical()])).not.toMatch(/KENNEDY|BAY ST|SUITE|PALM AVE|OAK ST|HILL DR|WIRE WAY|FUSE ST/);
  expect(rows.find((r) => r.licence_type === "CCC")).toMatchObject({ county: "PASCO" });
  // no "Doing Business as" name: the licensee's own name is a person's, so no business name; the number is the class code and the number
  expect(rows.find((r) => r.licence_type === "RF")).toMatchObject({ business_name: null, licence_number: "RF0050005" });
});

test("parseDbpr reads the electrical file: EC and ER are electrical, an alarm licence and an inactive row are not, and a header row is skipped", () => {
  expect(electrical().map((r) => [r.board, r.licence_type, r.trade, r.licence_number])).toEqual([
    ["dbpr_electrical", "EC", "electrical", "EC13000001"],
    ["dbpr_electrical", "ER", "electrical", "ER0001234"],
  ]);
});

test("parseTsbpe keeps the phone with personal: true", () => {
  const rows = tsbpe();
  expect(rows).toEqual([
    {
      state: "TX",
      board: "tsbpe",
      licence_type: "RMP",
      trade: "plumbing",
      licence_number: "40001",
      business_name: "TRINITY PLUMBING LLC",
      address: null,
      county: "DALLAS",
      phone_e164: "+12145550201",
      phone_personal: true,
      expires_on: null,
    },
    expect.objectContaining({ licence_number: "40002", county: "COLLIN", phone_e164: null, phone_personal: false }),
  ]); // the expired licence is left out
});

test("parseTsbpe refuses a file without its columns, so a changed file never imports as nothing", () => {
  expect(() => parseTsbpe("LICENSE,COMPANY\n1,ACME\n")).toThrow("IMPORT_BAD_FILE");
});

test("parseTdlr has no phone or address", () => {
  const rows = tdlr();
  expect(rows.map((r) => [r.licence_type, r.trade, r.licence_number, r.business_name, r.county, r.expires_on])).toEqual([
    ["A/C Contractor", "hvac", "00012345", "NORTH TEXAS COOLING LLC", "DALLAS", "2027-06-30"],
    ["A/C Contractor", "hvac", "00012346", "Prairie Air", "COLLIN", "2027-01-15"],
    ["A/C Contractor", "hvac", "00012347", null, "TARRANT", null],
    ["Electrical Contractor", "electrical", "00034567", "LONE STAR ELECTRIC", "DALLAS", "2027-03-31"],
    ["Electrical Contractor", "electrical", "00034568", "DENTON WIRING", "DENTON", "2026-11-30"],
  ]); // a journeyman electrician is a person's licence, not a contractor's
  for (const row of rows) expect(row).toMatchObject({ state: "TX", board: "tdlr", address: null, phone_e164: null, phone_personal: false });
});

test("the TDLR request asks only for the name, licence and county fields, one licence type, a page at a time", () => {
  vi.stubEnv("LICENCE_BASE_URL", ""); // the test config points it at a closed port; unset, it is the portal's own address
  const url = new URL(tdlrUrl("A/C Contractor", 5000, 1000));
  vi.unstubAllEnvs();
  expect(url.origin + url.pathname).toBe("https://data.texas.gov/resource/7358-krk7.json");
  expect(url.searchParams.get("$select")).toBe("license_type,license_number,business_county,business_name,license_expiration_date_mmddccyy");
  expect(url.searchParams.get("$where")).toBe("license_type='A/C Contractor'");
  expect([url.searchParams.get("$order"), url.searchParams.get("$limit"), url.searchParams.get("$offset")]).toEqual([":id", "1000", "5000"]);
  expect(url.search).toContain("$where=license_type%3D%27A%2FC%20Contractor%27"); // a space as %20, never +, and the $ names as they are
});

// The pin the brief asks for: no parser output carries an owner telephone, a mailing address or an owner's name, by key or by value
// (the fixtures hold MARKER- values in exactly those fields).
test("no parser output contains an owner phone or mailing address key", () => {
  const all = [...construction(), ...electrical(), ...tsbpe(), ...tdlr()];
  const keys = new Set(all.flatMap((row) => Object.keys(row)));
  expect([...keys].sort()).toEqual(
    ["address", "board", "business_name", "county", "expires_on", "licence_number", "licence_type", "phone_e164", "phone_personal", "state", "trade"].sort(),
  );
  expect([...keys].filter((k) => /owner|mailing|first|last|full/i.test(k))).toEqual([]);
  const text = JSON.stringify(all);
  for (const value of ["MARKER", "+12145550999", "+12145550998", "+12145550301", "SMITH", "JOHN", "VOLT, VERA"]) expect(text, value).not.toContain(value);
});

// Fix round 1, M7: a request's timeout ends with the run (its deadline plus the 50 s left of the function's 300), at most 120 s
test("a licence request's timeout is bounded by the run's deadline", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("x"));
  try {
    await fetchLicence("http://127.0.0.1:9/file.csv", Date.now() + 10_000);
    expect(timeout.mock.calls[0]![0]).toBeGreaterThan(55_000);
    expect(timeout.mock.calls[0]![0]).toBeLessThanOrEqual(60_000);
    await fetchLicence("http://127.0.0.1:9/file.csv", Date.now() + 600_000);
    expect(timeout.mock.calls[1]![0]).toBe(120_000);
  } finally {
    vi.restoreAllMocks();
  }
});

// Live check (fix round 1): DBPR's real construction file (47 MB, 263,858 rows) parsed as one string grew the process to 2.8 GB and failed
// under a 384 MB heap; parsed in 1 MB chunks it peaks near 300 MB. The parser hands the file to the CSV reader in chunks of at most 1 MB.
test("parseDbpr reads the file in chunks of at most 1 MB, so a 47 MB file never holds every row at once", () => {
  const parse = vi.spyOn(Papa, "parse");
  try {
    const rows = parseDbpr(fixture("dbpr-construction.csv").repeat(2_000), "construction"); // about 4 MB, 12,000 kept rows
    expect(rows).toHaveLength(12_000);
    const config = parse.mock.calls[0]![1] as { chunkSize?: number };
    expect(config.chunkSize).toBeGreaterThan(0);
    expect(config.chunkSize).toBeLessThanOrEqual(1 << 20);
  } finally {
    parse.mockRestore();
  }
});
