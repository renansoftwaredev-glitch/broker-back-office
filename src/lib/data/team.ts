import "server-only";
import { cache } from "react";
import { requireAgencyAdmin } from "@/lib/actions/common";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { emailsById, ROLES, type Role, type TeamMember, usersById } from "@/lib/team/users";
import { getClient, getUserId, rows } from "./load";

const byRoleThenEmail = (a: { role: Role; email: string }, b: { role: Role; email: string }) =>
  ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.email.localeCompare(b.email);

// The people who can own or be assigned a record of the client (spec §7.9): the owners and admins of its agency and the staff assigned
// to it, strongest role first, then by email. Members and assignments are read through row-level security, so the caller sees only a
// team they belong to; the emails, which only the service role can read, are fetched after that read succeeded and only for those ids.
// The client comes from getClient, which the page has already read this render (a client the caller cannot see is a 404 there first).
// One call per client and render.
export const getClientTeam = cache(async (clientId: number): Promise<TeamMember[]> => {
  const [supabase, client] = await Promise.all([createServerSupabase(), getClient(clientId)]);
  const [members, assigned] = await Promise.all([
    supabase.from("agency_members").select("user_id, role").eq("agency_id", client.agency_id),
    supabase.from("client_assignments").select("user_id").eq("client_id", clientId),
  ]);
  const assignedIds = new Set(rows(assigned, "load the client's assignments").map((a) => a.user_id));
  const team = rows(members, "load the team").flatMap((m) => {
    const role = ROLES.find((r) => r === m.role);
    return role && (role !== "staff" || assignedIds.has(m.user_id)) ? [{ userId: m.user_id, role }] : [];
  });
  const emails = await emailsById(createAdminSupabase(), team.map((m) => m.userId));
  return team.map((m) => ({ ...m, email: emails.get(m.userId) ?? "" })).sort(byRoleThenEmail);
});

export type AgencyMember = TeamMember & { memberId: number; clientIds: number[]; confirmed: boolean };

// Everyone in the agency the caller owns or administers (the Team and Audit log pages, A24), strongest role first, then by email, each
// with the clients they are assigned (staff only; owners and admins reach every client) and whether they have accepted their invite.
// The agency comes from requireAgencyAdmin, which refuses anyone else. Members and assignments are read through row-level security; the
// emails and confirmations, which only the service role can read, are fetched after that read and only for those ids.
export async function getAgencyTeam(): Promise<{ agencyId: number; members: AgencyMember[] }> {
  const supabase = await createServerSupabase();
  const { agencyId } = await requireAgencyAdmin(supabase, await getUserId());
  const [memberRows, assignmentRows] = await Promise.all([
    supabase.from("agency_members").select("id, user_id, role").eq("agency_id", agencyId),
    supabase.from("client_assignments").select("user_id, client_id").eq("agency_id", agencyId),
  ]);
  const assigned = new Map<string, number[]>();
  for (const a of rows(assignmentRows, "load the client assignments")) assigned.set(a.user_id, [...(assigned.get(a.user_id) ?? []), a.client_id]);
  const team = rows(memberRows, "load the team").flatMap((m) => {
    const role = ROLES.find((r) => r === m.role);
    return role ? [{ memberId: m.id, userId: m.user_id, role, clientIds: (assigned.get(m.user_id) ?? []).sort((a, b) => a - b) }] : [];
  });
  const users = await usersById(createAdminSupabase(), team.map((m) => m.userId));
  const members = team
    .map((m) => ({ ...m, email: users.get(m.userId)?.email ?? "", confirmed: !!users.get(m.userId)?.email_confirmed_at }))
    .sort(byRoleThenEmail);
  return { agencyId, members };
}
