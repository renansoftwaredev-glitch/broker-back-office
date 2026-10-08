import { afterAll, beforeAll, expect, test } from "vitest";
import { CHECKLIST_CONFLICT, checklistTasks } from "@/lib/checklists";
import { Fixture } from "./db";

// The "added once" rule is the database's: tasks_checklist_once, reached through the same upsert the action sends.

let fx: Fixture;
let clientId: number;
let contactId: number;
let stageId: number;
let pipelineId: number;
const items = [{ title: "Day 1 check-in", due_in_days: 1 }, { title: "Day 3 check-in", due_in_days: 3 }, { title: "Day 30 report", due_in_days: 30 }];

const must = <T>(result: { data: T; error: { code?: string; message?: string } | null }, what: string): NonNullable<T> => {
  if (result.error || result.data === null) throw new Error(`could not ${what}: ${result.error?.code} ${result.error?.message}`);
  return result.data as NonNullable<T>;
};

const newDeal = async (name: string) =>
  must(await fx.admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipelineId, stage_id: stageId, contact_id: contactId, name }).select("id").single(), "make a deal").id;

const press = (deal: number) => {
  const rows = checklistTasks(items, new Date(), "UTC").map((t) => ({ ...t, client_id: clientId, contact_id: contactId, opportunity_id: deal, checklist_stage_id: stageId }));
  return fx.admin.from("tasks").upsert(rows, { onConflict: CHECKLIST_CONFLICT, ignoreDuplicates: true }).select("id");
};

const taskCount = async (deal: number) => {
  const { count, error } = await fx.admin.from("tasks").select("id", { count: "exact", head: true }).eq("opportunity_id", deal);
  if (error) throw new Error(`could not count tasks: ${error.code}`);
  return count;
};

beforeAll(async () => {
  fx = await Fixture.create();
  clientId = (await fx.client("Checklist", { connect: false, vault: false })).id;
  pipelineId = must(await fx.admin.from("pipelines").insert({ client_id: clientId, key: "delivery", name: "Delivery" }).select("id").single(), "make a pipeline").id;
  stageId = must(await fx.admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipelineId, key: "live", name: "Live", checklist: items }).select("id").single(), "make a stage").id;
  contactId = must(await fx.admin.from("contacts").insert({ client_id: clientId, first_name: "Casey" }).select("id").single(), "make a contact").id;
});
afterAll(async () => {
  await fx.cleanup();
});

test("concurrent presses add each checklist task once", async () => {
  const deal = await newDeal("Concurrent");
  const results = await Promise.all(Array.from({ length: 20 }, () => press(deal)));
  expect(results.every((r) => r.error === null)).toBe(true);
  expect(results.reduce((n, r) => n + r.data!.length, 0)).toBe(items.length);
  expect(await taskCount(deal)).toBe(items.length);
});

// Pins today's behaviour: a task that was deleted has no row left to conflict with, so the next press adds it again. Deleting becomes a
// soft delete in the parity plan (deleted_at); that change must make this test fail so it is decided on purpose.
test("a deleted checklist task is added again", async () => {
  const deal = await newDeal("Deleted task");
  expect((await press(deal)).data).toHaveLength(items.length);
  const removed = must(await fx.admin.from("tasks").delete().eq("opportunity_id", deal).eq("checklist_item", 1).select("id"), "delete a task");
  expect(removed).toHaveLength(1);
  const again = await press(deal);
  expect(again.error).toBeNull();
  expect(again.data).toHaveLength(1);
  expect(await taskCount(deal)).toBe(items.length);
});

test("a later press returns no rows, and another deal gets its own tasks", async () => {
  const first = await newDeal("First");
  expect((await press(first)).data).toHaveLength(items.length);
  const again = await press(first);
  expect(again.error).toBeNull();
  expect(again.data).toEqual([]);
  expect(await taskCount(first)).toBe(items.length);

  const second = await newDeal("Second");
  expect((await press(second)).data).toHaveLength(items.length);
  expect(await taskCount(second)).toBe(items.length);
});
