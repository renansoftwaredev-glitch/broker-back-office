import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { SENSITIVE_REMOVED } from "@/lib/funding/sensitive";
import type { GhlClient } from "@/lib/ghl/client";
import { createGhlClient } from "@/lib/ghl/client";
import { GhlRequestError } from "@/lib/ghl/types";
import { BATCH_REQUEST_MARGIN, DAILY_REQUEST_CAP, WORKER_BUDGET_MS, runWorker, utcDay, nextUtcMidnight, type WorkerDeps } from "@/lib/sync/worker";
import { FakeGhl } from "../unit/sync/fake-ghl";
import { FakeImportGhl } from "../unit/sync/fake-import-ghl";
import { CANCELLED_AT, Fixture, type TestClient } from "./db";

// The worker against the local database: real claim_sync_job, Vault, ghl_requests_add and sync store, with a fake GHL.

let fx: Fixture;
let names = 0;
const fakes = new Map<string, FakeGhl>(); // one fake GHL per location, kept between runs like the real GHL account
const importFake = new FakeImportGhl();
const batches: string[] = []; // the location of every batch, in order
const tokens: string[] = []; // the token every batch was given
const deadlines: number[] = []; // the deadline every batch was given
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const ghlFor = (client: TestClient) => {
  let fake = fakes.get(client.locationId);
  if (!fake) fakes.set(client.locationId, (fake = new FakeGhl()));
  return fake;
};

function deps(overrides: Partial<WorkerDeps> = {}, ghl: (locationId: string) => FakeGhl | FakeImportGhl = (id) => fakes.get(id) ?? fakes.set(id, new FakeGhl()).get(id)!): WorkerDeps {
  return {
    admin: fx.admin,
    createGhl: (token, locationId, { throttle, deadline }) => {
      tokens.push(token);
      deadlines.push(deadline);
      batches.push(locationId);
      const fake = ghl(locationId);
      fake.onCall = () => void throttle.take(); // every call to GHL passes the throttle, as the real client's do
      return fake as unknown as GhlClient;
    },
    ...overrides,
  };
}

// A client with `contacts` contacts and a queued job.
async function jobFor(contacts: number, options: Parameters<Fixture["job"]>[1] = {}) {
  const client = await fx.client(`C${++names}`);
  if (contacts > 0) await fx.contacts(client, contacts);
  return { client, id: await fx.job(client, options) };
}

beforeAll(async () => {
  fx = await Fixture.create();
});
afterAll(async () => {
  await fx.cleanup();
});
beforeEach(async () => {
  await fx.assertQueueIsOurs();
  fakes.clear();
  batches.length = 0;
  tokens.length = 0;
  deadlines.length = 0;
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  await fx.resetClients();
});

test("runs an export to the end: the job is done, the token came from Vault, the requests are counted", async () => {
  const { client, id } = await jobFor(2);
  const T = Date.now();
  const result = await runWorker(deps({ now: () => T }));

  expect(result).toEqual({ processed: 1 });
  expect(tokens).toEqual([client.token]); // read through ghl_token_read
  expect(deadlines).toEqual([T + WORKER_BUDGET_MS]); // the client is told when the batch must stop
  const job = await fx.jobRow(id);
  expect(job).toMatchObject({ status: "done", locked_until: null, failures: 0, error: null, cursor: { phase: "done", afterId: null } });
  expect(job.started_at).not.toBeNull();
  expect(job.finished_at).not.toBeNull();
  expect(job.last_batch_at).not.toBeNull();
  expect(job.counts).toMatchObject({ contacts: { created: 2, failed: 0 } });
  expect(ghlFor(client).count("upsertContact")).toBe(2);

  const connection = await fx.connectionRow(client);
  expect(connection.requests_today).toBe(ghlFor(client).calls.length);
  expect(connection.requests_day).toBe(utcDay(Date.now()));
  expect(await runWorker(deps())).toEqual({ processed: 0 }); // nothing left to claim
});

