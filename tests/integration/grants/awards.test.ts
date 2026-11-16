// Phase 3 Task 13 (spec §4.1, §4.3, §5.1 to §5.3, §9.2, §15.5; F4): the sync_awards job end to end against the local database and the three
// award mocks (USAspending, NIH RePORTER, NSF Award Search), so no test reaches a real source. The worker runs the queued jobs: list pages
// of 100 (at most 5), the detail of every listed award 25 a job, the NIH or NSF additions when a grant of that funder holds the listing, and
// the listing done with its links. Each case uses its own Assistance Listing (97.9xx, which no real program has). USAspending's pacing is
// set to 0 here except in the NIH case, which shows the 1 s gap; the NIH and NSF clients keep their own second.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Json } from "@/lib/database.types";
import { nsfDown } from "@/lib/grants/awards/nsf-awards";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { enqueueGrantJob, type GrantJobHandler } from "@/lib/grants/jobs/queue";
import { syncAwards, syncAwardsWith } from "@/lib/grants/jobs/sync-awards";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { localAdmin, ok, superuserExec, superuserQuery } from "../db";
import { type NihReporterMock, startNihReporterMock } from "../mocks/nih-reporter";
import { type NsfAwardsMock, startNsfAwardsMock } from "../mocks/nsf-awards";
import { recorded, startUsaspendingMock, type UsaspendingMock } from "../mocks/usaspending";

const admin = localAdmin();
const STAMP = `t13-${Date.now()}`;
const STARTED = new Date().toISOString();
const L230 = "97.911";
const L620 = "97.912";
const LNIH = "97.913";
const LNSF = "97.914";
const LOFF = "97.915";
const LSHAPE = "97.916";
const LREFUSED = "97.917";
const LISTINGS = [L230, L620, LNIH, LNSF, LOFF, LSHAPE, LREFUSED];
const ROW = recorded("list-47.084").results[0];
const DETAIL = recorded("detail-nsf");
let usa: UsaspendingMock;
let nih: NihReporterMock;
let nsf: NsfAwardsMock;
let sourcesBefore: Record<string, unknown>[] = [];
const fast = syncAwardsWith({ gapMs: 0 });

const day = (i: number) => new Date(Date.UTC(2026, 8, 14) - i * 86_400_000).toISOString().slice(0, 10); // newest first from 2026-09-14
const sourceId = (listing: string, i: number) => `ASST_NON_T13${listing.replace(".", "")}${String(i).padStart(4, "0")}_049`;
// one search row of the listing, as USAspending writes it (the recorded row with its ids, listing, date and agencies replaced)
function row(listing: string, i: number, over: Record<string, unknown> = {}) {
  return {
    ...structuredClone(ROW), "Award ID": `T13${listing.replace(".", "")}${i}`, generated_internal_id: sourceId(listing, i),
    "Assistance Listings": [{ cfda_number: listing, cfda_program_title: "TEST PROGRAM" }], "Base Obligation Date": day(i),
    "Awarding Agency": "T13 Department of Energy", "Awarding Sub Agency": "T13 Office of Science", ...over,
  };
}
const detail = (id: string, number: string) => ({ ...structuredClone(DETAIL), generated_unique_award_id: id, funding_opportunity: { number, goals: null } });
const addRows = (rows: ReturnType<typeof row>[], number: (r: ReturnType<typeof row>) => string = () => "DE-FOA-0009999") => {
  usa.rows.push(...rows);
  for (const r of rows) usa.details.set(r.generated_internal_id, detail(r.generated_internal_id, number(r)));
};
// worker runs until nothing is due (each run's budget is 35 s, so a long chain takes several), at most 10
const work = async (handler: GrantJobHandler = fast) => {
  for (let run = 0; run < 10 && (await runGrantWorker({ admin, handlers: { sync_awards: handler } })).processed > 0; run++);
};
const start = (listing: string) => enqueueGrantJob(admin, { kind: "sync_awards", payload: { listing, phase: "list", n: 0 }, dedupeKey: `sync_awards:${listing}:list:0` });
const awards = async (listing: string) =>
  ok(await admin.from("grant_awards").select("*").contains("assistance_listings", [listing]).order("source_id"), "read the awards");
const listingRow = async (listing: string) => {
  const { data, error } = await admin.from("grant_award_listings").select("*").eq("listing", listing).maybeSingle();
  if (error) throw new Error(`could not read the listing (${error.code})`);
  return data;
};
const jobs = async (listing: string, phase: string) =>
  ok(await admin.from("grant_jobs").select("id, status, run_after, last_error_code, payload, attempts").like("dedupe_key", `sync_awards:${listing}:${phase}:%`).order("id"), "read the jobs");
