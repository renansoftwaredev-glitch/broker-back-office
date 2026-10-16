import { beforeEach, expect, test, vi } from "vitest";

// Ruling EN205: the sidebar's count on Workflows and Home's "Workflows needing attention" are the list's "Needs attention" view, counted
// without building the list. Both read the same rows here (the fake answers by table), so the count must equal the tab's rows.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/data/team", () => ({ getClientTeam: async () => [] }));
vi.mock("@/lib/data/load", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/data/load")>()),
  getClient: async () => ({ id: 7, agency_id: 1, name: "Acme Heating", timezone: "America/Chicago", pack_key: "hvac", pack_version: 1, tag_options: [] }),
}));

import { countNeedsAttention } from "@/lib/automation/attention";
import { filterWorkflows, needsAttention } from "@/lib/automation/list-filter";
import { loadWorkflows } from "@/lib/automation/load";
import { fake } from "../actions/fake-supabase";

const manual = { id: "t_manual01", kind: "manual", params: {} };
const email = { id: "n_email001", type: "action", kind: "send_email", params: { subject: "Hi", body: "Thanks" }, purpose: "transactional" };
const tag = { id: "n_tag00001", type: "action", kind: "add_tag", params: { tag: "vip" } };
const definition = (nodes: unknown[]) => ({ schema: 1, triggers: [manual], settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false }, goals: [], nodes });
const sends = definition([email]); // needs an email sender, which this client has not set up
const ready = definition([tag]); // needs nothing

beforeEach(() => {
  fake.reset();
  fake.ok("workflows.select", [
    { id: 1, name: "Failing", enabled: false, draft: ready, current_version_id: 11 }, // off, with failed runs: needs attention
    { id: 2, name: "Missing setup", enabled: true, draft: sends, current_version_id: 12 }, // on, its live version needs email: needs attention
    { id: 3, name: "On and ready", enabled: true, draft: ready, current_version_id: 13 }, // on, needs nothing: fine
    { id: 4, name: "Off draft", enabled: false, draft: sends, current_version_id: null }, // needs email but is off: fine
  ]);
  fake.ok("workflow_versions.select", [
    { id: 11, version: 1, definition: ready },
    { id: 12, version: 1, definition: sends },
    { id: 13, version: 1, definition: ready },
  ]);
  fake.ok("rpc.workflow_run_counts", [{ workflow_id: 1, active: 0, waiting: 0, failed: 2, last_run_at: null }]);
  // the client's sending facts: one read with its settings embedded (clientFacts, Task 99)
  fake.ok("clients.select", {
    name: "Acme Heating", timezone: "America/Chicago", booking_url: null, review_url: null, pack_key: "hvac", agencies: { is_demo: false },
    locations: [], messaging_settings: null, connections: [], webhook_endpoints: [], payment_settings: null,
  });
});

test("the count equals the rows of the list's Needs attention tab: one failing and one missing setup", async () => {
  const list = await loadWorkflows(7);
  const tab = filterWorkflows(list, { status: "attention" });
  expect(tab.map((w) => w.name)).toEqual(["Failing", "Missing setup"]);
  expect(await countNeedsAttention(7)).toBe(tab.length);
  expect(list.filter(needsAttention)).toHaveLength(2);
});

test("with nothing on that needs setup and no failed runs, both are zero; sending facts are read only when a workflow that is on needs them", async () => {
  fake.ok("rpc.workflow_run_counts", []);
  fake.ok("workflows.select", [{ id: 4, name: "Off draft", enabled: false, draft: sends, current_version_id: null }]);
  expect(filterWorkflows(await loadWorkflows(7), { status: "attention" })).toHaveLength(0);
  // clientFacts' one read (the client with its first location embedded)
  const factsReads = () => fake.all("clients.select").filter((call) => JSON.stringify(call.filters).includes('"referencedTable":"locations"')).length;
  const before = factsReads();
  expect(before).toBeGreaterThan(0); // the list reads them
  expect(await countNeedsAttention(7)).toBe(0);
  expect(factsReads()).toBe(before); // nothing on: no sending facts read
});

test("a switched-on draft that was never published is judged by its draft, as the list does", async () => {
  fake.ok("rpc.workflow_run_counts", []);
  fake.ok("workflows.select", [{ id: 5, name: "On, draft only", enabled: true, draft: sends, current_version_id: null }]);
  expect(filterWorkflows(await loadWorkflows(7), { status: "attention" })).toHaveLength(1);
  expect(await countNeedsAttention(7)).toBe(1);
});
