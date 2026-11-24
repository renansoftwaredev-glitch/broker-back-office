import { notFound } from "next/navigation";
import { Section } from "@/components/contact-sections";
import { BrokerProfileForm } from "@/components/funding/broker-profile-form";
import { FigureRow } from "@/components/funding/program-card";
import { VaultPanel } from "@/components/funding/vault-panel";
import { NotInPlan } from "@/components/not-in-plan";
import { canManageBilling, getClient, getClientPowers, getMemberRoles, parseId, row } from "@/lib/data/load";
import { loadBroker } from "@/lib/data/lenders";
import { getClientTeam } from "@/lib/data/team";
import { formatPhone } from "@/lib/contacts/phone";
import { figureItems, referenceTexts } from "@/lib/funding/lenders";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";
import { type ValueKind, type VaultClass, vaultActor } from "@/lib/vault/files";

export const metadata = { title: "Broker profile" };

// Trifecta Funding's own broker profile (Funding Task 22, spec §5.2), entered once per funding client: the details lenders' programs ask
// for, the figures computed from the records here (never typed), and in the vault the EIN, the owner's date of birth and SSN (contact_id
// null, shown masked) and the broker kit (insurance certificate, W-9, voided check, ID copy). Funding clients only; any other gets a 404.
// The lender hub must be on the client's plan (plans spec §9.4): otherwise the locked page.
export default async function BrokerProfilePage({ params }: PageProps<"/clients/[clientId]/funding/profile">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "lender_hub"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const supabase = await createServerSupabase();
  const [powers, team, broker, location] = await Promise.all([
    getClientPowers(client.id),
    getClientTeam(client.id),
    loadBroker(supabase, client.id, localDate(new Date(), client.timezone)),
    // the footer line's phone when the profile has none: the first location's, as the emails read it (Task F1-7, footedPlain)
    supabase.from("locations").select("phone").eq("client_id", client.id).order("id").limit(1).maybeSingle(),
  ]);
  const p = broker.profile;
  const emails = new Map(team.map((m) => [m.userId, m.email]));

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <h1 className="page-title">Broker profile</h1>
      <Section id="figures" title="Computed figures">
        <FigureRow figures={figureItems(broker.figures)}>Computed from the deals, submissions and lenders here, never typed.</FigureRow>
      </Section>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-2">
        <Section id="details" title="Details">
          <BrokerProfileForm
            clientId={client.id}
            client={{ name: client.name, locationPhone: row(location, "load the business's phone")?.phone ?? null }}
            profile={{
              legal_name: p?.legal_name ?? "",
              dba: p?.dba ?? "",
              entity_type: p?.entity_type ?? "",
              formed_on: p?.formed_on ?? "",
              address: p?.address ?? "",
              website: p?.website ?? "",
              privacy_policy_url: p?.privacy_policy_url ?? "",
              phone: formatPhone(p?.phone ?? null),
              email: p?.email ?? "",
              sales_staff: p?.sales_staff === null || p?.sales_staff === undefined ? "" : String(p.sales_staff),
              states_served: (p?.states_served ?? []).join(", "),
              trade_references: referenceTexts(p?.trade_references).join("\n"),
              insurance_carrier: p?.insurance_carrier ?? "",
              insurance_expires_on: p?.insurance_expires_on ?? "",
            }}
          />
        </Section>
        <Section id="vault" title="Vault">
          <p className="meta">
            The EIN, the owner&apos;s date of birth and SSN, and the broker kit: insurance certificate, W-9, voided check and ID copy. Numbers show
            masked; opening anything asks why and is recorded.
          </p>
          <VaultPanel
            clientId={client.id}
            contactId={null}
            opportunityId={null}
            canOpen={powers.vault}
            classes={["broker_kit"]}
            valueKinds={["ssn", "ein", "dob"]}
            documents={broker.kit.map((d) => ({
              ...d,
              class: d.class as VaultClass,
              uploaded_by: vaultActor(d.uploaded_by, emails),
            }))}
            values={broker.values.map((v) => ({ ...v, kind: v.kind as ValueKind, disposed: v.disposed_at !== null }))}
          />
        </Section>
      </div>
    </div>
  );
}
