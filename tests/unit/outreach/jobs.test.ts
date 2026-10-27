// Task R6a-2 (EN428 C13): the outreach worker is a dispatcher over one job registry; each job its own file and owner. One job's failure is
// its own: the run goes on with the next.
import { readFileSync, globSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";

const pipeline = vi.hoisted(() => ({ findDay: vi.fn() }));
vi.mock("@/lib/outreach/pipeline", () => pipeline);
const writer = vi.hoisted(() => ({ draftOutreachForLead: vi.fn() }));
vi.mock("@/lib/automation/outreach-draft", () => writer);
import { ProviderError } from "@/lib/automation/errors";
import { JOB_NAMES, JOBS, runJobs, type Admin, type Job, type JobName } from "@/lib/outreach/jobs";
import { findRun } from "@/lib/outreach/find-run";
import { importJob, runChunks } from "@/lib/outreach/jobs/import";

const admin = {} as Admin;
afterEach(() => vi.restoreAllMocks());

function fake(calls: string[], name: string, due: boolean | (() => never), run: () => Record<string, unknown>): Job {
  return {
    due: async () => {
      calls.push(`due:${name}`);
      return typeof due === "function" ? due() : due;
    },
    run: async () => {
      calls.push(`run:${name}`);
      return run();
    },
  };
}

test("the registry runs only due jobs and isolates one job's throw", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const calls: string[] = [];
  const jobs: Partial<Record<JobName, Job>> = {
    import: fake(calls, "import", true, () => {
      throw new ProviderError("IMPORT_HTTP_503", 503, true, null);
    }),
    find: fake(calls, "find", false, () => ({ leads: 1 })),
    expire: fake(calls, "expire", true, () => ({ deleted: 2 })),
  };
  const report = await runJobs(admin, new Date(), Date.now() + 60_000, jobs);
  expect(report).toEqual({ ran: { expire: { deleted: 2 } }, failed: { import: "IMPORT_HTTP_503" }, late: [] });
  expect(calls).toEqual(["due:find", "due:expire", "run:expire", "due:import", "run:import"]); // the import last (M1)
  expect(log.mock.calls).toEqual([["outreach job failed", { job: "import", code: "IMPORT_HTTP_503" }]]); // the code only, never a message
});

test("a due check that throws is that job's failure too, and an unknown error is UNEXPECTED", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const calls: string[] = [];
  const jobs: Partial<Record<JobName, Job>> = {
    import: fake(calls, "import", () => {
      throw new Error("a message that could quote a row");
    }, () => ({})),
    expire: fake(calls, "expire", true, () => ({ deleted: 0 })),
  };
  expect(await runJobs(admin, new Date(), Date.now() + 60_000, jobs)).toEqual({ ran: { expire: { deleted: 0 } }, failed: { import: "UNEXPECTED" }, late: [] });
});

test("once the time budget is used no job starts, and each one left is reported late", async () => {
  const calls: string[] = [];
  const jobs: Partial<Record<JobName, Job>> = { import: fake(calls, "import", true, () => ({})), find: fake(calls, "find", true, () => ({})) };
  expect(await runJobs(admin, new Date(), Date.now() - 1, jobs)).toEqual({ ran: {}, failed: {}, late: ["find", "import"] });
  expect(calls).toEqual([]);
});

test("the registry holds the import, callback, dnc, find, expire, release, health and gates jobs, under the plan's ten names (R6a-6 adds callback and dnc, R6a-5 find and expire, R6c-3 release, R6c-4 health and gates)", () => {
  expect(JOB_NAMES).toEqual(["import", "find", "expire", "callback", "dnc", "release", "health", "gates", "poll", "grading"]);
  expect(Object.keys(JOBS)).toEqual(["import", "callback", "dnc", "expire", "find", "release", "health", "gates"]); // expire before find (fix round 1, m7): find may use 150 s
});

