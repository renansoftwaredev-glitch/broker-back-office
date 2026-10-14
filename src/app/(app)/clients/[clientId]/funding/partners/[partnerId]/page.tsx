import { notFound } from "next/navigation";
import { Collapsible } from "@/components/collapsible";
import { Details, Section } from "@/components/contact-sections";
import { PartnerDetailsForm, PersonForm, SendLinkButton, StatusButton } from "@/components/funding/partner-forms";
import { PartnerStatus } from "@/components/funding/partner-list";
import { PageHeader } from "@/components/page-header";
import { getClient, getClientPowers, parseId, row } from "@/lib/data/load";
import { formatDateTime } from "@/lib/format";
import { kindWord } from "@/lib/partners/auth";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Partner" };

const added = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone }).format(new Date(iso));

// One partner of a funding client's program (Task 94a; spec §5, mockup mock-partner-detail): the person who signs in, the partner's
// details, and (from Task 94b) its referrals. Owners and admins send a sign-in link, pause or resume, and edit; staff read.
export default async function PartnerPage({ params }: PageProps<"/clients/[clientId]/funding/partners/[partnerId]">) {
  const route = await params;
  const client = await getClient(parseId(route.clientId));
  if (client.pack_key !== "funding") notFound();
  const id = parseId(route.partnerId);
  const supabase = await createServerSupabase();
  const [powers, result] = await Promise.all([
    getClientPowers(client.id),
    supabase.from("partners").select("id, code, name, kind, status, created_at, partner_users(id, name, email, last_sign_in_at)").eq("client_id", client.id).eq("id", id).maybeSingle(),
  ]);
  const partner = row(result, "load the partner") ?? notFound();
  const person = partner.partner_users[0] ?? null;
  const paused = partner.status === "paused";

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: `/clients/${client.id}/funding/partners`, label: "Partners" }}
        title={partner.name}
        meta={
          <span className="flex flex-wrap items-center gap-2">
            <PartnerStatus status={partner.status} />
            <span className="tabular-nums">{`${partner.code} · ${kindWord(partner.kind)} · Added ${added(partner.created_at, client.timezone)}`}</span>
          </span>
        }
        actions={powers.admin ? <StatusButton clientId={client.id} partner={{ id: partner.id, name: partner.name, status: partner.status }} /> : undefined}
      />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Section id="sign-in" title="Sign-in">
          {person ? (
            <>
              <Details
                items={[
                  ["Person", person.name],
                  ["Email", person.email],
                  ["Last sign-in", person.last_sign_in_at ? formatDateTime(person.last_sign_in_at, client.timezone) : "Never"],
                ]}
              />
              {powers.admin && (
                <>
                  <SendLinkButton clientId={client.id} userId={person.id} email={person.email} paused={paused} />
                  <Collapsible title="Edit person" flat>
                    <PersonForm clientId={client.id} person={{ id: person.id, name: person.name, email: person.email }} />
                  </Collapsible>
                </>
              )}
            </>
          ) : (
            <p className="meta">Nobody signs in for this partner.</p>
          )}
        </Section>
        <Section id="details" title="Details">
          <Details
            items={[
              ["Name", partner.name],
              ["Type", kindWord(partner.kind)],
              ["Partner code", partner.code],
            ]}
          />
          {powers.admin && (
            <Collapsible title="Edit details" flat>
              <PartnerDetailsForm clientId={client.id} partner={{ id: partner.id, name: partner.name, kind: partner.kind }} />
            </Collapsible>
          )}
        </Section>
        <div className="lg:col-span-2">
          <Section id="referrals" title="Referrals">
            <p className="meta">Referrals will show here once this partner sends them.</p>
          </Section>
        </div>
      </div>
    </div>
  );
}
