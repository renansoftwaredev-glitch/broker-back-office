import { notFound } from "next/navigation";
import { Section } from "@/components/contact-sections";
import { Collapsible } from "@/components/collapsible";
import { type ContactOption, LenderForm, LendersTable, LoadLenderDirectory } from "@/components/funding/lender-form";
import { NotInPlan } from "@/components/not-in-plan";
import { contactName } from "@/lib/contacts/phone";
import { canManageBilling, getClient, getClientPowers, getMemberRoles, parseId, rows } from "@/lib/data/load";
import type { LenderStatus } from "@/lib/funding/match";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Lenders" };

// The lenders of a funding client (Funding Task 21, spec §5.3): Trifecta Funding's lender relationships, each in words (kind, status,
// channel, turn time, whether an agreement is active). Funding clients only; any other client gets a 404, as for a page that does not
// exist. Whoever reaches the client reads and adds lenders; owners and admins load the program directory. The lender hub must be on the
// client's plan (plans spec §9.4): otherwise the locked page.
export default async function LendersPage({ params }: PageProps<"/clients/[clientId]/funding/lenders">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "lender_hub"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const supabase = await createServerSupabase();
  const mine = { client_id: client.id };
  const [powers, lenderRows, contactRows] = await Promise.all([
    getClientPowers(client.id),
    supabase
      .from("lenders")
      .select("id, name, class, status, channel, turn_time_hours, lender_agreements(status), lender_programs!lender_programs_client_id_lender_id_fkey(key, name)")
      .match(mine)
      .order("name"),
    supabase.from("contacts").select("id, first_name, last_name, email, phone").match(mine).contains("tags", ["lender_contact"]).order("first_name"),
  ]);
  const lenders = rows(lenderRows, "load the lenders").map(({ lender_agreements, lender_programs, ...l }) => ({
    ...l,
    status: l.status as LenderStatus,
    hasActiveAgreement: lender_agreements.some((a) => a.status === "active"),
    programKey: lender_programs.toSorted((a, b) => a.name.localeCompare(b.name, "en"))[0]?.key ?? null, // its first program's card on the hub
  }));
  const contacts: ContactOption[] = rows(contactRows, "load the lender contacts").map((c) => ({ id: c.id, name: contactName(c) }));

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <h1 className="page-title">Lenders</h1>
      <Section id="lenders" title="Lender relationships">
        <LendersTable clientId={client.id} lenders={lenders} />
        {powers.admin && <LoadLenderDirectory clientId={client.id} />}
      </Section>
      <div className="max-w-3xl">
        <Collapsible title="Add a lender">
          <LenderForm clientId={client.id} lender={null} contacts={contacts} />
        </Collapsible>
      </div>
    </div>
  );
}
