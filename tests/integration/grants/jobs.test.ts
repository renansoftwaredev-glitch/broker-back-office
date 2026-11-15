import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { GET, maxDuration, POST } from "@/app/api/grants/worker/route";
import { enqueueGrantJob, JobError } from "@/lib/grants/jobs/queue";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { Fixture, localAdmin, ok, superuserQuery } from "../db";

// Grant intelligence Task 5 (spec §4.5, §11): the grant_jobs queue against the local database. Claims skip locked rows, a lock that ran out
// is claimed again, a handler's JobError decides retry or failure, the dedupe key holds only while a job is queued or running, and the route
// pg_cron calls (grants-worker) refuses without the worker secret.

const SECRET = "grants-worker-secret-for-tests-0123456789";
const MARK = "PAYLOAD-MARK-never-logged";
const admin = localAdmin();
let fx: Fixture;
let clientId: number;

const row = async (id: number) => ok(await admin.from("grant_jobs").select("*").eq("id", id).single(), "read the job");
const claim = async (limit: number) => ok(await admin.rpc("grant_jobs_claim", { p_limit: limit }), "claim jobs");
const enqueue = (dedupeKey?: string) => enqueueGrantJob(admin, { kind: "recheck", payload: { workspaceId: 1, note: MARK }, clientId, dedupeKey });

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Grants" }).select("id").single(), "make the client").id;
});
afterAll(async () => {
  await fx?.cleanup(); // the client's jobs go with it
});
beforeEach(async () => {
  vi.stubEnv("WORKER_SECRET", SECRET);
  // jobs another run left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("two workers never claim the same job", async () => {
  await Promise.all([enqueue(), enqueue(), enqueue()]);
  const [a, b] = await Promise.all([claim(2), claim(2)]);
  const ids = [...a, ...b].map((j) => j.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toHaveLength(3);
  for (const job of [...a, ...b]) {
    expect([job.status, job.attempts]).toEqual(["running", 1]);
    expect(Date.parse(job.locked_until!) - Date.now()).toBeGreaterThan(350_000); // 6 minutes (T7-a: longer than the route's 300 s)
  }
  expect(await claim(5)).toEqual([]);
});

it("reclaims a job whose lock expired", async () => {
  const id = await enqueue();
  expect((await claim(1)).map((j) => j.id)).toEqual([id]);
  expect(await claim(1)).toEqual([]); // still locked
  ok(await admin.from("grant_jobs").update({ locked_until: new Date(Date.now() - 1_000).toISOString() }).eq("id", id).select("id"), "expire the lock");
  const [again] = await claim(1);
  expect([again?.id, again?.attempts, again?.status]).toEqual([id, 2, "running"]);
});

it("a lock that ran out on the last try fails the job instead of running it again", async () => {
  const id = await enqueue();
  await claim(1);
  ok(await admin.from("grant_jobs").update({ attempts: 6, locked_until: new Date(Date.now() - 1_000).toISOString() }).eq("id", id).select("id"), "the sixth try ran out");
  expect(await claim(1)).toEqual([]);
  expect(await row(id)).toMatchObject({ status: "failed", last_error_code: "lock_expired", locked_until: null });
});

it("a non-retryable JobError fails the job at once", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const id = await enqueue();
  const result = await runGrantWorker({ admin, handlers: { recheck: async () => { throw new JobError("X", false); } } });
  expect(result).toEqual({ processed: 1 });
  expect(await row(id)).toMatchObject({ status: "failed", last_error_code: "X", attempts: 1, locked_until: null });
  expect(JSON.stringify(log.mock.calls)).not.toContain(MARK);
});

