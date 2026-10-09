import { notFound } from "next/navigation";
import { TeamTable } from "@/components/team-table";
import { getAgencyRole, rows } from "@/lib/data/load";
import { getAgencyTeam } from "@/lib/data/team";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Team" };

// Who is on the agency's team and which clients each person sees (spec §7.9). Owners and admins only; anyone else gets a 404. The
// database enforces every team rule; the table offers only what it allows.
export default async function TeamPage() {
  const role = await getAgencyRole();
  if (role !== "owner" && role !== "admin") notFound();
  const { agencyId, members } = await getAgencyTeam();
  const supabase = await createServerSupabase();
  // That agency's clients only: a member of two agencies sees both agencies' clients in the client list.
  const [clients, roleHere] = await Promise.all([
    supabase.from("clients").select("id, name").eq("agency_id", agencyId).order("name"),
    getAgencyRole(agencyId),
  ]);
  const count = members.length;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Team</h1>
        <p className="meta">
          {count.toLocaleString("en-US")} member{count === 1 ? "" : "s"}. Owners and admins see every client; staff see only the clients assigned
          to them.
        </p>
      </div>
      <TeamTable members={members} clients={rows(clients, "load the clients")} canGiveOwner={roleHere === "owner"} />
    </div>
  );
}
