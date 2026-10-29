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

test("the registry holds the import, callback, dnc, find, expire, release, health, gates and poll jobs, under the plan's names (R6a-6 adds callback and dnc, R6a-5 find and expire, R6c-3 release, R6c-4 health and gates, R6d-1 poll, R6e-1 grading, R6f-1 answers, R6f-2 later)", async () => {
  expect(JOB_NAMES).toEqual(["import", "find", "expire", "callback", "dnc", "release", "health", "gates", "poll", "grading", "answers", "later"]);
  expect(Object.keys(JOBS)).toEqual(["import", "callback", "dnc", "expire", "find", "release", "health", "gates", "poll", "grading", "answers", "later"]); // expire before find (fix round 1, m7): find may use 150 s
  await expect(JOBS.later!.due(new Date(), {} as never)).resolves.toBe(true); // Task R6f-2 (C251): every minute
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
});

// Task R6c-4: the gates job judges gate 1 only from 200 sends and gate 2 only from 1,000 with every cohort lead matured; it never writes a
// decided gate again, and it writes gate 2's counts (the cohort, ready, still waiting, positive, booked)
test("the gates job: gate 1 from 200 sends, gate 2 from 1,000 with the cohort matured; decided gates left alone", async () => {
  const applied: { domain: number; gate: number; round: number; result: string; counts: Record<string, unknown> }[] = [];
  const old = "2026-09-01T14:00:00Z";
  const g2 = (sends: number, round = 1, size = 1000) => ({ gate2_round: round, gate2_size: size, gate2_sends: sends });
  const reads = [
    { client_id: 1, domain_id: 10, zone: "America/New_York", sends: 150, ...g2(150), gate1_round: 1, decided: [], checked_at: null, cohort: [],
      gate1: { sends: 150, last_at: null, bounces: { paid: 11 }, spam_replies: 0, spam_rate: null, major_seed_spam: 0 } },
    { client_id: 1, domain_id: 11, zone: "America/New_York", sends: 1200, ...g2(1200), gate1_round: null, decided: [1], checked_at: null,
      gate1: { sends: 200, bounces: {}, spam_replies: 0, spam_rate: null, major_seed_spam: 0 },
      cohort: [{ contact_id: 1, last_at: old, positive: true, booked: true }, { contact_id: 2, last_at: old, positive: true, booked: false }] },
    { client_id: 1, domain_id: 12, zone: "America/New_York", sends: 1000, ...g2(1000), gate1_round: null, decided: [1], checked_at: null,
      gate1: { sends: 200, bounces: {}, spam_replies: 0, spam_rate: null, major_seed_spam: 0 },
      cohort: [{ contact_id: 3, last_at: old, positive: true, booked: true }, { contact_id: 4, last_at: null, positive: true, booked: false }] },
    { client_id: 1, domain_id: 13, zone: "America/New_York", sends: 999, ...g2(999), gate1_round: null, decided: [1], checked_at: null,
      gate1: { sends: 200, bounces: {}, spam_replies: 0, spam_rate: null, major_seed_spam: 0 },
      cohort: [{ contact_id: 5, last_at: old, positive: true, booked: true }, { contact_id: 6, last_at: old, positive: true, booked: false }] },
    { client_id: 1, domain_id: 14, zone: "America/New_York", sends: 300, ...g2(300), gate1_round: null, decided: [1, 2], checked_at: null, cohort: [], gate1: { sends: 200, bounces: {} } },
    { client_id: 1, domain_id: 15, zone: "America/New_York", sends: 300, ...g2(300), gate1_round: 1, decided: [2], checked_at: null, cohort: [],
      gate1: { sends: 200, last_at: "2026-10-20T15:00:00Z", bounces: {}, spam_replies: 0, spam_rate: null, major_seed_spam: 0 } },
    // Task R6e-1 (C233): an owner chose strength 4 after round 2 failed: round 3 is judged on its 200 sends (the domain has 1,400 in all)
    { client_id: 1, domain_id: 16, zone: "America/New_York", sends: 1400, ...g2(200, 3, 200), gate1_round: null, decided: [1], checked_at: null,
      gate1: { sends: 200, bounces: {}, spam_replies: 0, spam_rate: null, major_seed_spam: 0 },
      cohort: [{ contact_id: 7, last_at: old, positive: true, booked: false }] },
    { client_id: 1, domain_id: 17, zone: "America/New_York", sends: 1400, ...g2(199, 3, 200), gate1_round: null, decided: [1], checked_at: null,
      gate1: { sends: 200, bounces: {}, spam_replies: 0, spam_rate: null, major_seed_spam: 0 },
      cohort: [{ contact_id: 8, last_at: old, positive: true, booked: true }] },
  ];
  const admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "outreach_gates_read") return { data: reads, error: null };
      if (name === "outreach_gate_apply") {
        applied.push({ domain: args.p_domain_id as number, gate: args.p_gate as number, round: args.p_round as number, result: args.p_result as string, counts: args.p_counts as Record<string, unknown> });
      }
      return { data: null, error: null };
    },
  } as unknown as Admin;
  await JOBS.gates!.run(admin, new Date("2026-10-27T11:05:00Z"), Date.now() + 60_000);
  expect(applied.map((a) => `${a.domain}:${a.gate}:${a.round}:${a.result}`)).toEqual(
    ["10:1:1:pending", "10:2:1:pending", "11:2:1:pass", "12:2:1:pending", "13:2:1:pending", "15:1:1:pass", "16:2:3:fail", "17:2:3:pending"]);
  expect(applied.find((a) => a.domain === 12 && a.gate === 2)!.counts).toMatchObject({ sends: 1000, size: 1000, cohort: 2, ready: 1, waiting: 1, positive: 2, booked: 1, judged_on: null });
  expect(applied.find((a) => a.domain === 16)!.counts).toMatchObject({ sends: 200, size: 200 }); // the round's own sends, of its 200
});