test("runs an import job through the import", async () => {
  const { client, id } = await jobFor(0, { direction: "import" });
  importFake.contacts = [{ id: "g1", firstName: "Gail", email: "gail@example.com" }];
  expect(await runWorker(deps({}, () => importFake))).toEqual({ processed: 1 });

  expect(await fx.jobRow(id)).toMatchObject({ status: "done", counts: { contacts: { created: 1 } } });
  const { data } = await fx.admin.from("contacts").select("first_name").eq("client_id", client.id);
  expect(data).toEqual([{ first_name: "Gail" }]);
});

// Engine Task 6 (EN35): an import's contacts, deals, tasks and the tags a later import fills in start no automations.
test("a GoHighLevel import, and a later one that adds a contact's tags, queue no automation events", async () => {
  const { client, id } = await jobFor(0, { direction: "import", mode: "full" });
  importFake.pipelines = [{ id: "gp1", name: "Sales", stages: [{ id: "gs1", name: "Lead", position: 0 }, { id: "gs2", name: "Won", position: 1 }] }];
  importFake.contacts = [{ id: "g1", firstName: "Gail", email: "gail@example.com", tags: ["vip"] }];
  importFake.opportunities = [{ id: "go1", name: "Roof", contactId: "g1", pipelineId: "gp1", pipelineStageId: "gs1", monetaryValue: 10, status: "open" }];
  importFake.tasks = [{ id: "gt1", contactId: "g1", title: "Call Gail", completed: true }];
  try {
    expect(await runWorker(deps({}, () => importFake))).toEqual({ processed: 1 });
    expect(await fx.jobRow(id)).toMatchObject({ status: "done", counts: { contacts: { created: 1 }, opportunities: { created: 1 }, tasks_notes: { created: 1 } } });

    importFake.contacts = [{ id: "g1", firstName: "Gail", email: "gail@example.com", tags: ["vip", "hot"] }];
    const again = await fx.job(client, { direction: "import", mode: "full" });
    expect(await runWorker(deps({}, () => importFake))).toEqual({ processed: 1 });
    expect(await fx.jobRow(again)).toMatchObject({ status: "done", counts: { contacts: { updated: 1 } } });
    const { data } = await fx.admin.from("contacts").select("tags").eq("client_id", client.id);
    expect(data).toEqual([{ tags: ["vip", "hot"] }]);

    expect(fx.automationEvents(client)).toBe(0);
  } finally {
    importFake.pipelines = [];
    importFake.opportunities = [];
    importFake.tasks = [];
  }
});

// Funding Task 2: the database refuses a card number in a note (CR020); the import strips it first, so the note and the job go through.
test("a GoHighLevel note with a card number is imported without it and the job logs it", async () => {
  const { client, id } = await jobFor(0, { direction: "import", mode: "full" });
  importFake.contacts = [{ id: "g1", firstName: "Gail", email: "gail@example.com" }];
  importFake.notes = [{ id: "n1", contactId: "g1", body: "Paid with 4111 1111 1111 1111 today" }];
  try {
    expect(await runWorker(deps({}, () => importFake))).toEqual({ processed: 1 });

    expect(await fx.jobRow(id)).toMatchObject({ status: "done", failures: 0, error: null, counts: { tasks_notes: { created: 1, failed: 0 } } });
    const { data: notes } = await fx.admin.from("activities").select("body").eq("client_id", client.id).eq("type", "note");
    expect(notes).toEqual([{ body: { text: "Paid with [removed] today" } }]);
    const { data: errors } = await fx.admin.from("sync_errors").select("record_type, record_id, message").eq("job_id", id);
    expect(errors).toEqual([{ record_type: "note", record_id: "n1", message: SENSITIVE_REMOVED }]);
  } finally {
    importFake.notes = [];
  }
});

