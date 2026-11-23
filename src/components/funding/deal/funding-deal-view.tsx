import { Banknote, CircleCheck, ClipboardCheck, FileSignature, Hourglass, Mail } from "lucide-react";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { type Activity, Details } from "@/components/contact-sections";
import { AdvancesCard } from "@/components/funding/deal/advances-card";
import { AddOwner } from "@/components/funding/deal/add-owner";
import { ApplicantLinkCopy, ApplicationSend } from "@/components/funding/deal/applicant-link-copy";
import {
  type AppRequest, applicationSignedAt, bandRequests, idsOfOthers, leftLive, missingBand, ownerIdRequests, ownerLine, ownerRows, signedLine, unsentApplicantLinks, type WaitingRow, waitingApprovals,
} from "@/components/funding/deal/band";
import { OwnerAsk } from "@/components/funding/deal/owner-ask";
import { routeFacts, type RouteSubmission } from "@/components/funding/deal/facts";
import { CancelReminders, SendApplication } from "@/components/funding/deal/header-panels";
import { MissingBand } from "@/components/funding/deal/missing-band";
import { type CardRow, commissionRow, comparisonLine, feeRow, feeTerms, noFeeFor } from "@/components/funding/deal/offer-rows";
import { advanceSuggestions, type ConfirmRow, type FlagRow, flagsToLook, type ReadRow, review, reviewFlags, seenAt, statementFiles } from "@/components/funding/deal/review";
import { ReviewPanel } from "@/components/funding/deal/review-panel";
import { RenewalBlock } from "@/components/funding/deal/renewal-block";
import { FileSoFar } from "@/components/funding/deal/file-so-far";
import { FundingDeal, type PhaseView } from "@/components/funding/deal/funding-deal";
import { GrowthCard } from "@/components/funding/deal/growth-card";
import { Panel, Status } from "@/components/funding/deal/node";
import { type CardSubmission, OfferCards } from "@/components/funding/deal/offer-cards";
import { WatchPanel } from "@/components/funding/watch-form";
import { Figure, More } from "@/components/funding/deal/phase";
import { type LenderAnswer, LenderMatchPanel, type LenderSubmissions } from "@/components/funding/lender-match-panel";
import { AuthorizationsGiven, type GrantRow } from "@/components/funding/link-panel";
import { Collapsible } from "@/components/collapsible";
import { type Disclosure, OfferForm, type StatedNumbers } from "@/components/funding/offer-form";
import { StatusUpdateButton } from "@/components/funding/status-update-button";
import type { MessageNames } from "@/components/funding/stips-list";
import { type SubmissionRow, SubmissionsPanel } from "@/components/funding/submissions-panel";
import { type HeaderPanel, RecordHeader } from "@/components/record-header";
import { VoidButton } from "@/components/signing-buttons";
import { MoveNextButton } from "@/components/move-next-button";
import { buttonVariants } from "@/components/ui/button";
import { contactName, formatCustomValue, formatPhone } from "@/lib/contacts/phone";
import { dayIn, dayWords } from "@/lib/format";
import type { AdvanceRow } from "@/lib/funding/advances";
import { AUTH_KIND_LABELS } from "@/lib/funding/authorizations";
import { askLabel, CLOSED_STATUSES, dealFacts, submissionLenderIds } from "@/lib/funding/deal-facts";
import { businessCreditLine, growthSteps } from "@/lib/funding/gaps";
import { monthsInBusiness } from "@/lib/funding/intake";
import { staffTitle } from "@/lib/funding/items";
import { cap, consentLine, type HeadlineFacts, headline, mostCash, money, phaseLines } from "@/lib/funding/headline";
import type { LenderForMatch } from "@/lib/funding/match";
import { type FeeFigures, MONEY_WORDS } from "@/lib/funding/money";
import { missingItems, submissionEnded } from "@/lib/funding/missing";
import { clocks, costPerDollar, declineWords, netIfAddsUp, OFF_LINK_STATUSES, OFFER_WORDS, STIP_STATUS_WORDS } from "@/lib/funding/offers";
import { clientPhase, dealPhase, fileStagePhase, moveTarget, type Phase, phaseName, routeStops, stageWords, whereWords } from "@/lib/funding/phases";
import { READINESS_WORDS } from "@/lib/funding/readiness";
import { type DealRenewal, type EmailState, RENEWAL_WORDS, renewalHeadline, renewalStep } from "@/lib/funding/renewals";
import { proposeFigures, type SavedPeriod } from "@/lib/funding/statements";
import type { MatchRow, PackageAnswer } from "@/lib/funding/submissions";
import { fundedWith, recordable, WATCH_WORDS, type WatchRow } from "@/lib/funding/watch";
import { isRecord } from "@/lib/record";
import { localDate } from "@/lib/time";

type Contact = { first_name: string | null; last_name: string | null; email: string | null; phone: string | null };
type Field = { key: string; label: string; type: string };
type LinkRequest = { kind: string; status: string; title: string | null; item_key?: string | null; stip_id?: number | null; created_at?: string; received_at?: string | null };
type LoadedSubmission = Omit<RouteSubmission, "stips" | "offers"> & {
  id: number;
  product: string;
  lender_id: number;
  channel: string;
  decline_code: string | null;
  decided_at: string | null;
  offer_at: string | null;
  funded_at: string | null;
  stips: { id: number; title: string; due_on: string | null; status: string; phase?: string }[];
  offers: (RouteSubmission["offers"][number] & { id: number })[];
};
// What the page reads for F1-6b (page.tsx fundingData), with who is looking: the reader's rows only with the vault grant, the fee terms
// and commission rules only with the money grant.
export type FundingExtra = {
  stated: (StatedNumbers & { id: number })[];
  stips: { id: number; submission_id: number; item_key: string | null; phase: string; title: string; due_on: string | null; status: string }[];
  waiting: WaitingRow[];
  footer: string | null;
  applications: (AppRequest & { sent_at: string | null; created_at: string })[];
  held: string[]; // C463: the items the deal's vault holds (deal_items_held), which count as given
  reader: { reads: ReadRow[]; flags: FlagRow[]; confirmations: ConfirmRow[]; periods: SavedPeriod[] } | null;
  rules: { lender_id: number; product: string | null; rate_bp: number | null; basis: string | null }[] | null;
  barsFee: Record<number, boolean> | null; // by lender: every active agreement bars an extra client fee (money grant only)
  feeScope: unknown;
  agreementSignedAt: string | null; // F2-B: when the contact signed the fee agreement (in force), for every member
  documents: { id: number; name: string }[]; // the stored bank statements
  canVault: boolean;
  money: boolean;
  userId: string;
  admin: boolean;
  emails: Map<string, string>;
  owner: boolean; // the contact owns part of the business
  online: boolean; // the deal came from the online application
  // F2-2b, F2-C2 (§6.3, §9.3): the 20%+ owners with no signed copy, in words (the package and the several-lenders dialog say it), and the
  // deal's contact and its company's other contacts, for each owner's line and Ask
  unsigned: string | null;
  people: { id: number; first_name: string | null; last_name: string | null; email: string | null; phone: string | null; custom: unknown }[];
  ownerAsks: { contact_id: number | null; approved_at: string | null }[]; // EN908 (M2): the owner_sign_ready approvals on the deal
  // F2-H fix round 1 (EN933): the deal's links whose token someone was handed (deal_links_handed_out), and when a person last approved the
  // application's email to the deal's contact (application_ready, not cancelled or stopped)
  handedOut: number[];
  applicationEmailed: string | null;
  advances: AdvanceRow[]; // F2-D (§7): the deal's current advances and loans, oldest first, for every member
};

