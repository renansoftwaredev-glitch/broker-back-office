import { Banknote } from "lucide-react";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { CallButton } from "@/components/calls";
import { MoveNextButton } from "@/components/move-next-button";
import { RecordHeader } from "@/components/record-header";
import { StageRail, stageLeftFrom } from "@/components/stage-rail";
import { ReferredBy } from "@/components/partners/referred-by";
import { ChecklistButton } from "@/components/checklist-button";
import { ContactAppointments } from "@/components/contact-appointments";
import { InvoiceList, type InvoiceRecord } from "@/components/invoice-list";
import { INVOICE_LIST_COLUMNS, withPlanRows } from "@/lib/payments/plan-rows";
import { isStatusOnly } from "@/lib/automation/content";
import { TaskForm } from "@/components/contact-forms";
import { appointmentRows, Collapsible, CustomFields, Details, Section, TaskList, Timeline } from "@/components/contact-sections";
import { LinkPanel } from "@/components/funding/link-panel";
import { FundingDealView } from "@/components/funding/deal/funding-deal-view";
import { MarkFundedForm } from "@/components/funding/mark-funded-form";
import { MoneySection } from "@/components/funding/money-section";
import { ReadinessCard } from "@/components/funding/readiness-card";
import { StatusUpdateButton } from "@/components/funding/status-update-button";
import { type TradelineRow, TradelinesPanel } from "@/components/funding/tradelines-panel";
import { VaultPanel } from "@/components/funding/vault-panel";
import { MoveStageForm } from "@/components/move-stage-form";
import { EditDealForm } from "@/components/opportunity-form";
import { OwnerForm } from "@/components/owner-form";
import { ProposalSection } from "@/components/proposal-section";
import { AuditSection } from "@/components/business-audit/audit-section";
import { SendForSignatureForm } from "@/components/send-for-signature-form";
import { SigningTable } from "@/components/signing-events";
import { StatusBadge } from "@/components/status-badge";
import { checklistOf } from "@/lib/checklists";
import { type AuthKind, givenGrants, isFundingPack } from "@/lib/funding/authorizations";
import { agreedFeeScope, agreementSignedAt } from "@/components/funding/deal/offer-rows";
import { loadFundingConsents } from "@/lib/data/funding-consents";
import { fundingFooter } from "@/lib/funding/footer";
import { dealPeriods } from "@/lib/funding/statement-server";
import { askLabel, dealFacts, submissionLenderIds } from "@/lib/funding/deal-facts";
import { GROWTH_WORDS } from "@/lib/funding/gaps";
import { programHref } from "@/lib/funding/lenders";
import { matchLenders } from "@/lib/funding/match";
import { feeFigures, markFundedState, MONEY_WORDS, noFeeWarning } from "@/lib/funding/money";
import type { AdvanceRow } from "@/lib/funding/advances";
import { choiceAction, clocks, declineWords, NO_DISCLOSURE_WORDS, OFFER_WORDS, stipDeletable } from "@/lib/funding/offers";
import { READINESS_WORDS, readinessLanes } from "@/lib/funding/readiness";
import { CARD_PRODUCTS, chosenLender, matchRows, nextLenders, packageAnswers, packageDocuments, requiredDocuments, signedCopies, unsignedOwners } from "@/lib/funding/submissions";
import { BUSINESS_CREDIT, type Bureau, TIER2_STAGE, tier2Lock, type TradelineType, verifiedCount } from "@/lib/funding/tradelines";
import type { DealRenewal } from "@/lib/funding/renewals";
import { watchRowsOf } from "@/lib/funding/watch";
import { isRecord } from "@/lib/record";
import { loadDealLenders } from "@/lib/data/lenders";
import { canManageBilling, getClient, getClientPowers, getDemoClient, getMemberRoles, getUserId, one, parseId, row, rows, signedCopyTitles, signingContracts, signingRows, signingTemplates, timelineMessages, timelineSignings } from "@/lib/data/load";
import { DEMO_WORDS } from "@/lib/demo/words";
import { loadReadiness } from "@/lib/data/readiness";
import { getClientTeam } from "@/lib/data/team";
import { customFormValue, toFieldDefs } from "@/lib/fields/form";
import { callReadiness } from "@/lib/calls/ready";
import { contactName, formatCustomValue, formatPhone } from "@/lib/contacts/phone";
import { getAppointmentViewer, getBookingCalendars } from "@/lib/data/calendar-board";
import { dayIn, formatDateTime, formatMoney } from "@/lib/format";
import type { Supabase } from "@/lib/actions/common";
import { loadOffer } from "@/lib/proposals/load";
import { DEFAULT_OFFER, type PlanKey } from "@/lib/proposals/offer";
import { acceptPlanKeys } from "@/lib/proposals/status";
import { copyLinkReason } from "@/lib/funding/copy-link";
import { moduleOn } from "@/lib/plans/entitlements";
import { EXCLUDED_KINDS } from "@/lib/signing/disclosure";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";
import { type VaultClass, vaultActor } from "@/lib/vault/files";

export const metadata = { title: "Deal" };

// The document link (Task 13): the deal's links and what they asked for, the kinds with a published text, the funding clients a summary
// can go to (share_summary), and the grants given on this deal or on none, newest first, each in force or not by ruling FR25 over all the
// contact's authorizations (a revocation on another deal withdraws this deal's grants too).
async function linkData(supabase: Supabase, clientId: number, dealId: number, contactId: number | null) {
  const mine = { client_id: clientId };
  const [links, texts, targets, all] = await Promise.all([
    supabase
      .from("document_links")
      .select("id, contact_id, created_at, issued_at, expires_at, revoked_at, source, document_requests(id, kind, position, title, status, reason, item_key, stip_id, created_at, received_at)")
      .match({ ...mine, opportunity_id: dealId })
      .order("created_at", { ascending: false })
      .order("position", { referencedTable: "document_requests" }),
    supabase.from("authorization_texts").select("kind").match(mine),
    supabase.from("clients").select("id, name").eq("pack_key", "funding").neq("id", clientId).order("name"),
    (async () =>
      contactId === null
        ? []
        : rows(
            await supabase.from("authorizations").select("id, contact_id, opportunity_id, kind, status, revokes_id, captured_at, scope").match({ ...mine, contact_id: contactId }),
            "load the authorizations",
          ))(),
  ]);
  return {
    // read when the page is rendered, which is on every request
    links: rows(links, "load the document links").map((l) => ({
      ...l,
      state: l.revoked_at ? ("off" as const) : Date.parse(l.expires_at) <= Date.now() ? ("expired" as const) : ("active" as const),
    })),
    kinds: [...new Set(rows(texts, "load the authorization texts").map((t) => t.kind as AuthKind))],
    targets: rows(targets, "load the clients"),
    grants: givenGrants(all, dealId),
    // F1-6b: the fee the client agreed (FX-0) as Mark funded bills it, the contact's newest fee terms in force (fix round 1, M7); shown to
    // money holders only
    feeScope: agreedFeeScope(all),
    // F2-B: when the contact signed the fee agreement (every member reads its rows, C574), for the Missing item and the Apply phase
    agreementSignedAt: agreementSignedAt(all),
  };
}

