// Task R6a-2 (EN428 C13): the outreach worker is a dispatcher over one job registry; each job its own file and owner. One job's failure is
// its own: the run goes on with the next.
import { readFileSync, globSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { ProviderError } from "@/lib/automation/errors";
import { JOB_NAMES, JOBS, runJobs, type Admin, type Job, type JobName } from "@/lib/outreach/jobs";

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
  expect(calls).toEqual(["due:import", "run:import", "due:find", "due:expire", "run:expire"]);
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
  expect(await runJobs(admin, new Date(), Date.now() - 1, jobs)).toEqual({ ran: {}, failed: {}, late: ["import", "find"] });
  expect(calls).toEqual([]);
});

test("the registry holds the import job, under one of the plan's ten names", () => {
  expect(JOB_NAMES).toEqual(["import", "find", "expire", "callback", "dnc", "release", "health", "gates", "poll", "grading"]);
  expect(Object.keys(JOBS)).toEqual(["import"]);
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
