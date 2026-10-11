// Team members and the one invite path (TR5). No "server-only": the admin scripts and the tests import this file too. Every function
// takes the service-role client as a parameter; this file never creates one (src/lib/supabase/admin.ts is server-only).
import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import type { Role } from "./roles";

export { ROLES, type Role } from "./roles";
export type TeamMember = { userId: string; email: string; role: Role };

type Admin = SupabaseClient<Database>;

// ponytail: scans all users page by page (the admin API has no get-by-email); fine for a small team.
export async function findUserByEmail(db: Admin, email: string): Promise<User | undefined> {
  const wanted = email.toLowerCase();
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === wanted);
    if (hit || data.users.length < 1000) return hit;
  }
}

// Each of the given users that exists, by id: one getUserById per id, never a scan of every account in the project. An id with no account
// (Auth's user_not_found, a 404) is left out; any other failure throws.
// ponytail: one Auth call per member, BATCH at a time; fine up to a few dozen members. Past that, a security definer SQL function that
// returns the emails of the caller's agency members in one call.
const BATCH = 10;
export async function usersById(db: Admin, ids: string[]): Promise<Map<string, User>> {
  const found = new Map<string, User>();
  const unique = [...new Set(ids)];
  for (let at = 0; at < unique.length; at += BATCH) {
    const results = await Promise.all(unique.slice(at, at + BATCH).map((id) => db.auth.admin.getUserById(id)));
    for (const { data, error } of results) {
      if (error?.code === "user_not_found" || error?.status === 404) continue;
      if (error) throw error;
      found.set(data.user.id, data.user);
    }
  }
  return found;
}

// The email of each of the given users that has one.
export async function emailsById(db: Admin, ids: string[]): Promise<Map<string, string>> {
  const emails = new Map<string, string>();
  for (const [id, user] of await usersById(db, ids)) if (user.email) emails.set(id, user.email);
  return emails;
}

/** What a failed step of an invite throws: the error's code (SQLSTATE or Auth code) and its message, nothing else. */
export class InviteError extends Error {
  constructor(
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

// Deletes an account an invite created. A failure is logged with the id and the code only: the email address stays out of the logs.
async function deleteAccount(admin: Admin, userId: string) {
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) console.error("could not delete the account of a failed invite", { code: error.code, userId });
}

export type InviteInput = { agencyId: number; email: string; role: Role; clientIds: number[]; actor: string | null };
export type InviteOutcome = { memberId: number | null; emailSent: boolean; emailError: string | null };

// Adds a member to an agency and sends the invite email, in an order that never leaves an invited user without a membership:
//   1. the account: found by email, or created without a password or confirmation (Auth sends nothing for that);
//   2. the membership, its client assignments and member.invited, in one database call (add_agency_member, which also applies the
//      team rules to `actor`). If that fails, an account this call created is deleted again, so no orphan account and no email remain.
//      "Already a member" (23505) goes on: a member who never accepted is invited again;
//   3. the invite email, only to an account that has not confirmed (new, or invited earlier and never accepted), and only while the
//      membership is still there (read again just before; missing: InviteError "membership_missing"). A failed email keeps
//      the membership and is returned as its Auth code; running the same invite again resends it. No redirectTo: the invite template
//      builds the link from the Site URL (ruling 50).
// memberId is null when the address was already a member of the agency.
export async function inviteToAgency(admin: Admin, input: InviteInput): Promise<InviteOutcome> {
  let user = await findUserByEmail(admin, input.email);
  let created = false;
  if (!user) {
    const { data, error } = await admin.auth.admin.createUser({ email: input.email });
    if (error) throw new InviteError(error.code, error.message);
    user = data.user;
    created = true;
  }

  const { data: memberId, error } = await admin.rpc("add_agency_member", {
    p_agency_id: input.agencyId,
    p_user_id: user.id,
    p_role: input.role,
    p_client_ids: input.clientIds,
    p_actor: input.actor as string, // null is the add-member script; the generated type cannot say a uuid argument may be null
  });
  if (error && error.code !== "23505") {
    if (created) await deleteAccount(admin, user.id);
    throw new InviteError(error.code, error.message);
  }

  let emailSent = false;
  let emailError: string | null = null;
  if (!user.email_confirmed_at) {
    // Just before the email, the membership must still be there: a remove_member since add_agency_member would otherwise send an
    // invite into an agency the person is no longer in. Missing: an account this call created goes again, unless some agency has
    // added it meanwhile.
    // ponytail: two windows stay open. A removal between this read and the send still gets its email (the link then reaches no
    // client), and a membership added between this read and the delete goes with the account (on delete cascade). Closing them
    // needs the send inside the database transaction, which Auth cannot join.
    const { data: memberships, error: readError } = await admin.from("agency_members").select("agency_id").eq("user_id", user.id);
    if (readError) throw new InviteError(readError.code, readError.message);
    if (!(memberships ?? []).some((m) => m.agency_id === input.agencyId)) {
      if (created && (memberships ?? []).length === 0) await deleteAccount(admin, user.id);
      throw new InviteError("membership_missing", "The membership was removed before the invite email was sent. Invite again.");
    }
    const { error: inviteError } = await admin.auth.admin.inviteUserByEmail(input.email);
    if (inviteError) emailError = inviteError.code ?? "unknown";
    else emailSent = true;
  }
  return { memberId: error ? null : memberId, emailSent, emailError };
}
