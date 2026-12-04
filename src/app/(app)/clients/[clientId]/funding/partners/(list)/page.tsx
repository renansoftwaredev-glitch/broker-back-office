import { BellRing, TriangleAlert, UsersRound } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Collapsible } from "@/components/collapsible";
import { EmptyState } from "@/components/empty-state";
import { AddPartnerForm, type Claim, ClaimsSection, CopyAddress, PartnerDocumentsForm, PartnersHeader, ProgramForm, SendAllLinks, SignupSwitch, WaitingRequests, type WaitingRequest } from "@/components/funding/partner-forms";
import { type PartnerRow, PartnersTable } from "@/components/funding/partner-list";
import { PageHeader } from "@/components/page-header";
import { appUrl } from "@/lib/app-url";
import { getClient, getClientPowers, parseId, row, rows } from "@/lib/data/load";
import { contactName } from "@/lib/contacts/phone";
import { formatDateTime, plural } from "@/lib/format";
import { partnerPath } from "@/lib/partners/auth";
import { onFileWords, type OnFile } from "@/lib/partners/commissions";
import { businessEmail } from "@/lib/signing/mail";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { scopedDb } from "@/lib/sync/scoped-db";
import { INTROS } from "@/lib/page-intros";

export const metadata = { title: "Partners" };

const INTRO = INTROS.partners;

