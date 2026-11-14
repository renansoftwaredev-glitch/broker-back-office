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
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { grantStatus, type StatusInput } from "@/lib/grants/status";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "../db";
import { type GrantsGovMock, recorded, startGrantsGovMock } from "../mocks/grants-gov";

const admin = localAdmin();
let fx: Fixture;
let clientId = 0;
let workspaceId = 0;
let owner: Member;
let adminMember: Member;
let gov: GrantsGovMock;
let sources: Pick<Tables<"grant_sources">, "key" | "status" | "status_reason" | "last_attempt_at" | "last_success_at" | "last_error_code" | "records">[] = [];

const today = () => new Date().toISOString().slice(0, 10);
const IDS = [...recorded("search2-posted").data.oppHits, ...recorded("search2-posted-page2").data.oppHits].map((h: { id: string }) => h.id);
const rows = async () =>
  ok(await admin.from("grant_opportunities").select("*").eq("source_key", "grants_gov").in("source_id", IDS).order("source_id"), "read the records");
const source = async (key: string) => ok(await admin.from("grant_sources").select("*").eq("key", key).single(), "read the source");
const jobsSince = async (kind: string, since: string) =>
  ok(await admin.from("grant_jobs").select("id, status, payload, dedupe_key, last_error_code").eq("kind", kind).gte("created_at", since).order("id"), "read the jobs");
