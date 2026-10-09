import { afterEach, expect, test, vi } from "vitest";
import { inviteToAgency } from "@/lib/team/users";
import { fakeAdmin, type FakeUser } from "./fake-admin";

// The one invite path (TR5): the account is created without an email, the membership (with assignments and its audit row) lands in
// one database call, and only then is the invite sent. These run against a fake service-role client; tests/integration/invite.test.ts
// runs the same function against the local Auth and database.

const EMAIL = "ann@example.com";
const input = { agencyId: 1, email: EMAIL, role: "staff" as const, clientIds: [3, 4], actor: "admin-1" };
const unconfirmed: FakeUser = { id: "old", email: EMAIL, email_confirmed_at: null };
const confirmed: FakeUser = { id: "old", email: EMAIL, email_confirmed_at: "2026-10-01T00:00:00Z" };
const failure = (code: string) => ({ data: null, error: { code, message: `failed with ${code}` } });

afterEach(() => {
  vi.restoreAllMocks();
});

test("inviteToAgency creates the account without an email, adds the member, then sends the invite", async () => {
  const admin = fakeAdmin();
  expect(await inviteToAgency(admin.client, input)).toEqual({ memberId: 9, emailSent: true, emailError: null });
  expect(admin.calls.map((c) => c.name)).toEqual(["listUsers", "createUser", "rpc", "from", "inviteUserByEmail"]);
  expect(admin.fns.createUser).toHaveBeenCalledWith({ email: EMAIL }); // no password, no confirmation: Auth sends nothing
  expect(admin.fns.rpc).toHaveBeenCalledWith("add_agency_member", {
    p_agency_id: 1,
    p_user_id: "new",
    p_role: "staff",
    p_client_ids: [3, 4],
    p_actor: "admin-1",
  });
  // just before the email, the membership is read again by user id
  expect(admin.calls.find((c) => c.name === "from")?.args).toEqual(["agency_members", ["select", "agency_id"], ["eq", "user_id", "new"]]);
  // no options: the invite template builds the link from the Site URL (ruling 50)
  expect(admin.calls.find((c) => c.name === "inviteUserByEmail")?.args).toEqual([EMAIL]);
});

test("a membership removed before the email deletes the account this call created and sends nothing", async () => {
  const admin = fakeAdmin();
  admin.next("from", { data: [], error: null }); // remove_member ran between add_agency_member and the email
  await expect(inviteToAgency(admin.client, input)).rejects.toMatchObject({ code: "membership_missing" });
  expect(admin.fns.deleteUser).toHaveBeenCalledWith("new");
  expect(admin.fns.inviteUserByEmail).not.toHaveBeenCalled();
  expect(admin.users).toEqual([]);
});

test("a missing membership keeps an account that existed before, or that another agency now has", async () => {
  const existing = fakeAdmin([{ ...unconfirmed }]);
  existing.next("rpc", failure("23505"));
  existing.next("from", { data: [], error: null });
  await expect(inviteToAgency(existing.client, input)).rejects.toMatchObject({ code: "membership_missing" });
  expect(existing.fns.deleteUser).not.toHaveBeenCalled();
  expect(existing.fns.inviteUserByEmail).not.toHaveBeenCalled();

  const elsewhere = fakeAdmin();
  elsewhere.next("from", { data: [{ agency_id: 2 }], error: null });
  await expect(inviteToAgency(elsewhere.client, input)).rejects.toMatchObject({ code: "membership_missing" });
  expect(elsewhere.fns.deleteUser).not.toHaveBeenCalled();
  expect(elsewhere.fns.inviteUserByEmail).not.toHaveBeenCalled();
});

test("a failed membership read sends nothing and keeps the account", async () => {
  const admin = fakeAdmin();
  admin.next("from", failure("XX000"));
  await expect(inviteToAgency(admin.client, input)).rejects.toMatchObject({ code: "XX000" });
  expect(admin.fns.deleteUser).not.toHaveBeenCalled();
  expect(admin.fns.inviteUserByEmail).not.toHaveBeenCalled();
});

