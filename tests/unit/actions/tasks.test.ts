import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { completeTask, createTask, updateTask } from "@/lib/actions/tasks";
import { fake } from "./fake-supabase";

const ME = "11111111-1111-1111-1111-111111111111";
const COLLEAGUE = "22222222-2222-2222-2222-222222222222";
const STRANGER = "33333333-3333-3333-3333-333333333333";

beforeEach(() => {
  fake.reset();
  fake.user = { id: ME };
  fake.ok("tasks.insert", [{ id: 31 }]);
  fake.ok("tasks.update", [{ id: 31 }]);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("creates a task for a contact and returns its id", async () => {
  const result = await createTask({
    client_id: 7,
    title: " Call back ",
    contact_id: 5,
    opportunity_id: 21,
    due_at: "2026-10-09T15:00:00-05:00",
    assignee_user_id: ME,
  });
  expect(result).toEqual({ ok: true, data: { id: 31 } });
  expect(fake.one("tasks.insert").payload).toEqual({
    client_id: 7,
    title: "Call back",
    contact_id: 5,
    opportunity_id: 21,
    due_at: "2026-10-09T15:00:00-05:00",
    assignee_user_id: ME,
  });
});

test("needs a title; the due date must carry a time zone", async () => {
  const result = await createTask({ client_id: 7, title: " ", due_at: "2026-10-09" });
  expect(result).toMatchObject({ ok: false, fieldErrors: { title: expect.any(String), due_at: expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
});

test("an assignee outside the agency team is refused; a colleague is accepted", async () => {
  fake.ok("clients.select", { agency_id: 3 });
  fake.ok("agency_members.select", []);
  const refused = await createTask({ client_id: 7, title: "x", assignee_user_id: STRANGER });
  expect(refused).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { assignee_user_id: "Not a team member for this client" } });
  expect(fake.all("tasks.insert")).toHaveLength(0);

  fake.ok("agency_members.select", [{ user_id: COLLEAGUE, role: "staff" }]);
  fake.ok("client_assignments.select", [{ user_id: COLLEAGUE }]); // staff need an assignment to the client
  expect(await createTask({ client_id: 7, title: "x", assignee_user_id: COLLEAGUE })).toEqual({ ok: true, data: { id: 31 } });
});

test("maps database errors to plain messages", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("tasks.insert", { code: "23503", message: 'violates foreign key constraint "tasks_client_id_contact_id_fkey"' });
  expect(await createTask({ client_id: 7, title: "x", contact_id: 99 })).toMatchObject({ ok: false, error: expect.stringMatching(/linked record/) });
  fake.fail("tasks.insert", { code: "XX000", message: "secret" });
  expect(await createTask({ client_id: 7, title: "x" })).toEqual({ ok: false, error: "Could not save the task. Please try again." });
  expect(log).toHaveBeenCalledOnce();
});

test("create fails when signed out", async () => {
  fake.user = null;
  expect(await createTask({ client_id: 7, title: "x" })).toEqual({ ok: false, error: "Sign in to continue." });
});

test("completes an open task with the current time", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-07T12:00:00Z"));
  expect(await completeTask(31)).toEqual({ ok: true, data: { id: 31 } });
  const call = fake.one("tasks.update");
  expect(call.payload).toEqual({ done_at: "2026-10-07T12:00:00.000Z" });
  expect(call.filters).toEqual(expect.arrayContaining([["eq", "id", 31], ["is", "done_at", null]])); // never re-stamps a done task
});

test("a task that is missing or already done is reported", async () => {
  fake.ok("tasks.update", []);
  expect(await completeTask(31)).toEqual({ ok: false, error: "Task not found or already completed." });
});

test("complete refuses a bad id and a signed-out caller before any query", async () => {
  expect(await completeTask(-1)).toMatchObject({ ok: false, fieldErrors: { id: expect.any(String) } });
  fake.user = null;
  expect(await completeTask(31)).toEqual({ ok: false, error: "Sign in to continue." });
  expect(fake.calls).toHaveLength(0);
});

// ---------------------------------------------------------------- updateTask (Task 86)

test("edits an open task: only the given fields, scoped to the client, never a done task", async () => {
  expect(await updateTask({ client_id: 7, id: 31, title: " Call back ", due_at: "2026-12-01T09:00:00-05:00" })).toEqual({ ok: true, data: { id: 31 } });
  const call = fake.one("tasks.update");
  expect(call.payload).toEqual({ title: "Call back", due_at: "2026-12-01T09:00:00-05:00" });
  expect(call.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 31], ["is", "done_at", null]]));
  expect(fake.all("agency_members.select")).toHaveLength(0); // no assignee given, so no team lookup
});

test("the due date and the assignee can be cleared", async () => {
  await updateTask({ client_id: 7, id: 31, due_at: null, assignee_user_id: null });
  expect(fake.one("tasks.update").payload).toEqual({ due_at: null, assignee_user_id: null });
});

test("an edit checks its input and its assignee before any write", async () => {
  expect(await updateTask({ client_id: 7, id: 31, title: " ", due_at: "2026-12-01" })).toMatchObject({
    ok: false,
    fieldErrors: { title: "Enter a title", due_at: "Use a date and time with a time zone" },
  });
  expect(await updateTask({ client_id: 7, id: 31 })).toEqual({ ok: false, error: "Nothing to change." });
  fake.ok("clients.select", { agency_id: 3 });
  fake.ok("agency_members.select", []);
  expect(await updateTask({ client_id: 7, id: 31, assignee_user_id: STRANGER })).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { assignee_user_id: "Not a team member for this client" },
  });
  expect(fake.all("tasks.update")).toHaveLength(0);
});

test("an edit maps refusals to plain words", async () => {
  fake.ok("tasks.update", []);
  expect(await updateTask({ client_id: 7, id: 31, title: "x" })).toEqual({ ok: false, error: "Task not found or already completed." });
  fake.fail("tasks.update", { code: "CR038", message: "database text" });
  expect(await updateTask({ client_id: 7, id: 31, assignee_user_id: ME })).toEqual({ ok: false, error: "Choose someone who works on this client." });
  fake.fail("tasks.update", { code: "CR020", message: "database text" });
  expect(await updateTask({ client_id: 7, id: 31, title: "4111 1111 1111 1111" })).toEqual({ ok: false, error: "Sensitive number: store it in the vault" });
  fake.user = null;
  expect(await updateTask({ client_id: 7, id: 31, title: "x" })).toEqual({ ok: false, error: "Sign in to continue." });
});
