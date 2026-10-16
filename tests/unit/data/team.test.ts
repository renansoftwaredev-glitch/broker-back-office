import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
const service = vi.hoisted(() => ({ admin: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => service.admin }));
// The signed-in user comes from the session's claims, which the fake client does not have.
vi.mock("@/lib/data/load", async (load) => ({ ...(await load<typeof import("@/lib/data/load")>()), getUserId: async () => "99999999-9999-9999-9999-999999999999" }));

import { getAgencyTeam, getClientTeam } from "@/lib/data/team";
import { fake } from "../actions/fake-supabase";
import { fakeAdmin } from "../team/fake-admin";

const OWNER = "11111111-1111-1111-1111-111111111111";
const ADMIN = "55555555-5555-5555-5555-555555555555";
const ASSIGNED = "44444444-4444-4444-4444-444444444444";
const UNASSIGNED = "77777777-7777-7777-7777-777777777777";

let admin: ReturnType<typeof fakeAdmin>;

beforeEach(() => {
  fake.reset();
  admin = fakeAdmin(
    [OWNER, ADMIN, ASSIGNED, UNASSIGNED].map((id, i) => ({ id, email: `person${i}@example.com`, email_confirmed_at: "2026-10-01T00:00:00Z" })),
  );
  service.admin = admin.client;
  fake.ok("clients.select", { agency_id: 3 });
  // each member with their assignment to the client (an embed filtered to it, Task 99)
  fake.ok("agency_members.select", [
    { user_id: OWNER, role: "owner", client_assignments: [] },
    { user_id: ADMIN, role: "admin", client_assignments: [] },
    { user_id: ASSIGNED, role: "staff", client_assignments: [{ client_id: 7 }] },
    { user_id: UNASSIGNED, role: "staff", client_assignments: [] },
  ]);
});

test("getClientTeam lists owners, admins and assigned staff only", async () => {
  expect(await getClientTeam(7)).toEqual([
    { userId: OWNER, email: "person0@example.com", role: "owner" },
    { userId: ADMIN, email: "person1@example.com", role: "admin" },
    { userId: ASSIGNED, email: "person2@example.com", role: "staff" },
  ]);
  // read through row-level security in one query, scoped to the client's agency, with the assignments to this client only
  expect(fake.one("clients.select").filters).toContainEqual(["eq", "id", 7]);
  expect(fake.one("agency_members.select").filters).toContainEqual(["eq", "agency_id", 3]);
  expect(fake.one("agency_members.select").filters).toContainEqual(["eq", "client_assignments.client_id", 7]);
  expect(fake.all("client_assignments.select")).toHaveLength(0);
});

// The client is getClient's (one read per render, shared with the page), so a client the caller cannot see is its 404, as on the page.
test("a client the caller cannot see is a 404, and no email is read", async () => {
  fake.ok("clients.select", null);
  await expect(getClientTeam(7)).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  expect(admin.calls).toHaveLength(0);
});

// RO4: the emails come from one getUserById per member, in parallel; the admin API never lists every account of the project.
test("the emails are read one member at a time, never by listing every account", async () => {
  await getClientTeam(7);
  expect(admin.fns.listUsers).not.toHaveBeenCalled();
  expect(admin.calls.map((c) => [c.name, c.args[0]])).toEqual([
    ["getUserById", OWNER],
    ["getUserById", ADMIN],
    ["getUserById", ASSIGNED],
  ]);
});

test("a member with no account gets an empty email; any other Auth failure stops the page", async () => {
  admin.users.splice(admin.users.findIndex((u) => u.id === ADMIN), 1); // the account is gone, the membership is still there
  expect((await getClientTeam(7)).map((m) => [m.userId, m.email])).toEqual([
    [OWNER, "person0@example.com"],
    [ADMIN, ""],
    [ASSIGNED, "person2@example.com"],
  ]);
  admin.next("getUserById", { data: { user: null }, error: { code: "unexpected_failure", message: "boom", status: 500 } });
  await expect(getClientTeam(7)).rejects.toMatchObject({ code: "unexpected_failure" });
});

test("a failed read stops before the service role reads any email", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("agency_members.select", { code: "XX000", message: "boom" });
  await expect(getClientTeam(7)).rejects.toThrow();
  expect(admin.calls).toHaveLength(0);
});

// ---------------------------------------------------------------- getAgencyTeam (A24: the Team and Audit log pages)

test("getAgencyTeam lists every member of the administered agency with email, role, client ids and confirmed", async () => {
  admin.users.find((u) => u.id === UNASSIGNED)!.email_confirmed_at = null; // invited, never accepted
  fake.okOnce("agency_members.select", [{ agency_id: 3, role: "admin" }, { agency_id: 8, role: "staff" }]); // the caller's memberships
  fake.okOnce("agency_members.select", [
    { id: 24, user_id: UNASSIGNED, role: "staff" },
    { id: 23, user_id: ASSIGNED, role: "staff" },
    { id: 22, user_id: ADMIN, role: "admin" },
    { id: 21, user_id: OWNER, role: "owner" },
  ]);
  fake.ok("client_assignments.select", [
    { user_id: ASSIGNED, client_id: 9 },
    { user_id: ASSIGNED, client_id: 7 },
  ]);
  expect(await getAgencyTeam()).toEqual({
    agencyId: 3,
    members: [
      { memberId: 21, userId: OWNER, email: "person0@example.com", role: "owner", clientIds: [], confirmed: true },
      { memberId: 22, userId: ADMIN, email: "person1@example.com", role: "admin", clientIds: [], confirmed: true },
      { memberId: 23, userId: ASSIGNED, email: "person2@example.com", role: "staff", clientIds: [7, 9], confirmed: true },
      { memberId: 24, userId: UNASSIGNED, email: "person3@example.com", role: "staff", clientIds: [], confirmed: false },
    ],
  });
  // read through row-level security, scoped to the agency the caller administers (not the one where they are staff)
  expect(fake.all("agency_members.select")[1]!.filters).toContainEqual(["eq", "agency_id", 3]);
  expect(fake.one("client_assignments.select").filters).toContainEqual(["eq", "agency_id", 3]);
  // RO4: one getUserById per member, never a listing of every account
  expect(admin.fns.listUsers).not.toHaveBeenCalled();
  expect(admin.fns.getUserById).toHaveBeenCalledTimes(4);
});

test("getAgencyTeam refuses a staff caller before the service role reads any email", async () => {
  fake.okOnce("agency_members.select", [{ agency_id: 3, role: "staff" }]);
  await expect(getAgencyTeam()).rejects.toThrow();
  expect(admin.calls).toHaveLength(0);
});