// The funding deal page in look C (F1-6a, spec §17.1): the page loads the rows and builds the parts both layouts share; this reads the
// route's records (facts.ts), the route (phases.ts) and the headline (headline.ts) from them and lays out the header, the headline card,
// the six phases, the file so far and More (fix round 1, review m10). Money and dates in one style: "$58,800", "Nov 7, 2026" (EN654 (h)).
export function FundingDealView(p: {
  clientId: number;
  dealId: number;
  timeZone: string;
  clientName: string;
  deal: { name: string; status: string; createdAt: string; pipelineId: number; contactId: number | null; companyId: number | null }; // F2-H: companyId, where owners are added
  contact: Contact | null;
  company: string | null;
  business: string; // the company, else the contact, else the deal's name (the facts line and the packages)
  pipeline: { key: string; name: string };
  stage: { key: string; name: string; kind: string } | null;
  stageOrder: { id: number; name: string; key: string; kind: string }[]; // F2-J: with ids and names, for the move to Closing
  inStage: number;
  next: { id: number; name: string; key: string; kind: string } | null;
  custom: Record<string, unknown>;
  fields: Field[];
  links: { id: number; contact_id: number; created_at: string; issued_at: string | null; state: string; document_requests: LinkRequest[] }[];
  grants: (GrantRow & { captured_at: string })[] | null; // null: no vault (never on a funding deal)
  hub: boolean;
  copyLink: "demo" | "no_hub" | null; // EN938: why no client email can go here (src/lib/funding/copy-link.ts), so the asks show a link to copy
  lenders: LenderForMatch[]; // the client's lenders with their criteria rows (the page's loadDealLenders)
  submissions: LoadedSubmission[]; // newest first
  funding: FundingExtra | null;
  submissionRows: SubmissionRow[]; // the same, as the submissions panel shows them
  match: { rows: MatchRow[]; next: string[] | null; product: string | null; card: boolean } | null; // null without the lender hub
  submissionProps: { business: string; answers: PackageAnswer[]; canOpen: boolean; disclosures: Disclosure[]; names: MessageNames };
  mark: "form" | "waiting" | "hidden";
  fee: FeeFigures | null; // F2-A: the fee line, for a money-grant holder only (G8)
  checklistReady: boolean | null;
  sms: { consent: { status: string; captured_at: string } | null; dnd: boolean };
  history: { rows: Activity[]; capped: boolean; words: Parameters<typeof FileSoFar>[0]["words"] };
  call: ReactNode; // the header's Call button, when the contact has a phone
  referredBy: ReactNode;
  panels: { funded: HeaderPanel; move: HeaderPanel; edit: HeaderPanel };
  parts: { owner: ReactNode; signing: ReactNode; linkPanel: ReactNode; vaultPanel: ReactNode; readiness: ReactNode; money: ReactNode };
  more: { details: ReactNode; fields: ReactNode; invoices: ReactNode; tasks: ReactNode; appointments: ReactNode; history: ReactNode };
  now: Date;
  growth: { blockedBy: string[] | null; owner: string; demo: boolean; creditDeal: number | null; recheckDays: string[] }; // the growth card's data (F2-G, M4)
  watch: WatchRow | null; // F2-E: a lost deal's 120-day watch (the open one, else the newest); null: none
  closedByClient: boolean; // F2-E (§8.4): the client closed the file (Close my file) since it last closed
  renewal: (DealRenewal & { marketing: boolean }) | null; // F2-F: a funded or renewal deal's read, with the contact's email marketing consent
}) {
  const { clientId, contact, custom, timeZone } = p;
  const first = contact?.first_name?.trim() ?? "";
  const who = first || "the client";
  const title = p.company ?? p.deal.name; // the business is the page's heading (§17.7); a deal with no company keeps its own name there
  const fieldOf = (key: string) => p.fields.find((d) => d.key === key);
  // one style for money and dates on this page (EN654 (h)): "$60,000", "Nov 7, 2026"
  const words = (key: string): string => {
    const def = fieldOf(key);
    const value = custom[key];
    if (!def) return "";
    if (def.type === "money" && Number.isSafeInteger(value)) return money(value as number);
    if (def.type === "date" && typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return dayWords(value);
    return formatCustomValue(def.type, value);
  };
  const shown = (keys: readonly string[]): [string, string][] =>
    keys.flatMap((key) => {
      const text = words(key);
      return text ? [[askLabel(key, fieldOf(key)!.label, p.pipeline.key), text] as [string, string]] : [];
    });
  const numberKeys = REVIEW_NUMBERS.filter((key) => fieldOf(key));
  const fromStage = p.stage ? fileStagePhase(p.pipeline.key, p.stage.key, p.stage.kind, p.stageOrder) : null;
  const joined = p.match?.rows.filter((m) => m.canSubmit) ?? [];
  const lenderName = (id: number) => p.lenders.find((l) => l.id === id)?.name ?? "A lender";

  const x = p.funding;
  // F1-6b (§14.3): what the file needs, as the portal reads it: the product's items, each live lender's required items and every open stip.
  // Fix round 1 (EN729, I2): from every link of the deal, a request still waiting only on an open link (bandRequests). Task F1-10 (C463):
  // what the deal's vault holds (a statement or ID staff stored, numbers typed into the vault) counts as given, as on the portal and at send.
  // F2-C2: an owner's own link (another contact's, asking their signature) is theirs: its requests are never the file's items
  const fileLinks = p.links.filter((l) => l.contact_id === p.deal.contactId || !l.document_requests.some((q) => q.kind === "application"));
  // F2-H fix round 1 (EN933, 1): the applicant's link made at the save (a token nobody holds) asks nothing yet: its items are not asked until
  // Send the application or Copy link hands a token out; on a business file their cards point at Apply
  const unsent = unsentApplicantLinks(fileLinks, p.deal.contactId, x?.handedOut ?? []);
  const sentLinks = fileLinks.filter((l) => !unsent.includes(l));
  const viaApply = p.pipeline.key === "business_funding" ? unsent.flatMap((l) => l.document_requests.flatMap((q) => (q.item_key ? [q.item_key] : []))) : undefined;
  const owners = ownerRows(x?.people ?? [], x?.applications ?? [], p.links, p.deal.contactId, x?.ownerAsks ?? []);
  // F2-J fix round 1 (EN944, 1): an owner's own link asks for their own photo ID, so its owner_id requests are the file's too, named by whose
  // link they sit on (never the applicant's to upload); F2-K (C585 (1)): only once that link was handed out
  const ownerIds = ownerIdRequests(p.links.filter((l) => !fileLinks.includes(l)), owners, x?.handedOut ?? []);
  const asked = [...bandRequests(sentLinks), ...ownerIds];
  const unsignedOthers = owners.filter((o) => !o.applicant && o.signedAt === null);
  const wanted = missingItems({
    product: typeof custom.product === "string" ? custom.product : null,
    submissions: p.submissions.map((s) => ({
      id: s.id,
      lender: s.lender,
      status: s.status,
      requiredItems: (p.lenders.find((l) => l.id === s.lender_id)?.criteria ?? []).filter((c) => c.product === s.product).flatMap((c) => c.required_items),
    })),
    stips: (x?.stips ?? []).map((t) => ({ id: t.id, submissionId: t.submission_id, itemKey: t.item_key, title: t.title, phase: t.phase === "funding" ? "funding" : "underwriting", dueOn: t.due_on, status: t.status })),
    requests: asked,
    // F2-B: the fee agreement in force (on this deal or another) counts as given, as an item the vault holds does
    held: [...(x?.held ?? []), ...(x?.agreementSignedAt ? ["fee_agreement"] : [])],
    business: p.pipeline.key === "business_funding",
    owners: p.pipeline.key === "business_funding" ? unsignedOthers.map((o) => ({ asked: o.askedAt !== null })) : [], // F2-C2
  });
  // fix round 2 (EN747, N1, N3): a condition of an ended submission is never asked, and the email leaves it out
  const ended = new Set(p.submissions.filter((s) => submissionEnded(s, p.submissions)).map((s) => s.id));
  const bandStips = (x?.stips ?? [])
    .filter((t) => t.status !== "cleared")
    .map((t) => ({ id: t.id, itemKey: t.item_key, status: t.status, title: t.title, ended: ended.has(t.submission_id), lender: p.submissions.find((s) => s.id === t.submission_id)?.lender }));
  const band = missingBand({
    first,
    missing: wanted.missing,
    requests: asked,
    stips: bandStips,
    timeZone,
    canAsk: p.hub && p.deal.contactId !== null && p.deal.status === "open",
    canAskAgreement: p.deal.contactId !== null && p.deal.status === "open", // EN901 (M7)
    owners, // F2-C2: Ask Luis is any member's too
    viaApply,
  });
  // the application's one record (C433): the signing request the deal's contact signed; a staff-emailed one a later signature left live (C428)
  const applications = x?.applications ?? [];
  const signedAt = applicationSignedAt(applications, p.deal.contactId);
  const live = leftLive(applications);
  const waitingSign = applications.filter((r) => r.sent_by !== null && ["sent", "viewed", "partly_signed"].includes(r.status) && !live.includes(r)).at(-1);
  // F2-H fix round 1 (EN933, 2): the application's email, when it is newer than the e-sign request still waiting
  const emailedAt =
    !signedAt && x?.applicationEmailed && (!waitingSign || Date.parse(x.applicationEmailed) > Date.parse(waitingSign.sent_at ?? waitingSign.created_at)) ? x.applicationEmailed : null;
  // the reader (vault grant only): the numbers worked out on this load, the files and their reads, the flags, the database time loaded (C455)
  const reader = x?.reader && x.canVault && (x.documents.length > 0 || x.reader.reads.length > 0) ? x.reader : null;
  const proposal = reader ? proposeFigures(reader.periods, { statedMonthlyCents: Number.isSafeInteger(custom.monthly_revenue_stated) ? (custom.monthly_revenue_stated as number) : null }) : null;
  const reviewed = reader && proposal ? review({ proposal, periods: reader.periods, confirmations: reader.confirmations, reads: reader.reads, emails: x!.emails, first, timeZone }) : null;
  const files = reader ? statementFiles(x!.documents, reader.reads, timeZone) : [];
  const flags = reader && proposal ? reviewFlags(proposal, reader.flags, reader.reads, new Map(x!.documents.map((d) => [d.id, d.name]))) : [];
  const proposed = (reader?.periods.length ?? 0) > 0;
  // F2-D (§7.2, §7.4): the current advances card in Review, whether the statements were read or typed; the statements' payees not on it
  // yet (vault-grant holders only, as the reader's rows); an offer pays off an open one, or the one it already names
  const advanceRows = x?.advances ?? [];
  const named = new Set((x?.stated ?? []).map((o) => o.payoff_advance_id));
  const payable = advanceRows.filter((r) => r.status === "open" || named.has(r.id));
  // EN918 (I2): Remove on a row a person added that no offer pays off, as the database's delete policy allows; who added it stays here
  const removable = advanceRows.filter((r) => r.created_by != null && r.source !== "funded_here" && !named.has(r.id)).map((r) => r.id);
  const advancesCard = x ? (
    <AdvancesCard
      opportunityId={p.dealId}
      first={first}
      today={localDate(p.now, timeZone)}
      rows={advanceRows.map((r) => ({ ...r, created_by: undefined }))}
      removable={removable}
      paidBy={Object.fromEntries(p.submissions.flatMap((s) => s.offers.map((o) => [o.id, s.lender])))}
      suggestions={proposal ? advanceSuggestions(proposal.open_positions, advanceRows.map((r) => r.lender_name)) : []}
    />
  ) : null;
  const statements = reviewed
    ? {
        unread: files.filter((file) => file.state === "unread").length,
        toCheck: proposed ? reviewed.toCheck : 0,
        toType: proposed ? reviewed.toType : 0,
        confirmed: reviewed.confirmed,
        proposed,
        flags: flagsToLook(proposal!, reader!.flags, reader!.reads, reader!.confirmations, reader!.periods), // the ones nobody has looked at (concern 4, N4)
      }
    : null;

  const { records, needs, proved, facts: f } = routeFacts({
    stage: { name: p.stage?.name ?? "No stage", kind: p.stage?.kind ?? "open" },
    dealStatus: p.deal.status,
    timeZone,
    first,
    hasContact: p.deal.contactId !== null,
    business: p.business,
    phone: contact?.phone ? formatPhone(contact.phone) : null,
    hasEmail: !!contact?.email && p.deal.contactId !== null,
    custom,
    grants: (p.grants ?? []).map((g) => ({ kind: g.kind, label: AUTH_KIND_LABELS[g.kind] ?? g.kind, captured_at: g.captured_at, inForce: g.inForce })),
    requests: sentLinks.filter((l) => l.state !== "off").flatMap((l) => l.document_requests),
    numbers: p.pipeline.key === "business_funding" && numberKeys.length > 0 ? { typed: numberKeys.filter((key) => words(key) !== "").length, total: numberKeys.length } : null,
    checklistReady: p.checklistReady,
    hub: p.hub,
    application: { signedAt },
    // F2-B: the fee agreement is signed with the application, not a document; F2-C2: so is each owner's own copy (never a gate)
    // EN944 (1): an item only the other owners give now is theirs to upload, by name
    wanted: wanted.items
      .filter((w) => w.key !== "fee_agreement" && w.key !== "owner_sign")
      .map((w) => ({ ...w, by: idsOfOthers(w, asked, owners).join(" and ") || undefined })),
    statements,
    lenders: joined.map((m) => ({ name: m.name, fits: m.result.kind === "fits", declined: m.declined, open: m.openStatus !== null })),
    submissions: p.submissions,
    mark: p.mark,
    fee: p.fee,
    smsConsent: p.sms.consent,
    smsDnd: p.sms.dnd,
  });
  // F2-M (EN956 2): only an open, unfunded file's sixth phase reads Closing; a funded file's reads Funded, and a lost file's too, as a stop
  // it did not reach (phaseName)
  const sixthFunded = records.markedFunded || records.lost;
  // F2-G (spec §11): the growth card, on a lost or funded business funding file with the lender hub, from the rows the page loaded. Fix
  // round 1 (EN887, I2): the months in business from the day the business started when the deal has it, so an old file's date does not drift
  const today = localDate(p.now, timeZone);
  const { open: openIds, declined: declinedIds } = submissionLenderIds(p.submissions);
  const started = typeof custom.business_started_on === "string" && /^\d{4}-\d{2}-\d{2}$/.test(custom.business_started_on) ? custom.business_started_on : null;
  const growthFacts = { ...dealFacts(custom, openIds, declinedIds), ...(started && { months_in_business: monthsInBusiness(started.slice(0, 7), new Date(today)) }) };
  const growthResult =
    p.pipeline.key === "business_funding" && (p.deal.status === "lost" || p.deal.status === "won") && p.match ? growthSteps(growthFacts, p.lenders, today) : null;
  // F2-E (§8.4) and C570: a lost file's headline names its watch and the growth card's next step ("email" when the card offers the email)
  const emailable = !!contact?.email?.trim() && p.deal.contactId !== null && !p.growth.demo;
  const lost: HeadlineFacts["lost"] =
    p.deal.status === "lost"
      ? {
          byClient: p.closedByClient,
          watch: p.watch,
          today,
          growth:
            growthResult === null ? null : (growthResult.steps.length > 0 || businessCreditLine(p.growth.blockedBy ?? []) !== null) && emailable ? "email" : "see",
        }
      : undefined;
  // F2-F (§10.2, §10.4): a funded file's Paid down block and its next step (the headline says it once no fee step waits); a renewal deal's
  // first sentence names the funding it renews
  const renewalLender = p.submissions.find((s) => s.status === "funded")?.lender ?? "the lender";
  const checkOn = typeof custom.renewal_check_on === "string" && /^\d{4}-\d{2}-\d{2}$/.test(custom.renewal_check_on) ? custom.renewal_check_on : null;
  const emailState: EmailState =
    p.deal.contactId === null || !contact ? "no_contact" : p.growth.demo ? "demo" : !contact.email?.trim() ? "no_address" : p.renewal?.marketing ? "ok" : "no_consent";
  const funded = p.deal.status === "won" && p.renewal !== null;
  const step = funded
    ? renewalStep({
        paid: p.renewal!.paid, due: p.renewal!.due, renewal: p.renewal!.renewal, checkOn, first, lender: renewalLender, business: p.pipeline.key === "business_funding",
        hub: p.hub, email: emailState, today,
      })
    : null;
  const of = p.renewal?.of ?? null;
  const current = dealPhase(records, fromStage);
  const hf = {
    ...f,
    phase: current,
    status: clientPhase(records, fromStage).status,
    lost,
    renewal: step && renewalHeadline(step, who, contact?.phone && p.deal.contactId ? formatPhone(contact.phone) : null),
    renewalOf: of ? { fundedOn: of.funded_on, lender: of.lender } : null,
    emailedOn: emailedAt ? localDate(new Date(emailedAt), timeZone) : null, // F2-H fix round 1 (EN933, 2)
    copyLink: p.copyLink !== null,
  };
  const stops = routeStops(current, needs, proved);
  const lines = phaseLines(hf);
  const top = headline(hf);
  // W-1 (c): while the headline's step is Send the application (a new file), its button is the one primary; the band's asks and the Apply
  // phase's Send are secondary
  const quiet = top.actions[0]?.key === "application";
  const consent = consentLine({ first, hasContact: f.hasContact, textsSince: f.textsSince });
  const waiting = waitingApprovals(x?.waiting ?? [], timeZone);
  // the header's button says how a status update goes: by text only with the contact's text consent (EN654 (d), §17.1 item 1)
  const statusUpdate = f.textsSince ? "Send a status update" : "Email a status update";

  const docs = f.documents;
  const most = mostCash(hf);
  const inHand = f.offers.some((o) => o.published && !o.offLink && o.choice !== "declined");
  const firstShown = p.submissions.flatMap((s) => (OFF_LINK_STATUSES.includes(s.status) ? [] : s.offers.flatMap((o) => (o.published_at ? [o.published_at] : [])))).sort()[0];
  const avgDeposits = words("avg_monthly_deposits");
  const fundedAmount = Number.isSafeInteger(custom.funded_amount) ? money(custom.funded_amount as number) : "";
  const fundedFacts = shown(["expected_funding_on", "funded_on", "funded_amount", "net_disbursed", "renewal_check_on"]);
  const askFacts = shown(ASK_FIELDS);
  // F1-6b (§17.1 phase 5): per offer, the agreed fee and the commission estimate, for money-grant holders only (absent for anyone else)
  const terms = x?.money ? feeTerms(x.feeScope) : null;
  const ruleFor = (lenderId: number, product: string) => {
    const rules = (x?.rules ?? []).filter((r) => r.lender_id === lenderId && (r.product === product || r.product === null));
    return rules.find((r) => r.product === product) ?? rules[0] ?? null;
  };
  const moneyRows: Record<number, CardRow[]> | null = x?.money
    ? Object.fromEntries(
        p.submissions.flatMap((s) =>
          s.offers.map((o) => [
            o.id,
            [
              feeRow(terms, { amount_cents: o.amount_cents ?? null, net_disbursed_cents: o.net_disbursed_cents }, noFeeFor({ product: s.product, custom, lenderBarsFee: x.barsFee?.[s.lender_id] ?? null })),
              commissionRow(ruleFor(s.lender_id, s.product), o.amount_cents ?? null),
            ],
          ]),
        ),
      )
    : null;
  const comparison = comparisonLine(
    p.submissions
      .filter((s) => !OFF_LINK_STATUSES.includes(s.status))
      .flatMap((s) =>
        s.offers
          .filter((o) => o.published_at !== null && o.client_choice !== "declined")
          .map((o) => ({ lender: s.lender, netCents: netIfAddsUp(o), costPerDollar: costPerDollar(o)?.value ?? null })),
      ),
  );
  // §14.2: the conditions to fund, the open funding-phase stips of the client's pick
  const chosenSubmission = p.submissions.find(
    (s) => s.status === "accepted" || s.status === "funded" || (!OFF_LINK_STATUSES.includes(s.status) && s.offers.some((o) => o.client_choice === "accepted")), // EN935 (1)
  );
  const conditions = (chosenSubmission?.stips ?? []).filter((t) => t.phase === "funding" && t.status !== "cleared");
  const applicationWords = signedAt
    ? signedLine(cap(who), signedAt, p.pipeline.key === "business_funding" ? (x?.agreementSignedAt ?? null) : null, timeZone)
    : emailedAt
      ? `Emailed ${dayIn(emailedAt, timeZone)}, waiting for ${who}.`
      : waitingSign
        ? `Sent ${dayIn(waitingSign.sent_at ?? waitingSign.created_at, timeZone)}, waiting for ${who} to sign.`
        : "Not sent to sign yet.";
  const canSend = p.deal.status === "open" && p.deal.contactId !== null;
  // F2-C2: any member asks an owner on an open business funding file; a share under 20% is printed on the application only
  const askOwners = canSend && p.pipeline.key === "business_funding";
  // F2-H (Must fix 1): the applicant's link on a business funding file not signed yet: Send the application, or Copy link where no client
  // email can go (EN938: a typed demo, a demo agency's client, or EN904 no lender hub), as Ask Dana
  const copyLink = p.copyLink !== null;
  const askApply = askOwners && !signedAt;
  const to = contact && p.deal.contactId !== null && contact.email?.trim() ? `${contactName(contact)} · ${contact.email}` : null;
  const listedOnly = (x?.people ?? []).some((k) => {
    const share = isRecord(k.custom) ? k.custom.ownership_percent : null;
    return k.id !== p.deal.contactId && Number.isInteger(share) && (share as number) < 20;
  });

  const cards: CardSubmission[] = p.submissionRows
    .filter((r) => r.sent !== null)
    .map((r) => ({ id: r.id, lender: r.lender, product: r.product, open: !CLOSED_STATUSES.includes(r.status), offLink: OFF_LINK_STATUSES.includes(r.status), offers: r.offers }));
  // each lender's newest submission for its row's chip; the conditions still open with it
  const answers: Record<number, LenderAnswer> = Object.fromEntries(
    p.submissions
      .toReversed() // newest last, so the newest submission of a lender is the one kept
      .map((s) => [
        s.lender_id,
        { status: s.status, channel: s.channel, clock: clocks(s, p.now)[0] ?? null, decline: declineWords(s.decline_code), openStips: CLOSED_STATUSES.includes(s.status) ? 0 : s.stips.filter((t) => t.status !== "cleared").length },
      ]),
  );
  // each joined lender's submissions fold into its row; the others' follow the list (EN654 (f)). `press`: the conditions Missing's press
  // asks, so a list points to it only when it is there (EN747, N4)
  const press = band?.askAll?.stips.flatMap((s) => s.ids) ?? [];
  const joinedIds = new Set(joined.map((m) => m.lenderId));
  const rowsOf = (keep: (lenderId: number) => boolean) => p.submissionRows.filter((_, i) => keep(p.submissions[i]!.lender_id));
  const perLender: Record<number, LenderSubmissions> = Object.fromEntries(
    [...joinedIds].flatMap((lenderId) => {
      const rows = rowsOf((id) => id === lenderId);
      // F2-J (ruling EN941, 3): Record an offer on the lender's row, one click away, on its newest sent submission still taking answers
      const taking = rows.find((r) => r.sent !== null && !CLOSED_STATUSES.includes(r.status));
      return rows.length === 0
        ? []
        : [[lenderId, {
            packaged: rows.some((r) => r.status === "packaged"),
            node: <SubmissionsPanel {...p.submissionProps} rows={rows} offers={false} label={`Submissions: ${lenderName(lenderId)}`} press={press} />,
            offer: taking ? <OfferForm submissionId={taking.id} offer={null} advances={payable} /> : null,
          }]];
    }),
  );
  const otherRows = rowsOf((id) => !joinedIds.has(id));
  // F2-J (3): a lender no longer in the list records its offer under its submissions, on its newest one still taking answers
  const otherTaking = [...new Map(otherRows.toReversed().filter((r) => r.sent !== null && !CLOSED_STATUSES.includes(r.status)).map((r) => [r.lender, r])).values()];

  const phases: Record<Phase, PhaseView> = {
    apply: {
      title: "Apply",
      status: f.signedOn ? <Status tone="ok" icon={<CircleCheck aria-hidden="true" />}>{lines.apply.stop}</Status> : <Status tone="mute">{lines.apply.stop}</Status>,
      content: (
        <div className="grid grid-cols-2 gap-4 max-lg:grid-cols-1">
          <Panel id="the-ask" title="The ask">
            {askFacts.length > 0 ? <Details wide items={askFacts} /> : <p className="meta">No answers on this deal yet. Add them with Edit deal.</p>}
          </Panel>
          <Panel id="people" title="The people">
            <Details
              items={[
                ["Contact", contact && p.deal.contactId ? <AppLink href={`/clients/${clientId}/contacts/${p.deal.contactId}`}>{contactName(contact)}</AppLink> : "No contact"],
                ["Phone", contact?.phone ? formatPhone(contact.phone) : ""],
                ["Email", contact?.email ?? ""],
              ]}
            />
            <div className="border-t pt-3">{p.parts.owner}</div>
            <p className="meta">{consent}</p>
          </Panel>
          <Panel id="signed" title="What was signed">
            {p.grants ? <AuthorizationsGiven grants={p.grants} /> : <p className="meta">None yet.</p>}
          </Panel>
          <Panel id="application" title="The application">
            <p className="text-sm">{applicationWords}</p>
            {live.map((r) => (
              <div key={r.id} className="flex flex-col gap-2 rounded-md border border-warning/50 bg-warning-soft/40 px-3 py-2.5 text-sm">
                <p>
                  {`An application emailed on ${dayIn(r.sent_at ?? r.created_at, timeZone)} still waits for a signature and reminds ${who} every 3 days, though ${who} signed other answers on ${signedAt ? dayIn(signedAt, timeZone) : "a later day"}. Void it so no reminder goes.`}
                </p>
                {p.funding?.admin || r.sent_by === p.funding?.userId ? (
                  <VoidButton clientId={clientId} requestId={r.id} />
                ) : (
                  <p className="meta">
                    Its sender, an owner or an admin can void it on{" "}
                    <AppLink href={`/clients/${clientId}/documents/${r.id}`}>its page</AppLink>.
                  </p>
                )}
              </div>
            ))}
            {/* F2-B (§16, N6), F2-H: the applicant's own link, sent in the Send dialog or opened by copying it */}
            {askApply &&
              (copyLink ? (
                <ApplicantLinkCopy opportunityId={p.dealId} first={first} business={p.clientName} demo={p.copyLink === "demo"} />
              ) : to ? (
                <ApplicationSend opportunityId={p.dealId} first={first} to={to} business={p.clientName} footer={x?.footer ?? null} again={emailedAt !== null} quiet={quiet} />
              ) : (
                <p className="text-sm">
                  {`Add ${first ? `${first}'s` : "the client's"} email to send the application. `}
                  <AppLink href={`/clients/${clientId}/contacts/${p.deal.contactId}`}>Edit contact</AppLink>
                </p>
              ))}
            {canSend && !askApply && (
              <a href="#panel-application" className="self-start text-sm underline underline-offset-4 hover:no-underline">
                {signedAt ? "Sign again" : "Send the application to sign"}
              </a>
            )}
          </Panel>
          {(owners.length > 0 || askOwners) && (
            // F2-C2 (§6.3, §6.4): each owner with 20% or more and where their signature stands, one button each; never a gate. F2-H (Should
            // fix 2): Add an owner, for a file taken by phone
            <Panel id="owners" title="Owners who sign">
              <p className="meta">Each owner with 20% or more signs their own copy. Some lenders ask for every owner&rsquo;s signature.</p>
              <ul aria-label="Owners who sign" className="flex flex-col empty:hidden">
                {owners.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t py-2.5 first:border-t-0">
                    <span className="min-w-0 text-sm break-words">{ownerLine(o, timeZone)}</span>
                    {!o.applicant && o.signedAt === null && askOwners &&
                      (o.email ? (
                        <OwnerAsk opportunityId={p.dealId} owner={o} business={p.clientName} footer={x?.footer ?? null} copyLink={copyLink} quiet />
                      ) : (
                        <AppLink href={`/clients/${clientId}/contacts/${o.id}`} className="inline-flex items-center text-sm max-md:min-h-11">
                          Edit contact
                        </AppLink>
                      ))}
                  </li>
                ))}
              </ul>
              {listedOnly && <p className="meta">Owners with less than 20% are listed only.</p>}
              {askOwners &&
                (p.deal.companyId !== null ? (
                  <AddOwner clientId={clientId} companyId={p.deal.companyId} />
                ) : (
                  <p className="meta">Set the deal&rsquo;s company with Edit deal to add its owners.</p>
                ))}
            </Panel>
          )}
          <Panel id="signing" title="Documents for signature">
            {p.parts.signing}
          </Panel>
        </div>
      ),
    },
    documents: {
      title: "Documents",
      status: (
        <>
          <Status tone={docs.received > 0 ? "warn" : proved.documents ? "ok" : "mute"}>{lines.documents.stop}</Status>
          {docs.received > 0 && <span className="meta">{`${docs.received} to check`}</span>}
        </>
      ),
      content: (
        <div className="flex flex-col gap-4">
          <div className="card p-5 max-md:p-4">{p.parts.linkPanel}</div>
          <Panel id="files" title="Files on this deal">
            {p.parts.vaultPanel}
          </Panel>
        </div>
      ),
    },
    review: reviewed
      ? {
          title: "What the statements say",
          status: (
            <>
              {/* "Review · 2 to check · 4 of 6 confirmed" (§17.1 phase 3) */}
              <Status tone={proved.review ? "ok" : "warn"}>{statements?.proposed ? reviewed.status : lines.review.stop}</Status>
            </>
          ),
          figure: statements?.proposed && reviewed.figure ? <Figure value={reviewed.figure.value} words={reviewed.figure.words} /> : undefined,
          content: (
            <div className="flex flex-col gap-4">
              {statements?.proposed && <p className="max-w-[62ch] text-base leading-[1.625rem] max-md:text-[0.9375rem] max-md:leading-6">{reviewed.sentence}</p>}
              <ReviewPanel
                opportunityId={p.dealId}
                files={files}
                cards={statements?.proposed ? reviewed.cards : []}
                flags={flags}
                seenAt={seenAt(reader!.reads)}
              />
              {advancesCard}
              <p className="meta">
                A number can also be typed by hand in{" "}
                <a href="#panel-edit" className="text-foreground underline underline-offset-4 hover:no-underline">
                  Edit deal
                </a>
                : it is saved as typed, not read.
              </p>
              {p.parts.readiness && (
                <Panel id="readiness" title={READINESS_WORDS.title} bare>
                  {p.parts.readiness}
                </Panel>
              )}
            </div>
          ),
        }
      : {
      title: f.numbers ? "What the statements say" : "Readiness review",
      status: f.numbers ? (
        <>
          <Status tone={proved.review ? "ok" : "warn"}>{lines.review.stop}</Status>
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
                  words("monthly_revenue_stated") ? ` ${cap(who)} stated ${words("monthly_revenue_stated")} a month.` : ""
                }`}
              </p>
              <ul aria-label="The statement numbers" className="grid grid-cols-3 gap-3 max-xl:grid-cols-2">
                {numberKeys.map((key) => {
                  const value = words(key);
                  return (
                    <li key={key} className={`flex flex-col gap-0.5 rounded-lg border px-4 py-3.5 shadow-xs ${value ? "bg-card" : "border-dashed bg-surface-2"}`}>
                      <span className="text-[0.8125rem] text-muted-foreground">{fieldOf(key)!.label}</span>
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
          {advancesCard}
          {p.parts.readiness ? (
            <Panel id="readiness" title={READINESS_WORDS.title} bare>
              {p.parts.readiness}
            </Panel>
          ) : (
            !f.numbers && <p className="meta">No checklist for this deal yet.</p>
          )}
        </div>
      ),
    },
    lenders: {
      title: "Who got the file",
      status: (
        <>
          <Status tone={proved.lenders ? "ok" : "mute"} icon={proved.lenders ? <CircleCheck aria-hidden="true" /> : undefined}>
            {f.sent.names.length > 0 ? `Sent to ${f.sent.names.length}` : "Not sent yet"}
          </Status>
          {f.sent.firstOn && <span className="meta">{`First sent ${dayWords(f.sent.firstOn)}`}</span>}
        </>
      ),
      figure: joined.length > 0 ? <Figure value={`${joined.filter((m) => m.result.kind === "fits").length} of ${joined.length}`} words="lenders you work with fit this file" /> : undefined,
      content: p.match ? (
        <LenderMatchPanel
          opportunityId={p.dealId}
          product={p.match.product}
          card={p.match.card}
          rows={p.match.rows}
          next={p.match.next}
          answers={answers}
          programsHref={`/clients/${clientId}/funding/programs`}
          submissions={perLender}
          // keyed: React's dev check took this server-made panel for an unkeyed list child in LenderMatchPanel (F1-6b concern 8, EN729)
          otherSubmissions={
            otherRows.length > 0 ? (
              <>
                <SubmissionsPanel key="other" {...p.submissionProps} rows={otherRows} offers={false} label="Other submissions" press={press} />
                {otherTaking.map((r) => (
                  <Collapsible key={r.id} flat title={OFFER_WORDS.addOffer} label={`${OFFER_WORDS.addOffer}: ${r.lender}`}>
                    <OfferForm submissionId={r.id} offer={null} advances={payable} />
                  </Collapsible>
                ))}
              </>
            ) : null
          }
          unsigned={x?.unsigned ?? null} // F2-C2 (§9.3): the several-lenders dialog names them too
          // F2-H (Must fix 2): who the package's "Ask Dana to allow these lenders" asks, and how
          ask={p.deal.contactId !== null ? { first, to, business: p.clientName, footer: x?.footer ?? null, copyLink } : null}
        />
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
          ) : inHand ? (
            <Status tone="brass" icon={<Hourglass aria-hidden="true" />}>{`${cap(who)} is choosing`}</Status>
          ) : f.offers.some((o) => !o.published && !o.offLink) ? (
            <Status tone="warn" icon={<Hourglass aria-hidden="true" />}>Not on the link yet</Status>
          ) : (
            <Status tone="mute">None yet</Status>
          )}
          <span className="meta">
            {[...(firstShown ? [`on ${who}'s link since ${dayWords(localDate(new Date(firstShown), timeZone))}`] : []), "as each lender states its figures"].join(" · ")}
          </span>
        </>
      ),
      figure: most ? <Figure value={money(most.netCents)} words={`most cash to ${who}, from ${most.lender}`} /> : undefined,
      content: p.match ? (
        <OfferCards submissions={cards} disclosures={p.submissionProps.disclosures} names={p.submissionProps.names} first={first} money={moneyRows} comparison={comparison} advances={payable} />
      ) : (
        <p className="meta">Offers are recorded from a lender&rsquo;s answer, with the lender hub.</p>
      ),
    },
    funded: {
      title: phaseName("funded", sixthFunded), // C587, F2-M: Closing until Mark funded or the file is lost
      status: f.fundedOn ? (
        <Status tone="ok" icon={<CircleCheck aria-hidden="true" />}>{lines.funded.stop}</Status>
      ) : p.watch && fundedWith(p.watch) ? (
        // EN921 (M2): the client funded with a watched lender; the watch made the fee line
        <Status tone="ok" icon={<CircleCheck aria-hidden="true" />}>{fundedWith(p.watch)}</Status>
      ) : p.mark === "form" ? (
        <Status tone="brass">Ready to mark funded</Status>
      ) : (
        <Status tone="mute">Not funded yet</Status>
      ),
      figure: fundedAmount ? <Figure value={fundedAmount} words="funded, as the lender confirmed it" /> : undefined,
      content: (
        <div className="flex flex-col gap-4">
          {conditions.length > 0 && (
            <Panel id="conditions" title="Conditions to fund">
              <ul aria-label="Conditions to fund" className="flex flex-col">
                {conditions.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t py-2 text-sm first:border-t-0">
                    <span className="flex min-w-0 items-center gap-2 font-medium break-words">
                      <ClipboardCheck aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                      {staffTitle(t.title)}
                    </span>
                    <span className="meta">{[STIP_STATUS_WORDS[t.status as keyof typeof STIP_STATUS_WORDS] ?? t.status, ...(t.due_on ? [`due ${dayWords(t.due_on)}`] : [])].join(" · ")}</span>
                  </li>
                ))}
              </ul>
              <p className="meta">
                {`The lender funds once these are cleared. Ask ${who} for them in `}
                <a href="#missing" className="text-foreground underline underline-offset-4 hover:no-underline">
                  Missing
                </a>
                .
              </p>
            </Panel>
          )}
          {p.mark === "form" && (
            <div className="card flex flex-wrap items-center justify-between gap-3 p-5 max-md:p-4">
              <p className="max-w-[62ch] text-sm">{MONEY_WORDS.markHint}</p>
              <a href="#panel-funded" className={buttonVariants({ className: "max-md:h-11 max-md:w-full" })}>
                <Banknote aria-hidden="true" />
                {MONEY_WORDS.markFunded}
              </a>
            </div>
          )}
          {p.mark === "waiting" && <p className="text-sm">{MONEY_WORDS.waitAccepted}</p>}
          {fundedFacts.length > 0 && (
            <Panel id="funding" title="Funding">
              <Details items={fundedFacts} />
            </Panel>
          )}
          {step && (
            <Panel id="renewal" title={RENEWAL_WORDS.title}>
              <RenewalBlock
                clientId={clientId}
                opportunityId={p.dealId}
                advanceId={p.hub && p.renewal!.paid && p.renewal!.paid.basis !== "paid_off" ? p.renewal!.paid.advance_id : null}
                paid={p.renewal!.paid}
                checkOn={checkOn}
                fundedOn={f.fundedOn}
                step={step}
                renewal={p.renewal!.renewal}
                hub={p.hub}
                lender={renewalLender}
                first={first}
                business={p.pipeline.key === "business_funding"}
                today={today}
                to={contact?.email?.trim() && p.deal.contactId ? { name: contactName(contact), email: contact.email.trim() } : null}
                clientName={p.clientName}
                footer={x?.footer ?? null}
              />
            </Panel>
          )}
          {p.parts.money && (
            <Panel id="money" title={MONEY_WORDS.section} bare>
              {p.parts.money}
            </Panel>
          )}
          {p.mark === "hidden" && fundedFacts.length === 0 && !p.parts.money && (
            <p className="meta">
              {`Mark funded opens at ${p.pipeline.key === "personal_funding" ? "Decisions In" : "Closing"}${f.chosen === null ? `, once ${who} has picked an offer` : ""}.`}
            </p>
          )}
        </div>
      ),
    },
  };

  const growth = growthResult && (
    <GrowthCard
      ids={{ client: clientId, contact: p.deal.contactId, opportunity: p.dealId }}
      business={p.business}
      funded={p.deal.status === "won"}
      result={growthResult}
      noProduct={growthFacts.product === null}
      today={today}
      timeZone={timeZone}
      to={contact && p.deal.contactId ? { first, name: contactName(contact), email: contact.email?.trim() || null } : null}
      footer={x?.footer ?? null}
      {...p.growth}
    />
  );

  const metaLine = [
    p.pipeline.name,
    ...(p.deal.name !== title ? [p.deal.name] : []),
    ...[custom.state, custom.industry].filter((v): v is string => typeof v === "string" && v.trim() !== ""),
    ...(contact && p.deal.contactId && p.funding?.owner ? [`${contactName(contact)}, owner`] : []),
    `opened ${dayIn(p.deal.createdAt, timeZone)}${p.funding?.online ? " from the online application" : ""}`,
  ].join(" · ");
  // The header leads with the phase the route marks Now, the stage as its detail (fix round 1, EN860 I1: one source with the route). The
  // next stage in the same words: its name inside that phase, its own phase too when it is another ("Move to Documents · Docs Needed").
  const where = p.stage ? whereWords(current, fromStage, p.stage.name, records.markedFunded) : { phase: null, detail: "No stage" };
  const moveTo = moveTarget(top.actions[0]?.key, current, p.pipeline.key, p.stage?.key ?? null, p.stageOrder, p.next, records.accepted);
  const nextPhase = moveTo && fileStagePhase(p.pipeline.key, moveTo.key, moveTo.kind, p.stageOrder);
  const next = moveTo && { id: moveTo.id, name: nextPhase === current ? moveTo.name : stageWords(nextPhase, moveTo.name, sixthFunded) };
  return (
    <FundingDeal
      header={
        <RecordHeader
          back={{ href: `/clients/${clientId}/pipelines?pipeline=${p.deal.pipelineId}`, label: "Deals" }}
          title={title}
          meta={
            <span className="flex flex-col gap-1">
              {/* UI-1 (EN858): the line leads with the phase, the stage as its detail ("Apply · New Application, day 5"); the route below shows
                  the progress, so no stage bar sits under the header */}
              <span>
                {where.phase && <b className="font-semibold text-foreground">{where.phase}</b>}
                {`${where.phase && where.detail ? " · " : ""}${where.detail ?? ""}, day ${p.inStage + 1} · ${metaLine}`}
              </span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {contact && p.deal.contactId ? <AppLink href={`/clients/${clientId}/contacts/${p.deal.contactId}`}>{contactName(contact)}</AppLink> : <span>No contact</span>}
                {p.call}
              </span>
              {p.referredBy}
            </span>
          }
          extra={next && <MoveNextButton id={p.dealId} next={next} primary={false} phoneFull />}
          buttons={p.deal.contactId !== null ? ["status"] : []}
          phoneFull
          panels={[
            ...(p.deal.contactId !== null
              ? [{ key: "status", label: statusUpdate, title: statusUpdate, icon: <Mail aria-hidden="true" />, content: <StatusUpdateButton opportunityId={p.dealId} label="Send" /> }]
              : []),
            p.panels.funded,
            p.panels.move,
            p.panels.edit,
            ...(canSend
              ? [{ key: "application", label: "Send the application to sign", title: signedAt ? "Sign again" : "Send the application to sign", icon: <FileSignature aria-hidden="true" />, content: <SendApplication opportunityId={p.dealId} state={applicationWords} again={signedAt !== null} demo={p.growth.demo} /> }]
              : []),
            ...(waiting.length > 0 ? [{ key: "reminders", label: "Cancel reminders", title: "Cancel reminders", content: <CancelReminders waiting={waiting} /> }] : []),
            // F2-E (§8.4): the lost headline's Record what you found opens it (#panel-watch)
            ...(p.watch ? [{ key: "watch", label: WATCH_WORDS.record, title: WATCH_WORDS.dialog, content: <WatchPanel watch={p.watch} today={today} money={!!x?.money} /> }] : []),
          ]}
          menuLabel={`More actions for ${title}`}
          menu={[
            ...(p.mark === "form" ? [{ label: MONEY_WORDS.markFunded, panel: "funded" }] : []),
            { label: "Move to another stage", panel: "move" },
            { label: "Edit deal", panel: "edit" },
            ...(canSend ? [{ label: signedAt ? "Sign again" : "Send the application to sign", panel: "application" }] : []),
            ...(waiting.length > 0 ? [{ label: "Cancel reminders", panel: "reminders" }] : []),
            // EN921 (M5): a watch ended with nothing found still takes a money holder's fee; EN923 (N3): only with a lender left to name
            ...(p.watch && recordable(p.watch, !!x?.money) ? [{ label: WATCH_WORDS.record, panel: "watch" }] : []),
          ]}
        />
      }
      headline={top}
      move={next && <MoveNextButton id={p.dealId} next={next} pinned={false} className="h-11 w-full px-4 text-[0.9375rem]" />}
      hrefs={{
        call: contact?.phone ? `tel:${contact.phone}` : null,
        // Send a message on the contact's page, started on email (EN654 (c))
        email: contact?.email && p.deal.contactId ? `/clients/${clientId}/contacts/${p.deal.contactId}?channel=email#panel-message` : null,
        programs: `/clients/${clientId}/funding/programs`,
        renewal: p.renewal?.renewal ? `/clients/${clientId}/opportunities/${p.renewal.renewal.id}` : null, // F2-F fix round 1 (M7)
      }}
      missing={
        // while the deal is open: a funded or lost file asks nothing more (fix round 1, M6); a lost or funded business funding file shows
        // what would get it funded, or more, instead (F2-G)
        band && p.deal.status === "open" ? (
          <MissingBand
            heading={band.heading}
            cards={band.cards}
            askAll={band.askAll}
            requests={asked}
            stips={bandStips}
            to={contact && p.deal.contactId ? { first, name: contactName(contact), email: contact.email } : null}
            business={p.clientName}
            footer={x?.footer ?? null}
            ids={{ client: clientId, contact: p.deal.contactId, opportunity: p.dealId }}
            copyLink={copyLink} // EN904, EN938: no client email goes on a demo client or without the lender hub
            quiet={quiet}
          />
        ) : (
          growth
        )
      }
      current={current}
      funded={sixthFunded}
      stops={stops}
      lines={lines}
      phases={phases}
      fileSoFar={
        <FileSoFar
          activities={p.history.rows}
          all={p.history.rows.length === 0 ? null : p.history.rows.length === 1 || p.history.capped ? "The full history" : `All ${p.history.rows.length} entries`}
          timeZone={timeZone}
          words={p.history.words}
          consent={consent}
        />
      }
      more={
        <More>
          <div className="flex min-w-0 flex-col gap-6">
            {p.more.details}
            {p.more.fields}
            {p.more.invoices}
          </div>
          <div className="flex min-w-0 flex-col gap-6">
            {p.more.tasks}
            {p.more.appointments}
            {p.more.history}
          </div>
        </More>
      }
    />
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