const told = async (key: string) =>
  ok(await admin.from("notifications").select("user_id, text, link, repeats, read_at").eq("client_id", clientId).like("engine_key", `${key}:%`).order("id"), "read the notifications");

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
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant sync ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: "Sync Co" }).select("id").single(), "make a company").id;
  owner = await fx.owner();
  adminMember = await fx.member("admin");
  workspaceId = ok(await owner.client.rpc("grant_workspace_create", { p_client_id: clientId, p_company_id: company, p_primary_contact_id: null as unknown as number, p_staff: [] }), "make the workspace");
  sources = ok(await admin.from("grant_sources").select("key, status, status_reason, last_attempt_at, last_success_at, last_error_code, records"), "keep the sources' state");
  // simulated records another run left (local database only), so "not seen today" means this file's runs
  superuserExec("delete from public.grant_opportunities where source_key in ('grants_gov', 'sam_listings') and data_origin = 'simulated'");
});
afterAll(async () => {
  superuserExec("delete from public.grant_opportunities where source_key in ('grants_gov', 'sam_listings') and data_origin = 'simulated'");
  for (const { key, ...state } of sources) await admin.from("grant_sources").update(state).eq("key", key);
  await fx?.cleanup();
  await gov?.close();
});
beforeEach(async () => {
  vi.stubEnv("GRANTS_GOV_BASE_URL", gov.url);
  vi.stubEnv("SIMPLER_GRANTS_API_KEY", ""); // no Simpler key: the legacy backend
  // jobs another file left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
  gov.requests.length = 0;
  gov.failing = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("a first run reads both pages through the legacy backend and stores them as simulated test data, never verified", async () => {
  await syncDay();
  expect(gov.requests.map((r) => `${r.path} ${r.body.startRecordNum}`)).toEqual(["/v1/api/search2 0", "/v1/api/search2 25"]);
  const stored = await rows();
  expect(stored).toHaveLength(50);
  for (const r of stored) {
    expect(r).toMatchObject({ data_origin: "simulated", retrieved_from: gov.url, last_verified_at: null, backend: "legacy" });
    expect(grantStatus(r as unknown as StatusInput, new Date()).shown).toBe("test_data"); // F4: "Test data", never Open
  }
  // a search record is sent as search2 gave it: a forecast without a close date has none, and nothing was fetched in detail
  expect(stored.find((r) => r.source_id === "355824")).toMatchObject({ source_status: "forecasted", close_date: null, detail_retrieved_at: null });
  expect(stored.find((r) => r.source_id === "357305")).toMatchObject({ source_status: "posted", close_date: "2026-11-17", close_time_basis: "unknown" });
  expect(await source("grants_gov")).toMatchObject({ status: "available", last_error_code: null, status_reason: null });
  expect((await source("grants_gov")).records).toBeGreaterThanOrEqual(50);
  expect((await source("grants_gov")).last_success_at).not.toBeNull();
  const ids = stored.map((r) => r.id);
  expect(ok(await admin.from("grant_opportunity_changes").select("id").in("opportunity_id", ids), "read the changes")).toEqual([]);
});

it("a second run with a moved close date writes one change row and queues one re-check", async () => {
  const since = new Date().toISOString();
  gov.hits.find((h) => h.id === "357305")!.closeDate = "11/20/2026";
  await syncDay();
  const stored = await rows();
  const moved = stored.find((r) => r.source_id === "357305")!;
  expect(moved.close_date).toBe("2026-11-20");
  const changes = ok(await admin.from("grant_opportunity_changes").select("opportunity_id, fields, before, after").in("opportunity_id", stored.map((r) => r.id)).gte("detected_at", since), "read the changes");
  expect(changes).toEqual([{ opportunity_id: moved.id, fields: ["close_date"], before: { close_date: "2026-11-17" }, after: { close_date: "2026-11-20" } }]);
  const rechecks = await jobsSince("recheck", since);
  expect(rechecks).toEqual([expect.objectContaining({ payload: { opportunity_id: moved.id }, dedupe_key: `recheck:${moved.id}`, status: "done" })]);
  expect(await jobsSince("fetch_detail", since)).toEqual([]); // every record was seen again
});

it("a record that drops out of the search is fetched in detail to learn its new status", async () => {
  const since = new Date().toISOString();
  gov.hits = gov.hits.filter((h) => h.id !== "357303");
  gov.details.set("357303", { ...structuredClone(recorded("fetch-357305").data), id: 357303, ost: "CLOSED" });
  await syncDay();
  const gone = (await rows()).find((r) => r.source_id === "357303")!;
  const fetches = await jobsSince("fetch_detail", since);
  expect(fetches).toEqual([expect.objectContaining({ payload: { opportunity_id: gone.id }, dedupe_key: `fetch_detail:${gone.id}`, status: "done" })]);
  expect(gov.requests.filter((r) => r.path === "/v1/api/fetchOpportunity").map((r) => r.body)).toEqual([{ opportunityId: 357303 }]);
  expect(gone).toMatchObject({ source_status: "closed", data_origin: "simulated", last_verified_at: null });
  expect(gone.detail_retrieved_at).not.toBeNull();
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
  expect(first.map((n) => n.user_id).sort()).toEqual([owner.id, adminMember.id].sort());
  for (const n of first) {
    expect(n).toMatchObject({ link: `/clients/${clientId}/grants/sources`, repeats: 1 });
    expect(n.text).toMatch(/^Grants\.gov could not be read \(error http_500\)/);
  }
  ok(await admin.from("notifications").update({ read_at: new Date().toISOString() }).eq("client_id", clientId).select("id"), "read them");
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
  const listing = structuredClone(JSON.parse(readFileSync("tests/fixtures/grants/sam/search.json", "utf8")).response.assistanceListingsData[0]);
  let quota = false;
  let calls = 0;
  const server: Server = createServer((request, response) => {
    calls++;
    const n = Number(new URL(request.url ?? "/", "http://mock").searchParams.get("pageNumber"));
    response.writeHead(quota ? 429 : 200, { "content-type": "application/json" });
    response.end(JSON.stringify(quota ? { error: "OVER_RATE_LIMIT" } : { totalRecords: 1, pageSize: 1000, pageNumber: n, totalPages: 1, assistanceListingsData: [listing] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    vi.stubEnv("SAM_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    vi.stubEnv("SAM_API_KEY", "test-sam-key-not-real-0123");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await enqueueGrantJob(admin, { kind: "sync_sam", payload: {} });
    await drain();
    const stored = ok(await admin.from("grant_opportunities").select("*").eq("source_key", "sam_listings").eq("source_id", "10.080").single(), "read the listing");
    expect(stored).toMatchObject({ data_origin: "simulated", record_type: "program", last_verified_at: null });
    expect(stored.detail_retrieved_at).not.toBeNull(); // a listing comes whole
    expect(await source("sam_listings")).toMatchObject({ status: "available", last_error_code: null });

    quota = true;
    calls = 0;
    const job = await enqueueGrantJob(admin, { kind: "sync_sam", payload: {} });
    await drain();
    expect(ok(await admin.from("grant_jobs").select("status, attempts, last_error_code").eq("id", job).single(), "read the job"))
      .toEqual({ status: "failed", attempts: 1, last_error_code: "quota_exceeded" }); // not tried again: the quota is daily
    expect(calls).toBe(1); // a 429 is never retried
    expect(await source("sam_listings")).toMatchObject({ status: "failing", last_error_code: "quota_exceeded" });
    expect(ok(await admin.from("grant_opportunities").select("*").eq("id", stored.id).single(), "read it again")).toEqual(stored);
    expect((await told("source_failing:sam_listings")).map((n) => n.text)).toEqual([
      expect.stringMatching(/^SAM\.gov Assistance Listings could not be read \(error quota_exceeded\)/),
      expect.stringMatching(/^SAM\.gov Assistance Listings could not be read \(error quota_exceeded\)/),
    ]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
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
