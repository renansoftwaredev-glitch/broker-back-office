// Phase 3 Task 45 (spec §5.6; LIVE CHECK 6): the California Grants Portal mapper and client against the page recorded live on 2026-11-22
// (tests/fixtures/grants/ca-portal/page-1.json) and the dataset's value lists (value-lists.json). No test reaches data.ca.gov: the client is
// handed a fetch that answers from the recorded page.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APPLICANT_CODES } from "@/lib/grants/codes";
import { CA_APPLICANT_TO_CODE, CA_MATCHING_REQUIRED, CA_PAGE_SIZE, caPortal, mapCaRow } from "@/lib/grants/discovery/ca-portal";

type Row = Record<string, unknown>;
const pageText = readFileSync("tests/fixtures/grants/ca-portal/page-1.json", "utf8");
const listsText = readFileSync("tests/fixtures/grants/ca-portal/value-lists.json", "utf8");
const page = JSON.parse(pageText) as { recorded: string; response: { result: { records: Row[]; total: number; limit: number; offset: number; fields: { id: string }[] } } };
const lists = JSON.parse(listsText) as { recorded: string; fields: Record<string, { values: (string | null)[]; items?: string[] }> };
const records = page.response.result.records;
const byId = (id: number): Row => structuredClone(records.find((r) => r.PortalID === id)!);
const first = () => structuredClone(records[0]!);

