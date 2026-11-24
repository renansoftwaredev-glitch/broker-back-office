import { Mail, Phone } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CallButton } from "@/components/calls";
import { ContactHeader } from "@/components/contact-header";
import { Chip } from "@/components/ui/chip";
import { ContactAppointments } from "@/components/contact-appointments";
import { InvoiceList, type InvoiceRecord } from "@/components/invoice-list";
import { SubscriptionList } from "@/components/subscription-list";
import { SUBSCRIPTION_VIEW_COLUMNS, type SubscriptionView } from "@/lib/payments/subscription-view";
import { INVOICE_LIST_COLUMNS, withPlanRows } from "@/lib/payments/plan-rows";
import { isStatusOnly } from "@/lib/automation/content";
import { ContactAutomations } from "@/components/contact-automations";
import { ContactDnd } from "@/components/contact-dnd";
import { ContactScore } from "@/components/contact-score";
import { ConsentForm, NoteForm, TaskForm, TimezoneForm } from "@/components/contact-forms";
import { appointmentRows, Collapsible, CustomFields, Details, Section, TaskList, Timeline } from "@/components/contact-sections";
import { EditContactForm } from "@/components/edit-contact";
import { GrantsCard } from "@/components/grants/grants-card";
import { type StartStep, startStep } from "@/components/grants/next-step-card";
import { grantsCardState } from "@/components/grants/grants-card-state";
import { moduleOn } from "@/lib/plans/entitlements";
import { ConsentCard } from "@/components/funding/consent-card";
import { AuthorizationsGiven } from "@/components/funding/link-panel";
import { ReadinessCard, type ReadinessFixes } from "@/components/funding/readiness-card";
import { BUSINESS_CREDIT } from "@/lib/funding/tradelines";
import { VaultPanel } from "@/components/funding/vault-panel";
import { OpportunityForm, type StageGroup } from "@/components/opportunity-form";
import { OwnerForm } from "@/components/owner-form";
import { ReferredBy } from "@/components/partners/referred-by";
import { RequestPaymentForm, SendMessageForm } from "@/components/request-payment";
import { SendForSignatureForm } from "@/components/send-for-signature-form";
import { SigningTable } from "@/components/signing-events";
import { StatusBadge } from "@/components/status-badge";
import { loadContactRuns } from "@/lib/automation/load";
import { callReadiness } from "@/lib/calls/ready";
import { consentsInForce } from "@/lib/consents";
import { dndSwitches, emailUnsubscribed, textsNotes } from "@/lib/contacts/dnd";
import { canManageBilling, getClient, getClientPowers, getDemoClient, getMemberRoles, getUserId, one, param, parseId, row, rows, signedCopyTitles, signingContracts, signingRows, signingTemplates, timelineCalls, timelineMessages, timelineSignings } from "@/lib/data/load";
import { loadFundingConsents } from "@/lib/data/funding-consents";
import { givenGrants, isFundingPack } from "@/lib/funding/authorizations";
import { FUNDING_PACK } from "@/lib/funding/footer";
import { contactLanes, READINESS_WORDS } from "@/lib/funding/readiness";
import { loadReadiness } from "@/lib/data/readiness";
import { getClientTeam } from "@/lib/data/team";
import { getAppointmentViewer, getBookingCalendars } from "@/lib/data/calendar-board";
import { DEMO_WORDS } from "@/lib/demo/words";
import { customFormValue, toFieldDefs } from "@/lib/fields/form";
import { addressLines, contactName, formatPhone } from "@/lib/contacts/phone";
import { dayWords, formatDateTime, formatMoney, humanize } from "@/lib/format";
import { loadFacts, loadNextSteps, type NextStep } from "@/lib/grants/data";
import { ELIGIBILITY_KEYS } from "@/lib/grants/facts";
import { buildProfile, completeness } from "@/lib/grants/profile";
import { createServerSupabase } from "@/lib/supabase/server";
import { EXCLUDED_KINDS } from "@/lib/signing/disclosure";
import { CONTACT_ZONES, localDate, NO_CONTACT_ZONE } from "@/lib/time";
import { type ValueKind, type VaultClass, vaultActor } from "@/lib/vault/files";

