import { afterEach, beforeEach, expect, test, vi } from "vitest";

type DbError = { code?: string; message?: string };
const supabase = vi.hoisted(() => ({
  user: { id: "user-1" } as { id: string } | null,
  aal: "aal2", // SEC-1 fix round 1 (M6): the session's assurance level
  memberships: [{ agency_id: 7 }] as { agency_id: number }[],
  membershipError: null as DbError | null,
  // The stored pack row the action reads for its internal flag (null: no such pack); the match filter it was read with.
  pack: { data: { definition: {} }, error: null } as { data: { definition: unknown } | null; error: DbError | null },
  packMatch: vi.fn(),
  rpcResult: { data: 42, error: null } as { data: number | null; error: DbError | null },
  // What client_plan_set and client_internal_set answer (the create call answers rpcResult).
  planResult: { data: true, error: null } as { data: boolean | null; error: DbError | null },
  rpc: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabase: async () => ({
    auth: { getClaims: async () => ({ data: supabase.user ? { claims: { sub: supabase.user.id, aal: supabase.aal } } : null }) }, // SEC-1: aal2 claims
    from: (table: string) => ({
      select: () =>
        table === "packs"
          ? { match: (filter: unknown) => ({ maybeSingle: async () => (supabase.packMatch(filter), supabase.pack) }) }
          : { eq: async () => ({ data: supabase.membershipError ? null : supabase.memberships, error: supabase.membershipError }) },
    }),
    rpc: supabase.rpc,
  }),
}));

// revalidatePath only works inside a running Next request; here it is a spy.
const revalidate = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath: revalidate }));

import { createClientWithPack } from "@/lib/actions/clients";
import { CODE_MESSAGES, MFA_WORDS } from "@/lib/actions/common";

const valid = {
  name: "Acme HVAC",
  timezone: "America/Chicago",
  location: { name: "Main office", address: "1 Main St", phone: "+15125550100" },
  packKey: "hvac",
  packVersion: 1,
  planKey: "starter" as const,
};
// What a browser could send that the type does not allow.
const unchecked = (input: object) => input as Parameters<typeof createClientWithPack>[0];
const calls = (name: string) => supabase.rpc.mock.calls.filter(([called]) => called === name);

beforeEach(() => {
  revalidate.mockReset();
  supabase.user = { id: "user-1" };
  supabase.aal = "aal2";
  supabase.memberships = [{ agency_id: 7 }];
  supabase.membershipError = null;
  supabase.pack = { data: { definition: {} }, error: null };
  supabase.packMatch.mockReset();
  supabase.rpcResult = { data: 42, error: null };
  supabase.planResult = { data: true, error: null };
  supabase.rpc.mockReset();
  supabase.rpc.mockImplementation(async (name: string) => (name === "create_client_with_pack" ? supabase.rpcResult : supabase.planResult));
});

afterEach(() => {
  vi.restoreAllMocks(); // puts back the console.error spy
});

test("creates the client in the caller's agency with one create call, then sets its plan", async () => {
  expect(await createClientWithPack(valid)).toEqual({ ok: true, data: { clientId: 42, planSet: true, outcome: "plan" } });
  expect(supabase.rpc).toHaveBeenCalledTimes(2);
  expect(supabase.rpc).toHaveBeenNthCalledWith(1, "create_client_with_pack", {
    p_agency_id: 7,
    p_name: "Acme HVAC",
    p_timezone: "America/Chicago",
    p_location: { name: "Main office", address: "1 Main St", phone: "+15125550100" },
    p_pack_key: "hvac",
    p_pack_version: 1,
  });
});

test("a new client is put on its plan with the plan fee", async () => {
  expect(await createClientWithPack({ ...valid, planKey: "growth" })).toEqual({ ok: true, data: { clientId: 42, planSet: true, outcome: "plan" } });
  expect(supabase.rpc).toHaveBeenNthCalledWith(2, "client_plan_set", { p_client_id: 42, p_plan_key: "growth", p_addons: [], p_ai_tier: null, p_use_plan_fee: true });
  expect(calls("client_internal_set")).toHaveLength(0);
});

test("a failed plan call still returns the client, with planSet false, and logs only its code", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  supabase.planResult = { data: null, error: { code: "XX000", message: 'relation "secret_table" exploded' } };
  expect(await createClientWithPack(valid)).toEqual({ ok: true, data: { clientId: 42, planSet: false, outcome: "plan" } });
  expect(log).toHaveBeenCalledOnce();
  expect(JSON.stringify(log.mock.calls)).toContain("XX000");
  expect(JSON.stringify(log.mock.calls)).not.toContain("secret_table");
  expect(revalidate).toHaveBeenCalledOnce(); // the client exists, so the sidebar's list must refresh
});

test("a plan outside the three is refused before any call", async () => {
  const result = await createClientWithPack(unchecked({ ...valid, planKey: "gold" }));
  expect(result).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { planKey: "Choose a plan" } });
  expect((await createClientWithPack(unchecked({ ...valid, planKey: undefined }))).ok).toBe(false);
  expect(supabase.rpc).not.toHaveBeenCalled();
  expect(supabase.packMatch).not.toHaveBeenCalled();
});

