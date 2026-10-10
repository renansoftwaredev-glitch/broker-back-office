import { notFound } from "next/navigation";
import { RegistrationsPanel } from "@/components/funding/rules-forms";
import { canManageBilling, getClient, getMemberRoles, parseId, rows } from "@/lib/data/load";
import { isFundingPack } from "@/lib/funding/authorizations";
import type { RegistrationKind, RegistrationStatus } from "@/lib/funding/rules";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Registration settings" };

// The client's own state registrations and bonds (Funding Task 17; research CD §11.4 D3), on funding and credit-repair clients only
// (ruling FR7; any other client gets a 404, as for a page that does not exist). A record of where the business is registered: nothing in the
// CRM waits on it (ruling FR36). Whoever reaches the client reads it; owners and admins add, change and remove records.
export default async function RegistrationsPage({ params }: PageProps<"/clients/[clientId]/settings/registrations">) {
  const client = await getClient(parseId((await params).clientId));
  if (!isFundingPack(client.pack_key)) notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  const supabase = await createServerSupabase();
  const registrations = rows(
    await supabase
      .from("registrations")
      .select("id, state, kind, number, status, renews_on, bond_cents, bond_expires_on")
      .eq("client_id", client.id)
      .order("state")
      .order("kind"),
    "load the registrations",
  ).map((r) => ({ ...r, kind: r.kind as RegistrationKind, status: r.status as RegistrationStatus }));

  return (
    <div className="flex flex-col gap-6">
      <p className="meta max-w-prose">The states where this business is registered, with each registration&apos;s number, renewal date and bond.</p>
      <RegistrationsPanel clientId={client.id} registrations={registrations} admin={admin} />
    </div>
  );
}