export const metadata = { title: "Contact" };

const TIMELINE_LIMIT = 100;
const TIMELINE_SHOWN = 10; // Task 98-2b: the newest 10 show; the rest open behind "Show N earlier entries"
const SCORE_REASONS = 20;
const CHANNEL = { sms: "Text message", email: "Email", voice: "Voice call" } as const;

export default async function ContactPage({ params, searchParams }: PageProps<"/clients/[clientId]/contacts/[contactId]">) {
  const route = await params;
  // "?channel=email": Send a message starts on email (the funding deal page's "Email Dana", F1-6a fix round 1, EN654 (c))
  const startOnEmail = param((await searchParams).channel) === "email";
  const clientId = parseId(route.clientId);
  const contactId = parseId(route.contactId);
  const supabase = await createServerSupabase();
  const mine = { client_id: clientId };

  // A promise, not the query builder: the vault part below waits on it too, and each await of a builder would send the query again.
  const contactRead = Promise.resolve(supabase.from("contacts").select("*").match({ ...mine, id: contactId }).maybeSingle());
  // The vault belongs to the funding and credit-repair packs (spec 2026-10-09 section 6). Who uploaded each file shows as an email, from
  // the client's team. Every authorization the contact gave, so each can be revoked while in force, whatever deal it was given on (FR25),
  // and the contact's readiness checklist (Task 15). It needs only the client and the contact, so it runs beside the reads below; a
  // contact that is not found reads none of it. A funding contact's authorizations are the consent card's (Task F1-7b): not read here,
  // so no "Authorizations given" list repeats them.
  const vaultRead = Promise.all([getClient(clientId), contactRead]).then(([c, found]) =>
    isFundingPack(c.pack_key) && !found.error && found.data
      ? Promise.all([
          getClientPowers(clientId),
          getClientTeam(clientId),
          c.pack_key === FUNDING_PACK
            ? null
            : supabase.from("authorizations").select("id, contact_id, opportunity_id, kind, status, revokes_id, captured_at, scope").match({ ...mine, contact_id: contactId }), // scope: EN901 (I1)
          loadReadiness(supabase, clientId, contactId, c.timezone),
        ])
      : null,
  );

  // Task F1-7: the "Consent and permissions" card, for a funding client's contact only: its consents and the permissions it gave
  // (loadFundingConsents), the texts it was shown and the lenders its sharing grants name by id (fix round 1, M2), read with the member's
  // own session
  const consentRead = Promise.all([getClient(clientId), contactRead]).then(async ([c, found]) => {
    if (c.pack_key !== FUNDING_PACK || found.error || !found.data) return null;
    const ledger = await loadFundingConsents(supabase, clientId, contactId);
    const ids = [...new Set(ledger.authorizations.flatMap((a) => (a.textId === null ? [] : [a.textId])))];
    const lenderIds = [...new Set(ledger.authorizations.flatMap((a) => (a.kind === "data_sharing" && Array.isArray(a.scope.lender_ids) ? a.scope.lender_ids.filter(Number.isSafeInteger) : [])))];
    const [shown, named] = await Promise.all([
      ids.length === 0 ? [] : supabase.from("authorization_texts").select("id, title, body").match(mine).in("id", ids).then((r) => rows(r, "load the texts shown")),
      lenderIds.length === 0 ? [] : supabase.from("lenders").select("id, name").match(mine).in("id", lenderIds).then((r) => rows(r, "load the lenders named")),
    ]);
    return { ledger, texts: new Map(shown.map((t) => [t.id, { title: t.title, body: t.body }])), lenders: new Map(named.map((l) => [l.id, l.name])) };
  });

  // Task 38 (rulings T38-d, T38-i): the step the workspace's Overview names, for the Grants card: its open application's guide step, else
  // startStep (onboarding while the profile is incomplete, then Find). An archived workspace changes no more, so it gets none. Fix round 1
  // (M-1): optional, so a failed read is logged by code and leaves the card's link. Task 42c (carry T38): the step names the company, as the
  // Overview's does.
  const grantsNextStep = async (workspaceId: number, company: string, timeZone: string): Promise<{ step?: NextStep; start?: StartStep }> => {
    try {
      const step = (await loadNextSteps(supabase, clientId, [workspaceId])).get(workspaceId);
      if (step) return { step };
      const facts = await loadFacts(supabase, workspaceId);
      const { missing, unconfirmed } = completeness(buildProfile(facts, localDate(new Date(), timeZone)), ELIGIBILITY_KEYS);
      return { start: startStep({ base: `/clients/${clientId}/grants/customers/${workspaceId}`, company, started: facts.length > 0, missing, unconfirmed: unconfirmed.length }) };
    } catch (error) {
      console.error("could not read the grant next step", { code: (error as { code?: string }).code ?? "UNEXPECTED" });
      return {};
    }
  };

  // The Grants card (grant spec §3.3): a funding client's contact at a company. The workspace is read with the member's own session, so
  // row-level security shows only workspaces they reach; one they do not reach reads as none.
  const grantRead = Promise.all([getClient(clientId), contactRead]).then(async ([c, found]) => {
    const companyId = found.data?.company_id ?? null;
    if (c.pack_key !== FUNDING_PACK || found.error || companyId === null) return null;
    // a failed read leaves the card out and the rest of the page working (logged by code only)
    try {
      if (!(await moduleOn(clientId, "grant_desk"))) return null;
      const { data, error } = await supabase.from("grant_workspaces").select("id, status, companies(name)").match({ ...mine, company_id: companyId }).maybeSingle();
      if (error) throw error;
      const canStart = canManageBilling(await getMemberRoles(), c.agency_id);
      const workspaceId = data?.id ?? null;
      const next = data?.status === "active" ? await grantsNextStep(data.id, one(data.companies)?.name ?? "this company", c.timezone) : {};
      return grantsCardState({ companyId, funding: true, hasModule: true, canStart, workspaceId }) === "none" ? null : { companyId, workspaceId, canStart, ...next };
    } catch (error) {
      console.error("could not read the grant workspace", { code: (error as { code?: string }).code ?? "UNEXPECTED" });
      return null;
    }
  });

  // Started now and awaited with the second round (Task 99): the team (three reads in a row: the client, its members, their emails) and the
  // saved contracts (the vault power, then the files) take longer than the first round and must not hold it up. Who may countersign
  // (Task 85a), own the contact or take a task (Task 86); the contracts the send form offers.
  const teamRead = getClientTeam(clientId);
  const callRead = callReadiness(supabase, clientId); // the Call button (Task R4b-1)
  callRead.catch(() => {}); // awaited below; a contact that is not found returns first
  const contractsRead = Promise.all([getClientPowers(clientId), getUserId()]).then(([p, user]) => signingContracts(supabase, clientId, p.vault, user));
  const bookingRead = getBookingCalendars(clientId); // Book appointment's calendars (Task R5a-3)
  const viewerRead = getAppointmentViewer(clientId); // whose appointments show Mark buttons (R5a-3 fix round 1, EN386 (3))
  for (const read of [teamRead, contractsRead, bookingRead, viewerRead]) read.catch(() => {}); // awaited below; a contact that is not found returns first

  // One round trip's worth of independent queries; row-level security limits all of them to this agency's clients.
  const [client, userId, contactResult, defs, activities, tasks, opportunities, consents, pipelineRows, stageRows, opportunityDefs, vaultDocs, vaultValues, automations, vaultPart, appointments, dndRead, stoppedRead, signings, clientPowers, invoices, scoreRead, scoreEvents, scoringOn, subscriptions, templates, consentPart, grantPart, demo] = await Promise.all([
    getClient(clientId),
    getUserId(),
    contactRead,
    supabase.from("field_definitions").select("key, label, type, options, required").match({ ...mine, object: "contact" }).order("position"),
    supabase.from("activities").select("id, type, body, created_at, opportunity_id").match({ ...mine, contact_id: contactId }).order("created_at", { ascending: false }).limit(TIMELINE_LIMIT),
    supabase.from("tasks").select("id, title, due_at, done_at, assignee_user_id").match({ ...mine, contact_id: contactId }).order("due_at", { nullsFirst: false }),
    supabase.from("opportunities").select("id, name, status, value_cents, stage_id, pipelines(key)").match({ ...mine, contact_id: contactId }).order("id"),
    supabase.from("consents").select("id, channel, purpose, status, source, captured_at").match({ ...mine, contact_id: contactId }).order("captured_at", { ascending: false }).order("id", { ascending: false }),
    supabase.from("pipelines").select("id, name").match(mine).order("position").order("id"),
    supabase.from("pipeline_stages").select("id, name, kind, pipeline_id").match(mine).order("position").order("id"),
    supabase.from("field_definitions").select("key, label, type, options, required").match({ ...mine, object: "opportunity" }).order("position"),
    supabase.from("vault_documents").select("id, class, file_name, status, received_on, uploaded_by, retain_until").match({ ...mine, contact_id: contactId }).order("id"),
    supabase.from("vault_values").select("id, kind, last4, received_on, retain_until, disposed_at").match({ ...mine, contact_id: contactId }).order("id"),
    loadContactRuns(clientId, contactId),
    vaultRead,
    supabase.from("appointments").select("id, title, starts_at, ends_at, status, custom_status_id, calendar_id, assigned_user_id").match({ ...mine, contact_id: contactId }).order("starts_at").order("id"),
    supabase.from("contact_dnd").select("channel, source, set_at, set_by").match({ ...mine, contact_id: contactId }),
    supabase.rpc("contact_texts_stopped", { p_contact_id: contactId }), // the STOP in force for their number, for the card's notes
    signingRows(supabase, clientId, { contact_id: contactId }, null, 20), // documents sent to them for signature (Task 84b)
    getClientPowers(clientId), // the vault power: which saved contracts the send form offers
    // the contact's invoices with their payments (Task 24; money data: none for a funding client's staff without the money grant, EN10)
    supabase.from("invoices").select(INVOICE_LIST_COLUMNS).match({ ...mine, contact_id: contactId }).order("id", { ascending: false }),
    // the lead score (Task 71) with its latest reasons, and whether this business scores at all
    supabase.from("contact_scores").select("score").match({ ...mine, contact_id: contactId }).maybeSingle(),
    supabase.from("score_events").select("id, event_kind, points, created_at").match({ ...mine, contact_id: contactId }).order("id", { ascending: false }).limit(SCORE_REASONS + 1),
    supabase.from("scoring_rules").select("id").match({ ...mine, enabled: true }).limit(1),
    // Task 37: their subscriptions at the payment provider (money data, the same rule)
    supabase.from("subscriptions").select(SUBSCRIPTION_VIEW_COLUMNS).match({ ...mine, contact_id: contactId }).order("id", { ascending: false }),
    signingTemplates(supabase, clientId), // the saved templates (Task 85b)
    consentRead,
    grantRead,
    // DS-7 (C537): a demo prospect's client (its typed demo's contacts hold 555-01xx numbers); DS-9 (C541): for every member who reaches it
    getDemoClient(clientId),
  ]);
  const subscriptionRows = rows(subscriptions, "load the subscriptions") as SubscriptionView[];
  const contact = row(contactResult, "load the contact") ?? notFound();
  const vault = isFundingPack(client.pack_key);
  const [powers, team, authorizations, readinessCard] = vaultPart ?? [null, [], null, null];
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const when = (iso: string) => formatDateTime(iso, client.timezone);
  const name = contactName(contact);

  const consentRows = rows(consents, "load the consents");
  const inForce = consentsInForce(consentRows);
  const dndRows = rows(dndRead, "load Do not disturb");
  const onDay = (iso: string) => `on ${when(iso)}`;
  const stopNotes = textsNotes(rows(stoppedRead, "load the STOP in force"), onDay);
  const timeline = rows(activities, "load the timeline");
  const invoiceList = rows(invoices, "load the invoices") as InvoiceRecord[]; // lines, discount and taxes: jsonb the database checks (invoices_money_guard)
  const contactDocs = rows(vaultDocs, "load the documents");
  const [sentMessages, callRows, signingTitles, invoiceRows, signTeam, contracts, callReady, bookingCalendars, viewer, inUse, copyNames] = await Promise.all([
    timelineMessages(supabase, clientId, timeline), // the engine's texts and emails on it (EF20)
    timelineCalls(supabase, clientId, timeline), // its calls (Task 83)
    timelineSignings(supabase, clientId, timeline), // its documents sent for signature (Task 84b)
    // Task 35: the installments and repeating invoices behind the listed invoices
    withPlanRows(supabase, invoiceList),
    teamRead,
    contractsRead,
    callRead,
    bookingRead,
    viewerRead,
    supabase.rpc("client_tags_in_use", { p_client_id: clientId }), // QF-2 review I1: the edit form's tag picker offers the tags in use too
    signedCopyTitles(supabase, clientId, contactDocs.filter((d) => d.class === "contract").map((d) => d.id)), // F2-J: the signed copies' names
  ]);
  const tagChoices = [...new Set([...client.tag_options, ...(row(inUse, "load the tags in use") ?? [])])];
  // Do not disturb (Task 28b): a member who turned a switch on is named by their email, from the client's team
  const dndTeam = new Map(signTeam.map((m) => [m.userId, m.email]));
  const dnd = dndSwitches(dndRows, onDay, (id) => dndTeam.get(id) || undefined);
  const teamOptions = signTeam.map((m) => ({ userId: m.userId, email: m.email }));
  const fieldDefs = toFieldDefs(rows(defs, "load the custom fields"));
  const opportunityRows = rows(opportunities, "load the opportunities");
  // where the readiness card's blockers are fixed from this page (Task 98-3 review m1): the vault's Documents below, and the newest business
  // credit deal for its tradelines and business bureau score; anything else names its place in a How to fix line
  const creditDeal = opportunityRows.filter((o) => one(o.pipelines)?.key === BUSINESS_CREDIT).at(-1);
  const readinessFixes: ReadinessFixes = {
    "Documents for the lender": { label: "Open documents", href: "#documents" },
    ...(creditDeal
      ? Object.fromEntries(
          ["Verified tradelines", "Business bureau score"].map((item) => [item, { label: "Open the business credit file", href: `/clients/${clientId}/opportunities/${creditDeal.id}` }]),
        )
      : {}),
  };
  const stages = rows(stageRows, "load the stages");
  const stageNames = new Map(stages.map((s) => [s.id, s.name]));
  // A new deal starts in an open stage of any of the client's pipelines.
  const stageGroups: StageGroup[] = rows(pipelineRows, "load the pipelines")
    .map((p) => ({ pipelineId: p.id, pipeline: p.name, stages: stages.filter((s) => s.pipeline_id === p.id && s.kind === "open") }))
    .filter((group) => group.stages.length > 0);
  const custom = typeof contact.custom === "object" && !Array.isArray(contact.custom) ? contact.custom : {};
  const values = {
    first_name: contact.first_name ?? "",
    last_name: contact.last_name ?? "",
    email: contact.email ?? "",
    phone: formatPhone(contact.phone),
    source: contact.source ?? "",
    address_street: contact.address_street ?? "",
    address_city: contact.address_city ?? "",
    address_state: contact.address_state ?? "",
    address_zip: contact.address_zip ?? "",
    date_of_birth: contact.date_of_birth ?? "",
    website: contact.website ?? "",
    tags: contact.tags,
    custom: Object.fromEntries(fieldDefs.map((def) => [def.key, customFormValue(def.type, custom[def.key])])),
  };

  // Task 98-2b: the header holds what people come to do (Send a message, Add note, New task) and ⋮ (Edit contact, Change time zone, Delete
  // contact). Two columns from 1280 px wide: the person on the left (details, contact rules or a funding contact's consent card, score,
  // fields, and the funding record), the work on the right (activity, tasks, deals, invoices and the rest); one column below that. The DOM
  // order is the visual order and the focus order.
  const canPay = !isStatusOnly(client.pack_key) || clientPowers.money;
  // what Contact rules holds after its consents in force, and a funding contact's consent card after its channels (Task F1-7b)
  const contactRules = (
    <>
      {consentRows.length > inForce.length && (
        <Collapsible flat title={`Consent history (${consentRows.length} entries)`}>
          <ul className="flex flex-col gap-2 text-sm">
            {consentRows.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="tabular-nums">{when(c.captured_at)}:</span>
                <StatusBadge status={c.status} />
                <span className="min-w-0 break-words">
                  {c.channel} {c.purpose}
                  {c.source ? `, source ${c.source}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </Collapsible>
      )}
      <Collapsible flat title="Record consent">
        <ConsentForm contactId={contactId} />
      </Collapsible>
      <section aria-labelledby="dnd-heading" className="mt-2 flex flex-col gap-3 border-t pt-4">
        <h3 id="dnd-heading" className="text-sm font-semibold">Do not disturb</h3>
        <ContactDnd contactId={contactId} switches={dnd} stop={stopNotes} emailNote={emailUnsubscribed(inForce, onDay)} />
      </section>
    </>
  );
  const tagChips = contact.tags.length > 0 && (
    <span className="flex flex-wrap gap-1">
      {contact.tags.map((tag) => (
        <Chip key={tag}>{humanize(tag)}</Chip>
      ))}
    </span>
  );
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <ContactHeader
        clientId={clientId}
        contactId={contactId}
        name={name}
        meta={
          <span className="flex flex-col gap-1">
            {/* what reaches them, in one line: the phone and email (or that they are missing) */}
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <Phone aria-hidden="true" className="size-3.5" />
                <span className="sr-only">Phone: </span>
                {formatPhone(contact.phone) || "No phone"}
              </span>
              {/* DS-7 (C537): no live Call on a demo client's contact (it rang the owner's own phone), nor Send a message below */}
              {demo ? (
                <span className="meta">{DEMO_WORDS.noLive}</span>
              ) : (
                contact.phone && <CallButton clientId={clientId} contactId={contactId} phone={formatPhone(contact.phone)} ready={callReady} admin={clientPowers.admin} />
              )}
              <span className="inline-flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                <Mail aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="sr-only">Email: </span>
                {contact.email || "No email"}
              </span>
            </span>
            {vault && <ReferredBy clientId={clientId} contactId={contactId} />}
          </span>
        }
        message={demo ? null : <SendMessageForm contactId={contactId} hasPhone={contact.phone !== null} statusOnly={isStatusOnly(client.pack_key)} funding={client.pack_key === "funding"} channel={startOnEmail ? "email" : undefined} />}
        note={<NoteForm clientId={clientId} contactId={contactId} />}
        task={<TaskForm clientId={clientId} contactId={contactId} timeZone={client.timezone} userId={userId} />}
        edit={<EditContactForm clientId={clientId} contactId={contactId} fields={fieldDefs} tagOptions={tagChoices} values={values} dobInVault={vault} />}
        timezone={<TimezoneForm contactId={contactId} timezone={contact.timezone} zones={CONTACT_ZONES} />}
      />

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Section id="details" title="Details">
            <OwnerForm clientId={clientId} record={{ contactId }} owner={contact.owner_user_id} team={teamOptions} />
            <Details
              items={[
                // the phone and email are in the header, where they are seen first
                ["Source", contact.source],
                ["Tags", tagChips],
                ["Address", addressLines(contact).join(", ") || null],
                ["Date of birth", contact.date_of_birth ? dayWords(contact.date_of_birth) : null],
                ["Website", contact.website],
                ["Time zone", contact.timezone ? contact.timezone.replaceAll("_", " ") : NO_CONTACT_ZONE],
                ["Added", when(contact.created_at)],
              ]}
            />
          </Section>

          {/* Task F1-7b: a funding contact's consents and permissions show once, on the consent card, with every action Contact rules
              holds (the consent history, Record consent, Do not disturb); every other contact keeps Contact rules as it was */}
          {consentPart ? (
            <Section id="consent" title="Consent and permissions">
              <ConsentCard
                contactId={contactId}
                name={name}
                business={client.name}
                money={clientPowers.money}
                lenders={consentPart.lenders}
                timeZone={client.timezone}
                ledger={consentPart.ledger}
                dnd={dndRows.map((d) => d.channel)}
                texts={consentPart.texts}
                rules={contactRules}
              />
            </Section>
          ) : (
            // consent and Do not disturb in one card: what this person agreed to and what may not reach them (Task 98-2b)
            <Section id="rules" title="Contact rules">
              <h3 className="text-sm font-semibold">Consent</h3>
              {inForce.length === 0 ? (
                <p className="meta">No consent has been recorded for this contact.</p>
              ) : (
                <ul aria-label="Consent in force" className="flex flex-col divide-y text-sm">
                  {inForce.map((c) => (
                    <li key={c.id} className="flex items-start justify-between gap-3 py-2 first:pt-0">
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {CHANNEL[c.channel as keyof typeof CHANNEL] ?? c.channel}, {c.purpose}
                        <span className="meta block">
                          {c.source ? `${c.source} · ` : ""}
                          {when(c.captured_at)}
                        </span>
                      </span>
                      <StatusBadge status={c.status} />
                    </li>
                  ))}
                </ul>
              )}
              {contactRules}
            </Section>
          )}

          <Section id="score" title="Score">
            <ContactScore
              clientId={clientId}
              score={row(scoreRead, "load the score")?.score ?? 0}
              events={rows(scoreEvents, "load the score's reasons").slice(0, SCORE_REASONS)}
              more={rows(scoreEvents, "load the score's reasons").length > SCORE_REASONS}
              timeZone={client.timezone}
              scoring={rows(scoringOn, "load the scoring rules").length > 0}
            />
          </Section>

          {fieldDefs.length > 0 && (
            <Section id="fields" title="Custom fields">
              <CustomFields defs={fieldDefs} values={custom} />
            </Section>
          )}

          {grantPart && (
            <Section id="grants" title="Grants">
              <GrantsCard clientId={clientId} {...grantPart} />
            </Section>
          )}

          {readinessCard && (
            <Section id="readiness" title={READINESS_WORDS.title}>
              <ReadinessCard clientId={clientId} contactId={contactId} lanes={contactLanes(opportunityRows.map((o) => one(o.pipelines)?.key))} fixes={readinessFixes} {...readinessCard} />
            </Section>
          )}

          {vault && (
            <Section id="documents" title="Documents">
              <VaultPanel
                clientId={clientId}
                contactId={contactId}
                opportunityId={null}
                canOpen={!!powers?.vault}
                documents={contactDocs.map((d) => ({
                  ...d,
                  class: d.class as VaultClass,
                  uploaded_by: vaultActor(d.uploaded_by, emails),
                  title: copyNames.get(d.id) ?? null, // F2-J: a signing's copy by its title and signer
                }))}
                values={rows(vaultValues, "load the stored numbers").map((v) => ({ ...v, kind: v.kind as ValueKind, disposed: v.disposed_at !== null }))}
                phoneOnFile={contact.phone ? { last4: contact.phone.slice(-4), changedAt: contact.phone_changed_at } : null} // C603: the number to call back
              />
            </Section>
          )}

          {/* not read for a funding contact: its consent card lists every permission, with Revoke (Task F1-7b) */}
          {vault && authorizations && (
            <Section id="authorizations" title="Authorizations given">
              <AuthorizationsGiven
                grants={givenGrants(rows(authorizations, "load the authorizations")).map((grant) => ({ ...grant, given: formatDateTime(grant.captured_at, client.timezone) }))}
              />
            </Section>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Section id="timeline" title="Activity">
            <Timeline
              activities={timeline}
              limit={TIMELINE_SHOWN}
              timeZone={client.timezone}
              stageNames={stageNames}
              dealNames={new Map(opportunityRows.map((o) => [o.id, o.name]))}
              messages={sentMessages}
              calls={callRows}
              signings={signingTitles}
              clientId={clientId}
            />
            {timeline.length === TIMELINE_LIMIT && <p className="meta">Showing the latest {TIMELINE_LIMIT} entries.</p>}
          </Section>

          <Section id="tasks" title="Tasks">
            <TaskList tasks={rows(tasks, "load the tasks")} timeZone={client.timezone} empty="No tasks for this contact. Add one with New task at the top of the page." clientId={clientId} team={teamOptions} />
          </Section>

          <Section id="deals" title="Deals">
            {opportunityRows.length === 0 ? (
              <p className="meta">No deals for this contact yet.</p>
            ) : (
              <ul aria-label="Deals" className="flex flex-col divide-y">
                {opportunityRows.map((o) => (
                  <li key={o.id} className="relative flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3 first:pt-0 last:pb-0">
                    <span className="flex min-w-0 flex-col">
                      <Link href={`/clients/${clientId}/opportunities/${o.id}`} className="row-link [overflow-wrap:anywhere]">{o.name}</Link>
                      <span className="meta">{stageNames.get(o.stage_id)}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      {o.status !== "open" && <StatusBadge status={o.status} />}
                      <span className="text-sm font-semibold tabular-nums">{formatMoney(o.value_cents)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {stageGroups.length === 0 ? (
              <p className="meta">This client has no pipelines yet, so a deal cannot be added.</p>
            ) : (
              <Collapsible flat title="New deal">
                <OpportunityForm clientId={clientId} fields={toFieldDefs(rows(opportunityDefs, "load the opportunity fields"))} create={{ contactId, groups: stageGroups }} />
              </Collapsible>
            )}
          </Section>

          <Section id="invoices" title={invoiceRows.invoices.some((x) => x.kind === "estimate") ? "Invoices and estimates" : "Invoices"}>
            <InvoiceList
              clientId={clientId}
              contactId={contactId}
              contactName={name}
              opportunityId={null}
              timeZone={client.timezone}
              invoices={invoiceRows.invoices}
              recurring={invoiceRows.recurring}
              canSee={canPay}
              billingHold={client.pack_key === "credit-repair"}
              admin={clientPowers.admin}
              hasPhone={contact.phone !== null}
              statusOnly={isStatusOnly(client.pack_key)}
              demo={demo}
            />
            {/* Task 38: text-to-pay, for the members who see the client's invoices; none for credit repair while it is on hold (EN7), nor on a
                demo client (DS-9: the invoice list says why) */}
            {canPay && client.pack_key !== "credit-repair" && !demo && (
              <Collapsible flat title="Request a payment">
                <RequestPaymentForm
                  contactId={contactId}
                  hasPhone={contact.phone !== null}
                  statusOnly={isStatusOnly(client.pack_key)}
                  deals={opportunityRows.filter((o) => o.status === "open").map((o) => ({ id: o.id, name: o.name }))}
                />
              </Collapsible>
            )}
          </Section>

          {subscriptionRows.length > 0 && (
            <Section id="subscriptions" title="Subscriptions">
              <SubscriptionList
                subscriptions={subscriptionRows}
                firstName={contact.first_name}
                timeZone={client.timezone}
                canSee={canPay}
                admin={clientPowers.admin}
              />
            </Section>
          )}

          <Section id="appointments" title="Appointments">
            <ContactAppointments
              booking={{ clientId, timeZone: client.timezone, business: client.name, calendars: bookingCalendars, admin: clientPowers.admin, demo }}
              contact={{ id: contactId, name }}
              appointments={appointmentRows(rows(appointments, "load the appointments"), client.timezone, viewer)}
              names={viewer.statuses.names}
            />
          </Section>

          <Section id="signing" title="Documents for signature">
            {signings.length === 0 ? (
              <p className="meta">No document has been sent to this contact for signature.</p>
            ) : (
              <SigningTable clientId={clientId} rows={signings} timeZone={client.timezone} caption="Documents sent to this contact for signature" />
            )}
            {/* DS-9 (C541): a demo client's contact is sent nothing; the reason in its place */}
            {demo ? (
              <p className="meta">{DEMO_WORDS.noLive}</p>
            ) : (
              <Collapsible flat title="Send for signature">
                <SendForSignatureForm
                  clientId={clientId}
                  contactId={contactId}
                  contact={{ name, email: contact.email }}
                  deals={opportunityRows.map((o) => ({ id: o.id, name: o.name }))}
                  dealId={null}
                  contracts={contracts}
                  excluded={EXCLUDED_KINDS}
                  team={teamOptions}
                  templates={templates}
                  identityDefault={client.pack_key === "funding" ? "email_code" : "none"} // Task ES-2a (item 8)
                />
              </Collapsible>
            )}
          </Section>

          <Section id="automations" title="Automations">
            <ContactAutomations contactId={contactId} runs={automations.runs} startable={automations.startable} open={automations.open} />
          </Section>
        </div>
      </div>
    </div>
  );
}