// Task R6c-4: health every 6 hours, from :45 to :59 of 2, 8, 14 and 20 o'clock in New York (the 8:45 run sets cap_today before the 9:00 window);
// gates daily from 7:00 to 7:14 in New York
test("health is due from :45 to :59 every 6 hours in New York, gates from 7:00 to 7:14", async () => {
  for (const at of ["2026-10-27T12:45:00Z", "2026-10-27T12:59:59Z", "2026-10-27T18:50:00Z", "2026-10-28T00:45:00Z", "2026-10-27T06:45:00Z", "2026-11-03T13:45:00Z"]) {
    expect(await JOBS.health!.due(new Date(at), admin), at).toBe(true); // Nov 3 is EST: 13:45Z is 8:45
  }
  for (const at of ["2026-10-27T12:44:59Z", "2026-10-27T13:00:00Z", "2026-10-27T13:45:00Z", "2026-11-03T12:45:00Z"]) expect(await JOBS.health!.due(new Date(at), admin), at).toBe(false);
  for (const at of ["2026-10-27T11:00:00Z", "2026-10-27T11:14:59Z"]) expect(await JOBS.gates!.due(new Date(at), admin), at).toBe(true);
  for (const at of ["2026-10-27T10:59:59Z", "2026-10-27T11:15:00Z", "2026-10-27T23:00:00Z"]) expect(await JOBS.gates!.due(new Date(at), admin), at).toBe(false);
});

// Task R6c-3: the release is due every 15 minutes from 9:00 to 17:00 on weekdays in New York (the window's first zone); it asks
// outbound_release, which releases up to each day's room, so a later run that day releases only what was approved since
test("release is due every 15 minutes inside the weekday window, and asks the database to release", async () => {
  for (const at of ["2026-10-27T13:00:00Z", "2026-10-27T13:15:00Z", "2026-10-27T20:45:00Z"]) expect(await JOBS.release!.due(new Date(at), admin), at).toBe(true);
  for (const at of ["2026-10-27T13:07:00Z", "2026-10-27T12:45:00Z", "2026-10-27T21:00:00Z", "2026-10-31T15:00:00Z"]) expect(await JOBS.release!.due(new Date(at), admin), at).toBe(false);
  const db = database((name) => (name === "outbound_release" ? 3 : null));
  expect(await JOBS.release!.run(db.admin, new Date("2026-10-27T13:00:00Z"), Date.now() + 60_000)).toEqual({ released: 3 });
  expect(db.calls).toEqual(["outbound_release"]);
});

// Task R6a-5: find is due every minute (findDay sets each run's pull once a weekday from 05:00 in the run's zone). Fix round 1 (EN448, m7):
// expire is due every minute from 03:15 to 04:14 UTC (outbound_expire is idempotent), so a late or missed minute never skips a day.
test("find is due every minute, expire from 03:15 to 04:14 UTC", async () => {
  expect(await JOBS.find!.due(new Date("2026-10-25T08:07:00Z"), admin)).toBe(true);
  for (const at of ["2026-10-26T03:15:00Z", "2026-10-26T03:16:00Z", "2026-10-26T03:59:00Z", "2026-10-26T04:14:59Z"]) expect(await JOBS.expire!.due(new Date(at), admin), at).toBe(true);
  for (const at of ["2026-10-26T03:14:59Z", "2026-10-26T04:15:00Z", "2026-10-26T15:15:00Z"]) expect(await JOBS.expire!.due(new Date(at), admin), at).toBe(false);
});