test("a rate-limited job keeps running, saves how far it got, and is locked until now plus the wait", async () => {
  const { client, id } = await jobFor(3);
  ghlFor(client).rateLimitAfter(1); // the first contact is exported, the second call is answered 429 (Retry-After 5 s)
  const T = Date.now();
  expect(await runWorker(deps({ now: () => T }))).toEqual({ processed: 1 });

  const job = await fx.jobRow(id);
  expect(job.status).toBe("running");
  expect(Date.parse(job.locked_until!)).toBe(T + 5000);
  expect(job.cursor).toMatchObject({ phase: "contacts" });
  expect((job.cursor as { afterId: number }).afterId).toBeGreaterThan(0); // after the first contact, not at the start
  expect(job.counts).toMatchObject({ contacts: { created: 1 } });
  expect(job.failures).toBe(0);
  expect((await fx.connectionRow(client)).requests_today).toBe(2); // the call that was refused counts too

  // locked: nothing to claim until the wait is over
  expect(await runWorker(deps())).toEqual({ processed: 0 });
  // after the wait it continues from the cursor and exports the other two
  const fake = ghlFor(client);
  fake.clearFailures();
  await fx.admin.from("sync_jobs").update({ locked_until: null }).eq("id", id);
  expect(await runWorker(deps())).toEqual({ processed: 1 });
  expect(await fx.jobRow(id)).toMatchObject({ status: "done", counts: { contacts: { created: 3 } } });
  expect(fake.count("upsertContact")).toBe(4); // 1 + the refused one + the 2 that were left
});

test("a rejected token fails the job, marks the connection invalid and stops the job from being claimed", async () => {
  const { client, id } = await jobFor(2);
  ghlFor(client).revokeAfter(1);
  expect(await runWorker(deps())).toEqual({ processed: 1 });

  const job = await fx.jobRow(id);
  expect(job).toMatchObject({ status: "failed", error: "GoHighLevel rejected the token", locked_until: null });
  expect(job.finished_at).not.toBeNull();
  expect(job.counts).toMatchObject({ contacts: { created: 1 } }); // what was done before the token was refused is kept
  expect((await fx.connectionRow(client)).status).toBe("invalid");
  expect(await runWorker(deps())).toEqual({ processed: 0 });
});

test("a connection without a saved token fails the job and is marked invalid", async () => {
  const client = await fx.client("NoToken", { vault: false });
  const id = await fx.job(client);
  expect(await runWorker(deps())).toEqual({ processed: 0 }); // it failed before any batch ran
  expect(await fx.jobRow(id)).toMatchObject({ status: "failed", error: "No GoHighLevel token is saved for this client" });
  expect((await fx.connectionRow(client)).status).toBe("invalid");
  expect(batches).toEqual([]); // no GHL client was made
});

test("the worker stops claiming jobs once the shared budget is used", async () => {
  const jobs = [await jobFor(1), await jobFor(1), await jobFor(1)];
  let clock = Date.now();
  for (const { client } of jobs) {
    const fake = ghlFor(client);
    const original = fake.upsertContact;
    fake.upsertContact = async (input) => {
      clock += 20_000; // each job "takes" 20 s of the 35 s budget
      return original(input);
    };
  }
  const result = await runWorker(deps({ now: () => clock, budgetMs: WORKER_BUDGET_MS }));

  expect(result).toEqual({ processed: 2 }); // 20 s used after the first, 40 s after the second: no third claim
  expect((await fx.jobRow(jobs[0]!.id)).status).toBe("done");
  expect((await fx.jobRow(jobs[1]!.id)).status).toBe("done");
  expect(await fx.jobRow(jobs[2]!.id)).toMatchObject({ status: "queued", last_batch_at: null, locked_until: null });
  expect(await runWorker(deps({ budgetMs: 0 }))).toEqual({ processed: 0 }); // no budget, no claim
});