const funder = async (key: string) => ok(await admin.from("grant_funders").select("id, parent_funder_id, data_origin").eq("funder_key", key).single(), "read a funder");
const grant = async (name: string, p: Record<string, unknown>) =>
  ok(await admin.rpc("grant_opportunity_upsert", {
    p: { source_key: "grants_gov", source_id: `${STAMP}-${name}`, data_origin: "live", retrieved_from: "https://api.grants.gov", title: `Grant ${name}`,
         official_url: `https://grants.gov/search-results-detail/${STAMP}-${name}`, source_status: "posted", ...p } as Json,
  }), "write a grant")[0]!.id;
const links = async (grantId: number) =>
  ok(await admin.from("grant_award_links").select("id, award_id, match_level").eq("opportunity_id", grantId).order("award_id"), "read the links");
const source = async (key: string) => ok(await admin.from("grant_sources").select("status, last_error_code").eq("key", key).single(), "read the source");
// the next instant after `from` that is the given UTC weekday at the given UTC hour
const next = (from: number, weekday: number, hour: number) => {
  const d = new Date(from);
  d.setUTCHours(hour, 0, 0, 0);
  while (d.getUTCDay() !== weekday || d.getTime() <= from) d.setUTCDate(d.getUTCDate() + 1);
  return d;
};

beforeAll(async () => {
  usa = await startUsaspendingMock();
  nih = await startNihReporterMock();
  nsf = await startNsfAwardsMock();
  usa.rows = [];
  vi.stubEnv("USASPENDING_BASE_URL", usa.url);
  vi.stubEnv("NIH_REPORTER_BASE_URL", nih.url);
  vi.stubEnv("NSF_AWARDS_BASE_URL", nsf.url);
  sourcesBefore = superuserQuery(`select key, status, status_reason, last_error_code, last_attempt_at, last_success_at, records, approved_at, approved_by
                                  from public.grant_sources where key in ('usaspending', 'nih_reporter', 'nsf_awards')`) as Record<string, unknown>[];
  // as grant_source_approve leaves it (approved_by and approved_at set together); the platform owner's own approval is Task 3's to test
  superuserExec(`update public.grant_sources set approved_at = coalesce(approved_at, now()), approved_by = coalesce(approved_by, gen_random_uuid())
                 where key in ('usaspending', 'nih_reporter', 'nsf_awards')`);
  // a funder Grants.gov names T13DOE; USAspending names it "T13 Department of Energy", which the sync must find by its name
  const id = ok(await admin.rpc("grant_funder_upsert", {
    p: { funder_key: "us:t13-doe", name: "T13 Department of Energy", kind: "federal_agency", data_origin: "simulated", retrieved_from: "http://127.0.0.1" },
  }), "write a funder");
  expect((await admin.rpc("grant_funder_code_set", { p_source_key: "grants_gov", p_code: "T13DOE", p_funder_id: id })).error).toBeNull();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await Promise.all([usa?.close(), nih?.close(), nsf?.close()]);
  const listings = LISTINGS.map((l) => `'${l}'`).join(", ");
  superuserExec(`delete from public.grant_jobs where kind = 'sync_awards' and payload ->> 'listing' in (${listings})`);
  superuserExec(`delete from public.grant_opportunities where source_key = 'grants_gov' and source_id like '${STAMP}-%'`); // their links go with them
  superuserExec(`delete from public.grant_awards where source_id like 'ASST_NON_T13%'`);
  superuserExec(`delete from public.grant_award_listings where listing in (${listings})`);
  // the codes this file made (a USAspending name of a seeded funder among them), then the funders it made (all simulated)
  superuserExec(`delete from public.grant_funder_codes where created_at >= '${STARTED}'`);
  superuserExec(`delete from public.grant_funders where data_origin = 'simulated' and created_at >= '${STARTED}'`);
  for (const s of sourcesBefore) {
    const v = (x: unknown) => (x === null ? "null" : typeof x === "number" ? String(x) : `'${String(x)}'`);
    superuserExec(`update public.grant_sources set status = ${v(s.status)}, status_reason = ${v(s.status_reason)}, last_error_code = ${v(s.last_error_code)},
                   last_attempt_at = ${v(s.last_attempt_at)}, last_success_at = ${v(s.last_success_at)}, records = ${v(s.records)},
                   approved_at = ${v(s.approved_at)}, approved_by = ${v(s.approved_by)} where key = '${String(s.key)}'`);
  }
});
beforeEach(async () => {
  // jobs another file left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
});

