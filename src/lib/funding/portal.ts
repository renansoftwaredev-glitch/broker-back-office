// The client portal's pure pieces (Tasks F1-5a and F1-5b, funding spec §13.2, §13.3, §17.0): whether a link asks the client anything, the
// closing line's count of the documents received (counts only: the link never reads a document back, FS §7), and the file view's sentence,
// stops, section order, Still needed's groups and the specialist's hours; Task F1-10: an offer card's figures and What you signed. Client-safe:
// the page's client part imports it, and it imports only pure modules.
import { formatPhone } from "@/lib/contacts/phone";
import type { HoursRange } from "@/lib/conversations/hours";
import type { OfferFee, OfferTerms, PortalFile, PortalView, ScopeView } from "@/lib/vault/link";
import { money } from "./headline";
import { LINK_COPY } from "./link-copy";
import { feeCents, type NoFeeReason } from "./money";
import { everyWords, monthlyLine, numberOverText, type OfferView } from "./offers";
import { clientPhase, clientStop, clientStopWords, fileStagePhase, type Phase, PHASES } from "./phases";

/**
 * A link with nothing to show the client: no document, condition or authorization it can see, no offer on it, and no application step or
 * identity numbers asked (F1-4 draws those). Such a link (an older staff link a continue email can land on) says so (EN673 (6), m-8).
 */
export function nothingAsked(
  link: { documents: readonly unknown[]; authorizations: readonly unknown[]; offers: readonly unknown[] },
  portal: { application: { asked: boolean }; details: { asked: boolean } },
): boolean {
  return link.documents.length === 0 && link.authorizations.length === 0 && link.offers.length === 0 && !portal.application.asked && !portal.details.asked;
}

/** The closing line's count: how many of the link's documents reached us, never which; null before the first one. */
export function receivedLine(received: number, total: number): string | null {
  if (received <= 0 || total <= 0) return null;
  const head = total === 1 ? LINK_COPY.receivedOne : received >= total ? LINK_COPY.receivedAll : LINK_COPY.receivedSome;
  const said = head.replace("{received}", String(received)).replace("{total}", String(total));
  return `${said}; ${received === 1 ? LINK_COPY.notShownOne : LINK_COPY.notShownMany}`;
}

// ---------------------------------------------------------------- the file view (Task F1-5b)

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Task F1-8 (C470): the closing line's statements part (§13.2), from portal.statements (months and a date, never a number): "We read your
 * bank statements for August to October; our team confirmed the figures on Nov 2." A gap is named month by month (F1-2h's M3: never a
 * range over a month not read); months across a year end carry their years; no confirmed part while a number waits; null with none read.
 */
export function statementsLine(s: PortalView["statements"], timeZone: string): string | null {
  if (!s || s.months.length === 0) return null;
  const years = new Set(s.months.map((m) => m.slice(0, 4))).size > 1;
  const name = (ym: string) => new Intl.DateTimeFormat("en-US", { month: "long", ...(years && { year: "numeric" }), timeZone: "UTC" }).format(new Date(`${ym}-01T00:00:00Z`));
  const named = s.months.map(name);
  const months =
    s.firstMonth && s.lastMonth
      ? s.firstMonth === s.lastMonth
        ? name(s.firstMonth)
        : `${name(s.firstMonth)} to ${name(s.lastMonth)}`
      : named.length < 2
        ? named.join("")
        : `${named.slice(0, -1).join(", ")} and ${named.at(-1)}`;
  const read = fill(LINK_COPY.statementsRead, { months });
  return s.confirmedAt ? `${read}; ${fill(LINK_COPY.statementsConfirmed, { date: portalDate(s.confirmedAt, timeZone) })}.` : `${read}.`;
}

/** "Oct 30" (or "Oct 30, 2026" with `year`) in the client's time zone; a date with no time is that day wherever the client is. */
export function portalDate(value: string, timeZone: string, year = false): string {
  const dateOnly = DATE_ONLY.test(value);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(year && { year: "numeric" }), timeZone: dateOnly ? "UTC" : timeZone }).format(
    new Date(dateOnly ? `${value}T00:00:00Z` : value),
  );
}

const COUNT_WORDS = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// A stop's state on the portal: no "passed" (EN673): a stop behind the current one is done. A lost file's stops are all closed.
export type ClientStopState = "done" | "current" | "later" | "closed";
export type ClientStopView = { name: string; state: ClientStopState; line: string };