test("a batch stops at the run's deadline, saves its cursor and counts, and lets the job go", async () => {
  const { client, id } = await jobFor(4);
  const past = () => Date.now() - 60_000; // the run's deadline (35 s after this clock) has passed on the real clock the batch checks
  expect(await runWorker(deps({ now: past }))).toEqual({ processed: 1 });

  const job = await fx.jobRow(id);
  expect(job).toMatchObject({ status: "running", locked_until: null, cursor: { phase: "contacts", afterId: null }, failures: 0 });
  expect(job.last_batch_at).not.toBeNull();
  expect(ghlFor(client).calls).toEqual([]); // not a single contact was sent
  expect(batches).toEqual([client.locationId]); // and the same job was not claimed a second time in this run
});

test("two clients' jobs take turns, one batch each", async () => {
  const a = await jobFor(8);
  const b = await jobFor(8);
  for (const { client } of [a, b]) {
    const fake = ghlFor(client);
    const original = fake.upsertContact;
    fake.upsertContact = async (input) => {
      await sleep(200);
      return original(input);
    };
  }
  for (let run = 0; run < 40; run++) {
    await runWorker(deps({ budgetMs: 300 })); // a batch sends about 2 contacts, then the deadline stops it
    if ((await fx.jobRow(a.id)).status === "done" && (await fx.jobRow(b.id)).status === "done") break;
  }

  expect(batches.slice(0, 4)).toEqual([a.client.locationId, b.client.locationId, a.client.locationId, b.client.locationId]);
  expect(await fx.jobRow(a.id)).toMatchObject({ status: "done", counts: { contacts: { created: 8 } } });
  expect(await fx.jobRow(b.id)).toMatchObject({ status: "done", counts: { contacts: { created: 8 } } });
}, 60_000);

test.each([
  ["finishes", () => undefined],
  ["is rate limited", (fake: FakeGhl) => fake.rateLimitAfter(1)],
  ["is refused by GoHighLevel", (fake: FakeGhl) => fake.revokeAfter(1)],
  ["stops on an unexpected error", (fake: FakeGhl) => {
    fake.upsertContact = async () => {
      throw new Error("boom");
    };
  }],
])("a job cancelled during its batch stays cancelled when the batch %s", async (_name, setUp) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { client, id } = await jobFor(2);
  const fake = ghlFor(client);
  setUp(fake);
  const original = fake.upsertContact;
  let cancelled = false;
  fake.upsertContact = async (input) => {
    if (!cancelled) {
      cancelled = true;
      await fx.cancel(id); // what cancelSyncJob does, in the middle of the batch
    }
    return original(input);
  };
  await runWorker(deps());

  const job = await fx.jobRow(id);
  expect(job.status).toBe("cancelled");
  expect(job.locked_until).toBeNull();
  expect(Date.parse(job.finished_at!)).toBe(Date.parse(CANCELLED_AT)); // the cancel's own finish time, not overwritten by the worker's
  expect(job.cursor).toBeNull();
  expect(job.counts).toEqual({});
  expect(job.error).toBeNull();
  expect(job.failures).toBe(0);
  expect(await runWorker(deps())).toEqual({ processed: 0 });
});

test("an unexpected error keeps the job running for 3 failures in a row, one per run, and records only a code", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { client, id } = await jobFor(1);
  const fake = ghlFor(client);
  fake.upsertContact = async () => {
    throw new Error(`could not send jane@example.com using ${client.token}`);
  };

  expect(await runWorker(deps())).toEqual({ processed: 1 }); // the failed job is not tried again within the same run
  expect(await fx.jobRow(id)).toMatchObject({ status: "running", failures: 1, locked_until: null, error: "Stopped by an error (UNEXPECTED)" });
  expect(batches).toHaveLength(1);

  await runWorker(deps());
  expect(await fx.jobRow(id)).toMatchObject({ status: "running", failures: 2 });
  await runWorker(deps());
  const job = await fx.jobRow(id);
  expect(job).toMatchObject({ status: "failed", failures: 3, error: "Stopped by an error (UNEXPECTED)" });
  expect(job.finished_at).not.toBeNull();
  expect(await runWorker(deps())).toEqual({ processed: 0 });

  const logged = JSON.stringify(log.mock.calls);
  expect(logged).not.toContain(client.token);
  expect(logged).not.toContain("jane");
});

