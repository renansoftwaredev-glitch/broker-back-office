// The engine's poll seam inside runEngine (engine Task 20, fix round 1, I1): a claimed poll reads and writes its connection only through
// scopedDb for the connection's client; the service-role client is called directly only for the cross-client claims (ruling 53; the
// source scan of run.ts's direct calls lives in tests/unit/admin-client-guard.test.ts, EN93).
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Database, Tables } from "@/lib/database.types";

// every database call made through a scopedDb handle, with the handle's client
const scoped = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("@/lib/sync/scoped-db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/sync/scoped-db")>();
  return {
    ...real,
    scopedDb: (admin: SupabaseClient<Database>, clientId: number) => {
      const db = real.scopedDb(admin, clientId);
      return {
        ...db,
        rpc: ((name: string, args: never) => {
          scoped.calls.push(`${clientId}:rpc:${name}`);
          return db.rpc(name as never, args);
        }) as typeof db.rpc,
        update: ((table: string, values: never) => {
          scoped.calls.push(`${clientId}:update:${table}`);
          return db.update(table as never, values);
        }) as typeof db.update,
      };
    },
  };
});

import { ProviderError } from "@/lib/automation/errors";
import { POLLS, type PollSpec } from "@/lib/automation/polls";
import { runEngine } from "@/lib/automation/run";

const LOCK = "2026-10-12T06:00:00.123456+00:00";
const connection = (): Tables<"connections"> => ({
  id: 41,
  client_id: 7,
  provider: "google",
  status: "connected",
  account_ref: null,
  scopes: [],
  vault_secret_name: "conn_google_7",
  last_error_code: null,
  next_poll_at: "2026-10-12T05:59:00Z",
  poll_locked_until: LOCK,
  poll_cursor: "c-0",
  connected_by: null,
  hook_key: null,
  reply_domains: [],
  replies_off_at: null, // Task R6f-2 (C260)
  created_at: "2026-10-12T05:00:00Z",
  updated_at: "2026-10-12T05:00:00Z",
});

// The service-role client as runEngine sees it: one round with one due poll, then nothing. Every call is recorded with its arguments.
function fakeAdmin() {
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const writes: { table: string; values: unknown; filters: unknown[][] }[] = [];
  let polls = [connection()];
  const admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      if (name === "engine_match_round") return { data: { started: [], read: 0 }, error: null };
      if (name === "engine_claim_polls") {
        const claimed = polls;
        polls = [];
        return { data: claimed, error: null };
      }
      if (name === "engine_poll_done") return { data: true, error: null };
      return { data: [], error: null }; // engine_fire_schedules, engine_claim
    },
    from: (table: string) => ({
      update: (values: unknown) => {
        const write = { table, values, filters: [] as unknown[][] };
        writes.push(write);
        const chain = {
          eq: (...filter: unknown[]) => {
            write.filters.push(filter);
            return chain;
          },
          neq: (column: string, value: unknown) => {
            write.filters.push([`${column}<>`, value]);
            return chain;
          },
          then: (resolve: (value: unknown) => void) => resolve({ data: null, error: null }),
        };
        return chain;
      },
    }),
  };
  return { admin: admin as unknown as SupabaseClient<Database>, rpcs, writes };
}

let spec: PollSpec;
const quiet = { error: () => {} };
beforeEach(() => {
  scoped.calls = [];
});
afterEach(() => {
  POLLS.splice(POLLS.indexOf(spec), 1);
});

test("a poll saves its outcome through the scoped client of its connection's client, never the raw service-role client", async () => {
  const seen: unknown[] = [];
  spec = { provider: "google", everyMs: 60_000, run: async (ctx) => (seen.push(ctx.connection.poll_cursor), { cursor: "c-1" }) };
  POLLS.push(spec);
  const { admin, rpcs } = fakeAdmin();
  await runEngine({ admin, now: () => Date.parse("2026-10-12T06:00:00Z"), log: quiet });
  expect(seen).toEqual(["c-0"]);
  expect(scoped.calls).toEqual(["7:rpc:engine_poll_done"]);
  const done = rpcs.filter((r) => r.name === "engine_poll_done");
  expect(done).toEqual([
    {
      name: "engine_poll_done",
      args: { p_client_id: 7, p_connection_id: 41, p_lock: LOCK, p_next_poll_at: "2026-10-12T06:01:00.000Z", p_cursor: "c-1", p_error_code: null },
    },
  ]);
  // the cross-client calls are the claims only (the signing reminders' too, Task 84b; the client messages', Task 72; the bulk sends', Task 87;
  // the repeating invoices', Task 35; Send later's, Task R4a-2; Auto-pilot's, Task R4c-2; bookings into Google Calendar, Task R5b-4; the staff alerts', Task R5c-4;
  // paid bookings' holds that ran out and their refunds, Task R5d-1)
  expect([...new Set(rpcs.map((r) => r.name))].sort()).toEqual([
    "ai_reply_claim", "booking_holds_release", "booking_refunds_claim", "engine_claim", "engine_claim_client_messages", "engine_claim_polls", "engine_fire_schedules", "engine_match_round", "engine_person_google_claim", "engine_poll_done", "google_events_claim",
    "invoice_send_claim", "partner_notices_claim", "scheduled_messages_claim", "signing_bulk_claim", "signing_due_reminders", "signing_held_due", "staff_alerts_claim",
  ]);
});

