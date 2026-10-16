import Link from "next/link";
import { notFound } from "next/navigation";
import { Collapsible } from "@/components/collapsible";
import { Details, Section } from "@/components/contact-sections";
import { AdjustForm, ClearRuleButton, RuleForm } from "@/components/funding/commission-forms";
import { CommissionForm, PartnerDetailsForm, PersonForm, SendDocumentButton, SendLinkButton, StatusButton, TinReveal } from "@/components/funding/partner-forms";
import { PartnerStatus } from "@/components/funding/partner-list";
import { AppLink } from "@/components/app-link";
import { CopyLink } from "@/components/partners/copy-link";
import { LineWord } from "@/components/partners/line-word";
import { formatMoney } from "@/lib/money";
import { firstPerson, lineName, onFileWords, type OnFile, rateWords } from "@/lib/partners/commissions";
import { staffConsentWords, staffReferralStage } from "@/lib/partners/referral-form";
import { localDate } from "@/lib/time";
import { appUrl } from "@/lib/app-url";
import { partnerPath } from "@/lib/partners/auth";
import { PageHeader } from "@/components/page-header";
import { DataList } from "@/components/ui/data-list";
import { getClient, getClientPowers, parseId, row, rows } from "@/lib/data/load";
import { formatDateTime } from "@/lib/format";
import { canSendAgain, DOCUMENT_KINDS, DOCUMENT_WORDS, neededTemplate, openOnOtherTemplate } from "@/lib/partners/documents";
import { VALUE_LABELS } from "@/lib/vault/files";
import { kindWord } from "@/lib/partners/auth";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Partner" };

