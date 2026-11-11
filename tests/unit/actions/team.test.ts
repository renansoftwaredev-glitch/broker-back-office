import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
const service = vi.hoisted(() => ({ admin: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => service.admin }));

import { ADMIN_ONLY, CODE_MESSAGES } from "@/lib/actions/common";
import { changeMemberRole, inviteMember, removeMember, setAssignments } from "@/lib/actions/team";
import { fakeAdmin } from "../team/fake-admin";
import { fake } from "./fake-supabase";

const ME = "11111111-1111-1111-1111-111111111111";
const EMAIL = "ann@example.com";
const staffInvite = { email: EMAIL, role: "staff" as const, clientIds: [3, 4] };
const failure = (code: string) => ({ data: null, error: { code, message: `raw database text for ${code}` } });

let admin: ReturnType<typeof fakeAdmin>;
const useAdmin = (users: Parameters<typeof fakeAdmin>[0] = []) => {
  admin = fakeAdmin(users);
  service.admin = admin.client;
};

beforeEach(() => {
  fake.reset();
  fake.user = { id: ME };
  fake.ok("agency_members.select", [{ agency_id: 3, role: "admin" }]); // requireAgencyAdmin: the caller's memberships
  useAdmin();
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- inviteMember (A19: one invite path, no redirectTo)

test("inviteMember refuses a staff caller before the admin API is called", async () => {
  fake.ok("agency_members.select", [{ agency_id: 3, role: "staff" }]);
  expect(await inviteMember(staffInvite)).toEqual({ ok: false, error: ADMIN_ONLY });
  expect(admin.calls).toEqual([]);
});

test("inviteMember adds an existing account without sending an email", async () => {
  useAdmin([{ id: "old", email: EMAIL, email_confirmed_at: "2026-10-01T00:00:00Z" }]);
  expect(await inviteMember(staffInvite)).toEqual({ ok: true, data: { outcome: "invited" } });
  expect(admin.fns.inviteUserByEmail).not.toHaveBeenCalled();
  // the actor is the signed-in user, from the session
  expect(admin.fns.rpc).toHaveBeenCalledWith("add_agency_member", { p_agency_id: 3, p_user_id: "old", p_role: "staff", p_client_ids: [3, 4], p_actor: ME });
});

test("inviteMember sends no redirectTo", async () => {
  expect(await inviteMember(staffInvite)).toEqual({ ok: true, data: { outcome: "invited" } });
  expect(admin.calls.find((c) => c.name === "inviteUserByEmail")?.args).toEqual([EMAIL]);
});

test("inviteMember sends no client ids for owners and admins", async () => {
  fake.ok("agency_members.select", [{ agency_id: 3, role: "owner" }]);
  for (const role of ["owner", "admin"] as const) expect(await inviteMember({ email: EMAIL, role, clientIds: [3] })).toMatchObject({ ok: true });
  expect(admin.fns.rpc.mock.calls.map((call) => (call[1] as { p_client_ids: number[] }).p_client_ids)).toEqual([[], []]);
});

test("inviteMember reports a failed email and keeps the member", async () => {
  admin.next("inviteUserByEmail", failure("over_email_send_rate_limit"));
  expect(await inviteMember(staffInvite)).toEqual({ ok: false, error: "Too many invite emails were sent. Try again in an hour." });
  expect(admin.fns.deleteUser).not.toHaveBeenCalled();
  expect(admin.users.map((u) => u.email)).toEqual([EMAIL]);
});

test.each([
  ["email_address_not_authorized", "The mail sender cannot reach this address. Set up custom SMTP (docs/go-live.md)."],
  ["unexpected_failure", "The invite email did not go out. Invite again to resend."],
])("inviteMember maps the Auth error %s", async (code, message) => {
  admin.next("inviteUserByEmail", failure(code));
  expect(await inviteMember(staffInvite)).toEqual({ ok: false, error: message });
});

test("inviteMember turns a refused membership into plain words, never the database text", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  for (const [code, message] of [
    ["CR012", CODE_MESSAGES.CR012],
    ["CR007", ADMIN_ONLY],
    ["23503", "Choose clients of your own agency."],
    ["XX000", "Could not invite the member. Please try again."],
  ] as const) {
    admin.next("rpc", failure(code));
    expect(await inviteMember(staffInvite)).toEqual({ ok: false, error: message });
  }
  admin.next("from", { data: [], error: null }); // the membership was removed before the email
  expect(await inviteMember(staffInvite)).toEqual({ ok: false, error: "The member was removed before the invite email went out. Invite again." });
  expect(JSON.stringify(log.mock.calls)).not.toContain("raw database text");
  expect(JSON.stringify(log.mock.calls)).not.toContain(EMAIL);
});

// QF-3 SA1: an invite reveals nothing about the address. A new address, an existing account and someone who belongs to another agency
// (add_agency_member's CR041, nothing added) get the very same answer, so the words are the same too.
test("inviteMember answers the same whether or not the address has an account or another agency", async () => {
  const answers = [];
  useAdmin();
  answers.push(await inviteMember(staffInvite)); // a new address: the account is made and the invite email goes out
  useAdmin([{ id: "old", email: EMAIL, email_confirmed_at: "2026-10-01T00:00:00Z" }]);
  answers.push(await inviteMember(staffInvite)); // an existing account in no agency: added, no email
  useAdmin([{ id: "theirs", email: EMAIL, email_confirmed_at: "2026-10-01T00:00:00Z" }]);
  admin.next("rpc", failure("CR041")); // someone in another agency: refused, nothing added
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  answers.push(await inviteMember(staffInvite));
  expect(answers).toEqual([0, 1, 2].map(() => ({ ok: true, data: { outcome: "invited" } })));
  expect(admin.fns.inviteUserByEmail).not.toHaveBeenCalled(); // nobody in another agency is emailed into this one
  expect(admin.fns.deleteUser).not.toHaveBeenCalled(); // and their account is never touched
  expect(JSON.stringify(log.mock.calls)).not.toContain(EMAIL);
});

test("inviteMember tells an invite again and a member already on the team apart (both already in the inviter's own table)", async () => {
  useAdmin([{ id: "pending", email: EMAIL, email_confirmed_at: null }]);
  admin.next("rpc", failure("23505"));
  expect(await inviteMember(staffInvite)).toEqual({ ok: true, data: { outcome: "again" } });
  useAdmin([{ id: "member", email: EMAIL, email_confirmed_at: "2026-10-01T00:00:00Z" }]);
  admin.next("rpc", failure("23505"));
  expect(await inviteMember(staffInvite)).toEqual({ ok: true, data: { outcome: "member" } });
});

test("inviteMember checks the email before anything else", async () => {
  expect(await inviteMember({ ...staffInvite, email: "not an email" })).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { email: "Enter a valid email address" },
  });
  expect(fake.calls).toEqual([]);
  expect(admin.calls).toEqual([]);
});