test("a batch that works after a failure clears the failure count and the error", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { client, id } = await jobFor(1);
  const fake = ghlFor(client);
  const original = fake.upsertContact;
  fake.upsertContact = async () => {
    throw new Error("boom");
  };
  await runWorker(deps());
  expect(await fx.jobRow(id)).toMatchObject({ failures: 1, error: "Stopped by an error (UNEXPECTED)" });

  fake.upsertContact = original;
  await runWorker(deps());
  expect(await fx.jobRow(id)).toMatchObject({ status: "done", failures: 0, error: null });
});

test("a rate-limited job does not hold up the other clients' jobs", async () => {
  const first = await jobFor(1);
  const second = await jobFor(1);
  ghlFor(first.client).rateLimitAfter(0);
  expect(await runWorker(deps())).toEqual({ processed: 2 });
  expect((await fx.jobRow(first.id)).status).toBe("running");
  expect((await fx.jobRow(second.id)).status).toBe("done");
});

// ---------------------------------------------------------------- requests per day

test("the daily request count starts again on a new UTC day", async () => {
  const { client } = await jobFor(1);
  const yesterday = utcDay(Date.now() - 86_400_000);
  await fx.setConnection(client, { requests_today: DAILY_REQUEST_CAP + 5000, requests_day: yesterday });
  await runWorker(deps());

  const connection = await fx.connectionRow(client);
  expect(connection.requests_day).toBe(utcDay(Date.now()));
  expect(connection.requests_today).toBe(ghlFor(client).calls.length); // not added to yesterday's count
});

test("a batch adds to today's count", async () => {
  const { client } = await jobFor(1);
  await fx.setConnection(client, { requests_today: 1000, requests_day: utcDay(Date.now()) });
  await runWorker(deps());
  expect((await fx.connectionRow(client)).requests_today).toBe(1000 + ghlFor(client).calls.length);
});

test.each([
  ["at the daily cap", DAILY_REQUEST_CAP],
  ["within a batch's worth of requests of it", DAILY_REQUEST_CAP - BATCH_REQUEST_MARGIN],
])("a client %s is not run: the job stays running, locked until the next UTC midnight", async (_name, requests) => {
  const { client, id } = await jobFor(1);
  const T = Date.now();
  await fx.setConnection(client, { requests_today: requests, requests_day: utcDay(T) });
  expect(await runWorker(deps({ now: () => T }))).toEqual({ processed: 0 }); // no batch ran

  const job = await fx.jobRow(id);
  expect(job.status).toBe("running");
  expect(Date.parse(job.locked_until!)).toBe(nextUtcMidnight(T));
  expect(job.cursor).toBeNull();
  expect(job.last_batch_at).toBeNull(); // it took no turn, so it does not go to the back of the queue
  expect(batches).toEqual([]); // no GHL client, no request
  expect((await fx.connectionRow(client)).requests_today).toBe(requests);
  expect(await runWorker(deps({ now: () => T }))).toEqual({ processed: 0 });
});

test("a client one request further from the cap than a batch's worth still runs", async () => {
  const { client, id } = await jobFor(1);
  await fx.setConnection(client, { requests_today: DAILY_REQUEST_CAP - BATCH_REQUEST_MARGIN - 1, requests_day: utcDay(Date.now()) });
  expect(await runWorker(deps())).toEqual({ processed: 1 });
  expect((await fx.jobRow(id)).status).toBe("done");
  expect(batches).toEqual([client.locationId]);
});

test("a job paused by the cap does not hold up the others", async () => {
  const capped = await jobFor(1);
  const other = await jobFor(1);
  await fx.setConnection(capped.client, { requests_today: DAILY_REQUEST_CAP, requests_day: utcDay(Date.now()) });
  expect(await runWorker(deps())).toEqual({ processed: 1 });
  expect((await fx.jobRow(other.id)).status).toBe("done");
});

