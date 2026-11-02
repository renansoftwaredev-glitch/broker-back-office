// Task R5d-4 (D23): the client's own statuses and each person's saved lists. The member's own session, zod first, database errors in words.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { deleteList, removeStatus, renameStatus, reorderStatuses, restoreStatus, saveList, saveStatus } from "@/lib/actions/appointment-statuses";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { failure, fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  fake.user = { id: "11111111-1111-1111-1111-111111111111" };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

test("saves a status: its name trimmed, a swatch color, what it counts as and its place; a new one has no id", async () => {
  fake.ok("rpc.appointment_status_save", 12);
  expect(await saveStatus({ clientId: 7, name: "  On the way ", color: "amber", under: "confirmed", sort: 0 })).toEqual({ ok: true, data: { id: 12 } });
  expect(fake.one("rpc.appointment_status_save").payload).toEqual({ p_client_id: 7, p_id: null, p_name: "On the way", p_color: "amber", p_under: "confirmed", p_sort: 0 });
});

test("refuses an empty or long name, a color outside the swatches and anything under cancelled, before the database", async () => {
  const refused = async (input: object) => (await saveStatus({ clientId: 7, name: "On the way", color: "amber", under: "confirmed", sort: 0, ...input } as never)) as { fieldErrors?: object };
  expect((await refused({ name: " " })).fieldErrors).toEqual({ name: "Name the status" });
  expect((await refused({ name: "x".repeat(41) })).fieldErrors).toEqual({ name: "Use 40 characters or fewer" });
  expect((await refused({ name: "On\tthe way" })).fieldErrors).toEqual({ name: "Use one line of text" });
  expect((await refused({ color: "pink" })).fieldErrors).toEqual({ color: "Choose a color" });
  expect((await refused({ under: "cancelled" })).fieldErrors).toEqual({ under: "Choose what it counts as" });
  expect(fake.calls.map((c) => c.key)).not.toContain("rpc.appointment_status_save");
});

test("the database's codes come back in words: a name taken, the 20 limit, a status no longer offered", async () => {
  for (const code of ["BK039", "BK038", "BK037", "CR007"]) {
    fake.fail("rpc.appointment_status_save", failure(code));
    expect(await saveStatus({ clientId: 7, name: "On the way", color: "amber", under: "confirmed", sort: 0 })).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  }
  // fix round 1 (m4): the control is Remove, and the same words come back on Restore
  expect(CODE_MESSAGES.BK038).toBe("You have 20 statuses offered. Remove one you no longer use first.");
});

test("renames a main status; empty puts its usual name back", async () => {
  fake.ok("rpc.appointment_status_rename", null);
  expect(await renameStatus({ clientId: 7, status: "completed", name: " Job done " })).toEqual({ ok: true, data: true });
  expect(await renameStatus({ clientId: 7, status: "no_show", name: "" })).toEqual({ ok: true, data: true });
  expect(fake.all("rpc.appointment_status_rename").map((c) => c.payload)).toEqual([
    { p_client_id: 7, p_status: "completed", p_name: "Job done" },
    { p_client_id: 7, p_status: "no_show", p_name: "" },
  ]);
  expect(await renameStatus({ clientId: 7, status: "pending" as never, name: "x" })).toMatchObject({ ok: false, fieldErrors: { status: "Choose a status" } });
});

test("remove says whether it was deleted or archived; restore offers it again", async () => {
  fake.okOnce("rpc.appointment_status_remove", "deleted");
  fake.okOnce("rpc.appointment_status_remove", "archived");
  expect(await removeStatus({ id: 3 })).toEqual({ ok: true, data: { outcome: "deleted" } });
  expect(await removeStatus({ id: 3 })).toEqual({ ok: true, data: { outcome: "archived" } });
  fake.ok("rpc.appointment_status_restore", null);
  expect(await restoreStatus({ id: 3 })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.appointment_status_restore").payload).toEqual({ p_id: 3 });
});

test("reorders: each status whose place changed is saved with its own name, color and status; a stale list is refused", async () => {
  const row = (id: number, sort: number) => ({ id, status: "confirmed", name: `S${id}`, color: "amber", sort });
  fake.ok("appointment_statuses.select", [row(1, 0), row(2, 1)]);
  fake.ok("rpc.appointment_status_save", 1);
  expect(await reorderStatuses({ clientId: 7, ids: [2, 1] })).toEqual({ ok: true, data: true });
  expect(fake.all("rpc.appointment_status_save").map((c) => c.payload)).toEqual([
    { p_client_id: 7, p_id: 2, p_name: "S2", p_color: "amber", p_under: "confirmed", p_sort: 0 },
    { p_client_id: 7, p_id: 1, p_name: "S1", p_color: "amber", p_under: "confirmed", p_sort: 1 },
  ]);
  expect(await reorderStatuses({ clientId: 7, ids: [2] })).toEqual({ ok: false, error: CODE_MESSAGES.BK037 });
  // fix round 1 (m2): only the statuses still offered move (an archived one keeps its place and is never saved again)
  expect(fake.all("appointment_statuses.select")[0]!.filters).toContainEqual(["is", "archived_at", null]);
});

test("saves a list of the List view's filters for the signed-in person (no user id is sent: the database takes the session's)", async () => {
  fake.ok("appointment_lists.insert", { id: 5 });
  const who = "44444444-4444-4444-4444-444444444444";
  expect(await saveList({ clientId: 7, name: " No-shows ", status: "no_show", cal: ["3", "none"], who: [who], days: 30 })).toEqual({ ok: true, data: { id: 5 } });
  expect(fake.one("appointment_lists.insert").payload).toEqual({ client_id: 7, name: "No-shows", status: "no_show", calendars: ["3", "none"], people: [who], days: 30 });
  for (const bad of [{ status: "No Show" }, { cal: ["1;drop"] }, { who: ["me"] }, { days: 0 }, { days: 367 }, { name: "" }])
    expect((await saveList({ clientId: 7, name: "x", status: null, cal: [], who: [], days: 30, ...bad } as never)).ok, JSON.stringify(bad)).toBe(false);
  fake.fail("appointment_lists.insert", failure("23505"));
  expect(await saveList({ clientId: 7, name: "No-shows", cal: [], who: [], days: 30 })).toEqual({ ok: false, error: "You have a list with this name. Choose another name." });
  fake.ok("appointment_lists.delete", null);
  expect(await deleteList({ id: 5 })).toEqual({ ok: true, data: true });
  expect(fake.one("appointment_lists.delete").filters).toContainEqual(["eq", "id", 5]);
});