test("a failed add_agency_member deletes the account this call created", async () => {
  const admin = fakeAdmin();
  admin.next("rpc", failure("23503"));
  await expect(inviteToAgency(admin.client, input)).rejects.toMatchObject({ code: "23503" });
  expect(admin.fns.deleteUser).toHaveBeenCalledWith("new");
  expect(admin.fns.inviteUserByEmail).not.toHaveBeenCalled();
  expect(admin.users).toEqual([]);
});

test("a failed delete after a failed membership is logged by code and user id, never the email", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const admin = fakeAdmin();
  admin.next("rpc", failure("CR012"));
  admin.next("deleteUser", failure("unexpected_failure"));
  await expect(inviteToAgency(admin.client, input)).rejects.toMatchObject({ code: "CR012" });
  expect(log).toHaveBeenCalledOnce();
  expect(JSON.stringify(log.mock.calls)).toContain("new");
  expect(JSON.stringify(log.mock.calls)).not.toContain(EMAIL);
});

test("a failed add_agency_member keeps an account that existed before", async () => {
  const admin = fakeAdmin([{ ...unconfirmed }]);
  admin.next("rpc", failure("23503"));
  await expect(inviteToAgency(admin.client, input)).rejects.toMatchObject({ code: "23503" });
  expect(admin.fns.createUser).not.toHaveBeenCalled();
  expect(admin.fns.deleteUser).not.toHaveBeenCalled();
  expect(admin.fns.inviteUserByEmail).not.toHaveBeenCalled();
});

test("an account that never accepted gets the invite again", async () => {
  const admin = fakeAdmin([{ ...unconfirmed }]);
  admin.next("rpc", failure("23505")); // already a member
  expect(await inviteToAgency(admin.client, input)).toEqual({ memberId: null, emailSent: true, emailError: null });
  expect(admin.fns.rpc).toHaveBeenCalledWith("add_agency_member", expect.objectContaining({ p_user_id: "old" }));
  expect(admin.fns.inviteUserByEmail).toHaveBeenCalledWith(EMAIL);
  expect(admin.fns.createUser).not.toHaveBeenCalled();
});

test("a second invite after a failed email adds no second membership and re-sends", async () => {
  const admin = fakeAdmin();
  admin.next("inviteUserByEmail", failure("over_email_send_rate_limit"));
  expect(await inviteToAgency(admin.client, input)).toEqual({ memberId: 9, emailSent: false, emailError: "over_email_send_rate_limit" });

  admin.next("rpc", failure("23505")); // the database refuses a second membership
  expect(await inviteToAgency(admin.client, input)).toEqual({ memberId: null, emailSent: true, emailError: null });
  expect(admin.fns.createUser).toHaveBeenCalledOnce();
  expect(admin.fns.inviteUserByEmail).toHaveBeenCalledTimes(2);
  expect(admin.fns.deleteUser).not.toHaveBeenCalled();
});

test("a confirmed account is added without an email", async () => {
  const admin = fakeAdmin([{ ...confirmed }]);
  expect(await inviteToAgency(admin.client, input)).toEqual({ memberId: 9, emailSent: false, emailError: null });
  expect(admin.fns.inviteUserByEmail).not.toHaveBeenCalled();
  expect(admin.fns.from).not.toHaveBeenCalled(); // no email, so nothing to re-check
});

test("a failed email keeps the member and returns its code", async () => {
  const admin = fakeAdmin();
  admin.next("inviteUserByEmail", failure("over_email_send_rate_limit"));
  expect(await inviteToAgency(admin.client, input)).toEqual({ memberId: 9, emailSent: false, emailError: "over_email_send_rate_limit" });
  expect(admin.fns.deleteUser).not.toHaveBeenCalled();
});

test("a script invite passes no actor, and a failed account creation stops before the database", async () => {
  const admin = fakeAdmin();
  await inviteToAgency(admin.client, { ...input, actor: null });
  expect(admin.fns.rpc).toHaveBeenCalledWith("add_agency_member", expect.objectContaining({ p_actor: null }));

  const broken = fakeAdmin();
  broken.next("createUser", failure("email_exists"));
  await expect(inviteToAgency(broken.client, input)).rejects.toMatchObject({ code: "email_exists" });
  expect(broken.fns.rpc).not.toHaveBeenCalled();
});
