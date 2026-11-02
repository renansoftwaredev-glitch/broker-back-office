import { afterEach, beforeEach, expect, test, vi } from "vitest";

// POST /api/audit-worker (Audit Task 15; Audit D review M-3): in the 03:00 UTC hour, after the checks, a run removes the listed evidence files
// within 10 s; in any other hour it does not. A failed removal is logged with its code and never fails the run: the answer is the run's own.
// Task RXc-1: then the receptionist's pages due a new read, until 105 s after the run started, when at least 15 s are left; a failed refresh
// is logged with its code and never fails the run either.
const run = vi.hoisted(() => ({ worker: vi.fn(), remove: vi.fn(), refresh: vi.fn(), reader: {}, readerOptions: [] as unknown[] }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({}) }));
vi.mock("@/lib/business-audit/services", () => ({ auditServices: () => ({}), siteReader: (options: unknown) => (run.readerOptions.push(options), run.reader) }));
vi.mock("@/lib/receptionist/knowledge-refresh", () => ({ refreshKnowledge: run.refresh }));
vi.mock("@/lib/business-audit/server", async (actual) => ({
  ...(await actual<typeof import("@/lib/business-audit/server")>()), // the real retentionHour
  runAuditWorker: run.worker,
  removeListedEvidence: run.remove,
}));
const { POST } = await import("@/app/api/audit-worker/route");

const SECRET = "audit-worker-secret-for-unit-tests-0123456789";
const post = () => POST(new Request("http://localhost/api/audit-worker", { method: "POST", headers: { Authorization: `Bearer ${SECRET}` } }));

beforeEach(() => {
  vi.stubEnv("WORKER_SECRET", SECRET);
  run.worker.mockReset().mockResolvedValue({ claimed: 2, saved: 2 });
  run.remove.mockReset().mockResolvedValue(3);
  run.refresh.mockReset().mockResolvedValue({ read: 1, failed: 0 });
  run.readerOptions.length = 0;
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test("in the 03:00 UTC hour the run removes the listed files after the checks, within 10 s", async () => {
  vi.setSystemTime(new Date("2026-10-25T03:42:00Z"));
  const response = await post();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ claimed: 2, saved: 2 });
  expect(run.remove).toHaveBeenCalledTimes(1);
  expect(run.worker.mock.invocationCallOrder[0]).toBeLessThan(run.remove.mock.invocationCallOrder[0]!);
  expect(run.remove.mock.calls[0]![0]).toMatchObject({ deadline: Date.parse("2026-10-25T03:42:10Z") });
});

test("in any other hour no file is removed", async () => {
  for (const at of ["2026-10-25T04:00:00Z", "2026-10-25T02:59:59Z", "2026-10-25T15:03:00Z"]) {
    vi.setSystemTime(new Date(at));
    expect((await post()).status, at).toBe(200);
  }
  expect(run.remove).not.toHaveBeenCalled();
});

test("a failed removal is logged with its code and the run still answers 200 with its result", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.setSystemTime(new Date("2026-10-25T03:00:00Z"));
  run.remove.mockRejectedValue(new Error("audit removals: could not list the files (database error 57014)"));
  const response = await post();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ claimed: 2, saved: 2 });
  expect(log.mock.calls).toEqual([["audit evidence removal failed", { code: "DB_57014" }]]);
  log.mockRestore();
});

test("the receptionist's pages due a new read come after the checks and the removal, with the site reader, until 105 s after the start", async () => {
  vi.setSystemTime(new Date("2026-10-25T03:42:00Z"));
  const response = await post();
  expect(await response.json()).toEqual({ claimed: 2, saved: 2 }); // the answer stays the audit run's own
  expect(run.refresh).toHaveBeenCalledTimes(1);
  expect(run.refresh.mock.calls[0]![0]).toEqual({ admin: {}, reader: run.reader, notAfter: Date.parse("2026-10-25T03:43:45Z") });
  expect(run.readerOptions).toEqual([{ maxCrawlDelayMs: 30_000 }]); // fix round 1 (I2): a site's Crawl-delay waited for at most 30 s [A]
  expect(run.remove.mock.invocationCallOrder[0]).toBeLessThan(run.refresh.mock.invocationCallOrder[0]!);
});

test("no refresh when fewer than 15 s are left before 105 s; one at exactly 15 s", async () => {
  vi.setSystemTime(new Date("2026-10-25T15:00:00Z"));
  run.worker.mockImplementation(async () => {
    vi.setSystemTime(new Date("2026-10-25T15:01:30.001Z")); // the checks took 90.001 s
    return { claimed: 1, saved: 1 };
  });
  expect((await post()).status).toBe(200);
  expect(run.refresh).not.toHaveBeenCalled();
  vi.setSystemTime(new Date("2026-10-25T15:00:00Z"));
  run.worker.mockImplementation(async () => {
    vi.setSystemTime(new Date("2026-10-25T15:01:30Z"));
    return { claimed: 1, saved: 1 };
  });
  await post();
  expect(run.refresh).toHaveBeenCalledTimes(1);
});

test("a failed refresh is logged with its code and the run still answers 200 with its result", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.setSystemTime(new Date("2026-10-25T15:00:00Z"));
  run.refresh.mockRejectedValue(new Error("Could not claim the knowledge pages due (database error 57014)"));
  const response = await post();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ claimed: 2, saved: 2 });
  expect(log.mock.calls).toEqual([["knowledge refresh failed", { code: "DB_57014" }]]);
  log.mockRestore();
});
