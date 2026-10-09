import { Building2 } from "lucide-react";
import { notFound } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { TeamTable } from "@/components/team-table";
import { getMemberRoles, getUserId, rows } from "@/lib/data/load";
import { getAgencyTeam } from "@/lib/data/team";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Team" };

// Who is on the agency's team and which clients each person sees (spec §7.9). Owners and admins only; anyone else gets a 404. Someone who
// owns or administers more than one agency is told so instead (not supported yet). The database enforces every team rule; the table
// offers only what it allows.
export default async function TeamPage() {
  const administered = (await getMemberRoles()).filter((m) => m.role === "owner" || m.role === "admin");
  if (administered.length === 0) notFound();
  if (administered.length > 1)
    return (
      <div className="flex flex-col gap-6">
        <h1 className="page-title">Team</h1>
        <EmptyState icon={Building2} title="Your account manages more than one agency">
          This page works for one agency at a time, which is not available yet for your account.
        </EmptyState>
      </div>
    );

  const [{ agencyId, members }, userId] = await Promise.all([getAgencyTeam(), getUserId()]);
  const supabase = await createServerSupabase();
  // That agency's clients only: a member of two agencies sees both agencies' clients in the client list.
  const clients = rows(await supabase.from("clients").select("id, name, pack_key").eq("agency_id", agencyId).order("name"), "load the clients");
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
      <TeamTable
        members={members}
        clients={clients}
        canGiveOwner={administered[0]!.role === "owner"}
        selfMemberId={members.find((m) => m.userId === userId)?.memberId ?? null}
      />
    </div>
  );
}
