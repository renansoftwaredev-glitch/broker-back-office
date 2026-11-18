// The funding deal page's records, read once into what the route (phases.ts) and the headline card (headline.ts) take (F1-6a). Pure: the
// page loads the rows; this only reads them. Dates come in as stored (timestamps, or "YYYY-MM-DD" for date fields) and leave as the
// client's own calendar days.
import { CLOSED_STATUSES } from "@/lib/funding/deal-facts";
import type { HeadlineFacts, ReaderFacts } from "@/lib/funding/headline";
import { staffTitle } from "@/lib/funding/items";
import type { MissingState } from "@/lib/funding/missing";
import type { FeeFigures } from "@/lib/funding/money";
import { costPerDollar, netIfAddsUp, OFF_LINK_STATUSES, type OfferFigures } from "@/lib/funding/offers";
import { type FileRecords, type Needs, type Phase, phaseNeeds } from "@/lib/funding/phases";
import { localDate } from "@/lib/time";

// The items a link asks of the client: documents, conditions (stips) and authorizations. An offer on the link is no item: publishing one
// adds a request of kind "offer" that is never accepted (fix round 1, review I1), as the database counts documents
// (20261009182838_document_links.sql).
const ITEM_KINDS: readonly string[] = ["document", "stip", "authorization"];

export type RouteSubmission = {
  lender: string;
  status: string;
  submitted_at: string | null;
  stips: { status: string; phase?: string }[];
  offers: (Pick<OfferFigures, "amount_cents" | "lender_fees_cents" | "net_disbursed_cents" | "total_repayment_cents" | "payoff_cents"> & { published_at: string | null; client_choice: string | null })[];
};

export type RouteInput = {
  stage: { name: string; kind: string };
  dealStatus: string; // open, won or lost
  timeZone: string;
  first: string;
  hasContact: boolean;
  business: string;
  phone: string | null;
  hasEmail: boolean;
  custom: Record<string, unknown>;
  grants: { kind: string; label: string; captured_at: string; inForce: boolean }[]; // newest first
  requests: { kind: string; status: string; title: string | null }[]; // on the links still on
  numbers: { typed: number; total: number } | null;
  checklistReady: boolean | null; // personal funding's readiness checklist, every lane ready; null without it
  hub: boolean;
  application: { signedAt: string | null }; // F1-6b C433: the deal's contact signed the application request (band.ts applicationSignedAt)
  // F1-6b: what the file needs (missingItems' items, §14.3); `by` (F2-J fix round 1, EN944): the other owners who give it now, by first name
  wanted: { title: string; state: MissingState; by?: string }[];
  statements: ReaderFacts | null; // F1-6b: the reader's numbers; null for a person who cannot read them, or no statement on the deal
  lenders: { name: string; fits: boolean; declined: boolean; open: boolean }[]; // the joined lenders, best first
  submissions: RouteSubmission[]; // newest first
  mark: "form" | "waiting" | "hidden";
  fee: FeeFigures | null; // F2-A: the fee line, for a money-grant holder only (G8)
  smsConsent: { status: string; captured_at: string } | null; // the contact's newest text consent for status messages
  smsDnd: boolean; // Do not disturb on for texts
};

const unique = (names: string[]) => [...new Set(names)];
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const cents = (v: unknown) => (Number.isSafeInteger(v) ? (v as number) : null);

