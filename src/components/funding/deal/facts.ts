// The funding deal page's records, read once into what the route (phases.ts) and the headline card (headline.ts) take (F1-6a). Pure: the
// page loads the rows; this only reads them. Dates come in as stored (timestamps, or "YYYY-MM-DD" for date fields) and leave as the
// client's own calendar days.
import type { HeadlineFacts } from "@/lib/funding/headline";
import { type FileRecords, type Needs, phaseNeeds } from "@/lib/funding/phases";
import { localDate } from "@/lib/time";

const FINAL: readonly string[] = ["declined", "funded", "withdrawn"];
const OFF_LINK: readonly string[] = ["declined", "withdrawn"];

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
  business: string;
  phone: string | null;
  hasEmail: boolean;
  custom: Record<string, unknown>;
  grants: { kind: string; label: string; captured_at: string; inForce: boolean }[]; // newest first
  requests: { status: string; title: string }[]; // on the links still on
  numbers: { typed: number; total: number } | null;
  hub: boolean;
  fits: string[];
  submissions: RouteSubmission[]; // newest first
  mark: "form" | "waiting" | "hidden";
  feeToInvoice: boolean | null;
};

const unique = (names: string[]) => [...new Set(names)];
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const cents = (v: unknown) => (Number.isSafeInteger(v) ? (v as number) : null);

export function routeFacts(i: RouteInput): { records: FileRecords; needs: Needs; facts: Omit<HeadlineFacts, "phase" | "status"> } {
  const day = (iso: string) => localDate(new Date(iso), i.timeZone);
  const inForce = i.grants.filter((g) => g.inForce);
  const application = inForce.find((g) => g.kind === "application");
  const subs = i.submissions;
  const sent = subs.filter((s) => s.submitted_at !== null);
  const offers = subs.flatMap((s) => s.offers.map((o) => ({ s, o })));
  const accepted = subs.find((s) => s.status === "accepted" || s.status === "funded") ?? offers.find(({ o }) => o.client_choice === "accepted")?.s ?? null;
  const asked = i.requests;
  const accept = (status: string) => status === "accepted" || status === "done"; // an authorization asked on the link is "done" once given
  const firstSent = sent.map((s) => s.submitted_at!).sort()[0] ?? null;
  return {
    records: {
      lost: i.stage.kind === "lost",
      markedFunded: i.dealStatus === "won",
      accepted: accepted !== null,
      offerPublished: offers.some(({ s, o }) => o.published_at !== null && !OFF_LINK.includes(s.status)),
      submissionSent: sent.length > 0,
      itemsAccepted: asked.length > 0 && asked.every((q) => accept(q.status)),
      applicationSigned: application !== undefined,
    },
    needs: phaseNeeds({
      requests: asked,
      submissions: subs.map((s) => ({ status: s.status, stips: s.stips, offers: s.offers.map((o) => ({ published: o.published_at !== null })) })),
    }),
    facts: {
      stageName: i.stage.name,
      first: i.first,
      business: i.business,
      amountCents: cents(i.custom.amount_requested),
      phone: i.phone,
      hasEmail: i.hasEmail,
      signedOn: application ? day(application.captured_at) : null,
      grants: inForce.map((g) => ({ label: g.label, on: day(g.captured_at) })),
      documents: {
        asked: asked.length,
        accepted: asked.filter((q) => accept(q.status)).length,
        received: asked.filter((q) => q.status === "received").length,
        titles: asked.map((q) => q.title),
      },
      numbers: i.numbers,
      hub: i.hub,
      fits: i.fits,
      packaged: unique(subs.filter((s) => s.status === "packaged").map((s) => s.lender)),
      open: unique(sent.filter((s) => !FINAL.includes(s.status)).map((s) => s.lender)),
      sent: { names: unique(sent.map((s) => s.lender)), firstOn: firstSent ? day(firstSent) : null },
      offers: offers.map(({ s, o }) => ({
        lender: s.lender,
        netCents: o.net_disbursed_cents,
        published: o.published_at !== null,
        offLink: OFF_LINK.includes(s.status),
        choice: o.client_choice,
        waitingItems: FINAL.includes(s.status) ? 0 : s.stips.filter((t) => t.status !== "cleared").length,
      })),
      chosen: accepted?.lender ?? null,
      mark: i.mark,
      fundedOn: isDay(i.custom.funded_on) ? i.custom.funded_on : null,
      feeToInvoice: i.feeToInvoice,
    },
  };
}
