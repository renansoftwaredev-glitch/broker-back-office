import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { Details, Section } from "@/components/contact-sections";
import { AgreementForm, type AgreementRow, AgreementTermsList } from "@/components/funding/agreement-form";
import { CommissionRules } from "@/components/funding/commission-rules";
import { type CriteriaRow, CriteriaPanel } from "@/components/funding/criteria-form";
import { type ContactOption, LenderForm, LenderHeader, LenderStatusChip } from "@/components/funding/lender-form";
import { VaultPanel } from "@/components/funding/vault-panel";
import { NotInPlan } from "@/components/not-in-plan";
import { canManageBilling, getClient, getClientPowers, getMemberRoles, parseId, row, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { contactName } from "@/lib/contacts/phone";
import { LENDER_CLASS_LABELS } from "@/lib/funding/authorizations";
import { CHANNEL_LABELS, type Channel, CRITERIA_COLUMNS, dayWords, type LenderClass, NOT_STATED, programHref, turnTimeWords, yesNo } from "@/lib/funding/lenders";
import type { LenderStatus } from "@/lib/funding/match";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { type VaultClass, vaultActor } from "@/lib/vault/files";

export const metadata = { title: "Lender" };

const AGREEMENT_COLUMNS =
  "id, program_id, vault_document_id, status, section_refs, signed_on, ends_on, term_months, auto_renew, notice_days, renewal_check_days, clawback_days, clawback_returns_after_repayment, extra_client_fee_allowed, volume_minimum_cents, non_circumvention, prospect_protection, exclusivity, insurance_duty, data_security_duty, counsel_reviewed_on";

// One lender of a funding client (Funding Task 21, spec §5.3; DL §9.1; Task 98-3c): the header holds its status as a chip and the next step
// (Pause and Offboard wait in ⋮ and ask first); then its details (only what is stated; the rest named in one line and added under "Add
// details"), where the login is kept (never the password), its criteria per product with their sources, its agreements with every unstated
// term saying so and the signed files as a list, and its commission rules (only for members with money access; the database hides them
// from anyone else). Staff pause or offboard a lender; nobody deletes one here (FR39). The lender hub must be on the client's plan (plans
// spec §9.4): otherwise the locked page.
export default async function LenderPage({ params }: PageProps<"/clients/[clientId]/funding/lenders/[lenderId]">) {
  const route = await params;
  const client = await getClient(parseId(route.clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "lender_hub"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const id = parseId(route.lenderId);
  const supabase = await createServerSupabase();
  const mine = { client_id: client.id };

  const [powers, team, lenderResult, programRows, agreementRows, criteriaRows, contactRows, fileRows] = await Promise.all([
    getClientPowers(client.id),
    getClientTeam(client.id),
    supabase
      .from("lenders")
      .select(
        "id, name, class, status, channel, portal_url, credentials_location, support_desk, turn_time_hours, turn_time_source, bans_double_funding, conduct_notes, next_review_on, manager_contact_id, backup_contact_id",
      )
      .match({ ...mine, id })
      .maybeSingle(),
    supabase.from("lender_programs").select("id, key, name").match({ ...mine, lender_id: id }).order("name"),
    supabase.from("lender_agreements").select(AGREEMENT_COLUMNS).match({ ...mine, lender_id: id }).order("id"),
    supabase.from("lender_criteria").select(CRITERIA_COLUMNS).match({ ...mine, lender_id: id }).order("product"),
    supabase.from("contacts").select("id, first_name, last_name, email, phone, tags").match(mine).contains("tags", ["lender_contact"]).order("first_name"),
    // the signed agreement files: the client's own lender agreement documents, on no contact or deal, this lender's and those tied to no
    // lender (Task QF-2, QA-1 F4: never another lender's)
    supabase
      .from("vault_documents")
      .select("id, class, file_name, status, received_on, uploaded_by, retain_until, lender_id")
      .match({ ...mine, class: "lender_agreement" })
      .is("contact_id", null)
      .is("opportunity_id", null)
      .or(`lender_id.eq.${id},lender_id.is.null`)
      .order("id"),
  ]);
  const lender = row(lenderResult, "load the lender") ?? notFound();
  const status = lender.status as LenderStatus;
  const agreements = rows(agreementRows, "load the agreements").map((a) => ({ ...a, status: a.status as AgreementRow["status"] }));
  const programs = rows(programRows, "load the programs");
  const allFiles = rows(fileRows, "load the agreement files");
  const files = allFiles.filter((f) => f.lender_id === id);
  const untied = allFiles.filter((f) => f.lender_id === null);
  const tagged = rows(contactRows, "load the lender contacts");
  const hasActiveAgreement = agreements.some((a) => a.status === "active");

  // the manager and backup by name, tagged lender_contact or not any more
  const named = [lender.manager_contact_id, lender.backup_contact_id].filter((c): c is number => c !== null && !tagged.some((t) => t.id === c));
  // The untagged manager and backup, and the commission rules (only for members with money access; the database hides them from anyone
  // else): independent, so read together.
  const [others, rules] = await Promise.all([
    named.length
      ? supabase
          .from("contacts")
          .select("id, first_name, last_name, email, phone")
          .match(mine)
          .in("id", named)
          .then((result) => rows(result, "load the lender contacts"))
      : [],
    powers.money
      ? supabase
          .from("lender_commission_rules")
          .select("id, agreement_id, product, position, rate_bp, basis, payout_timing, payout_days, renewal_rate_bp, section_ref")
          .match(mine)
          .in("agreement_id", agreements.map((a) => a.id))
          .order("id")
          .then((result) => rows(result, "load the commission rules"))
      : [],
  ]);
  const contactOf = (contactId: number | null) => {
    const c = [...tagged, ...others].find((t) => t.id === contactId);
    return c ? <AppLink href={`/clients/${client.id}/contacts/${c.id}`}>{contactName(c)}</AppLink> : null;
  };
  // the choices: tagged contacts, and the current manager and backup even if no longer tagged, so a save does not clear them
  const contacts: ContactOption[] = [...tagged, ...others].map((c) => ({ id: c.id, name: contactName(c) }));

  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const programName = new Map(programs.map((p) => [p.id, p.name]));
  const fileName = new Map(allFiles.map((f) => [f.id, f.file_name]));
  // an agreement's file choices: this lender's, then those tied to no lender yet (choosing one ties it to this lender)
  const fileChoices = [
    ...files.filter((f) => f.status === "stored").map((f) => ({ id: f.id, name: f.file_name })),
    ...untied.filter((f) => f.status === "stored").map((f) => ({ id: f.id, name: `${f.file_name} (not tied to a lender)` })),
  ];
  const vaultRows = (list: typeof allFiles) => list.map((d) => ({ ...d, class: d.class as VaultClass, uploaded_by: vaultActor(d.uploaded_by, emails) }));
  const agreementLabel = (index: number) => `Agreement ${index + 1}`;
  const portal = lender.portal_url;
  const kind = Object.hasOwn(LENDER_CLASS_LABELS, lender.class) ? LENDER_CLASS_LABELS[lender.class as LenderClass] : NOT_STATED;

  // Task 98-3c: what the lender states is listed; what it does not is named once, and added under "Add details" (the same form as Edit)
  const facts: [string, ReactNode | null][] = [
    ["Kind", kind],
    ["Partner manager", contactOf(lender.manager_contact_id)],
    ["Backup contact", contactOf(lender.backup_contact_id)],
    ["Channel", lender.channel !== null && Object.hasOwn(CHANNEL_LABELS, lender.channel) ? CHANNEL_LABELS[lender.channel as Channel] : null],
    [
      "Portal",
      portal?.startsWith("https://") ? (
        <a href={portal} rel="noopener noreferrer" className="underline underline-offset-4 [overflow-wrap:anywhere] hover:no-underline">
          {portal}
        </a>
      ) : (
        portal
      ),
    ],
    ["Login kept in", lender.credentials_location],
    ["Support desk", lender.support_desk],
    [
      "Turn time",
      lender.turn_time_hours === null ? null : lender.turn_time_source ? `${turnTimeWords(lender.turn_time_hours)} (source: ${lender.turn_time_source})` : turnTimeWords(lender.turn_time_hours),
    ],
    ["Bans double funding", lender.bans_double_funding === null ? null : yesNo(lender.bans_double_funding)],
    ["Next review", lender.next_review_on ? dayWords(lender.next_review_on) : null],
    ["Conduct notes", lender.conduct_notes],
  ];
  const stated = facts.filter((f): f is [string, ReactNode] => f[1] !== null && f[1] !== "");
  const missing = facts.filter(([, value]) => value === null || value === "").map(([label]) => label.toLowerCase());

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <LenderHeader
        lenderId={lender.id}
        name={lender.name}
        status={status}
        back={`/clients/${client.id}/funding/lenders`}
        meta={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <LenderStatusChip status={status} hasActiveAgreement={hasActiveAgreement} joinHref={programs[0] ? programHref(client.id, programs[0].key) : null} />
            <span>{kind}</span>
          </span>
        }
      />

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <Section id="details" title="Details">
            <Details items={stated} />
            {missing.length > 0 && <p className="meta">{`Not stated yet: ${missing.join(", ")}.`}</p>}
            <Collapsible flat title={missing.length > 0 ? "Add details" : "Edit lender"}>
              <LenderForm
                clientId={client.id}
                contacts={contacts}
                lender={{
                  ...lender,
                  class: lender.class as LenderClass,
                  channel: lender.channel ?? "",
                  portal_url: lender.portal_url ?? "",
                  credentials_location: lender.credentials_location ?? "",
                  support_desk: lender.support_desk ?? "",
                  turn_time_hours: lender.turn_time_hours === null ? "" : String(lender.turn_time_hours),
                  turn_time_source: lender.turn_time_source ?? "",
                  bans_double_funding: lender.bans_double_funding === null ? "" : lender.bans_double_funding ? "yes" : "no",
                  conduct_notes: lender.conduct_notes ?? "",
                  next_review_on: lender.next_review_on ?? "",
                }}
              />
            </Collapsible>
          </Section>

          <Section id="criteria" title="Criteria">
            <CriteriaPanel clientId={client.id} lenderId={lender.id} rows={rows(criteriaRows, "load the criteria") as CriteriaRow[]} />
          </Section>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Section id="agreements" title="Agreements">
            {agreements.length === 0 && <p className="meta">No agreement recorded yet.</p>}
            {agreements.map((a, i) => (
              <article key={a.id} aria-labelledby={`agreement-${a.id}`} className="flex flex-col gap-3 rounded-md border p-4">
                <h3 id={`agreement-${a.id}`} className="font-medium">
                  {agreementLabel(i)}
                  {a.program_id !== null && programName.has(a.program_id) ? `: ${programName.get(a.program_id)}` : ""}
                </h3>
                <p className="text-sm [overflow-wrap:anywhere]">
                  {a.status === "active" ? "Active" : "Ended"}. Signed file: {a.vault_document_id === null ? "none attached" : (fileName.get(a.vault_document_id) ?? "attached")}
                </p>
                <AgreementTermsList agreement={a} />
                <Collapsible flat title={`Edit ${agreementLabel(i).toLowerCase()}`}>
                  <AgreementForm clientId={client.id} lenderId={lender.id} agreement={a} programs={programs} files={fileChoices} />
                </Collapsible>
              </article>
            ))}
            <Collapsible flat title="Add an agreement">
              <AgreementForm clientId={client.id} lenderId={lender.id} agreement={null} programs={programs} files={fileChoices} />
            </Collapsible>
            <div className="flex flex-col gap-3 border-t pt-4">
              <h3 className="font-medium">Agreement files</h3>
              <VaultPanel clientId={client.id} contactId={null} opportunityId={null} lenderId={lender.id} canOpen={powers.vault} classes={["lender_agreement"]} documents={vaultRows(files)} />
            </div>
            {untied.length > 0 && (
              <div className="flex flex-col gap-3 border-t pt-4">
                <h3 className="font-medium">Not tied to a lender</h3>
                <p className="meta">
                  No agreement or upload says which lender these files are for. Open one to check it; if it is this lender&rsquo;s, choose it as the
                  signed file of this lender&rsquo;s agreement, and it moves here.
                </p>
                <VaultPanel clientId={client.id} contactId={null} opportunityId={null} upload={false} canOpen={powers.vault} documents={vaultRows(untied)} />
              </div>
            )}
          </Section>

          {powers.money && (
            <Section id="commission" title="Commission rules">
              {agreements.length === 0 ? (
                <p className="meta">Record an agreement first: commission rules belong to an agreement.</p>
              ) : (
                agreements.map((a, i) => (
                  <CommissionRules key={a.id} clientId={client.id} agreementId={a.id} label={agreementLabel(i)} rules={rules.filter((r) => r.agreement_id === a.id)} />
                ))
              )}
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