it("is the handler the worker runs for sync_awards", () => {
  expect(grantJobHandlers.sync_awards).toBe(syncAwards);
});

it("a listing of 230 awards: 3 list jobs and 10 detail jobs store all 230 with their detail and link both grants holding it; a second run changes no row", async () => {
  // 230 rows of the listing, one of it from before the window, and 5 of another listing: the stand-in filters both (carry 15)
  addRows([...Array.from({ length: 230 }, (_, i) => row(L230, i)), row(L230, 999, { "Base Obligation Date": "2015-01-05" }),
    ...Array.from({ length: 5 }, (_, i) => row("97.919", i))], (r) => (r.generated_internal_id.endsWith("0_049") ? "DE-FOA-0003615" : "DE-FOA-0009999"));
  const g1 = await grant("g1", { funder_code: "T13DOE", opportunity_number: "DE-FOA-0003615", assistance_listings: [L230] });
  const g2 = await grant("g2", { funder_code: "T13DOE", assistance_listings: [L230, "97.918"] });
  await start(L230);
  await work();

  const stored = await awards(L230);
  expect(stored).toHaveLength(230);
  expect(stored.map((a) => a.source_id)).toEqual(Array.from({ length: 230 }, (_, i) => sourceId(L230, i)).sort());
  expect(stored.every((a) => a.detail_retrieved_at !== null && a.recipient_classes.length > 0)).toBe(true);
  expect((await jobs(L230, "list")).map((j) => j.status)).toEqual(["done", "done", "done"]);
  expect((await jobs(L230, "detail")).map((j) => j.status)).toEqual(Array(10).fill("done"));
  expect(await jobs(L230, "enrich")).toEqual([]); // no NIH or NSF grant holds it
  const done = await listingRow(L230);
  expect(done).toMatchObject({ capped: false, data_origin: "simulated", retrieved_from: usa.url });
  expect(done!.detail_done_at).not.toBeNull();
  // F4: the mock's records are simulated, retrieved from its own origin
  expect(stored.every((a) => a.data_origin === "simulated" && a.retrieved_from === usa.url)).toBe(true);
  // carry 8: the agency was found by its name and the new sub-agency seeded under it, so every award has its funder on the first pass
  const doe = await funder("us:t13-doe");
  const office = await funder("us:t13-office-of-science");
  expect(office).toMatchObject({ parent_funder_id: doe.id, data_origin: "simulated" });
  expect(stored.every((a) => a.funder_id === office.id)).toBe(true);
  // both grants are linked from the one sync: g1 exact for its notice's 23 awards and program for the rest, g2 program for all
  const l1 = await links(g1);
  expect(l1).toHaveLength(230);
  expect(l1.filter((l) => l.match_level === "exact")).toHaveLength(23);
  expect((await links(g2)).every((l) => l.match_level === "program")).toBe(true);
  expect(await links(g2)).toHaveLength(230);

  // the same records again (carry 3): the same content hash and fields; only the retrieval time moves
  const fields = (rows: typeof stored) => rows.map((a) => Object.fromEntries(Object.entries(a).filter(([k]) => k !== "retrieved_at" && k !== "updated_at")));
  const before = fields(stored);
  const linkIds = (await links(g1)).map((l) => l.id);
  const details = usa.requests.filter((r) => r.method === "GET").length;
  await start(L230);
  await work();
  expect(fields(await awards(L230))).toEqual(before);
  expect(usa.requests.filter((r) => r.method === "GET").length).toBe(details); // every detail was read already
  expect((await links(g1)).map((l) => l.id)).toEqual(linkIds);
}, 120_000);

it("a listing of 620 awards stores the newest 500 with their detail and records the set as capped", async () => {
  addRows(Array.from({ length: 620 }, (_, i) => row(L620, i)));
  await start(L620);
  await work();
  const stored = await awards(L620);
  expect(stored.map((a) => a.source_id)).toEqual(Array.from({ length: 500 }, (_, i) => sourceId(L620, i)).sort());
  expect(stored.every((a) => a.detail_retrieved_at !== null)).toBe(true);
  expect((await jobs(L620, "list")).map((j) => j.status)).toEqual(Array(5).fill("done"));
  expect((await jobs(L620, "detail")).map((j) => j.status)).toEqual(Array(20).fill("done"));
  expect(await listingRow(L620)).toMatchObject({ capped: true });
}, 180_000);

