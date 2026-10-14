import { afterEach, beforeEach, expect, test, vi } from "vitest";

// The signed-in user's client (row-level security applies) and the service role's client are two different fakes,
// so each test can say which one did a thing.
const mocks = vi.hoisted(() => ({ getLocation: vi.fn(), createGhlClient: vi.fn() }));

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/supabase/admin", async () => {
  const { adminFake } = await import("./ghl-admin-fake");
  return { createAdminSupabase: () => adminFake.client() };
});
vi.mock("@/lib/ghl/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ghl/client")>()),
  createGhlClient: mocks.createGhlClient,
}));

import { cancelSyncJob, saveGhlConnection, startSyncJob } from "@/lib/actions/ghl";
import { GhlAuthError, GhlRateLimitError, GhlRequestError } from "@/lib/ghl/types";
import { adminFake } from "./ghl-admin-fake";
import { fake } from "./fake-supabase";

const TOKEN = "pit-secret-token-123";
const connect = (overrides: Partial<{ locationId: string; token: string }> = {}) =>
  saveGhlConnection(7, { locationId: "loc123", token: TOKEN, ...overrides });

beforeEach(() => {
  fake.reset();
  adminFake.reset();
  mocks.getLocation.mockReset().mockResolvedValue({ id: "loc123", name: "Acme HVAC" });
  mocks.createGhlClient.mockReset().mockReturnValue({ getLocation: mocks.getLocation });
  fake.ok("clients.select", { agency_id: 3 });
  fake.ok("agency_members.select", { role: "admin" });
  adminFake.ok("rpc.ghl_connection_save", null);
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- saveGhlConnection

test("saves the connection: checks the caller's access, checks the token with GoHighLevel, then saves token and connection in one call", async () => {
  const result = await connect();
  expect(result).toEqual({ ok: true, data: { locationName: "Acme HVAC" } });

  // the caller's own client (row-level security) is used for the owner/admin check, and for nothing else
  expect(fake.calls.map((c) => c.key)).toEqual(["clients.select", "agency_members.select"]);
  expect(fake.one("clients.select").filters).toContainEqual(["eq", "id", 7]);
  expect(fake.one("agency_members.select").filters).toEqual(expect.arrayContaining([["eq", "agency_id", 3], ["eq", "user_id", "user-1"]]));

  // GHL is asked with the token and location from the form; the base URL is the client's own default (GHL_BASE_URL)
  expect(mocks.createGhlClient).toHaveBeenCalledWith({ token: TOKEN, locationId: "loc123" });
  // the service role makes one call, which writes the Vault secret and the connection row in one transaction
  expect(adminFake.calls.map((c) => c.key)).toEqual(["rpc.ghl_connection_save"]);
  expect(adminFake.one("rpc.ghl_connection_save").payload).toEqual({ p_client_id: 7, p_location_id: "loc123", p_token: TOKEN, p_actor: "user-1" });
});

test("saveGhlConnection passes p_actor = session user", async () => {
  fake.user = { id: "owner-9" };
  await connect();
  expect(adminFake.one("rpc.ghl_connection_save").payload).toMatchObject({ p_actor: "owner-9" });
});

test("saveGhlConnection refuses staff before calling GoHighLevel", async () => {
  fake.ok("agency_members.select", { role: "staff" });
  expect(await connect()).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(mocks.createGhlClient).not.toHaveBeenCalled();
  expect(adminFake.calls).toHaveLength(0);
});

test("the token is stored in Vault only: not in the connection row, the result or the logs", async () => {
  const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
  const result = await connect();
  expect(JSON.stringify(result)).not.toContain(TOKEN);
  expect(JSON.stringify(fake.calls)).not.toContain(TOKEN); // the member's client never sees it
  for (const spy of logs) expect(spy).not.toHaveBeenCalled();
});

test("a client the caller cannot see is refused like staff, and GoHighLevel is never called", async () => {
  fake.ok("clients.select", null);
  expect(await connect()).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(mocks.createGhlClient).not.toHaveBeenCalled();
  expect(adminFake.calls).toHaveLength(0);
});

test("GoHighLevel rejecting the token is reported and nothing is stored", async () => {
  mocks.getLocation.mockRejectedValue(new GhlAuthError(401, "Invalid JWT"));
  expect(await connect()).toEqual({ ok: false, error: "GoHighLevel rejected this token" });
  expect(adminFake.calls).toHaveLength(0);
});

test("other GoHighLevel failures give plain messages and nothing is stored", async () => {
  mocks.getLocation.mockRejectedValue(new GhlRateLimitError(10_000));
  expect(await connect()).toMatchObject({ ok: false, error: expect.stringMatching(/busy|try again/i) });
  mocks.getLocation.mockRejectedValue(new GhlRequestError(404, "Location not found"));
  expect(await connect()).toMatchObject({ ok: false, error: expect.stringMatching(/location/i) });
  mocks.getLocation.mockRejectedValue(new GhlRequestError(0, "could not reach GoHighLevel"));
  expect(await connect()).toMatchObject({ ok: false, error: expect.stringMatching(/try again/i) });
  expect(adminFake.calls).toHaveLength(0);
});

test("an unexpected error is not swallowed", async () => {
  mocks.getLocation.mockRejectedValue(new Error("boom"));
  await expect(connect()).rejects.toThrow("boom");
});

test("refuses a blank token or a location id with odd characters before anything else", async () => {
  expect(await connect({ token: "  " })).toMatchObject({ ok: false, fieldErrors: { token: expect.any(String) } });
  expect(await connect({ token: "has a space" })).toMatchObject({ ok: false, fieldErrors: { token: expect.any(String) } });
  expect(await connect({ locationId: "../x" })).toMatchObject({ ok: false, fieldErrors: { locationId: expect.any(String) } });
  expect(await saveGhlConnection(0, { locationId: "loc123", token: TOKEN })).toMatchObject({ ok: false, fieldErrors: { clientId: expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
  expect(mocks.createGhlClient).not.toHaveBeenCalled();
});

test("needs a signed-in user", async () => {
  fake.user = null;
  expect(await connect()).toEqual({ ok: false, error: "Sign in to continue." });
  expect(mocks.createGhlClient).not.toHaveBeenCalled();
});

test("a failing save is a plain error and the token is not logged", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  adminFake.fail("rpc.ghl_connection_save", { code: "XX000", message: `could not store ${TOKEN}` });
  expect(await connect()).toEqual({ ok: false, error: "Could not save the GoHighLevel connection. Please try again." });
  expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
});

test("a client deleted meanwhile (CR003) is 'Client not found'", async () => {
  adminFake.fail("rpc.ghl_connection_save", { code: "CR003", message: "client not found" });
  expect(await connect()).toEqual({ ok: false, error: "Client not found" });
});

// Ruling 47 (pgTAP: supabase/tests/ghl_location.test.sql).
test("a location another client is connected to (23505) is refused in plain words", async () => {
  adminFake.fail("rpc.ghl_connection_save", { code: "23505", message: 'duplicate key value violates unique constraint "ghl_connections_location_idx"' });
  expect(await connect()).toEqual({ ok: false, error: "This GoHighLevel location is already connected to another client" });
});

test("a location change while a sync job is queued or running (CR004) says to cancel the job first", async () => {
  adminFake.fail("rpc.ghl_connection_save", { code: "CR004", message: "a sync job is queued or running" });
  expect(await connect({ locationId: "loc999" })).toEqual({
    ok: false,
    error: "A sync job is queued or running. Cancel it or let it finish before changing the location.",
  });
});

// ---------------------------------------------------------------- startSyncJob

beforeEach(() => {
  fake.ok("ghl_connections.select", { status: "connected" });
  fake.ok("sync_jobs.insert", [{ id: 31 }]);
});

test("enqueues a job through the caller's own client (row-level security does the access check)", async () => {
  expect(await startSyncJob(7, "export", "contacts_only")).toEqual({ ok: true, data: { id: 31 } });
  expect(fake.one("ghl_connections.select").filters).toContainEqual(["eq", "client_id", 7]);
  expect(fake.one("sync_jobs.insert").payload).toEqual({
    client_id: 7,
    direction: "export",
    mode: "contacts_only",
    status: "queued",
    created_by: "user-1",
  });
  expect(adminFake.calls).toHaveLength(0);
});

test("a second job while one is queued or running is refused", async () => {
  fake.fail("sync_jobs.insert", { code: "23505", message: 'duplicate key value violates unique constraint "sync_jobs_one_active_idx"' });
  expect(await startSyncJob(7, "import", "full")).toEqual({ ok: false, error: "A sync job is already running for this client" });
});

test("needs a connected GoHighLevel connection", async () => {
  fake.ok("ghl_connections.select", null);
  expect(await startSyncJob(7, "export", "full")).toEqual({ ok: false, error: "Connect GoHighLevel first" });
  fake.ok("ghl_connections.select", { status: "invalid" });
  expect(await startSyncJob(7, "export", "full")).toEqual({ ok: false, error: "Connect GoHighLevel first" });
  expect(fake.all("sync_jobs.insert")).toHaveLength(0);
});

test("a database refusal (no access, no MFA) is a plain message", async () => {
  fake.fail("sync_jobs.insert", { code: "42501", message: "new row violates row-level security policy" });
  expect(await startSyncJob(7, "export", "full")).toMatchObject({ ok: false, error: expect.stringMatching(/access/i) });
});

test("refuses an unknown direction or mode, and needs a signed-in user", async () => {
  expect(await startSyncJob(7, "sideways" as never, "full")).toMatchObject({ ok: false, fieldErrors: { direction: expect.any(String) } });
  expect(await startSyncJob(7, "export", "some" as never)).toMatchObject({ ok: false, fieldErrors: { mode: expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
  fake.user = null;
  expect(await startSyncJob(7, "export", "full")).toEqual({ ok: false, error: "Sign in to continue." });
});

// ---------------------------------------------------------------- cancelSyncJob

test("cancels a queued or running job with the service role, after the caller's access to it is confirmed", async () => {
  fake.ok("sync_jobs.select", { id: 31, client_id: 7, status: "running" });
  adminFake.ok("sync_jobs.update", [{ id: 31 }]);
  expect(await cancelSyncJob(31)).toEqual({ ok: true, data: { id: 31 } });

  expect(fake.one("sync_jobs.select").filters).toContainEqual(["eq", "id", 31]); // the caller's client, so row-level security applies
  const update = adminFake.one("sync_jobs.update");
  expect(update.payload).toMatchObject({ status: "cancelled", locked_until: null, finished_at: expect.any(String) });
  // scoped to the job's client, and only while it is still queued or running
  expect(update.filters).toEqual([["eq", "client_id", 7], ["eq", "id", 31], ["in", "status", ["queued", "running"]]]);
  expect(fake.all("sync_jobs.update")).toHaveLength(0);
});

test("a job the caller cannot see is 'Job not found' and the service role is not used", async () => {
  fake.ok("sync_jobs.select", null);
  expect(await cancelSyncJob(31)).toEqual({ ok: false, error: "Job not found" });
  expect(adminFake.calls).toHaveLength(0);
});

test("a job that already finished cannot be cancelled", async () => {
  fake.ok("sync_jobs.select", { id: 31, client_id: 7, status: "done" });
  expect(await cancelSyncJob(31)).toEqual({ ok: false, error: "This job has already finished" });
  expect(adminFake.calls).toHaveLength(0);
});

test("a job that finishes between the check and the cancel is reported, not cancelled", async () => {
  fake.ok("sync_jobs.select", { id: 31, client_id: 7, status: "running" });
  adminFake.ok("sync_jobs.update", []);
  expect(await cancelSyncJob(31)).toEqual({ ok: false, error: "This job has already finished" });
});

test("cancel: a bad id is refused and a signed-in user is needed", async () => {
  expect(await cancelSyncJob(0)).toMatchObject({ ok: false, fieldErrors: { id: expect.any(String) } });
  fake.user = null;
  expect(await cancelSyncJob(31)).toEqual({ ok: false, error: "Sign in to continue." });
  expect(adminFake.calls).toHaveLength(0);
});