export type FileInput = {
  file: PortalFile;
  offers: readonly { expired: boolean; choice: string | null }[]; // the offers on the link (published, not withdrawn)
  needed: number; // documents and conditions still to upload (needed, or please replace)
  lenderNeeded: number; // of those, the ones a lender asked for
  company: string | null; // the client's business
  phone: string | null; // the specialist's phone (the broker profile's)
  timeZone: string; // the client's
};
export type FileSummary = {
  title: string;
  lead: string | null;
  stops: ClientStopView[];
  current: number | null; // the stop that says You are here; null on a lost file
  first: "offers" | "needed"; // the section that comes first, the current phase's (§13.2)
  lost: boolean;
};

/**
 * The file view's sentence, its line, the five stops and the first section (§13.2, §13.3, §17.0), from the records first (`clientPhase`) and
 * the stage only as the fallback. A phase the records prove done hands over to the next stop. Documents in never shows a date: the view's
 * `itemsAcceptedAt` goes null once a lender asks for one more item, so a date there could disappear later (C434).
 */
export function fileSummary(input: FileInput): FileSummary {
  const { file: f, offers, needed, lenderNeeded, timeZone } = input;
  const lost = f.status === "lost" || f.stage.kind === "lost";
  const { status, phase, done } = clientPhase(
    {
      lost,
      markedFunded: f.status === "won",
      accepted: f.accepted,
      offerPublished: offers.length > 0,
      submissionSent: f.sent > 0,
      itemsAccepted: f.itemsAcceptedAt !== null,
      applicationSigned: f.signedAt !== null,
    },
    fileStagePhase(f.pipeline, f.stage.key, f.stage.kind, f.stageOrder),
  );
  // §13.3's "an offer published, none chosen": once the client picks one, no other offer is ready (fix round 1, EN696 M1)
  const open = offers.some((o) => o.choice === "accepted") ? 0 : offers.filter((o) => !o.expired && o.choice === null).length;
  const date = (value: string) => portalDate(value, timeZone);
  const lenderAsk = lenderNeeded === 0 ? null : lenderNeeded === 1 ? LINK_COPY.titleLenderItem : fill(LINK_COPY.titleLenderItems, { count: String(lenderNeeded) });
  const documents = needed === 1 ? LINK_COPY.titleOneDocument : needed > 1 ? LINK_COPY.titleDocuments : LINK_COPY.titleReviewing;

  let title: string;
  let lead: string | null = null;
  if (phase === null) {
    title = LINK_COPY.titleClosed;
    lead = input.phone ? fill(LINK_COPY.callUs, { phone: formatPhone(input.phone) }) : null;
  } else if (status === "funded") title = f.fundedOn ? fill(LINK_COPY.titleFunded, { date: date(f.fundedOn) }) : LINK_COPY.titleFundedAny;
  else if (phase === "funded") title = f.acceptedLender ? fill(LINK_COPY.titleClosing, { lender: f.acceptedLender }) : LINK_COPY.titleClosingAny;
  else if (phase === "offers" && open > 0) {
    const count = `${COUNT_WORDS[open - 1] ?? open} ${open === 1 ? "offer is" : "offers are"}`;
    title = fill(LINK_COPY.titleOffers, { count, business: input.company ?? "you" });
    lead = LINK_COPY.offersLead;
  } else if (phase === "offers") title = lenderAsk ?? LINK_COPY.titleLendersReviewing;
  else if (phase === "lenders") title = lenderAsk ?? (f.sent > 0 ? fill(LINK_COPY.titleWithLenders, { count: plural(f.sent, "lender", "lenders") }) : LINK_COPY.titleChoosing);
  else if (status === "apply_done") title = LINK_COPY.titleApplied;
  else if (status === "documents_done" || phase === "review") title = LINK_COPY.titleReviewing;
  else title = documents; // Documents, or Apply from the stage on a link that asks no application here: never "Finish your application"

  // Apply from the stage alone (a staff link: nothing to sign on this page) reads as Documents, so the route says so too (EN696, concern 3)
  const handOver = done || (status === "stage" && phase === "apply");
  const at = phase === null ? null : handOver && phase !== "funded" ? PHASES[PHASES.indexOf(phase) + 1]! : phase;
  const current = at === null ? null : clientStop(at);
  const doneLine = [
    f.signedAt ? fill(LINK_COPY.stopSigned, { date: date(f.signedAt) }) : LINK_COPY.stopDone,
    LINK_COPY.stopDone, // C434: never a date
    f.firstSentAt ? fill(LINK_COPY.stopSent, { date: date(f.firstSentAt) }) : LINK_COPY.stopDone,
    LINK_COPY.stopDone,
    f.fundedOn ? fill(LINK_COPY.stopFunded, { date: date(f.fundedOn) }) : LINK_COPY.stopDone,
  ];
  const currentLine = [
    "",
    needed > 0 ? fill(LINK_COPY.stopToGo, { count: plural(needed, "document", "documents") }) : LINK_COPY.stopReviewing,
    f.firstSentAt ? doneLine[2]! : LINK_COPY.stopChoosingLenders,
    open > 0 ? LINK_COPY.stopChoose : LINK_COPY.stopLendersReviewing,
    status === "funded" ? doneLine[4]! : LINK_COPY.stopFundingLater,
  ];
  const stops = clientStopWords(f.sent).map((name, i): ClientStopView => {
    if (current === null) return { name, state: "closed", line: "" };
    if (i < current) return { name, state: "done", line: doneLine[i]! };
    if (i === current) return { name, state: status === "funded" ? "done" : "current", line: currentLine[i]! };
    return { name, state: "later", line: i === 4 ? LINK_COPY.stopFundingLater : "" };
  });
  const first: Phase[] = ["offers", "funded"];
  return { title, lead, stops, current, first: phase !== null && first.includes(phase) ? "offers" : "needed", lost: phase === null };
}

