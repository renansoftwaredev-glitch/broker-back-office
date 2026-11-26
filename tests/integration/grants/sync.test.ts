// Grant intelligence Task 18 (spec §5, §6, §11; F4, Review Focus 5): the daily syncs end to end against the local database and a Grants.gov
// stand-in (mocks/grants-gov.ts, Task 15's recorded responses). The worker runs the queued jobs with the production handlers. Records from a
// mock are simulated, never verified, and show "Test data". No test reaches Grants.gov, Simpler.Grants.gov or SAM.gov.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Tables } from "@/lib/database.types";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { enqueueGrantJob } from "@/lib/grants/jobs/queue";
import { CA_MAX_PAGES } from "@/lib/grants/jobs/sync-ca-portal";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { grantStatus, type StatusInput } from "@/lib/grants/status";
import { dropTestTriggers, Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery, trackTestTrigger } from "../db";
import { type CaPortalMock, startCaPortalMock } from "../mocks/ca-portal";
import { type GrantsGovMock, recorded, startGrantsGovMock } from "../mocks/grants-gov";

const admin = localAdmin();
let fx: Fixture;
let clientId = 0;
let secondClientId = 0; // fix round 1: the agency's second grant client, so a notice must still reach each person once
let workspaceId = 0;
let owner: Member;
let adminMember: Member;
let gov: GrantsGovMock;
let ca: CaPortalMock;
let caApproval: { approved_at: string | null; approved_by: string | null } = { approved_at: null, approved_by: null };
let sources: Pick<Tables<"grant_sources">, "key" | "status" | "status_reason" | "last_attempt_at" | "last_success_at" | "last_error_code" | "records" | "last_run_skipped"
  | "last_run_started_at">[] = [];

const today = () => new Date().toISOString().slice(0, 10);
const IDS = [...recorded("search2-posted").data.oppHits, ...recorded("search2-posted-page2").data.oppHits].map((h: { id: string }) => h.id);
const rows = async () =>
  ok(await admin.from("grant_opportunities").select("*").eq("source_key", "grants_gov").in("source_id", IDS).order("source_id"), "read the records");
const source = async (key: string) => ok(await admin.from("grant_sources").select("*").eq("key", key).single(), "read the source");
const jobsSince = async (kind: string, since: string) =>
  ok(await admin.from("grant_jobs").select("id, status, payload, dedupe_key, last_error_code").eq("kind", kind).gte("created_at", since).order("id"), "read the jobs");
// the agency's notices under a key, from both of its grant clients
const told = async (key: string) =>
  ok(await admin.from("notifications").select("client_id, user_id, text, link, repeats, read_at").in("client_id", [clientId, secondClientId]).like("engine_key", `${key}:%`).order("id"), "read the notifications");
// fix round 7 (review-fix6.md I-1): whether grant_record_reads says the record's source no longer lists it (`gone`), through an application on it the owner
// starts, removed after (local database only), so the records stay deletable
async function readsGone(opportunityId: number) {
  const id = ok(await owner.client.rpc("grant_application_start", { p_workspace_id: workspaceId, p_opportunity_id: opportunityId }), "start an application");
  try {
    return ok(await owner.client.rpc("grant_record_reads", { p_application_ids: [id] }), "read what reads the record")[0]!.gone;
  } finally {
    superuserExec(`delete from public.grant_retention_assignments where application_id = ${id}`);
    superuserExec(`delete from public.grant_applications where id = ${id}`);
  }
}
// Only what these tests make: every funder they create is simulated (the mock's origin; the seeded ones are live), so other files' and later
// tasks' rows that point at live funders stay. One statement per call (superuserExec): the codes first, as they point at the funders.
const dropFunders = () => {
  superuserExec("delete from public.grant_funder_codes where funder_id in (select id from public.grant_funders where data_origin = 'simulated')");
  superuserExec("delete from public.grant_funders where data_origin = 'simulated'");
};
const CLEANUP = "delete from public.grant_opportunities where source_key in ('grants_gov', 'sam_listings', 'ca_grants_portal') and (data_origin = 'simulated' or source_id = '990001')";

