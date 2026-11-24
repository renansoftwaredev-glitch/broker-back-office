// Grant writer Phase 4 final merge fix round 1 (review I-4, ruling M-g): the four actions that queue model work ask the client's AI switches
// first, through the client's scopedDb once the member's own session reached the record, and say which switch is off and who turns it back
// on; nothing is queued. The door asks them again at the call (ai_run_begin).
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));
const service = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => service.client }));
vi.mock("@/lib/grants/writer/data", () => ({ loadComplianceState: async () => ({ state: {}, versionIds: [31] }) }));
vi.mock("@/lib/grants/writer/review/compliance", () => ({ compliance: () => [] }));
vi.mock("@/lib/grants/writer/contract/packet-v1", async (actual) => ({
  ...(await actual<typeof import("@/lib/grants/writer/contract/packet-v1")>()), parseWriterInput: () => ({ ok: true, input: {} }),
}));

import { requestBudgetProposal } from "@/lib/actions/grant-budget";
import { requestReview } from "@/lib/actions/grant-review";
import { requestPlanNotes, requestSectionWrite } from "@/lib/actions/grant-writing";
import { failure, fake, FakeSupabase } from "./fake-supabase";

const admin = new FakeSupabase();
const facts = (over: Record<string, unknown> = {}) => ({ addon: true, used_microcents: 0, cap_cents: null, ai_off: false, jobs_off: [], ...over });
const ACTIONS = [
  ["requestPlanNotes", () => requestPlanNotes(7, 5, [3]), "rpc.grant_plan_notes_request", "grant_applications.select"],
  ["requestSectionWrite", () => requestSectionWrite(7, 3, "draft"), "rpc.grant_section_write_request", "grant_proposal_sections.select"],
  ["requestBudgetProposal", () => requestBudgetProposal(7, 9), "rpc.grant_budget_proposal_request", "grant_budgets.select"],
  ["requestReview", () => requestReview(7, 5), "rpc.grant_review_request", "grant_proposals.select"],
] as const;

beforeEach(() => {
  fake.reset();
  admin.reset();
  service.client = admin.client();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("clients.select", { timezone: "UTC" });
  fake.ok("grant_applications.select", { client_id: 7, stage: "drafting" });
  fake.ok("grant_proposals.select", { id: 11, input_id: 21, application_id: 5, workspace_id: 9 });
  fake.ok("grant_proposal_sections.select", { id: 3, proposal_id: 11, current_version_id: null });
  fake.ok("grant_writer_inputs.select", { origin: "fixture", superseded_at: null });
  fake.ok("grant_budgets.select", { id: 9, proposal_id: 11 });
  for (const [, , rpc] of ACTIONS) fake.ok(rpc, 1);
  admin.ok("rpc.ai_step_facts", facts());
});

test.each(ACTIONS)("%s: with AI off, or the Grants job off, it says which switch and who turns it back on, and queues nothing", async (_name, ask, rpc) => {
  admin.ok("rpc.ai_step_facts", facts({ ai_off: true }));
  expect(await ask()).toEqual({ ok: false, error: "AI is off for this client. An owner or admin can turn it back on in Settings, AI." });
  admin.ok("rpc.ai_step_facts", facts({ jobs_off: ["suggest", "grants"] }));
  expect(await ask()).toEqual({ ok: false, error: 'The AI job "Grants" is off for this client. An owner or admin can turn it back on in Settings, AI.' });
  expect(fake.all(rpc)).toEqual([]);
  expect(admin.all("rpc.ai_step_facts").map((c) => c.payload)).toEqual([{ p_client_id: 7 }, { p_client_id: 7 }]); // that client only
});

test.each(ACTIONS)("%s: a switch read that fails queues nothing", async (_name, ask, rpc) => {
  admin.fail("rpc.ai_step_facts", failure("XX000"));
  const said = await ask();
  expect(said).toMatchObject({ ok: false });
  expect(JSON.stringify(said)).not.toContain("raw database text");
  expect(fake.all(rpc)).toEqual([]);
});

test.each(ACTIONS)("%s: with AI on it asks once; another job off changes nothing", async (_name, ask, rpc) => {
  admin.ok("rpc.ai_step_facts", facts({ jobs_off: ["suggest"] }));
  expect(await ask()).toMatchObject({ ok: true });
  expect(fake.all(rpc)).toHaveLength(1);
});

test.each(ACTIONS)("%s: a record the member cannot reach is refused before the service role reads anything", async (_name, ask, _rpc, reach) => {
  fake.ok(reach, null);
  expect(await ask()).toMatchObject({ ok: false });
  expect(admin.calls).toEqual([]);
});
