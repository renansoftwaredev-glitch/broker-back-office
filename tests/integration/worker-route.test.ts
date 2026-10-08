import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { GET, POST } from "@/app/api/worker/route";
import { Fixture } from "./db";

// POST /api/worker: the secret check, and a real run (an export job with nothing to send needs no call to GHL).

const SECRET = "worker-secret-for-tests-0123456789";
let fx: Fixture;

const call = (authorization?: string) =>
  POST(new Request("http://localhost:3000/api/worker", { method: "POST", headers: authorization ? { Authorization: authorization } : {} }));

beforeAll(async () => {
  fx = await Fixture.create();
});
afterAll(async () => {
  await fx.cleanup();
});
beforeEach(async () => {
  await fx.assertQueueIsOurs();
  vi.stubEnv("WORKER_SECRET", SECRET);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fx.resetClients();
});

test("answers 401 without the secret, with a wrong one (any length), or with another scheme, and runs nothing", async () => {
  const client = await fx.client("Guarded");
  const id = await fx.job(client);
  for (const header of [undefined, "", "Bearer", "Bearer ", "Bearer wrong", "Bearer x", `Bearer ${SECRET}x`, `Bearer ${SECRET.slice(1)}`, `Basic ${SECRET}`, SECRET]) {
    const response = await call(header);
    expect(response.status, String(header)).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
  }
  expect((await fx.jobRow(id)).status).toBe("queued");
});

test("answers 200 with { processed } for the right secret, and runs the queued job", async () => {
  expect(await (await call(`Bearer ${SECRET}`)).json()).toEqual({ processed: 0 });

  const client = await fx.client("Runs");
  const id = await fx.job(client);
  const response = await call(`Bearer ${SECRET}`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ processed: 1 });
  expect(await fx.jobRow(id)).toMatchObject({ status: "done", direction: "export" });
});

test("trims the secret of the environment as the cron job trims its Vault copy: a trailing line break does not lock the worker out", async () => {
  for (const configured of [`${SECRET}\n`, `  ${SECRET}\r\n`]) {
    vi.stubEnv("WORKER_SECRET", configured);
    expect((await call(`Bearer ${SECRET}`)).status, JSON.stringify(configured)).toBe(200);
    expect((await call("Bearer wrong")).status).toBe(401);
  }
  vi.stubEnv("WORKER_SECRET", " \n"); // nothing but white space is no secret
  expect((await call("Bearer ")).status).toBe(500);
});

test("says only 'Worker not configured' when the secret is not set, even for a request that sends one", async () => {
  vi.stubEnv("WORKER_SECRET", "");
  const response = await call("Bearer ");
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "Worker not configured" });
  expect((await call("Bearer anything")).status).toBe(500);
});

test("answers GET with 405 and says POST is the method", async () => {
  const response = GET();
  expect(response.status).toBe(405);
  expect(response.headers.get("Allow")).toBe("POST");
});

test("answers 500 without details when the run itself fails", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  const response = await call(`Bearer ${SECRET}`);
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "Worker failed" });
  expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
  log.mockRestore();
});
