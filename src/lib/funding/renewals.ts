import { DEMO_WORDS } from "@/lib/demo/words";
import { dayWords } from "@/lib/format";
import { cap, type HeadlineAction, money } from "@/lib/funding/headline";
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

/**
 * Our funding's row as the deal page reads it (public.deal_renewal's paid). basis null: no estimate (no payment, payback or How often).
 * paid_pct: the whole percent shown, paid × 100 over the payback rounded down, worked out from the integers in SQL (fix round 1, M3), so
 * the words never say 50% before the point is reached.
 */
export type PaidDown = {
  basis: "estimate" | "confirmed" | "paid_off" | null;
  paid_bp: number | null;
  paid_pct: number | null;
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
  under: (lender: string) => `${cap(lender)}'s confirmed balance is under 50% paid down. Email about a renewal once it reaches 50%.`, // EN929: "the lender" too
  addPayback: "Add the payback to our funding's row under Current advances to see how far it is paid down.", // fix round 1 (I1)
} as const;

/**
 * The block's first line (§10.4): the estimate labelled as one, the lender's figure with its day, paid off, or why there is none: no row of
 * ours on the file (fix round 1, M9), no payback on it (no offer, or no lender hub, I1), or no payment and How often on the offer.
 */
export function paidDownLine(p: PaidDown | null, lender: string): string {
  if (p === null) return "There is no record of our funding's payments on this file.";
  if (p.basis === "estimate" && p.paid_pct !== null) return `About ${p.paid_pct}% paid down · an estimate from the offer's payments, not the lender's figure.`;
  if (p.basis === "confirmed" && p.balance_cents !== null) {
    const said = `${cap(lender)} confirmed a ${money(p.balance_cents)} balance on ${dayWords(p.as_of)}.`; // EN929: "the lender" without a funded submission
    return p.paid_pct === null ? said : `${p.paid_pct}% paid down · ${said}`;
  }
  if (p.basis === "paid_off") return `Paid off, ${dayWords(p.as_of)}.`;
  if (!((p.payback_cents ?? 0) > 0)) return "Cannot estimate: our funding's row has no payback.";
  return `Cannot estimate: the offer has no payment and how often. Ask ${lender} for the balance.`;
}

export const pointLine = (checkOn: string | null) =>
  `Lenders often look at a renewal at 50% paid down.${checkOn ? ` Renewal check: ${dayWords(checkOn)}.` : ""}`;

/** Funding HQ's row (§10.2): "about 34% paid down (estimate)", "61% paid down (Harbor confirmed Mar 2, 2027)", or nothing to say. */
export function hqPaidDown(r: { paid_pct: number | null; basis: "estimate" | "confirmed" | null; confirmed_on: string | null; lender: string | null }): string | null {
  if (r.paid_pct === null) return null;
  if (r.basis === "estimate") return `about ${r.paid_pct}% paid down (estimate)`;
  if (r.basis === "confirmed" && r.confirmed_on) return `${r.paid_pct}% paid down (${r.lender ?? "the lender"} confirmed ${dayWords(r.confirmed_on)})`;
  return null;
}

const EMAIL_WHY: Record<Exclude<EmailState, "ok">, (who: string) => string> = {
  no_consent: (who) => `${cap(who)} has not agreed to emails about other funding. Call instead.`,
  no_address: (who) => `${cap(who)} has no email address. Call instead.`,
  no_contact: () => "Add a contact to this deal to email about a renewal.",
  demo: () => DEMO_WORDS.noLive,
};

export type RenewalStep = { primary: "email" | "confirm" | "start" | "open"; next: string | null; act: boolean; why: string | null };

/**
 * The renewal's next step (G1), for the block's primary button and the funded headline (`next`, with an action only when `act`). Once a
 * renewal deal names the file, open it; once the renewal is due (C569), email the contact (or call, with why the email cannot go); else
 * confirm the balance with the lender, with why the email waits (a balance confirmed in the last 30 days, not after today, under 50%: ask
 * again later). The headline names that step only once the renewal check is within HQ's 30 days; before then it says the check day, with no
 * action (fix round 1, M8). Without the lender hub, or with no row of ours, only Start the renewal and no email words (I1, M9); with the hub
 * and no payback on our row, where to add it (I1). Personal funding gets neither email nor a renewal deal (G5): only the balance.
 */
export function renewalStep(s: {
  paid: PaidDown | null;
  due: boolean;
  renewal: { id: number; name: string } | null;
  checkOn: string | null;
  first: string;
  lender: string;
  business: boolean;
  hub: boolean;
  email: EmailState;
  today: string;
}): RenewalStep {
  if (s.renewal) return { primary: "open", next: "Renewal started as a new deal.", act: true, why: null };
  const day = s.checkOn ? dayWords(s.checkOn) : null;
  const quiet = { next: day && `Renewal check ${day}.`, act: false };
  if (!s.hub || s.paid === null) return { primary: "start", ...quiet, why: null };
  if (!s.business) return { primary: "confirm", ...quiet, why: null };
  const who = s.first || "the client";
  if (s.due) {
    return s.email === "ok"
      ? { primary: "email", next: `Email ${who} about a renewal next.`, act: true, why: null }
      : { primary: "start", next: `Call ${who} about a renewal next.`, act: true, why: EMAIL_WHY[s.email](who) };
  }
  if (!((s.paid.payback_cents ?? 0) > 0)) return { primary: "confirm", ...quiet, why: RENEWAL_WORDS.addPayback };
  const recent = s.paid.basis === "confirmed" && s.paid.as_of >= addDays(s.today, -CONFIRMED_DAYS) && s.paid.as_of <= s.today;
  const why = recent ? RENEWAL_WORDS.under(s.lender) : RENEWAL_WORDS.confirmFirst(s.lender);
  if (!day || s.checkOn! > addDays(s.today, HQ_DAYS_AHEAD)) return { primary: "confirm", ...quiet, why };
  return {
    primary: "confirm",
    next: recent ? `Renewal check ${day}: ask ${s.lender} for the balance again then.` : `Renewal check ${day}: confirm the balance with ${s.lender} first.`,
    act: true,
    why,
  };
}

/**
 * The funded headline's renewal sentence and its action (null: nothing to say): the block for the step (#renewal); a call when the email
 * cannot go and the contact has a phone (fix round 1, M6: the action matches "Call Dana"), else words that match Start the renewal (fix round 2,
 * EN929); the renewal deal itself once started (M7).
 */
export function renewalHeadline(step: RenewalStep, who: string, phone: string | null): { next: string; action: HeadlineAction | null } | null {
  if (step.next === null) return null;
  if (!step.act) return { next: step.next, action: null };
  if (step.primary === "start" && !phone) return { next: `Start the renewal once ${who} says yes.`, action: { key: "renewal", label: RENEWAL_WORDS.start } };
  const action: HeadlineAction =
    step.primary === "open"
      ? { key: "renewal_deal", label: RENEWAL_WORDS.open }
      : step.primary === "email"
        ? { key: "renewal", label: RENEWAL_WORDS.email(who) }
        : step.primary === "start"
          ? { key: "call", label: `Call ${who} · ${phone}` }
          : { key: "renewal", label: RENEWAL_WORDS.confirm };
  return { next: step.next, action };
}
