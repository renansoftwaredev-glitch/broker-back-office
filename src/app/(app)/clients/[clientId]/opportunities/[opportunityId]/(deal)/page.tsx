import { Banknote, CircleCheck, Hourglass, Mail } from "lucide-react";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { CallButton } from "@/components/calls";
import { MoveNextButton } from "@/components/move-next-button";
import { RecordHeader } from "@/components/record-header";
import { StageRail } from "@/components/stage-rail";
import { ReferredBy } from "@/components/partners/referred-by";
import { ChecklistButton } from "@/components/checklist-button";
import { ContactAppointments } from "@/components/contact-appointments";
import { InvoiceList, type InvoiceRecord } from "@/components/invoice-list";
import { INVOICE_LIST_COLUMNS, withPlanRows } from "@/lib/payments/plan-rows";
import { isStatusOnly } from "@/lib/automation/content";
import { TaskForm } from "@/components/contact-forms";
import { appointmentRows, Collapsible, CustomFields, Details, Section, TaskList, Timeline } from "@/components/contact-sections";
import { LenderMatchPanel } from "@/components/funding/lender-match-panel";
import { AuthorizationsGiven, LinkPanel } from "@/components/funding/link-panel";
import { routeFacts } from "@/components/funding/deal/facts";
import { FileSoFar } from "@/components/funding/deal/file-so-far";
import { FundingDeal, type PhaseView } from "@/components/funding/deal/funding-deal";
import { Panel, Status } from "@/components/funding/deal/node";
import { OfferCards } from "@/components/funding/deal/offer-cards";
import { Figure, More } from "@/components/funding/deal/phase";
import { buttonVariants } from "@/components/ui/button";
import { MarkFundedForm } from "@/components/funding/mark-funded-form";
import { MoneySection } from "@/components/funding/money-section";
import { ReadinessCard } from "@/components/funding/readiness-card";
import { StatusUpdateButton } from "@/components/funding/status-update-button";
import { SubmissionsPanel } from "@/components/funding/submissions-panel";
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
import { AUTH_KIND_LABELS, type AuthKind, givenGrants, isFundingPack } from "@/lib/funding/authorizations";
import { dealFacts, submissionLenderIds } from "@/lib/funding/deal-facts";
import { programHref } from "@/lib/funding/lenders";
import { matchLenders } from "@/lib/funding/match";
import { markFundedState, MONEY_WORDS } from "@/lib/funding/money";
import { headline, money as moneyWords, phaseLines } from "@/lib/funding/headline";
import { clocks, declineWords, NO_DISCLOSURE_WORDS, OFF_LINK_STATUSES, stipDeletable } from "@/lib/funding/offers";
import { clientPhase, dealPhase, type Phase, routeStops, stagePhase } from "@/lib/funding/phases";
import { READINESS_WORDS, readinessLanes } from "@/lib/funding/readiness";
import { CARD_PRODUCTS, chosenLender, matchRows, nextLenders, packageAnswers, packageDocuments, requiredDocuments } from "@/lib/funding/submissions";
import { BUSINESS_CREDIT, type Bureau, TIER2_STAGE, tier2Lock, type TradelineType, verifiedCount } from "@/lib/funding/tradelines";
import { loadDealLenders } from "@/lib/data/lenders";
import { canManageBilling, getClient, getClientPowers, getMemberRoles, getUserId, one, parseId, row, rows, signingContracts, signingRows, signingTemplates, timelineMessages, timelineSignings } from "@/lib/data/load";
import { loadReadiness } from "@/lib/data/readiness";
import { getClientTeam } from "@/lib/data/team";
import { customFormValue, toFieldDefs } from "@/lib/fields/form";
import { callReadiness } from "@/lib/calls/ready";
import { contactName, formatCustomValue, formatPhone } from "@/lib/contacts/phone";
import { getAppointmentViewer, getBookingCalendars } from "@/lib/data/calendar-board";
import { dayIn, dayWords, formatDateTime, formatMoney } from "@/lib/format";
import type { Supabase } from "@/lib/actions/common";
import { loadOffer } from "@/lib/proposals/load";
import { DEFAULT_OFFER, type PlanKey } from "@/lib/proposals/offer";
import { acceptPlanKeys } from "@/lib/proposals/status";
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
      .select("id, created_at, expires_at, revoked_at, document_requests(id, kind, position, title, status, reason)")
      .match({ ...mine, opportunity_id: dealId })
      .order("created_at", { ascending: false })
      .order("position", { referencedTable: "document_requests" }),
    supabase.from("authorization_texts").select("kind").match(mine),
    supabase.from("clients").select("id, name").eq("pack_key", "funding").neq("id", clientId).order("name"),
    (async () =>
      contactId === null
        ? []
        : rows(
            await supabase.from("authorizations").select("id, contact_id, opportunity_id, kind, status, revokes_id, captured_at").match({ ...mine, contact_id: contactId }),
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
  const [client, userId, roles, dealResult, stageRows, defs, taskRows, history, proposalResult, vaultDocs, appointments, signings, invoices, payPowers, templates, callReady] = await Promise.all([
    getClient(clientId),
    getUserId(),
    getMemberRoles(),
    supabase
      .from("opportunities")
      .select(
        "id, name, value_cents, status, closed_at, created_at, stage_entered_at, custom, pipeline_id, stage_id, contact_id, owner_user_id, pipelines(name, key), contacts(first_name, last_name, email, phone), companies(name)",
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
  ]);
  const deal = row(dealResult, "load the opportunity") ?? notFound();
  const historyRows = rows(history, "load the history");
  const invoiceList = rows(invoices, "load the invoices") as InvoiceRecord[]; // lines, discount and taxes: jsonb the database checks (invoices_money_guard)
  // the engine's texts and emails of the deal's runs (EF20) and the documents its signing lines name (Task 84b)
  const [sentMessages, signingTitles, invoiceRows, signTeam, contracts, bookingCalendars, viewer] = await Promise.all([
    timelineMessages(supabase, historyRows),
    timelineSignings(supabase, clientId, historyRows),
    // Task 35: the installments (they carry no deal) and repeating invoices behind the listed invoices
    withPlanRows(supabase, invoiceList),
    teamRead,
    contractsRead,
    bookingRead,
    viewerRead,
  ]);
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
  // The second round: each read starts as soon as what it needs is known, so the longest chain sets the time, not the sum of the steps.
  // The deal's lenders wait only for the plan, the readiness card only for the lenders (its chosen lender), the money only for the powers.
  const powersP = vault ? getClientPowers(clientId) : null;
  const lendersP = vault ? lenderHubP.then((hub) => (hub ? loadDealLenders(supabase, clientId, id, deal.contact_id) : null)) : null;
  const [lenderHub, powers, team, link, tradelineRows, dealLenders, money, readinessCard, offer, creditRows] = await Promise.all([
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
                supabase.from("deal_fees").select("id, base_cents, rate_bp, basis, fixed_cents, amount_cents, status, invoice_ref, invoiced_on, paid_on, paid_cents, invoice_id, invoices!deal_fees_invoice_fkey(status)").match({ ...mine, opportunity_id: id }).maybeSingle(),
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
              ])
            : null,
        )
      : null,
    readinessContact === null
      ? null
      : Promise.resolve(lendersP).then((dl) => loadReadiness(supabase, clientId, readinessContact, client.timezone, chosenLender(dl?.submissions ?? [], dl?.lenders ?? [], documents))),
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
  ]);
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
    new Map(lenders.map((l) => [l.id, { channel: l.channel, hasActiveAgreement: l.hasActiveAgreement, joinHref: l.status === "prospect" && l.programKey ? programHref(clientId, l.programKey) : null }])),
    submissions,
  );
  const business = one(deal.companies)?.name ?? (contact ? contactName(contact) : deal.name);
  const answers = packageAnswers({ business, contact, fields: fieldDefs, custom, values: dealLenders?.values ?? [] });
  // Task 25: the clocks read the stored times (a span still open reads now, said "so far"); an offer's disclosure by its file name
  const now = new Date();
  const submissionRows = submissions.map((s) => ({
    id: s.id,
    lender: lenders.find((l) => l.id === s.lender_id)?.name ?? "A lender",
    product: s.product,
    channel: s.channel,
    status: s.status,
    packaged: when(s.packaged_at),
    sent: s.submitted_at ? when(s.submitted_at) : null,
    // a package by portal or email; no other channel is packaged here (an API one is not shown)
    pack: s.status === "packaged" && (s.channel === "portal" || s.channel === "email") ? packageDocuments(documents, requiredDocuments(lenders, s.lender_id, s.product)) : null,
    decline: declineWords(s.decline_code),
    clocks: clocks(s, now),
    stips: s.submission_stips.map(({ document_requests, ...t }) => ({ ...t, deletable: document_requests.every(stipDeletable) })),
    offers: s.offers.map(({ id, basis_amount_cents, published_at, client_choice, disclosure_document_id, no_disclosure_reason, ...figures }) => ({
      id,
      figures,
      basis_amount_cents,
      published: published_at !== null,
      choice: client_choice,
      disclosure: disclosure_document_id === null ? null : (fileNames.get(disclosure_document_id) ?? "a saved disclosure"),
      reason: no_disclosure_reason !== null && Object.hasOwn(NO_DISCLOSURE_WORDS, no_disclosure_reason) ? NO_DISCLOSURE_WORDS[no_disclosure_reason as keyof typeof NO_DISCLOSURE_WORDS] : null,
    })),
  }));
  // Mark funded (Task 27) at the marking stage of an open funding deal (markFundedState says with which lenders)
  const mark = markFundedState({ pipelineKey, stageKey: stage?.key ?? null, status: deal.status, submissions, lenders });
  const today = localDate(new Date(), client.timezone);
  const fee = money && row(money[0], "load the fee line");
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
    <ReadinessCard clientId={clientId} contactId={readinessContact} lanes={lanes ?? undefined} fixes={readinessFixes} {...readinessCard} />
  );
  const signing = (
    <>
      {signings.length === 0 ? (
        <p className="meta">No document has been sent from this deal for signature.</p>
      ) : (
        <SigningTable clientId={clientId} rows={signings} timeZone={client.timezone} caption="Documents sent from this deal for signature" />
      )}
      {contact && deal.contact_id ? (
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
          />
        </Collapsible>
      ) : (
        <p className="meta">Add a contact to this deal to send a document for signature.</p>
      )}
    </>
  );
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
      figures={Object.fromEntries(
        (["monthly_revenue_stated", "annual_income_stated", "monthly_debt_stated"] as const).flatMap((key) => (Number.isSafeInteger(custom[key]) ? [[key, custom[key] as number]] : [])),
      )}
      links={link.links.map((l) => ({
        id: l.id,
        made: when(l.created_at),
        expires: when(l.expires_at),
        state: l.state,
        requests: l.document_requests,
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
      }))}
    />
  );
  // the lender hub's parts are a lender deal's only (dealLenders and the money are loaded for one)
  const submissionsPanel = dealLenders && (
    <SubmissionsPanel
      business={business}
      answers={answers}
      canOpen={!!powers?.vault}
      rows={submissionRows}
      disclosures={disclosures}
      names={{ business: client.name, firstName: contact?.first_name ?? "" }}
      offers={false}
    />
  );
  const moneySection = (fee || commission) && (
    <MoneySection
      fee={fee}
      commission={commission && { ...commission, lender: lenders.find((l) => l.id === commission.lender_id)?.name ?? "A lender" }}
      events={events}
      today={today}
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
  const tasksSection = (
    <Section id="tasks" title="Tasks">
      {checklist.length > 0 &&
        (tierLock ? <p className="meta">{tierLock}</p> : <ChecklistButton key={deal.stage_id} opportunityId={id} stageId={deal.stage_id} count={checklist.length} />)}
      <TaskList tasks={rows(taskRows, "load the tasks")} timeZone={client.timezone} empty="No tasks for this deal." clientId={clientId} team={teamOptions} />
      <Collapsible flat title="New task">
        <TaskForm clientId={clientId} contactId={deal.contact_id} opportunityId={id} timeZone={client.timezone} userId={userId} />
      </Collapsible>
    </Section>
  );
  const appointmentsSection = (
    <Section id="appointments" title="Appointments">
      <ContactAppointments
        booking={{ clientId, timeZone: client.timezone, business: client.name, calendars: bookingCalendars, dealId: id, admin: payPowers.admin }}
        contact={deal.contact_id && contact ? { id: deal.contact_id, name: contactName(contact) } : null}
        appointments={appointmentRows(rows(appointments, "load the appointments"), client.timezone, viewer)}
        names={viewer.statuses.names}
      />
    </Section>
  );
  const invoicesSection = (
    <Section id="invoices" title={invoiceRows.invoices.some((x) => x.kind === "estimate") ? "Invoices and estimates" : "Invoices"}>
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
      />
    </Section>
  );
  const timelineWords = { stageNames, messages: sentMessages, signings: signingTitles, clientId };
  const historySection = (
    <Section id="history" title="History">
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
  const editPanel = { key: "edit", label: "Edit deal", title: "Edit deal", content: <EditDealForm clientId={clientId} id={id} fields={fieldDefs} values={values} /> };
  const fundedPanel = {
    key: "funded",
    label: MONEY_WORDS.markFunded,
    title: MONEY_WORDS.markFunded,
    icon: <Banknote aria-hidden="true" />,
    content: <MarkFundedForm opportunityId={id} state={mark.state} lenders={lenderHub ? mark.lenders : null} preselected={mark.preselected} today={today} />,
  };
  const rail = <StageRail stages={stages.map(({ id, name, kind }) => ({ id, name, kind }))} current={deal.stage_id} next={next} />;

  if (lenderDeal) {
    // ---------------------------------------------------------------- the funding deal page in look C (F1-6a, spec §17.1)
    const first = contact?.first_name?.trim() ?? "";
    const who = first || "the client";
    const pipelineName = one(deal.pipelines)?.name ?? "";
    // the business is the page's heading (spec §17.7); a deal with no company keeps its own name there
    const title = one(deal.companies)?.name ?? deal.name;
    const fieldOf = (key: string) => fieldDefs.find((d) => d.key === key);
    const shown = (keys: readonly string[]): [string, string][] =>
      keys.flatMap((key) => {
        const def = fieldOf(key);
        const text = def ? formatCustomValue(def.type, custom[key]) : "";
        return def && text ? [[def.label, text] as [string, string]] : [];
      });
    const numberKeys = REVIEW_NUMBERS.filter((key) => fieldOf(key));
    const numbersTyped = numberKeys.filter((key) => formatCustomValue(fieldOf(key)!.type, custom[key]) !== "").length;
    // a stage the pack does not name (one a client added) reads as Apply while open, Funded once won
    const fromStage = stagePhase(pipelineKey, stage?.key ?? "") ?? (stage?.kind === "won" ? "funded" : stage?.kind === "lost" ? null : "apply");
    const grantRows = (link?.grants ?? []).map((g) => ({ kind: g.kind, label: AUTH_KIND_LABELS[g.kind] ?? g.kind, captured_at: g.captured_at, inForce: g.inForce }));
    const texts = grantRows.find((g) => g.kind === "texts" && g.inForce);
    const joined = matchList.filter((m) => m.canSubmit);
    const { records, needs, facts: f } = routeFacts({
      stage: { name: stage?.name ?? "No stage", kind: stage?.kind ?? "open" },
      dealStatus: deal.status,
      timeZone: client.timezone,
      first,
      hasContact: deal.contact_id !== null,
      business,
      phone: contact?.phone ? formatPhone(contact.phone) : null,
      hasEmail: !!contact?.email && deal.contact_id !== null,
      custom,
      grants: grantRows,
      requests: (link?.links ?? []).filter((l) => l.state !== "off").flatMap((l) => l.document_requests.map((q) => ({ kind: q.kind, status: q.status, title: q.title }))),
      numbers: pipelineKey === "business_funding" && numberKeys.length > 0 ? { typed: numbersTyped, total: numberKeys.length } : null,
      checklistReady: null,
      hub: lenderHub,
      lenders: joined.map((m) => ({ name: m.name, fits: m.result.kind === "fits", declined: m.declined, open: m.openStatus !== null })),
      submissions: submissions.map((s) => ({
        lender: lenders.find((l) => l.id === s.lender_id)?.name ?? "A lender",
        status: s.status,
        submitted_at: s.submitted_at,
        stips: s.submission_stips,
        offers: s.offers,
      })),
      mark: mark.state,
      feeToInvoice: money ? fee?.status === "to_invoice" : null,
      smsConsent: null,
      smsDnd: false,
    });
    const current = dealPhase(records, fromStage);
    const hf = { ...f, phase: current, status: clientPhase(records, fromStage).status };
    const stops = routeStops(current, needs, { funded: records.markedFunded });
    const lines = phaseLines(hf);
    const top = headline(hf);
    const consent = texts
      ? `Status updates may also go by text: ${who} agreed on ${dayWords(localDate(new Date(texts.captured_at), client.timezone))}.`
      : `Funding updates go by email or a call. ${cap(who)} has not agreed to texts.`;

    const docs = { asked: f.documents.items.length, accepted: f.documents.items.filter((i) => i.accepted).length, received: f.documents.received };
    const inHand = f.offers.filter((o) => o.published && !o.offLink && o.choice !== "declined");
    const most = inHand.filter((o) => o.netCents !== null).toSorted((a, b) => b.netCents! - a.netCents!)[0];
    const firstShown = submissions
      .flatMap((s) => (OFF_LINK_STATUSES.includes(s.status) ? [] : s.offers.flatMap((o) => (o.published_at ? [o.published_at] : []))))
      .sort()[0];
    const avgDeposits = fieldOf("avg_monthly_deposits") ? formatCustomValue(fieldOf("avg_monthly_deposits")!.type, custom.avg_monthly_deposits) : "";
    const fundedAmount = Number.isSafeInteger(custom.funded_amount) ? moneyWords(custom.funded_amount as number) : "";
    const fundedFacts = shown(["expected_funding_on", "funded_on", "funded_amount", "net_disbursed", "renewal_check_on"]);
    const askFacts = shown(ASK_FIELDS);
    const cards = submissionRows
      .filter((r) => r.sent !== null)
      .map((r) => ({
        id: r.id,
        lender: r.lender,
        product: r.product,
        open: !["declined", "funded", "withdrawn"].includes(r.status),
        offLink: OFF_LINK_STATUSES.includes(r.status),
        offers: r.offers,
      }));
    const answersBy = Object.fromEntries(
      submissions
        .toReversed() // newest last, so the newest submission of a lender is the one kept
        .map((s) => [s.lender_id, { status: s.status, channel: s.channel, clock: clocks(s, now)[0] ?? null, decline: declineWords(s.decline_code) }]),
    );

    const phases: Record<Phase, PhaseView> = {
      apply: {
        title: "Apply",
        status: f.signedOn ? (
          <Status tone="ok" icon={<CircleCheck aria-hidden="true" />}>{`Signed ${dayWords(f.signedOn)}`}</Status>
        ) : (
          <Status tone="mute">Not signed yet</Status>
        ),
        content: (
          <div className="grid grid-cols-2 gap-4 max-lg:grid-cols-1">
            <Panel id="the-ask" title="The ask">
              {askFacts.length > 0 ? <Details wide items={askFacts} /> : <p className="meta">No answers on this deal yet. Add them with Edit deal.</p>}
            </Panel>
            <Panel id="people" title="The people">
              <Details
                items={[
                  ["Contact", contact && deal.contact_id ? <AppLink href={`/clients/${clientId}/contacts/${deal.contact_id}`}>{contactName(contact)}</AppLink> : "No contact"],
                  ["Phone", contact?.phone ? formatPhone(contact.phone) : ""],
                  ["Email", contact?.email ?? ""],
                ]}
              />
              <div className="border-t pt-3">{owner}</div>
              <p className="meta">{consent}</p>
            </Panel>
            <Panel id="signed" title="What was signed">
              {link ? <AuthorizationsGiven grants={link.grants.map((grant) => ({ ...grant, given: when(grant.captured_at) }))} /> : <p className="meta">None yet.</p>}
            </Panel>
            <Panel id="signing" title="Documents for signature">
              {signing}
            </Panel>
          </div>
        ),
      },
      documents: {
        title: "Documents",
        status: (
          <>
            <Status tone={docs.received > 0 ? "warn" : docs.asked > 0 && docs.accepted === docs.asked ? "ok" : "mute"}>
              {docs.asked === 0 ? "Not asked yet" : `${docs.accepted} of ${docs.asked} accepted`}
            </Status>
            {docs.received > 0 && <span className="meta">{`${docs.received} to check`}</span>}
          </>
        ),
        content: (
          <div className="flex flex-col gap-4">
            <div className="card p-5 max-md:p-4">{linkPanel}</div>
            <Panel id="files" title="Files on this deal">
              {vaultPanel}
            </Panel>
          </div>
        ),
      },
      review: {
        title: f.numbers ? "What the statements say" : "Readiness review",
        status: f.numbers ? (
          <>
            <Status tone={f.numbers.typed === f.numbers.total ? "ok" : "warn"}>{`${f.numbers.typed} of ${f.numbers.total} typed`}</Status>
            <span className="meta">Typed from the statements by your team</span>
          </>
        ) : undefined,
        figure: avgDeposits ? <Figure value={avgDeposits} words="average monthly deposits, typed from the statements" /> : undefined,
        content: (
          <div className="flex flex-col gap-4">
            {f.numbers && (
              <>
                <p className="max-w-[62ch] text-base leading-[1.625rem] max-md:text-[0.9375rem] max-md:leading-6">
                  {`A person types each number from the bank statements before a lender sees it.${
                    Number.isSafeInteger(custom.monthly_revenue_stated) ? ` ${cap(who)} stated ${formatMoney(custom.monthly_revenue_stated as number)} a month.` : ""
                  }`}
                </p>
                <ul aria-label="The statement numbers" className="grid grid-cols-3 gap-3 max-xl:grid-cols-2">
                  {numberKeys.map((key) => {
                    const def = fieldOf(key)!;
                    const value = formatCustomValue(def.type, custom[key]);
                    return (
                      <li key={key} className={`flex flex-col gap-0.5 rounded-lg border px-4 py-3.5 shadow-xs ${value ? "bg-card" : "border-dashed bg-surface-2"}`}>
                        <span className="text-[0.8125rem] text-muted-foreground">{def.label}</span>
                        <span className="font-heading text-[1.625rem] leading-8 font-semibold tabular-nums">{value || "Not typed yet"}</span>
                      </li>
                    );
                  })}
                </ul>
                <p className="meta">
                  <a href="#panel-edit" className="text-foreground underline underline-offset-4 hover:no-underline">
                    Change the numbers
                  </a>{" "}
                  in Edit deal.
                </p>
              </>
            )}
            {readiness ? (
              <Panel id="readiness" title={READINESS_WORDS.title}>
                {readiness}
              </Panel>
            ) : (
              !f.numbers && <p className="meta">No checklist for this deal yet.</p>
            )}
          </div>
        ),
      },
      lenders: {
        title: "Who got the file",
        status:
          f.sent.names.length > 0 ? (
            <>
              <Status tone="ok" icon={<CircleCheck aria-hidden="true" />}>{`Sent to ${f.sent.names.length}`}</Status>
              {f.sent.firstOn && <span className="meta">{`First sent ${dayWords(f.sent.firstOn)}`}</span>}
            </>
          ) : (
            <Status tone="mute">Not sent yet</Status>
          ),
        figure: joined.length > 0 ? <Figure value={`${f.fits.length} of ${joined.length}`} words="lenders you work with fit this file" /> : undefined,
        content: dealLenders ? (
          <div className="flex flex-col gap-6">
            <LenderMatchPanel
              opportunityId={id}
              product={facts.product}
              card={(facts.product !== null && CARD_PRODUCTS.includes(facts.product)) || custom.card_product === true}
              rows={matchList}
              next={nextLenders(matches, declined)}
              answers={answersBy}
              programsHref={`/clients/${clientId}/funding/programs`}
            />
            <div className="card p-5 max-md:p-4">{submissionsPanel}</div>
          </div>
        ) : (
          <p className="rounded-lg border bg-card px-4 py-3 text-sm">The lender hub is not on this client&rsquo;s plan, so lenders are not matched or sent from here.</p>
        ),
      },
      offers: {
        title: "The offers, side by side",
        status: (
          <>
            {f.chosen !== null ? (
              <Status tone="ok" icon={<CircleCheck aria-hidden="true" />}>{`${cap(who)} chose ${f.chosen}`}</Status>
            ) : inHand.length > 0 ? (
              <Status tone="brass" icon={<Hourglass aria-hidden="true" />}>{`${cap(who)} is choosing`}</Status>
            ) : f.offers.some((o) => !o.published && !o.offLink) ? (
              <Status tone="warn" icon={<Hourglass aria-hidden="true" />}>Not on the link yet</Status>
            ) : (
              <Status tone="mute">None yet</Status>
            )}
            <span className="meta">
              {[...(firstShown ? [`on ${who}'s link since ${dayWords(localDate(new Date(firstShown), client.timezone))}`] : []), "as each lender states its figures"].join(" · ")}
            </span>
          </>
        ),
        figure: most ? <Figure value={moneyWords(most.netCents!)} words={`most cash to ${who}, from ${most.lender}`} /> : undefined,
        content: dealLenders ? (
          <OfferCards submissions={cards} disclosures={disclosures} names={{ business: client.name, firstName: contact?.first_name ?? "" }} first={first} />
        ) : (
          <p className="meta">Offers are recorded from a lender&rsquo;s answer, with the lender hub.</p>
        ),
      },
      funded: {
        title: "Funded",
        status: f.fundedOn ? (
          <Status tone="ok" icon={<CircleCheck aria-hidden="true" />}>{`Funded ${dayWords(f.fundedOn)}`}</Status>
        ) : mark.state === "form" ? (
          <Status tone="brass">Ready to mark funded</Status>
        ) : (
          <Status tone="mute">Not funded yet</Status>
        ),
        figure: fundedAmount ? <Figure value={fundedAmount} words="funded, as the lender confirmed it" /> : undefined,
        content: (
          <div className="flex flex-col gap-4">
            {mark.state === "form" && (
              <div className="card flex flex-wrap items-center justify-between gap-3 p-5 max-md:p-4">
                <p className="max-w-[62ch] text-sm">{MONEY_WORDS.markHint}</p>
                <a href="#panel-funded" className={buttonVariants({ className: "max-md:h-11 max-md:w-full" })}>
                  <Banknote aria-hidden="true" />
                  {MONEY_WORDS.markFunded}
                </a>
              </div>
            )}
            {mark.state === "waiting" && <p className="text-sm">{MONEY_WORDS.waitAccepted}</p>}
            {fundedFacts.length > 0 && (
              <Panel id="funding" title="Funding">
                <Details items={fundedFacts} />
              </Panel>
            )}
            {moneySection && (
              <Panel id="money" title={MONEY_WORDS.section}>
                {moneySection}
              </Panel>
            )}
            {mark.state !== "form" && mark.state !== "waiting" && fundedFacts.length === 0 && !moneySection && (
              <p className="meta">Mark funded opens at {pipelineKey === "personal_funding" ? "Decisions In" : "Closing"}, once {who} has picked an offer.</p>
            )}
          </div>
        ),
      },
    };

    const metaLine = [
      pipelineName,
      ...(deal.name !== title ? [deal.name] : []),
      ...[custom.state, custom.industry].filter((v): v is string => typeof v === "string" && v.trim() !== ""),
      `opened ${dayIn(deal.created_at, client.timezone)}`,
      `Stage: ${stage?.name ?? "No stage"}, day ${inStage + 1}`,
    ].join(" · ");
    return (
      <FundingDeal
        header={
          <RecordHeader
            back={{ href: `/clients/${clientId}/pipelines?pipeline=${deal.pipeline_id}`, label: "Deals" }}
            title={title}
            meta={
              <span className="flex flex-col gap-1">
                <span>{metaLine}</span>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {contact && deal.contact_id ? <AppLink href={`/clients/${clientId}/contacts/${deal.contact_id}`}>{contactName(contact)}</AppLink> : <span>No contact</span>}
                  {contact?.phone && deal.contact_id && (
                    <CallButton clientId={clientId} contactId={deal.contact_id} phone={formatPhone(contact.phone)} ready={callReady} admin={payPowers.admin} />
                  )}
                </span>
                <ReferredBy clientId={clientId} opportunityId={deal.id} />
              </span>
            }
            extra={next && <MoveNextButton id={id} next={{ id: next.id, name: next.name }} primary={false} />}
            buttons={deal.contact_id !== null ? ["status"] : []}
            panels={[
              ...(deal.contact_id !== null
                ? [{ key: "status", label: "Send a status update", title: "Send a status update", icon: <Mail aria-hidden="true" />, content: <StatusUpdateButton opportunityId={id} label="Send" /> }]
                : []),
              fundedPanel,
              movePanel,
              editPanel,
            ]}
            menuLabel={`More actions for ${title}`}
            menu={[...(mark.state === "form" ? [{ label: MONEY_WORDS.markFunded, panel: "funded" }] : []), { label: "Move to another stage", panel: "move" }, { label: "Edit deal", panel: "edit" }]}
          />
        }
        rail={rail}
        headline={top}
        hrefs={{
          call: contact?.phone ? `tel:${contact.phone}` : null,
          email: contact?.email && deal.contact_id ? `/clients/${clientId}/contacts/${deal.contact_id}#panel-message` : null,
          programs: `/clients/${clientId}/funding/programs`,
        }}
        current={current}
        stops={stops}
        lines={lines}
        phases={phases}
        fileSoFar={
          <FileSoFar
            activities={historyRows}
            all={historyRows.length === 0 ? null : historyRows.length === 1 || historyRows.length >= HISTORY_LIMIT ? "The full history" : `All ${historyRows.length} entries`}
            timeZone={client.timezone}
            words={timelineWords}
            consent={consent}
          />
        }
        more={
          <More>
            <div className="flex min-w-0 flex-col gap-6">
              <Section id="details" title="Details">
                <Details items={[...detailsItems.slice(0, 2), ["Value", formatMoney(deal.value_cents)], ...detailsItems.slice(2)]} />
              </Section>
              {fieldsSection}
              {invoicesSection}
            </div>
            <div className="flex min-w-0 flex-col gap-6">
              {tasksSection}
              {appointmentsSection}
              {historySection}
            </div>
          </More>
        }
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
              {contact?.phone && deal.contact_id && (
                <CallButton clientId={clientId} contactId={deal.contact_id} phone={formatPhone(contact.phone)} ready={callReady} admin={payPowers.admin} />
              )}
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
      {rail}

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
          {tasksSection}
          {appointmentsSection}
          {invoicesSection}
          {historySection}
        </div>
      </div>
    </div>
  );
}

// The pack's fields of the client's ask (phase 1, spec §17.1) and the statement numbers a person types today (phase 3, until the reader:
// F1-3b, F1-6b), in the order the page shows them (packs/overlays/funding.json).
const ASK_FIELDS = [
  "amount_requested",
  "product",
  "use_of_funds",
  "months_in_business",
  "monthly_revenue_stated",
  "credit_range_stated",
  "existing_advances",
  "open_bankruptcy",
  "annual_income_stated",
  "monthly_debt_stated",
  "entity_type",
  "state",
  "industry",
] as const;
const REVIEW_NUMBERS = ["avg_monthly_deposits", "lowest_monthly_deposits", "avg_daily_balance", "nsfs_90d", "negative_days_90d", "positions"] as const;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
