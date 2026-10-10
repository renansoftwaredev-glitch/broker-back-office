import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { addStageChecklist } from "@/lib/actions/checklists";
import { fake } from "./fake-supabase";

const ME = "11111111-1111-1111-1111-111111111111";
const deal = { id: 21, client_id: 7, contact_id: 5, stage_id: 40, clients: { timezone: "America/Chicago" } };
const checklist = [{ title: "A", due_in_days: 0 }, { title: "B", due_in_days: 2 }];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-09T03:30:00Z")); // 22:30 on Oct 8 in Chicago
  fake.reset();
  fake.user = { id: ME };
  fake.ok("opportunities.select", deal);
  fake.ok("pipeline_stages.select", { checklist });
  fake.ok("tasks.upsert", [{ id: 1 }, { id: 2 }]);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("adds the stage's tasks for the person who clicked, on the deal's contact", async () => {
  expect(await addStageChecklist(21, 40)).toEqual({ ok: true, data: { added: 2 } });
  const call = fake.one("tasks.upsert");
  expect(call.payload).toEqual([
    { client_id: 7, contact_id: 5, opportunity_id: 21, title: "A", due_at: "2026-10-09T04:59:00.000Z", assignee_user_id: ME, checklist_stage_id: 40, checklist_item: 0 },
    { client_id: 7, contact_id: 5, opportunity_id: 21, title: "B", due_at: "2026-10-11T04:59:00.000Z", assignee_user_id: ME, checklist_stage_id: 40, checklist_item: 1 },
  ]);
  expect(call.options).toEqual({ onConflict: "opportunity_id,checklist_stage_id,checklist_item", ignoreDuplicates: true });
});