// ---------------------------------------------------------------- bounded batches and a lock that is not lost

test("a GoHighLevel that never answers: the batch ends within the budget plus 25 s, the cut-off record is not failed and not passed, and the lock is released", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { client, id } = await jobFor(3);
  // A fetch that waits until the client's timeout aborts it. The client is the real one, given the batch deadline.
  const hang = ((_url, init) =>
    new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as typeof fetch;
  const budgetMs = 1000;
  const started = Date.now();
  const result = await runWorker({
    admin: fx.admin,
    budgetMs,
    createGhl: (token, locationId, { throttle, deadline }) =>
      createGhlClient({ token, locationId, throttle, deadline, baseUrl: "http://127.0.0.1:9", fetchFn: hang }),
  });
  const elapsed = Date.now() - started;

  expect(result).toEqual({ processed: 1 });
  expect(elapsed).toBeLessThan(budgetMs + 25_000);
  const job = await fx.jobRow(id);
  expect(job).toMatchObject({ status: "running", locked_until: null, failures: 0, cursor: { phase: "contacts" } });
  // P6 (review minor m1): the call the deadline cut off says nothing about the record. It is not counted failed or created, no error is
  // logged for it, and the cursor stays before it, so the next batch does it again.
  expect(job.counts).toMatchObject({ contacts: { created: 0, failed: 0 } });
  expect(job.cursor).toEqual({ phase: "contacts", afterId: null, stalls: 1 }); // before the record, with one cut-off counted (ruling 51)
  expect(job.last_batch_at).not.toBeNull(); // the batch's progress was still saved, and the job goes on being scheduled fairly
  const { count } = await fx.admin.from("sync_errors").select("id", { count: "exact", head: true }).eq("job_id", id);
  expect(count).toBe(0);
  expect((await fx.connectionRow(client)).requests_today).toBe(1); // and the request is counted

  // The next batch, with a GHL that answers, exports all three contacts, the first one included.
  expect(await runWorker(deps())).toEqual({ processed: 1 });
  expect(await fx.jobRow(id)).toMatchObject({ status: "done", counts: { contacts: { created: 3, failed: 0 } } });
}, 40_000);

// Ruling 51: a record whose call never answers does not hold the job for ever. The cut-offs at one place are counted in the cursor, which
// the worker saves with the job, and the third batch in a row at that place fails the record and goes on.
test("a record whose call always hangs: the third batch in a row fails it and the job goes on", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { client, id } = await jobFor(3);
  // C386: the run's clock (the worker's budget, the batch's deadline checks: Date.now) stands still, so only the hanging call uses up the
  // 300 ms budget, never a slow database or CPU; the fourth run, with no hanging call, sends both other contacts however long they take.
  vi.useFakeTimers({ toFake: ["Date"] });
  const hangingEmail = `pat1.${client.name.toLowerCase()}@example.com`; // the first contact
  const fake = ghlFor(client);
  const upsert = fake.upsertContact;
  let deadline = 0;
  fake.upsertContact = async (input) => {
    if (input.email !== hangingEmail) return upsert(input);
    vi.setSystemTime(deadline); // never answers: the call lasts until the deadline
    throw new GhlRequestError(0, "could not reach GoHighLevel", undefined, true); // an upsert gives the same result when repeated
  };
  const createGhl: WorkerDeps["createGhl"] = (_token, _locationId, batch) => {
    deadline = batch.deadline;
    fake.onCall = () => void batch.throttle.take();
    return fake as unknown as GhlClient;
  };
  const run = () => runWorker({ admin: fx.admin, budgetMs: 300, createGhl });

  expect(await run()).toEqual({ processed: 1 });
  expect(await fx.jobRow(id)).toMatchObject({ status: "running", failures: 0, cursor: { phase: "contacts", afterId: null, stalls: 1 } });
  expect(await run()).toEqual({ processed: 1 });
  expect(await fx.jobRow(id)).toMatchObject({ status: "running", failures: 0, cursor: { phase: "contacts", afterId: null, stalls: 2 } });
  const errors = () => fx.admin.from("sync_errors").select("record_type, message").eq("job_id", id);
  expect((await errors()).data).toEqual([]);

  expect(await run()).toEqual({ processed: 1 });
  const third = await fx.jobRow(id);
  expect(third).toMatchObject({ status: "running", failures: 0, counts: { contacts: { failed: 1, created: 0 } } });
  expect(third.cursor).toEqual({ phase: "contacts", afterId: expect.any(Number) }); // past the record, no counter
  expect((await errors()).data).toEqual([{ record_type: "contact", message: "GoHighLevel did not answer in time" }]);

  expect(await run()).toEqual({ processed: 1 });
  expect(await fx.jobRow(id)).toMatchObject({ status: "done", counts: { contacts: { created: 2, failed: 1 } } });
}, 40_000);

