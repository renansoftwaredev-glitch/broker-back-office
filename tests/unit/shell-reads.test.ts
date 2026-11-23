// Task R6b-4 fix round 1 (EN467, B1, B14): the menu's Prospecting count. Another account answers 0 without reading anything else; Trifecta's
// own account counts the Ready leads and the follow-ups in To review, through two narrow reads (a head count and the queue's counts only).
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { readShell } from "@/lib/shell-reads";
import { fake } from "./actions/fake-supabase";

beforeEach(() => fake.reset());

test("another account counts nothing, and reads nothing past the own-account test", async () => {
  fake.ok("rpc.is_trifecta_account", false);
  expect(await readShell({ what: "prospecting", clientId: 7 })).toEqual({ count: 0 });
  expect(fake.calls.map((c) => c.key)).toEqual(["rpc.is_trifecta_account"]);
});

test("Trifecta's own account: the Ready leads plus the follow-ups in To review, each read narrowly", async () => {
  fake.ok("rpc.is_trifecta_account", true);
  fake.count("outbound_leads.select", 4);
  fake.ok("rpc.outreach_review_queue", { total: 5, followups: 2, ids: [] });
  expect(await readShell({ what: "prospecting", clientId: 7 })).toEqual({ count: 6 });
  expect(fake.one("rpc.outreach_review_queue").payload).toEqual({ p_client_id: 7, p_limit: 0 });
  expect(fake.one("outbound_leads.select").filters).toEqual([["eq", "client_id", 7], ["eq", "state", "ready"]]);
});

// Grant intelligence Task 22 (spec §3.3; carried from Task 8): the Review item's count, owners and admins only (the sidebar asks only for them;
// the database refuses anyone else, GR004): what waits on the Review page, in one read
test("the Review count sums what waits on the Review page, in one read", async () => {
  fake.ok("rpc.grant_review_counts", { grants: 1, rules: 2, reviews: 1, rechecks: 0, disposals: 3 });
  expect(await readShell({ what: "grantReview", clientId: 7 })).toEqual({ count: 7 });
  expect(fake.one("rpc.grant_review_counts").payload).toEqual({ p_client_id: 7 });
  expect(fake.calls.map((c) => c.key)).toEqual(["rpc.grant_review_counts"]);
});

// Phase 3 Task 44 (spec §16.1): the Programs to verify count, for any staff member, in one read (grant_program_queue_count answers 0 to anyone else)
test("the Programs to verify count is the database's one number, in one read", async () => {
  fake.ok("rpc.grant_program_queue_count", 3);
  expect(await readShell({ what: "grantPrograms", clientId: 7 })).toEqual({ count: 3 });
  expect(fake.one("rpc.grant_program_queue_count").payload).toEqual({ p_client_id: 7 });
  expect(fake.calls.map((c) => c.key)).toEqual(["rpc.grant_program_queue_count"]);
});