// EN430: the worker route's cold start and the other jobs never pay for DuckDB's native module; only the import loads it, when it runs.
test("DuckDB is loaded only inside the import, never at a module's top level", () => {
  const files = globSync("src/**/*.{ts,tsx}").map((f) => f.replaceAll("\\", "/"));
  const statics = files.filter((f) => /^\s*(import|export)\s+(?!type\b)[^;]*from\s+["']@duckdb\//m.test(readFileSync(f, "utf8")));
  expect(statics).toEqual([]);
  const dynamic = files.filter((f) => /\bimport\(\s*["']@duckdb\/node-api["']\s*\)/.test(readFileSync(f, "utf8")));
  expect(dynamic).toEqual(["src/lib/outreach/sources/overture.ts"]);
  expect(readFileSync("next.config.ts", "utf8")).toMatch(/serverExternalPackages: \["@duckdb\/node-api"\]/);
});

// Fix round 1, M1: the import can use the whole budget, so it runs after every other job, wherever the registry lists it.
test("import runs last, after the jobs registered after it", async () => {
  const calls: string[] = [];
  const jobs: Partial<Record<JobName, Job>> = {
    import: fake(calls, "import", true, () => ({})),
    find: fake(calls, "find", true, () => ({})),
    poll: fake(calls, "poll", true, () => ({})),
  };
  await runJobs(admin, new Date(), Date.now() + 60_000, jobs);
  expect(calls).toEqual(["due:find", "run:find", "due:poll", "run:poll", "due:import", "run:import"]);
});

// A database stand-in that answers each definer by name and records the calls (the import's own rpc names, migration outbound_imports).
function database(answer: (name: string) => unknown) {
  const calls: string[] = [];
  const admin = {
    rpc: async (name: string) => {
      calls.push(name);
      return { data: await answer(name), error: null };
    },
  } as unknown as Admin;
  return { calls, admin };
}

// M8c: one import per process: while one runs, the import is not due and a second run does nothing, so two never scan at once
test("one import per process: a second run while one runs does nothing", async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const db = database(async (name) => {
    if (name === "import_due") return { chunks: true, licences: false, overture: false };
    if (name === "import_run_take") return "lease-1";
    if (name === "import_chunk_claim") {
      await held;
      return [];
    }
    return null;
  });
  const first = importJob.run(db.admin, new Date(), Date.now() + 120_000);
  await vi.waitFor(() => expect(db.calls).toContain("import_chunk_claim"));
  expect(await importJob.due(new Date(), db.admin)).toBe(false);
  expect(await importJob.run(db.admin, new Date(), Date.now() + 120_000)).toEqual({ skipped: "busy" });
  release();
  await first;
  expect(db.calls.filter((c) => c === "import_run_take")).toHaveLength(1);
  expect(db.calls.at(-1)).toBe("import_run_release"); // the lease is let go at the end
  expect(await importJob.due(new Date(), db.admin)).toBe(true); // and the import is due again once it ended
});

// M4: one import anywhere: without the database's import lease (another instance runs one) the run does nothing
test("without the import lease the run touches nothing", async () => {
  const db = database((name) => (name === "import_due" ? { chunks: true, licences: true, overture: true } : null));
  expect(await importJob.run(db.admin, new Date(), Date.now() + 120_000)).toEqual({ skipped: "another import runs" });
  expect(db.calls).toEqual(["import_run_take"]);
});

// M8c: no chunk is claimed in a run's last 30 s
test("no chunk is claimed in the run's last 30 seconds", async () => {
  const db = database(() => []);
  await runChunks(db.admin, Date.now() + 29_000, ["overture"]);
  expect(db.calls).toEqual([]);
  await runChunks(db.admin, Date.now() + 31_000, ["overture"]);
  expect(db.calls).toEqual(["import_chunk_claim"]);
});

// Task R6a-5: the find job works each running run through scopedDb for its client; one run's failure is its own (logged with its code).
test("the find job works each running run, and one run's failure is its own", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const rpc = vi.fn(async () => ({ data: [{ client_id: 1, run_id: 11 }, { client_id: 2, run_id: 22 }], error: null }));
  const from = vi.fn(() => ({}));
  pipeline.findDay.mockImplementation(async (_db: unknown, runId: number) => {
    if (runId === 11) throw new ProviderError("READER_TIMEOUT", null, true, null);
    return { pulled: 3, finished: 1, didntMakeIt: {}, gate: "ok" };
  });
  const now = new Date("2026-10-26T14:00:00Z");
  expect(await JOBS.find!.run({ rpc, from } as unknown as Admin, now, Date.now() + 60_000)).toEqual({ runs: 1, pulled: 3, finished: 1, failed: 1 });
  expect(rpc).toHaveBeenCalledWith("outbound_find_runs");
  expect(pipeline.findDay.mock.calls.map((c) => [c[1], c[2]])).toEqual([[11, now], [22, now]]);
  expect(log.mock.calls).toEqual([["find run failed", { runId: 11, code: "READER_TIMEOUT" }]]);
});

// Task R6a-7 (EN428 C3): step 10. Each lead that reaches Ready gets its CRM contact (outbound_lead_contact), then its first email
// (draftOutreachForLead, step 1), through the hook the find job hands findDay; the kick after Start works one run the same way.
test("the find job hands findDay the first-email hook: the lead's contact, then its step-1 draft", async () => {
  const calls: string[] = [];
  const rpc = vi.fn(async (name: string, args?: Record<string, unknown>) => {
    calls.push(`${name}:${JSON.stringify(args ?? {})}`);
    return name === "outbound_find_runs" ? { data: [{ client_id: 1, run_id: 11 }], error: null } : { data: 501, error: null };
  });
  const hooks: unknown[] = [];
  pipeline.findDay.mockReset().mockImplementation(async (_db: unknown, _run: number, _now: Date, given: unknown) => {
    hooks.push(given);
    return { pulled: 0, finished: 0, didntMakeIt: {}, gate: "ok" };
  });
  writer.draftOutreachForLead.mockReset().mockImplementation(async (_db: unknown, leadId: number, step: number) => {
    calls.push(`draft:${leadId}:${step}`);
    return { checkId: 9 };
  });
  await JOBS.find!.run({ rpc, from: vi.fn() } as unknown as Admin, new Date(), Date.now() + 60_000);
  const { draftFirstEmail } = hooks[0] as { draftFirstEmail?: (db: unknown, leadId: number) => Promise<void> };
  expect(draftFirstEmail).toBeTypeOf("function");
  const db = pipeline.findDay.mock.calls[0]![0];
  await draftFirstEmail!(db, 7);
  expect(calls.slice(1)).toEqual(['outbound_lead_contact:{"p_lead_id":7,"p_client_id":1}', "draft:7:1"]);
  expect(writer.draftOutreachForLead.mock.calls[0]![0]).toBe(db);
});

test("a lead whose contact cannot be made gets no draft (the pipeline logs the code; the lead stays in Ready)", async () => {
  const rpc = vi.fn(async (name: string) => (name === "outbound_find_runs" ? { data: [{ client_id: 1, run_id: 11 }], error: null } : { data: null, error: { code: "22023" } }));
  const hooks: unknown[] = [];
  pipeline.findDay.mockReset().mockImplementation(async (_db: unknown, _run: number, _now: Date, given: unknown) => {
    hooks.push(given);
    return { pulled: 0, finished: 0, didntMakeIt: {}, gate: "ok" };
  });
  writer.draftOutreachForLead.mockReset();
  await JOBS.find!.run({ rpc, from: vi.fn() } as unknown as Admin, new Date(), Date.now() + 60_000);
  const { draftFirstEmail } = hooks[0] as { draftFirstEmail: (db: unknown, leadId: number) => Promise<void> };
  await expect(draftFirstEmail(pipeline.findDay.mock.calls[0]![0], 7)).rejects.toMatchObject({ code: "22023" });
  expect(writer.draftOutreachForLead).not.toHaveBeenCalled();
});

// Fix round 1 (EN462, review R5): an address already a contact drops the lead as in_crm (outbound_lead_contact answers null): no draft,
// and the hook tells findDay so, for its counts
test("a lead whose address is already a contact gets no draft: the hook answers in_crm", async () => {
  const rpc = vi.fn(async (name: string) => (name === "outbound_find_runs" ? { data: [{ client_id: 1, run_id: 11 }], error: null } : { data: null, error: null }));
  const hooks: unknown[] = [];
  pipeline.findDay.mockReset().mockImplementation(async (_db: unknown, _run: number, _now: Date, given: unknown) => {
    hooks.push(given);
    return { pulled: 0, finished: 0, didntMakeIt: {}, gate: "ok" };
  });
  writer.draftOutreachForLead.mockReset();
  await JOBS.find!.run({ rpc, from: vi.fn() } as unknown as Admin, new Date(), Date.now() + 60_000);
  const { draftFirstEmail } = hooks[0] as { draftFirstEmail: (db: unknown, leadId: number) => Promise<unknown> };
  expect(await draftFirstEmail(pipeline.findDay.mock.calls[0]![0], 7)).toBe("in_crm");
  expect(writer.draftOutreachForLead).not.toHaveBeenCalled();
});

test("the kick after Start works that one run, with the same hook and the deadline it was given", async () => {
  const rpc = vi.fn(async () => ({ data: 501, error: null }));
  pipeline.findDay.mockReset().mockResolvedValue({ pulled: 2, finished: 1, didntMakeIt: {}, gate: "ok" });
  const now = new Date("2026-10-27T13:00:00Z");
  const deadline = Date.now() + 30_000;
  const db = { rpc, from: vi.fn() } as unknown as Parameters<typeof findRun>[0];
  expect(await findRun(db, 44, now, deadline)).toMatchObject({ pulled: 2, finished: 1 });
  const [given, runId, at, hooks] = pipeline.findDay.mock.calls[0]!;
  expect(given).toBe(db);
  expect([runId, at]).toEqual([44, now]);
  expect(hooks).toMatchObject({ deadline });
  expect((hooks as { draftFirstEmail?: unknown }).draftFirstEmail).toBeTypeOf("function");
// Task R6c-4: the gates job judges gate 1 only from 200 sends and gate 2 only from 1,000 with every cohort lead matured; it never writes a
// decided gate again, and it writes gate 2's counts (the cohort, ready, still waiting, positive, booked)
test("the gates job: gate 1 from 200 sends, gate 2 from 1,000 with the cohort matured; decided gates left alone", async () => {
  const applied: { domain: number; gate: number; result: string; counts: Record<string, unknown> }[] = [];
  const old = "2026-09-01T14:00:00Z";
  const reads = [
    { client_id: 1, domain_id: 10, zone: "America/New_York", sends: 150, decided: [], checked_at: null, cohort: [],
      gate1: { sends: 150, bounces: { paid: 11 }, spam_replies: 0, spam_rate: null, major_seed_spam: 0 } },
    { client_id: 1, domain_id: 11, zone: "America/New_York", sends: 1200, decided: [1], checked_at: null,
      gate1: { sends: 200, bounces: {}, spam_replies: 0, spam_rate: null, major_seed_spam: 0 },
      cohort: [{ contact_id: 1, last_at: old, positive: true, booked: true }, { contact_id: 2, last_at: old, positive: true, booked: false }] },
    { client_id: 1, domain_id: 12, zone: "America/New_York", sends: 1000, decided: [1], checked_at: null,
      gate1: { sends: 200, bounces: {}, spam_replies: 0, spam_rate: null, major_seed_spam: 0 },
      cohort: [{ contact_id: 3, last_at: old, positive: true, booked: true }, { contact_id: 4, last_at: null, positive: true, booked: false }] },
    { client_id: 1, domain_id: 13, zone: "America/New_York", sends: 999, decided: [1], checked_at: null,
      gate1: { sends: 200, bounces: {}, spam_replies: 0, spam_rate: null, major_seed_spam: 0 },
      cohort: [{ contact_id: 5, last_at: old, positive: true, booked: true }, { contact_id: 6, last_at: old, positive: true, booked: false }] },
    { client_id: 1, domain_id: 14, zone: "America/New_York", sends: 300, decided: [1, 2], checked_at: null, cohort: [], gate1: { sends: 200, bounces: {} } },
    { client_id: 1, domain_id: 15, zone: "America/New_York", sends: 300, decided: [2], checked_at: null, cohort: [],
      gate1: { sends: 200, bounces: {}, spam_replies: 0, spam_rate: null, major_seed_spam: 0 } },
  ];
  const admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "outreach_gates_read") return { data: reads, error: null };
      if (name === "outreach_gate_apply") applied.push({ domain: args.p_domain_id as number, gate: args.p_gate as number, result: args.p_result as string, counts: args.p_counts as Record<string, unknown> });
      return { data: null, error: null };
    },
  } as unknown as Admin;
  await JOBS.gates!.run(admin, new Date("2026-10-27T11:05:00Z"), Date.now() + 60_000);
  expect(applied.map((a) => `${a.domain}:${a.gate}:${a.result}`)).toEqual(["10:1:pending", "10:2:pending", "11:2:pass", "12:2:pending", "13:2:pending", "15:1:pass"]);
  expect(applied.find((a) => a.domain === 12 && a.gate === 2)!.counts).toMatchObject({ sends: 1000, cohort: 2, ready: 1, waiting: 1, positive: 2, booked: 1, judged_on: null });
});