// ---------------------------------------------------------------- fix round 1 (Ruling EN463)

// Q5 and D3: gate 1 waits 2 business days after its round's 200th send, then judges that round; after a failure the read gives round 2
test("the gates job judges gate 1's round 2 business days after its 200th send", async () => {
  const applied: string[] = [];
  const gate1 = (lastAt: string) => ({ sends: 200, last_at: lastAt, bounces: { paid: 12 }, spam_replies: 0, spam_rate: null, major_seed_spam: 0 });
  const reads = [
    { client_id: 1, domain_id: 20, zone: "America/New_York", sends: 200, gate1_round: 1, decided: [], checked_at: null, cohort: [], gate1: gate1("2026-10-26T15:00:00Z") },
    { client_id: 1, domain_id: 21, zone: "America/New_York", sends: 420, gate1_round: 2, decided: [], checked_at: null, cohort: [], gate1: gate1("2026-10-22T15:00:00Z") },
  ];
  const admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "outreach_gates_read") return { data: reads, error: null };
      if (name === "outreach_gate_apply" && args.p_gate === 1) applied.push(`${args.p_domain_id}:${args.p_round}:${args.p_result}:${(args.p_counts as { judged_on: string }).judged_on}`);
      return { data: null, error: null };
    },
  } as unknown as Admin;
  await JOBS.gates!.run(admin, new Date("2026-10-27T11:05:00Z"), Date.now() + 60_000);
  expect(applied).toEqual(["20:1:pending:2026-10-28T15:00:00.000Z", "21:2:fail:2026-10-26T15:00:00.000Z"]);
});

