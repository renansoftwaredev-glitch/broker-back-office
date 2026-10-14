import { notFound } from "next/navigation";
import { Collapsible } from "@/components/collapsible";
import { Details, Section } from "@/components/contact-sections";
import { PartnerDetailsForm, PersonForm, SendLinkButton, StatusButton } from "@/components/funding/partner-forms";
import { PartnerStatus } from "@/components/funding/partner-list";
import { AppLink } from "@/components/app-link";
import { CopyLink } from "@/components/partners/copy-link";
import { appUrl } from "@/lib/app-url";
import { partnerPath } from "@/lib/partners/auth";
import { PageHeader } from "@/components/page-header";
import { getClient, getClientPowers, parseId, row, rows } from "@/lib/data/load";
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
  const [powers, result, program, referralRows] = await Promise.all([
    getClientPowers(client.id),
    supabase.from("partners").select("id, code, name, kind, status, created_at, ref_code, partner_users(id, name, email, last_sign_in_at)").eq("client_id", client.id).eq("id", id).maybeSingle(),
    supabase.from("partner_programs").select("code").eq("client_id", client.id).maybeSingle(),
    // the partner's referrals, newest first (Task 94b): staff see the deal's real stage; the partner sees only a word
    supabase
      .from("referrals")
      .select("id, created_at, first_name, last_name, business_name, source, outcome, owner_consent_at, confirm_sent_at, funded_at, contact_id, opportunity_id, opportunities(name, pipeline_stages(name))")
      .eq("client_id", client.id)
      .eq("partner_id", id)
      .order("created_at", { ascending: false })
      .limit(200),
  ]);
  const partner = row(result, "load the partner") ?? notFound();
  const programCode = row(program, "load the partner program")?.code;
  const referrals = rows(referralRows, "load the referrals");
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
            {programCode && (
              <div className="flex max-w-2xl flex-col gap-1.5">
                <p className="text-sm font-medium">Their referral link</p>
                <p className="meta">Business owners who open it send their own details. We email new ones a button to confirm they want to hear from you.</p>
                <CopyLink url={appUrl(partnerPath(programCode, `/r/${partner.ref_code}`))} label={`Copy ${partner.name}'s referral link`} />
              </div>
            )}
            {referrals.length === 0 ? (
              <p className="meta">Referrals will show here once this partner sends them.</p>
            ) : (
              <ul aria-label={`Referrals from ${partner.name}`} className="divide-y rounded-lg border">
                {referrals.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1 px-4 py-3 [overflow-wrap:anywhere]">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      {r.opportunity_id ? (
                        <AppLink href={`/clients/${client.id}/opportunities/${r.opportunity_id}`} className="font-medium">
                          {r.business_name}
                        </AppLink>
                      ) : r.contact_id ? (
                        <AppLink href={`/clients/${client.id}/contacts/${r.contact_id}`} className="font-medium">
                          {r.business_name}
                        </AppLink>
                      ) : (
                        <span className="font-medium">{r.business_name}</span>
                      )}
                      <span className="meta">{`${r.first_name} ${r.last_name} · ${r.source === "link" ? "Sent their own details" : "Referred by the partner"} · ${added(r.created_at, client.timezone)}`}</span>
                    </div>
                    <div className="flex flex-col items-start gap-0.5 text-sm sm:items-end sm:text-right">
                      <span>{referralStage(r)}</span>
                      <span className="meta">{consentWords(r)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}

// What staff read about where a referral stands: the deal's stage (staff may see it), or the claim's state.
function referralStage(r: { outcome: string; funded_at: string | null; opportunities: { name: string; pipeline_stages: { name: string } | null } | null }): string {
  if (r.outcome === "existing_contact") return "Already a contact: check it on Partners";
  if (r.outcome === "claim_declined") return "Already a contact: no credit";
  if (r.funded_at) return "Funded";
  return r.opportunities?.pipeline_stages?.name ? `Stage: ${r.opportunities.pipeline_stages.name}` : "No deal";
}

// Whether the owner agreed to be contacted (double opt-in, EN210). A known contact is never emailed by a referral.
function consentWords(r: { outcome: string; owner_consent_at: string | null; confirm_sent_at: string | null }): string {
  if (r.owner_consent_at) return "Owner agreed to be contacted";
  if (r.outcome !== "created") return "Already a contact: no confirmation asked";
  return r.confirm_sent_at ? "Waiting for the owner to confirm" : "Confirmation email not sent";
}