/**
 * Still needed, titled by who asked (§13.2, §13.5): Trifecta's items first ("We still need"), then each lender's, by name only once the
 * client authorized that lender (the view gives the name only then); an accepted item is not asked again. A received one stays ("We received
 * it") until staff accept it.
 */
export function neededGroups(
  documents: readonly { requestId: number; status: string }[],
  items: readonly { requestId: number; lender: string | null; fromLender: boolean }[],
): { title: string; requestIds: number[] }[] {
  const groups = new Map<string, { title: string; requestIds: number[] }>([["", { title: LINK_COPY.neededOurs, requestIds: [] }]]);
  for (const d of documents) {
    if (d.status === "accepted") continue;
    const item = items.find((i) => i.requestId === d.requestId);
    const key = item?.fromLender ? `lender:${item.lender ?? ""}` : "";
    const title = item?.lender ? fill(LINK_COPY.neededLender, { lender: item.lender }) : LINK_COPY.neededSomeLender;
    if (!groups.has(key)) groups.set(key, { title, requestIds: [] });
    groups.get(key)!.requestIds.push(d.requestId);
  }
  return [...groups.values()].filter((g) => g.requestIds.length > 0);
}

/**
 * What the file view still asks and counts (fix round 1, EN696 M2): once the file is funded no lender decides anything more, so a lender's
 * items leave Still needed and the closing count; Trifecta's stay. (Taking a stip off the link when its submission ends is lane 1's.)
 */