type Call = { name: string; args: Record<string, unknown> };
function healthAdmin(over: Record<string, (args: Record<string, unknown>) => { data: unknown; error: { code: string } | null }> = {}) {
  const calls: Call[] = [];
  const read = [
    { client_id: 1, mailbox_id: 100, domain_id: 10, domain: "a.example", connected_at: "2026-08-01T14:00:00Z", readable: true, paused: false, paused_kind: null, ramp_cap: 25,
      ramp_at: "2026-09-01T14:00:00Z", slowed_until: null, slowed_reason: null, health_checked_at: null, gate_failed: false, seed_required: false, read_at: "2026-10-27T12:45:00Z",
      signals: { sends: 100, bounces: 0, stops: 0, spam_replies: 0, sends150: 100, replies150: 3, seed: null, spam_rate: null, google_warning: false, dns_failing: false } },
    { client_id: 1, mailbox_id: 200, domain_id: 20, domain: "b.example", connected_at: "2026-08-01T14:00:00Z", readable: true, paused: false, paused_kind: null, ramp_cap: 25,
      ramp_at: "2026-09-01T14:00:00Z", slowed_until: null, slowed_reason: null, health_checked_at: null, gate_failed: false, seed_required: false, read_at: "2026-10-27T12:45:00Z",
      signals: { sends: 100, bounces: 6, stops: 0, spam_replies: 0, sends150: 100, replies150: 3, seed: null, spam_rate: null, google_warning: false, dns_failing: false } },
  ];
  const answers: Record<string, (args: Record<string, unknown>) => { data: unknown; error: { code: string } | null }> = {
    outbound_held_end: () => ({ data: 0, error: null }),
    outreach_source_stops_apply: () => ({ data: 1, error: null }),
    outreach_health_read: () => ({ data: read, error: null }),
    sender_domain_checked: () => ({ data: null, error: null }),
    sender_domain_links_checked: () => ({ data: null, error: null }),
    sender_health_apply: () => ({ data: true, error: null }),
    outreach_warning_fallback: () => ({ data: false, error: null }),
    ...over,
  };
  const admin = { rpc: async (name: string, args: Record<string, unknown>) => (calls.push({ name, args }), (answers[name] ?? (() => ({ data: null, error: null })))(args)) };
  return { admin: admin as unknown as Admin, calls };
}
const dnsChecks = vi.hoisted(() => ({ checkDomainRecords: vi.fn(async () => ({ mx: true, spf: true, dkim: true, dmarc: "none" })), checkLinkAlias: vi.fn(async () => true) }));
vi.mock("@/lib/outreach/dns-check", () => dnsChecks);

test("D9: one domain's failed save is logged and the run goes on to the other domains and every mailbox write", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { checkHealth } = await import("@/lib/outreach/jobs/health");
  const { admin, calls } = healthAdmin({ sender_domain_checked: (a) => ({ data: null, error: a.p_domain_id === 10 ? { code: "23503" } : null }) });
  const report = await checkHealth(admin, new Date("2026-10-27T12:45:00Z"));
  expect(report).toMatchObject({ domains: 1, checked: 2, paused: 1, failed: 1 });
  expect(calls.filter((c) => c.name === "sender_health_apply").map((c) => c.args.p_mailbox_id)).toEqual([100, 200]);
  expect(log.mock.calls).toContainEqual(["domain check failed", { code: "DB_23503", clientId: 1, domainId: 10 }]);
});

test("D10: each write carries its read's time, and one the database skips (a newer Resume) is not counted", async () => {
  const { checkHealth } = await import("@/lib/outreach/jobs/health");
  const { admin, calls } = healthAdmin({ sender_health_apply: (a) => ({ data: a.p_mailbox_id !== 200, error: null }) });
  const report = await checkHealth(admin, new Date("2026-10-27T12:45:00Z"));
  expect(calls.filter((c) => c.name === "sender_health_apply").map((c) => (c.args.p_health as { read_at: string }).read_at)).toEqual(["2026-10-27T12:45:00Z", "2026-10-27T12:45:00Z"]);
  expect(report).toMatchObject({ checked: 1, paused: 0 });
});

// fix round 2 (EN465 N1): the job only stops; it never re-checks or lifts a stop (an owner or admin lifts it on Sending today)
test("D3, N1: the standing source rule runs each health run, and nothing in the job lifts a stop", async () => {
  const { checkHealth } = await import("@/lib/outreach/jobs/health");
  const { admin, calls } = healthAdmin();
  const report = await checkHealth(admin, new Date("2026-10-27T12:45:00Z"));
  expect(calls.find((c) => c.name === "outreach_source_stops_apply")!.args).toEqual({ p_at: "2026-10-27T12:45:00.000Z" });
  expect(calls.map((c) => c.name).filter((n) => /recheck|lift/.test(n))).toEqual([]);
  expect(report).toMatchObject({ sourcesStopped: 1 });
  expect(report).not.toHaveProperty("rechecked");
});

test("D8: each account's Google-warning fallback runs every health run, through its own scope", async () => {
  const { checkHealth } = await import("@/lib/outreach/jobs/health");
  const { admin, calls } = healthAdmin({ outreach_warning_fallback: () => ({ data: true, error: null }) });
  expect(await checkHealth(admin, new Date("2026-10-27T12:45:00Z"))).toMatchObject({ lowered: 1 });
  expect(calls.filter((c) => c.name === "outreach_warning_fallback").map((c) => c.args)).toEqual([{ p_client_id: 1 }]);
});
