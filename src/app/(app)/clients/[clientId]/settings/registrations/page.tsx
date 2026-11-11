import { FundingOnly } from "@/components/funding-only";
import { RegistrationsPanel } from "@/components/funding/rules-forms";
import { SettingsHead } from "@/components/page-header";
import { canManageBilling, getClient, getMemberRoles, parseId, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { dayWords } from "@/lib/format";
import { isFundingPack } from "@/lib/funding/authorizations";
import type { RegistrationKind, RegistrationStatus } from "@/lib/funding/rules";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export const metadata = { title: "Registration settings" };

// The client's own state registrations and bonds (Funding Task 17; research CD §11.4 D3), on funding and credit-repair clients only
// (ruling FR7; any other client gets a 404, as for a page that does not exist). A record of where the business is registered: nothing in the
// CRM waits on it (ruling FR36). Whoever reaches the client reads it; owners and admins add, change and remove records. A record a state
// deadline's "Mark as done" wrote says who marked it and on which day, in the client's zone (C25).
export default async function RegistrationsPage({ params }: PageProps<"/clients/[clientId]/settings/registrations">) {
  const client = await getClient(parseId((await params).clientId));
  if (!isFundingPack(client.pack_key)) return <FundingOnly clientId={client.id} what="State registrations" />;
  const supabase = await createServerSupabase();
  const [roles, team, registrationRows] = await Promise.all([
    getMemberRoles(),
    getClientTeam(client.id),
    supabase
      .from("registrations")
      .select("id, state, kind, number, status, renews_on, bond_cents, bond_expires_on, done_by, done_at")
      .eq("client_id", client.id)
      .order("state")
      .order("kind"),
  ]);
  const admin = canManageBilling(roles, client.agency_id);
  const who = (userId: string | null) => (userId && team.find((m) => m.userId === userId)?.email) || "a former team member";
  const registrations = rows(registrationRows, "load the registrations").map(({ done_by, done_at, ...r }) => ({
    ...r,
    kind: r.kind as RegistrationKind,
    status: r.status as RegistrationStatus,
    marked: done_at === null ? null : `${dayWords(localDate(new Date(done_at), client.timezone))}, by ${who(done_by)}`,
  }));

  return (
    <div className="flex flex-col gap-6">
      <SettingsHead slug="registrations" intro="The states where this business is registered, with each registration's number, renewal date and bond." />
      <RegistrationsPanel clientId={client.id} registrations={registrations} admin={admin} />
    </div>
  );
}
