// runEngine's client-message step (engine Task 72, review m1): a send that stops before any outcome keeps its lease and is tried again;
// on its 5th claim it becomes the staff task, with a code the reason_code check takes.
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test, vi } from "vitest";
import type { Database, Tables } from "@/lib/database.types";

vi.mock("@/lib/connectors/client-messages", () => ({ sendClientMessage: vi.fn() }));

import { DbError } from "@/lib/automation/errors";
import { CLIENT_MESSAGE_BATCH, runEngine } from "@/lib/automation/run";

const LOCK = "2026-10-14T06:00:00.123456+00:00";
const row = (attempts: number): Tables<"client_messages"> => ({
  id: 9, client_id: 7, contact_id: 3, opportunity_id: null, template: "status_update", content_class: "status", values: {}, fallback_title: "Send the client: An update on your file",
  assignee_user_id: null, due_at: LOCK, status: "queued", locked_until: LOCK, attempts, message_id: null, task_id: null, reason_code: null,
  created_at: LOCK, updated_at: LOCK, approval: "person", link_id: null, approved_by: null, approved_at: null, item_keys: [],
});

// The service-role client: no other work; one claimed message whose client cannot be read (a database error with no code).
function fakeAdmin(claimed: Tables<"client_messages">) {
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const due = [claimed];
  const admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      if (name === "engine_match_round") return { data: { started: [], read: 0 }, error: null };
      if (name === "engine_claim_client_messages") return { data: due.splice(0), error: null };
      return { data: [], error: null };
    },
    from: () => {
      throw new DbError("read the client", undefined);
    },
  };
  return { admin: admin as unknown as SupabaseClient<Database>, rpcs };
}
const quiet = { error: () => {} };
const done = (rpcs: { name: string; args: Record<string, unknown> }[]) => rpcs.filter((r) => r.name === "client_message_done").map((r) => r.args);

test("a send that keeps stopping is tried again, and on its 5th claim becomes the task with a valid code (m1)", async () => {
  const early = fakeAdmin(row(4));
  await runEngine({ admin: early.admin, log: quiet });
  expect(done(early.rpcs)).toEqual([]); // left to its lease

  const fifth = fakeAdmin(row(5));
  await runEngine({ admin: fifth.admin, log: quiet });
  // a database error with no code is DB_UNKNOWN (Task 92 C02), which reason_code's check takes
  expect(done(fifth.rpcs)).toEqual([{ p_client_id: 7, p_id: 9, p_lock: LOCK, p_status: "task", p_message_id: null, p_reason: "DB_UNKNOWN" }]);
});

// Task 92 C18 (T72 review m6): a main loop that always claims a run leaves a share of the budget, so the client messages still get their
// turn, and only as many are claimed as the time left allows (a claim counts a try). The clock moves a second per round.
test("a busy tick still claims client messages, no more than its time left allows", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const { admin, rpcs } = fakeAdmin(row(0));
    const busy = (admin.rpc as (...args: unknown[]) => unknown).bind(admin); // a plain function: bind over the generated rpc types is too deep for tsc
    (admin as unknown as { rpc: unknown }).rpc = async (name: string, args: Record<string, unknown>) => {
      if (name !== "engine_claim") return busy(name as never, args as never);
      rpcs.push({ name, args });
      vi.setSystemTime(Date.now() + 1_000);
      return { data: [{ id: 1, client_id: 7, version_id: 1 }], error: null };
    };
    await runEngine({ admin, log: quiet });
    const claims = rpcs.filter((r) => r.name === "engine_claim_client_messages").map((r) => r.args.p_limit as number);
    expect(claims).toHaveLength(1);
    expect(claims[0]).toBeGreaterThan(0);
    expect(claims[0]).toBeLessThan(CLIENT_MESSAGE_BATCH);
  } finally {
    vi.useRealTimers();
  }
});
