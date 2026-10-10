import { afterEach, beforeEach, expect, test, vi } from "vitest";

const supabase = vi.hoisted(() => ({
  user: { id: "user-1" } as { id: string } | null,
  memberships: [{ agency_id: 7 }] as { agency_id: number }[],
  membershipError: null as { code?: string; message?: string } | null,
  rpcResult: { data: 42, error: null } as { data: number | null; error: { code?: string; message?: string } | null },
  rpc: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabase: async () => ({
    auth: { getUser: async () => ({ data: { user: supabase.user } }) },
    from: () => ({ select: () => ({ eq: async () => ({ data: supabase.membershipError ? null : supabase.memberships, error: supabase.membershipError }) }) }),
    rpc: supabase.rpc,
  }),
}));

// revalidatePath only works inside a running Next request; here it is a spy.
const revalidate = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath: revalidate }));

import { createClientWithPack } from "@/lib/actions/clients";

const valid = {
  name: "Acme HVAC",
  timezone: "America/Chicago",
  location: { name: "Main office", address: "1 Main St", phone: "+15125550100" },
  packKey: "hvac",
  packVersion: 1,
};

beforeEach(() => {
  revalidate.mockReset();
  supabase.user = { id: "user-1" };
  supabase.memberships = [{ agency_id: 7 }];
  supabase.membershipError = null;
  supabase.rpcResult = { data: 42, error: null };
  supabase.rpc.mockReset();
  supabase.rpc.mockImplementation(async () => supabase.rpcResult);
});

afterEach(() => {
  vi.restoreAllMocks(); // puts back the console.error spy
});

test("creates the client in the caller's agency with one database call", async () => {
  expect(await createClientWithPack(valid)).toEqual({ ok: true, data: { clientId: 42 } });
  expect(supabase.rpc).toHaveBeenCalledOnce();
  expect(supabase.rpc).toHaveBeenCalledWith("create_client_with_pack", {
    p_agency_id: 7,
    p_name: "Acme HVAC",
    p_timezone: "America/Chicago",
    p_location: { name: "Main office", address: "1 Main St", phone: "+15125550100" },
    p_pack_key: "hvac",
    p_pack_version: 1,
  });
});

test("a created client refreshes the layout (the sidebar's client list), a failed create does not", async () => {
  await createClientWithPack(valid);
  expect(revalidate).toHaveBeenCalledOnce();
  expect(revalidate).toHaveBeenCalledWith("/", "layout");
  revalidate.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  supabase.rpcResult = { data: null, error: { code: "XX000", message: "boom" } };
  await createClientWithPack(valid);
  await createClientWithPack({ ...valid, name: "" });
  expect(revalidate).not.toHaveBeenCalled();
});

test("blank optional location fields become null; UTC is accepted", async () => {
  await createClientWithPack({ ...valid, timezone: "UTC", location: { name: "HQ", address: "", phone: "" } });
  expect(supabase.rpc.mock.calls[0]?.[1]).toMatchObject({
    p_timezone: "UTC",
    p_location: { name: "HQ", address: null, phone: null },
  });
});

test("rejects bad input with a message per field and never calls the database", async () => {
  const result = await createClientWithPack({
    name: "  ",
    timezone: "Mars/Olympus",
    location: { name: "", phone: "555" },
    packKey: "Bad Key",
    packVersion: 0,
  });
  expect(result).toMatchObject({ ok: false, fieldErrors: expect.any(Object) });
  if (result.ok) return;
  expect(Object.keys(result.fieldErrors ?? {}).sort()).toEqual(
    ["location.name", "location.phone", "name", "packKey", "packVersion", "timezone"],
  );
  expect(supabase.rpc).not.toHaveBeenCalled();
});

test("rejects a fractional pack version", async () => {
  const result = await createClientWithPack({ ...valid, packVersion: 1.5 });
  expect(result).toMatchObject({ ok: false, fieldErrors: { packVersion: expect.any(String) } });
});

// FR56: credit repair is on hold (FR55); the form does not offer its pack, and the action refuses it before any database call.
test("refuses the credit-repair pack while credit repair is on hold", async () => {
  const result = await createClientWithPack({ ...valid, packKey: "credit-repair" });
  expect(result).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { packKey: "Choose a pack" } });
  expect(supabase.rpc).not.toHaveBeenCalled();
  expect(await createClientWithPack({ ...valid, packKey: "funding" })).toEqual({ ok: true, data: { clientId: 42 } });
});

test.each([
  ["no agency", [], /No agency found/],
  ["several agencies", [{ agency_id: 1 }, { agency_id: 2 }], /more than one agency/],
])("fails for a user with %s", async (_label, memberships, message) => {
  supabase.memberships = memberships;
  const result = await createClientWithPack(valid);
  expect(result).toMatchObject({ ok: false, error: expect.stringMatching(message) });
  expect(supabase.rpc).not.toHaveBeenCalled();
});

test("fails when signed out", async () => {
  supabase.user = null;
  expect(await createClientWithPack(valid)).toMatchObject({ ok: false, error: "Sign in to create a client." });
  expect(supabase.rpc).not.toHaveBeenCalled();
});

test.each([
  [{ code: "P0001", message: "pack not found" }, "That pack does not exist."],
  [{ code: "23514", message: 'violates check constraint "locations_phone_check"' }, /international format/],
])("maps database error %j to a plain message", async (dbError, expected) => {
  supabase.rpcResult = { data: null, error: dbError };
  const result = await createClientWithPack(valid);
  expect(result).toMatchObject({ ok: false, error: expected });
});

test("createClientWithPack shows 'Only owners and admins can create clients.' on 42501", async () => {
  // staff, or a session without MFA: the clients insert policy is owner/admin-only (Task 19)
  supabase.rpcResult = { data: null, error: { code: "42501", message: 'new row violates row-level security policy for table "clients"' } };
  expect(await createClientWithPack(valid)).toEqual({ ok: false, error: "Only owners and admins can create clients." });
});

test("an unknown database error does not leak its text", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  supabase.rpcResult = { data: null, error: { code: "XX000", message: 'relation "secret_table" exploded' } };
  const result = await createClientWithPack(valid);
  expect(result).toEqual({ ok: false, error: "Could not create the client. Please try again." });
  expect(log).toHaveBeenCalledOnce(); // the real error is logged server-side
});

test("a failed agency lookup returns a plain message and never calls the database", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  supabase.membershipError = { code: "XX000", message: 'permission denied for table "agency_members"' };
  const result = await createClientWithPack(valid);
  expect(result).toEqual({ ok: false, error: "Could not create the client. Please try again." });
  expect(supabase.rpc).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledOnce();
});
