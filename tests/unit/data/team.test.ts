import { beforeEach, expect, test, vi } from "vitest";

// server-only throws outside a Next.js server build (PF29).
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
const service = vi.hoisted(() => ({ admin: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => service.admin }));

import { getClientTeam } from "@/lib/data/team";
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
  fake.ok("agency_members.select", [
    { user_id: OWNER, role: "owner" },
    { user_id: ADMIN, role: "admin" },
    { user_id: ASSIGNED, role: "staff" },
    { user_id: UNASSIGNED, role: "staff" },
  ]);
  fake.ok("client_assignments.select", [{ user_id: ASSIGNED }]);
});

test("getClientTeam lists owners, admins and assigned staff only", async () => {
  expect(await getClientTeam(7)).toEqual([
    { userId: OWNER, email: "person0@example.com", role: "owner" },
    { userId: ADMIN, email: "person1@example.com", role: "admin" },
    { userId: ASSIGNED, email: "person2@example.com", role: "staff" },
  ]);
  // read through row-level security, scoped to the client and its agency
  expect(fake.one("clients.select").filters).toContainEqual(["eq", "id", 7]);
  expect(fake.one("agency_members.select").filters).toContainEqual(["eq", "agency_id", 3]);
  expect(fake.one("client_assignments.select").filters).toContainEqual(["eq", "client_id", 7]);
});

test("a client the caller cannot see has no team, and no email is read", async () => {
  fake.ok("clients.select", null);
  expect(await getClientTeam(7)).toEqual([]);
  expect(admin.calls).toHaveLength(0);
});

test("a failed read stops before the service role reads any email", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("agency_members.select", { code: "XX000", message: "boom" });
  await expect(getClientTeam(7)).rejects.toThrow();
  expect(admin.calls).toHaveLength(0);
});