// The deal's application signing requests (C433, C428), each signer by position (EN890 M5): the funding view's Apply phase, and the signed
// copies the packages list and the readiness card counts (F2-2b).
const applicationRequests = async (supabase: Supabase, clientId: number, dealId: number) =>
  rows(
    await supabase
      .from("signing_requests")
      .select("id, status, signed_at, sent_by, sent_at, contact_id, created_at, signed_document_id, signing_signers(contact_id, status, name)")
      .match({ client_id: clientId, opportunity_id: dealId, purpose: "funding_application" })
      .order("id")
      .order("position", { referencedTable: "signing_signers" }),
    "load the application",
  );

// F1-6b: what the funding deal page reads beyond F1-6a's rows (spec §14.3, §15.2, §16.4, §17.1): the offers' new figures, the stips with
// their items and phases, the approved messages still waiting (Cancel reminders), the footer the Send dialog shows, the application's
// signing requests (C433, C428), the contact's consents and Do not disturb from F1-1's loader (C414; F1-2g gave it dnd, so the page reads
// no contact_dnd of its own: Task F1-10, EN729), the items the deal's vault holds (C463: deal_items_held, item keys only, whatever the
// member's own vault grant), and with the vault grant the reader's rows (row-level security gives anyone else none, G1); with the money
// grant the commission rules. Each through the member's own session. F2-2b (F-2 spec §9.3): the signed application copies every package
// lists, and the deal's contact and its company's other contacts, for the 20%+ owners who have not signed. The application's signing
// requests are the page's own read (applicationRequests), which the readiness card reads too (fix round 1, EN890 I2).
async function fundingData(
  supabase: Supabase,
  client: { id: number; name: string },
  dealId: number,
  contactId: number | null,
  companyId: number | null,
  applications: ReturnType<typeof applicationRequests>,
  vault: boolean,
  money: boolean,
) {
  const clientId = client.id;
  const mine = { client_id: clientId };
  const [stated, stips, waiting, broker, location, signing, consents, held, reader, rules, people, asks, advances, handedOut] = await Promise.all([
    supabase.from("offers").select("id, lender_fees_cents, payoff_cents, term_text, factor_rate, apr_bp, apr_basis, holdback_bp, payoff_advance_id").match({ ...mine, opportunity_id: dealId }),
    supabase.from("submission_stips").select("id, submission_id, item_key, phase, title, due_on, status, submissions!inner(opportunity_id)").match({ ...mine, "submissions.opportunity_id": dealId }).order("id"),
    supabase.from("client_messages").select("id, template, approved_at, due_at, item_keys").match({ ...mine, opportunity_id: dealId, status: "queued", approval: "person" }).order("id"),
    supabase.from("broker_profiles").select("legal_name, dba, address, phone").match(mine).maybeSingle(),
    supabase.from("locations").select("phone").match(mine).order("id").limit(1).maybeSingle(),
    applications,
    contactId === null ? null : loadFundingConsents(supabase, clientId, contactId),
    supabase.rpc("deal_items_held", { p_opportunity_id: dealId }),
    vault
      ? Promise.all([
          supabase.from("statement_reads").select("id, vault_document_id, status, error_code, requested_at, read_at, discarded_at, page_count").match({ ...mine, opportunity_id: dealId }).order("id"),
          supabase.from("statement_flags").select("read_id, kind, page, detail, statement_reads!inner(opportunity_id)").match({ ...mine, "statement_reads.opportunity_id": dealId }).order("id"),
          supabase.from("statement_figures").select("key, value, corrected, note, confirmed_by, confirmed_at, read_ids, proposed").match({ ...mine, opportunity_id: dealId }),
          dealPeriods(supabase, dealId),
        ])
      : null,
    money ? supabase.from("lender_agreements").select("lender_id, extra_client_fee_allowed, lender_commission_rules(product, rate_bp, basis)").match({ ...mine, status: "active" }) : null,
    contactId === null
      ? null
      : supabase
          .from("contacts")
          .select("id, first_name, last_name, email, phone, custom")
          .match(mine)
          .or(companyId === null ? `id.eq.${contactId}` : `id.eq.${contactId},company_id.eq.${companyId}`)
          .order("id"),
    // EN908 (M2): when each owner was asked, by a person's approval of owner_sign_ready to them; F2-H fix round 1 (EN933, 2): and when the
    // application's email was approved to the deal's contact
    supabase
      .from("client_messages")
      .select("template, contact_id, approved_at, status")
      .match({ ...mine, opportunity_id: dealId, approval: "person" })
      .in("template", ["owner_sign_ready", "application_ready"]),
    // F2-D (F-2 spec §7): the deal's current advances and loans, oldest first
    supabase
      .from("funding_advances")
      .select("id, lender_name, balance_cents, original_cents, payback_cents, payment_cents, payment_every, terms_text, source, as_of, status, paid_off_offer_id, created_by")
      .match({ ...mine, opportunity_id: dealId })
      .order("id"),
    supabase.rpc("deal_links_handed_out", { p_opportunity_id: dealId }), // F2-H fix round 1 (EN933, 1): the links whose token went out
  ]);
  const messages = rows(asks, "load the owners' asks");
  return {
    stated: rows(stated, "load the offers' figures"),
    stips: rows(stips, "load the conditions"),
    waiting: rows(waiting, "load the messages waiting"),
    footer: (() => {
      const b = row(broker, "load the broker profile");
      return fundingFooter({ clientName: client.name, legalName: b?.legal_name ?? null, dba: b?.dba ?? null, address: b?.address ?? null, phone: b?.phone ?? null, locationPhone: row(location, "load the business's phone")?.phone ?? null });
    })(),
    applications: signing,
    signedCopies: signedCopies(signing),
    unsigned: people ? unsignedOwners(rows(people, "load the owners"), signing) : null,
    people: people ? rows(people, "load the owners") : [], // F2-C2: each owner's line and Ask in the Apply phase and Missing
    ownerAsks: messages.filter((m) => m.template === "owner_sign_ready"),
    handedOut: row(handedOut, "load the links handed out") ?? [],
    // the newest approval of the application's email to the deal's contact that went or still goes (not cancelled, skipped or a task)
    applicationEmailed:
      messages
        .filter((m) => m.template === "application_ready" && m.contact_id === contactId && m.approved_at !== null && ["queued", "sent"].includes(m.status))
        .map((m) => m.approved_at!)
        .sort()
        .at(-1) ?? null,
    advances: rows(advances, "load the current advances") as AdvanceRow[], // source and status: the table's checks hold them to AdvanceRow's
    consents,
    dnd: consents?.dnd ?? false,
    held: rows(held, "load what the deal's vault holds"),
    reader: reader && {
      reads: rows(reader[0], "load the statement reads"),
      flags: rows(reader[1], "load the statement flags"),
      confirmations: rows(reader[2], "load the confirmed numbers"),
      periods: reader[3],
    },
    rules: rules ? rows(rules, "load the commission rules").flatMap((a) => a.lender_commission_rules.map((r) => ({ lender_id: a.lender_id, ...r }))) : null,
    // fix round 2 (N5): as deal_mark_funded reads it, a lender bars the fee when every active agreement says no extra client fee
    barsFee: rules
      ? Object.fromEntries(
          [...new Set(rows(rules, "load the agreements").map((a) => a.lender_id))].map((id) => [id, rows(rules, "load the agreements").filter((a) => a.lender_id === id).every((a) => a.extra_client_fee_allowed === false)]),
        )
      : null,
  };
}