// The partner portal's staff side (Task 94a; spec §5, mockup mock-partners-list): a funding client's partner program and its partners.
// Funding clients only (EN182); any other client gets a 404. Whoever reaches the client reads; owners and admins start the program, add,
// edit and pause partners and send sign-in links, and (Task 94b) decide referrals of contacts the client already had. A missing email
// sender is said in words, since partners then get no links. Task 98-3 (92-7 carry): one notice at a time (the missing sender first, else the
// referral workflow tip), Add a partner opens from the header, and the partners are a data list.
export default async function PartnersPage({ params }: PageProps<"/clients/[clientId]/funding/partners">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  const supabase = await createServerSupabase();
  const [powers, program, partnerRows, claimRows, templateRows, onFileRows, requestRows] = await Promise.all([
    getClientPowers(client.id),
    supabase.from("partner_programs").select("code, name, kind, self_signup, agreement_template_id, w9_template_id, unpaid_agreement_template_id").eq("client_id", client.id).maybeSingle(),
    supabase.from("partners").select("id, code, name, kind, status, earns_commission, partner_users(name, email, last_sign_in_at)").eq("client_id", client.id).order("name"),
    // referrals of contacts the client already had, oldest first (Task 94b)
    supabase
      .from("referrals")
      .select("id, created_at, first_name, last_name, business_name, partner_id, partners(name), contacts(id, first_name, last_name, email, phone)")
      .eq("client_id", client.id)
      .eq("outcome", "existing_contact")
      .order("created_at")
      .limit(100),
    // the client's live signing templates, for the partner agreement and the W-9 (Task 94c)
    supabase.from("signing_templates").select("id, name").eq("client_id", client.id).is("archived_at", null).order("name"),
    // what is on file for each partner's current person (Task 94d: the Documents column)
    supabase.rpc("partner_documents_on_file", { p_client_id: client.id }),
    // broker P1 Task 3: agents who asked to join and confirmed their email, oldest first
    supabase.from("partner_applications").select("id, name, company, email, phone, confirmed_at").eq("client_id", client.id).eq("status", "waiting").order("confirmed_at").limit(100),
  ]);
  const current = row(program, "load the partner program");

  if (!current) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title="Partners" intro={INTRO} />
        <section aria-labelledby="start-heading" className="card flex max-w-3xl flex-col gap-4 p-5">
          <h2 id="start-heading" className="section-title">
            Start your partner program
          </h2>
          <p className="max-w-prose text-sm text-muted-foreground">Partners get their own sign-in page on this app. Nothing is sent until you add a partner.</p>
          {powers.admin ? (
            <ProgramForm clientId={client.id} program={{ name: client.name, kind: "funding", isNew: true }} />
          ) : (
            <p className="text-sm">An owner or admin can start the program.</p>
          )}
        </section>
      </div>
    );
  }

  const onFile = new Map(rows(onFileRows, "load the partners' documents").map((f) => [f.partner_id, f as OnFile]));
  const partners: PartnerRow[] = rows(partnerRows, "load the partners").map(({ partner_users, earns_commission, ...p }) => {
    const person = partner_users[0];
    const lastSignIn = person?.last_sign_in_at ? formatDateTime(person.last_sign_in_at, client.timezone) : "Never";
    return { ...p, person: person ? { name: person.name, email: person.email, lastSignIn } : null, documents: onFileWords(onFile.get(p.id), earns_commission) };
  });
  const active = partners.filter((p) => p.status === "active").length;
  const claims: Claim[] = rows(claimRows, "load the referrals to check").map((r) => ({
    id: r.id,
    partner: r.partners.name,
    partnerId: r.partner_id,
    date: formatDateTime(r.created_at, client.timezone),
    owner: `${r.first_name} ${r.last_name}`,
    business: r.business_name,
    contact: r.contacts ? { id: r.contacts.id, name: contactName(r.contacts) } : null,
  }));
  const requests: WaitingRequest[] = rows(requestRows, "load the partner requests").map((r) => ({
    id: r.id,
    name: r.name,
    company: r.company,
    email: r.email,
    phone: r.phone,
    date: formatDateTime(r.confirmed_at ?? "", client.timezone),
  }));
  const { sender } = await businessEmail(scopedDb(createAdminSupabase(), client.id));

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <PartnersHeader
        intro={INTRO}
        meta={partners.length > 0 ? `${plural(partners.length, "partner")} · ${active} active` : undefined}
        commissionsHref={powers.money ? `/clients/${client.id}/funding/partners/commissions` : null}
        addForm={powers.admin ? <AddPartnerForm clientId={client.id} /> : null}
      />
      <CopyAddress url={appUrl(partnerPath(current.code, "/sign-in"))} />
      {!sender ? (
        <p className="flex items-start gap-2 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            No email account is connected, so partners will not get their sign-in links.{" "}
            <Link href={`/clients/${client.id}/settings/connections`} className="font-medium underline underline-offset-2">
              Connect one in Settings
            </Link>
            .
          </span>
        </p>
      ) : (
        <p className="flex items-start gap-2 rounded-lg bg-info-soft px-4 py-3 text-sm text-info">
          <BellRing aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            {"Every referral alerts the owners and admins here in the app. To also give the team a call task due within the hour, switch on the "}
            <Link href={`/clients/${client.id}/workflows`} className="font-medium underline underline-offset-2">
              Partner referral received
            </Link>
            {" workflow."}
          </span>
        </p>
      )}
      <WaitingRequests clientId={client.id} requests={requests} canDecide={powers.admin} />
      <ClaimsSection clientId={client.id} claims={claims} canDecide={powers.admin} />
      {powers.admin && active > 0 && <SendAllLinks clientId={client.id} active={active} />}
      {partners.length > 0 ? (
        <PartnersTable clientId={client.id} partners={partners} />
      ) : (
        <EmptyState icon={UsersRound} title="No partners yet">
          {powers.admin ? "Add your first partner with Add a partner above, and we will email them a sign-in link." : "An owner or admin can add partners."}
        </EmptyState>
      )}
      {powers.admin && (
        <div className="flex max-w-4xl flex-col gap-4">
          <Collapsible title="Program settings">
            <ProgramForm clientId={client.id} program={{ name: current.name, kind: current.kind, isNew: false }} />
            <SignupSwitch clientId={client.id} on={current.self_signup} url={appUrl(partnerPath(current.code, "/join"))} />
          </Collapsible>
          <Collapsible title="Partner agreement and W-9">
            <p className="max-w-prose text-sm text-muted-foreground">
              The templates each partner gets to sign: the agreement with or without commission, and a W-9 only for partners who earn commission. Send them from a partner&apos;s page. Partners type their taxpayer ID into their portal, where it is
              stored encrypted, never into the W-9.
            </p>
            <PartnerDocumentsForm
              clientId={client.id}
              templates={rows(templateRows, "load the templates")}
              current={{ agreement: current.agreement_template_id, w9: current.w9_template_id, unpaid: current.unpaid_agreement_template_id }}
            />
          </Collapsible>
        </div>
      )}
    </div>
  );
}
