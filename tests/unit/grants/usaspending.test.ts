// Phase 3 Task 11: the USAspending connector, against the live responses recorded on 2026-11-16 (tests/fixtures/grants/usaspending). No test
// reaches the real API: every call goes through fetchImpl. The backoff waits run on fake timers.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderError } from "@/lib/automation/errors";
import { capAwardRaw } from "@/lib/grants/awards/normalized";
import { mapDetail, mapListRow, RECIPIENT_CLASS_MAP, usaspending } from "@/lib/grants/awards/usaspending";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- recorded API bodies
const fixture = (name: string): Json => JSON.parse(readFileSync(`tests/fixtures/grants/usaspending/${name}.json`, "utf8"));
const listPage = (): Json => structuredClone(fixture("list-47.084").response);
const rows = (): Json[] => listPage().results;
const nsf = (): Json => structuredClone(fixture("detail-nsf").response);
const nih = (): Json => structuredClone(fixture("detail-nih").response);
const YEARS = [2022, 2023, 2024, 2025, 2026] as const;
// USAspending's answer for an award id it does not have (GET /api/v2/awards/ASST_NON_DOESNOTEXIST0000_049/, live, 2026-11-16T18:57:30Z)
const NOT_FOUND = { detail: "No Award found with: {'generated_unique_award_id_legacy': 'ASST_NON_DOESNOTEXIST0000_049'}" };