// PL12: a client made on an internal pack is one of Trifecta's own accounts and never gets a plan fee, so its plan is not set; an owner
// marks it as an own account instead. The pack's flag is read from its stored row, never from what the browser sent.
test("a client on an internal pack is marked as an own account and gets no plan", async () => {
  supabase.pack = { data: { definition: { internal: true } }, error: null };
  expect(await createClientWithPack({ ...valid, packKey: "funding" })).toEqual({ ok: true, data: { clientId: 42, planSet: true, outcome: "own" } });
  expect(supabase.packMatch).toHaveBeenCalledWith({ key: "funding", version: 1 });
  expect(supabase.rpc).toHaveBeenCalledTimes(2);
  expect(supabase.rpc).toHaveBeenNthCalledWith(2, "client_internal_set", { p_client_id: 42, p_internal: true });
  expect(calls("client_plan_set")).toHaveLength(0);
});

test("an admin's client on an internal pack is created, planSet is false, and only the refusal's code is logged", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  supabase.pack = { data: { definition: { internal: true } }, error: null };
  supabase.planResult = { data: null, error: { code: "PL003", message: "Only an owner can mark an account as the platform's own." } };
  expect(await createClientWithPack({ ...valid, packKey: "funding" })).toEqual({ ok: true, data: { clientId: 42, planSet: false, outcome: "own" } });
  expect(calls("client_plan_set")).toHaveLength(0); // never falls back to a plan and its fee
  expect(log).toHaveBeenCalledOnce();
  expect(JSON.stringify(log.mock.calls)).toContain("PL003");
  expect(JSON.stringify(log.mock.calls)).not.toContain("Only an owner"); // the code, not the database's message
  expect(revalidate).toHaveBeenCalledOnce();
});

test("the pack's internal flag comes from the stored pack, not from the input", async () => {
  // a browser claiming the pack is internal does not stop the plan: the stored definition has no such flag
  expect(await createClientWithPack(unchecked({ ...valid, internal: true, definition: { internal: true } }))).toEqual({ ok: true, data: { clientId: 42, planSet: true, outcome: "plan" } });
  expect(calls("client_plan_set")).toHaveLength(1);
  expect(calls("client_internal_set")).toHaveLength(0);
  // only internal: true counts in a stored definition (FR33)
  supabase.rpc.mockClear();
  supabase.pack = { data: { definition: { internal: "true" } }, error: null };
  await createClientWithPack(valid);
  expect(calls("client_plan_set")).toHaveLength(1);
});

test("a failed read of the pack creates nothing", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  supabase.pack = { data: null, error: { code: "XX000", message: 'permission denied for table "packs"' } };
  expect(await createClientWithPack(valid)).toEqual({ ok: false, error: "Could not create the client. Please try again." });
  expect(supabase.rpc).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledOnce();
  expect(JSON.stringify(log.mock.calls)).toContain("XX000");
  expect(JSON.stringify(log.mock.calls)).not.toContain("permission denied");
});

test("a pack with no stored row is left to the create call, which refuses it", async () => {
  supabase.pack = { data: null, error: null };
  supabase.rpcResult = { data: null, error: { code: "P0001", message: "pack not found" } };
  expect(await createClientWithPack(valid)).toEqual({ ok: false, error: "That pack does not exist." });
  expect(supabase.rpc).toHaveBeenCalledOnce();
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
  const result = await createClientWithPack(unchecked({
    name: "  ",
    timezone: "Mars/Olympus",
    location: { name: "", phone: "555" },
    packKey: "Bad Key",
    packVersion: 0,
    planKey: "gold",
  }));
  expect(result).toMatchObject({ ok: false, fieldErrors: expect.any(Object) });
  if (result.ok) return;
  expect(Object.keys(result.fieldErrors ?? {}).sort()).toEqual(
    ["location.name", "location.phone", "name", "packKey", "packVersion", "planKey", "timezone"],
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
  expect(await createClientWithPack({ ...valid, packKey: "funding" })).toEqual({ ok: true, data: { clientId: 42, planSet: true, outcome: "plan" } });
});

// Audit Task 1: the med-spa pack serves audits and proposals only, so the form leaves it out like a held pack, and the database's own
// refusal (BA006, the healthcare guard on clients) reads as one plain sentence.
test("refuses the med-spa pack, and the database's healthcare refusal reads BA006's message", async () => {
  expect(await createClientWithPack({ ...valid, packKey: "med-spa" })).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { packKey: "Choose a pack" } });
  expect(supabase.rpc).not.toHaveBeenCalled();
  supabase.rpcResult = { data: null, error: { code: "BA006", message: "This pack needs the healthcare setup first." } };
  expect(await createClientWithPack(valid)).toEqual({ ok: false, error: "This pack needs the healthcare setup first." });
  expect(CODE_MESSAGES.BA006).toBe("This pack needs the healthcare setup first.");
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

test("SEC-1 fix round 1 (M6): a password-only session (aal1) is refused before anything is read or called", async () => {
  supabase.aal = "aal1";
  expect(await createClientWithPack(valid)).toEqual({ ok: false, error: MFA_WORDS });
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
  expect(log).toHaveBeenCalledOnce(); // the real error is logged server-side, as its code only
  expect(JSON.stringify(log.mock.calls)).toContain("XX000");
  expect(JSON.stringify(log.mock.calls)).not.toContain("secret_table");
  expect(supabase.rpc).toHaveBeenCalledOnce(); // no client, so no plan call
});

test("a failed agency lookup returns a plain message and never calls the database", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  supabase.membershipError = { code: "XX000", message: 'permission denied for table "agency_members"' };
  const result = await createClientWithPack(valid);
  expect(result).toEqual({ ok: false, error: "Could not create the client. Please try again." });
  expect(supabase.rpc).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledOnce();
  expect(JSON.stringify(log.mock.calls)).toContain("XX000");
  expect(JSON.stringify(log.mock.calls)).not.toContain("agency_members");
});