// ---------------------------------------------------------------- changeMemberRole, setAssignments, removeMember (the session's client)

test("changeMemberRole shows the CR012 and CR011 messages", async () => {
  fake.fail("rpc.set_member_role", { code: "CR012", message: "raw" });
  expect(await changeMemberRole({ memberId: 5, role: "owner" })).toEqual({ ok: false, error: CODE_MESSAGES.CR012 });
  fake.fail("rpc.set_member_role", { code: "CR011", message: "raw" });
  expect(await changeMemberRole({ memberId: 5, role: "admin" })).toEqual({ ok: false, error: CODE_MESSAGES.CR011 });
});

test("changeMemberRole sends clients for staff only, and an unchanged role reads as plain words", async () => {
  expect(await changeMemberRole({ memberId: 5, role: "staff", clientIds: [3] })).toEqual({ ok: true, data: { memberId: 5 } });
  expect(await changeMemberRole({ memberId: 5, role: "admin", clientIds: [3] })).toEqual({ ok: true, data: { memberId: 5 } });
  expect(fake.all("rpc.set_member_role").map((c) => c.payload)).toEqual([
    { p_member_id: 5, p_role: "staff", p_client_ids: [3] },
    { p_member_id: 5, p_role: "admin", p_client_ids: [] },
  ]);
  fake.fail("rpc.set_member_role", { code: "22023", message: "The role is already staff." }); // TR7
  expect(await changeMemberRole({ memberId: 5, role: "staff", clientIds: [] })).toEqual({ ok: false, error: "The role is already staff." });
  expect(admin.calls).toEqual([]); // the service role is never used
});

test("changeMemberRole with no role chosen asks for one and calls nothing", async () => {
  expect(await changeMemberRole({ memberId: 5, role: "" as "staff" })).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { role: "Choose a role" } });
  expect(fake.calls).toEqual([]);
});

test("setAssignments and removeMember call their database functions and map refusals", async () => {
  expect(await setAssignments({ memberId: 5, clientIds: [3, 4] })).toEqual({ ok: true, data: { memberId: 5 } });
  expect(fake.one("rpc.set_client_assignments").payload).toEqual({ p_member_id: 5, p_client_ids: [3, 4] });
  fake.fail("rpc.set_client_assignments", { code: "22023", message: "raw" });
  expect(await setAssignments({ memberId: 5, clientIds: [3] })).toEqual({ ok: false, error: "Owners and admins see every client. Only staff are assigned clients." });

  expect(await removeMember(5)).toEqual({ ok: true, data: { memberId: 5 } });
  expect(fake.one("rpc.remove_member").payload).toEqual({ p_member_id: 5 });
  fake.fail("rpc.remove_member", { code: "CR011", message: "raw" });
  expect(await removeMember(5)).toEqual({ ok: false, error: CODE_MESSAGES.CR011 });
  expect(admin.calls).toEqual([]);
});