// Each call answers with the next entry (the last repeats): an Error is thrown, a function builds the Response, a { status } is an error
// response with that body, anything else is a 200 JSON body.
function stub(...bodies: (Json | Error | (() => Response) | { status: number; headers?: Record<string, string>; body?: unknown })[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = bodies[Math.min(calls.length - 1, bodies.length - 1)]!;
    if (next instanceof Error) throw next;
    if (typeof next === "function") return next();
    if (typeof next.status === "number" && !("results" in next)) return new Response(JSON.stringify(next.body ?? {}), { status: next.status, headers: next.headers });
    return new Response(JSON.stringify(next), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}
const keys = (value: unknown): string[] =>
  Array.isArray(value) ? value.flatMap(keys)
  : value && typeof value === "object" ? Object.entries(value).flatMap(([k, v]) => [k, ...keys(v)])
  : [];

describe("mapListRow", () => {
  it("maps a recorded row: source_id is generated_internal_id, amounts in cents, the type description as its code", () => {
    const row = rows()[0]!;
    expect(mapListRow(row)).toEqual({
      source_id: "ASST_NON_2629018_049",
      award_number: "2629018",
      opportunity_number: null, // detail only
      awarding_agency: "National Science Foundation",
      awarding_sub_agency: "National Science Foundation",
      assistance_listings: ["47.084"],
      recipient_name: "ARINNA, INC",
      recipient_uei: "HCL5EQZE6A59",
      recipient_state: "CA",
      recipient_city: "SOUTH SAN FRANCISCO",
      place_state: "CA",
      recipient_classes: [], // detail only
      title: null, // USAspending has no title apart from its description, which is never stored
      amount_obligated_cents: 31_240_700,
      amount_total_cents: null,
      fiscal_year: 2026,
      award_date: "2026-09-14",
      start_date: "2026-10-01",
      end_date: "2028-09-30",
      award_type: "05",
      official_url: "https://www.usaspending.gov/award/ASST_NON_2629018_049",
      raw: capAwardRaw(row),
      source_updated_at: "2026-09-21T17:21:58.000Z",
    });
    expect(mapListRow(rows()[5]!)).toMatchObject({ award_type: "04", recipient_state: "AR" });
  });

  it("an award under two Assistance Listings gives both", () => {
    const row = rows()[10]!;
    expect(row["Assistance Listings"]).toHaveLength(2); // as recorded: [{cfda_number: "47.083", ...}, {cfda_number: "47.084", ...}]
    expect(mapListRow(row)?.assistance_listings).toEqual(["47.083", "47.084"]);
    expect(mapListRow(rows()[11]!)?.assistance_listings).toEqual(["47.076", "47.083", "47.084"]);
  });

  it("a contract row, or any type outside 02 to 05, is skipped", () => {
    const contract = { ...rows()[0]!, generated_internal_id: "CONT_AWD_47QSWA18D008F_4732_-NONE-_-NONE-", "Award Type": null, "Contract Award Type": "DEFINITIVE CONTRACT" };
    expect(mapListRow(contract)).toBeNull();
    expect(mapListRow({ ...rows()[0]!, "Award Type": "DIRECT PAYMENT FOR SPECIFIED USE, AS A SUBSIDY OR OTHER NON-REIMBURSABLE DIRECT FINANCIAL AID (C)" })).toBeNull();
    expect(mapListRow({ ...rows()[0]!, "Award Type": null })).toBeNull();
    expect(mapListRow({ ...rows()[0]!, generated_internal_id: "CONT_AWD_X" })).toBeNull();
  });

  it("the four grant types map as recorded live", () => {
    for (const [description, code] of [["BLOCK GRANT (A)", "02"], ["FORMULA GRANT (A)", "03"], ["PROJECT GRANT (B)", "04"], ["COOPERATIVE AGREEMENT (B)", "05"]]) {
      expect(mapListRow({ ...rows()[0]!, "Award Type": description })?.award_type).toBe(code);
    }
  });

  it("a de-obligation's negative amount is kept as given", () => {
    // ASST_NON_1605CA5MAP_075 (HHS, 93.778, a block grant) recorded live at -3,552,647,982.00
    expect(mapListRow({ ...rows()[0]!, "Award Amount": -3_552_647_982 })?.amount_obligated_cents).toBe(-355_264_798_200);
    expect(mapListRow({ ...rows()[0]!, "Award Amount": 0 })?.amount_obligated_cents).toBe(0); // a fully de-obligated award nets to zero
    expect(mapListRow({ ...rows()[0]!, "Award Amount": 3018.5 })?.amount_obligated_cents).toBe(301_850);
    expect(mapListRow({ ...rows()[0]!, "Award Amount": null })?.amount_obligated_cents).toBeNull();
  });

  it("the fiscal year is the federal one of the award date (October starts the next year)", () => {
    expect(mapListRow({ ...rows()[0]!, "Base Obligation Date": "2025-10-01" })?.fiscal_year).toBe(2026);
    expect(mapListRow({ ...rows()[0]!, "Base Obligation Date": "2025-09-30" })?.fiscal_year).toBe(2025);
    expect(mapListRow({ ...rows()[0]!, "Base Obligation Date": null })).toMatchObject({ fiscal_year: null, award_date: null });
    expect(mapListRow({ ...rows()[0]!, "Base Obligation Date": "2025-02-30" })).toMatchObject({ fiscal_year: null, award_date: null });
  });

  it("a state that is not two capital letters, or a foreign recipient, gives no state; the row is kept", () => {
    const row = rows()[0]!;
    row["Recipient Location"].state_code = null; // a foreign recipient, as recorded on awards to individuals abroad
    row["Primary Place of Performance"].state_code = "California";
    expect(mapListRow(row)).toMatchObject({ recipient_state: null, place_state: null, recipient_city: "SOUTH SAN FRANCISCO" });
  });

  it("no key of the result or of raw holds an email, a phone, an address or a description", () => {
    for (const row of rows()) {
      const record = mapListRow(row)!;
      expect(record).not.toBeNull();
      expect(keys(record).filter((k) => /mail|phone|^description$|address|zip|officer|executive|contact/i.test(k))).toEqual([]);
      expect(JSON.stringify(record.raw)).not.toContain("<address removed>");
    }
  });

  it("a row that does not parse is skipped", () => {
    expect(mapListRow(null)).toBeNull();
    expect(mapListRow({ ...rows()[0]!, "Award Amount": "312407" })).toBeNull();
    expect(mapListRow({ ...rows()[0]!, "Assistance Listings": "47.084" })).toBeNull();
  });
});

describe("mapDetail", () => {
  it("maps the recorded NSF and NIH details", () => {
    expect(mapDetail(nsf(), "ASST_NON_2550729_049")).toEqual({
      opportunity_number: "24-580", recipient_classes: ["for_profit", "small_business"], amount_total_cents: null, place_state: "CT",
      start_date: "2026-10-01", end_date: "2028-09-30",
    });
    expect(mapDetail(nih(), "ASST_NON_R41AI188982_075")).toEqual({
      opportunity_number: "PA-24-247", recipient_classes: ["for_profit", "small_business"], amount_total_cents: null, place_state: "CT",
      start_date: "2025-09-23", end_date: "2027-08-31",
    });
  });

  it("every recorded business_categories value maps to the class decided for it", () => {
    const recorded: string[] = fixture("business-categories").values;
    const expected: Record<string, string> = {
      "Category Business": "for_profit", "Not Designated a Small Business": "for_profit", "Small Business": "small_business",
      "Nonprofit Organization": "nonprofit", "Higher Education": "higher_education", "Higher Education (Private)": "higher_education",
      "Higher Education (Public)": "higher_education", Government: "government", "U.S. Regional/State Government": "government",
      Individuals: "individual",
    };
    expect([...recorded].sort()).toEqual(Object.keys(expected).sort());
    for (const value of recorded) {
      const detail = nsf();
      detail.recipient.business_categories = [value];
      expect(mapDetail(detail, "ASST_NON_2550729_049")?.recipient_classes, value).toEqual([expected[value]]);
      expect(RECIPIENT_CLASS_MAP[value]).toBe(expected[value]);
    }
  });

  it("an unknown value gives no class, never a guess; known ones beside it still count", () => {
    for (const value of ["Woman Owned Business", "Educational Institution", "small business", "constructor", "__proto__", "toString", ""]) {
      const detail = nsf();
      detail.recipient.business_categories = [value];
      expect(mapDetail(detail, "ASST_NON_2550729_049")?.recipient_classes, value).toEqual([]);
    }
    const detail = nsf();
    detail.recipient.business_categories = ["Government", "Native American Tribal Government", "Veteran Owned Business"];
    expect(mapDetail(detail, "ASST_NON_2550729_049")?.recipient_classes).toEqual(["government", "tribal"]);
    detail.recipient.business_categories = []; // as recorded on ASST_NON_2612569_049
    expect(mapDetail(detail, "ASST_NON_2550729_049")?.recipient_classes).toEqual([]);
  });

  it("the opportunity number is normalized; NOT APPLICABLE, blank and null are no number", () => {
    const detail = nsf();
    for (const [given, expected] of [["NSF 24-580", "24-580"], [" pa-24-245 ", "PA-24-245"], ["NOT APPLICABLE", null], ["not applicable", null], ["  ", null], [null, null]]) {
      detail.funding_opportunity.number = given;
      expect(mapDetail(detail, "ASST_NON_2550729_049")?.opportunity_number, String(given)).toBe(expected);
    }
  });

  it("a detail that does not parse, is not a grant, or is another award's is null", () => {
    expect(mapDetail(nsf(), "ASST_NON_2629018_049")).toBeNull();
    expect(mapDetail({ ...nsf(), type: "06" }, "ASST_NON_2550729_049")).toBeNull();
    const noCategories = nsf();
    delete noCategories.recipient.business_categories;
    expect(mapDetail(noCategories, "ASST_NON_2550729_049")).toBeNull();
    const noOpportunity = nsf();
    delete noOpportunity.funding_opportunity;
    expect(mapDetail(noOpportunity, "ASST_NON_2550729_049")).toBeNull();
    expect(mapDetail(null, "ASST_NON_2550729_049")).toBeNull();
  });

  it("dates that do not exist and odd states give null", () => {
    const detail = nsf();
    detail.period_of_performance = { start_date: "2026-02-30", end_date: null, last_modified_date: null };
    detail.place_of_performance.state_code = null;
    expect(mapDetail(detail, "ASST_NON_2550729_049")).toMatchObject({ start_date: null, end_date: null, place_state: null });
  });
});

describe("usaspending().list", () => {
  // date_type "date_signed" (ruling T11-e, spec §5.1): the window is compared with the base transaction date, which is the sort's Base Obligation
  // Date, so an award signed before the window is not returned for a later action (LIVE CHECK 1l)
  it("sends the listing, the four grant types, one signed-date period per fiscal year, the field list, limit, page and the award-date sort, and nothing else", async () => {
    const { fetchImpl, calls } = stub(listPage());
    await usaspending({ fetchImpl }).list("47.084", 2, YEARS);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("http://127.0.0.1:9/api/v2/search/spending_by_award/"); // the test override, never the real API
    expect(calls[0]!.init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      filters: {
        award_type_codes: ["02", "03", "04", "05"],
        program_numbers: ["47.084"],
        time_period: [
          { start_date: "2021-10-01", end_date: "2022-09-30", date_type: "date_signed" },
          { start_date: "2022-10-01", end_date: "2023-09-30", date_type: "date_signed" },
          { start_date: "2023-10-01", end_date: "2024-09-30", date_type: "date_signed" },
          { start_date: "2024-10-01", end_date: "2025-09-30", date_type: "date_signed" },
          { start_date: "2025-10-01", end_date: "2026-09-30", date_type: "date_signed" },
        ],
      },
      fields: ["Award ID", "Recipient Name", "Recipient UEI", "Recipient Location", "Primary Place of Performance", "Start Date", "End Date",
        "Award Amount", "Awarding Agency", "Awarding Sub Agency", "Award Type", "Assistance Listings", "Base Obligation Date", "Last Modified Date",
        "generated_internal_id"],
      limit: 100,
      page: 2,
      sort: "Base Obligation Date",
      order: "desc",
    });
    const headers = new Headers(calls[0]!.init.headers);
    expect(headers.get("user-agent")).toBe("TrifectaCRM-grants/1.0");
    expect([...headers.keys()].sort()).toEqual(["content-type", "user-agent"]);
  });

  it("returns the mapped rows, hasNext from page_metadata, and counts the rows it skipped", async () => {
    const page = listPage();
    page.results.push({ ...page.results[0], generated_internal_id: "CONT_AWD_X_1", "Award Type": null }, { ...page.results[1], "Award Amount": "x" });
    const { fetchImpl } = stub(page);
    const result = await usaspending({ fetchImpl }).list("47.084", 1, YEARS);
    expect(result.records.map((r) => r.source_id)).toEqual(rows().map((r) => r.generated_internal_id));
    expect(result).toMatchObject({ hasNext: true, skipped: 2 });
    const last = listPage();
    last.page_metadata.hasNext = false;
    expect(await usaspending({ fetchImpl: stub(last).fetchImpl }).list("47.084", 3, YEARS)).toMatchObject({ hasNext: false, skipped: 0 });
  });

  it("refuses a malformed listing, page or fiscal year before calling", async () => {
    const { fetchImpl, calls } = stub(listPage());
    const api = usaspending({ fetchImpl });
    await expect(api.list("47084", 1, YEARS)).rejects.toThrow(RangeError);
    // bare NN.NNN only, as USAspending writes them and grant_award_listings stores them: a caller turns "84.305A" into "84.305" first
    for (const listing of ["84.305A", "84.3051", "84.30", " 47.084", "47.084 "]) await expect(api.list(listing, 1, YEARS), listing).rejects.toThrow(RangeError);
    await expect(api.list("47.084", 0, YEARS)).rejects.toThrow(RangeError);
    await expect(api.list("47.084", 1, [])).rejects.toThrow(RangeError);
    await expect(api.list("47.084", 1, [2007])).rejects.toThrow(RangeError); // searches start at 2007-10-01 (FY2008), as the API's message says
    await expect(api.list("47.084", 1, [2026.5])).rejects.toThrow(RangeError);
    expect(calls).toHaveLength(0);
  });

  it("a page without page_metadata.hasNext or results is a shape change", async () => {
    const noFlag = listPage();
    delete noFlag.page_metadata.hasNext;
    await expect(usaspending({ fetchImpl: stub(noFlag).fetchImpl }).list("47.084", 1, YEARS)).rejects.toMatchObject({ code: "USASPENDING_SHAPE" });
    const noResults = listPage();
    delete noResults.results;
    await expect(usaspending({ fetchImpl: stub(noResults).fetchImpl }).list("47.084", 1, YEARS)).rejects.toMatchObject({ code: "USASPENDING_SHAPE" });
    const garbled = stub(() => new Response("<html>", { status: 200 }));
    await expect(usaspending({ fetchImpl: garbled.fetchImpl }).list("47.084", 1, YEARS)).rejects.toMatchObject({ code: "USASPENDING_SHAPE" });
    expect(garbled.calls).toHaveLength(1); // never retried
  });

  it("calls api.usaspending.gov when no test override is set (fetchImpl still answers)", async () => {
    vi.stubEnv("USASPENDING_BASE_URL", "");
    try {
      const { fetchImpl, calls } = stub(listPage(), nsf());
      await usaspending({ fetchImpl }).list("47.084", 1, YEARS);
      await usaspending({ fetchImpl }).detail("ASST_NON_2550729_049");
      expect(calls.map((c) => c.url)).toEqual(["https://api.usaspending.gov/api/v2/search/spending_by_award/", "https://api.usaspending.gov/api/v2/awards/ASST_NON_2550729_049/"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("usaspending().detail", () => {
  it("reads one award by its generated id", async () => {
    const { fetchImpl, calls } = stub(nsf());
    expect(await usaspending({ fetchImpl }).detail("ASST_NON_2550729_049")).toMatchObject({ opportunity_number: "24-580", place_state: "CT" });
    expect(calls[0]!.url).toBe("http://127.0.0.1:9/api/v2/awards/ASST_NON_2550729_049/");
    expect(calls[0]!.init).toMatchObject({ method: "GET", redirect: "error" });
    expect(calls[0]!.init.body).toBeUndefined();
  });

  it("is null for USAspending's own not-found answer, and throws on any other 404", async () => {
    const missing = stub({ status: 404, body: NOT_FOUND });
    expect(await usaspending({ fetchImpl: missing.fetchImpl }).detail("ASST_NON_DOESNOTEXIST0000_049")).toBeNull();
    expect(missing.calls).toHaveLength(1);
    await expect(usaspending({ fetchImpl: stub({ status: 404, body: { detail: "Not found." } }).fetchImpl }).detail("ASST_NON_2550729_049"))
      .rejects.toMatchObject({ code: "USASPENDING_HTTP_404" });
  });

  it("another award's detail, or one that does not parse, throws a shape change", async () => {
    await expect(usaspending({ fetchImpl: stub(nsf()).fetchImpl }).detail("ASST_NON_2629018_049")).rejects.toMatchObject({ code: "USASPENDING_SHAPE" });
    await expect(usaspending({ fetchImpl: stub({ id: 1 }).fetchImpl }).detail("ASST_NON_2550729_049")).rejects.toMatchObject({ code: "USASPENDING_SHAPE" });
  });

  it("refuses an id that is not an assistance award's before calling", async () => {
    const { fetchImpl, calls } = stub(nsf());
    for (const id of ["CONT_AWD_X", "", "ASST_NON_a/../b", `ASST_NON_${"9".repeat(200)}`]) {
      await expect(usaspending({ fetchImpl }).detail(id), id).rejects.toThrow(RangeError);
    }
    expect(calls).toHaveLength(0);
  });
});

describe("backoff on 429 and 5xx (T11-d, fake timers, no real waiting)", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "Date"] }));
  afterEach(() => void vi.useRealTimers());
  const settle = async <T,>(p: Promise<T>) => {
    const result = p.then((value) => ({ value }), (error: unknown) => ({ error }));
    await vi.runAllTimersAsync();
    return result;
  };

  it("honours Retry-After on a 429 and a 503, then succeeds", async () => {
    const flaky = stub({ status: 429, headers: { "retry-after": "3" } }, { status: 503, headers: { "retry-after": "1" } }, nsf());
    const start = Date.now();
    expect(await settle(usaspending({ fetchImpl: flaky.fetchImpl }).detail("ASST_NON_2550729_049"))).toMatchObject({ value: { place_state: "CT" } });
    expect(flaky.calls).toHaveLength(3);
    expect(Date.now() - start).toBe(4_000);
  });

  it("retries at most 3 times, at least a second apart even with Retry-After 0, then gives up with the provider's code", async () => {
    const down = stub({ status: 500, headers: { "retry-after": "0" } });
    const start = Date.now();
    const failure = await settle(usaspending({ fetchImpl: down.fetchImpl }).list("47.084", 1, YEARS));
    expect(failure).toMatchObject({ error: { code: "USASPENDING_HTTP_500" } });
    expect((failure as { error: unknown }).error).toBeInstanceOf(ProviderError);
    expect(down.calls).toHaveLength(4);
    expect(Date.now() - start).toBe(3_000);
    // the one-second floor is held to the deadline too
    const late = stub({ status: 500, headers: { "retry-after": "0" } }, listPage());
    expect(await settle(usaspending({ fetchImpl: late.fetchImpl }).list("47.084", 1, YEARS, Date.now() + 900))).toMatchObject({ error: { code: "USASPENDING_HTTP_500" } });
    expect(late.calls).toHaveLength(1);
  });

  it("without Retry-After waits about 1, 2 and 4 seconds", async () => {
    const down = stub({ status: 502 }, { status: 502 }, { status: 502 }, listPage());
    const start = Date.now();
    expect(await settle(usaspending({ fetchImpl: down.fetchImpl }).list("47.084", 1, YEARS))).toMatchObject({ value: { hasNext: true } });
    expect(down.calls).toHaveLength(4);
    expect(Date.now() - start).toBeGreaterThanOrEqual(7_000 * 0.8);
    expect(Date.now() - start).toBeLessThanOrEqual(7_000 * 1.2);
  });

  it("never retries a 400, and a network failure is retried", async () => {
    const bad = stub({ status: 400, body: { detail: "Field 'limit' value '200' is above max '100'" } });
    expect(await settle(usaspending({ fetchImpl: bad.fetchImpl }).list("47.084", 1, YEARS))).toMatchObject({ error: { code: "USASPENDING_HTTP_400" } });
    expect(bad.calls).toHaveLength(1);
    const network = stub(new TypeError("fetch failed"), nsf());
    expect(await settle(usaspending({ fetchImpl: network.fetchImpl }).detail("ASST_NON_2550729_049"))).toMatchObject({ value: { place_state: "CT" } });
    expect(network.calls).toHaveLength(2);
  });

  it("no wait runs past the caller's deadline, and a long Retry-After is left to the job queue", async () => {
    const soon = stub({ status: 503, headers: { "retry-after": "2" } }, nsf());
    const failure = await settle(usaspending({ fetchImpl: soon.fetchImpl }).detail("ASST_NON_2550729_049", Date.now() + 1_500));
    expect(failure).toMatchObject({ error: { code: "USASPENDING_HTTP_503", retryAfterMs: 2_000 } });
    expect(soon.calls).toHaveLength(1);
    const slow = stub({ status: 429, headers: { "retry-after": "60" } }, nsf());
    expect(await settle(usaspending({ fetchImpl: slow.fetchImpl }).detail("ASST_NON_2550729_049"))).toMatchObject({ error: { code: "USASPENDING_HTTP_429", retryAfterMs: 60_000 } });
    expect(slow.calls).toHaveLength(1);
  });

  it("a body that fails while reading is a network error, retried, never a shape change", async () => {
    const reset = stub(() => new Response(new ReadableStream({ start: (c) => c.error(new TypeError("terminated")) }), { status: 200 }), nsf());
    expect(await settle(usaspending({ fetchImpl: reset.fetchImpl }).detail("ASST_NON_2550729_049"))).toMatchObject({ value: { place_state: "CT" } });
    expect(reset.calls).toHaveLength(2);
  });
});
