import { Banknote, CircleCheck, Hourglass, Mail } from "lucide-react";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { type Activity, Details } from "@/components/contact-sections";
import { routeFacts, type RouteSubmission } from "@/components/funding/deal/facts";
import { FileSoFar } from "@/components/funding/deal/file-so-far";
import { FundingDeal, type PhaseView } from "@/components/funding/deal/funding-deal";
import { Panel, Status } from "@/components/funding/deal/node";
import { type CardSubmission, OfferCards } from "@/components/funding/deal/offer-cards";
import { Figure, More } from "@/components/funding/deal/phase";
import { type LenderAnswer, LenderMatchPanel, type LenderSubmissions } from "@/components/funding/lender-match-panel";
import { AuthorizationsGiven, type GrantRow } from "@/components/funding/link-panel";
import type { Disclosure } from "@/components/funding/offer-form";
import { StatusUpdateButton } from "@/components/funding/status-update-button";
import type { MessageNames } from "@/components/funding/stips-list";
import { type SubmissionRow, SubmissionsPanel } from "@/components/funding/submissions-panel";
import { type HeaderPanel, RecordHeader } from "@/components/record-header";
import { MoveNextButton } from "@/components/move-next-button";
import { buttonVariants } from "@/components/ui/button";
import { contactName, formatCustomValue, formatPhone } from "@/lib/contacts/phone";
import { dayIn, dayWords } from "@/lib/format";
import { AUTH_KIND_LABELS } from "@/lib/funding/authorizations";
import { CLOSED_STATUSES } from "@/lib/funding/deal-facts";
import { cap, consentLine, headline, mostCash, money, phaseLines } from "@/lib/funding/headline";
import { MONEY_WORDS } from "@/lib/funding/money";
import { clocks, declineWords, OFF_LINK_STATUSES } from "@/lib/funding/offers";
import { clientPhase, dealPhase, fileStagePhase, type Phase, routeStops } from "@/lib/funding/phases";
import { READINESS_WORDS } from "@/lib/funding/readiness";
import type { MatchRow, PackageAnswer } from "@/lib/funding/submissions";
import { localDate } from "@/lib/time";

type Contact = { first_name: string | null; last_name: string | null; email: string | null; phone: string | null };
type Field = { key: string; label: string; type: string };
type LinkRequest = { kind: string; status: string; title: string | null };
type LoadedSubmission = RouteSubmission & { lender_id: number; channel: string; decline_code: string | null; decided_at: string | null; offer_at: string | null; funded_at: string | null };