const renderedAt = () => Date.now(); // read when the page is rendered, on every request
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
      .select("id, code, name, kind, status, created_at, ref_code, earns_commission, contact_id, tin_value_id, agreement_request_id, w9_request_id, partner_users(id, name, email, last_sign_in_at)")
      .eq("client_id", client.id)
      .eq("id", id)
      .maybeSingle(),
    supabase.from("partner_programs").select("code, agreement_template_id, w9_template_id, unpaid_agreement_template_id").eq("client_id", client.id).maybeSingle(),
    // the partner's referrals, newest first (Task 94b): staff see the deal's real stage; the partner sees only a word
    supabase
      .from("referrals")
      .select("id, created_at, first_name, last_name, business_name, purpose, source, outcome, consent_version, owner_consent_at, confirm_sent_at, funded_at, contact_id, opportunity_id, opportunities(name, pipeline_stages(name))")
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
  const [requestRows, tinRows, contactRow, commission] = await Promise.all([
    requestIds.length > 0 ? supabase.from("signing_requests").select("id, status, created_at, signed_at, template_id, signing_signers(email, position)").eq("client_id", client.id).in("id", requestIds) : null,
    // Task 92-7 (92-6 carry): the taxpayer ID the partner gave (partners.tin_value_id), not any number in the contact's file
    partner.contact_id && partner.tin_value_id && earns
      ? supabase.from("vault_values").select("id, kind, last4").eq("client_id", client.id).eq("id", partner.tin_value_id).eq("contact_id", partner.contact_id).is("disposed_at", null).limit(1)
      : null,
    // the stored contact's email: after a change of person the taxpayer ID on file is the former person's (Task 94d, 94c carry), and an open
    // request to it waits while that email is the sign-in email (Task 92-7, C50)
    partner.contact_id ? supabase.from("contacts").select("email").eq("client_id", client.id).eq("id", partner.contact_id).maybeSingle() : null,
    powers.money ? loadCommission(supabase, client.id, partner.id, localDate(new Date(), client.timezone).slice(0, 4)) : null,
  ]);
  const requests = requestRows ? rows(requestRows, "load the partner's documents") : [];
  const tin = tinRows ? (rows(tinRows, "load the taxpayer ID")[0] ?? null) : null;
  const person = firstPerson(partner.partner_users); // the lowest id, as the database reads it (C53)
  const paused = partner.status === "paused";
  const contact = contactRow ? row(contactRow, "load the partner's contact") : null;
  const formerPerson = !!tin && !!person && (contact?.email ?? "").toLowerCase() !== person.email;
  const now = renderedAt(); // a referral of the last minutes is still being emailed (C41)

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
                const state = request && {
                  status: request.status,
                  template_id: request.template_id,
                  signerEmail: request.signing_signers.find((s) => s.position === 1)?.email ?? null,
                  contactEmail: contact?.email ?? null,
                };
                // fix round 1 (m4): a signed W-9 with no taxpayer ID the payout gate counts can go again, so the partner can give one
                const sendable = canSendAgain(state, template, person?.email ?? null, kind === "w9" && earns && !tin);
                return (
                  <li key={kind} className="flex flex-col gap-2 px-4 py-3 [overflow-wrap:anywhere] sm:flex-row sm:items-center sm:justify-between sm:gap-x-6">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium">{DOCUMENT_WORDS[kind]}</span>
                      <span className="meta tabular-nums">{documentLine(request, client.timezone, !!template)}</span>
                      {powers.admin && openOnOtherTemplate(state, template, person?.email ?? null) && (
                        <span className="meta">{`This one went from another template than the one ${partner.name} needs now. Void it on its page, then send the new one.`}</span>
                      )}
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
                    {formerPerson
                      ? `Needs a new W-9: the one on file is from ${contact?.email ?? "an earlier person"}, not ${person?.email}.`
                      : tin
                        ? "On file. Opening it needs a reason and a fresh code, and is logged."
                        : requests.find((r) => r.id === partner.w9_request_id)?.status === "signed"
                          ? "Not given yet. Send a new W-9: the partner types it in their portal while the W-9 waits to be signed."
                          : "Not given yet. The partner types it in their portal once the W-9 is sent."}
                  </span>
                </div>
                {tin && !formerPerson && (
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
        {commission && (
          <div className="lg:col-span-2">
            <CommissionSection clientId={client.id} partner={{ id: partner.id, name: partner.name }} earns={earns} timeZone={client.timezone} {...commission} />
          </div>
        )}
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
              // Task 98-3 (92-7 carry): a data list; the business opens its deal (or contact) as a whole row
              <DataList
                bare
                className="rounded-lg border"
                caption={`Referrals from ${partner.name}`}
                rows={referrals}
                rowKey={(r) => r.id}
                columns={[
                  {
                    header: "Business",
                    phone: "title",
                    className: "[overflow-wrap:anywhere]",
                    cell: (r) =>
                      r.opportunity_id || r.contact_id ? (
                        <Link href={`/clients/${client.id}/${r.opportunity_id ? `opportunities/${r.opportunity_id}` : `contacts/${r.contact_id}`}`} className="row-link">
                          {r.business_name}
                        </Link>
                      ) : (
                        <span className="font-semibold">{r.business_name}</span>
                      ),
                  },
                  {
                    header: "From",
                    phone: "meta",
                    cell: (r) => `${r.first_name} ${r.last_name} · ${r.source === "link" ? "Sent their own details" : "Referred by the partner"} · ${added(r.created_at, client.timezone)}`,
                  },
                  { header: "For", phone: "below", cell: (r) => `For: ${r.purpose}` },
                  { header: "Where it is", phone: "below", cell: (r) => staffReferralStage({ ...r, stage: r.opportunities?.pipeline_stages?.name ?? null }) },
                  { header: "Contact", phone: "below", cell: (r) => <span className="text-muted-foreground">{staffConsentWords(r, now)}</span> },
                ]}
              />
            )}
          </Section>
        </div>
      </div>
    </div>
  );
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

// The partner's commission (Task 94d; mockup mock-staff-partner-commission), for money holders: its rate (its own or the program's), what a
// payout still needs, what it is owed (every open line: fix round 1, m1) and was paid this year (voided payouts left out, I1), its newest
// lines with their staff-only reasons, and an adjustment form.
async function loadCommission(supabase: Awaited<ReturnType<typeof createServerSupabase>>, clientId: number, partnerId: number, year: string) {
  const [rules, lines, open, paid, onFile] = await Promise.all([
    supabase.from("commission_rules").select("partner_id, kind, rate_bp, flat_cents").eq("client_id", clientId).or(`partner_id.is.null,partner_id.eq.${partnerId}`),
    supabase
      .from("commission_lines")
      .select("id, created_at, kind, amount_cents, status, note, void_reason, opportunity_id, referrals(business_name)")
      .eq("client_id", clientId)
      .eq("partner_id", partnerId)
      .order("created_at", { ascending: false })
      .limit(50),
    supabase.from("commission_lines").select("amount_cents").eq("client_id", clientId).eq("partner_id", partnerId).in("status", ["pending", "approved"]).limit(10000),
    supabase.from("payouts").select("total_cents").eq("client_id", clientId).eq("partner_id", partnerId).is("voided_at", null).gte("paid_on", `${year}-01-01`).lte("paid_on", `${year}-12-31`),
    supabase.rpc("partner_documents_on_file", { p_client_id: clientId }),
  ]);
  const ruleList = rows(rules, "load the rates");
  return {
    own: ruleList.find((r) => r.partner_id === partnerId) ?? null,
    program: ruleList.find((r) => r.partner_id === null) ?? null,
    lines: rows(lines, "load the partner's commission"),
    owed: rows(open, "load the partner's open lines").reduce((s, l) => s + l.amount_cents, 0),
    paidYear: rows(paid, "load the partner's payouts").reduce((s, p) => s + p.total_cents, 0),
    year,
    onFile: rows(onFile, "load the partner's documents").find((f) => f.partner_id === partnerId) as OnFile | undefined,
  };
}