const HISTORY_LIMIT = 100;
// The funding pack's deal pipelines that go to lenders: their deals show the Lenders section (Task 24).
const LENDER_PIPELINES = ["business_funding", "personal_funding"];

export default async function OpportunityPage({ params }: PageProps<"/clients/[clientId]/opportunities/[opportunityId]">) {
  const route = await params;
  const clientId = parseId(route.clientId);
  const id = parseId(route.opportunityId);
  const supabase = await createServerSupabase();
  const mine = { client_id: clientId };

  // Started now and awaited with the second round (Task 99): the team (three reads in a row: the client, its members, their emails) and the
  // saved contracts (the vault power, then the files) take longer than the first round and must not hold it up. Who may countersign
  // (Task 85a), own the deal or take a task (Task 86); the contracts the send form offers.
  const teamRead = getClientTeam(clientId);
  const contractsRead = Promise.all([getClientPowers(clientId), getUserId()]).then(([p, user]) => signingContracts(supabase, clientId, p.vault, user));
  const bookingRead = getBookingCalendars(clientId); // Book appointment's calendars (Task R5a-3)
  const viewerRead = getAppointmentViewer(clientId); // whose appointments show Mark buttons (R5a-3 fix round 1, EN386 (3))
  for (const read of [teamRead, contractsRead, bookingRead, viewerRead]) read.catch(() => {}); // awaited below; a deal that is not found returns first

  // Independent queries, one round trip's worth; row-level security limits all of them to this agency's clients.
  const [client, userId, roles, dealResult, stageRows, defs, taskRows, history, proposalResult, vaultDocs, appointments, signings, invoices, payPowers, templates, callReady, demo] = await Promise.all([
    getClient(clientId),
    getUserId(),
    getMemberRoles(),
    supabase
      .from("opportunities")
      .select(
        "id, name, value_cents, status, closed_at, created_at, stage_entered_at, custom, pipeline_id, stage_id, contact_id, company_id, owner_user_id, pipelines(name, key), contacts(first_name, last_name, email, phone, custom, company_id), companies(name)",
      )
      .match({ ...mine, id })
      .maybeSingle(),
    supabase.from("pipeline_stages").select("id, name, key, kind, pipeline_id, checklist").match(mine).order("position").order("id"),
    supabase.from("field_definitions").select("key, label, type, options, required").match({ ...mine, object: "opportunity" }).order("position"),
    supabase.from("tasks").select("id, title, due_at, done_at, assignee_user_id").match({ ...mine, opportunity_id: id }).order("due_at", { nullsFirst: false }),
    supabase.from("activities").select("id, type, body, created_at").match({ ...mine, opportunity_id: id }).order("created_at", { ascending: false }).limit(HISTORY_LIMIT),
    // Owners and admins only: row-level security gives anyone else no row (spec §3).
    supabase.from("proposals").select("id, link_expires_at, link_revoked_at, visit_count, proposal_versions(version, sent_at, valid_until, option_a:content->options->a->>key)").match({ ...mine, opportunity_id: id }).maybeSingle(),
    supabase.from("vault_documents").select("id, class, file_name, status, received_on, uploaded_by, retain_until").match({ ...mine, opportunity_id: id }).order("id"),
    // this deal's own appointments only, so two jobs for one customer stay apart (GHL row B21)
    supabase.from("appointments").select("id, title, starts_at, ends_at, status, custom_status_id, calendar_id, assigned_user_id").match({ ...mine, opportunity_id: id }).order("starts_at").order("id"),
    signingRows(supabase, clientId, { opportunity_id: id }, null, 20), // documents sent from this deal for signature (Task 84b)
    // this deal's own invoices only (GHL row B21), with their payments (Task 24; money data, EN10)
    supabase.from("invoices").select(INVOICE_LIST_COLUMNS).match({ ...mine, opportunity_id: id }).order("id", { ascending: false }),
    getClientPowers(clientId),
    signingTemplates(supabase, clientId), // the saved templates (Task 85b)
    callReadiness(supabase, clientId), // the Call button (Task R4b-1)
    getDemoClient(clientId), // DS-9 fix round 1 (EN846 I1): a typed demo client's deal calls and sends nothing; the reason in its place
  ]);
  const deal = row(dealResult, "load the opportunity") ?? notFound();
  const noLive = <span className="meta">{DEMO_WORDS.noLive}</span>;
  const historyRows = rows(history, "load the history");
  const invoiceList = rows(invoices, "load the invoices") as InvoiceRecord[]; // lines, discount and taxes: jsonb the database checks (invoices_money_guard)
  // The vault belongs to the funding and credit-repair packs; see the contact page.
  const vault = isFundingPack(client.pack_key);
  // Tradelines live on the funding pack's business credit deals (Task 14)
  const businessCredit = client.pack_key === "funding" && one(deal.pipelines)?.key === BUSINESS_CREDIT;
  // The readiness checklist of the deal's contact, on personal funding, business credit and credit repair deals (Task 15), and its business
  // lane on business funding deals (Task 36)
  const pipelineKey = one(deal.pipelines)?.key ?? "";
  const lanes = vault ? readinessLanes(pipelineKey) : null;
  const readinessContact = lanes ? deal.contact_id : null;
  // Matching, packages and the send log, on business and personal funding deals (Task 24)
  const lenderDeal = client.pack_key === "funding" && LENDER_PIPELINES.includes(pipelineKey);
  // Unwrapped before any promise below starts, so a failed read here leaves none of them unawaited.
  const documents = rows(vaultDocs, "load the documents");
  const proposals = client.pack_key === "ai-agency" && canManageBilling(roles, client.agency_id);
  const proposal = row(proposalResult, "load the proposal");
  // The lender sections (matching, submissions, offers, the commission) need the lender hub on the client's plan (plans spec §9.4); the fee
  // line, the documents and Mark funded stay on the funding pack (ruling PL16: without the hub it asks for no lender and keeps no commission).
  const lenderHubP = lenderDeal ? moduleOn(clientId, "lender_hub") : Promise.resolve(false);
  // Ruling EN938: where no client email can really go (a typed demo, a demo agency's client, no lender hub), the asks show the link to copy
  const copyLinkP = lenderDeal ? copyLinkReason(clientId) : null;
  copyLinkP?.catch(() => {});
  // The second round: each read starts as soon as what it needs is known, so the longest chain sets the time, not the sum of the steps.
  // The deal's lenders wait only for the plan, the readiness card only for the lenders (its chosen lender), the money only for the powers.
  // Task P-1 (EN867): the timeline, the invoices' plans and the reads started at the top join this round, as none of it needs them.
  const powersP = vault ? getClientPowers(clientId) : null;
  const lendersP = vault ? lenderHubP.then((hub) => (hub ? loadDealLenders(supabase, clientId, id, deal.contact_id) : null)) : null;
  // the application's signing requests: the funding view's and the readiness card's (fix round 1, EN890 I2); awaited by both, so a failure
  // surfaces there
  const applicationsP = lenderDeal ? applicationRequests(supabase, clientId, id) : null;
  applicationsP?.catch(() => {});
  const [sentMessages, signingTitles, invoiceRows, signTeam, contracts, bookingCalendars, viewer, lenderHub, powers, team, link, tradelineRows, dealLenders, money, readinessCard, offer, creditRows, funding, watchRead, renewalRead, copyNames] = await Promise.all([
    // the engine's texts and emails of the deal's runs (EF20) and the documents its signing lines name (Task 84b)
    timelineMessages(supabase, clientId, historyRows),
    timelineSignings(supabase, clientId, historyRows),
    // Task 35: the installments (they carry no deal) and repeating invoices behind the listed invoices
    withPlanRows(supabase, invoiceList),
    teamRead,
    contractsRead,
    bookingRead,
    viewerRead,
    lenderHubP,
    powersP,
    vault ? getClientTeam(clientId) : [],
    vault ? linkData(supabase, clientId, id, deal.contact_id) : null,
    businessCredit
      ? supabase
          .from("tradelines")
          .select(
            "id, vendor, type, applied_on, approved_on, limit_cents, terms, fee_cents, renewal_on, due_on, paid_on, claimed_bureaus, claim_source, tradeline_reports(id, bureau, seen_on, vault_document_id, source_note)",
          )
          .match({ ...mine, opportunity_id: id })
          .order("id")
          .then((result) => rows(result, "load the tradelines"))
      : [],
    lendersP,
    // Money (Task 27): fee line and commission, loaded only for holders of the money power, so nobody else's page carries any of it. The
    // commission, its clawbacks and returns are the lender hub's; the fee line stays on the funding pack.
    lenderDeal && powersP
      ? Promise.all([powersP, lenderHubP]).then(([{ money: moneyPower }, hub]) =>
          moneyPower
            ? Promise.all([
                // F2-A: with its consent's terms, and (below) the late fee so far from Fees owed
                supabase
                  .from("deal_fees")
                  .select("id, status, rate_bp, basis, base_cents, fixed_cents, amount_cents, late_fee_cents, paid_cents, due_on, invoiced_on, paid_on, invoice_ref, late_stops_on, authorizations!deal_fees_authorization_fkey(scope)")
                  .match({ ...mine, opportunity_id: id })
                  .maybeSingle(),
                hub
                  ? supabase
                      .from("commissions")
                      .select("id, lender_id, expected_cents, due_on, late_on, received_cents, received_on, clawback_ends_on, clawed_back_cents, clawed_back_on, clawback_reason, returned_cents, returned_on, fee_reason")
                      .match({ ...mine, opportunity_id: id })
                      .maybeSingle()
                  : null,
                hub
                  ? supabase.from("commission_events").select("id, kind, cents, on_date, reason, commissions!inner(opportunity_id)").match({ ...mine, "commissions.opportunity_id": id }).order("id")
                  : null,
                supabase.rpc("funding_fees_owed", { p_client_id: clientId }).eq("opportunity_id", id),
              ])
            : null,
        )
      : null,
    readinessContact === null
      ? null
      : Promise.all([lendersP, applicationsP]).then(([dl, apps]) =>
          loadReadiness(supabase, clientId, readinessContact, client.timezone, chosenLender(dl?.submissions ?? [], dl?.lenders ?? [], documents, signedCopies(apps ?? [])), pipelineKey),
        ),
    proposals && proposal && proposal.proposal_versions.length > 0 ? loadOffer(supabase, client.agency_id) : null,
    // the contact's newest business credit deal, where the tradelines and the business bureau score the readiness card reads are kept
    // (Task 98-3 review m1: its blockers link there from another deal)
    readinessContact !== null && !businessCredit
      ? supabase
          .from("opportunities")
          .select("id, pipelines!inner(key)")
          .match({ ...mine, contact_id: readinessContact, "pipelines.key": BUSINESS_CREDIT })
          .order("id", { ascending: false })
          .limit(1)
      : null,
    // the funding deal page's new data (F1-6b), the contact line's consent from F1-1's loader among it (C414)
    lenderDeal && powersP && applicationsP
      ? powersP.then((p) => fundingData(supabase, { id: clientId, name: client.name }, id, deal.contact_id, deal.company_id ?? one(deal.contacts)?.company_id ?? null, applicationsP, p.vault, p.money))
      : null,
    // F2-E (§8.4): a lost funding deal's 120-day watches not cancelled (no money in them; every member reads them)
    lenderDeal && deal.status === "lost" ? supabase.rpc("funding_watches_list", { p_client_id: clientId, p_opportunity_id: id }) : null,
    // F2-F (§10.2): a funded deal's paid down and renewal, and a renewal deal's funding it renews (every member reads them)
    lenderDeal && (deal.status === "won" || (isRecord(deal.custom) && deal.custom.renewal_of_deal != null)) ? supabase.rpc("deal_renewal", { p_opportunity_id: id }) : null,
    signedCopyTitles(supabase, clientId, documents.filter((d) => d.class === "contract").map((d) => d.id)), // F2-J: the signed copies' names
  ]);
  const dealWatches = watchRead ? watchRowsOf(rows(watchRead, "load the watch")) : [];
  // the open watch, else the newest (the read's order is by end day)
  const watch = dealWatches.find((w) => w.outcome === null) ?? dealWatches.at(-1) ?? null;
  const creditDeal = creditRows ? (rows(creditRows, "load the business credit deal")[0]?.id ?? null) : null;
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const teamOptions = signTeam.map((m) => ({ userId: m.userId, email: m.email }));
  const stages = rows(stageRows, "load the stages").filter((s) => s.pipeline_id === deal.pipeline_id);
  const stageNames = new Map(stages.map((s) => [s.id, s.name]));
  const contact = one(deal.contacts);
  const stage = stages.find((s) => s.id === deal.stage_id);
  const checklist = checklistOf(stage?.checklist);
  // The Tier 2 checklist stays closed until TIER2_MIN_VERIFIED of the deal's tradelines are verified on file (spec §4.3)
  const tierLock = businessCredit && stage?.key === TIER2_STAGE ? tier2Lock(verifiedCount(tradelineRows)) : null;
  const fileNames = new Map(documents.map((d) => [d.id, d.file_name]));
  const tradelines: TradelineRow[] = tradelineRows.map(({ tradeline_reports, ...t }) => ({
    ...t,
    type: t.type as TradelineType,
    claimed_bureaus: t.claimed_bureaus as Bureau[],
    reports: tradeline_reports.map((r) => ({
      id: r.id,
      bureau: r.bureau as Bureau,
      seen_on: r.seen_on,
      document: r.vault_document_id === null ? null : (fileNames.get(r.vault_document_id) ?? "a saved report"),
      note: r.source_note,
    })),
  }));
  const fieldDefs = toFieldDefs(rows(defs, "load the custom fields"));
  const custom = typeof deal.custom === "object" && !Array.isArray(deal.custom) ? deal.custom : {};
  const when = (iso: string) => formatDateTime(iso, client.timezone);

  // The Lenders section: every listed lender matched against the deal's fields (FR37(b)), the next lenders that fit after a decline, and
  // the send log with each packaged submission's package. The newest open submission is the chosen lender the readiness card judges
  // debt-to-income, minimum income and documents against (Task 15 carry).
  const lenders = dealLenders?.lenders ?? [];
  const submissions = dealLenders?.submissions ?? [];
  const { open, declined } = submissionLenderIds(submissions);
  const facts = dealFacts(custom, open, declined);
  const matches = matchLenders(facts, lenders);
  const matchList = matchRows(
    matches,
    new Map(
      lenders.map((l) => [
        l.id,
        { channel: l.channel, hasActiveAgreement: l.hasActiveAgreement, joinHref: l.status === "prospect" && l.programKey ? programHref(clientId, l.programKey) : null, bansDoubleFunding: l.bans_double_funding },
      ]),
    ),
    submissions,
  );
  const business = one(deal.companies)?.name ?? (contact ? contactName(contact) : deal.name);
  const answers = packageAnswers({ business, contact, fields: fieldDefs, custom, values: dealLenders?.values ?? [] });
  // Task 25: the clocks read the stored times (a span still open reads now, said "so far"); an offer's disclosure by its file name. F2-2a:
  // a choice staff recorded after a call (its note marks it, fix round 1 M2) names who recorded it (their email, as the review's "Confirmed
  // by"; a former team member once they are gone) and the day in the client's zone; each offer's card offers Record the client's choice or
  // Undo by the submission and the client's today (choiceAction)
  const now = new Date();
  const today = localDate(now, client.timezone);
  const submissionRows = submissions.map((s) => ({
    id: s.id,
    lender: lenders.find((l) => l.id === s.lender_id)?.name ?? "A lender",
    product: s.product,
    channel: s.channel,
    status: s.status,
    packaged: when(s.packaged_at),
    sent: s.submitted_at ? when(s.submitted_at) : null,
    // a package by portal or email; no other channel is packaged here (an API one is not shown). F2-2b: with each signed application copy,
    // and the 20%+ owners who have not signed
    pack:
      s.status === "packaged" && (s.channel === "portal" || s.channel === "email")
        ? { ...packageDocuments(documents, requiredDocuments(lenders, s.lender_id, s.product), funding?.signedCopies), unsigned: funding?.unsigned ?? null }
        : null,
    decline: declineWords(s.decline_code),
    clocks: clocks(s, now),
    stips: s.submission_stips.map(({ document_requests, ...t }) => ({ ...t, deletable: document_requests.every(stipDeletable) })),
    offers: s.offers.map(({ id, published_at, client_choice, chosen_at, chosen_by, chosen_note, disclosure_document_id, no_disclosure_reason, ...figures }) => ({
      id,
      figures,
      stated: funding?.stated.find((o) => o.id === id),
      published: published_at !== null,
      choice: client_choice,
      call:
        chosen_note !== null && chosen_at !== null
          ? { by: (chosen_by && emails.get(chosen_by)) || OFFER_WORDS.formerMember, on: dayIn(chosen_at, client.timezone) }
          : null,
      choiceAction: choiceAction({ published: published_at !== null, expires_on: figures.expires_on, client_choice, chosen_note }, s.status, today),
      disclosure: disclosure_document_id === null ? null : (fileNames.get(disclosure_document_id) ?? "a saved disclosure"),
      reason: no_disclosure_reason !== null && Object.hasOwn(NO_DISCLOSURE_WORDS, no_disclosure_reason) ? NO_DISCLOSURE_WORDS[no_disclosure_reason as keyof typeof NO_DISCLOSURE_WORDS] : null,
    })),
  }));
  // Mark funded (Task 27) at the marking stage of an open funding deal (markFundedState says with which lenders)
  const mark = markFundedState({ pipelineKey, stageKey: stage?.key ?? null, status: deal.status, submissions, lenders });
  const feeLine = money && row(money[0], "load the fee line");
  const fee = feeLine ? feeFigures(feeLine, rows(money[3], "load the fees owed")) : null;
  const commission = money?.[1] ? row(money[1], "load the commission") : null;
  const events = money?.[2] ? rows(money[2], "load the clawbacks and returns").map(({ id, kind, cents, on_date, reason }) => ({ id, kind, cents, on_date, reason })) : [];
  // Once a version is sent, the deal offers to create the client on the accepted option's plan: Option A's plan from the latest sent version
  // (not the draft, which may have changed since), then Starter (Option B). A version that names no plan leaves only Starter. Names are the
  // saved ones.
  let acceptPlans: { key: PlanKey; name: string }[] = [];
  if (proposals && proposal && proposal.proposal_versions.length > 0) {
    const { plans } = offer ?? DEFAULT_OFFER;
    acceptPlans = acceptPlanKeys(proposal.proposal_versions).map((key) => ({ key, name: plans[key].name }));
  }
  const values = {
    name: deal.name,
    value: customFormValue("money", deal.value_cents) as string,
    custom: Object.fromEntries(fieldDefs.map((def) => [def.key, customFormValue(def.type, custom[def.key])])),
  };

  // Task 98-2c: the next stage the primary button moves the deal to in one press: the stage right after its own, and only when that is an
  // open stage (98-2 review I-3). Winning or losing a deal closes it and starts its workflows (a review request goes out), so it is always
  // a choice under ⋮ "Move to another stage", never one press of the pinned button; on a funding pipeline Mark funded stays the way to
  // Funded (CR024). Task 98-3e: on a lender deal Mark funded is the one primary action (at the marking stage, it opens its form under the
  // header); the next-stage move is an outline button there. The Mark funded panel stays while the page shows it, so its result line
  // outlives the move to Funded.
  const at = stages.findIndex((s) => s.id === deal.stage_id);
  const after = stages[at + 1];
  const next = stage?.kind === "open" && after?.kind === "open" ? after : null;
  // Task QF-2 (QA-1 F3): a won or lost deal's rail fills only the stages up to the one it left from
  const leftFrom = stage?.kind === "open" ? null : stageLeftFrom(historyRows, deal.stage_id);
  const inStage = Math.max(0, Math.floor((now.getTime() - Date.parse(deal.stage_entered_at)) / 86_400_000));

  const owner = <OwnerForm clientId={clientId} record={{ dealId: id }} owner={deal.owner_user_id} team={teamOptions} />;
  const disclosures = documents.filter((d) => d.class === "lender_disclosure" && d.status === "stored").map(({ id, file_name }) => ({ id, file_name }));
  // The parts both layouts show: on a lender deal they sit in the route's phases and under More (F1-6a), elsewhere in today's two columns.
  const readinessFixes = {
    ...(vault && link
      ? {
          "Documents for the lender": { label: "Open documents", href: lenderDeal ? "#phase-documents" : "#documents" },
          "Soft-pull authorization": { label: "Request documents", href: lenderDeal ? "#phase-documents" : "#documents" },
        }
      : {}),
    // on a business credit deal its own Tradelines and Edit deal (the bureau scores are its fields; #panel-edit opens the header's panel),
    // else the contact's business credit deal when there is one (98-3 review m1)
    ...(businessCredit
      ? { "Verified tradelines": { label: "Open tradelines", href: "#tradelines" }, "Business bureau score": { label: "Edit deal", href: "#panel-edit" } }
      : creditDeal !== null
        ? Object.fromEntries(["Verified tradelines", "Business bureau score"].map((item) => [item, { label: "Open the business credit file", href: `/clients/${clientId}/opportunities/${creditDeal}` }]))
        : {}),
    ...(dealLenders
      ? { "Debt-to-income": { label: "Open lenders", href: "#phase-lenders" }, "Minimum income": { label: "Open lenders", href: "#phase-lenders" } }
      : {}),
  };
  const readiness = readinessContact !== null && readinessCard && (
    // where a blocker that the checklist's own inputs do not hold is fixed on this page (Task 98-3e)
    <ReadinessCard
      clientId={clientId}
      contactId={readinessContact}
      lanes={lanes ?? undefined}
      fixes={readinessFixes}
      today={readinessCard.today}
      inputs={readinessCard.inputs}
      result={readinessCard.result}
    />
  );
  const signing = (
    <>
      {signings.length === 0 ? (
        <p className="meta">No document has been sent from this deal for signature.</p>
      ) : (
        <SigningTable clientId={clientId} rows={signings} timeZone={client.timezone} caption="Documents sent from this deal for signature" />
      )}
      {demo ? (
        <p className="meta">{DEMO_WORDS.noLive}</p>
      ) : contact && deal.contact_id ? (
        <Collapsible flat title="Send for signature">
          <SendForSignatureForm
            clientId={clientId}
            contactId={deal.contact_id}
            contact={{ name: contactName(contact), email: contact.email }}
            deals={[{ id, name: deal.name }]}
            dealId={id}
            contracts={contracts}
            excluded={EXCLUDED_KINDS}
            team={teamOptions}
            templates={templates}
            identityDefault={client.pack_key === "funding" ? "email_code" : "none"} // Task ES-2a (item 8)
          />
        </Collapsible>
      ) : (
        <p className="meta">Add a contact to this deal to send a document for signature.</p>
      )}
    </>
  );
  // F2-J fix round 1 (EN944, 5): each link's contact by name: the deal's own, or an owner of its company
  const linkWho = (contactId: number) => {
    const person = contactId === deal.contact_id ? contact : funding?.people.find((x) => x.id === contactId);
    return person ? contactName({ ...person, phone: person.phone ?? null }) : null;
  };
  const linkPanel = vault && link && (
    <LinkPanel
      clientId={clientId}
      contactId={deal.contact_id}
      opportunityId={id}
      business={client.name}
      firstName={contact?.first_name ?? ""}
      checklist={checklist.map((item) => item.title)}
      publishedKinds={link.kinds}
      targets={link.targets}
      product={typeof custom.product === "string" ? custom.product : null}
      canReview={!!powers?.vault}
      canSetFee={!!powers?.money}
      agreement={pipelineKey === "business_funding" && client.pack_key === "funding"} // EN901 (M4): the fee agreement is business funding's
      figures={Object.fromEntries(
        (["monthly_revenue_stated", "annual_income_stated", "monthly_debt_stated"] as const).flatMap((key) => (Number.isSafeInteger(custom[key]) ? [[key, custom[key] as number]] : [])),
      )}
      links={link.links.map((l) => ({
        id: l.id,
        made: when(l.created_at),
        expires: when(l.expires_at),
        state: l.state,
        requests: l.document_requests,
        who: linkWho(l.contact_id), // EN944 (5)
      }))}
      grants={link.grants.map((grant) => ({ ...grant, given: when(grant.captured_at) }))}
      lenders={lenders.filter((l) => l.status !== "offboarded").map((l) => ({ id: l.id, name: l.name }))}
      authorizations={!lenderDeal}
    />
  );
  const vaultPanel = vault && link && (
    <VaultPanel
      clientId={clientId}
      contactId={deal.contact_id}
      opportunityId={id}
      canOpen={!!powers?.vault}
      documents={documents.map((d) => ({
        ...d,
        class: d.class as VaultClass,
        uploaded_by: vaultActor(d.uploaded_by, emails),
        title: copyNames.get(d.id) ?? null, // F2-J: a signing's copy by its title and signer
      }))}
    />
  );
  const moneySection = (fee || commission) && (
    <MoneySection
      fee={fee}
      commission={commission && { ...commission, lender: lenders.find((l) => l.id === commission.lender_id)?.name ?? "A lender" }}
      events={events}
      today={today}
      business={business}
      admin={!!powers?.admin}
    />
  );
  const detailsItems: [string, ReactNode][] = [
    ["Stage", stageNames.get(deal.stage_id)],
    ["In this stage", inStage === 0 ? "Since today" : `${inStage} ${inStage === 1 ? "day" : "days"}`],
    // the Closing stage (spec §4.1): its checklist is the stage's; the date is the funding pack's field
    ...(stage?.key === "closing" ? [["Expected funding date", formatCustomValue("date", custom.expected_funding_on) || "Not set yet"] as [string, string]] : []),
    ["Closed", deal.closed_at ? when(deal.closed_at) : "Still open"],
    ["Added", when(deal.created_at)],
  ];
  const fieldsSection = fieldDefs.length > 0 && (
    <Section id="fields" title="Custom fields">
      <CustomFields defs={fieldDefs} values={custom} />
    </Section>
  );
  const tasksSection = (level: 2 | 3 = 2) => (
    <Section id="tasks" title="Tasks" level={level}>
      {checklist.length > 0 &&
        (tierLock ? <p className="meta">{tierLock}</p> : <ChecklistButton key={deal.stage_id} opportunityId={id} stageId={deal.stage_id} count={checklist.length} />)}
      <TaskList tasks={rows(taskRows, "load the tasks")} timeZone={client.timezone} empty="No tasks for this deal." clientId={clientId} team={teamOptions} />
      <Collapsible flat title="New task">
        <TaskForm clientId={clientId} contactId={deal.contact_id} opportunityId={id} timeZone={client.timezone} userId={userId} />
      </Collapsible>
    </Section>
  );
  const appointmentsSection = (level: 2 | 3 = 2) => (
    <Section id="appointments" title="Appointments" level={level}>
      <ContactAppointments
        booking={{ clientId, timeZone: client.timezone, business: client.name, calendars: bookingCalendars, dealId: id, admin: payPowers.admin, demo }}
        contact={deal.contact_id && contact ? { id: deal.contact_id, name: contactName(contact) } : null}
        appointments={appointmentRows(rows(appointments, "load the appointments"), client.timezone, viewer)}
        names={viewer.statuses.names}
      />
    </Section>
  );
  const invoicesSection = (level: 2 | 3 = 2) => (
    <Section id="invoices" title={invoiceRows.invoices.some((x) => x.kind === "estimate") ? "Invoices and estimates" : "Invoices"} level={level}>
      <InvoiceList
        clientId={clientId}
        contactId={deal.contact_id}
        contactName={contact ? contactName(contact) : ""}
        opportunityId={id}
        timeZone={client.timezone}
        invoices={invoiceRows.invoices}
        recurring={invoiceRows.recurring}
        canSee={!isStatusOnly(client.pack_key) || payPowers.money}
        billingHold={client.pack_key === "credit-repair"}
        admin={payPowers.admin}
        hasPhone={!!contact?.phone}
        statusOnly={isStatusOnly(client.pack_key)}
        demo={demo}
      />
    </Section>
  );
  const timelineWords = { stageNames, messages: sentMessages, signings: signingTitles, clientId };
  const historySection = (level: 2 | 3 = 2) => (
    <Section id="history" title="History" level={level}>
      {/* engine Task 72 (EN11): a funding deal's contact gets F's status update from the engine; the message then shows below. A lender
          deal sends it from its header (F1-6a). */}
      {client.pack_key === "funding" && deal.contact_id !== null && !lenderDeal && <StatusUpdateButton opportunityId={id} />}
      <Timeline activities={historyRows} timeZone={client.timezone} {...timelineWords} />
    </Section>
  );
  const movePanel = {
    key: "move",
    label: "Move to another stage",
    title: "Move to another stage",
    content: <MoveStageForm id={id} stages={stages.map(({ id, name, kind }) => ({ id, name, kind }))} current={deal.stage_id} wonByMarkFunded={lenderDeal} />,
  };
  const editPanel = { key: "edit", label: "Edit deal", title: "Edit deal", content: <EditDealForm clientId={clientId} id={id} fields={lenderDeal ? fieldDefs.map((d) => ({ ...d, label: askLabel(d.key, d.label, pipelineKey) })) : fieldDefs} values={values} /> }; // EN942 (5): the State it means
  const fundedPanel = {
    key: "funded",
    label: MONEY_WORDS.markFunded,
    title: MONEY_WORDS.markFunded,
    icon: <Banknote aria-hidden="true" />,
    content: (
      <MarkFundedForm
        clientId={clientId}
        contactId={deal.contact_id}
        opportunityId={id}
        state={mark.state}
        lenders={lenderHub ? mark.lenders : null}
        preselected={mark.preselected}
        today={today}
        // deal_mark_funded's own check (CR025): a stored funding confirmation on this deal
        confirmation={documents.find((d) => d.class === "funding_confirmation" && d.status === "stored")?.file_name ?? null}
        prefill={mark.prefill}
        // F2-B (§5.2 (b)): no fee consent in force, so Mark funded makes no fee line (money holders only read the consent's terms)
        noFee={powers?.money && link && link.feeScope === null ? noFeeWarning(pipelineKey === "business_funding", contact?.first_name?.trim() ?? "") : null}
      />
    ),
  };

  if (lenderDeal) {
    // the funding deal page in look C (F1-6a, spec §17.1); the view reads the route from these rows (fix round 1, review m10). The contact
    // line reads the text consent in force and Do not disturb (which the send gate also refuses a text for) from F1-1's loader (C414, EN729)
    const textsInForce = funding?.consents?.consents.find((c) => c.channel === "sms" && c.purpose === "transactional");
    const sms = { consent: textsInForce ? { status: textsInForce.status, captured_at: textsInForce.since } : null, dnd: funding?.dnd ?? false };
    const copyLink = (await copyLinkP) ?? null;
    return (
      <FundingDealView
        clientId={clientId}
        dealId={id}
        timeZone={client.timezone}
        clientName={client.name}
        deal={{
          name: deal.name, status: deal.status, createdAt: deal.created_at, pipelineId: deal.pipeline_id, contactId: deal.contact_id,
          companyId: deal.company_id ?? one(deal.contacts)?.company_id ?? null, // F2-H: the company owners are added to, as fundingData reads it
        }}
        contact={contact ?? null}
        company={one(deal.companies)?.name ?? null}
        business={business}
        pipeline={{ key: pipelineKey, name: one(deal.pipelines)?.name ?? "" }}
        stage={stage ? { key: stage.key, name: stage.name, kind: stage.kind } : null}
        stageOrder={stages.map(({ id, name, key, kind }) => ({ id, name, key, kind }))}
        inStage={inStage}
        next={next && { id: next.id, name: next.name, key: next.key, kind: next.kind }}
        custom={custom}
        fields={fieldDefs}
        links={link?.links ?? []}
        funding={funding && {
          ...funding,
          feeScope: powers?.money ? (link?.feeScope ?? null) : null,
          agreementSignedAt: link?.agreementSignedAt ?? null,
          documents: documents.filter((d) => d.class === "bank_statement" && d.status === "stored").map((d) => ({ id: d.id, name: d.file_name })),
          canVault: !!powers?.vault,
          money: !!powers?.money,
          userId,
          admin: payPowers.admin,
          emails,
          // the contact owns part of the business (pack v18's ownership_percent): the header says "owner" (C412)
          owner: Number.isSafeInteger((one(deal.contacts)?.custom as Record<string, unknown> | undefined)?.ownership_percent),
          online: (link?.links ?? []).some((l) => l.source === "online_application"),
        }}
        grants={link ? link.grants.map((grant) => ({ ...grant, given: when(grant.captured_at) })) : null}
        hub={lenderHub}
        copyLink={copyLink}
        lenders={lenders}
        submissions={submissions.map((s) => ({
          id: s.id,
          product: s.product,
          lender: lenders.find((l) => l.id === s.lender_id)?.name ?? "A lender",
          lender_id: s.lender_id,
          status: s.status,
          channel: s.channel,
          decline_code: s.decline_code,
          submitted_at: s.submitted_at,
          decided_at: s.decided_at,
          offer_at: s.offer_at,
          funded_at: s.funded_at,
          stips: s.submission_stips.map((t) => ({ ...t, phase: funding?.stips.find((x) => x.id === t.id)?.phase })), // F1-6b: each with its phase
          offers: s.offers,
        }))}
        submissionRows={submissionRows}
        match={
          dealLenders
            ? { rows: matchList, next: nextLenders(matches, declined), product: facts.product, card: (facts.product !== null && CARD_PRODUCTS.includes(facts.product)) || custom.card_product === true }
            : null
        }
        submissionProps={{ business, answers, canOpen: !!powers?.vault, disclosures, names: { business: client.name, firstName: contact?.first_name ?? "" } }}
        mark={mark.state}
        fee={fee}
        checklistReady={readinessCard ? (lanes ?? []).every((lane) => readinessCard.result[lane].total > 0 && readinessCard.result[lane].ready === readinessCard.result[lane].total) : null}
        sms={sms}
        history={{ rows: historyRows, capped: historyRows.length >= HISTORY_LIMIT, words: timelineWords }}
        call={
          contact?.phone && deal.contact_id ? demo ? noLive : <CallButton clientId={clientId} contactId={deal.contact_id} phone={formatPhone(contact.phone)} ready={callReady} admin={payPowers.admin} /> : null
        }
        referredBy={<ReferredBy clientId={clientId} opportunityId={deal.id} />}
        panels={{ funded: fundedPanel, move: movePanel, edit: editPanel }}
        parts={{ owner, signing, linkPanel, vaultPanel, readiness, money: moneySection || null }}
        more={{
          details: (
            <Section id="details" title="Details" level={3}>
              <Details items={[...detailsItems.slice(0, 2), ["Value", formatMoney(deal.value_cents)], ...detailsItems.slice(2)]} />
            </Section>
          ),
          fields: fieldDefs.length > 0 && (
            <Section id="fields" title="Custom fields" level={3}>
              <CustomFields defs={fieldDefs} values={custom} />
            </Section>
          ),
          invoices: invoicesSection(3),
          tasks: tasksSection(3),
          appointments: appointmentsSection(3),
          history: historySection(3),
        }}
        now={now}
        // F2-G fix round 1 (EN887, M4): what the growth card reads, all loaded above (no read of its own): the checklist's business lane
        // blockers (vault grant), the recheck task's assignee (the deal's owner, else the person pressing, M2), the demo flag and the
        // contact's business credit deal; fix round 2 (EN888 3): the days of its open recheck tasks, from the tasks already loaded, so Recheck
        // and the email add none twice across visits
        watch={watch}
        // F2-F (§10.4): the renewal read, with the contact's email marketing consent in force (the renewal email needs it, G5)
        renewal={
          renewalRead
            ? {
                ...(row(renewalRead, "load the renewal") as DealRenewal), // the function's own jsonb, in DealRenewal's shape
                marketing: funding?.consents?.consents.some((c) => c.channel === "email" && c.purpose === "marketing" && c.status === "granted") ?? false,
              }
            : null
        }
        // F2-E (§8.4): Close my file's note, written with the move that closed the deal (the same transaction's time)
        closedByClient={
          deal.closed_at !== null &&
          historyRows.some((a) => a.type === "note" && isRecord(a.body) && a.body.text === "Closed by the client" && Date.parse(a.created_at) >= Date.parse(deal.closed_at!))
        }
        growth={{
          blockedBy: readinessCard ? (readinessCard.credit ?? readinessCard.result.business.blockedBy) : null, // EN951: business credit's own judgement
          owner: deal.owner_user_id ?? userId,
          demo,
          creditDeal,
          recheckDays: rows(taskRows, "load the tasks").flatMap((t) =>
            t.done_at === null && t.due_at !== null && t.title === GROWTH_WORDS.task(business) ? [localDate(new Date(t.due_at), client.timezone)] : [],
          ),
        }}
      />
    );
  }

  // One column, two from 1280 px wide: the deal and its fields on the left, its tasks and history on the right. Above them, the header (the
  // next move as the primary; ⋮ with another stage and Edit deal) and where the deal sits in its pipeline, before any form (Task 98-2c).
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <RecordHeader
        back={{ href: `/clients/${clientId}/pipelines?pipeline=${deal.pipeline_id}`, label: "Deals" }}
        title={deal.name}
        meta={
          <span className="flex flex-col gap-1">
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <StatusBadge status={deal.status} />
              <span className="font-semibold text-foreground tabular-nums">{formatMoney(deal.value_cents)}</span>
              {contact && deal.contact_id ? (
                <AppLink href={`/clients/${clientId}/contacts/${deal.contact_id}`}>{contactName(contact)}</AppLink>
              ) : (
                <span>No contact</span>
              )}
              {contact?.phone && deal.contact_id && (demo ? noLive : <CallButton clientId={clientId} contactId={deal.contact_id} phone={formatPhone(contact.phone)} ready={callReady} admin={payPowers.admin} />)}
              <span>{one(deal.pipelines)?.name}</span>
            </span>
            {client.pack_key === "funding" && <ReferredBy clientId={clientId} opportunityId={deal.id} />}
          </span>
        }
        extra={next && <MoveNextButton id={id} next={{ id: next.id, name: next.name }} />}
        panels={[movePanel, editPanel]}
        menuLabel={`More actions for ${deal.name}`}
        menu={[
          { label: "Move to another stage", panel: "move" },
          { label: "Edit deal", panel: "edit" },
        ]}
      />
      <StageRail stages={stages.map(({ id, name, kind }) => ({ id, name, kind }))} current={deal.stage_id} next={next} leftFrom={leftFrom} />

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <Section id="details" title="Details">
            {owner}
            <Details items={detailsItems} />
          </Section>

          <Section id="signing" title="Documents for signature">
            {signing}
          </Section>

          {proposals && <ProposalSection clientId={clientId} opportunityId={id} timeZone={client.timezone} proposal={proposal && { ...proposal, versions: proposal.proposal_versions }} acceptPlans={acceptPlans} />}
          {client.pack_key === "ai-agency" && <AuditSection clientId={clientId} opportunityId={id} timeZone={client.timezone} />}

          {fieldsSection}

          {readiness && (
            <Section id="readiness" title={READINESS_WORDS.title}>
              {readiness}
            </Section>
          )}

          {businessCredit && (
            <Section id="tradelines" title="Tradelines">
              <TradelinesPanel
                clientId={clientId}
                opportunityId={id}
                today={today}
                tradelines={tradelines}
                creditReports={documents.filter((d) => d.class === "credit_report" && d.status === "stored").map(({ id, file_name }) => ({ id, file_name }))}
                canRemove={!!powers?.admin}
              />
            </Section>
          )}

          {linkPanel && (
            <Section id="documents" title="Documents">
              {linkPanel}
              {vaultPanel}
            </Section>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          {tasksSection()}
          {appointmentsSection()}
          {invoicesSection()}
          {historySection()}
        </div>
      </div>
    </div>
  );
}
