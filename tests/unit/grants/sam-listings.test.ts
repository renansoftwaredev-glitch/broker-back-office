// Task 17: the SAM.gov Assistance Listings connector. The fixture is the docs' own example (no key exists yet), not a live recording. No test
// reaches the real API: every call goes through fetchImpl, and SAM_BASE_URL is the local dead address in the test config.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ProviderError } from "@/lib/automation/errors";
import { mapListing, samListings, SAM_APPLICANT_TO_CODE, SAM_GRANT_TYPES } from "@/lib/grants/connectors/sam-listings";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- API bodies
const body = (): Json => structuredClone(JSON.parse(readFileSync("tests/fixtures/grants/sam/search.json", "utf8")).response);
const listing = (): Json => body().assistanceListingsData[0];
const KEY = "sam-test-key-0123456789";

type Answer = Json | Error | { status: number; headers?: Record<string, string>; body?: string };
// Each call answers with the next entry (the last repeats): an Error is thrown, a { status } is an error response, anything else is a 200 body.
function stub(...answers: Answer[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = answers[Math.min(calls.length - 1, answers.length - 1)]!;
    if (next instanceof Error) throw next;
    if (typeof next.status === "number" && !("assistanceListingsData" in next)) return new Response(next.body ?? "{}", { status: next.status, headers: next.headers });
    return new Response(JSON.stringify(next), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}
const available = (key: string | null, fetchImpl?: typeof fetch) => {
  const sam = samListings(key, { fetchImpl });
  if (!sam.available) throw new Error("expected an available connector");
  return sam;
};
const page1 = (b: Json = body()): Json => ({ ...b, pageNumber: 1, pageSize: 1000 });

describe("samListings without a key", () => {
  it.each([null, "", "   "])("is unavailable for %j, and makes no request", (key) => {
    const { fetchImpl, calls } = stub(body());
    expect(samListings(key, { fetchImpl })).toEqual({ available: false, reason: "key_not_set" });
    expect(calls).toHaveLength(0);
  });
  it("refuses a key with a character that is not visible ASCII, without quoting it", () => {
    for (const bad of ["kéy-secret", "key with space", "key\nsecret"]) {
      const error = (() => { try { samListings(bad); } catch (e) { return e; } })();
      expect(error).toBeInstanceOf(RangeError);
      expect(String((error as Error).message)).not.toContain("secret");
      expect(String((error as Error).message)).not.toContain("kéy");
    }
  });
});

describe("the mapper", () => {
  it("maps the docs' example listing to a program record", () => {
    const r = mapListing(listing())!;
    expect(r).toMatchObject({
      source_key: "sam_listings", source_id: "10.080", record_type: "program", backend: null, simpler_id: null, opportunity_number: null,
      title: "Milk Income Loss Contract Program", funder_name: "FARM SERVICE AGENCY", funder_code: "12D2",
      official_url: "https://sam.gov/fal/18aa264962af4fa0b73c40ab1f2f9202/view", source_status: "active",
      additional_info_url: null, // the docs' example gives an http address, and the table takes https only
      instruments: ["grant"], rolling: false, open_date: null, archive_date: null, cost_sharing: null, expected_awards: null, total_funding_cents: null,
      award_floor_cents: null, award_ceiling_cents: null, applicant_codes: ["25"], assistance_listings: ["10.080"],
      close_date_text: "Please contact the program contact listed in the Information Contacts section below.",
      description: expect.stringMatching(/^To maintain and expand existing markets for dairy/), eligibility_text: expect.stringMatching(/^To be eligible, dairy producers must:/),
      locations: null, activities: null, submission_text: null, attachments: [], source_updated_at: "2025-11-07T18:56:43.719Z",
    });
  });

  it("states no close time at all: a program has no deadline", () => {
    expect(mapListing(listing())).toMatchObject({ close_date: null, close_at: null, close_tz: null, close_time_basis: "unknown" });
  });

  it("falls back to the department when the response has no agency", () => {
    const l = listing();
    delete l.federalOrganization.agency;
    delete l.federalOrganization.agencyCode;
    expect(mapListing(l)).toMatchObject({ funder_name: "AGRICULTURE, DEPARTMENT OF", funder_code: "1200" });
  });

  it("an https program page becomes additional_info_url", () => {
    const l = listing();
    l.programWebPage = "https://www.fsa.usda.gov/programs";
    expect(mapListing(l)!.additional_info_url).toBe("https://www.fsa.usda.gov/programs");
  });

  describe("instruments: grant only for a grant-type obligation (SAM_GRANT_TYPES)", () => {
    const withTypes = (...codes: string[]) => {
      const l = listing();
      l.financialInformation.obligations = codes.map((code) => ({ assistanceType: { code, name: "x" }, values: [] }));
      return mapListing(l)!;
    };
    it("lists the two official grant-type codes: Grant and Cooperative Agreement", () => expect([...SAM_GRANT_TYPES]).toEqual(["F001", "F002"]));
    it("is what the mapper reads: the codes that map to grant or cooperative_agreement are exactly SAM_GRANT_TYPES", () => {
      for (const code of ["F001", "F002", "F003", "F004", "F005", "F006", "F007", "F008", "F009", "F010", "N001", "N002", "N003", "N004", "N005", "N006", "N007"]) {
        expect(withTypes(code).instruments.some((i) => i === "grant" || i === "cooperative_agreement"), code).toBe(SAM_GRANT_TYPES.includes(code));
      }
    });
    it("F001 is a grant", () => expect(withTypes("F001").instruments).toEqual(["grant"]));
    it("F002 is a cooperative agreement, which the table's is_grant counts as a grant too", () => expect(withTypes("F002").instruments).toEqual(["cooperative_agreement"]));
    it("a listing with grant and other financial types keeps all of them, sorted", () => expect(withTypes("F003", "F001", "F001").instruments).toEqual(["grant", "loan"]));
    it.each([
      ["F003", "loan"], ["F004", "loan"], ["F005", "insurance"], ["F006", "direct_payment"], ["F007", "direct_payment"],
      ["F008", "other"], ["F009", "other"], ["F010", "other"],
    ])("%s is not a grant: %s", (code, instrument) => {
      expect(SAM_GRANT_TYPES).not.toContain(code);
      expect(withTypes(code).instruments).toEqual([instrument]);
    });
    it("a non-financial type (N001 to N007) is no instrument", () => expect(withTypes("N003", "N005").instruments).toEqual([]));
    it("no obligations at all is no instrument", () => {
      const l = listing();
      delete l.financialInformation;
      expect(mapListing(l)!.instruments).toEqual([]);
    });
  });

  it("leaves the award floor and ceiling null: the range is that of past awards, not an award floor or ceiling (T17-b)", () => {
    const l = listing();
    l.financialInformation.rangeAndAverageAssistance = [{ fiscalYear: 2026, minimumAwardAmount: 5, maximumAwardAmount: 1234.56 }];
    expect(mapListing(l)).toMatchObject({ award_floor_cents: null, award_ceiling_cents: null });
  });

  describe("applicant codes (SAM_APPLICANT_TO_CODE)", () => {
    const codes = (...types: string[]) => {
      const l = listing();
      l.criteriaForApplying.applicant.types = types.map((code) => ({ code, name: "x" }));
      return mapListing(l)!.applicant_codes;
    };
    it("maps the clear one-to-one types onto Grants.gov's codes, sorted, without repeats", () => {
      expect(codes("ET24020", "ET22010", "ET22030", "ET11010")).toEqual(["00", "01", "06", "99"]);
      expect(codes("ET23010")).toEqual(["07"]);
    });
    it("a nonprofit or a for-profit may or may not hold the narrower status: both Grants.gov codes", () => {
      expect(codes("ET41010")).toEqual(["12", "13", "20"]); // a nonprofit may be a private university: 20 too
      expect(codes("ET41020")).toEqual(["12", "13", "20"]);
      expect(codes("ET41030")).toEqual(["22", "23"]);
    });
    it("a state agency may be a public university: 06 as well as 00", () => expect(codes("ET22030")).toEqual(["00", "06"]));
    it("a type with no Grants.gov counterpart is code 25, so the eligibility text decides", () => expect(codes("ET21010", "ET24020")).toEqual(["01", "25"]));
    it("no types is no codes, so no hard rule is built", () => {
      const l = listing();
      l.criteriaForApplying.applicant.types = [];
      expect(mapListing(l)!.applicant_codes).toEqual([]);
    });
    it("covers the docs' 44 award-applicant codes, to codes the spec lists", () => {
      const spec = readFileSync("docs/superpowers/specs/2026-11-13-grant-intelligence-design.md", "utf8");
      const specCodes = [...spec.slice(spec.indexOf("**Applicant codes**"), spec.indexOf("Simpler's applicant-type names")).matchAll(/^\| (\d{2}) \|/gm)].map((m) => m[1]!);
      expect(Object.keys(SAM_APPLICANT_TO_CODE)).toHaveLength(44);
      for (const mapped of Object.values(SAM_APPLICANT_TO_CODE)) for (const c of mapped) expect(specCodes).toContain(c);
    });
  });

  it("its keys are exactly the upsert's: private.grant_opportunity_fields() as the migration states it, plus source_key, source_id and raw", () => {
    const sql = readFileSync("supabase/migrations/20261124100011_grants_opportunities.sql", "utf8");
    const fields = [.../create function private\.grant_opportunity_fields\(\)[\s\S]*?select array\[([\s\S]*?)\];/.exec(sql)![1]!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
    expect(fields).toHaveLength(33);
    expect(Object.keys(mapListing(listing())!).sort()).toEqual([...fields, "source_key", "source_id", "raw"].sort());
  });

  it("the migration accepts what it sends: a program with no close fields, a status the check lists", () => {
    const sql = readFileSync("supabase/migrations/20261124100011_grants_opportunities.sql", "utf8");
    expect(sql).toMatch(/when 'sam_listings' then source_status in \('active', 'inactive'\)/);
    expect(sql).toMatch(/\(close_at is not null\) = \(close_time_basis <> 'unknown'\)/); // close_at null with basis unknown satisfies it
    expect(sql).toMatch(/record_type in \('opportunity', 'program'\)/);
  });

  it("raw is the listing as received, but without its contacts (people's names, emails and phones)", () => {
    const r = mapListing(listing())!;
    expect(r.raw).toMatchObject({ assistanceListingId: "10.080", programId: "18aa264962af4fa0b73c40ab1f2f9202" });
    expect(r.raw).not.toHaveProperty("contacts");
    expect(JSON.stringify(r.raw)).not.toContain("danielle.cooke");
  });

  it("an inactive listing is inactive", () => {
    const l = listing();
    l.status = "Inactive";
    expect(mapListing(l)!.source_status).toBe("inactive");
  });

  describe("a wrong-typed or unknown value is a shape problem: the listing is skipped, never blanked", () => {
    const cases: [string, (l: Json) => void][] = [
      ["an unknown status", (l) => { l.status = "Retired"; }],
      ["a status of the wrong type", (l) => { l.status = 1; }],
      ["no assistanceListingId", (l) => { delete l.assistanceListingId; }],
      ["an assistanceListingId that is a number", (l) => { l.assistanceListingId = 10.08; }],
      ["an assistanceListingId that is not a listing number", (l) => { l.assistanceListingId = "../x"; }],
      ["a title of the wrong type", (l) => { l.title = ["x"]; }],
      ["a blank title", (l) => { l.title = "   "; }],
      ["a title over 1,000 characters", (l) => { l.title = "x".repeat(1001); }],
      ["a programId that is not a hex id", (l) => { l.programId = "not an id/../"; }],
      ["an unknown assistance type code", (l) => { l.financialInformation.obligations[0].assistanceType.code = "F099"; }],
      ["an obligation list that is not a list", (l) => { l.financialInformation.obligations = {}; }],
      ["an unknown applicant type code", (l) => { l.criteriaForApplying.applicant.types[0].code = "ET00000"; }],
      ["an eligibility text of the wrong type", (l) => { l.criteriaForApplying.applicant.description = 7; }],
      ["no programId (the listing's own page cannot be linked)", (l) => { delete l.programId; }],
      ["a null programId", (l) => { l.programId = null; }],
      ["a federal organization that is a string", (l) => { l.federalOrganization = "USDA"; }],
      ["a funder name over 500 characters", (l) => { l.federalOrganization.agency = "x".repeat(501); }],
      ["a program page of the wrong type", (l) => { l.programWebPage = 5; }],
      ["a published date of the wrong type", (l) => { l.publishedDate = 20251107; }],
      ["a listing that is not an object", () => {}],
    ];
    it.each(cases)("%s", (_name, change) => {
      const l = listing();
      change(l);
      expect(mapListing(_name === "a listing that is not an object" ? "x" : l)).toBeNull();
    });
    it("a field that is really not there is just not stated", () => {
      const l = { assistanceListingId: "10.080", status: "Active", title: "A program", programId: "18aa264962af4fa0b73c40ab1f2f9202" };
      expect(mapListing(l)).toMatchObject({
        source_id: "10.080", title: "A program", funder_name: null, funder_code: null, instruments: [], applicant_codes: [], award_floor_cents: null,
        eligibility_text: null, description: null, source_updated_at: null, official_url: "https://sam.gov/fal/18aa264962af4fa0b73c40ab1f2f9202/view",
      });
    });
    it("a published date that does not parse reads as not stated", () => {
      const l = listing();
      l.publishedDate = "yesterday";
      expect(mapListing(l)!.source_updated_at).toBeNull();
    });
  });
});

describe("page()", () => {
  it("asks for Active listings, 1000 a page, by GET, with the key as the api_key query parameter, on the test base", async () => {
    const { fetchImpl, calls } = stub(page1());
    const result = await available(` ${KEY} `, fetchImpl).page(1);
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]!.url);
    expect(`${url.origin}${url.pathname}`).toBe("http://127.0.0.1:9/assistance-listings/v1/search"); // the test override, never the real API
    expect(Object.fromEntries(url.searchParams)).toEqual({ api_key: KEY, pageSize: "1000", pageNumber: "1", status: "Active" });
    expect([...url.searchParams.keys()].at(-1)).toBe("api_key"); // last, so a log that truncates the URL never prints its start
    expect(calls[0]!.init.method).toBe("GET");
    expect(calls[0]!.init.redirect).toBe("error"); // fix wave C (L2): a redirect never carries the key in the query on
    const headers = new Headers(calls[0]!.init.headers);
    expect(headers.get("authorization")).toBeNull();
    expect(headers.get("x-api-key")).toBeNull(); // the key is in the query string only, once
    expect(result).toMatchObject({ totalPages: 1, skipped: 0 });
    expect(result.records.map((r) => [r.source_key, r.source_id, r.record_type])).toEqual([["sam_listings", "10.080", "program"]]);
  });

  it("sends a key with reserved characters percent-encoded, so it reads back exactly", async () => {
    const odd = "a+b&c=d%e/f?g#h";
    const { fetchImpl, calls } = stub(page1());
    await available(odd, fetchImpl).page(1);
    expect(new URL(calls[0]!.url).searchParams.get("api_key")).toBe(odd);
    expect(new URL(calls[0]!.url).searchParams.getAll("api_key")).toHaveLength(1);
  });

  it("asks for the page number it is given, and checks the answer is that page", async () => {
    const b = body();
    Object.assign(b, { pageNumber: 3, pageSize: 1000, totalPages: 3, totalRecords: 2001 }); // the last page holds the one record left
    const { fetchImpl, calls } = stub(b);
    expect((await available(KEY, fetchImpl).page(3)).totalPages).toBe(3);
    expect(new URL(calls[0]!.url).searchParams.get("pageNumber")).toBe("3");
    const wrong = await available(KEY, stub(page1()).fetchImpl).page(2).then(() => null, (e: unknown) => e); // the answer says page 1
    expect(wrong).toMatchObject({ code: "SAM_SHAPE" });
  });

  it("rejects a page that is not a whole number from 1", async () => {
    const { fetchImpl, calls } = stub(page1());
    for (const n of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) await expect(available(KEY, fetchImpl).page(n)).rejects.toBeInstanceOf(RangeError);
    expect(calls).toHaveLength(0);
  });

  describe("the page's own counts, so a wrong page base or a silent size cap fails loudly (review 1, Important 1)", () => {
    // A fake API that is 0-based: it echoes the number it was sent and serves records [n * size, (n + 1) * size) of 2,300 (page 0 = the first 1,000)
    const zeroBased = (): { fetchImpl: typeof fetch; calls: string[] } => {
      const calls: string[] = [];
      const fetchImpl = (async (url: string) => {
        calls.push(url);
        const n = Number(new URL(url).searchParams.get("pageNumber"));
        const count = Math.max(0, Math.min(1000, 2300 - n * 1000));
        return new Response(JSON.stringify({ totalRecords: 2300, pageSize: 1000, pageNumber: n, totalPages: 3, assistanceListingsData: Array.from({ length: count }, () => listing()) }), { status: 200 });
      }) as unknown as typeof fetch;
      return { fetchImpl, calls };
    };
    it("a 0-based API is caught on the second page, never read as if it were 1-based", async () => {
      const { fetchImpl } = zeroBased();
      const sam = available(KEY, fetchImpl);
      expect((await sam.page(1)).records).toHaveLength(1000); // looks right: a full page of 1000
      await expect(sam.page(2)).rejects.toMatchObject({ code: "SAM_SHAPE" }); // 300 records where a 1-based page 2 holds 1000
    });
    it("a page before the last holds exactly pageSize records and the last holds the rest", async () => {
      const mk = (n: number, count: number) => ({ totalRecords: 2300, pageSize: 1000, pageNumber: n, totalPages: 3, assistanceListingsData: Array.from({ length: count }, () => listing()) });
      expect((await available(KEY, stub(mk(2, 1000)).fetchImpl).page(2)).records).toHaveLength(1000);
      expect((await available(KEY, stub(mk(3, 300)).fetchImpl).page(3)).records).toHaveLength(300);
      for (const [n, count] of [[1, 999], [2, 1001], [3, 299], [3, 0]] as const) {
        await expect(available(KEY, stub(mk(n, count)).fetchImpl).page(n), `page ${n} with ${count}`).rejects.toMatchObject({ code: "SAM_SHAPE" });
      }
    }, 30_000); // parses about 3,600 listings; the 5 s default fails on a loaded machine
    it("a silent size cap (an answer whose pageSize is not the one asked for) is a shape error", async () => {
      const capped = { ...page1(), pageSize: 100, totalRecords: 1 };
      await expect(available(KEY, stub(capped).fetchImpl).page(1)).rejects.toMatchObject({ code: "SAM_SHAPE" });
    });
    it("a page past the last one, which holds nothing, is not an error", async () => {
      const past = { totalRecords: 2300, pageSize: 1000, pageNumber: 4, totalPages: 3, assistanceListingsData: [] };
      expect(await available(KEY, stub(past).fetchImpl).page(4)).toEqual({ records: [], total: 2300, totalPages: 3, skipped: 0, ids: [] });
    });
  });

  it("skips and counts a listing that does not parse, and keeps the rest", async () => {
    const b = page1();
    const bad = { ...listing(), assistanceListingId: "43.008", status: "Weird" };
    const other = { ...listing(), assistanceListingId: "43.009" };
    b.assistanceListingsData = [listing(), bad, other, "x"];
    b.totalRecords = 4;
    const result = await available(KEY, stub(b).fetchImpl).page(1);
    expect(result.records.map((r) => r.source_id)).toEqual(["10.080", "43.009"]);
    expect(result.skipped).toBe(2);
    // fix round 5 (review-fix4.md I-A): each listing's number as the record stores it, read apart from the strict parse; null where it has none
    expect(result.ids).toEqual(["10.080", "43.008", "43.009", null]);
    b.assistanceListingsData = [{ ...listing(), assistanceListingId: " 43.010 " }, { ...listing(), assistanceListingId: 43.01 }, { ...listing(), assistanceListingId: " " }, null];
    expect((await available(KEY, stub(b).fetchImpl).page(1)).ids).toEqual(["43.010", null, null, null]);
  });

  it("an envelope that does not parse is a shape error, not retried", async () => {
    for (const bad of [{ totalPages: 1, pageNumber: 1, assistanceListingsData: [] }, { ...page1(), totalPages: "1" }, { ...page1(), assistanceListingsData: {} }]) {
      const { fetchImpl, calls } = stub(bad);
      await expect(available(KEY, fetchImpl).page(1)).rejects.toMatchObject({ code: "SAM_SHAPE" });
      expect(calls).toHaveLength(1);
    }
    const { fetchImpl, calls } = stub({ status: 200, body: "<html>maintenance</html>" });
    await expect(available(KEY, fetchImpl).page(1)).rejects.toMatchObject({ code: "SAM_SHAPE" });
    expect(calls).toHaveLength(1);
  });

  it("never retries a 429: a daily quota does not clear in seconds, and each call spends one of 10 a day", async () => {
    const { fetchImpl, calls } = stub({ status: 429, headers: { "retry-after": "0" } });
    await expect(available(KEY, fetchImpl).page(1)).rejects.toMatchObject({ code: "SAM_HTTP_429", status: 429 });
    expect(calls).toHaveLength(1);
  });

  it("retries a 500 and then succeeds, but never a 401, a 400 or a 403", async () => {
    const retried = stub({ status: 500, headers: { "retry-after": "0" } }, page1());
    expect((await available(KEY, retried.fetchImpl).page(1)).records).toHaveLength(1);
    expect(retried.calls).toHaveLength(2);
    for (const status of [400, 401, 403]) {
      const { fetchImpl, calls } = stub({ status });
      await expect(available(KEY, fetchImpl).page(1)).rejects.toMatchObject({ code: `SAM_HTTP_${status}`, status });
      expect(calls).toHaveLength(1);
    }
  });

  it("gives up on a call past its deadline without sending anything", async () => {
    const { fetchImpl, calls } = stub(page1());
    await expect(available(KEY, fetchImpl).page(1, Date.now() - 1)).rejects.toMatchObject({ code: "SAM_TIMEOUT" });
    expect(calls).toHaveLength(0);
  });

  describe("the key never leaves in an error, a cause, a log line, raw or a recorded URL", () => {
    const leaks = (e: unknown): string => [e instanceof Error ? `${e.name} ${e.message} ${e.stack}` : String(e), JSON.stringify(e, Object.getOwnPropertyNames(e as object))].join(" ");
    const cases: [string, Answer | ((url: string) => Error)][] = [
      ["a 401 whose body echoes the key and the URL", { status: 401, body: JSON.stringify({ message: `bad key ${KEY}`, url: `https://api.sam.gov/x?api_key=${KEY}` }) }],
      ["a 500 whose body echoes the key", { status: 500, body: `oops ${KEY}`, headers: { "retry-after": "0" } }],
      ["a 429 whose body echoes the key", { status: 429, body: `slow down ${KEY}`, headers: { "retry-after": "0" } }],
      ["a 200 that is not JSON and echoes the key", { status: 200, body: `<html>${KEY}</html>` }],
      ["a network error whose message and cause hold the URL", (url) => new TypeError(`fetch failed ${url}`, { cause: new Error(`connect ETIMEDOUT ${url}`) })],
      ["a refused connection that holds the URL", (url) => Object.assign(new TypeError(`fetch failed ${url}`), { cause: Object.assign(new Error(`connect ECONNREFUSED ${url}`), { code: "ECONNREFUSED" }) })],
    ];
    it.each(cases)("%s", async (_name, answer) => {
      const calls: string[] = [];
      const fetchImpl = (async (url: string) => {
        calls.push(url);
        if (typeof answer === "function") throw answer(url);
        if (answer instanceof Error) throw answer;
        return new Response((answer as { body?: string }).body, { status: (answer as { status: number }).status, headers: (answer as { headers?: Record<string, string> }).headers });
      }) as unknown as typeof fetch;
      const error = await available(KEY, fetchImpl).page(1, Date.now() + 500).then(() => null, (e: unknown) => e);
      expect(error, "it threw").not.toBeNull();
      expect(calls.length).toBeGreaterThan(0);
      expect(calls[0]).toContain(KEY); // the request itself carries it, as SAM.gov requires
      expect(leaks(error)).not.toContain(KEY);
      expect(leaks(error)).not.toContain(encodeURIComponent(KEY));
      if (error instanceof ProviderError) expect(Object.values(error).map(String).join(" ")).not.toContain(KEY);
    });
    it("a fixture that carries the key in its text never lets it into a thrown error either", async () => {
      const error = await available(KEY, stub({ status: 400, body: `{"message":"${KEY}"}` }).fetchImpl).page(1).then(() => null, (e: unknown) => e);
      expect(leaks(error)).not.toContain(KEY);
    });
    it("a successful page's records hold no key (raw is the listing, not the request)", async () => {
      const result = await available(KEY, stub(page1()).fetchImpl).page(1);
      expect(JSON.stringify(result)).not.toContain(KEY);
    });
    it("the connector object holds no readable key either", () => {
      expect(JSON.stringify(samListings(KEY))).not.toContain(KEY);
      expect(Object.getOwnPropertyNames(samListings(KEY)).join(" ")).not.toContain(KEY);
    });
  });
});
