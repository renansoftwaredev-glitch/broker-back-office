import { afterEach, beforeEach, expect, test, vi } from "vitest";

// The app shell's per-render sharing (Task 99, review I1): getShell reads public.app_shell once per render, and getClient, getMemberRoles,
// getClients, getPackNames and getEntitlements answer from it only when this render's layout asked for it, else make their own read.
// React's server `cache` memoizes per request; the client build vitest loads does not memoize at all, so `cache` stands in here with one
// memo per test: each test is one render.
const render = vi.hoisted(() => ({ memo: new Map<unknown, Map<string, unknown>>() }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache:
    <A extends unknown[], R>(fn: (...args: A) => R) =>
    (...args: A): R => {
      const byFn = render.memo.get(fn) ?? new Map<string, unknown>();
      render.memo.set(fn, byFn);
      const key = JSON.stringify(args);
      if (!byFn.has(key)) byFn.set(key, fn(...args));
      return byFn.get(key) as R;
    },
}));

const USER = "11111111-1111-1111-1111-111111111111";
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => ({ ...fake.client(), auth: { getClaims: async () => ({ data: { claims: { sub: USER, aal: "aal2" } } }) } }) };
});

import { getClient, getClients, getMemberRoles, getPackNames, getShell, type Shell } from "@/lib/data/load";
import { getEntitlements } from "@/lib/plans/entitlements";
import { noEntitlements } from "@/lib/plans/setup";
import { fake } from "../actions/fake-supabase";

const client = (id: number, agency: number, pack: string | null) => ({
  id,
  agency_id: agency,
  name: `Client ${id}`,
  timezone: "America/Chicago",
  pack_key: pack,
  pack_version: pack ? 1 : null,
  status: "active",
  tag_options: ["vip"],
  agencies: { is_demo: false },
});
const SHELL: Shell = {
  clients: [client(3, 1, "hvac"), client(4, 2, "funding")],
  packs: [{ key: "hvac", name: "HVAC" }],
  roles: [
    { agency_id: 1, role: "owner" },
    { agency_id: 2, role: "staff" },
  ],
  entitlements: [{ client_id: 3, all_modules: false, modules: ["automations", "crm", "calendar"], usage: {} }],
  approvals: [],
  open_tasks: 0,
};

beforeEach(() => {
  render.memo.clear();
  fake.reset();
  fake.ok("rpc.app_shell", SHELL);
});
afterEach(() => vi.restoreAllMocks());

test("getClient answers the listed client with the asked id from the shell, and reads no client", async () => {
  await getShell(); // the (app) layout asks first
  expect(await getClient(4)).toEqual({ id: 4, agency_id: 2, name: "Client 4", timezone: "America/Chicago", pack_key: "funding", pack_version: 1, tag_options: ["vip"] });
  expect(await getClient(3)).toMatchObject({ id: 3, agency_id: 1, pack_key: "hvac" });
  expect(fake.all("clients.select")).toHaveLength(0);
  expect(fake.all("rpc.app_shell")).toHaveLength(1); // one call per render
});

test("a client the shell does not list is read on its own, and a client that read cannot see is a 404", async () => {
  await getShell();
  fake.ok("clients.select", null);
  await expect(getClient(9)).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  expect(fake.one("clients.select").filters).toContainEqual(["eq", "id", 9]);
});

test("without the shell in the render, each helper makes its own read", async () => {
  fake.ok("clients.select", { id: 5, agency_id: 1, name: "Own", timezone: "UTC", pack_key: null, pack_version: null, tag_options: [] });
  fake.ok("agency_members.select", [{ agency_id: 1, role: "admin" }]);
  fake.ok("packs.select", [{ key: "hvac", name: "HVAC" }]);
  fake.ok("rpc.client_entitlements", [{ client_id: 5, all_modules: true, modules: [], usage: {} }]);
  expect((await getClient(5)).name).toBe("Own");
  expect(await getMemberRoles()).toEqual([{ agency_id: 1, role: "admin" }]);
  expect(fake.one("agency_members.select").filters).toContainEqual(["eq", "user_id", USER]);
  expect((await getEntitlements(5)).all).toBe(true);
  await getClients();
  await getPackNames();
  expect(fake.all("rpc.app_shell")).toHaveLength(0);
  for (const key of ["clients.select", "agency_members.select", "packs.select", "rpc.client_entitlements"]) expect(fake.all(key).length, key).toBeGreaterThan(0);
});

test("a failed shell logs its code only, and the helpers fall back to their own reads", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.app_shell", { code: "XX000", message: 'permission denied for table "clients" (row 3)' });
  fake.ok("clients.select", { id: 3, agency_id: 1, name: "Read alone", timezone: "UTC", pack_key: "hvac", pack_version: 1, tag_options: [] });
  fake.ok("agency_members.select", [{ agency_id: 1, role: "owner" }]);
  expect(await getShell()).toBeNull();
  expect(log).toHaveBeenCalledWith("could not load the app shell", { code: "XX000" });
  expect(JSON.stringify(log.mock.calls)).not.toContain("permission denied");
  expect((await getClient(3)).name).toBe("Read alone");
  expect(await getMemberRoles()).toEqual([{ agency_id: 1, role: "owner" }]);
});

test("a role this code does not know is dropped, so it grants nothing", async () => {
  fake.ok("rpc.app_shell", { ...SHELL, roles: [...SHELL.roles, { agency_id: 2, role: "superuser" }] });
  expect((await getShell())?.roles).toEqual(SHELL.roles);
  expect(await getMemberRoles()).toEqual(SHELL.roles);
  expect(fake.all("agency_members.select")).toHaveLength(0);
});

test("getEntitlements: a listed client's plan row, a listed client with none (the core only), and an unlisted client's own read", async () => {
  await getShell();
  expect(await getEntitlements(3)).toMatchObject({ client_id: 3, all: false, modules: ["automations", "crm", "calendar"] });
  expect(await getEntitlements(4)).toEqual(noEntitlements(4));
  expect(fake.all("rpc.client_entitlements")).toHaveLength(0);
  fake.ok("rpc.client_entitlements", [{ client_id: 8, all_modules: true, modules: [], usage: {} }]);
  expect((await getEntitlements(8)).all).toBe(true);
  expect(fake.one("rpc.client_entitlements").payload).toEqual({ p_client_ids: [8] });
});
