import { notFound } from "next/navigation";
import { Collapsible } from "@/components/collapsible";
import { Details, Section } from "@/components/contact-sections";
import { CommissionForm, PartnerDetailsForm, PersonForm, SendDocumentButton, SendLinkButton, StatusButton, TinReveal } from "@/components/funding/partner-forms";
import { PartnerStatus } from "@/components/funding/partner-list";
import { AppLink } from "@/components/app-link";
import { CopyLink } from "@/components/partners/copy-link";
import { appUrl } from "@/lib/app-url";
import { partnerPath } from "@/lib/partners/auth";
import { PageHeader } from "@/components/page-header";
import { getClient, getClientPowers, parseId, row, rows } from "@/lib/data/load";
import { formatDateTime } from "@/lib/format";
import { canSendAgain, DOCUMENT_KINDS, DOCUMENT_WORDS, neededTemplate } from "@/lib/partners/documents";
import { VALUE_LABELS } from "@/lib/vault/files";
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
    supabase
      .from("partners")
      .select("id, code, name, kind, status, created_at, ref_code, earns_commission, contact_id, agreement_request_id, w9_request_id, partner_users(id, name, email, last_sign_in_at)")
      .eq("client_id", client.id)
      .eq("id", id)
      .maybeSingle(),
    supabase.from("partner_programs").select("code, agreement_template_id, w9_template_id, unpaid_agreement_template_id").eq("client_id", client.id).maybeSingle(),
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
  const programRow = row(program, "load the partner program");
  const programCode = programRow?.code;
  const referrals = rows(referralRows, "load the referrals");
  // the agreement and the W-9 (Task 94c): each one's newest request and who it went to, and the taxpayer ID's kind and last 4 (never more).
  // A partner who earns no commission gets no W-9 and the agreement without pay (EN212).
  const earns = partner.earns_commission;
  const kinds = DOCUMENT_KINDS.filter((k) => earns || k === "agreement");
  const requestIds = [partner.agreement_request_id, earns ? partner.w9_request_id : null].filter((r): r is number => r !== null);
  const [requestRows, tinRows] = await Promise.all([
    requestIds.length > 0 ? supabase.from("signing_requests").select("id, status, created_at, signed_at, template_id, signing_signers(email, position)").eq("client_id", client.id).in("id", requestIds) : null,
    partner.contact_id && earns
      ? supabase.from("vault_values").select("id, kind, last4").eq("client_id", client.id).eq("contact_id", partner.contact_id).in("kind", ["ssn", "ein"]).is("disposed_at", null).order("updated_at", { ascending: false }).limit(1)
      : null,
  ]);
  const requests = requestRows ? rows(requestRows, "load the partner's documents") : [];
  const tin = tinRows ? (rows(tinRows, "load the taxpayer ID")[0] ?? null) : null;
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
              ["Earns commission", earns ? "Yes" : "No"],
            ]}
          />
          {powers.admin && (
            <>
              <Collapsible title="Edit details" flat>
                <PartnerDetailsForm clientId={client.id} partner={{ id: partner.id, name: partner.name, kind: partner.kind }} />
              </Collapsible>
              <Collapsible title="Change commission" flat>
                <CommissionForm clientId={client.id} partner={{ id: partner.id, earns }} />
              </Collapsible>
            </>
          )}
        </Section>
        <div className="lg:col-span-2">
          <Section id="documents" title="Documents">
            <p className="meta">
              {earns
                ? "Sent through your e-sign. Signed copies are kept in the vault."
                : "Sent through your e-sign. Signed copies are kept in the vault. This partner earns no commission, so they sign the agreement without pay and no W-9 is asked for."}
            </p>
            <ul aria-label={`${partner.name}'s documents`} className="divide-y rounded-lg border">
              {kinds.map((kind) => {
                const requestId = kind === "agreement" ? partner.agreement_request_id : partner.w9_request_id;
                const request = requests.find((r) => r.id === requestId) ?? null;
                const template = neededTemplate(kind, earns, programRow ?? null);
                // fix round 2 (R2): also after a change of person, or when the signed one is not the version now needed (No to Yes)
                const sendable = canSendAgain(
                  request && { status: request.status, template_id: request.template_id, signerEmail: request.signing_signers.find((s) => s.position === 1)?.email ?? null },
                  template,
                  person?.email ?? null,
                );
                return (
                  <li key={kind} className="flex flex-col gap-2 px-4 py-3 [overflow-wrap:anywhere] sm:flex-row sm:items-center sm:justify-between sm:gap-x-6">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium">{DOCUMENT_WORDS[kind]}</span>
                      <span className="meta tabular-nums">{documentLine(request, client.timezone, !!template)}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      {request && (
                        <AppLink href={`/clients/${client.id}/documents/${request.id}`} className="text-sm font-medium">
                          {`Open the ${kind === "agreement" ? "agreement" : "W-9"}`}
                        </AppLink>
                      )}
                      {powers.admin && sendable && template && !paused && (
                        <SendDocumentButton
                          clientId={client.id}
                          partnerId={partner.id}
                          kind={kind}
                          again={!!request}
                          label={request ? "Send a new one" : `Send the ${kind === "agreement" ? "agreement" : "W-9"}`}
                        />
                      )}
                    </div>
                  </li>
                );
              })}
              {earns && (
              <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-x-6">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium">Taxpayer ID</span>
                  <span className="meta">
                    {tin
                      ? "On file. Opening it needs a reason and a fresh code, and is logged."
                      : "Not given yet. The partner types it in their portal once the W-9 is sent."}
                  </span>
                </div>
                {tin && (
                  <div className="flex items-center gap-3 text-sm">
                    <span>
                      {`${VALUE_LABELS[tin.kind as "ssn" | "ein"]} `}
                      <span className="font-medium tracking-wide tabular-nums">{tin.last4 ? `•••• ${tin.last4}` : "••••"}</span>
                    </span>
                    {powers.vault && <TinReveal id={tin.id} kind={VALUE_LABELS[tin.kind as "ssn" | "ein"]} />}
                  </div>
                )}
              </li>
              )}
            </ul>
          </Section>
        </div>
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

const REQUEST_WORDS: Record<string, string> = {
  sent: "Sent",
  viewed: "Opened, not signed",
  partly_signed: "Partly signed",
  signed: "Signed",
  declined: "Declined",
  voided: "Voided",
  expired: "Expired",
  paper_requested: "Asked for a paper copy",
};

// Where a partner's document stands, in words, with its date (Task 94c).
// The email is the signer's on the request (review I2), which may be an earlier sign-in email.
function documentLine(
  request: { status: string; created_at: string; signed_at: string | null; signing_signers: { email: string | null; position: number }[] } | null,
  timeZone: string,
  hasTemplate: boolean,
): string {
  if (!request) return hasTemplate ? "Not sent yet" : "Not sent yet. Choose its template under Partner agreement and W-9 on Partners.";
  const to = request.signing_signers.find((s) => s.position === 1)?.email;
  if (request.status === "signed" && request.signed_at) return `Signed ${added(request.signed_at, timeZone)}${to ? ` by ${to}` : ""}`;
  const sent = `${added(request.created_at, timeZone)}${to ? ` to ${to}` : ""}`;
  return request.status === "sent" ? `Sent ${sent}` : `${REQUEST_WORDS[request.status] ?? request.status} · sent ${sent}`;
}