it("NIH: an award of the National Institutes of Health gets NIH's funder and its fields; a record with no stored award of its origin is counted, not stored", async () => {
  const hhs = { "Awarding Agency": "Department of Health and Human Services", "Awarding Sub Agency": "National Institutes of Health" };
  addRows([row(LNIH, 0, { ...hhs, "Award ID": "R41AI188982" }), row(LNIH, 1, { ...hhs, "Award ID": "R44MH140727" })]);
  // a live award of the listing, already read in full: the mock's simulated additions never touch it (carry 9)
  const live = { source_id: "ASST_NON_T13LIVE_075", award_number: "R42HL055054", assistance_listings: [LNIH], award_type: "04",
                 awarding_agency: hhs["Awarding Agency"], awarding_sub_agency: hhs["Awarding Sub Agency"],
                 official_url: "https://www.usaspending.gov/award/ASST_NON_T13LIVE_075", data_origin: "live", retrieved_from: "https://api.usaspending.gov" };
  ok(await admin.rpc("grant_award_upsert", { p: live as Json }), "write a live award");
  ok(await admin.rpc("grant_award_upsert", { p: { source_id: live.source_id, detail: true, recipient_classes: ["small_business"] } }), "read it in full");
  nih.projects.push({ ...structuredClone(nih.projects[0]), appl_id: 1, project_num: "1R42HL055054-01", core_project_num: "R42HL055054", activity_code: "R42" });
  await grant("nih", { funder_code: "HHS-NIH11", assistance_listings: [LNIH] });
  const warn = vi.spyOn(console, "warn");
  await start(LNIH);
  await work(syncAwards); // the production handler: one USAspending request a second

  const stored = await awards(LNIH);
  const nihFunder = await funder("us:hhs-nih");
  const one = stored.find((a) => a.award_number === "R41AI188982")!;
  expect(one).toMatchObject({ funder_id: nihFunder.id, activity_code: "R41", enriched_from: ["nih_reporter"] });
  expect(one.keywords.length).toBeGreaterThan(0);
  expect(stored.find((a) => a.award_number === "R44MH140727")).toMatchObject({ enriched_from: [], activity_code: null }); // NIH has none
  expect(stored.find((a) => a.source_id === live.source_id)).toMatchObject({ enriched_from: [], activity_code: null, keywords: [] });
  expect(nih.requests.map((r) => r.body.criteria.project_nums[0]).sort()).toEqual(["R41AI188982", "R42HL055054", "R44MH140727"]);
  expect(warn).toHaveBeenCalledWith("grants awards: additions not stored", expect.objectContaining({ listing: LNIH, source: "nih_reporter", unmatched: 1, notFound: 1 }));
  warn.mockRestore();
  expect((await listingRow(LNIH))!.detail_done_at).not.toBeNull();
  // USAspending's list and detail requests of this listing, each at least a second after the one before
  const at = usa.requests.filter((r) => r.path.includes("T13979130") || r.body?.filters?.program_numbers?.[0] === LNIH).map((r) => r.at);
  expect(at).toHaveLength(3);
  for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThanOrEqual(1_000);
}, 60_000);

// Task 13 fix round 1 (review M-4, M-3): carry 10, and a source that answers is shown available even when it has none of the awards
it("NIH: an award number the client refuses is skipped and counted without a request; NIH answering only 'not found' shows available again", async () => {
  const hhs = { "Awarding Agency": "Department of Health and Human Services", "Awarding Sub Agency": "National Institutes of Health" };
  addRows([row(LREFUSED, 0, { ...hhs, "Award ID": "NIH-123" }), row(LREFUSED, 1, { ...hhs, "Award ID": "R43XX999999" })]);
  await grant("refused", { funder_code: "HHS-NIH11", assistance_listings: [LREFUSED] });
  superuserExec("update public.grant_sources set status = 'failing', last_error_code = 'http_500' where key = 'nih_reporter'");
  const warn = vi.spyOn(console, "warn");
  const before = nih.requests.length;
  await start(LREFUSED);
  await work();
  expect(nih.requests.slice(before).map((r) => r.body.criteria.project_nums[0])).toEqual(["R43XX999999"]); // never the refused one
  expect(warn).toHaveBeenCalledWith("grants awards: additions not stored", expect.objectContaining({ listing: LREFUSED, source: "nih_reporter", skipped: 1, notFound: 1 }));
  warn.mockRestore();
  expect((await jobs(LREFUSED, "enrich")).map((j) => j.status)).toEqual(["done"]);
  expect((await listingRow(LREFUSED))!.detail_done_at).not.toBeNull();
  expect(await source("nih_reporter")).toEqual({ status: "available", last_error_code: null });
}, 60_000);

