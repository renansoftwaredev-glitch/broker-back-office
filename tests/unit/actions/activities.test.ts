import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { addNote } from "@/lib/actions/activities";
import { fake } from "./fake-supabase";

const ME = "11111111-1111-1111-1111-111111111111";
const STRANGER = "33333333-3333-3333-3333-333333333333";

beforeEach(() => {
  fake.reset();
  fake.user = { id: ME };
  fake.ok("activities.insert", [{ id: 41 }]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("adds a note to a contact, written by the signed-in user", async () => {
  const result = await addNote({ client_id: 7, contact_id: 5, body: "  Asked for a quote.  " });
  expect(result).toEqual({ ok: true, data: { id: 41 } });
  expect(fake.one("activities.insert").payload).toEqual({
    client_id: 7,
    contact_id: 5,
    type: "note",
    body: { text: "Asked for a quote." },
    actor_user_id: ME,
  });
});

test("the author comes from the session, never from the input", async () => {
  await addNote({ client_id: 7, opportunity_id: 21, body: "x", actor_user_id: STRANGER, type: "call" } as never);
  expect(fake.one("activities.insert").payload).toMatchObject({ opportunity_id: 21, type: "note", actor_user_id: ME });
});

test("a note belongs to a contact or an opportunity, and has text", async () => {
  expect(await addNote({ client_id: 7, body: " " })).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { body: "Enter a note", contact_id: "Choose a contact or opportunity" },
  });
  expect(await addNote({ client_id: 7, contact_id: 5, body: " " })).toMatchObject({ ok: false, fieldErrors: { body: "Enter a note" } });
  expect(await addNote({ client_id: 7, body: "x" })).toMatchObject({ ok: false, fieldErrors: { contact_id: expect.any(String) } });
  expect(await addNote({ client_id: 7, body: "x".repeat(10001), contact_id: 5 })).toMatchObject({ ok: false, fieldErrors: { body: expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
});

test("maps database errors to plain messages", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("activities.insert", { code: "23503", message: "violates foreign key constraint" });
  expect(await addNote({ client_id: 7, contact_id: 99, body: "x" })).toMatchObject({ ok: false, error: expect.stringMatching(/linked record/) });
  fake.fail("activities.insert", { code: "XX000", message: "secret" });
  expect(await addNote({ client_id: 7, contact_id: 5, body: "x" })).toEqual({ ok: false, error: "Could not save the note. Please try again." });
  expect(log).toHaveBeenCalledOnce();
});

test("fails when signed out", async () => {
  fake.user = null;
  expect(await addNote({ client_id: 7, contact_id: 5, body: "x" })).toEqual({ ok: false, error: "Sign in to continue." });
});
