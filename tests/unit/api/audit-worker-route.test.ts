import { afterEach, beforeEach, expect, test, vi } from "vitest";

// POST /api/audit-worker (Audit Task 15; Audit D review M-3): in the 03:00 UTC hour, after the checks, a run removes the listed evidence files
// within 10 s; in any other hour it does not. A failed removal is logged with its code and never fails the run: the answer is the run's own.
const run = vi.hoisted(() => ({ worker: vi.fn(), remove: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({}) }));
vi.mock("@/lib/business-audit/services", () => ({ auditServices: () => ({}) }));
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