// The funding deal page in look C (F1-6a, spec §17.1): the page loads the rows and builds the parts both layouts share; this reads the
// route's records (facts.ts), the route (phases.ts) and the headline (headline.ts) from them and lays out the header, the headline card,
// the six phases, the file so far and More (fix round 1, review m10). Money and dates in one style: "$58,800", "Nov 7, 2026" (EN654 (h)).
export function FundingDealView(p: {
  clientId: number;
  dealId: number;
  timeZone: string;
  clientName: string;
  deal: { name: string; status: string; createdAt: string; pipelineId: number; contactId: number | null };
  contact: Contact | null;
  company: string | null;
  business: string; // the company, else the contact, else the deal's name (the facts line and the packages)
  pipeline: { key: string; name: string };
  stage: { key: string; name: string; kind: string } | null;
  stageOrder: { key: string; kind: string }[];
  inStage: number;
  next: { id: number; name: string } | null;
  custom: Record<string, unknown>;
  fields: Field[];
  links: { state: string; document_requests: LinkRequest[] }[];
  grants: (GrantRow & { captured_at: string })[] | null; // null: no vault (never on a funding deal)
  hub: boolean;
  lenders: { id: number; name: string }[];
  submissions: LoadedSubmission[]; // newest first
  submissionRows: SubmissionRow[]; // the same, as the submissions panel shows them
  match: { rows: MatchRow[]; next: string[] | null; product: string | null; card: boolean } | null; // null without the lender hub
  submissionProps: { business: string; answers: PackageAnswer[]; canOpen: boolean; disclosures: Disclosure[]; names: MessageNames };
  mark: "form" | "waiting" | "hidden";
  feeToInvoice: boolean | null;
  checklistReady: boolean | null;
  sms: { consent: { status: string; captured_at: string } | null; dnd: boolean };
  history: { rows: Activity[]; capped: boolean; words: Parameters<typeof FileSoFar>[0]["words"] };
  call: ReactNode; // the header's Call button, when the contact has a phone
  referredBy: ReactNode;
  panels: { funded: HeaderPanel; move: HeaderPanel; edit: HeaderPanel };
  rail: ReactNode;
  parts: { owner: ReactNode; signing: ReactNode; linkPanel: ReactNode; vaultPanel: ReactNode; readiness: ReactNode; money: ReactNode };
  more: { details: ReactNode; fields: ReactNode; invoices: ReactNode; tasks: ReactNode; appointments: ReactNode; history: ReactNode };
  now: Date;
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
      return text ? [[fieldOf(key)!.label, text] as [string, string]] : [];
    });
  const numberKeys = REVIEW_NUMBERS.filter((key) => fieldOf(key));
  const fromStage = p.stage ? fileStagePhase(p.pipeline.key, p.stage.key, p.stage.kind, p.stageOrder) : null;
  const joined = p.match?.rows.filter((m) => m.canSubmit) ?? [];
  const lenderName = (id: number) => p.lenders.find((l) => l.id === id)?.name ?? "A lender";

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
    requests: p.links.filter((l) => l.state !== "off").flatMap((l) => l.document_requests),
    numbers: p.pipeline.key === "business_funding" && numberKeys.length > 0 ? { typed: numberKeys.filter((key) => words(key) !== "").length, total: numberKeys.length } : null,
    checklistReady: p.checklistReady,
    hub: p.hub,
    lenders: joined.map((m) => ({ name: m.name, fits: m.result.kind === "fits", declined: m.declined, open: m.openStatus !== null })),
    submissions: p.submissions,
    mark: p.mark,
    feeToInvoice: p.feeToInvoice,
    smsConsent: p.sms.consent,
    smsDnd: p.sms.dnd,
  });
  const current = dealPhase(records, fromStage);
  const hf = { ...f, phase: current, status: clientPhase(records, fromStage).status };
  const stops = routeStops(current, needs, proved);
  const lines = phaseLines(hf);
  const top = headline(hf);
  const consent = consentLine({ first, hasContact: f.hasContact, textsSince: f.textsSince });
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
  // each joined lender's submissions fold into its row; the others' follow the list (EN654 (f))
  const joinedIds = new Set(joined.map((m) => m.lenderId));
  const rowsOf = (keep: (lenderId: number) => boolean) => p.submissionRows.filter((_, i) => keep(p.submissions[i]!.lender_id));
  const perLender: Record<number, LenderSubmissions> = Object.fromEntries(
    [...joinedIds].flatMap((lenderId) => {
      const rows = rowsOf((id) => id === lenderId);
      return rows.length === 0
        ? []
        : [[lenderId, { packaged: rows.some((r) => r.status === "packaged"), node: <SubmissionsPanel {...p.submissionProps} rows={rows} offers={false} label={`Submissions: ${lenderName(lenderId)}`} /> }]];
    }),
  );
  const otherRows = rowsOf((id) => !joinedIds.has(id));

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
    review: {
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
          otherSubmissions={otherRows.length > 0 ? <SubmissionsPanel {...p.submissionProps} rows={otherRows} offers={false} label="Other submissions" /> : null}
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
        <OfferCards submissions={cards} disclosures={p.submissionProps.disclosures} names={p.submissionProps.names} first={first} />
      ) : (
        <p className="meta">Offers are recorded from a lender&rsquo;s answer, with the lender hub.</p>
      ),
    },
    funded: {
      title: "Funded",
      status: f.fundedOn ? (
        <Status tone="ok" icon={<CircleCheck aria-hidden="true" />}>{lines.funded.stop}</Status>
      ) : p.mark === "form" ? (
        <Status tone="brass">Ready to mark funded</Status>
      ) : (
        <Status tone="mute">Not funded yet</Status>
      ),
      figure: fundedAmount ? <Figure value={fundedAmount} words="funded, as the lender confirmed it" /> : undefined,
      content: (
        <div className="flex flex-col gap-4">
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

  const metaLine = [
    p.pipeline.name,
    ...(p.deal.name !== title ? [p.deal.name] : []),
    ...[custom.state, custom.industry].filter((v): v is string => typeof v === "string" && v.trim() !== ""),
    `opened ${dayIn(p.deal.createdAt, timeZone)}`,
    `Stage: ${p.stage?.name ?? "No stage"}, day ${p.inStage + 1}`,
  ].join(" · ");
  return (
    <FundingDeal
      header={
        <RecordHeader
          back={{ href: `/clients/${clientId}/pipelines?pipeline=${p.deal.pipelineId}`, label: "Deals" }}
          title={title}
          meta={
            <span className="flex flex-col gap-1">
              <span>{metaLine}</span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {contact && p.deal.contactId ? <AppLink href={`/clients/${clientId}/contacts/${p.deal.contactId}`}>{contactName(contact)}</AppLink> : <span>No contact</span>}
                {p.call}
              </span>
              {p.referredBy}
            </span>
          }
          extra={p.next && <MoveNextButton id={p.dealId} next={p.next} primary={false} phoneFull />}
          buttons={p.deal.contactId !== null ? ["status"] : []}
          phoneFull
          panels={[
            ...(p.deal.contactId !== null
              ? [{ key: "status", label: statusUpdate, title: statusUpdate, icon: <Mail aria-hidden="true" />, content: <StatusUpdateButton opportunityId={p.dealId} label="Send" /> }]
              : []),
            p.panels.funded,
            p.panels.move,
            p.panels.edit,
          ]}
          menuLabel={`More actions for ${title}`}
          menu={[...(p.mark === "form" ? [{ label: MONEY_WORDS.markFunded, panel: "funded" }] : []), { label: "Move to another stage", panel: "move" }, { label: "Edit deal", panel: "edit" }]}
        />
      }
      rail={p.rail}
      headline={top}
      hrefs={{
        call: contact?.phone ? `tel:${contact.phone}` : null,
        // Send a message on the contact's page, started on email (EN654 (c))
        email: contact?.email && p.deal.contactId ? `/clients/${clientId}/contacts/${p.deal.contactId}?channel=email#panel-message` : null,
        programs: `/clients/${clientId}/funding/programs`,
      }}
      current={current}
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