// A SAM.gov stand-in: `answer` gives each page's status and body (pageNumber is the request's); `calls` counts the requests.
async function samMock(answer: (n: number) => { status: number; body: unknown }) {
  let calls = 0;
  const server: Server = createServer((request, response) => {
    calls++;
    const { status, body } = answer(Number(new URL(request.url ?? "/", "http://mock").searchParams.get("pageNumber")));
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls: () => calls,
    reset: () => void (calls = 0),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
const LISTING = JSON.parse(readFileSync("tests/fixtures/grants/sam/search.json", "utf8")).response.assistanceListingsData[0];
const recordedCa = (): Record<string, unknown>[] => JSON.parse(readFileSync("tests/fixtures/grants/ca-portal/page-1.json", "utf8")).response.result.records;

// Runs every due job until none is left (each worker run stops when nothing is due).
async function drain() {
  for (let i = 0; i < 20; i++) if ((await runGrantWorker({ admin, handlers: grantJobHandlers })).processed === 0) return;
  throw new Error("the queue never emptied");
}
// One day's Grants.gov sync, queued as pg_cron grants-sync-daily queues it, then every job it queues.
async function syncDay() {
  await enqueueGrantJob(admin, { kind: "sync_grants_gov", payload: { page: 1 }, dedupeKey: `sync_grants_gov:${today()}` });
  await drain();
}

beforeAll(async () => {
  gov = await startGrantsGovMock();
  ca = await startCaPortalMock();
  caApproval = (superuserQuery("select approved_at, approved_by from public.grant_sources where key = 'ca_grants_portal'") as (typeof caApproval)[])[0]!;
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant sync ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: "Sync Co" }).select("id").single(), "make a company").id;
  owner = await fx.owner();
  adminMember = await fx.member("admin");
  workspaceId = ok(await owner.client.rpc("grant_workspace_create", { p_client_id: clientId, p_company_id: company, p_primary_contact_id: null as unknown as number, p_staff: [] }), "make the workspace");
  secondClientId = (await fx.client(`Grant sync two ${Date.now()}`, { connect: false })).id;
  const second = ok(await admin.from("companies").insert({ client_id: secondClientId, name: "Sync Two Co" }).select("id").single(), "make a company").id;
  ok(await owner.client.rpc("grant_workspace_create", { p_client_id: secondClientId, p_company_id: second, p_primary_contact_id: null as unknown as number, p_staff: [] }), "make the second workspace");
  sources = ok(await admin.from("grant_sources").select("key, status, status_reason, last_attempt_at, last_success_at, last_error_code, records, last_run_skipped, last_run_started_at"),
    "keep the sources' state");
  // simulated records another run left (local database only), so "not seen today" means this file's runs
  superuserExec(CLEANUP);
  // fix wave B (F-B1): the day's 300 detail fetches count every file's; other runs' are moved to yesterday (local database only)
  superuserExec("update public.grant_jobs set created_at = created_at - interval '1 day' where kind = 'fetch_detail' and created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'");
  // a seeded fixture record of the same source: never refetched, never counted as the sync's
  superuserExec(`do $$ begin perform set_config('app.grants_seed', 'on', true); perform public.grant_opportunity_upsert('{"source_key": "grants_gov",
    "source_id": "990001", "data_origin": "fixture", "retrieved_from": "tests/fixtures", "title": "Seeded grant",
    "official_url": "https://grants.gov/search-results-detail/990001", "source_status": "posted"}'::jsonb); end $$`);
});
afterAll(async () => {
  superuserExec(CLEANUP);
  dropFunders();
  for (const { key, ...state } of sources) await admin.from("grant_sources").update(state).eq("key", key);
  const v = (x: string | null) => (x === null ? "null" : `'${x}'`);
  superuserExec(`update public.grant_sources set approved_at = ${v(caApproval.approved_at)}, approved_by = ${v(caApproval.approved_by)} where key = 'ca_grants_portal'`);
  await fx?.cleanup();
  await gov?.close();
  await ca?.close();
});
beforeEach(async () => {
  vi.stubEnv("GRANTS_GOV_BASE_URL", gov.url);
  vi.stubEnv("SIMPLER_GRANTS_API_KEY", ""); // no Simpler key: the legacy backend
  // jobs another file left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
  gov.requests.length = 0;
  gov.failing = 0;
  gov.failIf = null;
});
afterEach(() => {
  dropTestTriggers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("a first run reads both pages through the legacy backend and stores them as simulated test data, never verified", async () => {
  const since = new Date().toISOString();
  await syncDay();
  expect(gov.requests.filter((r) => r.path === "/v1/api/search2").map((r) => `${r.path} ${r.body.startRecordNum}`)).toEqual(["/v1/api/search2 0", "/v1/api/search2 25"]);
  const stored = await rows();
  expect(stored).toHaveLength(50);
  for (const r of stored) {
    expect(r).toMatchObject({ data_origin: "simulated", retrieved_from: gov.url, last_verified_at: null, backend: "legacy" });
    expect(grantStatus(r as unknown as StatusInput, new Date()).shown).toBe("test_data"); // F4: "Test data", never Open
  }
  // a search record is sent as search2 gave it, and its full record agrees: a forecast without a close date has none
  expect(stored.find((r) => r.source_id === "355824")).toMatchObject({ source_status: "forecasted", close_date: null });
  expect(stored.find((r) => r.source_id === "357305")).toMatchObject({ source_status: "posted", close_date: "2026-11-17", close_time_basis: "unknown" });
  // fix wave B (F-B1, I-5): the last page queued every record the search saw and no one had read in full, oldest first seen first; the
  // three Grants.gov answers in full (the recorded ones) are read in full, and the rest, which it has no record of, keep what the search gave
  const fetches = await jobsSince("fetch_detail", since);
  const firstSeen = [...stored].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id).map((r) => r.id);
  expect(fetches.map((j) => (j.payload as { opportunity_id: number }).opportunity_id)).toEqual(firstSeen);
  expect(fetches.every((j) => j.status === "done" && j.dedupe_key === `fetch_detail:${(j.payload as { opportunity_id: number }).opportunity_id}`)).toBe(true);
  expect(stored.filter((r) => r.detail_retrieved_at !== null).map((r) => r.source_id).sort()).toEqual(["329436", "355824", "357305"]);
  expect(await source("grants_gov")).toMatchObject({ status: "available", last_error_code: null, status_reason: null });
  expect((await source("grants_gov")).records).toBe(50); // the sync's own origin: the seeded fixture record is not counted
  expect((await source("grants_gov")).last_success_at).not.toBeNull();
  const ids = stored.map((r) => r.id);
  // the only changes are the full reads' own (the fields the search does not give), at the moment of the read
  const readAt = new Map(stored.map((r) => [r.id, r.detail_retrieved_at]));
  const changes = ok(await admin.from("grant_opportunity_changes").select("opportunity_id, detected_at").in("opportunity_id", ids), "read the changes");
  expect(changes.length).toBeGreaterThan(0);
  expect(changes.filter((c) => c.detected_at !== readAt.get(c.opportunity_id))).toEqual([]);
});

it("a second run with a moved close date writes one change row and queues one re-check", async () => {
  const since = new Date().toISOString();
  gov.hits.find((h) => h.id === "357305")!.closeDate = "11/20/2026";
  gov.details.get("357305")!.synopsis.responseDate = "Nov 20, 2026 12:00:00 AM EST"; // its full record says the same
  await syncDay();
  const stored = await rows();
  const moved = stored.find((r) => r.source_id === "357305")!;
  expect(moved.close_date).toBe("2026-11-20");
  const changes = ok(await admin.from("grant_opportunity_changes").select("opportunity_id, fields, before, after").in("opportunity_id", stored.map((r) => r.id)).gte("detected_at", since), "read the changes");
  expect(changes).toEqual([{ opportunity_id: moved.id, fields: ["close_date"], before: { close_date: "2026-11-17" }, after: { close_date: "2026-11-20" } }]);
  const rechecks = await jobsSince("recheck", since);
  expect(rechecks).toEqual([expect.objectContaining({ payload: { opportunity_id: moved.id }, dedupe_key: `recheck:${moved.id}`, status: "done" })]);
  // every record was seen again, so the not-seen step queued none; F-B1 read again the one the search changed since its full read, and not
  // the ones Grants.gov had no full record of yesterday's run (unchanged since)
  expect((await jobsSince("fetch_detail", since)).map((j) => (j.payload as { opportunity_id: number }).opportunity_id)).toEqual([moved.id]);
  expect(moved.detail_retrieved_at! > since).toBe(true);
});

it("a record that drops out of the search is fetched in detail to learn its new status", async () => {
  const since = new Date().toISOString();
  gov.hits = gov.hits.filter((h) => h.id !== "357303" && h.id !== "357021");
  gov.details.set("357303", { ...structuredClone(recorded("fetch-357305").data), id: 357303, ost: "CLOSED" });
  // 357021 has been missing for days and the source no longer has it (fetchOpportunity: no record): it waits behind the newer drop-out
  superuserExec("update public.grant_opportunities set retrieved_at = now() - interval '2 days' where source_key = 'grants_gov' and source_id = '357021'");
  await syncDay();
  const gone = (await rows()).find((r) => r.source_id === "357303")!;
  const zombie = (await rows()).find((r) => r.source_id === "357021")!;
  const fetches = await jobsSince("fetch_detail", since);
  expect(fetches).toEqual([
    expect.objectContaining({ payload: { opportunity_id: gone.id }, dedupe_key: `fetch_detail:${gone.id}`, status: "done" }),
    expect.objectContaining({ payload: { opportunity_id: zombie.id }, status: "done" }),
  ]); // newest first, so records the source dropped long ago never take every slot; the seeded fixture record is never fetched (and F-B1
  // queues none: every record this run saw is read in full or has no full record at Grants.gov, unchanged since)
  expect(gov.requests.filter((r) => r.path === "/v1/api/fetchOpportunity").map((r) => r.body)).toEqual([{ opportunityId: 357303 }, { opportunityId: 357021 }]);
  expect(zombie).toMatchObject({ source_status: "posted" }); // kept as it was: no record at the source
  expect(gone).toMatchObject({ source_status: "closed", data_origin: "simulated", last_verified_at: null });
  expect(gone.detail_retrieved_at).not.toBeNull();
});

it("a page that fails keeps the pages before it, and the not-seen step waits for the run's last page", async () => {
  const since = new Date().toISOString();
  gov.hits = [...recorded("search2-posted").data.oppHits, ...recorded("search2-posted-page2").data.oppHits];
  gov.hits.find((h) => h.id === "357305")!.closeDate = "11/21/2026";
  gov.failIf = (r) => r.path === "/v1/api/search2" && r.body.startRecordNum === 25;
  vi.spyOn(console, "error").mockImplementation(() => {});
  const before = await rows();
  await syncDay();
  const after = await rows();
  expect(after.find((r) => r.source_id === "357305")!.close_date).toBe("2026-11-21"); // page 1 was written
  const second = new Set(recorded("search2-posted-page2").data.oppHits.map((h: { id: string }) => h.id));
  expect(after.filter((r) => second.has(r.source_id))).toEqual(before.filter((r) => second.has(r.source_id))); // page 2's rows untouched
  expect((await jobsSince("sync_grants_gov", since)).map((j) => `${(j.payload as { page: number }).page} ${j.status} ${j.last_error_code}`)).toEqual(["1 done null", "2 queued http_500"]);
  expect(await jobsSince("fetch_detail", since)).toEqual([]); // nothing on page 2 reads as dropped
  expect(await source("grants_gov")).toMatchObject({ status: "failing", last_error_code: "http_500" });
});

it("a sync seeds funders from the agency codes a page holds: a known code resolves, an unknown one is created once under its prefix's funder", async () => {
  dropFunders();
  ["HHS-NIH11", "HHS-XYZ9", "ZZQ9"].forEach((c, i) => (gov.hits[i]!.agencyCode = c));
  const funders = async () => ok(await admin.from("grant_funders").select("id, funder_key, kind, parent_funder_id, data_origin, retrieved_from").order("id"), "read the funders");
  const before = await funders();
  await syncDay();
  const after = await funders();
  const byKey = (key: string) => after.find((f) => f.funder_key === key);
  expect(after.filter((f) => f.funder_key === "us:hhs-nih")).toHaveLength(1); // HHS-NIH11 resolved to the seeded funder
  expect(byKey("us:hhs-xyz9")).toMatchObject({ kind: "federal_subagency", parent_funder_id: byKey("us:hhs")!.id, data_origin: "simulated", retrieved_from: gov.url });
  expect(byKey("us:zzq9")).toMatchObject({ kind: "federal_agency", parent_funder_id: null });
  expect(before.map((f) => f.funder_key)).not.toContain("us:hhs-xyz9");
  const code = async (c: string) => ok(await admin.from("grant_funder_codes").select("funder_id").eq("source_key", "grants_gov").eq("code", c).single(), "read a code").funder_id;
  expect(await code("HHS-NIH11")).toBe(byKey("us:hhs-nih")!.id);
  expect(await code("HHS-XYZ9")).toBe(byKey("us:hhs-xyz9")!.id);
  await syncDay(); // a second run creates none
  expect(await funders()).toEqual(after);
});

it("a parent link does not depend on the order of a page: ZZQ-A listed before ZZQ is still created under ZZQ", async () => {
  dropFunders();
  ["ZZQ-A", "ZZQ"].forEach((c, i) => (gov.hits[i]!.agencyCode = c));
  await syncDay();
  const funders = ok(await admin.from("grant_funders").select("id, funder_key, kind, parent_funder_id").in("funder_key", ["us:zzq", "us:zzq-a"]), "read the funders");
  const parent = funders.find((f) => f.funder_key === "us:zzq")!;
  expect(parent).toMatchObject({ kind: "federal_agency", parent_funder_id: null });
  expect(funders.find((f) => f.funder_key === "us:zzq-a")).toMatchObject({ kind: "federal_subagency", parent_funder_id: parent.id });
});

it("a funder that cannot be saved does not fail the page: the error is logged with a code, and the next page is queued", async () => {
  dropFunders();
  gov.hits[0]!.agencyCode = "ZZR9";
  const target = admin as unknown as { rpc: (fn: string, args?: unknown) => Promise<unknown> }; // the typed rpc is too deep to spy on
  const real = target.rpc.bind(admin);
  vi.spyOn(target, "rpc").mockImplementation((fn, args) => (fn === "grant_funder_upsert" ? Promise.resolve({ data: null, error: { code: "XX000" } }) : real(fn, args)));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const since = new Date().toISOString();
  await syncDay();
  expect(log).toHaveBeenCalledWith("grants sync: funders not seeded", { source: "grants_gov", page: 1, code: "funder_seed_failed" });
  expect((await jobsSince("sync_grants_gov", since)).map((j) => `${(j.payload as { page: number }).page} ${j.status} ${j.last_error_code}`)).toEqual(["1 done null", "2 done null"]);
  expect(ok(await admin.from("grant_funders").select("id").eq("funder_key", "us:zzr9"), "read the funder")).toEqual([]);
  expect(await source("grants_gov")).toMatchObject({ status: "available", last_error_code: null });
});

it("a page whose every record the database refuses fails as a shape change, and the run stops there", async () => {
  const since = new Date().toISOString();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const fn = "test_grant_refuse_simulated";
  trackTestTrigger(fn, "grant_opportunities");
  superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '23514'; end $f$`);
  superuserExec(`create trigger ${fn} before insert or update on public.grant_opportunities for each row when (new.source_key = 'grants_gov' and new.data_origin = 'simulated') execute function public.${fn}()`);
  await syncDay();
  expect((await jobsSince("sync_grants_gov", since)).map((j) => `${(j.payload as { page: number }).page} ${j.status} ${j.last_error_code}`)).toEqual(["1 queued shape"]);
  expect(await source("grants_gov")).toMatchObject({ status: "failing", last_error_code: "shape" });
});

it("an outage: after the last try the job fails, the source shows failing, no record changes, and owners and admins are told once a day", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  gov.hits = [...recorded("search2-posted").data.oppHits, ...recorded("search2-posted-page2").data.oppHits];
  const before = await rows();
  gov.failing = Infinity;
  const job = await enqueueGrantJob(admin, { kind: "sync_grants_gov", payload: { page: 1 }, dedupeKey: `sync_grants_gov:${today()}` });
  for (let attempt = 1; attempt <= 6; attempt++) {
    await drain();
    const now = ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", job).single(), "read the job");
    expect(now).toMatchObject({ status: attempt < 6 ? "queued" : "failed", attempts: attempt, last_error_code: "http_500" });
    expect(await source("grants_gov")).toMatchObject({ status: "failing", last_error_code: "http_500" });
    if (attempt < 6) {
      expect(await told("source_failing:grants_gov")).toEqual([]); // only after the last try
      ok(await admin.from("grant_jobs").update({ run_after: new Date().toISOString() }).eq("id", job).select("id"), "skip the backoff");
    }
  }
  expect(gov.requests.length).toBe(24); // 6 tries, each one call and the connector's 3 retries
  expect(await rows()).toEqual(before); // never deleted or blanked (Review Focus 5)
  const first = await told("source_failing:grants_gov");
  expect(first.map((n) => n.user_id).sort()).toEqual([owner.id, adminMember.id].sort()); // once each, though the agency has two grant clients
  for (const n of first) {
    expect(n).toMatchObject({ client_id: clientId, link: `/clients/${clientId}/grants/sources`, repeats: 1 }); // the first of them
    expect(n.text).toMatch(/^Grants\.gov could not be read \(error http_500\)/);
  }
  ok(await admin.from("notifications").update({ read_at: new Date().toISOString() }).in("client_id", [clientId, secondClientId]).select("id"), "read them");
  const read = await told("source_failing:grants_gov");

  // a second failure the same day tells no one again
  const again = await enqueueGrantJob(admin, { kind: "sync_grants_gov", payload: { page: 1 }, dedupeKey: `sync_grants_gov:${today()}` });
  ok(await admin.from("grant_jobs").update({ attempts: 5 }).eq("id", again).select("id"), "put it on its last try");
  await drain();
  expect(ok(await admin.from("grant_jobs").select("status").eq("id", again).single(), "read the job").status).toBe("failed");
  expect(await told("source_failing:grants_gov")).toEqual(read);
  expect(errors).toHaveBeenCalled(); // the worker logged codes and ids only
  for (const call of errors.mock.calls) expect(JSON.stringify(call)).not.toContain(gov.url);
});

it("a detail fetch that fails for good tells the owners and admins once each, and leaves the source's state to the sync", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const record = (await rows()).find((r) => r.source_id === "357305")!;
  const state = await source("grants_gov");
  gov.failing = Infinity;
  const job = await enqueueGrantJob(admin, { kind: "fetch_detail", payload: { opportunity_id: record.id }, dedupeKey: `fetch_detail:${record.id}` });
  ok(await admin.from("grant_jobs").update({ attempts: 5 }).eq("id", job).select("id"), "put it on its last try");
  await drain();
  expect(ok(await admin.from("grant_jobs").select("status, last_error_code").eq("id", job).single(), "read the job")).toEqual({ status: "failed", last_error_code: "http_500" });
  const after = await source("grants_gov");
  expect([after.status, after.last_error_code, after.last_attempt_at]).toEqual([state.status, state.last_error_code, state.last_attempt_at]);
  const notes = await told(`grant_job_failed:fetch_detail:${today()}`);
  expect(notes.map((n) => n.user_id).sort()).toEqual([owner.id, adminMember.id].sort());
  for (const n of notes) {
    expect(n).toMatchObject({ client_id: clientId, text: "A Grants.gov record could not be read again (error http_500). The next daily sync tries again." });
  }
  expect((await rows()).find((r) => r.source_id === "357305")).toEqual(record);
});

it("SAM.gov with no key: the source is unavailable, 'Key not set', no request and no record", async () => {
  vi.stubEnv("SAM_API_KEY", "");
  const count = async () => (await admin.from("grant_opportunities").select("id", { count: "exact", head: true }).eq("source_key", "sam_listings")).count;
  const before = await count();
  const job = await enqueueGrantJob(admin, { kind: "sync_sam", payload: {} });
  await drain();
  expect(ok(await admin.from("grant_jobs").select("status").eq("id", job).single(), "read the job").status).toBe("done");
  expect(await source("sam_listings")).toMatchObject({ status: "unavailable", status_reason: "Key not set" });
  expect(await count()).toBe(before);
});

it("SAM.gov: a run stores its listings; a 429 (the daily quota) stops the next at once, keeps them, and the source shows quota", async () => {
  let quota = false;
  const sam = await samMock((n) => quota ? { status: 429, body: { error: "OVER_RATE_LIMIT" } }
    : { status: 200, body: { totalRecords: 2, pageSize: 1000, pageNumber: n, totalPages: 1, assistanceListingsData: [LISTING, { ...LISTING, programId: "!" }] } });
  try {
    vi.stubEnv("SAM_BASE_URL", sam.url);
    vi.stubEnv("SAM_API_KEY", "test-sam-key-not-real-0123");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await enqueueGrantJob(admin, { kind: "sync_sam", payload: {} });
    await drain();
    const stored = ok(await admin.from("grant_opportunities").select("*").eq("source_key", "sam_listings").eq("source_id", "10.080").single(), "read the listing");
    expect(stored).toMatchObject({ data_origin: "simulated", record_type: "program", last_verified_at: null });
    expect(stored.detail_retrieved_at).not.toBeNull(); // a listing comes whole
    // fix round 5 (review-fix4.md I-A, m-E): the listing it could not read has its id, so the run read every listing's id; the record is marked seen by it
    const run = await source("sam_listings");
    expect(run).toMatchObject({ status: "available", last_error_code: null, last_run_skipped: 0 });
    expect(stored.source_seen_at).not.toBeNull();
    expect(Date.parse(stored.source_seen_at!)).toBe(Date.parse(run.last_run_started_at!));

    quota = true;
    sam.reset();
    const job = await enqueueGrantJob(admin, { kind: "sync_sam", payload: {} });
    await drain();
    expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", job).single(), "read the job"))
      .toEqual({ status: "failed", attempts: 1, last_error_code: "quota_exceeded" }); // not tried again: the quota is daily
    expect(sam.calls()).toBe(1); // a 429 is never retried
    expect(await source("sam_listings")).toMatchObject({ status: "failing", last_error_code: "quota_exceeded" });
    expect(ok(await admin.from("grant_opportunities").select("*").eq("id", stored.id).single(), "read it again")).toEqual(stored);
    expect((await told("source_failing:sam_listings")).map((n) => n.text)).toEqual([
      expect.stringMatching(/^SAM\.gov Assistance Listings could not be read \(error quota_exceeded\)/),
      expect.stringMatching(/^SAM\.gov Assistance Listings could not be read \(error quota_exceeded\)/),
    ]);
  } finally {
    await sam.close();
  }
});

it("SAM.gov: a sync that needs more than 3 pages reads 3, keeps them, and stops with too_many_pages, not tried again", async () => {
  // a 4th page is past the 3 the daily call limit allows; fix round 6 (review-fix5.md m-1): the count fits its 4 pages, each full but the last, of
  // listings with no id (never saved) after the first page's one
  const filler = (k: number) => Array.from({ length: k }, () => ({}));
  const sam = await samMock((n) => ({ status: 200, body: { totalRecords: 3001, pageSize: 1000, pageNumber: n, totalPages: 4,
    assistanceListingsData: n === 1 ? [LISTING, ...filler(999)] : filler(n === 4 ? 1 : 1000) } }));
  try {
    vi.stubEnv("SAM_BASE_URL", sam.url);
    vi.stubEnv("SAM_API_KEY", "test-sam-key-not-real-0123");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const job = await enqueueGrantJob(admin, { kind: "sync_sam", payload: {} });
    await drain();
    expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", job).single(), "read the job"))
      .toEqual({ status: "failed", attempts: 1, last_error_code: "too_many_pages" });
    expect(sam.calls()).toBe(3);
    const state = await source("sam_listings");
    expect(state).toMatchObject({ status: "failing", last_error_code: "too_many_pages" });
    expect(state.status_reason).toMatch(/more than 3 pages/);
    expect(ok(await admin.from("grant_opportunities").select("id").eq("source_key", "sam_listings").eq("source_id", "10.080"), "read the listing")).toHaveLength(1);
  } finally {
    await sam.close();
  }
});

// fix round 5 (review-fix4.md I-A, m-E): a run over two pages marks every listing it reads seen with the run's start, also one it could not read, and counts
// over its pages the listings with no id, the only ones that might be any record
it("SAM.gov: a run over two pages marks each listing it reads seen, also one it cannot read, and counts those with no id over its pages", async () => {
  const unreadable = (id: string) => ({ ...LISTING, assistanceListingId: id, status: "Gone" }); // its id, with a status the parse refuses
  const nameless = { ...LISTING, assistanceListingId: null };
  // fix round 6 (review-fix5.md m-2): with 10.080, stored before it, so that run listed a record it holds
  let pages: unknown[][] = [[LISTING, { ...LISTING, assistanceListingId: "98.001" }, { ...LISTING, assistanceListingId: "98.999" }]];
  const sam = await samMock((n) => ({ status: 200, body: { totalRecords: pages.flat().length, pageSize: 1000, pageNumber: n, totalPages: pages.length,
    assistanceListingsData: pages[n - 1] ?? [] } }));
  try {
    vi.stubEnv("SAM_BASE_URL", sam.url);
    vi.stubEnv("SAM_API_KEY", "test-sam-key-not-real-0123");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await enqueueGrantJob(admin, { kind: "sync_sam", payload: {} }); // an earlier day's run stores both
    await drain();
    superuserExec("update public.grant_opportunities set retrieved_at = now() - interval '5 days' where source_key = 'sam_listings' and source_id in ('98.001', '98.999')");
    pages = [[LISTING, nameless, unreadable("98.001"), ...Array.from({ length: 997 }, (_, i) => unreadable(`97.${String(i).padStart(3, "0")}`))],
      [{ ...LISTING, assistanceListingId: "10.081" }, nameless]];
    sam.reset();
    await enqueueGrantJob(admin, { kind: "sync_sam", payload: {} });
    await drain();
    expect(sam.calls()).toBe(2);
    const run = await source("sam_listings");
    expect(run).toMatchObject({ status: "available", last_error_code: null, last_run_skipped: 2 });
    const rows = ok(await admin.from("grant_opportunities").select("source_id, source_seen_at, retrieved_at").eq("source_key", "sam_listings")
      .in("source_id", ["10.080", "10.081", "98.001", "98.999"]).order("source_id"), "read the listings");
    const at = Date.parse(run.last_run_started_at!);
    expect(rows.map((r) => [r.source_id, Date.parse(r.source_seen_at!) === at])).toEqual([["10.080", true], ["10.081", true], ["98.001", true], ["98.999", false]]);
    expect(Date.parse(rows[3]!.source_seen_at!)).toBeLessThan(at); // the earlier run's
    expect(Date.now() - Date.parse(rows[2]!.retrieved_at)).toBeGreaterThan(4 * 86_400_000); // listed, but not read: not saved
  } finally {
    await sam.close();
  }
});

// fix round 5 (review-fix4.md m-A): a run that lists nothing while records of the source are stored is not whole, so it is no success
it("SAM.gov: an answer with no listings while its records are stored fails the run and records no success", async () => {
  const sam = await samMock((n) => ({ status: 200, body: { totalRecords: 0, pageSize: 1000, pageNumber: n, totalPages: 0, assistanceListingsData: [] } }));
  try {
    vi.stubEnv("SAM_BASE_URL", sam.url);
    vi.stubEnv("SAM_API_KEY", "test-sam-key-not-real-0123");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const stored = (await admin.from("grant_opportunities").select("id", { count: "exact", head: true }).eq("source_key", "sam_listings").eq("data_origin", "simulated")).count;
    expect(stored).toBeGreaterThan(0); // the runs above stored some
    const before = await source("sam_listings");
    const job = await enqueueGrantJob(admin, { kind: "sync_sam", payload: {} });
    await drain();
    expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", job).single(), "read the job"))
      .toEqual({ status: "failed", attempts: 1, last_error_code: "shape" });
    const state = await source("sam_listings");
    expect(state).toMatchObject({ status: "failing", last_error_code: "shape", last_success_at: before.last_success_at, last_run_started_at: before.last_run_started_at });
    expect(state.status_reason).toBe(`The last run listed nothing while ${stored} records from this source are stored, so it is not counted. The next daily sync reads it again.`);
  } finally {
    await sam.close();
  }
});

// fix round 6 (review-fix5.md m-1; task-b456-fix-6-brief.md rulings 2 and 5): page 1's count holds for the whole run. A later page that counts otherwise (SAM.gov
// changed while it was read) fails the run with no success, and the run is read again once, about an hour later; that retry's own change stays failed.
it("SAM.gov: a total that changes after page 1 fails the run, which is read again once, about an hour later", async () => {
  const filler = Array.from({ length: 999 }, () => ({})); // listings with no id: skipped, never saved
  const sam = await samMock((n) => ({ status: 200, body: { totalRecords: n === 1 ? 1001 : 1002, pageSize: 1000, pageNumber: n, totalPages: 2,
    assistanceListingsData: n === 1 ? [LISTING, ...filler] : [{ ...LISTING, assistanceListingId: "10.082" }, {}] } }));
  try {
    vi.stubEnv("SAM_BASE_URL", sam.url);
    vi.stubEnv("SAM_API_KEY", "test-sam-key-not-real-0123");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const since = new Date().toISOString();
    const before = await source("sam_listings");
    const job = await enqueueGrantJob(admin, { kind: "sync_sam", payload: {} });
    await drain();
    expect(sam.calls()).toBe(2);
    expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", job).single(), "read the job"))
      .toEqual({ status: "failed", attempts: 1, last_error_code: "shape" });
    const state = await source("sam_listings");
    expect(state).toMatchObject({ status: "failing", last_error_code: "shape", last_success_at: before.last_success_at, last_run_started_at: before.last_run_started_at });
    expect(state.status_reason).toBe("SAM.gov changed while it was read (1,001 programs, then 1,002), so the run is not counted. It is read again in about an hour.");
    const retry = (await jobsSince("sync_sam", since)).filter((j) => j.status === "queued");
    expect(retry).toMatchObject([{ payload: { retried: true }, dedupe_key: `sync_sam:${today()}:retry` }]);
    const due = Date.parse(ok(await admin.from("grant_jobs").select("run_after").eq("id", retry[0]!.id).single(), "read the retry").run_after) - Date.now();
    expect(due).toBeGreaterThan(55 * 60_000);
    expect(due).toBeLessThanOrEqual(60 * 60_000);

    // fix round 7 (review-fix6.md m-5): its key cleared, so a second retry it queued would not be deduped against it while it runs; the once-only check
    // below is then the `retried` flag's
    superuserExec(`update public.grant_jobs set run_after = now(), dedupe_key = null where id = ${retry[0]!.id}`);
    await drain();
    expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", retry[0]!.id).single(), "read the retry"))
      .toEqual({ status: "failed", attempts: 1, last_error_code: "shape" });
    expect((await jobsSince("sync_sam", since)).filter((j) => j.status === "queued")).toEqual([]); // once only
    expect((await source("sam_listings")).status_reason).toBe("SAM.gov changed while it was read (1,001 programs, then 1,002), so the run is not counted. The next daily sync reads it again.");
  } finally {
    await sam.close();
  }
});

// fix round 6 (review-fix5.md m-1): an answer whose page count does not fit its own total (1 page for 2,300 programs read 1,000 and stopped) is no success
it("SAM.gov: a page count that does not fit the total fails the run, not tried again", async () => {
  const sam = await samMock((n) => ({ status: 200, body: { totalRecords: 2300, pageSize: 1000, pageNumber: n, totalPages: 1,
    assistanceListingsData: [LISTING, ...Array.from({ length: 999 }, () => ({}))] } }));
  try {
    vi.stubEnv("SAM_BASE_URL", sam.url);
    vi.stubEnv("SAM_API_KEY", "test-sam-key-not-real-0123");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const since = new Date().toISOString();
    const before = await source("sam_listings");
    const job = await enqueueGrantJob(admin, { kind: "sync_sam", payload: {} });
    await drain();
    expect(sam.calls()).toBe(1);
    expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", job).single(), "read the job"))
      .toEqual({ status: "failed", attempts: 1, last_error_code: "shape" });
    const state = await source("sam_listings");
    expect(state).toMatchObject({ status: "failing", last_error_code: "shape", last_success_at: before.last_success_at });
    expect(state.status_reason).toBe("SAM.gov gave 1 page for 2,300 programs at 1,000 a page, so the run is not counted. The next daily sync reads it again.");
    expect((await jobsSince("sync_sam", since)).filter((j) => j.status === "queued")).toEqual([]);
  } finally {
    await sam.close();
  }
});

// fix round 6 (review-fix5.md m-2): a run that lists listings but none of the records stored before it (their ids changed form) is no success, so no stored
// record reads as no longer listed. Fix round 7 (review-fix6.md I-1, m-1): before the last successful run, so a form the strict parse accepts (here "10.0800"
// for a stored "10.080"), which the first such run stores as new records, fails the next day's run too, with its own code, until the reader is fixed
it("SAM.gov: a run that lists none of the records stored before its last success fails, and so does the next day's, recording no success", async () => {
  const sam = await samMock((n) => ({ status: 200, body: { totalRecords: 1, pageSize: 1000, pageNumber: n, totalPages: 1,
    assistanceListingsData: [{ ...LISTING, assistanceListingId: "10.0800" }] } }));
  try {
    vi.stubEnv("SAM_BASE_URL", sam.url);
    vi.stubEnv("SAM_API_KEY", "test-sam-key-not-real-0123");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const before = await source("sam_listings");
    const kept = (await admin.from("grant_opportunities").select("id", { count: "exact", head: true }).eq("source_key", "sam_listings").eq("data_origin", "simulated")
      .lt("created_at", before.last_success_at!)).count!;
    expect(kept).toBeGreaterThan(0);
    const old = ok(await admin.from("grant_opportunities").select("id").eq("source_key", "sam_listings").eq("source_id", "10.080").single(), "read the stored listing").id;
    for (const day of ["first", "next"]) {
      const job = await enqueueGrantJob(admin, { kind: "sync_sam", payload: {} });
      await drain();
      expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", job).single(), "read the job"), day)
        .toEqual({ status: "failed", attempts: 1, last_error_code: "ids_changed" });
      const state = await source("sam_listings");
      expect(state, day).toMatchObject({ status: "failing", last_error_code: "ids_changed", last_success_at: before.last_success_at, last_run_started_at: before.last_run_started_at });
      expect(state.status_reason, day).toBe(`The last run listed 1 listing but none of the ${kept} records from this source stored up to its last successful run, so it is not counted: their ids may have changed. Ask the platform team to check this source's reader.`);
    }
    expect(ok(await admin.from("grant_opportunities").select("id").eq("source_key", "sam_listings").eq("source_id", "10.0800"), "read the new form")).toHaveLength(1); // stored as new
    expect(await readsGone(old)).toBe(false);
  } finally {
    await sam.close();
  }
});

