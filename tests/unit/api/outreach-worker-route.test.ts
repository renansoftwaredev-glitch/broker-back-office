import { afterEach, beforeEach, expect, test, vi } from "vitest";

// POST /api/outreach-worker (Task R6a-2): pg_cron calls it every minute with the worker secret; it runs the due jobs of the registry within
// its budget and answers their report. The secret is the only thing that guards it (the proxy leaves api/ paths out).
const run = vi.hoisted(() => ({ jobs: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({ marker: "admin" }) }));
vi.mock("@/lib/outreach/jobs", () => ({ runJobs: run.jobs }));
const { GET, POST, maxDuration } = await import("@/app/api/outreach-worker/route");

const SECRET = "outreach-worker-secret-for-unit-tests-0123456789";
const post = (authorization?: string) =>
  POST(new Request("http://localhost/api/outreach-worker", { method: "POST", headers: authorization ? { Authorization: authorization } : {} }));

beforeEach(() => {
  vi.stubEnv("WORKER_SECRET", `${SECRET}\n`); // trimmed, as the cron job trims its Vault copy
  run.jobs.mockReset().mockResolvedValue({ ran: { import: { done: 1 } }, failed: {}, late: [] });
});
afterEach(() => vi.unstubAllEnvs());

test("with the secret it runs the registry within 240 s and answers the report", async () => {
  const before = Date.now();
  const response = await post(`Bearer ${SECRET}`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ran: { import: { done: 1 } }, failed: {}, late: [] });
  const [admin, now, deadline] = run.jobs.mock.calls[0]! as [unknown, Date, number];
  expect(admin).toEqual({ marker: "admin" });
  expect(now).toBeInstanceOf(Date);
  expect(deadline - before).toBeGreaterThanOrEqual(240_000);
  expect(deadline - Date.now()).toBeLessThanOrEqual(240_000);
  expect(maxDuration).toBe(300); // runner A (EN430): the budget, then the batch in flight, inside the function's limit
});

test("without the secret, or with another, nothing runs", async () => {
  expect((await post()).status).toBe(401);
  expect((await post("Bearer not-the-secret")).status).toBe(401);
  vi.stubEnv("WORKER_SECRET", "");
  expect(await (await post(`Bearer ${SECRET}`)).json()).toEqual({ error: "Outreach worker not configured" });
  expect(run.jobs).not.toHaveBeenCalled();
});

test("a failure outside the jobs is a 500 with its code only", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  run.jobs.mockRejectedValue(new Error("boom (database error 57014)"));
  const response = await post(`Bearer ${SECRET}`);
  expect([response.status, await response.json()]).toEqual([500, { error: "Outreach worker failed" }]);
  expect(log.mock.calls).toEqual([["outreach worker failed", { code: "DB_57014" }]]);
});

test("GET is refused", async () => {
  const response = GET();
  expect([response.status, response.headers.get("Allow")]).toEqual([405, "POST"]);
});