test("a poll Google stopped marks its connection invalid under its lease, through the scoped client, and keeps its cursor", async () => {
  spec = { provider: "google", everyMs: 60_000, run: () => Promise.reject(new ProviderError("GOOGLE_AUTH_REVOKED", 401, false, null)) };
  POLLS.push(spec);
  const { admin, rpcs, writes } = fakeAdmin();
  const logged: unknown[][] = [];
  await runEngine({ admin, now: () => Date.parse("2026-10-12T06:00:00Z"), log: { error: (...args: unknown[]) => void logged.push(args) } });
  expect(scoped.calls).toEqual(["7:update:connections", "7:rpc:engine_poll_done"]);
  expect(writes).toEqual([
    { table: "connections", values: { status: "invalid", last_error_code: "GOOGLE_AUTH_REVOKED" }, filters: [["client_id", 7], ["provider", "google"], ["status<>", "invalid"], ["id", 41], ["poll_locked_until", LOCK]] },
  ]);
  expect(rpcs.find((r) => r.name === "engine_poll_done")!.args).toMatchObject({ p_client_id: 7, p_cursor: "c-0", p_error_code: "GOOGLE_AUTH_REVOKED" });
  expect(logged).toEqual([["engine: a poll failed", { code: "GOOGLE_AUTH_REVOKED", connectionId: 41, clientId: 7 }]]);
});

// Task 84b fix round 1 (M3): the signing reminders claimed fit the budget left, so a short tick (the kick) does not claim sends it cannot make
test("the signing reminders claimed fit the tick's budget", async () => {
  const short = fakeAdmin();
  await runEngine({ admin: short.admin, budgetMs: 3_000, log: quiet });
  const limit = short.rpcs.find((r) => r.name === "signing_due_reminders")!.args.p_limit as number;
  expect(limit).toBeGreaterThan(0);
  expect(limit).toBeLessThanOrEqual(3);
  const full = fakeAdmin();
  await runEngine({ admin: full.admin, budgetMs: 35_000, log: quiet });
  expect(full.rpcs.find((r) => r.name === "signing_due_reminders")!.args.p_limit).toBe(20);
  // Task 92 C118: the held signed-copy and cancelled emails too
  const held = short.rpcs.find((r) => r.name === "signing_held_due")!.args.p_limit as number;
  expect(held).toBeGreaterThan(0);
  expect(held).toBeLessThanOrEqual(3);
  expect(full.rpcs.find((r) => r.name === "signing_held_due")!.args.p_limit).toBe(20);
});

// Task 92-8 fix round 1 (review M-2): a poll stops where the main loop stops, so it never takes the after-loop jobs' share of the tick
test("a poll is given the main loop's end, a quarter of the budget before the tick's", async () => {
  let given = 0;
  spec = { provider: "google", everyMs: 60_000, run: async ({ deadline, connection: c }) => ((given = deadline), { cursor: c.poll_cursor }) };
  POLLS.push(spec);
  const { admin } = fakeAdmin();
  const start = Date.now();
  await runEngine({ admin, budgetMs: 40_000, log: quiet });
  expect(given).toBeGreaterThanOrEqual(start + 30_000);
  expect(given).toBeLessThanOrEqual(Date.now() + 30_000);
  expect(given).toBeLessThan(start + 40_000 - 9_000);
});

// and no poll is claimed that could not finish before the loop's end (12 s tick: 9 s of loop, less than POLL_MIN_BUDGET_MS)
test("no poll is claimed when the loop's time left is under a poll's minimum", async () => {
  spec = { provider: "google", everyMs: 60_000, run: async ({ connection: c }) => ({ cursor: c.poll_cursor }) };
  POLLS.push(spec);
  const { admin, rpcs } = fakeAdmin();
  await runEngine({ admin, budgetMs: 12_000, log: quiet });
  expect(rpcs.map((r) => r.name)).not.toContain("engine_claim_polls");
});