it("runs a handler to done, retries with backoff or Retry-After, and fails a kind with no handler", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const seen: unknown[] = [];
  const done = await enqueueGrantJob(admin, { kind: "fetch_detail", payload: { opportunityId: 7 } });
  const retry = await enqueueGrantJob(admin, { kind: "sync_sam", payload: { page: 1, note: MARK } });
  const limited = await enqueueGrantJob(admin, { kind: "sync_grants_gov", payload: {} });
  const crash = await enqueueGrantJob(admin, { kind: "expire_facts", payload: { note: MARK } });
  const none = await enqueueGrantJob(admin, { kind: "extract_document", payload: {}, clientId });
  const started = Date.now();
  const result = await runGrantWorker({
    admin,
    started,
    handlers: {
      fetch_detail: async (job, ctx) => { seen.push(job, ctx.deadline); },
      sync_sam: async () => { throw new JobError("http_503", true); },
      sync_grants_gov: async () => { throw new JobError("http_429", true, 120_000); },
      expire_facts: async () => { throw new Error(MARK); },
    },
  });
  expect(result).toEqual({ processed: 5 });
  expect(seen).toEqual([{ id: done, kind: "fetch_detail", payload: { opportunityId: 7 }, client_id: null, attempts: 1 }, started + 35_000]);
  expect(await row(done)).toMatchObject({ status: "done", last_error_code: null, locked_until: null });
  expect((await row(done)).finished_at).not.toBeNull();

  const backoff = await row(retry);
  expect(backoff).toMatchObject({ status: "queued", last_error_code: "http_503", attempts: 1, locked_until: null, finished_at: null });
  const wait = Date.parse(backoff.run_after) - started;
  expect(wait).toBeGreaterThanOrEqual(48_000); // 1 minute -20%
  expect(wait).toBeLessThanOrEqual(72_000 + 10_000); // +20%, and the run's own time

  const after = await row(limited);
  expect(after).toMatchObject({ status: "queued", last_error_code: "http_429" });
  expect(Date.parse(after.run_after) - started).toBeGreaterThanOrEqual(120_000);

  expect(await row(crash)).toMatchObject({ status: "queued", last_error_code: "UNEXPECTED" }); // an unexpected error is tried again
  expect(await row(none)).toMatchObject({ status: "failed", last_error_code: "no_handler" });
  expect(JSON.stringify(log.mock.calls)).not.toContain(MARK);
});

it("a job past its last retry is failed with its code", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const id = await enqueue();
  ok(await admin.from("grant_jobs").update({ attempts: 5 }).eq("id", id).select("id"), "five tries made");
  await runGrantWorker({ admin, handlers: { recheck: async () => { throw new JobError("http_503", true); } } });
  expect(await row(id)).toMatchObject({ status: "failed", last_error_code: "http_503", attempts: 6 });
});

it("stops claiming once the 35-second budget is used", async () => {
  await enqueue();
  expect(await runGrantWorker({ admin, started: Date.now() - 35_000, handlers: {} })).toEqual({ processed: 0 });
});

it("starts no job with less than 10 seconds of the budget left", async () => {
  const id = await enqueue();
  expect(await runGrantWorker({ admin, started: Date.now() - 30_000, handlers: { recheck: async () => {} } })).toEqual({ processed: 0 });
  expect(await row(id)).toMatchObject({ status: "queued", attempts: 0, locked_until: null });
});

it("dedupe returns the queued job", async () => {
  const key = `recheck:${clientId}:${Date.now()}`;
  const first = await enqueue(key);
  expect(await enqueue(key)).toBe(first);
  await claim(1);
  expect(await enqueue(key)).toBe(first); // running still holds the key
  expect((await admin.rpc("grant_job_finish", { p_id: first, p_status: "done", p_error_code: null as unknown as string, p_run_after: null as unknown as string })).error).toBeNull();
  expect(await enqueue(key)).not.toBe(first); // a finished job no longer does
});

it("grant_job_finish refuses an unknown status and a retry with no time", async () => {
  const id = await enqueue();
  await claim(1);
  expect((await admin.rpc("grant_job_finish", { p_id: id, p_status: "paused", p_error_code: "x", p_run_after: null as unknown as string })).error?.code).toBe("22023");
  expect((await admin.rpc("grant_job_finish", { p_id: id, p_status: "queued", p_error_code: "x", p_run_after: null as unknown as string })).error?.code).toBe("22023");
  expect((await row(id)).status).toBe("running");
});

it("POST /api/grants/worker: 500 unconfigured, 401 without the secret, 405 on GET, and a run with it", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const call = (authorization?: string) =>
    POST(new Request("http://localhost/api/grants/worker", { method: "POST", headers: authorization ? { Authorization: authorization } : {} }));
  vi.stubEnv("WORKER_SECRET", " ");
  const unconfigured = await call(`Bearer ${SECRET}`);
  expect([unconfigured.status, await unconfigured.json()]).toEqual([500, { error: "Grants worker not configured" }]);
  vi.stubEnv("WORKER_SECRET", `${SECRET}\n`);
  expect((await call("Bearer wrong")).status).toBe(401);
  expect((await call()).status).toBe(401);
  const get = GET();
  expect([get.status, get.headers.get("allow")]).toEqual([405, "POST"]);
  const id = await enqueue();
  const response = await call(`Bearer ${SECRET}`);
  expect([response.status, await response.json()]).toEqual([200, { processed: 1 }]);
  // the route runs the production handlers: Task 20's re-check refuses a payload with no application or record at once
  expect(await row(id)).toMatchObject({ status: "failed", last_error_code: "bad_payload" });
  expect(maxDuration).toBe(300); // T7-a: a fact extraction's call runs up to 240 s
});