test("reads the deal by id and the checklist of the deal's own stage in the deal's own client", async () => {
  await addStageChecklist(21, 40);
  expect(fake.one("opportunities.select").filters).toEqual(expect.arrayContaining([["eq", "id", 21]]));
  expect(fake.one("pipeline_stages.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 40]]));
});

test("a second press adds nothing", async () => {
  fake.ok("tasks.upsert", []);
  expect(await addStageChecklist(21, 40)).toEqual({ ok: true, data: { added: 0 } });
});

test("a deal without a contact gets tasks on the deal only", async () => {
  fake.ok("opportunities.select", { ...deal, contact_id: null });
  await addStageChecklist(21, 40);
  const rows = fake.one("tasks.upsert").payload as { contact_id: number | null }[];
  expect(rows).toHaveLength(2);
  expect(rows.every((r) => r.contact_id === null)).toBe(true);
});

test("the tasks go to the signed-in user, never to anyone named in the input", async () => {
  fake.user = { id: "99999999-9999-9999-9999-999999999999" };
  await addStageChecklist(21, 40);
  expect((fake.one("tasks.upsert").payload as { assignee_user_id: string }[]).map((r) => r.assignee_user_id)).toEqual([fake.user.id, fake.user.id]);
});

test("a stage without a usable checklist is refused before any write", async () => {
  for (const stored of [null, [], [{ title: "", due_in_days: 1 }], "x"]) {
    fake.ok("pipeline_stages.select", { checklist: stored });
    expect(await addStageChecklist(21, 40)).toEqual({ ok: false, error: "This stage has no checklist." });
  }
  fake.ok("pipeline_stages.select", null); // the stage row is gone
  expect(await addStageChecklist(21, 40)).toEqual({ ok: false, error: "This stage has no checklist." });
  expect(fake.all("tasks.upsert")).toHaveLength(0);
});

test("an unknown or hidden deal is not found", async () => {
  fake.ok("opportunities.select", null);
  expect(await addStageChecklist(21, 40)).toEqual({ ok: false, error: "Opportunity not found." });
  expect(fake.all("tasks.upsert")).toHaveLength(0);
});

test("a bad id is refused before any query", async () => {
  expect(await addStageChecklist(0, 40)).toMatchObject({ ok: false, fieldErrors: { id: expect.any(String) } });
  expect(await addStageChecklist(1.5, 40)).toMatchObject({ ok: false });
  expect(await addStageChecklist(21, 0)).toMatchObject({ ok: false, fieldErrors: { stage_id: expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
});

test("a press from a page that shows another stage is refused, and adds neither stage's tasks", async () => {
  const stale = { ok: false, error: "This deal was moved to another stage. Reload the page to see its checklist." };
  expect(await addStageChecklist(21, 39)).toEqual(stale); // the page showed stage 39, the deal is now at stage 40
  expect(fake.all("pipeline_stages.select")).toHaveLength(0);
  expect(fake.all("tasks.upsert")).toHaveLength(0);
});

test("a client time zone Intl does not know is a plain message and writes nothing", async () => {
  fake.ok("opportunities.select", { ...deal, clients: { timezone: "Mars/Olympus" } });
  expect(await addStageChecklist(21, 40)).toEqual({ ok: false, error: "This client's time zone is not valid. Fix it in client settings." });
  expect(fake.all("tasks.upsert")).toHaveLength(0);
});

test("fails when signed out", async () => {
  fake.user = null;
  expect(await addStageChecklist(21, 40)).toEqual({ ok: false, error: "Sign in to continue." });
  expect(fake.calls).toHaveLength(0);
});

test("a database error is a plain message", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("tasks.upsert", { code: "XX000", message: "secret" });
  expect(await addStageChecklist(21, 40)).toEqual({ ok: false, error: "Could not add the checklist tasks. Please try again." });
  expect(log).toHaveBeenCalledOnce();
});

test("a failed read of the deal or the stage is a plain message and writes nothing", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("opportunities.select", { code: "XX000", message: "secret" });
  expect(await addStageChecklist(21, 40)).toEqual({ ok: false, error: "Could not read the opportunity. Please try again." });
  fake.ok("opportunities.select", deal);
  fake.fail("pipeline_stages.select", { code: "XX000", message: "secret" });
  expect(await addStageChecklist(21, 40)).toEqual({ ok: false, error: "Could not read the stage checklist. Please try again." });
  expect(fake.all("tasks.upsert")).toHaveLength(0);
});

// Funding Task 14: the Tier 2 checklist of a business credit deal opens once TIER2_MIN_VERIFIED of its tradelines are verified on file.
test("the Tier 2 checklist of a business credit deal is refused until 2 of its tradelines are verified on file", async () => {
  fake.ok("opportunities.select", { ...deal, clients: { timezone: "America/Chicago", pack_key: "funding" } });
  fake.ok("pipeline_stages.select", { checklist, key: "tier_2", pipelines: { key: "business_credit" } });
  fake.ok("tradelines.select", [{ id: 1, tradeline_reports: [{ id: 9 }] }, { id: 2, tradeline_reports: [] }]);
  expect(await addStageChecklist(21, 40)).toEqual({ ok: false, error: "Tier 2 opens after 2 verified tradelines (1 so far)" });
  expect(fake.one("tradelines.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "opportunity_id", 21]]));
  expect(fake.all("tasks.upsert")).toHaveLength(0);

  fake.ok("tradelines.select", [{ id: 1, tradeline_reports: [{ id: 9 }, { id: 10 }] }, { id: 2, tradeline_reports: [{ id: 11 }] }]);
  expect(await addStageChecklist(21, 40)).toEqual({ ok: true, data: { added: 2 } });
});

test("other stages, and a stage named tier_2 in another pipeline, need no verified tradelines", async () => {
  for (const stage of [{ key: "starter_tradelines", pipelines: { key: "business_credit" } }, { key: "tier_2", pipelines: { key: "sales" } }]) {
    fake.ok("pipeline_stages.select", { checklist, ...stage });
    expect(await addStageChecklist(21, 40)).toEqual({ ok: true, data: { added: 2 } });
  }
  expect(fake.all("tradelines.select")).toHaveLength(0);
});

// Final review I1: the Tier 2 lock is the funding pack's rule. A client on another pack may have a pipeline keyed business_credit (Settings,
// the GHL import) and a stage keyed tier_2; its checklist needs no tradelines.
test("a client on another pack: tier_2 of a business_credit pipeline needs no verified tradelines", async () => {
  fake.ok("opportunities.select", { ...deal, clients: { timezone: "America/Chicago", pack_key: "b2b" } });
  fake.ok("pipeline_stages.select", { checklist, key: "tier_2", pipelines: { key: "business_credit" } });
  expect(await addStageChecklist(21, 40)).toEqual({ ok: true, data: { added: 2 } });
  expect(fake.all("tradelines.select")).toHaveLength(0);
});
