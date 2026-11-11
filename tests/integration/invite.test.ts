// The one invite path (TR5, A18) against the local Auth and database: the account, the membership, its assignment and its audit row
// land together, a membership the database refuses leaves no account behind, and an account that never accepted is invited again.
// Invite emails go to the local Mailpit (supabase/config.toml), never to a real address.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { findUserByEmail, inviteToAgency } from "@/lib/team/users";
import { Fixture, localAdmin, type TestClient } from "./db";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const invited = `invite-${stamp}@example.test`;
const refused = `invite-refused-${stamp}@example.test`;
let ours: Fixture;
let theirs: Fixture;
let clientA: TestClient;
let clientC: TestClient;

// The emails Mailpit holds for `email`, waiting up to 5 seconds for `expected` of them (Auth hands them to the mail server after it
// answers).
const MAIL = process.env.MAILPIT_URL ?? "http://127.0.0.1:54324";
async function mailCount(email: string, expected: number): Promise<number> {
  let count = 0;
  for (let attempt = 0; attempt < 20 && count < expected; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 250));
    const search = await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}&limit=10`);
    count = ((await search.json()) as { messages?: unknown[] }).messages?.length ?? 0;
  }
  return count;
}

beforeAll(async () => {
  ours = await Fixture.create(admin);
  theirs = await Fixture.create(admin);
  clientA = await ours.client("A", { connect: false });
  clientC = await theirs.client("C", { connect: false });
});

afterAll(async () => {
  for (const email of [invited, refused]) {
    const user = await findUserByEmail(admin, email);
    if (user) await admin.auth.admin.deleteUser(user.id);
    await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`, { method: "DELETE" });
  }
  await ours?.cleanup();
  await theirs?.cleanup();
});

test("inviteToAgency creates the user, the membership and the audit row, and a forced membership failure leaves no user", async () => {
  const outcome = await inviteToAgency(admin, { agencyId: ours.agencyId, email: invited, role: "staff", clientIds: [clientA.id], actor: null });
  expect(outcome).toEqual({ memberId: expect.any(Number), emailSent: true, emailError: null });
  expect(await mailCount(invited, 1)).toBe(1);

  const user = await findUserByEmail(admin, invited);
  expect(user?.email_confirmed_at ?? null).toBeNull();
  expect(user?.invited_at).toBeTruthy();
  const { data: member } = await admin.from("agency_members").select("id, user_id, role").eq("id", outcome.memberId!).single();
  expect(member).toEqual({ id: outcome.memberId, user_id: user!.id, role: "staff" });
  const { data: assignments } = await admin.from("client_assignments").select("client_id").eq("user_id", user!.id);
  expect(assignments).toEqual([{ client_id: clientA.id }]);
  const { data: audit } = await admin.from("audit_log").select("action, actor_user_id, object_id").eq("agency_id", ours.agencyId).eq("action", "member.invited");
  expect(audit).toEqual([{ action: "member.invited", actor_user_id: null, object_id: String(outcome.memberId) }]);

  // a client of another agency: the database refuses the membership, and the account this call created is deleted again
  await expect(
    inviteToAgency(admin, { agencyId: ours.agencyId, email: refused, role: "staff", clientIds: [clientC.id], actor: null }),
  ).rejects.toMatchObject({ code: "23503" });
  expect(await findUserByEmail(admin, refused)).toBeUndefined();
  expect(await mailCount(refused, 1)).toBe(0); // no email went out
  const { count } = await admin.from("agency_members").select("id", { count: "exact", head: true }).eq("agency_id", ours.agencyId);
  expect(count).toBe(1);
});

test("running the same invite again re-sends to an account that never accepted, and adds no second membership", async () => {
  await new Promise((resolve) => setTimeout(resolve, 1100)); // the local Auth sends at most one email per address per second
  const again = await inviteToAgency(admin, { agencyId: ours.agencyId, email: invited, role: "staff", clientIds: [clientA.id], actor: null });
  expect(again).toEqual({ memberId: null, emailSent: true, emailError: null });
  expect(await mailCount(invited, 2)).toBe(2); // this Auth version re-invites an account that never accepted
  const { count } = await admin.from("agency_members").select("id", { count: "exact", head: true }).eq("agency_id", ours.agencyId);
  expect(count).toBe(1);
});

// QF-3 SA1: one agency per account. Inviting someone who belongs to another agency is refused by the database (CR041): nothing is added,
// no email goes out, and the person keeps full use of their own agency.
test("inviting another agency's member is refused, and they keep their own agency", async () => {
  const victim = await theirs.member("owner");
  const { data: who } = await admin.auth.admin.getUserById(victim.id);
  const email = who.user!.email!;
  await expect(inviteToAgency(admin, { agencyId: ours.agencyId, email, role: "admin", clientIds: [], actor: null })).rejects.toMatchObject({ code: "CR041" });
  const { data: memberships } = await admin.from("agency_members").select("agency_id").eq("user_id", victim.id);
  expect(memberships).toEqual([{ agency_id: theirs.agencyId }]);
  expect(await mailCount(email, 1)).toBe(0);
  expect(await findUserByEmail(admin, email)).toBeTruthy(); // their account is not touched
  const { data: reach } = await victim.client.from("clients").select("id");
  expect(reach).toEqual([{ id: clientC.id }]);
});