// fix round 6 (review-fix5.md m-4): a listing the database refuses is still marked seen by the run (only its record is not read again)
it("SAM.gov: a listing the database refuses is still marked seen by the run", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const sam = await samMock((n) => ({ status: 200, body: { totalRecords: 2, pageSize: 1000, pageNumber: n, totalPages: 1,
    assistanceListingsData: [LISTING, { ...LISTING, assistanceListingId: "10.083" }] } }));
  try {
    vi.stubEnv("SAM_BASE_URL", sam.url);
    vi.stubEnv("SAM_API_KEY", "test-sam-key-not-real-0123");
    await enqueueGrantJob(admin, { kind: "sync_sam", payload: {} }); // stores both
    await drain();
    superuserExec("update public.grant_opportunities set retrieved_at = now() - interval '5 days' where source_key = 'sam_listings' and source_id = '10.083'");
    // the database refuses that record's update, but not the mark, which moves source_seen_at only
    const fn = "test_grant_refuse_listing";
    trackTestTrigger(fn, "grant_opportunities");
    superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '23514'; end $f$`);
    superuserExec(`create trigger ${fn} before update on public.grant_opportunities for each row when (new.source_key = 'sam_listings' and new.source_id = '10.083'
      and new.source_seen_at is not distinct from old.source_seen_at) execute function public.${fn}()`);
    await enqueueGrantJob(admin, { kind: "sync_sam", payload: {} });
    await drain();
    const run = await source("sam_listings");
    expect(run).toMatchObject({ status: "available", last_error_code: null, last_run_skipped: 0 });
    const refused = ok(await admin.from("grant_opportunities").select("source_seen_at, retrieved_at").eq("source_key", "sam_listings").eq("source_id", "10.083").single(), "read it");
    expect(Date.parse(refused.source_seen_at!)).toBe(Date.parse(run.last_run_started_at!));
    expect(Date.now() - Date.parse(refused.retrieved_at)).toBeGreaterThan(4 * 86_400_000); // listed, refused: not saved
  } finally {
    await sam.close();
  }
});

it("expire_facts: a fact past its date expires and the workspace's people are told how many", async () => {
  const fact = ok(await owner.client.rpc("grant_fact_add", { p_workspace_id: workspaceId, p_field_key: "state", p_claim: "Based in Texas", p_value: "TX", p_source: "client_statement", p_confirm: false, p_note: null as unknown as string }), "add a fact");
  superuserExec(`update public.grant_facts set valid_until = current_date - 1 where id = ${Number(fact)}`);
  await enqueueGrantJob(admin, { kind: "expire_facts", payload: {} });
  await drain();
  expect(ok(await admin.from("grant_facts").select("state").eq("id", fact).single(), "read the fact").state).toBe("expired");
  // no staff on the workspace: its owners and admins
  const notes = await told(`grant_facts_expired:${workspaceId}`);
  expect(notes.map((n) => n.user_id).sort()).toEqual([owner.id, adminMember.id].sort());
  for (const n of notes) expect(n).toMatchObject({ text: "1 fact expired: review it", link: `/clients/${clientId}/grants/customers/${workspaceId}/evidence` });
});

// ---------------------------------------------------------------- Phase 3 Task 45: the California Grants Portal (spec §5.6; ruling T45-a)

const caRows = async () =>
  ok(await admin.from("grant_opportunities").select("*, grant_program_details(deadline_kind, coverage, flags, flagged_at, updated_at)").eq("source_key", "ca_grants_portal")
    .eq("data_origin", "simulated").order("source_id"), "read the California records");
const caApprove = (on: boolean) =>
  superuserExec(`update public.grant_sources set approved_at = ${on ? "coalesce(approved_at, now())" : "null"}, approved_by = ${on ? "coalesce(approved_by, gen_random_uuid())" : "null"} where key = 'ca_grants_portal'`);
// One day's California sync, queued as pg_cron grants-ca-portal-daily queues it, then every job that is due.
async function caDay() {
  await enqueueGrantJob(admin, { kind: "sync_ca_portal", payload: { offset: 0 }, dedupeKey: `sync_ca_portal:${today()}` });
  await drain();
}

it("California: one sync of the recorded page stores its rows as simulated, never verified, each with its program details", async () => {
  vi.stubEnv("CA_GRANTS_BASE_URL", ca.url);
  vi.spyOn(console, "error").mockImplementation(() => {}); // the three rows whose official page is http are skipped and logged
  caApprove(true);
  ca.requests.length = 0;
  ca.rows = recordedCa();
  await caDay();
  expect(ca.requests.map((r) => `${r.method} ${r.path} ${JSON.stringify(r.query)} ${r.userAgent}`)).toEqual([
    `GET /api/3/action/datastore_search {"resource_id":"111c8c88-21f6-453c-ae2c-b4785a0624f5","limit":"100","offset":"0","sort":"PortalID, _id"} TrifectaCRM-grants/1.0`,
  ]);
  const stored = await caRows();
  expect(stored).toHaveLength(97); // the recorded page's 100 rows less the 3 whose GrantURL is http
  for (const r of stored) {
    expect(r).toMatchObject({ data_origin: "simulated", retrieved_from: ca.url, last_verified_at: null, locations: ["CA"], record_type: "opportunity", owner_agency_id: null });
    expect(grantStatus(r as unknown as StatusInput, new Date()).shown).toBe("test_data"); // F4: "Test data", never Open
    expect(r.grant_program_details).toMatchObject({ coverage: "state", flags: [], flagged_at: null });
  }
  expect(stored.find((r) => r.source_id === "194472")!.grant_program_details).toMatchObject({ deadline_kind: "loi" }); // recorded LOI "Yes"
  expect(stored.find((r) => r.source_id === "194916")).toMatchObject({ close_date: "2026-12-18", close_date_text: "2026-12-18 16:00:00", close_time_basis: "unknown", close_at: null });
  // fix round 5 (review-fix4.md I-A, m-E): the three rows it could not store have their ids, so none counts; every stored row is marked seen by the run
  const run = await source("ca_grants_portal");
  expect(run).toMatchObject({ status: "available", last_error_code: null, records: 97, last_run_skipped: 0 });
  expect(new Set(stored.map((r) => r.source_seen_at && Date.parse(r.source_seen_at)))).toEqual(new Set([Date.parse(run.last_run_started_at!)]));
  // a California record is a public record under the 72-hour rule: no verification row
  expect(ok(await admin.from("grant_program_verifications").select("id").in("opportunity_id", stored.map((r) => r.id)), "read the checks")).toEqual([]);
});

it("California: a second run of the same page changes nothing", async () => {
  vi.stubEnv("CA_GRANTS_BASE_URL", ca.url);
  vi.spyOn(console, "error").mockImplementation(() => {});
  caApprove(true);
  const since = new Date().toISOString();
  const before = await caRows();
  await caDay();
  const after = await caRows();
  // every upsert moves these three, and every run marks a listing seen (fix round 5); the details' updated_at is kept in the comparison: they were not written again
  const same = (rows: typeof before) => rows.map((r) => ({ ...r, retrieved_at: null, detail_retrieved_at: null, updated_at: null, source_seen_at: null }));
  expect(same(after)).toEqual(same(before));
  expect(ok(await admin.from("grant_opportunity_changes").select("id").in("opportunity_id", after.map((r) => r.id)).gte("detected_at", since), "read the changes")).toEqual([]);
  expect(await jobsSince("recheck", since)).toEqual([]);
});

it("California: a dataset over one page is read a page a job, the next a second later, and the last page records the source", async () => {
  vi.stubEnv("CA_GRANTS_BASE_URL", ca.url);
  vi.spyOn(console, "error").mockImplementation(() => {});
  caApprove(true);
  const since = new Date().toISOString();
  // fix round 1 (M-3): the 20 rows added last come first in the store's own order; sorted (fix round 6: by PortalID) they are page 2's
  ca.rows = [...recordedCa().slice(0, 20).map((r, i) => ({ ...r, _id: 101 + i, PortalID: 900_000 + Number(r.PortalID) })), ...recordedCa()];
  ca.requests.length = 0;
  await caDay();
  expect((await caRows()).filter((r) => Number(r.source_id) >= 900_000)).toHaveLength(0);
  const next = (await jobsSince("sync_ca_portal", since)).find((j) => j.status === "queued");
  // fix round 5 (review-fix4.md I-A, m-A): the run's start and page 0's total travel with it
  expect(next).toMatchObject({ payload: { offset: 100, skipped: 0, total: 120, started: expect.any(Number) }, dedupe_key: `sync_ca_portal:${today()}:100` });
  const due = ok(await admin.from("grant_jobs").select("run_after").eq("id", next!.id).single(), "read the next page's job").run_after;
  expect(Date.parse(due) - ca.requests[0]!.at).toBeGreaterThanOrEqual(1_000); // at most one request a second
  superuserExec(`update public.grant_jobs set run_after = now() where id = ${next!.id}`);
  await drain();
  expect(ca.requests.map((r) => `${r.query.offset} ${r.query.sort}`)).toEqual(["0 PortalID, _id", "100 PortalID, _id"]);
  expect((await caRows()).filter((r) => Number(r.source_id) >= 900_000)).toHaveLength(20);
  const run = await source("ca_grants_portal");
  expect(run).toMatchObject({ status: "available", records: 117, last_run_skipped: 0 });
  expect(Date.parse(run.last_run_started_at!)).toBe((next!.payload as { started: number }).started); // page 0's start, recorded by the last page
});

it("California: with the source not approved the job makes no call", async () => {
  vi.stubEnv("CA_GRANTS_BASE_URL", ca.url);
  caApprove(false);
  ca.requests.length = 0;
  const job = await enqueueGrantJob(admin, { kind: "sync_ca_portal", payload: { offset: 0 } });
  await drain();
  expect(ca.requests).toEqual([]);
  expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", job).single(), "read the job"))
    .toEqual({ status: "failed", attempts: 1, last_error_code: "source_not_approved" });
});

// Task 45 fix round 1 (ruling T45-e, M-2): a page whose every row the mapper refuses (here a new status word) is a shape change: the source
// shows failing and the job retries; nothing is stored, and the source is never called available
it("California: a page none of whose rows parses shows the source failing, never available", async () => {
  vi.stubEnv("CA_GRANTS_BASE_URL", ca.url);
  vi.spyOn(console, "error").mockImplementation(() => {});
  caApprove(true);
  ca.rows = recordedCa().map((r) => ({ ...r, PortalID: 700_000 + Number(r.PortalID), Status: "open for applications" }));
  const job = await enqueueGrantJob(admin, { kind: "sync_ca_portal", payload: { offset: 0 } });
  await drain();
  expect(ok(await admin.from("grant_jobs").select("status, last_error_code").eq("id", job).single(), "read the job")).toEqual({ status: "queued", last_error_code: "shape" });
  expect(await source("ca_grants_portal")).toMatchObject({ status: "failing", last_error_code: "shape" });
  expect((await caRows()).filter((r) => Number(r.source_id) >= 700_000 && Number(r.source_id) < 800_000)).toEqual([]);
});

// Task 45 fix round 1 (ruling T45-e, M-7): the daily sync reads at most CA_MAX_PAGES pages; the last one it may read is saved, then it stops
// with too_many_pages (not tried again), with the reason on the Sources page, and queues no more
it("California: a dataset over the daily page cap keeps the pages read and stops with too_many_pages", async () => {
  vi.stubEnv("CA_GRANTS_BASE_URL", ca.url);
  vi.spyOn(console, "error").mockImplementation(() => {});
  caApprove(true);
  const since = new Date().toISOString();
  const page = recordedCa();
  ca.rows = Array.from({ length: CA_MAX_PAGES * 100 + 100 }, (_, i) => ({ ...page[i % 100], _id: i + 1, PortalID: 800_000 + i }));
  ca.requests.length = 0;
  const last = (CA_MAX_PAGES - 1) * 100; // the cap's last page, as the run reaches it
  const job = await enqueueGrantJob(admin, { kind: "sync_ca_portal", payload: { offset: last, skipped: 0, started: Date.now(), total: ca.rows.length },
    dedupeKey: `sync_ca_portal:${today()}:${last}` });
  await drain();
  expect(ca.requests.map((r) => r.query.offset)).toEqual([String(last)]);
  expect((await caRows()).filter((r) => Number(r.source_id) >= 800_000 + last && Number(r.source_id) < 800_000 + last + 100)).toHaveLength(97); // the page was saved
  expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", job).single(), "read the job"))
    .toEqual({ status: "failed", attempts: 1, last_error_code: "too_many_pages" });
  expect((await jobsSince("sync_ca_portal", since)).filter((j) => j.status === "queued")).toEqual([]);
  const state = await source("ca_grants_portal");
  expect(state).toMatchObject({ status: "failing", last_error_code: "too_many_pages" });
  expect(state.status_reason).toBe(`The California Grants Portal lists more than ${CA_MAX_PAGES} pages of grants; the daily sync reads ${CA_MAX_PAGES} (the grants on them are kept).`);
});

// fix round 5 (review-fix4.md m-A, m-F): a run that is not whole is no success: one that lists nothing while the portal's records are stored, and one whose
// total changed after page 0; a later page's job carries page 0's start and total, so one queued without them is refused. Fix round 7 (review-fix6.md m-3):
// the empty answer is read again once, about an hour later, as a changed total is (a daily reload seen at page 0 costs an hour); a 404 still is not
it("California: an empty dataset while its records are stored, or a total that changes mid-run, fails the run and records no success, read again once", async () => {
  vi.stubEnv("CA_GRANTS_BASE_URL", ca.url);
  vi.spyOn(console, "error").mockImplementation(() => {});
  caApprove(true);
  ca.requests.length = 0;
  const start = new Date().toISOString();
  const old = await enqueueGrantJob(admin, { kind: "sync_ca_portal", payload: { offset: 100 } });
  await drain();
  expect(ok(await admin.from("grant_jobs").select("status, last_error_code").eq("id", old).single(), "read the job")).toEqual({ status: "failed", last_error_code: "bad_payload" });
  expect(ca.requests).toEqual([]);

  const before = await source("ca_grants_portal");
  expect(before.records).toBeGreaterThan(0);
  ca.rows = [];
  const empty = await enqueueGrantJob(admin, { kind: "sync_ca_portal", payload: { offset: 0 } });
  await drain();
  expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", empty).single(), "read the job"))
    .toEqual({ status: "failed", attempts: 1, last_error_code: "shape" });
  expect(await source("ca_grants_portal")).toMatchObject({ status: "failing", last_error_code: "shape", last_success_at: before.last_success_at });
  // fix round 7 (review-fix6.md m-3): read again once, about an hour later, as a changed total is; that run's own empty answer stays failed
  const stored = (await admin.from("grant_opportunities").select("id", { count: "exact", head: true }).eq("source_key", "ca_grants_portal").eq("data_origin", "simulated")).count!;
  const words = `The last run listed nothing while ${stored} records from this source are stored, so the run is not counted.`;
  expect((await source("ca_grants_portal")).status_reason).toBe(`${words} It is read again in about an hour.`);
  const emptyRetry = (await jobsSince("sync_ca_portal", start)).filter((j) => j.status === "queued");
  expect(emptyRetry).toMatchObject([{ payload: { offset: 0, retried: true }, dedupe_key: `sync_ca_portal:${today()}:retry` }]);
  const emptyDue = Date.parse(ok(await admin.from("grant_jobs").select("run_after").eq("id", emptyRetry[0]!.id).single(), "read the retry").run_after) - Date.now();
  expect(emptyDue).toBeGreaterThan(55 * 60_000);
  expect(emptyDue).toBeLessThanOrEqual(60 * 60_000);
  superuserExec(`update public.grant_jobs set run_after = now(), dedupe_key = null where id = ${emptyRetry[0]!.id}`);
  await drain();
  expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", emptyRetry[0]!.id).single(), "read the retry"))
    .toEqual({ status: "failed", attempts: 1, last_error_code: "shape" });
  expect((await jobsSince("sync_ca_portal", start)).filter((j) => j.status === "queued")).toEqual([]); // once only
  expect((await source("ca_grants_portal")).status_reason).toBe(`${words} The next daily sync reads it again.`);
  // a 404 (the dataset moved) is refused, as before: not read again
  vi.stubEnv("CA_GRANTS_BASE_URL", `${ca.url}/moved`);
  const moved = await enqueueGrantJob(admin, { kind: "sync_ca_portal", payload: { offset: 0 } });
  await drain();
  expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", moved).single(), "read the job"))
    .toEqual({ status: "failed", attempts: 1, last_error_code: "http_404" });
  expect((await jobsSince("sync_ca_portal", start)).filter((j) => j.status === "queued")).toEqual([]);
  vi.stubEnv("CA_GRANTS_BASE_URL", ca.url);

  ca.rows = [...recordedCa().slice(0, 20).map((r, i) => ({ ...r, _id: 101 + i, PortalID: 900_000 + Number(r.PortalID) })), ...recordedCa()];
  const since = new Date().toISOString();
  await enqueueGrantJob(admin, { kind: "sync_ca_portal", payload: { offset: 0 } });
  await drain();
  const next = (await jobsSince("sync_ca_portal", since)).find((j) => j.status === "queued")!;
  expect(next.payload).toMatchObject({ offset: 100, total: 120 });
  ca.rows.push({ ...recordedCa()[0], _id: 500, PortalID: 950_000 });
  superuserExec(`update public.grant_jobs set run_after = now() where id = ${next.id}`);
  await drain();
  expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", next.id).single(), "read the job"))
    .toEqual({ status: "failed", attempts: 1, last_error_code: "shape" });
  const state = await source("ca_grants_portal");
  expect(state).toMatchObject({ status: "failing", last_error_code: "shape", last_success_at: before.last_success_at, last_run_started_at: before.last_run_started_at });
  expect(state.status_reason).toBe("The California Grants Portal changed while it was read (120 grants, then 121), so the run is not counted. It is read again in about an hour.");

  // fix round 6 (task-b456-fix-6-brief.md ruling 5): read again once, about an hour later, from its first page; that run's own change stays failed
  const retry = (await jobsSince("sync_ca_portal", since)).filter((j) => j.status === "queued");
  expect(retry).toMatchObject([{ payload: { offset: 0, retried: true }, dedupe_key: `sync_ca_portal:${today()}:retry` }]);
  const due = Date.parse(ok(await admin.from("grant_jobs").select("run_after").eq("id", retry[0]!.id).single(), "read the retry").run_after) - Date.now();
  expect(due).toBeGreaterThan(55 * 60_000);
  expect(due).toBeLessThanOrEqual(60 * 60_000);
  superuserExec(`update public.grant_jobs set run_after = now() where id = ${retry[0]!.id}`);
  await drain();
  const second = (await jobsSince("sync_ca_portal", since)).find((j) => j.status === "queued")!;
  expect(second.payload).toMatchObject({ offset: 100, total: 121, retried: true });
  ca.rows.push({ ...recordedCa()[1], _id: 501, PortalID: 950_001 });
  superuserExec(`update public.grant_jobs set run_after = now() where id = ${second.id}`);
  await drain();
  expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", second.id).single(), "read the job"))
    .toEqual({ status: "failed", attempts: 1, last_error_code: "shape" });
  expect((await source("ca_grants_portal")).status_reason)
    .toBe("The California Grants Portal changed while it was read (121 grants, then 122), so the run is not counted. The next daily sync reads it again.");
  expect((await jobsSince("sync_ca_portal", since)).filter((j) => j.status === "queued")).toEqual([]); // once only
});

// fix round 6 (review-fix5.md m-1): the pages are sorted by PortalID, which a daily reload keeps, so a reload that numbers the datastore's _id the other way
// between two pages of a run passes no row over (sorted by _id, page 2 would be page 1's first rows again)
it("California: a reload that renumbers _id between two pages of a run passes no row over", async () => {
  vi.stubEnv("CA_GRANTS_BASE_URL", ca.url);
  vi.spyOn(console, "error").mockImplementation(() => {});
  caApprove(true);
  const since = new Date().toISOString();
  ca.rows = [...recordedCa(), ...recordedCa().slice(0, 20).map((r, i) => ({ ...r, _id: 101 + i, PortalID: 910_000 + i }))];
  await caDay();
  const next = (await jobsSince("sync_ca_portal", since)).find((j) => j.status === "queued")!;
  ca.rows = ca.rows.map((r, i, all) => ({ ...r, _id: all.length - i })); // the reload: the same rows, numbered the other way
  superuserExec(`update public.grant_jobs set run_after = now() where id = ${next.id}`);
  await drain();
  const run = await source("ca_grants_portal");
  expect(run).toMatchObject({ status: "available", last_error_code: null });
  const added = (await caRows()).filter((r) => Number(r.source_id) >= 910_000 && Number(r.source_id) < 910_020);
  expect(added).toHaveLength(20);
  expect(new Set(added.map((r) => Date.parse(r.source_seen_at!)))).toEqual(new Set([Date.parse(run.last_run_started_at!)]));
});

// fix round 6 (review-fix5.md m-2): a run that lists rows but none of the records stored before it (here every PortalID renumbered: the rows are stored as
// new records) is no success, so no stored record reads as no longer listed. Fix round 7 (review-fix6.md I-1, m-1): before the last successful run, so the
// next day's run, which lists the records the first one stored, fails too, with its own code, until the reader is fixed
it("California: a run that lists none of the records stored before its last success fails, and so does the next day's, recording no success", async () => {
  vi.stubEnv("CA_GRANTS_BASE_URL", ca.url);
  vi.spyOn(console, "error").mockImplementation(() => {});
  caApprove(true);
  const before = await source("ca_grants_portal");
  const kept = (await admin.from("grant_opportunities").select("id", { count: "exact", head: true }).eq("source_key", "ca_grants_portal").eq("data_origin", "simulated")
    .lt("created_at", before.last_success_at!)).count!;
  expect(kept).toBeGreaterThan(0);
  const old = (await caRows()).find((r) => r.source_id === "194916")!.id; // listed by the last successful run
  ca.rows = recordedCa().map((r) => ({ ...r, PortalID: 600_000 + Number(r.PortalID) }));
  for (const day of ["first", "next"]) {
    const job = await enqueueGrantJob(admin, { kind: "sync_ca_portal", payload: { offset: 0 } });
    await drain();
    expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", job).single(), "read the job"), day)
      .toEqual({ status: "failed", attempts: 1, last_error_code: "ids_changed" });
    const state = await source("ca_grants_portal");
    expect(state, day).toMatchObject({ status: "failing", last_error_code: "ids_changed", last_success_at: before.last_success_at, last_run_started_at: before.last_run_started_at });
    expect(state.status_reason, day).toBe(`The last run listed 100 listings but none of the ${kept} records from this source stored up to its last successful run, so it is not counted: their ids may have changed. Ask the platform team to check this source's reader.`);
  }
  const renumbered = new Set(ca.rows.map((r) => String(r.PortalID)));
  expect((await caRows()).filter((r) => renumbered.has(r.source_id))).toHaveLength(97); // stored as new by the first day's run
  expect(await readsGone(old)).toBe(false);
});

// controller (fix round 7 report, concern 1): the run after a source's first success, when every stored record was made by that success (created after its
// start), is compared too: records count up to the last success's end
it("California: an id change on the run after a source's first success fails too", async () => {
  vi.stubEnv("CA_GRANTS_BASE_URL", ca.url);
  vi.spyOn(console, "error").mockImplementation(() => {});
  caApprove(true);
  // the first success's shape: no stored record was created before its start (local database only; afterAll puts the sources back)
  superuserExec(`update public.grant_sources set last_run_started_at = (select min(created_at) from public.grant_opportunities
    where source_key = 'ca_grants_portal' and data_origin = 'simulated') where key = 'ca_grants_portal'`);
  ca.rows = recordedCa().map((r) => ({ ...r, PortalID: 700_000 + Number(r.PortalID) }));
  const job = await enqueueGrantJob(admin, { kind: "sync_ca_portal", payload: { offset: 0 } });
  await drain();
  expect(ok(await admin.from("grant_jobs").select("status, last_error_code").eq("id", job).single(), "read the job"))
    .toEqual({ status: "failed", last_error_code: "ids_changed" });
});