describe("the recorded fixtures (LIVE CHECK 6)", () => {
  it("start with their recorded line: the UTC time and the data.ca.gov request", () => {
    expect(pageText.split("\n")[0]).toMatch(/^\{"recorded": "2026-11-22T\d\d:\d\d:\d\dZ GET https:\/\/data\.ca\.gov\/api\/3\/action\/datastore_search\?resource_id=111c8c88-21f6-453c-ae2c-b4785a0624f5&limit=100&offset=0 /);
    expect(listsText.split("\n")[0]).toMatch(/^\{"recorded": "2026-11-22T\d\d:\d\d:\d\dZ GET https:\/\/data\.ca\.gov\/api\/3\/action\/datastore_search\?resource_id=111c8c88-21f6-453c-ae2c-b4785a0624f5&fields=Type,ApplicantType,MatchingFunds,Status,LOI&distinct=true&limit=32000 /);
  });
  it("hold one full page of the 37 fields, with no contact left in it", () => {
    expect(page.response.result).toMatchObject({ limit: CA_PAGE_SIZE, offset: 0, total: 2035 });
    expect(records).toHaveLength(CA_PAGE_SIZE);
    expect(page.response.result.fields).toHaveLength(37);
    for (const f of ["PortalID", "Status", "Title", "Type", "LOI", "ApplicantType", "Geography", "MatchingFunds", "EstAvailFunds", "EstAmounts", "OpenDate", "ApplicationDeadline", "GrantURL", "AgencyDept", "LastUpdated"]) {
      expect(page.response.result.fields.map((x) => x.id)).toContain(f);
    }
    expect(records.every((r) => r.ContactInfo === "<contact removed>")).toBe(true);
    expect(pageText).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  });
  it("list Status exactly as active, closed and forecasted", () => expect(lists.fields.Status!.values).toEqual(["active", "closed", "forecasted"]));
});

describe("mapCaRow", () => {
  it("maps a recorded row: PortalID, California, its official page, a dated deadline kept word for word with no time basis", () => {
    const m = mapCaRow(first())!;
    expect(m.opportunity).toMatchObject({
      source_key: "ca_grants_portal", source_id: "194916", record_type: "opportunity", backend: null, locations: ["CA"],
      official_url: "https://www.cde.ca.gov/ls/nu/sn/eag.asp", title: "2026 National School Lunch Program Equipment Assistance Grant",
      funder_name: "CA Department of Education", instruments: ["grant"], source_status: "active",
      close_date: "2026-12-18", close_date_text: "2026-12-18 16:00:00", close_time_basis: "unknown", close_at: null, close_tz: null, rolling: false,
      open_date: "2026-11-20", total_funding_cents: 211_420_300, award_floor_cents: 100_100, award_ceiling_cents: 10_000_000, cost_sharing: false,
    });
    expect(m.details).toEqual({ deadline_kind: "not_stated", coverage: "state" });
  });
  it("a Type of loan is a loan; a grant and loan is both", () => {
    expect(mapCaRow({ ...first(), Type: "Loan" })!.opportunity.instruments).toEqual(["loan"]);
    expect(mapCaRow(byId(176106))!.opportunity.instruments).toEqual(["grant", "loan"]); // recorded "Grant; Loan"
  });
  it("an Ongoing deadline is rolling, with no close date", () =>
    expect(mapCaRow(byId(191454))!.opportunity).toMatchObject({ rolling: true, close_date: null, close_at: null, close_time_basis: "unknown" }));
  it("an LOI that says a letter of intent is required gives deadline_kind loi", () => {
    expect(mapCaRow(byId(194472))!.details).toEqual({ deadline_kind: "loi", coverage: "state" }); // recorded LOI "Yes"
    expect(mapCaRow({ ...first(), LOI: "No" })!.details.deadline_kind).toBe("not_stated");
  });
  it("an ApplicantType of Business gives codes 22 and 23", () => {
    expect(mapCaRow(byId(192465))!.opportunity.applicant_codes).toEqual(["22", "23"]); // recorded "Business"
  });
  it("ruling T45-e (M-8): every other ApplicantType gives no codes, Business among others included, so no hard rule rests on a broad guess", () => {
    for (const other of ["Nonprofit", "Public Agency", "Individual", "Tribal Government", "Other Legal Entity", "Business; Nonprofit", "Business; Individual; Public Agency"]) {
      expect(mapCaRow({ ...first(), ApplicantType: other })!.opportunity.applicant_codes, other).toEqual([]);
    }
  });
  it("an ApplicantType value absent from value-lists.json gives no codes, so the check stays Needs verification", () => {
    expect(mapCaRow({ ...first(), ApplicantType: "Business; Charter School" })!.opportunity.applicant_codes).toEqual([]);
    expect(mapCaRow({ ...first(), ApplicantType: null })!.opportunity.applicant_codes).toEqual([]);
  });
  it("a GrantURL that is not https gives no official page", () => expect(mapCaRow(byId(182706))!.opportunity.official_url).toBeNull()); // recorded http://dbw.parks.ca.gov
  it("a row with no PortalID, or one that does not parse, is not mapped", () => {
    for (const bad of [{ ...first(), PortalID: null }, { ...first(), PortalID: undefined }, { ...first(), Status: "open" }, { ...first(), Title: " " }, null, "x"]) {
      expect(mapCaRow(bad)).toBeNull();
    }
  });
  it("keeps the row as received but its contact fields", () => {
    const raw = mapCaRow(first())!.opportunity.raw as Row;
    expect(raw.PortalID).toBe(194916);
    expect(raw).not.toHaveProperty("ContactInfo");
    expect(raw).not.toHaveProperty("ElecSubmission");
  });
  it("maps every recorded row: all but the three whose GrantURL is http have an official page", () => {
    const mapped = records.map(mapCaRow);
    expect(mapped.every((m) => m !== null)).toBe(true);
    expect(mapped.filter((m) => m!.opportunity.official_url === null).map((m) => m!.opportunity.source_id).sort()).toEqual(["182694", "182706", "191211"]);
  });
});

describe("the value maps are built only from value-lists.json", () => {
  it("CA_APPLICANT_TO_CODE maps only Business, a recorded ApplicantType item, to Grants.gov codes 22 and 23 (ruling T45-e, M-8)", () => {
    expect(CA_APPLICANT_TO_CODE).toEqual({ Business: ["22", "23"] });
    for (const item of Object.keys(CA_APPLICANT_TO_CODE)) expect(lists.fields.ApplicantType!.items).toContain(item);
    for (const codes of Object.values(CA_APPLICANT_TO_CODE)) for (const c of codes) expect(Object.keys(APPLICANT_CODES)).toContain(c);
  });
  it("CA_MATCHING_REQUIRED has exactly the recorded MatchingFunds values", () => {
    expect(Object.keys(CA_MATCHING_REQUIRED).sort()).toEqual([...(lists.fields.MatchingFunds!.values as string[])].sort());
    expect(CA_MATCHING_REQUIRED).toMatchObject({ "Not Required": false, "0%": false, "25%": true });
    expect(mapCaRow({ ...first(), MatchingFunds: "Some" })!.opportunity.cost_sharing).toBeNull();
  });
  it("every recorded Type item maps to an instrument", () => {
    for (const t of lists.fields.Type!.values as string[]) expect(mapCaRow({ ...first(), Type: t })!.opportunity.instruments.length).toBeGreaterThan(0);
  });
});

describe("caPortal().page", () => {
  // the recorded page for its own request; any other offset gets the rows the page holds there (none past it)
  const serve = (seen: string[], body: (offset: number) => unknown = (offset) => ({ ...page.response, result: { ...page.response.result, offset, records: offset === 0 ? records : [] } })) =>
    (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      seen.push(`${url.origin}${url.pathname}?${url.searchParams} ${new Headers(init?.headers).get("user-agent")}`);
      return new Response(JSON.stringify(body(Number(url.searchParams.get("offset")))), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

  it("asks for one page by limit and offset, and maps it: total, rows, and the rows it could not store counted", async () => {
    const seen: string[] = [];
    const result = await caPortal({ fetchImpl: serve(seen) }).page(0);
    // M-3: sorted, so the page boundaries hold; fix round 6 (review-fix5.md m-1): by PortalID, the portal's own id, which a reload that renumbers
    // the datastore's _id keeps (_id only orders rows that share one)
    expect(seen).toEqual(["http://127.0.0.1:9/api/3/action/datastore_search?resource_id=111c8c88-21f6-453c-ae2c-b4785a0624f5&limit=100&offset=0&sort=PortalID%2C+_id TrifectaCRM-grants/1.0"]);
    expect(result.total).toBe(2035);
    expect(result.rows).toHaveLength(97);
    expect(result.skipped).toBe(3); // http official pages: the record needs an https one
    expect(result.rows.every((r) => r.opportunity.official_url?.startsWith("https://"))).toBe(true);
  });
  it("counts a row with no PortalID as skipped", async () => {
    const body = { ...page.response, result: { ...page.response.result, total: 2, records: [{ ...first(), PortalID: null }, records[1]] } };
    const result = await caPortal({ fetchImpl: serve([], () => body) }).page(0);
    expect(result).toMatchObject({ skipped: 1, total: 2 });
    expect(result.rows).toHaveLength(1);
  });
  // fix round 5 (review-fix4.md I-A): each row's PortalID as the record stores it, read apart from the strict parse, so a row that is skipped is still
  // seen in the listing; null where no id can be read
  it("gives every row's id as stored, also of rows it skips, and null where it has none", async () => {
    const result = await caPortal({ fetchImpl: serve([]) }).page(0);
    expect(result.ids).toEqual(records.map((r) => String(r.PortalID)));
    expect(result.ids).toContain("182706"); // an http official page: skipped, but listed
    const odd = [records[1], { ...first(), PortalID: " 191211 " }, { ...first(), PortalID: 7, Status: "open" }, { ...first(), PortalID: null }, { ...first(), PortalID: 1.5 },
      { ...first(), PortalID: "0123" }, { ...first(), PortalID: "abc" }, "x"];
    const body = { ...page.response, result: { ...page.response.result, total: odd.length, records: odd } };
    expect((await caPortal({ fetchImpl: serve([], () => body) }).page(0)).ids).toEqual([String(records[1]!.PortalID), "191211", "7", null, null, null, null, null]);
  });
  it("an answer that is not the page asked for (another offset, a capped limit, success false, no records) is a shape change", async () => {
    const result = page.response.result;
    for (const body of [
      { ...page.response, result: { ...result, offset: 100 } },
      { ...page.response, result: { ...result, limit: 50 } },
      { ...page.response, success: false },
      { ...page.response, result: { ...result, records: records.slice(0, 10) } }, // a short page before the last
      { help: "x" },
    ]) await expect(caPortal({ fetchImpl: serve([], () => body) }).page(0)).rejects.toMatchObject({ code: "CA_GRANTS_SHAPE" });
  });
  it("M-2: a page whose every row the mapper refuses is a shape change, not an empty page", async () => {
    const body = { ...page.response, result: { ...page.response.result, records: records.map((r) => ({ ...r, Status: "open" })) } };
    await expect(caPortal({ fetchImpl: serve([], () => body) }).page(0)).rejects.toMatchObject({ code: "CA_GRANTS_SHAPE" });
    // rows that parse but have no https official page are not a shape change
    const http = { ...page.response, result: { ...page.response.result, total: 1, records: [byId(182706)] } };
    expect(await caPortal({ fetchImpl: serve([], () => http) }).page(0)).toMatchObject({ rows: [], skipped: 1, total: 1 });
  });
  it("the last page may be short", async () => {
    const body = { ...page.response, result: { ...page.response.result, offset: 2000, total: 2035, records: records.slice(0, 35) } };
    expect((await caPortal({ fetchImpl: serve([], () => body) }).page(2000)).rows.length).toBeGreaterThan(30);
  });
  it("offsets are whole pages from 0", async () => {
    for (const bad of [-100, 50, 1.5, Number.NaN]) await expect(caPortal({ fetchImpl: serve([]) }).page(bad)).rejects.toThrow(RangeError);
  });
});
