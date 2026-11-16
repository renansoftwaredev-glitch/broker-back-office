import { DEMO_WORDS } from "@/lib/demo/words";
import { dayWords } from "@/lib/format";
import { cap, money } from "@/lib/funding/headline";
import { addDays } from "@/lib/time";

// Task F2-F (funding F-2 spec §10, D7): renewals at a fixed 50% paid down. The counting of payments lives in SQL (private.funded_paid_down,
// G4); this is the twin of the percent and the words the Funded block, the headline and Funding HQ show. Pure, so they and the tests share it.

/** C569 [A]: a balance the lender confirmed counts for the renewal email this many days. */
export const CONFIRMED_DAYS = 30;
// Funding HQ lists a renewal check from this many days ahead [A] (funding_hq_route); the headline names the step from then too
const HQ_DAYS_AHEAD = 30;

/** paid × 10000 over the payback, half up (G3); null without a payback above 0. SQL twin: private.paid_down_bp, pinned by paid-down.json. */
export function paidDownBp(paid: number | null, payback: number | null): number | null {
  if (paid === null || payback === null || payback <= 0 || paid < 0) return null;
  return Math.floor((2 * paid * 10_000 + payback) / (2 * payback));
}

// shown as a whole percent rounded down, so the words never say 50% before the point is reached (G3 tests the point on integers)
const pct = (bp: number) => Math.floor(bp / 100);

/** Our funding's row as the deal page reads it (public.deal_renewal's paid). basis null: no estimate (no payment, payback or How often). */
export type PaidDown = {
  basis: "estimate" | "confirmed" | "paid_off" | null;
  paid_bp: number | null;
  paid_cents: number | null;
  payback_cents: number | null;
  balance_cents: number | null;
  as_of: string; // the day of the balance: the funded day until the lender's figure is confirmed
  lender: string;
};
/** public.deal_renewal: the paid down, whether the renewal is due (C569), the renewal deal naming this file, the funding a renewal renews. */
export type DealRenewal = {
  paid: (PaidDown & { advance_id: number }) | null;
  due: boolean;
  renewal: { id: number; name: string } | null;
  of: { id: number; funded_on: string | null; lender: string | null } | null;
};
/** Why the renewal email cannot go to the deal's contact, or "ok". */
export type EmailState = "ok" | "no_consent" | "no_address" | "no_contact" | "demo";

// §10.4's words
export const RENEWAL_WORDS = {
  title: "Paid down",
  confirm: "Confirm the balance",
  balance: (lender: string) => `Balance ${lender} gave you`,
  balanceHint: "What the business still owes on our funding",
  asOf: "As of",
  hint: "Ask the lender before you contact the client.",
  save: "Save the balance",
  email: (first: string) => `Email ${first} about a renewal`,
  start: "Start the renewal",
  open: "Open the renewal",
  confirmFirst: (lender: string) => `Confirm the balance with ${lender} first.`,
  under: (lender: string) => `${lender}'s confirmed balance is under 50% paid down. Email about a renewal once it reaches 50%.`,
} as const;

/** The block's first line (§10.4): the estimate labelled as one, the lender's figure with its day, paid off, or why there is none. */
export function paidDownLine(p: PaidDown | null, lender: string): string {
  if (p?.basis === "estimate" && p.paid_bp !== null) return `About ${pct(p.paid_bp)}% paid down · an estimate from the offer's payments, not the lender's figure.`;
  if (p?.basis === "confirmed" && p.balance_cents !== null) {
    const said = `${lender} confirmed a ${money(p.balance_cents)} balance on ${dayWords(p.as_of)}.`;
    return p.paid_bp === null ? said : `${pct(p.paid_bp)}% paid down · ${said}`;
  }
  if (p?.basis === "paid_off") return `Paid off, ${dayWords(p.as_of)}.`;
  return `Cannot estimate: the offer has no payment and how often. Ask ${lender} for the balance.`;
}

export const pointLine = (checkOn: string | null) =>
  `Lenders often look at a renewal at 50% paid down.${checkOn ? ` Renewal check: ${dayWords(checkOn)}.` : ""}`;

/** Funding HQ's row (§10.2): "about 34% paid down (estimate)", "61% paid down (Harbor confirmed Mar 2, 2027)", or nothing to say. */
export function hqPaidDown(r: { paid_bp: number | null; basis: "estimate" | "confirmed" | null; confirmed_on: string | null; lender: string | null }): string | null {
  if (r.paid_bp === null) return null;
  if (r.basis === "estimate") return `about ${pct(r.paid_bp)}% paid down (estimate)`;
  if (r.basis === "confirmed" && r.confirmed_on) return `${pct(r.paid_bp)}% paid down (${r.lender ?? "the lender"} confirmed ${dayWords(r.confirmed_on)})`;
  return null;
}

const EMAIL_WHY: Record<Exclude<EmailState, "ok">, (who: string) => string> = {
  no_consent: (who) => `${cap(who)} has not agreed to emails about other funding. Call instead.`,
  no_address: (who) => `${cap(who)} has no email address. Call instead.`,
  no_contact: () => "Add a contact to this deal to email about a renewal.",
  demo: () => DEMO_WORDS.noLive,
};

/**
 * The renewal's next step (G1), for the block's primary button and the funded headline: once a renewal deal names the file, open it; once
 * the renewal is due (C569), email the contact (or call, with why the email cannot go); else confirm the balance with the lender, with
 * why the email waits (a balance confirmed in the last 30 days under 50%: ask again later); the headline says that step only once the
 * renewal check is within HQ's 30 days, so a file just funded is not told to call the lender. Personal funding gets neither email nor a
 * renewal deal (G5): only the balance. Our funding's row missing (a file funded before F2-D): Start the renewal only.
 */
export function renewalStep(s: {
  paid: PaidDown | null;
  due: boolean;
  renewal: { id: number; name: string } | null;
  checkOn: string | null;
  first: string;
  lender: string;
  business: boolean;
  email: EmailState;
  today: string;
}): { primary: "email" | "confirm" | "start" | "open"; next: string | null; why: string | null } {
  if (s.renewal) return { primary: "open", next: "Renewal started as a new deal.", why: null };
  if (!s.business) return { primary: "confirm", next: null, why: null };
  if (s.paid === null) return { primary: "start", next: null, why: null };
  const who = s.first || "the client";
  if (s.due) {
    return s.email === "ok"
      ? { primary: "email", next: `Email ${who} about a renewal next.`, why: null }
      : { primary: "start", next: `Call ${who} about a renewal next.`, why: EMAIL_WHY[s.email](who) };
  }
  const recent = s.paid.basis === "confirmed" && s.paid.as_of >= addDays(s.today, -CONFIRMED_DAYS);
  const day = s.checkOn !== null && s.checkOn <= addDays(s.today, HQ_DAYS_AHEAD) ? dayWords(s.checkOn) : null;
  if (recent) return { primary: "confirm", next: day && `Renewal check ${day}: ask ${s.lender} for the balance again then.`, why: RENEWAL_WORDS.under(s.lender) };
  return { primary: "confirm", next: day && `Renewal check ${day}: confirm the balance with ${s.lender} first.`, why: RENEWAL_WORDS.confirmFirst(s.lender) };
}