it("NSF: in NSF's downtime the job waits for the window's end without a call; then it adds the program element as NSF writes it and the expected total", async () => {
  addRows([row(LNSF, 0, { "Award ID": "2550729", "Awarding Agency": "National Science Foundation", "Awarding Sub Agency": "National Science Foundation" })]);
  nsf.awards.get("2550729")!.progEleCode = "199800, 252Y00"; // several codes in one value (carry 13)
  const g = await grant("nsf", { funder_code: "NSF", assistance_listings: [LNSF] });
  const saturday = next(Date.now(), 6, 16); // Saturday 16:00 UTC: inside the window
  expect(nsfDown(saturday)).toBe(true);
  await start(LNSF);
  await work(syncAwardsWith({ gapMs: 0, now: () => saturday }));
  expect(nsf.requests).toHaveLength(0);
  const waiting = await jobs(LNSF, "enrich");
  expect(waiting.map((j) => j.status)).toEqual(["done", "queued"]);
  const runAfter = new Date(waiting[1]!.run_after);
  expect(runAfter.getTime()).toBeGreaterThan(saturday.getTime());
  expect(nsfDown(runAfter)).toBe(false); // the first time it may run is after the window
  expect(nsfDown(new Date(runAfter.getTime() - 10 * 60_000))).toBe(true);
  expect(await listingRow(LNSF)).toBeNull(); // not done: no row yet

  // a minute back: the worker compares with the database's clock, which may run behind this one
  ok(await admin.from("grant_jobs").update({ run_after: new Date(Date.now() - 60_000).toISOString() }).eq("id", waiting[1]!.id).select("id"), "make it due");
  const monday = next(Date.now(), 1, 15);
  await work(syncAwardsWith({ gapMs: 0, now: () => monday }));
  expect(nsf.requests.map((r) => r.id)).toEqual(["2550729"]);
  expect((await awards(LNSF))[0]).toMatchObject({ program_element: "199800, 252Y00", amount_total_cents: 124_446_900, enriched_from: ["nsf_awards"] });
  expect((await listingRow(LNSF))!.detail_done_at).not.toBeNull();
  expect((await links(g)).map((l) => l.match_level)).toEqual(["program"]);
}, 60_000);

it("NSF's error notice (a 200) shows NSF failing and is tried again; on the last try the listing is still finished with its links", async () => {
  addRows([row(LSHAPE, 0, { "Award ID": "2550730", "Awarding Agency": "National Science Foundation", "Awarding Sub Agency": "National Science Foundation" })]);
  const g = await grant("shape", { funder_code: "NSF", assistance_listings: [LSHAPE] });
  nsf.notice = true;
  const monday = next(Date.now(), 1, 15);
  const handler = syncAwardsWith({ gapMs: 0, now: () => monday });
  try {
    await start(LSHAPE);
    await work(handler);
    const [first] = await jobs(LSHAPE, "enrich");
    expect(first).toMatchObject({ status: "queued", last_error_code: "shape" });
    expect(await source("nsf_awards")).toEqual({ status: "failing", last_error_code: "shape" });
    expect(await listingRow(LSHAPE)).toBeNull(); // not done: no row yet

    // its last try (attempts are counted at the claim)
    ok(await admin.from("grant_jobs").update({ attempts: 5, run_after: new Date(Date.now() - 60_000).toISOString() }).eq("id", first!.id).select("id"), "the last try");
    await work(handler);
    expect((await jobs(LSHAPE, "enrich"))[0]).toMatchObject({ status: "failed", last_error_code: "shape" });
    expect((await listingRow(LSHAPE))!.detail_done_at).not.toBeNull();
    expect((await links(g)).map((l) => l.match_level)).toEqual(["program"]);
    expect((await awards(LSHAPE))[0]).toMatchObject({ enriched_from: [], program_element: null });
  } finally {
    nsf.notice = false;
  }
}, 60_000);

it("before the platform owner approves USAspending, the job ends without a call", async () => {
  addRows([row(LOFF, 0)]);
  superuserExec("update public.grant_sources set approved_at = null, approved_by = null where key = 'usaspending'");
  const requests = usa.requests.length;
  try {
    await start(LOFF);
    await work();
  } finally {
    superuserExec("update public.grant_sources set approved_at = now(), approved_by = gen_random_uuid() where key = 'usaspending'");
  }
  expect(usa.requests.length).toBe(requests);
  expect((await jobs(LOFF, "list")).map((j) => [j.status, j.last_error_code])).toEqual([["failed", "source_not_approved"]]);
  expect(await awards(LOFF)).toEqual([]);
});
