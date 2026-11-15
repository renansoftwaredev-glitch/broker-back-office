// Task 15: the Grants.gov legacy connector, against the live responses recorded on 2026-11-14 (tests/fixtures/grants/grants-gov). No test
// reaches the real API: every call goes through fetchImpl.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderError } from "@/lib/automation/errors";
import { capRaw, closeFields, parseSourceDate, RAW_MAX_BYTES } from "@/lib/grants/connectors/normalized";
import { legacyBackend, mapDetail, mapSearchHit } from "@/lib/grants/connectors/grants-gov-legacy";
import { grantStatus } from "@/lib/grants/status";
import { localDate } from "@/lib/time";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- recorded API bodies
const fixture = (name: string): Json => JSON.parse(readFileSync(`tests/fixtures/grants/grants-gov/${name}.json`, "utf8")).response;
const detail = (id: string): Json => structuredClone(fixture(`fetch-${id}`).data);
const hits = (): Json[] => structuredClone(fixture("search2-posted").data.oppHits);
const ET_DEFAULT = { time: "23:59:59.999", tz: "America/New_York" };
const NOW = new Date("2026-11-14T22:00:00Z");

// Each call answers with the next entry (the last repeats): an Error is thrown, a function builds the Response, a { status } is an empty
// error response, anything else is a 200 JSON body.
function stub(...bodies: (Json | Error | (() => Response) | { status: number; headers?: Record<string, string> })[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = bodies[Math.min(calls.length - 1, bodies.length - 1)]!;
    if (next instanceof Error) throw next;
    if (typeof next === "function") return next();
    if (typeof next.status === "number" && !("errorcode" in next)) return new Response("{}", { status: next.status, headers: next.headers });
    return new Response(JSON.stringify(next), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe("parseSourceDate (Review Focus 1)", () => {
  it.each(["11202026", "11/20/2026", "Nov 20, 2026", "2026-11-20", "Nov 20, 2026 12:00:00 AM EST"])("%s is 2026-11-20", (raw) => {
    expect(parseSourceDate(raw)).toBe("2026-11-20");
  });
  it.each(["", "See announcement", "13/45/2026", "02/30/2026", "Foo 20, 2026", null, undefined])("%s is null", (raw) => {
    expect(parseSourceDate(raw)).toBeNull();
  });
});

describe("the detail mapper (fetchOpportunity)", () => {
  it("maps the posted NIH record: id as a string, instruments, applicant codes from applicantTypes[].id", () => {
    const r = mapDetail(detail("357305"), null)!;
    expect(r).toMatchObject({
      source_key: "grants_gov", source_id: "357305", record_type: "opportunity", backend: "legacy", simpler_id: null,
      opportunity_number: "PAR-25-274", funder_name: "National Institutes of Health", funder_code: "HHS-NIH11",
      official_url: "https://grants.gov/search-results-detail/357305",
      // the http link is passed over for the https one Grants.gov gives beside it
      additional_info_url: "https://grants.nih.gov/grants/guide/pa-files/PAR-25-274.html",
      instruments: ["grant"], source_status: "posted", open_date: "2024-11-21", close_date: "2026-11-17", archive_date: "2026-12-23",
      rolling: false, cost_sharing: false, assistance_listings: ["93.213"], activities: "Health",
      source_updated_at: "2025-03-31T13:10:59.000Z",
    });
    expect(r.applicant_codes).toEqual(["00", "01", "02", "04", "05", "06", "07", "08", "11", "12", "13", "20", "22", "23", "25"]);
    expect(r.eligibility_text).toMatch(/^Other Eligible Applicants include the following/);
    expect(r.description).toMatch(/^<p>The goal of this notice of funding opportunity/);
  });

  it("maps the DOE cooperative agreement: money in cents, awards, attachments", () => {
    const r = mapDetail(detail("329436"), null)!;
    expect(r).toMatchObject({
      source_id: "329436", instruments: ["cooperative_agreement"], applicant_codes: ["06", "20"], funder_name: "Idaho Field Office",
      award_ceiling_cents: 300_000_000, total_funding_cents: 5_000_000_000, expected_awards: 80, close_date: "2030-10-14",
      close_date_text: "Initial Application due date of 12/02/2020.The FOA will be open continuously through October 14, 2030.",
      additional_info_url: "https://neup.inl.gov/SitePages/Home.aspx", source_updated_at: "2025-03-04T16:10:05.000Z",
    });
    expect(r.attachments).toHaveLength(5);
    expect(r.attachments[0]).toEqual({
      name: "DE-FOA-0002265 Amend 004_Final.pdf", url: "https://apply07.grants.gov/grantsws/rest/opportunity/att/download/346954",
      mime: "application/pdf", size: 375042,
    });
  });

  it("maps the forecast from its forecast block, with no close date", () => {
    const r = mapDetail(detail("355824"), ET_DEFAULT)!;
    expect(r).toMatchObject({
      source_id: "355824", source_status: "forecasted", instruments: ["grant"], open_date: "2024-08-01",
      award_floor_cents: 45_000_000, award_ceiling_cents: 60_000_000, total_funding_cents: 500_000_000, expected_awards: 9,
      close_date: null, close_at: null, close_tz: null, close_time_basis: "unknown",
      close_date_text: "Applications must be submitted electronically no later than 6:00 pm Eastern Time.",
    });
    expect(r.description).toMatch(/^The Office of Minority Health announces/);
  });

  it.each([
    ["357305", ["award_floor_cents", "award_ceiling_cents", "total_funding_cents", "expected_awards", "close_date_text", "locations", "submission_text"]],
    ["329436", ["award_floor_cents", "eligibility_text", "locations", "submission_text"]],
    ["355824", ["eligibility_text", "archive_date", "additional_info_url", "close_date", "locations", "submission_text"]],
  ])("%s: every field the record lacks is null, never an empty string or 0", (id, missing) => {
    const r = mapDetail(detail(id), null)! as Json;
    for (const key of missing) expect(r[key], key).toBeNull();
    expect(Object.entries(r).filter(([, v]) => v === "" || v === 0 || v === undefined)).toEqual([]);
  });

  it("normalizes every Grants.gov funding instrument code", () => {
    const d = detail("357305");
    d.synopsis.fundingInstruments = [{ id: "PC" }, { id: "O" }, { id: "G" }, { id: "CA" }, { id: "G" }, { id: "ZZ" }];
    expect(mapDetail(d, null)!.instruments).toEqual(["cooperative_agreement", "grant", "other", "procurement_contract"]);
  });

  it("an unparseable close date maps to null, so the grant is Unverified, never Open", () => {
    const d = detail("357305");
    d.synopsis.responseDate = "See announcement";
    const r = mapDetail(d, ET_DEFAULT)!;
    expect(r).toMatchObject({ close_date: null, close_at: null, close_tz: null, close_time_basis: "unknown" });
    const s = grantStatus({ ...r, data_origin: "live", last_verified_at: NOW.toISOString(), review_state: null, recheck_due: null, record_type: "opportunity" }, NOW);
    expect(s).toMatchObject({ shown: "unverified", reason: "no close date stated" });
  });

  it("a close date with no time: the cited source default when it is set, else unknown with no instant (F2)", () => {
    expect(mapDetail(detail("357305"), null)).toMatchObject({ close_date: "2026-11-17", close_at: null, close_tz: null, close_time_basis: "unknown" });
    const r = mapDetail(detail("357305"), ET_DEFAULT)!;
    expect(r).toMatchObject({ close_date: "2026-11-17", close_at: "2026-11-18T04:59:59.999Z", close_tz: "America/New_York", close_time_basis: "source_default" });
    expect(localDate(new Date(r.close_at!), r.close_tz!)).toBe(r.close_date); // the database's close-day check
  });

  it("the default instant stays on the close date across daylight saving, and a Postgres time string reads the same", () => {
    expect(closeFields("2027-06-30", ET_DEFAULT).close_at).toBe("2027-07-01T03:59:59.999Z"); // EDT
    expect(closeFields("2026-11-01", ET_DEFAULT).close_at).toBe("2026-11-02T04:59:59.999Z"); // the day clocks fall back
    expect(closeFields("2026-11-17", { time: "23:59:00", tz: "America/New_York" }).close_at).toBe("2026-11-18T04:59:00.000Z");
    expect(() => closeFields("2026-11-17", { time: "midnight", tz: "America/New_York" })).toThrow(RangeError);
  });

  it("a time stated in free text is kept in close_date_text and never parsed (the requirement review states it, Task 22)", () => {
    const d = detail("357305");
    d.synopsis.responseDateDesc = "Applications are due by 5:00 PM Eastern Time on the due date.";
    expect(mapDetail(d, null)).toMatchObject({ close_date_text: d.synopsis.responseDateDesc, close_at: null, close_time_basis: "unknown" });
    expect(mapDetail(d, ET_DEFAULT)).toMatchObject({ close_at: "2026-11-18T04:59:59.999Z", close_time_basis: "source_default" });
  });

  it("raw is the parsed record (no revision history) and is dropped, never sent past the cap, when too large", () => {
    const r = mapDetail(detail("329436"), null)! as { raw: Json; description: string };
    expect(r.raw.id).toBe(329436);
    expect(r.raw.opportunityHistoryDetails).toBeUndefined();
    const big = detail("329436");
    big.synopsis.synopsisDesc = "x".repeat(RAW_MAX_BYTES);
    const capped = mapDetail(big, null)!;
    expect(capped.raw).toBeNull();
    expect(capped.description).toHaveLength(RAW_MAX_BYTES);
    expect(capRaw({ a: [1, 2] })).toEqual({ a: [1, 2] });
  });

  it("a bad attachment is dropped and the rest of the detail is kept", () => {
    const d = detail("329436");
    d.synopsisAttachmentFolders[0].synopsisAttachments[0].fileLobSize = "375042";
    d.synopsisAttachmentFolders[1].synopsisAttachments[0].id = 1.5;
    d.synopsisAttachmentFolders.push("not a folder", { synopsisAttachments: "none" });
    const r = mapDetail(d, null)!;
    expect(r).not.toBeNull();
    expect(r.attachments.map((a) => a.name)).toEqual(["DE-FOA-0002265 Amend 001.pdf", "DE-FOA-0002265 Amend 003_FINAL.pdf", "DE-FOA-0002265 Amend 002 Final.pdf"]);
    expect(r.title).toBe(detail("329436").opportunityTitle);
  });

  it("its keys are exactly the upsert's: private.grant_opportunity_fields() as the migration states it, plus source_key, source_id and raw", () => {
    const sql = readFileSync("supabase/migrations/20261114001300_grants_opportunities.sql", "utf8");
    const body = /create function private\.grant_opportunity_fields\(\)[\s\S]*?select array\[([\s\S]*?)\];/.exec(sql)![1]!;
    const fields = [...body.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
    expect(fields).toHaveLength(33);
    for (const id of ["357305", "355824", "329436"]) {
      expect(Object.keys(mapDetail(detail(id), null)!).sort(), id).toEqual([...fields, "source_key", "source_id", "raw"].sort());
    }
    const searchKeys = new Set([...hits(), ...fixture("search2-posted-page2").data.oppHits].flatMap((h) => Object.keys(mapSearchHit(h, ET_DEFAULT) ?? {})));
    expect([...searchKeys].filter((k) => !fields.includes(k) && k !== "source_key" && k !== "source_id")).toEqual([]);
  });

  it("a record that does not parse maps to null", () => {
    const d = detail("357305");
    delete d.synopsis; // a posted record without its synopsis block
    expect(mapDetail(d, null)).toBeNull();
    expect(mapDetail({ ...detail("357305"), ost: "WITHDRAWN" }, null)).toBeNull();
  });
});

describe("the search mapper (search2)", () => {
  it("carries only the keys search2 gives, never a null placeholder for one it lacks (T15-b)", () => {
    const r = mapSearchHit(hits().find((h) => h.id === "357305"), null)!;
    expect(r).toEqual({
      source_key: "grants_gov", source_id: "357305", record_type: "opportunity", backend: "legacy",
      official_url: "https://grants.gov/search-results-detail/357305", source_status: "posted",
      title: "Feasibility Clinical Trials of Mind and Body Interventions for NCCIH High Priority Research Topics (R34 Clinical Trial Required)",
      opportunity_number: "PAR-25-274", funder_name: "National Institutes of Health", funder_code: "HHS-NIH11",
      open_date: "2024-11-21", close_date: "2026-11-17", close_at: null, close_tz: null, close_time_basis: "unknown", assistance_listings: ["93.213"],
    });
  });

  it("an empty closeDate leaves out all four close fields, so search never clears a detail's date (T15-h, recorded 103313 and 355824)", () => {
    const page2 = structuredClone(fixture("search2-posted-page2").data.oppHits) as Json[];
    for (const hit of [page2.find((h) => h.id === "103313")!, hits().find((h) => h.id === "355824")!]) {
      expect(hit.closeDate).toBe("");
      const r = mapSearchHit(hit, ET_DEFAULT)!;
      expect(["close_date", "close_at", "close_tz", "close_time_basis"].filter((k) => k in r)).toEqual([]);
    }
  });

  it("a search date that does not parse is left out too, never sent as null (T15-h)", () => {
    const r = mapSearchHit({ ...hits().find((h) => h.id === "357305")!, openDate: "TBD", closeDate: "See announcement" }, ET_DEFAULT)!;
    expect(["open_date", "close_date", "close_at", "close_tz", "close_time_basis"].filter((k) => k in r)).toEqual([]);
  });

  it("no field search2 sends as an empty string reaches a search record, on every recorded hit (T15-h)", () => {
    const FIELD: Record<string, string> = { number: "opportunity_number", agency: "funder_name", agencyCode: "funder_code", openDate: "open_date", closeDate: "close_date", cfdaList: "assistance_listings" };
    const all = [...hits(), ...(fixture("search2-posted-page2").data.oppHits as Json[])];
    const empty = all.flatMap((h) => Object.keys(FIELD).filter((k) => h[k] === "").map((k) => [h, k] as const));
    expect(empty.length).toBeGreaterThanOrEqual(15); // 7 forecasts and 8 posted hits have closeDate ""
    for (const [hit, key] of empty) expect(mapSearchHit(hit, null)!, `${hit.id} ${key}`).not.toHaveProperty(FIELD[key]!);
    const blanked = { ...all[3]!, number: " ", agency: "", agencyCode: "", openDate: "", closeDate: "", cfdaList: [] };
    expect(Object.keys(mapSearchHit(blanked, null)!).sort()).toEqual(["backend", "official_url", "record_type", "source_id", "source_key", "source_status", "title"]);
  });

  it("a hit that leaves out closeDate leaves out all four close fields", () => {
    const hit = hits()[3]!;
    delete hit.closeDate;
    const r = mapSearchHit(hit, ET_DEFAULT)!;
    expect(["close_date", "close_at", "close_tz", "close_time_basis"].filter((k) => k in r)).toEqual([]);
  });

  it.each(["357305", "355824", "329436"])("%s: every key search carries agrees with the detail fetch, so the daily sync does not flip it", (id) => {
    const fromSearch = mapSearchHit(hits().find((h) => h.id === id), ET_DEFAULT)! as Json;
    const fromDetail = mapDetail(detail(id), ET_DEFAULT)! as Json;
    for (const key of Object.keys(fromSearch)) expect(fromSearch[key], key).toEqual(fromDetail[key]);
  });
});

describe("legacyBackend", () => {
  it("search posts the brief's body with the page's start record, as TrifectaCRM-grants/1.0, and maps the page", async () => {
    const { fetchImpl, calls } = stub(fixture("search2-posted"));
    const page = await legacyBackend({ fetchImpl }).search(1);
    expect(page).toMatchObject({ total: 1428, skipped: 0, hasMore: true });
    expect(page.records).toHaveLength(25);
    expect(calls[0]!.url).toMatch(/\/v1\/api\/search2$/);
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.redirect).toBe("error"); // fix wave C (L2): a redirect never carries the request on
    expect(new Headers(calls[0]!.init.headers).get("user-agent")).toBe("TrifectaCRM-grants/1.0");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ oppStatuses: "forecasted|posted", rows: 25, startRecordNum: 0 });
    await legacyBackend({ fetchImpl }).search(3);
    expect(JSON.parse(String(calls[1]!.init.body)).startRecordNum).toBe(50);
  });

  it("the second page continues the first: it starts at record 25 and repeats no id (both recorded live)", async () => {
    const page2Body = fixture("search2-posted-page2");
    expect(page2Body.data).toMatchObject({ startRecord: 25, hitCount: 1428 });
    const { fetchImpl, calls } = stub(fixture("search2-posted"), page2Body);
    const backend = legacyBackend({ fetchImpl });
    const page1 = await backend.search(1);
    const page2 = await backend.search(2);
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ oppStatuses: "forecasted|posted", rows: 25, startRecordNum: 25 });
    expect(page2).toMatchObject({ total: 1428, skipped: 0, hasMore: true });
    expect(page2.records).toHaveLength(25);
    const first = new Set(page1.records.map((r) => r.source_id));
    expect(page2.records.filter((r) => first.has(r.source_id))).toEqual([]);
  });

  it("a malformed hit (no id) is skipped and counted", async () => {
    const body = fixture("search2-posted");
    delete body.data.oppHits[2].id;
    body.data.oppHits[5].oppStatus = "deleted";
    const page = await legacyBackend({ fetchImpl: stub(body).fetchImpl }).search(1);
    expect(page.skipped).toBe(2);
    expect(page.records).toHaveLength(23);
  });

  it("the last page has no more, and an empty page never asks for another", async () => {
    const body = fixture("search2-posted");
    body.data.hitCount = 75;
    expect((await legacyBackend({ fetchImpl: stub(body).fetchImpl }).search(3)).hasMore).toBe(false);
    body.data.oppHits = [];
    body.data.hitCount = 1428;
    expect((await legacyBackend({ fetchImpl: stub(body).fetchImpl }).search(9)).hasMore).toBe(false);
    await expect(legacyBackend({ fetchImpl: stub(body).fetchImpl }).search(0)).rejects.toThrow(RangeError);
  });

  it("fetch posts the numeric id and maps the record with the source default it was given", async () => {
    const { fetchImpl, calls } = stub(fixture("fetch-357305"));
    const r = await legacyBackend({ fetchImpl, closeDefault: ET_DEFAULT }).fetch("357305");
    expect(r).toMatchObject({ source_id: "357305", close_time_basis: "source_default" });
    expect(calls[0]!.url).toMatch(/\/v1\/api\/fetchOpportunity$/);
    expect(calls[0]!.init.redirect).toBe("error");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ opportunityId: 357305 });
    await expect(legacyBackend({ fetchImpl }).fetch("35x")).rejects.toThrow(RangeError);
  });

  it("fetch: an unknown id is null, as Grants.gov answers it (recorded live)", async () => {
    const unknown = fixture("fetch-1");
    expect(unknown).toMatchObject({ errorcode: 0, data: { errorMessages: ["There is no record found for your search."] } });
    expect(await legacyBackend({ fetchImpl: stub(unknown).fetchImpl }).fetch("1")).toBeNull();
  });

  it("fetch: a record that does not parse, an empty answer, another id or an API error throws", async () => {
    await expect(legacyBackend({ fetchImpl: stub({ errorcode: 0, msg: "Webservice Succeeds", data: null }).fetchImpl }).fetch("1")).rejects.toMatchObject({ code: "GRANTS_GOV_SHAPE" });
    const noId = fixture("fetch-1");
    noId.data.errorMessages = [];
    await expect(legacyBackend({ fetchImpl: stub(noId).fetchImpl }).fetch("1")).rejects.toMatchObject({ code: "GRANTS_GOV_SHAPE" });
    const broken = fixture("fetch-357305");
    delete broken.data.synopsis;
    await expect(legacyBackend({ fetchImpl: stub(broken).fetchImpl }).fetch("357305")).rejects.toMatchObject({ code: "GRANTS_GOV_SHAPE" });
    await expect(legacyBackend({ fetchImpl: stub(fixture("fetch-357305")).fetchImpl }).fetch("329436")).rejects.toMatchObject({ code: "GRANTS_GOV_SHAPE" });
    await expect(legacyBackend({ fetchImpl: stub({ errorcode: 1, msg: "x" }).fetchImpl }).fetch("1")).rejects.toMatchObject({ code: "GRANTS_GOV_API_ERROR" });
  });

  it("retries 429 and 5xx up to three times, honouring Retry-After, and never a 400", async () => {
    const flaky = stub({ status: 503, headers: { "retry-after": "0" } }, { status: 429, headers: { "retry-after": "0" } }, fixture("fetch-357305"));
    expect(await legacyBackend({ fetchImpl: flaky.fetchImpl }).fetch("357305")).not.toBeNull();
    expect(flaky.calls).toHaveLength(3);

    const down = stub({ status: 500, headers: { "retry-after": "0" } });
    const failure = await legacyBackend({ fetchImpl: down.fetchImpl }).fetch("357305").catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ProviderError);
    expect(failure).toMatchObject({ code: "GRANTS_GOV_HTTP_500" });
    expect(down.calls).toHaveLength(4);

    const bad = stub({ status: 400 });
    await expect(legacyBackend({ fetchImpl: bad.fetchImpl }).fetch("357305")).rejects.toMatchObject({ code: "GRANTS_GOV_HTTP_400" });
    expect(bad.calls).toHaveLength(1);

    const searchDown = stub({ errorcode: 1, msg: "x" });
    await expect(legacyBackend({ fetchImpl: searchDown.fetchImpl }).search(1)).rejects.toMatchObject({ code: "GRANTS_GOV_API_ERROR" });
    expect(searchDown.calls).toHaveLength(1);

    const slow = stub({ status: 503, headers: { "retry-after": "60" } }); // longer than the run can wait: left to the job queue
    await expect(legacyBackend({ fetchImpl: slow.fetchImpl }).fetch("357305")).rejects.toMatchObject({ code: "GRANTS_GOV_HTTP_503", retryAfterMs: 60_000 });
    expect(slow.calls).toHaveLength(1);
  });

  describe("network failures (the backoff waits run on fake timers)", () => {
    beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout"] }));
    afterEach(() => void vi.useRealTimers());
    const settle = async <T,>(p: Promise<T>) => {
      const result = p.then((value) => ({ value }), (error: unknown) => ({ error }));
      await vi.runAllTimersAsync();
      return result;
    };
    // a 200 whose body fails part-way, as a reset connection or a timeout during the read does
    const brokenBody = (error: Error) => () => new Response(new ReadableStream({ start: (c) => c.error(error) }), { status: 200 });
    const timeout = () => new DOMException("The operation timed out.", "TimeoutError");

    it("a thrown network error or timeout is retried", async () => {
      const network = stub(new TypeError("fetch failed"), fixture("fetch-357305"));
      expect(await settle(legacyBackend({ fetchImpl: network.fetchImpl }).fetch("357305"))).toMatchObject({ value: { source_id: "357305" } });
      expect(network.calls).toHaveLength(2);
      const slowly = stub(timeout(), timeout(), timeout(), timeout());
      expect(await settle(legacyBackend({ fetchImpl: slowly.fetchImpl }).fetch("357305"))).toMatchObject({ error: { code: "GRANTS_GOV_TIMEOUT" } });
      expect(slowly.calls).toHaveLength(4);
    });

    it("a failure while reading the body is a network error or a timeout, retried, never a shape change", async () => {
      const reset = stub(brokenBody(new TypeError("terminated")), fixture("fetch-357305"));
      expect(await settle(legacyBackend({ fetchImpl: reset.fetchImpl }).fetch("357305"))).toMatchObject({ value: { source_id: "357305" } });
      expect(reset.calls).toHaveLength(2);
      const stalled = stub(brokenBody(timeout()));
      const failure = await settle(legacyBackend({ fetchImpl: stalled.fetchImpl }).search(1));
      expect(failure).toMatchObject({ error: { code: "GRANTS_GOV_TIMEOUT", status: null } });
      expect(stalled.calls).toHaveLength(4);
      const reads = stub(brokenBody(new TypeError("terminated")));
      expect(await settle(legacyBackend({ fetchImpl: reads.fetchImpl }).search(1))).toMatchObject({ error: { code: "GRANTS_GOV_NETWORK", status: null } });
      // a body that reads but is not JSON is a shape change, and is not retried
      const garbled = stub(() => new Response("<html>", { status: 200 }));
      expect(await settle(legacyBackend({ fetchImpl: garbled.fetchImpl }).search(1))).toMatchObject({ error: { code: "GRANTS_GOV_SHAPE" } });
      expect(garbled.calls).toHaveLength(1);
    });

    it("no retry waits past the deadline", async () => {
      const down = stub({ status: 503 }); // no Retry-After: the first wait is 0.8-1.2 s
      const failure = await settle(legacyBackend({ fetchImpl: down.fetchImpl }).fetch("357305", Date.now() + 500));
      expect(failure).toMatchObject({ error: { code: "GRANTS_GOV_HTTP_503" } });
      expect(down.calls).toHaveLength(1);
    });
  });
});
