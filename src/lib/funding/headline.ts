// The funding deal page's headline card (spec §17.1 item 2, F1-6a): a sentence of two short clauses, the facts line and the next
// action(s), and each phase's line on the route and when folded, all from the records. F1-6b adds the rows on the new data: the items still
// missing (asked in the Missing band), statements not read, numbers to confirm, closing conditions, and the lowest cost in the facts line.
// Pure; every string passes claimProblems (tests). Dates are calendar days ("YYYY-MM-DD", the client's own), money is integer cents.
import { dayWords } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { type FeeFigures, owedCents } from "./money";
import type { ClientStatus, Phase } from "./phases";
import { checkDue, fundedWith, type WatchRow, WATCH_WORDS, watchCheck, watchLine } from "./watch";

export type HeadlineOffer = {
  lender: string;
  netCents: number | null; // net disbursed, as the lender states it
  published: boolean; // on the client's link
  offLink: boolean; // its submission was declined or withdrawn
  choice: string | null; // the client's: accepted or declined
  waitingItems: number; // its submission's conditions still open
  costPerDollar: number | null; // total cost over the amount, computed (F1-2b's costPerDollar); null without the figures
};

// The reader's numbers for the headline and the route (F1-6b): statements on the deal not read, numbers with a proposal still to check (or
// changed since confirmed), numbers confirmed, whether any read proposed numbers, and the "Check this" flags.
// Fix round 1 (M4, concern 4): `toCheck` is every number not confirmed, `toType` those with no number from the statements; `flags` the ones
// nobody has looked at since the last confirmation.
export type ReaderFacts = { unread: number; toCheck: number; toType: number; confirmed: number; proposed: boolean; flags: number };

export type HeadlineFacts = {
  phase: Phase | null; // dealPhase; null: lost
  status: ClientStatus;
  stageName: string;
  first: string; // the contact's first name; "" when there is none
  hasContact: boolean;
  business: string;
  amountCents: number | null; // the amount requested
  phone: string | null; // the contact's phone as shown
  hasEmail: boolean;
  signedOn: string | null; // the application authorization in force
  grants: { label: string; on: string }[]; // the authorizations in force, newest first
  // asked on the links still on, offers left out; `by` (F2-J fix round 1, EN944): the other owners who give the item now (their own photo IDs)
  documents: { received: number; items: { title: string; accepted: boolean; by?: string }[] };
  numbers: { typed: number; total: number } | null; // the statement numbers typed in; null on personal funding (its checklist)
  hub: boolean; // the lender hub is on the client's plan
  fits: string[]; // the joined lenders this file fits with no decline and no open submission here, best first
  declined: string[]; // lenders that declined this file
  packaged: string[]; // lenders with a package not sent yet
  open: string[]; // lenders with a sent submission still open
  sent: { names: string[]; firstOn: string | null }; // every lender the file went to
  offers: HeadlineOffer[];
  chosen: string | null; // the lender of the accepted offer or submission
  mark: "form" | "waiting" | "hidden"; // markFundedState
  fundedOn: string | null;
  fee: FeeFigures | null; // F2-A: the deal's fee line; null: none, or the person has no money access (G8)
  textsSince: string | null; // the day the contact's text consent in force was given; null: no texts
  statements: ReaderFacts | null; // null: the person cannot read them, or no statement is on the deal
  conditions: number; // the conditions to fund still open on the client's pick (§14.2)
  // F2-E (§8.4), C570: a lost file's extras: closed by the client (Close my file), its 120-day watch (the open one, else the newest), and the
  // growth card's next step ("email": steps to email the contact; "see": the card only; null: no card). Absent: none of them.
  // F2-J (ruling EN941, 7): `today`, the client's day, so an open watch names its next check and its day
  lost?: { byClient: boolean; watch: WatchRow | null; growth: "email" | "see" | null; today?: string };
  // F2-F (§10.3): a funded file's renewal step (renewals.ts renewalStep), said once no fee step waits; a renewal deal's funding it renews
  renewal?: { next: string; action: HeadlineAction | null } | null; // fix round 1 (M8): no action outside HQ's 30 days
  renewalOf?: { fundedOn: string | null; lender: string | null } | null;
  // F2-H fix round 1 (EN933, 2): the client's day a person approved the application's email (application_ready), not signed yet
  emailedOn?: string | null;
  // F2-J (ruling EN941, 7): no client email can go here (copy-link.ts), so the Apply phase shows the link to copy, and the headline says so
  copyLink?: boolean;
};