function CommissionSection({
  clientId,
  partner,
  earns,
  timeZone,
  own,
  program,
  lines,
  owed,
  paidYear,
  year,
  onFile,
}: Awaited<ReturnType<typeof loadCommission>> & { clientId: number; partner: { id: number; name: string }; earns: boolean; timeZone: string }) {
  const docs = onFileWords(onFile, earns);
  return (
    <Section id="commission" title="Commission">
      {!earns ? (
        <p className="meta">This partner earns no commission. Switch Earns commission to Yes under Details to set a rate and pay them.</p>
      ) : (
        <>
          <p className="meta tabular-nums">{`Waiting to be paid: ${formatMoney(owed)} · Paid in ${year}: ${formatMoney(paidYear)}`}</p>
          <p className={`rounded-lg px-4 py-3 text-sm ${docs.ready ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}>
            {docs.ready ? "Agreement with commission, W-9 and taxpayer ID on file. Payouts can be recorded." : `${docs.words} before a payout can be recorded.`}
          </p>
          <p className="text-sm">
            {"Rate: "}
            <span className="font-medium">{rateWords(own ?? program)}</span>
            <span className="text-muted-foreground">{own ? " (this partner's own)" : " (the program rate)"}</span>
          </p>
          <div className="flex flex-col gap-3">
            <Collapsible title={own ? "Change this partner's rate" : "Set a rate for this partner"} flat>
              <RuleForm clientId={clientId} partnerId={partner.id} rule={own} />
            </Collapsible>
            {own && <ClearRuleButton clientId={clientId} partnerId={partner.id} />}
            <Collapsible title="Add an adjustment" flat>
              <AdjustForm clientId={clientId} partnerId={partner.id} />
            </Collapsible>
          </div>
        </>
      )}
      {lines.length > 0 && (
        // Task 98-3 (92-7 carry): a data list; a line with a deal opens it as a whole row
        <DataList
          bare
          className="rounded-lg border"
          caption={`${partner.name}'s commission lines`}
          rows={lines}
          rowKey={(l) => l.id}
          columns={[
            {
              header: "Line",
              phone: "title",
              className: "[overflow-wrap:anywhere]",
              cell: (l) => {
                const name = lineName({ kind: l.kind, business: l.referrals?.business_name ?? null });
                return (
                  <span className="flex flex-col">
                    {l.opportunity_id ? (
                      <Link href={`/clients/${clientId}/opportunities/${l.opportunity_id}`} className="row-link">{name}</Link>
                    ) : (
                      <span className="font-semibold">{name}</span>
                    )}
                    {l.note && <span className="meta font-normal">{`Why: ${l.note}`}</span>}
                    {l.status === "void" && l.void_reason && <span className="meta font-normal">{`Cancelled: ${l.void_reason}`}</span>}
                  </span>
                );
              },
            },
            { header: "Added", phone: "meta", className: "tabular-nums whitespace-nowrap", cell: (l) => added(l.created_at, timeZone) },
            { header: "Status", phone: "meta", cell: (l) => <LineWord line={l} who="staff" /> },
            {
              header: "Amount",
              phone: "aside",
              num: true,
              cell: (l) => <span className={`font-medium ${l.amount_cents < 0 ? "text-destructive" : ""}`}>{formatMoney(l.amount_cents)}</span>,
            },
          ]}
        />
      )}
      <AppLink href={`/clients/${clientId}/funding/partners/commissions`} className="text-sm font-medium">
        Approve and pay on Commissions
      </AppLink>
    </Section>
  );
}
