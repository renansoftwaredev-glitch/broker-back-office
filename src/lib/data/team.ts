import "server-only";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { emailsById, ROLES, type TeamMember } from "@/lib/team/users";
import { row, rows } from "./load";

// The people who can own or be assigned a record of the client (spec §7.9): the owners and admins of its agency and the staff assigned
// to it, strongest role first, then by email. Members and assignments are read through row-level security, so the caller sees only a
// team they belong to; the emails, which only the service role can read, are fetched after that read succeeded and only for those ids.
export async function getClientTeam(clientId: number): Promise<TeamMember[]> {
  const supabase = await createServerSupabase();
  const client = row(await supabase.from("clients").select("agency_id").eq("id", clientId).maybeSingle(), "load the client");
  if (!client) return [];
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
  return team
    .map((m) => ({ ...m, email: emails.get(m.userId) ?? "" }))
    .sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.email.localeCompare(b.email));
}
