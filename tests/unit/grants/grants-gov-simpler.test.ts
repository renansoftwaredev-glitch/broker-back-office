// Task 16: the Simpler.Grants.gov connector and the backend choice. The fixtures are built from the official OpenAPI document (it gives no
// response examples), not recorded live: no key exists yet. No test reaches the real API: every call goes through fetchImpl.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ProviderError } from "@/lib/automation/errors";
import { grantsGovBackend } from "@/lib/grants/connectors/grants-gov";
import { legacyBackend } from "@/lib/grants/connectors/grants-gov-legacy";
import { mapDetail, mapSearchItem, simplerBackend, SIMPLER_APPLICANT_TO_CODE } from "@/lib/grants/connectors/grants-gov-simpler";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- API bodies
const fixture = (name: string): Json => JSON.parse(readFileSync(`tests/fixtures/grants/simpler/${name}.json`, "utf8")).response;
const items = (): Json[] => structuredClone(fixture("search").data);
const detail = (): Json => structuredClone(fixture("detail").data);
const ET_DEFAULT = { time: "23:59:59.999", tz: "America/New_York" };
const KEY = "sgg-test-key-0123456789";

type Answer = Json | Error | { status: number; headers?: Record<string, string>; body?: string };
// Each call answers with the next entry (the last repeats): an Error is thrown, a { status } is an error response (with an optional body),
// anything else is a 200 JSON body.
function stub(...bodies: Answer[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = bodies[Math.min(calls.length - 1, bodies.length - 1)]!;
    if (next instanceof Error) throw next;
    if (typeof next.status === "number" && !("data" in next)) return new Response(next.body ?? "{}", { status: next.status, headers: next.headers });
    return new Response(JSON.stringify(next), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe("SIMPLER_APPLICANT_TO_CODE (spec 5.1)", () => {
  const spec = readFileSync("docs/superpowers/specs/2026-11-13-grant-intelligence-design.md", "utf8");
  const table = spec.slice(spec.indexOf("**Applicant codes**"), spec.indexOf("Simpler's applicant-type names"));
  const specCodes = [...table.matchAll(/^\| (\d{2}) \|/gm)].map((m) => m[1]!);
  // OpportunitySummaryV1Schema.applicant_types in https://api.simpler.grants.gov/openapi.json, read 2026-11-14
  const enumValues = [
    "state_governments", "county_governments", "city_or_township_governments", "special_district_governments", "independent_school_districts",
    "public_and_state_institutions_of_higher_education", "private_institutions_of_higher_education",
    "federally_recognized_native_american_tribal_governments", "other_native_american_tribal_organizations", "public_and_indian_housing_authorities",
    "nonprofits_non_higher_education_with_501c3", "nonprofits_non_higher_education_without_501c3", "individuals",
    "for_profit_organizations_other_than_small_businesses", "small_businesses", "other", "unrestricted",
  ];

  it("reads the spec's 17 codes", () => expect(specCodes).toHaveLength(17));
  it("covers every Simpler value, each to a different spec code, and every spec code is used", () => {
    expect(Object.keys(SIMPLER_APPLICANT_TO_CODE).sort()).toEqual([...enumValues].sort());
    expect(Object.values(SIMPLER_APPLICANT_TO_CODE).sort()).toEqual([...specCodes].sort());
  });
  it("maps the names to the codes Grants.gov documents", () => {
    expect(SIMPLER_APPLICANT_TO_CODE).toMatchObject({
      state_governments: "00", public_and_state_institutions_of_higher_education: "06", private_institutions_of_higher_education: "20",
      nonprofits_non_higher_education_with_501c3: "12", small_businesses: "23", other: "25", unrestricted: "99",
    });
  });
});

describe("grantsGovBackend", () => {
  it("is the legacy backend without a key, with an empty one or with a blank one", () => {
    expect(grantsGovBackend({}).name).toBe("legacy");
    expect(grantsGovBackend({ SIMPLER_GRANTS_API_KEY: "" }).name).toBe("legacy");
    expect(grantsGovBackend({ SIMPLER_GRANTS_API_KEY: "  " }).name).toBe("legacy");
  });
  it("is Simpler when a key is set, and sends it trimmed", async () => {
    const { fetchImpl, calls } = stub(fixture("search"));
    const backend = grantsGovBackend({ SIMPLER_GRANTS_API_KEY: ` ${KEY} ` }, { fetchImpl });
    expect(backend.name).toBe("simpler");
    await backend.search(1);
    expect(new Headers(calls[0]!.init.headers).get("x-api-key")).toBe(KEY);
  });
  it("hands the cited close default to the backend it picks", async () => {
    const { fetchImpl } = stub(fixture("search"));
    const page = await grantsGovBackend({ SIMPLER_GRANTS_API_KEY: KEY }, { fetchImpl, closeDefault: ET_DEFAULT }).search(1);
    expect(page.records[0]).toMatchObject({ close_time_basis: "source_default", close_tz: "America/New_York" });
    expect(grantsGovBackend({}, { closeDefault: ET_DEFAULT }).name).toBe(legacyBackend().name);
  });
});

describe("the detail mapper (GET /v1/opportunities/{legacy_opportunity_id})", () => {
  it("source_id is the legacy opportunity id as a string and simpler_id is the UUID", () => {
    const r = mapDetail(detail(), null)!;
    expect(r).toMatchObject({
      source_key: "grants_gov", source_id: "900001", simpler_id: "123e4567-e89b-12d3-a456-426614174000", record_type: "opportunity", backend: "simpler",
      opportunity_number: "ABC-123-XYZ-001", title: "Example conservation research 1", funder_name: "Department of Examples", funder_code: "US-ABC",
      official_url: "https://grants.gov/search-results-detail/900001", additional_info_url: "https://example.gov/info", instruments: ["grant"],
      source_status: "posted", open_date: "2026-10-01", close_date: "2026-12-15", close_date_text: "Proposals are due earlier than usual.",
      archive_date: "2027-01-15", rolling: false, award_floor_cents: 1_000_000, award_ceiling_cents: 10_000_000, total_funding_cents: 1_000_000_000,
      expected_awards: 10, cost_sharing: false, assistance_listings: ["43.012"], eligibility_text: "All types of domestic applicants are eligible to apply",
      description: "This opportunity aims to unravel the mysteries of the universe.", source_updated_at: "2026-10-01T15:00:00.000Z",
      locations: null, submission_text: null, activities: null, // the fixture's one category (environment) has no confirmed legacy description
    });
    expect(r.applicant_codes).toEqual(["00", "01", "02", "04", "05", "06", "07", "08", "11", "12", "13", "20", "21", "22", "23", "25", "99"]);
  });

  it("keeps an attachment with an https link and drops one without", () => {
    expect(mapDetail(detail(), null)!.attachments).toEqual([
      { name: "my_NOFO.pdf", url: "https://files.example.gov/opportunities/900001/my_NOFO.pdf", mime: "application/pdf", size: 1024 },
    ]);
  });

  it("its keys are exactly the upsert's: private.grant_opportunity_fields() as the migration states it, plus source_key, source_id and raw", () => {
    const sql = readFileSync("supabase/migrations/20261114001300_grants_opportunities.sql", "utf8");
    const body = /create function private\.grant_opportunity_fields\(\)[\s\S]*?select array\[([\s\S]*?)\];/.exec(sql)![1]!;
    const fields = [...body.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
    expect(fields).toHaveLength(33);
    expect(Object.keys(mapDetail(detail(), null)!).sort()).toEqual([...fields, "source_key", "source_id", "raw"].sort());
    const searchKeys = new Set(items().flatMap((i) => Object.keys(mapSearchItem(i, ET_DEFAULT) ?? {})));
    expect([...searchKeys].filter((k) => !fields.includes(k) && k !== "source_key" && k !== "source_id")).toEqual([]);
  });

  it("a close date with no time: the cited source default when set, else unknown with no instant (F2)", () => {
    expect(mapDetail(detail(), null)).toMatchObject({ close_date: "2026-12-15", close_at: null, close_tz: null, close_time_basis: "unknown" });
    expect(mapDetail(detail(), ET_DEFAULT)).toMatchObject({ close_at: "2026-12-16T04:59:59.999Z", close_tz: "America/New_York", close_time_basis: "source_default" });
  });

  it("a forecast has no close date (its forecasted date is an estimate), like the legacy mapper", () => {
    expect(mapDetail(items()[1]!, ET_DEFAULT)).toMatchObject({
      source_status: "forecasted", close_date: null, close_at: null, close_time_basis: "unknown", opportunity_number: null,
      close_date_text: "Proposals will probably be due on this date", instruments: [], applicant_codes: [], award_ceiling_cents: null, cost_sharing: null,
    });
  });

  it("an unparseable close date maps to null, so the grant is Unverified, never Open", () => {
    const d = detail();
    d.summary.close_date = "See announcement";
    expect(mapDetail(d, ET_DEFAULT)).toMatchObject({ close_date: null, close_at: null, close_time_basis: "unknown" });
  });

  it("raw is the parsed record, and null when it is over the cap", () => {
    expect((mapDetail(detail(), null)!.raw as Json).opportunity_id).toBe("123e4567-e89b-12d3-a456-426614174000");
    const big = detail();
    big.summary.summary_description = "x".repeat(200_000);
    const r = mapDetail(big, null)!;
    expect(r.raw).toBeNull();
    expect(r.description).toHaveLength(200_000);
  });

  it("a record without a legacy id, a title, a known status, a UUID or a summary maps to null", () => {
    expect(mapDetail({ ...detail(), legacy_opportunity_id: null }, null)).toBeNull();
    expect(mapDetail({ ...detail(), opportunity_title: null }, null)).toBeNull();
    expect(mapDetail({ ...detail(), opportunity_title: "  " }, null)).toBeNull();
    expect(mapDetail({ ...detail(), opportunity_status: "withdrawn" }, null)).toBeNull();
    expect(mapDetail({ ...detail(), opportunity_id: "not-a-uuid" }, null)).toBeNull();
    expect(mapDetail({ ...detail(), summary: undefined }, null)).toBeNull();
  });

  // Review Important 1: a wrong-typed or unknown value is a shape change, never "not stated" (it would blank stored fields and drop rules)
  const BAD: [string, (d: Json) => void][] = [
    ["a string amount", (d) => (d.summary.award_ceiling = "100000")],
    ["a fractional amount", (d) => (d.summary.award_floor = 10.5)],
    ["a null in the applicant list", (d) => (d.summary.applicant_types = ["small_businesses", null])],
    ["an unknown applicant type", (d) => (d.summary.applicant_types = ["small_businesses", "martians"])],
    ["an unknown instrument", (d) => (d.summary.funding_instruments = ["loan"])],
    ["an unknown funding category", (d) => (d.summary.funding_categories = ["martian_affairs"])],
    ["a wrong-typed flag", (d) => (d.summary.is_cost_sharing = "no")],
    ["a wrong-typed description", (d) => (d.summary.summary_description = 5)],
    ["a number for the listings", (d) => (d.opportunity_assistance_listings = 3)],
  ];
  it.each(BAD)("%s: the detail throws a shape error and the search skips and counts the item", async (_, damage) => {
    const d = detail();
    damage(d);
    expect(mapDetail(d, null)).toBeNull();
    expect(mapSearchItem(d, null)).toBeNull();
    await expect(simplerBackend(KEY, { fetchImpl: stub({ data: d, message: "Success" }).fetchImpl }).fetch("900001")).rejects.toMatchObject({ code: "SIMPLER_GRANTS_GOV_SHAPE" });
    const page = fixture("search");
    damage(page.data[0]);
    expect(await simplerBackend(KEY, { fetchImpl: stub(page).fetchImpl }).search(1)).toMatchObject({ skipped: 2 }); // that one and the item with no legacy id
  });

  it("a bad attachment is dropped and the rest of the detail is kept", () => {
    const d = detail();
    d.attachments.push("not an attachment", { file_name: 5, download_path: "https://files.example.gov/x.pdf" }, { file_name: "ok.pdf", download_path: "https://files.example.gov/ok.pdf" });
    const r = mapDetail(d, null)!;
    expect(r.attachments.map((a) => a.name)).toEqual(["my_NOFO.pdf", "ok.pdf"]);
  });

  it("funding categories read as the legacy backend's descriptions, joined with \"; \" (Health and Energy are the two confirmed live); one without a confirmed description is left out", () => {
    const withCategories = (c: string[]) => {
      const d = detail();
      d.summary.funding_categories = c;
      return d;
    };
    expect(mapDetail(withCategories(["health"]), null)!.activities).toBe("Health");
    expect(mapDetail(withCategories(["energy", "health"]), null)!.activities).toBe("Energy; Health");
    expect(mapDetail(withCategories(["energy", "environment"]), null)!.activities).toBe("Energy");
    expect(mapDetail(withCategories(["environment"]), null)!.activities).toBeNull();
    expect(mapSearchItem(withCategories(["health"]), null)).toMatchObject({ activities: "Health" });
    expect(mapSearchItem(withCategories(["environment"]), null)).not.toHaveProperty("activities");
  });
});

describe("the search mapper", () => {
  it("carries only the keys the search response gives with a value, never a null placeholder (T15-b, T15-h)", () => {
    const r = mapSearchItem(items()[0]!, null)! as Json;
    expect(r).toMatchObject({ source_id: "900001", simpler_id: "123e4567-e89b-12d3-a456-426614174000", backend: "simpler", close_date: "2026-12-15", close_at: null, close_time_basis: "unknown" });
    for (const key of ["rolling", "attachments", "raw", "locations", "submission_text"]) expect(r, key).not.toHaveProperty(key);
    // close_at and close_tz are the explicit nulls: the close group travels together (T15-c)
    expect(Object.keys(r).filter((k) => r[k] === null)).toEqual(["close_at", "close_tz"]);
  });

  it("a forecast with empty fields leaves them all out, close fields included", () => {
    const r = mapSearchItem(items()[1]!, ET_DEFAULT)! as Json;
    expect(Object.keys(r).sort()).toEqual([
      "assistance_listings", "backend", "close_date_text", "funder_code", "funder_name", "official_url", "record_type", "simpler_id", "source_id",
      "source_key", "source_status", "source_updated_at", "title",
    ]);
  });

  it("with the source default, the close fields carry the instant", () => {
    expect(mapSearchItem(items()[0]!, ET_DEFAULT)).toMatchObject({ close_at: "2026-12-16T04:59:59.999Z", close_time_basis: "source_default" });
  });

  it("every key search carries agrees with the detail mapper's for the same item, so the daily sync does not flip it", () => {
    const i = items()[0]!;
    const fromSearch = mapSearchItem(i, ET_DEFAULT)! as Json;
    const fromDetail = mapDetail(i, ET_DEFAULT)! as Json;
    for (const key of Object.keys(fromSearch)) expect(fromSearch[key], key).toEqual(fromDetail[key]);
  });

  it("an item without a legacy id maps to null", () => {
    expect(mapSearchItem(items()[2]!, null)).toBeNull();
  });
});

describe("simplerBackend", () => {
  it("search posts the filters, the page and a stable sort with X-API-Key, and maps the page", async () => {
    const { fetchImpl, calls } = stub(fixture("search"));
    const page = await simplerBackend(KEY, { fetchImpl }).search(1);
    expect(calls[0]!.url).toBe("http://127.0.0.1:9/v1/opportunities/search"); // the test override, never the real API
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.redirect).toBe("error"); // fix wave C (L2): a redirect never carries the X-API-Key header on
    const headers = new Headers(calls[0]!.init.headers);
    expect(headers.get("x-api-key")).toBe(KEY);
    expect(headers.get("authorization")).toBeNull();
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      filters: { opportunity_status: { one_of: ["forecasted", "posted"] } },
      pagination: { page_offset: 1, page_size: 100, sort_order: [{ order_by: "opportunity_id", sort_direction: "ascending" }] },
    });
    expect(page).toMatchObject({ total: 250, skipped: 1, hasMore: true });
    expect(page.records.map((r) => r.source_id)).toEqual(["900001", "900002", "900004"]); // the one without a legacy id is skipped and counted
    await simplerBackend(KEY, { fetchImpl }).search(3);
    expect(JSON.parse(String(calls[1]!.init.body)).pagination.page_offset).toBe(3);
  });

  it("the last page has no more, and an empty page never asks for another", async () => {
    const last = fixture("search");
    last.pagination_info.page_offset = 3;
    last.pagination_info.total_pages = 3;
    expect((await simplerBackend(KEY, { fetchImpl: stub(last).fetchImpl }).search(3)).hasMore).toBe(false);
    const empty = fixture("search");
    empty.data = [];
    empty.pagination_info = { ...empty.pagination_info, total_pages: 9, total_records: 900 };
    expect(await simplerBackend(KEY, { fetchImpl: stub(empty).fetchImpl }).search(2)).toMatchObject({ records: [], skipped: 0, hasMore: false });
  });

  it("a page that does not parse throws a shape error, and a malformed item is skipped and counted", async () => {
    const body = fixture("search");
    body.data[1] = { opportunity_id: "x" };
    expect(await simplerBackend(KEY, { fetchImpl: stub(body).fetchImpl }).search(1)).toMatchObject({ skipped: 2 });
    await expect(simplerBackend(KEY, { fetchImpl: stub({ data: "nope" }).fetchImpl }).search(1)).rejects.toMatchObject({ code: "SIMPLER_GRANTS_GOV_SHAPE" });
    await expect(simplerBackend(KEY, { fetchImpl: stub({ status: 200, body: "<html>" }).fetchImpl }).search(1)).rejects.toMatchObject({ code: "SIMPLER_GRANTS_GOV_SHAPE" });
    await expect(simplerBackend(KEY, { fetchImpl: stub(fixture("search")).fetchImpl }).search(0)).rejects.toThrow(RangeError);
  });

  it("fetch gets the legacy-id path with the key and maps the record", async () => {
    const { fetchImpl, calls } = stub(fixture("detail"));
    const r = await simplerBackend(KEY, { fetchImpl, closeDefault: ET_DEFAULT }).fetch("900001");
    expect(calls[0]!.url).toBe("http://127.0.0.1:9/v1/opportunities/900001");
    expect(calls[0]!.init.method).toBe("GET");
    expect(new Headers(calls[0]!.init.headers).get("x-api-key")).toBe(KEY);
    expect(r).toMatchObject({ source_id: "900001", backend: "simpler", close_time_basis: "source_default" });
  });

  it("fetch: the API's own not-found body is null, any other 404 throws, and a bad id is refused before any call", async () => {
    const notFound = { status: 404, body: JSON.stringify({ data: {}, errors: [], message: "Not Found", status_code: 404 }) };
    const { fetchImpl, calls } = stub(notFound);
    expect(await simplerBackend(KEY, { fetchImpl }).fetch("1")).toBeNull();
    // a gateway page, an empty body or another status_code is a misrouted call, never "no such record"
    for (const body of ["<html>not found</html>", "{}", JSON.stringify({ status_code: 500 })]) {
      await expect(simplerBackend(KEY, { fetchImpl: stub({ status: 404, body }).fetchImpl }).fetch("1")).rejects.toMatchObject({ code: "SIMPLER_GRANTS_GOV_HTTP_404", status: 404 });
    }
    await expect(simplerBackend(KEY, { fetchImpl }).fetch("abc")).rejects.toThrow(RangeError);
    expect(calls).toHaveLength(1);
  });

  it("fetch: a record that does not parse, or is another id, throws; so do 401 and 500", async () => {
    await expect(simplerBackend(KEY, { fetchImpl: stub({ data: {}, message: "Success" }).fetchImpl }).fetch("900001")).rejects.toMatchObject({ code: "SIMPLER_GRANTS_GOV_SHAPE" });
    await expect(simplerBackend(KEY, { fetchImpl: stub(fixture("detail")).fetchImpl }).fetch("900002")).rejects.toMatchObject({ code: "SIMPLER_GRANTS_GOV_SHAPE" });
    const unauthorized = stub({ status: 401 });
    await expect(simplerBackend(KEY, { fetchImpl: unauthorized.fetchImpl }).fetch("900001")).rejects.toMatchObject({ status: 401 });
    expect(unauthorized.calls).toHaveLength(1); // a 401 is never retried
  });

  it("retries 429 honouring Retry-After, and 5xx, then gives up after three retries", async () => {
    const ok = stub({ status: 429, headers: { "retry-after": "0" } }, { status: 503, headers: { "retry-after": "0" } }, fixture("search"));
    expect((await simplerBackend(KEY, { fetchImpl: ok.fetchImpl }).search(1)).records).toHaveLength(3);
    expect(ok.calls).toHaveLength(3);
    const failing = stub({ status: 500, headers: { "retry-after": "0" } });
    await expect(simplerBackend(KEY, { fetchImpl: failing.fetchImpl }).search(1)).rejects.toMatchObject({ code: "SIMPLER_GRANTS_GOV_HTTP_500" });
    expect(failing.calls).toHaveLength(4);
  });

  it("no call runs past the deadline", async () => {
    const { fetchImpl, calls } = stub(fixture("search"));
    await expect(simplerBackend(KEY, { fetchImpl }).search(1, Date.now() - 1)).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("refuses a key with a character a header cannot hold, without quoting it", () => {
    for (const bad of ["abc def", "key\nX-Evil: 1", "k\u00e9y-secret", "a\u0000b"]) {
      const error = (() => { try { simplerBackend(bad); } catch (e) { return e; } })();
      expect(error).toBeInstanceOf(RangeError);
      expect((error as Error).message).not.toContain(bad.trim());
    }
    expect(() => grantsGovBackend({ SIMPLER_GRANTS_API_KEY: "kéy" })).toThrow(RangeError);
  });

  describe("the key never leaves in an error", () => {
    const leaks = (e: unknown): string => [e instanceof Error ? `${e.name} ${e.message} ${e.stack}` : String(e), JSON.stringify(e, Object.getOwnPropertyNames(e as object))].join(" ");
    const cases: [string, Answer][] = [
      ["a 401 whose body echoes the key", { status: 401, body: JSON.stringify({ message: `bad key ${KEY}`, errors: [{ value: KEY }] }) }],
      ["a 500 whose body echoes the key", { status: 500, body: `oops ${KEY}`, headers: { "retry-after": "0" } }],
      ["a network error whose message holds the key", new Error(`connect failed with X-API-Key: ${KEY}`)],
      ["a 200 that is not JSON and holds the key", { status: 200, body: `not json ${KEY}` }],
      ["a 200 with the wrong shape that holds the key", { data: KEY, message: KEY }],
    ];
    it.each(cases)("%s", async (_, answer) => {
      const backend = simplerBackend(KEY, { fetchImpl: stub(answer).fetchImpl });
      const soon = () => Date.now() + 500; // a network failure would retry after about a second: the deadline ends the test's wait
      for (const call of [() => backend.search(1, soon()), () => backend.fetch("900001", soon())]) {
        const error = await call().then(() => null, (e: unknown) => e);
        expect(error, "it threw").not.toBeNull();
        expect(leaks(error)).not.toContain(KEY);
      }
    });
    it("a key the runtime refuses as a header is not echoed either", async () => {
      const refusing = (async (_url: string, init: RequestInit) => {
        throw new TypeError(`invalid header value ${new Headers(init.headers).get("x-api-key")}`);
      }) as unknown as typeof fetch;
      const error = await simplerBackend(KEY, { fetchImpl: refusing }).search(1, Date.now() + 500).then(() => null, (e: unknown) => e);
      expect(error).toBeInstanceOf(ProviderError);
      expect(leaks(error)).not.toContain(KEY);
    });
  });
});