it("owners and admins read job codes, never payloads; staff get GR004", async () => {
  const id = await enqueue();
  const owner = await fx.member("owner");
  const staff = await fx.member("staff", [clientId]);
  const { data, error } = await owner.client.rpc("grant_job_status", { p_client_id: clientId });
  expect(error).toBeNull();
  const mine = data?.find((j) => j.id === id);
  expect(mine).toMatchObject({ kind: "recheck", status: "queued", attempts: 0, last_error_code: null });
  expect(Object.keys(mine!).sort()).toEqual(["attempts", "created_at", "finished_at", "id", "kind", "last_error_code", "run_after", "started_at", "status"]);
  const adminMember = await fx.member("admin");
  const asAdmin = await adminMember.client.rpc("grant_job_status", { p_client_id: clientId });
  expect(asAdmin.error).toBeNull();
  expect(asAdmin.data?.find((j) => j.id === id)).toEqual(mine);
  expect((await staff.client.rpc("grant_job_status", { p_client_id: clientId })).error?.code).toBe("GR004");
  // members reach none of the worker's functions or the table itself
  expect((await owner.client.rpc("grant_jobs_claim", { p_limit: 1 })).error?.code).toBe("42501");
  expect((await owner.client.from("grant_jobs").select("id")).error?.code).toBe("42501");
});

it("privileges: the worker's functions for the service role only, the status for members, the cron caller for none", () => {
  const rows = superuserQuery(`
    select p.oid::regprocedure::text as fn, has_function_privilege('anon', p.oid, 'execute') as anon,
           has_function_privilege('authenticated', p.oid, 'execute') as member, has_function_privilege('service_role', p.oid, 'execute') as service,
           p.prosecdef as definer, p.proconfig @> array['search_path=""'] as pinned
    from pg_proc p
    where p.proname in ('grant_job_enqueue', 'grant_jobs_claim', 'grant_job_finish', 'grant_job_status', 'call_grants_worker')
    order by p.oid::regprocedure::text collate "C"`);
  expect(rows).toEqual([
    { fn: "grant_job_enqueue(text,jsonb,bigint,text,timestamp with time zone)", anon: false, member: false, service: true, definer: true, pinned: true },
    { fn: "grant_job_finish(bigint,text,text,timestamp with time zone)", anon: false, member: false, service: true, definer: true, pinned: true },
    { fn: "grant_job_status(bigint)", anon: false, member: true, service: false, definer: true, pinned: true },
    { fn: "grant_jobs_claim(integer)", anon: false, member: false, service: true, definer: true, pinned: true },
    { fn: "private.call_grants_worker()", anon: false, member: false, service: false, definer: true, pinned: true },
    { fn: "private.grant_job_enqueue(text,jsonb,bigint,text,timestamp with time zone)", anon: false, member: false, service: false, definer: true, pinned: true },
  ]);
  expect(superuserQuery(`select has_table_privilege('anon', 'public.grant_jobs', 'select') as anon,
    has_table_privilege('authenticated', 'public.grant_jobs', 'select,insert,update,delete') as member`)).toEqual([{ anon: false, member: false }]);
  expect(superuserQuery(`select col_description('public.grant_jobs'::regclass, a.attnum) as note from pg_attribute a
    where a.attrelid = 'public.grant_jobs'::regclass and a.attname = 'max_attempts'`)).toEqual([{ note: "retries after the first try" }]);
});

it("pg_cron calls the worker every minute, and nothing is called while the worker's address is not in Vault", async () => {
  expect(superuserQuery("select schedule, command from cron.job where jobname = 'grants-worker'"))
    .toEqual([{ schedule: "* * * * *", command: "select private.call_grants_worker()" }]);
  await enqueue(); // a due job, so only the missing secret stops the call
  expect(superuserQuery("select (select count(*) from vault.secrets where name = 'grants_worker_url')::int as set, private.call_grants_worker() as request"))
    .toEqual([{ set: 0, request: null }]);
});
