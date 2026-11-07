// The funding deal page's records, read once into what the route (phases.ts) and the headline card (headline.ts) take (F1-6a). Pure: the
// page loads the rows; this only reads them. Dates come in as stored (timestamps, or "YYYY-MM-DD" for date fields) and leave as the
// client's own calendar days.
import { CLOSED_STATUSES } from "@/lib/funding/deal-facts";
import type { HeadlineFacts } from "@/lib/funding/headline";
import { OFF_LINK_STATUSES } from "@/lib/funding/offers";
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
  stips: { status: string }[];
  offers: { net_disbursed_cents: number | null; published_at: string | null; client_choice: string | null }[];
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
  lenders: { name: string; fits: boolean; declined: boolean; open: boolean }[]; // the joined lenders, best first
  submissions: RouteSubmission[]; // newest first
  mark: "form" | "waiting" | "hidden";
  feeToInvoice: boolean | null;
  smsConsent: { status: string; captured_at: string } | null; // the contact's newest text consent for status messages
  smsDnd: boolean; // Do not disturb on for texts
};

const unique = (names: string[]) => [...new Set(names)];
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const cents = (v: unknown) => (Number.isSafeInteger(v) ? (v as number) : null);

export function routeFacts(i: RouteInput): { records: FileRecords; needs: Needs; proved: Record<Phase, boolean>; facts: Omit<HeadlineFacts, "phase" | "status"> } {
  const day = (iso: string) => localDate(new Date(iso), i.timeZone);
  const inForce = i.grants.filter((g) => g.inForce);
  const application = inForce.find((g) => g.kind === "application");
  const subs = i.submissions;
  const sent = subs.filter((s) => s.submitted_at !== null);
  const offers = subs.flatMap((s) => s.offers.map((o) => ({ s, o })));
  const accepted = subs.find((s) => s.status === "accepted" || s.status === "funded") ?? offers.find(({ o }) => o.client_choice === "accepted")?.s ?? null;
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
    applicationSigned: application !== undefined,
  };
  return {
    records,
    // what each phase's records prove: the route ticks only these (fix round 1, EN654 (a))
    proved: {
      apply: records.applicationSigned,
      documents: records.itemsAccepted,
      review: i.numbers ? i.numbers.total > 0 && i.numbers.typed === i.numbers.total : i.checklistReady === true,
      lenders: records.submissionSent,
      offers: records.offerPublished || records.accepted,
      funded: records.markedFunded,
    },
    needs: phaseNeeds({
      requests: asked,
      submissions: subs.map((s) => ({ status: s.status, stips: s.stips, offers: s.offers.map((o) => ({ published: o.published_at !== null })) })),
    }),
    facts: {
      stageName: i.stage.name,
      first: i.first,
      hasContact: i.hasContact,
      business: i.business,
      amountCents: cents(i.custom.amount_requested),
      phone: i.phone,
      hasEmail: i.hasEmail,
      signedOn: application ? day(application.captured_at) : null,
      grants: inForce.map((g) => ({ label: g.label, on: day(g.captured_at) })),
      documents: {
        received: asked.filter((q) => q.status === "received").length,
        items: asked.map((q) => ({ title: q.title ?? "An item", accepted: accept(q.status) })),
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
        netCents: o.net_disbursed_cents,
        published: o.published_at !== null,
        offLink: OFF_LINK_STATUSES.includes(s.status),
        choice: o.client_choice,
        waitingItems: CLOSED_STATUSES.includes(s.status) ? 0 : s.stips.filter((t) => t.status !== "cleared").length,
      })),
      chosen: accepted?.lender ?? null,
      mark: i.mark,
      fundedOn: isDay(i.custom.funded_on) ? i.custom.funded_on : null,
      feeToInvoice: i.feeToInvoice,
      // the send gate's text consent (EN654 (d)): the newest consent for status texts granted, and texts not turned off
      textsSince: i.smsConsent?.status === "granted" && !i.smsDnd ? day(i.smsConsent.captured_at) : null,
    },
  };
}