// Where an action goes: a phase of the page, a panel of its header, a call or the contact's messages.
export type ActionKey =
  | "documents" | "review" | "lenders" | "offers" | "edit" | "move" | "mark_funded" | "record_bill" | "add_late_fee" | "mark_paid" | "call" | "email" | "programs" | "missing"
  | "application" | "watch" | "growth" | "renewal" | "renewal_deal";
export type HeadlineAction = { key: ActionKey; label: string };
// `href`: the part is a link there (Funding HQ's open files, UI-1)
export type Part = { text: string; strong?: true; href?: string };

const COUNT_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const counted = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const opening = (n: number, one: string, many = `${one}s`) => `${COUNT_WORDS[n] ?? n} ${n === 1 ? one : many}`;
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
// $60,000 for a whole amount, $12,345.67 otherwise (the deal page's large figures too)
export const money = (cents: number) => (cents % 100 === 0 ? formatMoney(cents).replace(/\.00$/, "") : formatMoney(cents));
const list = (items: string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

// The offers the client has in front of them: on the link, not withdrawn, not turned down.
const inHand = (f: HeadlineFacts) => f.offers.filter((o) => o.published && !o.offLink && o.choice !== "declined");
const unpublished = (f: HeadlineFacts) => f.offers.filter((o) => !o.published && !o.offLink);
const counts = (d: HeadlineFacts["documents"]) => ({
  asked: d.items.length,
  accepted: d.items.filter((i) => i.accepted).length,
  received: d.received,
  titles: d.items.map((i) => i.title),
});
// published offers the client turned down, while still on the link
const turnedDown = (f: HeadlineFacts) => f.offers.filter((o) => o.published && !o.offLink && o.choice === "declined");

// The most cash: the largest net disbursed among the offers in the client's hand (the facts line and the Offers phase's figure).
export const mostCash = (f: HeadlineFacts): (HeadlineOffer & { netCents: number }) | null =>
  inHand(f)
    .filter((o): o is HeadlineOffer & { netCents: number } => o.netCents !== null)
    .reduce<(HeadlineOffer & { netCents: number }) | null>((best, o) => (best === null || o.netCents > best.netCents ? o : best), null);

// The contact line (§17.1 item 5, M5; fix round 1, EN654 (d)): from the text consent the send gate reads. `textsSince`: the day the
// contact's text consent in force was given; null: no texts.
export function consentLine(c: { first: string; hasContact: boolean; textsSince: string | null }): string {
  if (!c.hasContact) return "No contact on this deal yet.";
  const who = c.first || "the client";
  return c.textsSince
    ? `Status updates may also go by text: ${who} agreed on ${dayWords(c.textsSince)}.`
    : `Funding updates go by email or a call. ${cap(who)} has not agreed to texts.`;
}

export function headline(f: HeadlineFacts): { sentence: string[]; facts: Part[][]; actions: HeadlineAction[] } {
  const [sentence, actions] = row(f);
  return { sentence, facts: factsLine(f), actions };
}

function row(f: HeadlineFacts): [string[], HeadlineAction[]] {
  const who = f.first || "the client";
  const Who = cap(who);
  if (f.phase === null) return lostRow(f);
  if (f.status === "funded") {
    const fee = feeRow(f);
    // F2-F: the renewal's next step once the fee asks for nothing more
    const renewal = fee.actions.length === 0 && f.renewal ? f.renewal : null;
    return [
      [...(fee.funded ? [funded(f.fundedOn)] : []), ...fee.lines, ...(renewal ? [renewal.next] : [])],
      renewal ? (renewal.action ? [renewal.action] : []) : fee.actions,
    ];
  }

  const mark: HeadlineAction[] = [{ key: "mark_funded", label: "Mark funded" }];
  if (f.chosen !== null && f.conditions > 0) return [[`${Who} chose ${f.chosen}.`, `Clear ${counted(f.conditions, "closing condition")} next.`], [{ key: "missing", label: `Ask ${who}` }]];
  if (f.chosen !== null)
    return f.mark === "form"
      ? [[`${Who} chose ${f.chosen}.`, "Mark funded when the money lands."], mark]
      : [[`${Who} chose ${f.chosen}.`, "Move the file to Closing next."], [{ key: "move", label: "Move stage" }]];
  if (f.phase === "funded") {
    if (f.mark === "waiting") return [["Closing.", `Mark funded opens once ${who} picks an offer.`], []];
    return [["Closing.", "Mark funded when the money lands."], f.mark === "form" ? mark : []];
  }

  if (f.phase === "offers" || f.phase === "lenders") {
    const shown = inHand(f);
    const waiting = unpublished(f);
    const items = waiting.find((o) => o.waitingItems > 0);
    if (f.phase === "offers" && shown.length > 0) {
      const contact: HeadlineAction[] = [
        ...(f.phone ? [{ key: "call" as const, label: `Call ${who} · ${f.phone}` }] : []),
        ...(f.hasEmail ? [{ key: "email" as const, label: `Email ${who}` }] : []),
      ];
      return [[`${opening(shown.length, "offer")} in.`, `${Who} chooses next.`], contact];
    }
    if (f.phase === "offers" && items) return [[`${items.lender} needs ${counted(items.waitingItems, "item")}.`, `${Who} uploads next.`], [{ key: "lenders", label: `Ask ${who}` }]];
    if (waiting.length > 0) return [[`${opening(waiting.length, "offer")} recorded.`, `Publish it to ${who} next.`], [{ key: "offers", label: "Open the offers" }]];
    const down = turnedDown(f);
    if (shown.length === 0 && down.length > 0)
      return [
        [down.length === 1 ? `${Who} turned down ${down[0]!.lender}'s offer.` : `${Who} turned down ${counted(down.length, "offer")}.`, "Find the next lender."],
        [{ key: "lenders", label: "See who fits" }],
      ];
    if (f.open.length > 0) return [[`With ${counted(f.open.length, "lender")}.`, "Record an answer next."], [{ key: "lenders", label: "Record an answer" }]];
    if (f.packaged.length > 0) return [[`Packaged for ${f.packaged[0]}.`, "Mark it submitted next."], [{ key: "lenders", label: "Open the package" }]];
    if (!f.hub) return [["Ready for lenders.", "The lender hub is not on this plan."], []];
    if (f.fits.length > 0) return fitRow(f);
    if (f.declined.length > 0)
      return [[`${counted(f.declined.length, "lender")} declined.`, "Find more lenders next."], [{ key: "programs", label: "See the programs to join" }]];
    return [["No lender fits yet.", "Check the file's fields next."], [{ key: "edit", label: "Edit deal" }]];
  }

  // statements are in and nobody read them yet: reading proposes the numbers the review needs (a person with the vault grant only)
  if ((f.phase === "documents" || f.phase === "review") && f.statements && f.statements.unread > 0) return [["Statements are in.", "Read them next."], [{ key: "review", label: "Read statements" }]];

  // F2-J (ruling EN941, 5), the rule "numbers in, lenders lead": once the statement numbers are confirmed (or all typed) and a lender fits,
  // the headline leads with the lenders ("3 lenders fit. Send the file next."), in Documents as in Review. A document only some lenders ask
  // for is that lender's package check, not the file's next step.
  const reviewed: [string[], HeadlineAction[]] =
    f.hub && f.fits.length > 0 ? fitRow(f) : [["The statement numbers are in.", "Find the lenders next."], [{ key: "lenders", label: "See who fits" }]];
  const numbersIn = f.statements?.proposed ? f.statements.toCheck === 0 : f.numbers !== null && f.numbers.total > 0 && f.numbers.typed >= f.numbers.total;
  // EN944 (4): files in to accept stay first: a person accepts them before the lenders lead
  if (f.phase === "documents" && numbersIn && f.hub && f.fits.length > 0) return f.documents.received > 0 ? acceptRow(f.documents.received) : fitRow(f);

  if (f.phase === "review") {
    if (f.statements?.proposed)
      return f.statements.toCheck > 0
        ? [
            ["Statements read.", `${f.statements.toCheck === f.statements.toType ? "Type" : "Confirm"} ${counted(f.statements.toCheck, "number")} next.`],
            [{ key: "review", label: "Review the numbers" }],
          ]
        : reviewed;
    if (f.numbers === null) return [["Readiness review.", "Work through the checklist next."], [{ key: "review", label: "Open the checklist" }]];
    const left = f.numbers.total - f.numbers.typed;
    if (left > 0) return [[`${counted(left, "number")} to type.`, "Type them from the statements next."], [{ key: "edit", label: "Type the numbers" }]];
    return reviewed;
  }

  if (f.phase === "documents") {
    const d = counts(f.documents);
    const missing = d.asked - d.accepted - d.received;
    if (d.asked === 0) return [["No documents asked yet.", "Request them next."], [{ key: "documents", label: "Request documents" }]];
    // EN944 (1): when every item still to go is another owner's own photo ID, that owner uploads next, never the applicant
    const others = f.documents.items.filter((x) => !x.accepted && x.by);
    const by = missing > 0 && others.length >= missing ? [...new Set(others.map((x) => x.by!))].join(" and ") : null;
    if (missing > 0) return [[`${counted(missing, "document")} to go.`, `${by ?? Who} ${by?.includes(" and ") ? "upload" : "uploads"} next.`], [{ key: "missing", label: `Ask ${by ?? who}` }]];
    if (d.received > 0) return acceptRow(d.received);
    return [["The documents are in.", "Review the file next."], [{ key: "review", label: "Open the review" }]];
  }

  // F2-H fix round 1 (EN933, 2): once the application's email went, Send again, and the sentence says so
  const send: HeadlineAction[] = [{ key: "application", label: f.copyLink ? "Get the link" : f.emailedOn ? "Send again" : "Send the application" }];
  // F2-F (§10.3): a renewal deal says which funding it renews
  if (f.renewalOf) {
    const { fundedOn, lender } = f.renewalOf;
    return [[`Renewal of ${fundedOn ? `the ${dayWords(fundedOn)} funding` : "an earlier funding"}${lender ? ` with ${lender}` : ""}.`, f.emailedOn ? `${Who} signs next.` : "Send the application next."], send];
  }
  return [[f.emailedOn ? `Application emailed ${dayWords(f.emailedOn)}.` : "Application started.", `${Who} signs next.`], send];
}

const acceptRow = (received: number): [string[], HeadlineAction[]] => [[`${counted(received, "document")} in.`, "Accept them next."], [{ key: "documents", label: "Check the documents" }]];
const fitRow = (f: HeadlineFacts): [string[], HeadlineAction[]] => [
  [`${counted(f.fits.length, "lender")} ${f.fits.length === 1 ? "fits" : "fit"}.`, "Send the file next."],
  [{ key: "lenders", label: `Package for ${f.fits[0]}` }],
];

// F2-E (§8.4) and C570: the stage it closed at; the watch's line and, while it is open, Record what you found first; the fee line's next step
// once the watch made one (money-grant holders only: nobody else's page carries a fee, G8); the growth card's next step, said in the sentence
// while no watch is open and no fee waits on a step, and its action last.
function lostRow(f: HeadlineFacts): [string[], HeadlineAction[]] {
  const l = f.lost;
  const w = l?.watch ?? null;
  const open = w !== null && w.outcome === null;
  // F2-J (ruling EN941, 7): an open watch names its next check and its day; once the midway check is saved, Record what you found waits for
  // the last check's day (pressed before it, it only says the midway check is saved)
  const next = open && l?.today ? `${watchCheck(w, l.today)}.` : null;
  const record = open && (w.mid_done_on === null || !l?.today || checkDue(w, l.today));
  const growth = l?.growth ?? null;
  const growthLine = growth === "email" ? `Email ${f.first || "the client"} the growth steps next.` : `See what would get ${f.business} funded next.`;
  // EN921 (I1): the fee's state and next step follow the watch's line (a fee reaches only money-grant holders' pages, G8)
  const fee = f.fee ? feeRow(f) : { funded: false, lines: [], actions: [] };
  return [
    [
      `Closed: ${f.stageName}${l?.byClient ? " (closed by the client)" : ""}.`,
      ...(w ? [watchLine(w)] : []),
      ...(next ? [next] : []),
      ...fee.lines,
      ...(growth && !open && fee.actions.length === 0 ? [growthLine] : []),
    ],
    [
      ...(record ? [{ key: "watch" as const, label: WATCH_WORDS.record }] : []),
      ...fee.actions,
      ...(growth ? [{ key: "growth" as const, label: growth === "email" ? "See the growth steps" : "See what lenders ask for" }] : []),
    ],
  ];
}

const funded = (on: string | null) => (on ? `Funded ${dayWords(on)}.` : "Funded.");

// F2-A (spec §5.3): a funded file's fee, its state and next step, for a money-grant holder (the page passes no fee to anyone else, G8). Late
// is counted in business days in SQL (funding_fees_owed); once the fee itself is paid the file is no longer late, only owed. EN921 (I1): the
// lines come apart from the "Funded ..." line (`funded`: the funded row leads with it), so a lost file's watch fee says them too.
type FeeLines = { funded: boolean; lines: string[]; actions: HeadlineAction[] };
function feeRow(f: HeadlineFacts): FeeLines {
  const fee = f.fee;
  if (!fee || fee.status === "void") return { funded: true, lines: [], actions: [] };
  if (fee.status === "paid") return { funded: true, lines: [fee.paid_on ? `Fee paid ${dayWords(fee.paid_on)}.` : "Fee paid."], actions: [] };
  const who = f.first || "the client";
  const amount = money(fee.amount_cents);
  const late = fee.late && fee.late_stops_on === null ? fee.late.days : 0;
  const lateWords = `The ${amount} fee is ${counted(late, "business day")} late.`;
  const bill: HeadlineAction[] = [{ key: "record_bill", label: "Record the bill you sent" }];
  const paid: HeadlineAction[] = [{ key: "mark_paid", label: "Mark paid" }];
  if (fee.status === "to_invoice")
    return late > 0
      ? { funded: false, lines: [lateWords, "Bill it in your invoicing tool next."], actions: bill }
      : { funded: true, lines: [`Bill the ${amount} fee in your invoicing tool next${fee.due_on ? `: due ${dayWords(fee.due_on)}` : ""}.`], actions: bill };
  if ((fee.paid_cents ?? 0) > 0)
    return { funded: false, lines: [`Part paid: ${money(owedCents(fee))} of ${money(fee.amount_cents + fee.late_fee_cents)} still owed.`, "Mark paid when the rest arrives."], actions: paid };
  if (late > 0) {
    const add = (fee.late?.so_far_cents ?? 0) > fee.late_fee_cents;
    const call: HeadlineAction[] = f.phone ? [{ key: "call", label: `Call ${who} · ${f.phone}` }] : [];
    const next = add ? (f.phone ? `Add the late fee or call ${who}.` : "Add the late fee next.") : f.phone ? `Call ${who} to collect it.` : "Mark paid when it arrives.";
    const actions: HeadlineAction[] = [...(add ? [{ key: "add_late_fee" as const, label: "Add the late fee" }] : []), ...call];
    return { funded: false, lines: [lateWords, next], actions: actions.length > 0 ? actions : paid };
  }
  const billed = fee.invoiced_on ? `Fee billed ${dayWords(fee.invoiced_on)}` : "Fee billed";
  return { funded: false, lines: [`${billed}: ${amount} ${fee.due_on ? `due ${dayWords(fee.due_on)}` : "owed"}.`], actions: paid };
}

// "Brightline asked for $60,000. The most cash so far is $58,800 from Harbor. Bayview's offer waits on 3 items from Dana." Records only;
// a part with no data is dropped, and an ask of $0 is no data.
function factsLine(f: HeadlineFacts): Part[][] {
  const who = f.first || "the client";
  const most = mostCash(f);
  const items = unpublished(f).find((o) => o.waitingItems > 0);
  // the lowest total cost per $1 among the offers in hand, once there are two to compare (F1-6b, C412)
  const priced = inHand(f).filter((o) => o.costPerDollar !== null);
  const lowest = inHand(f).length > 1 ? priced.reduce<HeadlineOffer | null>((low, o) => (low === null || o.costPerDollar! < low.costPerDollar! ? o : low), null) : null;
  const cheapest: Part[] = lowest ? (lowest.lender === most?.lender ? [{ text: ", also the lowest cost" }] : [{ text: "; the lowest cost is " }, { text: lowest.lender, strong: true }]) : [];
  return [
    ...(f.amountCents === null || f.amountCents <= 0 ? [] : [[{ text: `${f.business} asked for ` }, { text: money(f.amountCents), strong: true as const }, { text: "." }]]),
    ...(most
      ? [[{ text: "The most cash so far is " }, { text: `${money(most.netCents)} from ${most.lender}`, strong: true as const }, ...cheapest, { text: "." }]]
      : lowest
        ? [[{ text: "The lowest cost so far is " }, { text: lowest.lender, strong: true as const }, { text: "." }]]
        : []),
    ...(items ? [[{ text: `${items.lender}'s offer waits on ${counted(items.waitingItems, "item")} from ${who}.` }]] : []),
  ];
}

export const factsText = (facts: Part[][]) => facts.map((parts) => parts.map((p) => p.text).join("")).join(" ");

// Each phase's line on the route (`stop`), its one line when folded (`folded`), ahead of the current phase when it opens (`opens`), and,
// behind it with no record proving it, how the file passed it (`passed`, fix round 1, EN654 (a)).
export function phaseLines(f: HeadlineFacts): Record<Phase, { stop: string; folded: string; opens: string | null; passed: string | null }> {
  const who = f.first || "the client";
  const Who = cap(who);
  const d = counts(f.documents);
  const done = f.documents.items.filter((i) => i.accepted).map((i) => i.title);
  const toCome = f.documents.items.filter((i) => !i.accepted).map((i) => i.title);
  const lost = f.phase === null;
  const elsewhere = f.lost?.watch ? fundedWith(f.lost.watch) : null; // EN921 (M2): the watch made the fee line
  const shown = f.offers.filter((o) => o.published && !o.offLink).length;
  const waiting = unpublished(f).length;
  const signed = f.grants.map((g, i) => (i === 0 ? g.label.charAt(0).toLowerCase() + g.label.slice(1) : g.label.toLowerCase()));
  return {
    apply: {
      stop: f.signedOn ? `Signed ${dayWords(f.signedOn)}` : "Not signed yet",
      folded: f.grants.length > 0 ? `${Who} gave ${list(signed)}, the latest on ${dayWords(f.grants[0]!.on)}.` : "Nothing signed on the link yet.",
      opens: null,
      passed: "Passed without a signed application",
    },
    documents: {
      stop: d.asked === 0 ? "Not asked yet" : `${d.accepted} of ${d.asked} accepted`,
      folded:
        d.asked === 0
          ? "No documents asked yet."
          : toCome.length === 0
            ? `${d.accepted} of ${d.asked} accepted: ${d.titles.join(", ")}.`
            : `${d.accepted} of ${d.asked} accepted${done.length > 0 ? ` (${list(done)})` : ""}; ${list(toCome)} to come.`,
      opens: "Opens when the application is signed.",
      passed: d.asked === 0 ? "Passed with nothing asked" : `Passed with ${d.accepted} of ${d.asked} accepted`,
    },
    review: f.statements?.proposed
      ? {
          stop: f.statements.toCheck > 0 ? `${counted(f.statements.toCheck, "number")} to check` : `${f.statements.confirmed} of 6 confirmed`,
          folded: `${f.statements.confirmed} of 6 numbers confirmed from the statements.`,
          opens: "Opens when the documents are in.",
          passed: `Passed with ${f.statements.confirmed} of 6 numbers confirmed`,
        }
      : f.statements && f.statements.unread > 0
        ? { stop: "Statements not read yet", folded: "The statements are not read yet.", opens: "Opens when the documents are in.", passed: "Passed with the statements not read" }
        : {
            stop: f.numbers ? `${f.numbers.typed} of ${f.numbers.total} numbers typed` : "Readiness checklist",
            folded: f.numbers ? `${f.numbers.typed} of ${f.numbers.total} statement numbers typed.` : "The readiness checklist.",
            opens: "Opens when the documents are in.",
            passed: f.numbers ? `Passed with ${f.numbers.typed} of ${f.numbers.total} numbers typed` : "Passed before the checklist was ready",
          },
    lenders: {
      stop:
        f.sent.names.length > 0
          ? [`Sent to ${f.sent.names.length}`, ...(f.sent.firstOn ? [dayWords(f.sent.firstOn)] : [])].join(" · ")
          : f.fits.length > 0
            ? `${f.fits.length} fit`
            : "Not sent yet",
      folded:
        f.sent.names.length > 0
          ? `Sent to ${list(f.sent.names)}.`
          : f.fits.length > 0
            ? `${counted(f.fits.length, "lender")} fit; nothing sent yet.`
            : "Nothing sent yet.",
      opens: "Opens when the file is reviewed.",
      passed: "Passed with nothing sent",
    },
    offers: {
      stop:
        f.chosen !== null
          ? `${Who} chose ${f.chosen}`
          : shown + waiting === 0
            ? "None yet"
            : [...(shown > 0 ? [`${shown} on ${who}'s link`] : []), ...(waiting > 0 ? [`${waiting} waiting`] : [])].join(" · "),
      folded: f.offers.length === 0 ? "No offers yet." : `${counted(f.offers.length, "offer")} recorded, ${shown} on ${who}'s link.`,
      opens: "Opens when a lender answers with an offer.",
      passed: "Passed with no offer on the link",
    },
    funded: {
      stop: f.fundedOn ? `Funded ${dayWords(f.fundedOn)}` : (elsewhere ?? (lost ? "Closed before funding" : `After ${who}'s pick and closing`)),
      folded: f.fundedOn
        ? `Funded ${dayWords(f.fundedOn)}.`
        : elsewhere
          ? `${elsewhere}.`
          : lost
            ? "Closed before funding."
            : `Opens when ${who} picks an offer: the lender's funding confirmation, then Mark funded.`,
      opens: lost ? null : `Opens when ${who} picks an offer: the lender's funding confirmation, then Mark funded.`,
      passed: null, // the last phase: never behind another
    },
  };
}
