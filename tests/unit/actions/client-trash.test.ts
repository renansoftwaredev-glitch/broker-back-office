import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
// revalidatePath only works inside a running Next request; here it is a spy.
const revalidate = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath: revalidate }));

import { deleteClient, restoreClient } from "@/lib/actions/clients";
import { CLIENT_PURGE_DAYS, deletedWords, deleteWarning } from "@/lib/clients/trash";
import { failure, fake } from "./fake-supabase";

// Ruling EN100: an owner deletes a client by typing its name, and restores it from Deleted. The database decides who may (CR007 for
// anyone but an owner of the client's agency, then MFA) and whether the name matches (CR036); the actions pass the caller's words on.
const OWNER_ONLY = "Only an owner can delete or restore a client.";
const NAME = "Type the client's name exactly as it is shown.";

beforeEach(() => {
  fake.reset();
  revalidate.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
});

test("an owner deletes a client by its name: one call, then the layout (the sidebar's client list) refreshes", async () => {
  fake.ok("rpc.client_delete", null);
  expect(await deleteClient({ id: 7, name: "  Acme Plumbing " })).toEqual({ ok: true, data: null });
  expect(fake.one("rpc.client_delete").payload).toEqual({ p_client_id: 7, p_name: "Acme Plumbing" });
  expect(fake.calls.map((c) => c.key)).toEqual(["rpc.client_delete"]);
  expect(revalidate).toHaveBeenCalledOnce();
  expect(revalidate).toHaveBeenCalledWith("/", "layout");
});

test("a name that does not match is an error on the name field; nothing refreshes", async () => {
  fake.fail("rpc.client_delete", failure("CR036"));
  expect(await deleteClient({ id: 7, name: "Acme" })).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { name: NAME } });
  expect(revalidate).not.toHaveBeenCalled();
});

test("anyone but an owner is told only an owner can; no MFA or a client out of reach says to sign in again", async () => {
  fake.fail("rpc.client_delete", failure("CR007"));
  expect(await deleteClient({ id: 7, name: "Acme Plumbing" })).toEqual({ ok: false, error: OWNER_ONLY });
  fake.fail("rpc.client_restore", failure("CR007"));
  expect(await restoreClient({ id: 7 })).toEqual({ ok: false, error: OWNER_ONLY });
  fake.fail("rpc.client_delete", failure("42501"));
  expect(await deleteClient({ id: 7, name: "Acme Plumbing" })).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
  expect(revalidate).not.toHaveBeenCalled();
});

test("any other failure is said plainly and logged by its code only", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.client_delete", failure("XX000", 'relation "secret_table" exploded'));
  expect(await deleteClient({ id: 7, name: "Acme Plumbing" })).toEqual({ ok: false, error: "Could not delete the client. Please try again." });
  fake.fail("rpc.client_restore", failure("XX000", 'relation "secret_table" exploded'));
  expect(await restoreClient({ id: 7 })).toEqual({ ok: false, error: "Could not restore the client. Please try again." });
  expect(JSON.stringify(log.mock.calls)).toContain("XX000");
});

test("bad input is refused before any call", async () => {
  expect(await deleteClient({ id: 7, name: "   " })).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { name: "Type the client's name" } });
  expect(await deleteClient({ id: 0, name: "Acme" })).toMatchObject({ ok: false, fieldErrors: { id: expect.any(String) } });
  expect(await restoreClient({ id: -1 })).toMatchObject({ ok: false, fieldErrors: { id: expect.any(String) } });
  expect(fake.calls).toEqual([]);
});

test("signed out, nothing is called", async () => {
  fake.user = null;
  expect(await deleteClient({ id: 7, name: "Acme Plumbing" })).toEqual({ ok: false, error: "Sign in to continue." });
  expect(await restoreClient({ id: 7 })).toEqual({ ok: false, error: "Sign in to continue." });
  expect(fake.calls).toEqual([]);
});

test("restore brings a client back with one call and refreshes the layout", async () => {
  fake.ok("rpc.client_restore", null);
  expect(await restoreClient({ id: 9 })).toEqual({ ok: true, data: null });
  expect(fake.one("rpc.client_restore").payload).toEqual({ p_client_id: 9 });
  expect(revalidate).toHaveBeenCalledWith("/", "layout");
});

// ---- the words (EN100)

test("the confirmation says what goes, when, and what to type", () => {
  expect(CLIENT_PURGE_DAYS).toBe(30);
  expect(deleteWarning("Acme Plumbing")).toBe(
    "This removes Acme Plumbing and everything in it — contacts, deals, tasks, workflows and connections — from every list now, and permanently after 30 days. Type the client's name to confirm.",
  );
});

test("the Deleted view says when a client was deleted and when it goes for good, or why it is kept", () => {
  expect(deletedWords({ deleted_at: "2026-10-12T17:05:00.123456+00:00", purge_on: "2026-11-12", kept_reason: null })).toBe(
    "Deleted on Oct 12, 2026 · removed for good on Nov 12, 2026",
  );
  expect(deletedWords({ deleted_at: "2026-10-12T23:30:00+00:00", purge_on: "2026-11-12", kept_reason: "Kept: it holds signed authorizations that are kept on purpose" })).toBe(
    "Deleted on Oct 12, 2026 · Kept: it holds signed authorizations that are kept on purpose",
  );
});
