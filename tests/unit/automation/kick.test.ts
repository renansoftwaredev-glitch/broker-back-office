import { afterEach, beforeEach, expect, test, vi } from "vitest";

// kickEngine (Task 10, first called by Task 11's webhook route): a short tick after the response. It must never throw into the route,
// never hold the answer back, and log a code only.

const after = vi.fn();
const runEngine = vi.fn();
const createAdminSupabase = vi.fn(() => ({ admin: true }));

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (callback: () => unknown) => after(callback) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => createAdminSupabase() }));
vi.mock("@/lib/automation/providers", () => ({ liveProviders: () => ({}) }));
vi.mock("@/lib/automation/run", () => ({ KICK_BUDGET_MS: 8_000, runEngine: (deps: unknown) => runEngine(deps) }));

const { kickEngine } = await import("@/lib/automation/kick");

const SECRET = "sb_secret_do_not_log_0123456789";
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  after.mockReset();
  runEngine.mockReset();
  createAdminSupabase.mockReset().mockReturnValue({ admin: true });
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => log.mockRestore());

// The callback after() was given, run as Next.js runs it once the response has gone.
const afterCallback = () => after.mock.calls[0]?.[0] as () => Promise<void>;

test("it schedules one tick after the response and runs nothing before it", () => {
  runEngine.mockReturnValue(new Promise(() => {})); // a tick that never ends
  expect(kickEngine()).toBeUndefined(); // returns at once: the route's 200 does not wait for the tick
  expect(after).toHaveBeenCalledTimes(1);
  expect(runEngine).not.toHaveBeenCalled();
  void afterCallback()();
  expect(runEngine).toHaveBeenCalledWith({ admin: { admin: true }, providers: {}, budgetMs: 8_000 });
});

test("a failed tick is logged by code only and never rejects", async () => {
  runEngine.mockRejectedValue(new Error(`connect failed with key ${SECRET} for +12125550123`));
  kickEngine();
  await expect(afterCallback()()).resolves.toBeUndefined();
  expect(log).toHaveBeenCalledWith("engine kick failed", { code: "UNEXPECTED" });
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/sb_secret|\+1212/);
});

test("a database failure is logged with its code", async () => {
  runEngine.mockRejectedValue(new Error("Could not claim runs (database error 57014)"));
  kickEngine();
  await afterCallback()();
  expect(log).toHaveBeenCalledWith("engine kick failed", { code: "DB_57014" });
});

test("a missing service-role key is caught inside the callback too", async () => {
  createAdminSupabase.mockImplementation(() => {
    throw new Error(`Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY ${SECRET}`);
  });
  kickEngine();
  await expect(afterCallback()()).resolves.toBeUndefined();
  expect(log).toHaveBeenCalledWith("engine kick failed", { code: "UNEXPECTED" });
  expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
});

test("if after() itself refuses, kickEngine still returns normally and logs a code", () => {
  after.mockImplementation(() => {
    throw new Error("`after` was called outside a request scope");
  });
  expect(() => kickEngine()).not.toThrow();
  expect(log).toHaveBeenCalledWith("engine kick failed", { code: "UNEXPECTED" });
});
