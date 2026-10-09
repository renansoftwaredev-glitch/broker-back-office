import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import {
  ADMIN_ONLY,
  attempt,
  checkTeam,
  CODE_MESSAGES,
  dbFailure,
  requireAgencyAdmin,
  requireClientAdmin,
  type Supabase,
} from "@/lib/actions/common";
import { fake } from "./fake-supabase";

const ME = "11111111-1111-1111-1111-111111111111";
const COLLEAGUE = "22222222-2222-2222-2222-222222222222";
const db = () => fake.client() as unknown as Supabase;

// What a check ends with: ok, or the failure result it threw.
const outcome = (check: () => Promise<unknown>) =>
  attempt(async () => {
    await check();
    return { ok: true, data: null };
  });

beforeEach(() => {
  fake.reset();
  fake.user = { id: ME };
  fake.ok("clients.select", { agency_id: 3 });
});

// ---------------------------------------------------------------- checkTeam (spec §7.9: who can own or be assigned a record)

test("checkTeam rejects a staff member not assigned to the client", async () => {
  fake.ok("agency_members.select", [{ user_id: COLLEAGUE, role: "staff" }]);
  fake.ok("client_assignments.select", []);
  expect(await outcome(() => checkTeam(db(), ME, 7, { owner_user_id: COLLEAGUE }))).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { owner_user_id: "Not a team member for this client" },
  });
  // the assignment lookup is scoped to the client and the people being checked
  expect(fake.one("client_assignments.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["in", "user_id", [COLLEAGUE]]]));
});

test("checkTeam accepts an admin without an assignment", async () => {
  fake.ok("agency_members.select", [{ user_id: COLLEAGUE, role: "admin" }]);
  fake.ok("client_assignments.select", []);
  expect(await outcome(() => checkTeam(db(), ME, 7, { owner_user_id: COLLEAGUE }))).toEqual({ ok: true, data: null });
});

test("checkTeam accepts staff assigned to the client and refuses someone outside the agency", async () => {
  const STRANGER = "33333333-3333-3333-3333-333333333333";
  fake.ok("agency_members.select", [{ user_id: COLLEAGUE, role: "staff" }]);
  fake.ok("client_assignments.select", [{ user_id: COLLEAGUE }]);
  expect(await outcome(() => checkTeam(db(), ME, 7, { owner_user_id: COLLEAGUE, assignee_user_id: STRANGER }))).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { assignee_user_id: "Not a team member for this client" },
  });
});

// ---------------------------------------------------------------- error codes (spec §9, shifted by one: PF1, TR1)

// Presence, not an exact list: the funding plan (CR020) and the engine (WF***) add codes later.
test("CODE_MESSAGES holds CR005 to CR015 with their exact text, and not CR004", () => {
  expect(CODE_MESSAGES).not.toHaveProperty("CR004");
  expect(CODE_MESSAGES).toMatchObject({
    CR005: "Choose a lost reason. This pipeline requires one.",
    CR006: "That lost reason is not in this client's list.",
    CR007: "Only owners and admins can do this.",
    CR008: "Choose 2 to 10 contacts of this client that are not in the trash.",
    CR009: "The merged contact would have more than 50 tags. Remove some tags first.",
    CR010: "This merge can no longer be undone. It was already undone, a contact was deleted permanently, or the kept contact is in the trash.",
    CR011: "The agency needs at least one owner.",
    CR012: "Only an owner can give, change or remove the owner role.",
    CR013: "Select 100,000 records or fewer.",
    CR014: "Exports are limited to 100,000 rows. Narrow the filter or export in parts.",
    CR015: "This bulk action has already finished or was cancelled.",
  });
  expect(CODE_MESSAGES.CR007).toBe(ADMIN_ONLY);
});

test.each(Object.entries(CODE_MESSAGES))("dbFailure maps %s to its message", (code, message) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(dbFailure({ code, message: "database text" }, "do it").result).toEqual({ ok: false, error: message });
  expect(log).not.toHaveBeenCalled();
  log.mockRestore();
});

// ---------------------------------------------------------------- requireClientAdmin

test("requireClientAdmin refuses staff with ADMIN_ONLY", async () => {
  fake.ok("agency_members.select", { role: "staff" });
  expect(await outcome(() => requireClientAdmin(db(), ME, 7))).toEqual({ ok: false, error: ADMIN_ONLY });
  expect(fake.one("clients.select").filters).toContainEqual(["eq", "id", 7]);
  expect(fake.one("agency_members.select").filters).toEqual(expect.arrayContaining([["eq", "agency_id", 3], ["eq", "user_id", ME]]));
});

test("requireClientAdmin lets owners and admins through, and refuses a client the caller cannot see", async () => {
  fake.ok("agency_members.select", { role: "owner" });
  expect(await outcome(() => requireClientAdmin(db(), ME, 7))).toEqual({ ok: true, data: null });
  fake.ok("agency_members.select", { role: "admin" });
  expect(await outcome(() => requireClientAdmin(db(), ME, 7))).toEqual({ ok: true, data: null });
  fake.ok("agency_members.select", null);
  expect(await outcome(() => requireClientAdmin(db(), ME, 7))).toEqual({ ok: false, error: ADMIN_ONLY });
  fake.ok("clients.select", null);
  expect(await outcome(() => requireClientAdmin(db(), ME, 7))).toEqual({ ok: false, error: ADMIN_ONLY });
});

// ---------------------------------------------------------------- requireAgencyAdmin (A16)

test("requireAgencyAdmin refuses a staff-only caller with ADMIN_ONLY", async () => {
  fake.ok("agency_members.select", [{ agency_id: 1, role: "staff" }]);
  expect(await outcome(() => requireAgencyAdmin(db(), ME))).toEqual({ ok: false, error: ADMIN_ONLY });
  expect(fake.one("agency_members.select").filters).toContainEqual(["eq", "user_id", ME]);
});

test("requireAgencyAdmin returns the agency that an owner of one and staff of another administers", async () => {
  fake.ok("agency_members.select", [{ agency_id: 1, role: "owner" }, { agency_id: 2, role: "staff" }]);
  expect(await requireAgencyAdmin(db(), ME)).toEqual({ agencyId: 1 });
});

test("requireAgencyAdmin refuses an admin of two agencies", async () => {
  fake.ok("agency_members.select", [{ agency_id: 1, role: "admin" }, { agency_id: 2, role: "owner" }]);
  expect(await outcome(() => requireAgencyAdmin(db(), ME))).toEqual({
    ok: false,
    error: "Your account administers more than one agency, which is not supported yet.",
  });
});
