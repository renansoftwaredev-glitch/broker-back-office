import { notFound } from "next/navigation";
import { GrantsForm } from "@/components/funding/grants-form";
import { SettingsHead } from "@/components/page-header";
import { getClientPowers, parseId, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Access settings" };

// Owners and admins only. Anyone else gets a 404, as for a page that does not exist; the database refuses staff the grants and grant_set
// as well. Lists everyone who reaches the client: owners and admins with full access, assigned staff with their money and vault grants.
export default async function AccessSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/access">) {
  const clientId = parseId((await params).clientId);
  if (!(await getClientPowers(clientId)).admin) notFound();
  const supabase = await createServerSupabase();
  const [team, grants] = await Promise.all([getClientTeam(clientId), supabase.from("client_grants").select("user_id, kind").eq("client_id", clientId)]);
  const held = new Set(rows(grants, "load the access grants").map((g) => `${g.user_id}:${g.kind}`));
  const members = team.map((m) => ({ ...m, money: held.has(`${m.userId}:money`), vault: held.has(`${m.userId}:vault`) }));
  return (
    <div className="flex flex-col gap-6">
      <SettingsHead slug="access" />
      <GrantsForm clientId={clientId} members={members} />
    </div>
  );
}
