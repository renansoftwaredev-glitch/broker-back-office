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