// The next worker's claim, as the database would make it: another lock value, and what that worker saved.
const takeOver = (id: number) =>
  fx.admin
    .from("sync_jobs")
    .update({
      locked_until: new Date(Date.now() + 120_000).toISOString(),
      cursor: { phase: "contacts", afterId: 999 },
      counts: { contacts: { created: 7, updated: 0, mapped: 0, skipped: 0, failed: 0 } },
    })
    .eq("id", id);

test("a batch that outlived its lock cannot overwrite a job that another worker has claimed since", async () => {
  const { client, id } = await jobFor(2);
  const fake = ghlFor(client);
  const original = fake.upsertContact;
  let taken = false;
  fake.upsertContact = async (input) => {
    if (!taken) {
      taken = true;
      await takeOver(id);
    }
    return original(input);
  };
  await runWorker(deps());

  const job = await fx.jobRow(id);
  expect(job).toMatchObject({ status: "running", cursor: { phase: "contacts", afterId: 999 }, counts: { contacts: { created: 7 } }, failures: 0 });
  expect(Date.parse(job.locked_until!)).toBeGreaterThan(Date.now() + 60_000); // the other worker's lock, not released
  expect(job.last_batch_at).toBeNull();
});

test.each([
  ["cancelled", (id: number) => fx.cancel(id), "cancelled"],
  ["claimed by another worker", async (id: number) => void (await takeOver(id)), "running"],
])("a job %s in the middle of a long batch is left after at most 25 more records", async (_name, change, status) => {
  const { client, id } = await jobFor(60);
  const fake = ghlFor(client);
  const original = fake.upsertContact;
  let changed = false;
  fake.upsertContact = async (input) => {
    if (!changed) {
      changed = true;
      await change(id);
    }
    return original(input);
  };
  await runWorker(deps());

  expect(fake.count("upsertContact")).toBe(25); // checked after 25 records: no 26th was sent
  const job = await fx.jobRow(id);
  expect(job.status).toBe(status);
  expect(job.counts).not.toMatchObject({ contacts: { created: 25 } }); // nothing of this batch was saved over the change
});

test("a token saved again during a batch is not marked invalid because the old one was rejected", async () => {
  const { client, id } = await jobFor(2);
  const fake = ghlFor(client);
  fake.revokeAfter(0);
  const original = fake.upsertContact;
  fake.upsertContact = async (input) => {
    await fx.admin.rpc("ghl_connection_save", { p_client_id: client.id, p_location_id: client.locationId, p_token: "pit-new-token-123" });
    return original(input);
  };
  const before = await fx.connectionRow(client);
  await runWorker(deps());

  expect(await fx.jobRow(id)).toMatchObject({ status: "failed", error: "GoHighLevel rejected the token" });
  const after = await fx.connectionRow(client);
  expect(after.status).toBe("connected"); // the new token has not been tried yet
  expect(after.last_checked_at).not.toBe(before.last_checked_at);
});