export function stillAsked<D extends { requestId: number }>(documents: readonly D[], items: readonly { requestId: number; fromLender: boolean }[], funded: boolean): D[] {
  if (!funded) return [...documents];
  const lenders = new Set(items.filter((i) => i.fromLender).map((i) => i.requestId));
  return documents.filter((d) => !lenders.has(d.requestId));
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // Monday first
const clock = (time: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" }).format(new Date(`2000-01-01T${time.slice(0, 5)}:00Z`));
function zoneName(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longGeneric" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? timeZone;
  } catch {
    return timeZone; // not a zone Intl knows
  }
}

/** The client's business hours on the specialist card: "Mon–Fri, 9:00 AM to 6:00 PM; Sat, 10:00 AM to 2:00 PM (Eastern Time)"; null with none. */
export function hoursLine(hours: readonly HoursRange[], timeZone: string): string | null {
  const day = (weekday: number) =>
    hours
      .filter((h) => h.weekday === weekday)
      .sort((a, b) => a.opens.localeCompare(b.opens))
      .map((h) => `${clock(h.opens)} to ${clock(h.closes)}`)
      .join(" and ");
  const runs: { from: number; to: number; text: string }[] = [];
  WEEK.forEach((weekday, i) => {
    const text = day(weekday);
    const last = runs.at(-1);
    if (!text) return;
    if (last && last.text === text && WEEK.indexOf(last.to) === i - 1) last.to = weekday;
    else runs.push({ from: weekday, to: weekday, text });
  });
  if (runs.length === 0) return null;
  return `${runs.map((r) => `${r.from === r.to ? DAYS[r.from] : `${DAYS[r.from]}–${DAYS[r.to]}`}, ${r.text}`).join("; ")} (${zoneName(timeZone)})`;
}

// ---------------------------------------------------------------- Task F1-10

export type OfferRow = { label: string; value: string; asStated: string | null };
const MONEY_ROWS: readonly string[] = [LINK_COPY.figureAmount, LINK_COPY.figurePayoff, LINK_COPY.figureTotalRepayment, LINK_COPY.figurePayment, LINK_COPY.figureTotalCost];
const percent = (bp: number) => `${bp / 100}%`;

/**
 * An offer card's figures on the file view (C445, C462, §13.2, §13.5, §17.6 R5), after "Reaches your bank" (the large number, not a row
 * again): the display rows as the link gives them, with F1-2b's numbers paired to them by label, each number over the lender's own words
 * ("as stated"; the words alone when no number is stated), the payoff and the APR as the lender states them (no row when not stated: there
 * may be nothing to pay off, and no APR is ever worked out), and money in the page's one style ("$58,800"). The view holds no commission and
 * no money-grant figure, so none can show.
 */
export function offerRows(offer: Pick<OfferView, "figures" | "stated" | "monthly">): OfferRow[] {
  const s = offer.stated;
  const numbers: Record<string, string | null> = {
    [LINK_COPY.figureFees]: s.lenderFeesCents === null ? null : money(s.lenderFeesCents),
    [LINK_COPY.figureHoldback]: s.holdbackBp === null ? null : percent(s.holdbackBp),
    [LINK_COPY.figureRate]: s.factorRate === null ? null : String(s.factorRate),
  };
  const row = (label: string, figure: { value: string | null; asStated: string | null }): OfferRow => ({
    label,
    value: figure.value ?? LINK_COPY.notStated,
    asStated: figure.asStated && LINK_COPY.asStated.replace("{words}", () => figure.asStated!),
  });
  return offer.figures.flatMap((f): OfferRow[] => {
    if (f.label === LINK_COPY.figureNetDisbursed && f.value !== LINK_COPY.notStated) return []; // the large number above the rows
    const words = f.value === LINK_COPY.notStated ? null : f.value;
    if (f.label === LINK_COPY.figureTerm) return [row(f.label, numberOverText(words, s.termText))]; // the months over the term as stated
    if (Object.hasOwn(numbers, f.label)) return [row(f.label, numberOverText(numbers[f.label]!, words))];
    // money the link worded with cents: "$60,000.00" reads "$60,000" (never the lender's own words, which stay as typed)
    // F2-2a fix round 1 (EN883, M5): about a month under How often, by the payment rows
    const shown = { label: f.label, value: MONEY_ROWS.includes(f.label) ? f.value.replace(/\.00$/, "") : f.value, asStated: f.label === LINK_COPY.figurePaymentFrequency ? offer.monthly : null };
    return [shown]; // the payoff is the link's own row, after the amount (F2-1 fix round 2)
  }).flatMap((r) =>
    // the APR right under the rate, only as the lender states it
    r.label === LINK_COPY.figureRate && s.aprBp !== null
      ? [r, { label: s.aprBasis === "estimate" ? LINK_COPY.figureAprEstimate : LINK_COPY.figureApr, value: percent(s.aprBp), asStated: null }]
      : [r],
  );
}

const NO_FEE: Record<NoFeeReason, string> = {
  never_submitted: LINK_COPY.feeNone,
  sba: LINK_COPY.feeNoneSba,
  card_product: LINK_COPY.feeNoneCard,
  lender_bars_fee: LINK_COPY.feeNoneLender,
  no_fee_agreed: LINK_COPY.feeNoneAgreed,
};

/**
 * Task F1-11 part B, C477 (release condition; §13.2, §13.5, EN762): an offer card's fee, from portalView's offerFees (Mark funded's own
 * rule). Billed: the terms the client agreed, on the day agreed, in the fee consent's words; "about $1,800 if $60,000 is funded" only for a
 * rate of the amount funded on an offer that states its amount (a rate of what is paid out has no number here to work it out on, and a
 * flat fee is its own figure). Not billed: "No fee" and why, in the client's words. Null with no entry for the offer: nothing is said that
 * the records do not hold. The view holds no commission, so none can show.
 */
export function feeLine(fee: OfferFee | undefined, timeZone: string): string | null {
  if (!fee) return null;
  if (!fee.billed) return NO_FEE[fee.reason];
  const { cents, bp, basis, agreedAt } = fee.terms;
  if (cents === 0 || bp === 0) return LINK_COPY.feeNone; // fix round 1 (B3): a fee agreed as 0% or $0 is no fee, never "about $0 ... billed"
  const of = basis === "funded_amount" ? LINK_COPY.feeOfFunded : LINK_COPY.feeOfNet; // the fee line's own default is the net disbursed
  const terms = cents !== null ? money(cents) : bp !== null ? `${bp / 100}% ${of}` : null;
  if (terms === null) return null;
  const about = bp !== null && basis === "funded_amount" && fee.amountCents !== null ? fill(LINK_COPY.feeAbout, { fee: money(feeCents(fee.amountCents, bp)), amount: money(fee.amountCents) }) : null;
  return fill(LINK_COPY.feeAgreed, { date: portalDate(agreedAt, timeZone, true), terms: about ? `${terms}, ${about}` : terms });
}

/**
 * F2-2a (funding F-2 spec §9.2): an offer card with the portal view's terms for it (portalView's offerTerms, by offer id): How often in
 * words in place of the old free text, "About $8,169 a month · ..." from the payment, and for a choice staff recorded after a call, "You
 * chose Harbor's offer on a call on Nov 6." in the client's zone (the lender named only once the client agreed to share with it, QF-6). A
 * choice said no to on a call keeps today's words; with no terms, the card as it is.
 */
export function withOfferTerms(offer: OfferView, terms: OfferTerms | undefined, timeZone: string): OfferView {
  if (!terms) return offer;
  const every = everyWords(terms.every);
  const call = terms.chosenOnCall && terms.chosenAt !== null && offer.choice === "accepted";
  return {
    ...offer,
    figures: every ? offer.figures.map((f) => (f.label === LINK_COPY.figurePaymentFrequency ? { ...f, value: every } : f)) : offer.figures,
    monthly: monthlyLine(offer.paymentCents, terms.every),
    onCall: call
      ? fill(offer.lender === null ? LINK_COPY.chosenOnCallAny : LINK_COPY.chosenOnCall, { lender: offer.lender ?? "", date: portalDate(terms.chosenAt!, timeZone) })
      : null,
  };
}

export type SignedCard = { key: string; title: string; date: string; stopped: string | null; text: { body: string; version: number | null; scope: ScopeView | null } | null };

/**
 * What you signed (§13.2): each application the link's contact signed, oldest first, with View on the exact text kept at sign (C441; none
 * for one signed before it was kept, so nothing false is said about it), then each permission given on the link, with View on its
 * published words and, once it stopped, "Stopped on {date}" from the view's stoppedAt (C440, authorization_in_force's rule), never as in
 * force. A permission the link has no box for cannot be named, so it is left out.
 */
export function signedCards(
  portal: Pick<PortalView, "applications" | "signed">,
  boxes: readonly { requestId: number; title: string; body: string; scope: ScopeView | null }[],
  timeZone: string,
): SignedCard[] {
  const day = (iso: string) => portalDate(iso, timeZone, true);
  return [
    ...portal.applications.map((a) => ({
      key: `application-${a.requestId}`,
      title: LINK_COPY.signedApplication,
      date: day(a.signedAt),
      stopped: null,
      text: a.text && { body: a.text.join("\n"), version: null, scope: null },
    })),
    ...portal.signed.flatMap((s, i) => {
      const box = boxes.find((b) => b.requestId === s.requestId);
      if (!box) return [];
      // a request agreed again after it stopped has a row each: a key each
      const again = portal.signed.findIndex((x) => x.requestId === s.requestId) !== i;
      return [{
        key: again ? `${s.requestId}-${i}` : String(s.requestId),
        title: box.title,
        date: day(s.agreedAt),
        stopped: s.stoppedAt && LINK_COPY.signedStopped.replace("{date}", day(s.stoppedAt)),
        text: { body: box.body, version: s.version, scope: box.scope },
      }];
    }),
  ];
}
