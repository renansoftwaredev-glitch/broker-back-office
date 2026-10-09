"use server";

import { z } from "zod";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { inviteToAgency, type Role } from "@/lib/team/users";
import { attempt, begin, dbFailure, fail, recordId, requireAgencyAdmin } from "./common";
import type { ActionResult } from "./result";

// The Team page's actions (spec §7.9). The database enforces every team rule (CR007 not an owner or admin, CR012 the owner role, CR011
// the last owner, TR7 an unchanged role); these turn its refusals into plain words. Only inviteMember uses the service role, through the
// one invite path (inviteToAgency, TR5), after requireAgencyAdmin has checked the caller with their own session.

const role = z.enum(["owner", "admin", "staff"], { error: "Choose a role" });
const clientIds = z.array(recordId("Choose clients from the list")).max(1000, "Choose 1,000 clients or fewer");

const inviteSchema = z.object({
  email: z
    .string()
    .trim()
    .refine((v) => v.length <= 254 && z.email().safeParse(v).success, "Enter a valid email address"),
  role,
  clientIds,
});
const roleSchema = z.object({ memberId: recordId(), role, clientIds: clientIds.optional() });
const assignmentsSchema = z.object({ memberId: recordId(), clientIds });

// The Auth codes a failed invite email comes back with (A19); any other code gets the last message.
const EMAIL_MESSAGES: Record<string, string> = {
  over_email_send_rate_limit: "Too many invite emails were sent. Try again in an hour.",
  email_address_not_authorized: "The mail sender cannot reach this address. Set up custom SMTP (docs/go-live.md).",
};
const EMAIL_FAILED = "The invite email did not go out. Invite again to resend.";

// A refused team change in plain words. Only the code is passed on (and logged): never the database's or Auth's text. 22023 is an
// unchanged role when a role was asked for (TR7), and otherwise a client list for an owner or admin; the forms send neither, so it
// only happens when the member changed in another tab meanwhile.
function teamFailure(error: unknown, what: string, wanted?: Role) {
  const code = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : undefined;
  if (code === "23503") return fail("Choose clients of your own agency.");
  if (code === "22023") return fail(wanted ? `The role is already ${wanted}.` : "Owners and admins see every client. Only staff are assigned clients.");
  if (code === "membership_missing") return fail("The member was removed before the invite email went out. Invite again.");
  return dbFailure({ code }, what);
}

// Adds someone to the caller's agency (A19): staff with the clients they can see, owners and admins with none (they reach every client).
// An account that already exists is added without an email; one that never accepted is invited again. A failed email keeps the member
// and says why, so "Invite again" can resend it.
export async function inviteMember(
  input: z.input<typeof inviteSchema>,
): Promise<ActionResult<{ memberId: number | null; emailSent: boolean }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(inviteSchema, input);
    const { agencyId } = await requireAgencyAdmin(supabase, userId);
    let outcome;
    try {
      outcome = await inviteToAgency(createAdminSupabase(), {
        agencyId,
        email: data.email,
        role: data.role,
        clientIds: data.role === "staff" ? data.clientIds : [],
        actor: userId,
      });
    } catch (error) {
      throw teamFailure(error, "invite the member");
    }
    if (outcome.emailError) return { ok: false, error: EMAIL_MESSAGES[outcome.emailError] ?? EMAIL_FAILED };
    return { ok: true, data: { memberId: outcome.memberId, emailSent: outcome.emailSent } };
  });
}

// A new role; moving to staff takes the clients they keep seeing (none by default), moving to owner or admin clears them.
export async function changeMemberRole(input: z.input<typeof roleSchema>): Promise<ActionResult<{ memberId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(roleSchema, input);
    const { error } = await supabase.rpc("set_member_role", {
      p_member_id: data.memberId,
      p_role: data.role,
      p_client_ids: data.role === "staff" ? (data.clientIds ?? []) : [],
    });
    if (error) throw teamFailure(error, "change the role", data.role);
    return { ok: true, data: { memberId: data.memberId } };
  });
}

// The clients a staff member can see, exactly this list.
export async function setAssignments(input: z.input<typeof assignmentsSchema>): Promise<ActionResult<{ memberId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(assignmentsSchema, input);
    const { error } = await supabase.rpc("set_client_assignments", { p_member_id: data.memberId, p_client_ids: data.clientIds });
    if (error) throw teamFailure(error, "save the clients");
    return { ok: true, data: { memberId: data.memberId } };
  });
}

// Takes the member out of the agency; their account stays, so they can be invited again.
export async function removeMember(memberId: number): Promise<ActionResult<{ memberId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ memberId: recordId() }), { memberId });
    const { error } = await supabase.rpc("remove_member", { p_member_id: data.memberId });
    if (error) throw teamFailure(error, "remove the member");
    return { ok: true, data: { memberId: data.memberId } };
  });
}
