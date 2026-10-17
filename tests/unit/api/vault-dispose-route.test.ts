import { beforeEach, expect, test, vi } from "vitest";

// POST /api/vault/dispose (Task 92-11 fix round 1, N-2): a failure of the removal step after a disposal that worked is logged as its own
// step, and the answer says both (200: the disposal's count, and that the removal failed), never a 500 for the whole run.
const run = vi.hoisted(() => ({ disposeDue: vi.fn(), removeListed: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({}) }));
vi.mock("@/lib/vault/dispose", () => ({ disposeDue: run.disposeDue, removeListed: run.removeListed, DISPOSE_BATCH: 200, RUN_BUDGET_MS: 50_000 }));
const { POST } = await import("@/app/api/vault/dispose/route");

const SECRET = "dispose-secret-for-unit-tests-0123456789";
const post = () => POST(new Request("http://localhost/api/vault/dispose", { method: "POST", headers: { Authorization: `Bearer ${SECRET}` } }));

beforeEach(() => {
  vi.stubEnv("WORKER_SECRET", SECRET);
  run.disposeDue.mockReset().mockResolvedValue({ disposed: 2 });
  run.removeListed.mockReset().mockResolvedValue(5);
});

test("the disposal, then the removal of listed files within the run's 50 s from its start", async () => {
  const started = Date.now();
  const response = await post();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ disposed: 2, removed: 5 });
  const [, limit, deadline] = run.removeListed.mock.calls[0]!;
  expect(limit).toBe(200);
  expect(deadline).toBeGreaterThanOrEqual(started + 50_000);
  expect(deadline).toBeLessThanOrEqual(Date.now() + 50_000);
});

test("a removal failure after a disposal that worked is its own log line, and the answer says both", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  run.removeListed.mockRejectedValue(new Error("vault removals: could not list the files (database error 57014)"));
  const response = await post();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ disposed: 2, removed: null, error: "Removal failed" });
  expect(log.mock.calls).toEqual([["vault removals failed", { code: "DB_57014" }]]);
  log.mockRestore();
});

test("a disposal failure is still a 500, and nothing is removed", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  run.disposeDue.mockRejectedValue(new Error("vault disposal: could not take the lease (database error 08006)"));
  const response = await post();
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "Disposal failed" });
  expect(run.removeListed).not.toHaveBeenCalled();
  expect(log.mock.calls).toEqual([["vault disposal failed", { code: "DB_08006" }]]);
  log.mockRestore();
});