export function routeFacts(i: RouteInput): { records: FileRecords; needs: Needs; proved: Record<Phase, boolean>; facts: Omit<HeadlineFacts, "phase" | "status"> } {
  const day = (iso: string) => localDate(new Date(iso), i.timeZone);
  const inForce = i.grants.filter((g) => g.inForce);
  const subs = i.submissions;
  const sent = subs.filter((s) => s.submitted_at !== null);
  const offers = subs.flatMap((s) => s.offers.map((o) => ({ s, o })));
  // F2-H fix round 2 (EN935, 1): a choice counts only while its submission is not declined or withdrawn, as Mark funded reads it (money.ts)
  const accepted =
    subs.find((s) => s.status === "accepted" || s.status === "funded") ?? offers.find(({ s, o }) => o.client_choice === "accepted" && !OFF_LINK_STATUSES.includes(s.status))?.s ?? null;
  const asked = i.requests.filter((q) => ITEM_KINDS.includes(q.kind));
  const accept = (status: string) => status === "accepted" || status === "done"; // an authorization asked on the link is "done" once given
  const firstSent = sent.map((s) => s.submitted_at!).sort()[0] ?? null;
  const records: FileRecords = {
    lost: i.stage.kind === "lost",
    markedFunded: i.dealStatus === "won",
    accepted: accepted !== null,
    offerPublished: offers.some(({ s, o }) => o.published_at !== null && !OFF_LINK_STATUSES.includes(s.status)),
    submissionSent: sent.length > 0,
    itemsAccepted: asked.length > 0 && asked.every((q) => accept(q.status)),
    applicationSigned: i.application.signedAt !== null,
  };
  return {
    records,
    // what each phase's records prove: the route ticks only these (fix round 1, EN654 (a))
    proved: {
      apply: records.applicationSigned,
      // F1-6b (§14.3): every item the file needs accepted, as the portal's "What we still need" reads it
      documents: i.wanted.length > 0 && i.wanted.every((w) => w.state === "accepted"),
      // once the reader proposed numbers, a person confirms all six; before that, the numbers typed by hand
      review: i.statements?.proposed ? i.statements.confirmed === 6 : i.numbers ? i.numbers.total > 0 && i.numbers.typed === i.numbers.total : i.checklistReady === true,
      lenders: records.submissionSent,
      offers: records.offerPublished || records.accepted,
      funded: records.markedFunded,
    },
    needs: {
      ...phaseNeeds({
        requests: asked,
        submissions: subs.map((s) => ({ status: s.status, stips: s.stips, offers: s.offers.map((o) => ({ published: o.published_at !== null })) })),
        chosen: records.accepted, // F2-K (C586): once the client chose, a lender still to answer needs nobody
      }),
      // fix round 2 (EN731, N3): a file received on any link waits for a person, a turned-off link's too, as the band says
      documents: phaseNeeds({ requests: asked, submissions: [] }).documents || i.wanted.some((w) => w.state === "received"),
      // F1-6b (§17.0): a number to check, or a flag nobody has looked at since the last confirmation (fix round 1, concern 4)
      review: i.statements !== null && (i.statements.toCheck > 0 || i.statements.flags > 0),
    },
    facts: {
      stageName: i.stage.name,
      first: i.first,
      hasContact: i.hasContact,
      business: i.business,
      amountCents: cents(i.custom.amount_requested),
      phone: i.phone,
      hasEmail: i.hasEmail,
      signedOn: i.application.signedAt ? day(i.application.signedAt) : null,
      grants: inForce.map((g) => ({ label: g.label, on: day(g.captured_at) })),
      documents: {
        received: i.wanted.filter((w) => w.state === "received").length,
        items: i.wanted.map((w) => ({ title: staffTitle(w.title), accepted: w.state === "accepted", ...(w.by && { by: w.by }) })), // F2-K (C586): staff words
      },
      numbers: i.numbers,
      hub: i.hub,
      // a lender this file fits that has not declined it and holds no open submission here: the one Package for … can go to (review I2)
      fits: i.lenders.filter((l) => l.fits && !l.declined && !l.open).map((l) => l.name),
      declined: unique(subs.filter((s) => s.status === "declined").map((s) => s.lender)),
      packaged: unique(subs.filter((s) => s.status === "packaged").map((s) => s.lender)),
      open: unique(sent.filter((s) => !CLOSED_STATUSES.includes(s.status)).map((s) => s.lender)),
      sent: { names: unique(sent.map((s) => s.lender)), firstOn: firstSent ? day(firstSent) : null },
      offers: offers.map(({ s, o }) => ({
        lender: s.lender,
        netCents: netIfAddsUp(o), // Most cash skips figures that do not add up (F2-1 fix round 2)
        published: o.published_at !== null,
        offLink: OFF_LINK_STATUSES.includes(s.status),
        choice: o.client_choice,
        waitingItems: CLOSED_STATUSES.includes(s.status) ? 0 : s.stips.filter((t) => t.status !== "cleared").length,
        costPerDollar: costPerDollar(o)?.value ?? null,
      })),
      chosen: accepted?.lender ?? null,
      // §14.2: the conditions to fund, the open funding-phase stips of the accepted submission (the client's pick)
      conditions: accepted?.stips.filter((t) => t.phase === "funding" && t.status !== "cleared").length ?? 0,
      statements: i.statements,
      mark: i.mark,
      fundedOn: isDay(i.custom.funded_on) ? i.custom.funded_on : null,
      fee: i.fee,
      // the send gate's text consent (EN654 (d)): the newest consent for status texts granted, and texts not turned off
      textsSince: i.smsConsent?.status === "granted" && !i.smsDnd ? day(i.smsConsent.captured_at) : null,
    },
  };
}
