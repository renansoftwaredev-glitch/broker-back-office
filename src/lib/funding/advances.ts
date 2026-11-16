import { dayWords, plural } from "@/lib/format";
import { money } from "@/lib/funding/headline";
import { monthlyCents } from "@/lib/funding/offers";

// Task F2-D (funding F-2 spec §7): the deal's current advances and loans (public.funding_advances), filled by step 2's answers, the
// statements' payees a person adds, staff, and Mark funded (our own funding). Pure, so the deal page's card and the unit tests share it.

/** Where a row's figures came from, as staff choose it; our own funding (funded_here) is Mark funded's only. */
export const ADVANCE_SOURCES = ["client", "statements", "lender"] as const;
export type AdvanceSource = (typeof ADVANCE_SOURCES)[number] | "funded_here";
export type AdvanceRow = {
  id: number;
  lender_name: string;
  balance_cents: number | null;
  original_cents: number | null;
  payback_cents: number | null;
  payment_cents: number | null;
  payment_every: string | null;
  terms_text: string | null;
  source: AdvanceSource;
  as_of: string; // a calendar day
  status: "open" | "paid_off";
  paid_off_offer_id: number | null;
  created_by?: string | null; // who added it (null: the client's step 2); the server's only, never sent to the browser (EN918 I2's Remove)
};

/** A payee the statements show paying on a schedule that the list does not hold yet (§7.3 step 2), with what Add to the list saves. */
export type AdvanceSuggestion = { payee: string; line: string; payment_cents: number; every: "daily" | "weekly"; as_of: string };

// §7.4's words; G2: every money figure says what it is
export const ADVANCE_WORDS = {
  title: "Current advances and loans",
  lead: "What the business owes now. Lenders use this to see how much more it can take.",
  empty: "None listed. If the statements show daily or weekly payments to a lender, add them here.",
  add: "Add an advance",
  edit: "Edit",
  paidOff: "Mark paid off",
  stillOpen: "Still open", // EN918 (I1): takes back a Mark paid off done by hand
  remove: "Remove", // EN918 (I2): a row a person added by mistake
  removeAsk: (lender: string) => `Remove ${lender} from the list? Use this only for an advance added by mistake.`,
  addBalance: "add the balance with Edit", // EN918 (M5): a row with no balance yet
  addSuggestion: "Add to the list",
  suggestions: "Found in the statements",
  lender: "Lender",
  balance: "Balance now",
  balanceHint: "What is still owed today",
  balanceNeeded: "Enter what is still owed today",
  original: "Original amount, optional",
  originalHint: "What they got at the start",
  payback: "Payback amount, optional",
  paybackHint: "The total they agreed to pay back",
  payment: "Payment, optional",
  paymentHint: "One payment, as the lender takes it",
  every: "How often",
  everyNone: "Not given",
  terms: "Terms, in the lender's words (optional)",
  asOf: "As of",
  asOfHint: "The day these figures were true",
  source: "Where the figures came from",
  sources: { client: "The client told us", statements: "The bank statements", lender: "A letter or statement from the lender" } satisfies Record<(typeof ADVANCE_SOURCES)[number], string>,
  save: "Save the advance",
  saved: "Saved.",
} as const;

// a payment as a sentence says it ("$389 a business day"), as the application's PDF does
const EVERY: Record<string, string> = { daily: "a business day", weekly: "a week", every_2_weeks: "every 2 weeks", monthly: "a month" };

/**
 * One row in words (§7.4): "Summit Ridge Capital · $14,200 still owed (Dana said, Oct 30, 2026) · $389 a business day". A paid-off row says
 * by whose funding and when: `paidBy`, the lender of the offer that paid it off (Mark funded), else just the day. `first`: the client's.
 * EN918 (M5): a row with no balance yet says what to do, and our own funding with none (no offer, or no lender hub) says only that.
 */
export function advanceLine(r: AdvanceRow, first: string, paidBy: string | null): string {
  const day = dayWords(r.as_of);
  if (r.status === "paid_off") return `${r.lender_name} · ${paidBy ? `Paid off by ${paidBy}'s funding` : "Paid off"}, ${day}`;
  const payment = r.payment_cents === null ? null : `${money(r.payment_cents)} ${(r.payment_every && EVERY[r.payment_every]) || "(how often not given)"}`;
  if (r.source === "funded_here" && r.balance_cents === null) return [r.lender_name, ADVANCE_WORDS.addBalance, payment].filter(Boolean).join(" · ");
  const owed = r.balance_cents === null ? ADVANCE_WORDS.addBalance : `${money(r.balance_cents)} still owed`;
  const from = { client: `${first || "the client"} said`, statements: "from the statements", lender: "the lender's letter", funded_here: "our funding" }[r.source];
  return [r.lender_name, `${owed} (${from}, ${day})`, payment].filter(Boolean).join(" · ");
}

/**
 * §7.4's total over the open rows: "Owed now: $14,200 · about $8,169 a month in payments" (the month as monthlyCents works it out). While
 * any open row lacks its balance, its payment or (EN918 M5) only how often, the month is left out and the blanks are counted: "Owed now:
 * $14,200 (1 balance not given)", "(how often not given)".
 */
export function owedNow(rows: AdvanceRow[]): string {
  const open = rows.filter((r) => r.status === "open");
  const owed = money(open.reduce((sum, r) => sum + (r.balance_cents ?? 0), 0));
  const months = open.map((r) => monthlyCents(r.payment_cents, r.payment_every));
  const noBalance = open.filter((r) => r.balance_cents === null).length;
  const noPayment = open.filter((r) => r.payment_cents === null).length;
  const noEvery = months.filter((m) => m === null).length - noPayment; // a payment given without how often
  const blanks = [
    noBalance > 0 ? `${plural(noBalance, "balance")} not given` : null,
    noPayment > 0 ? `${plural(noPayment, "payment")} not given` : null,
    noEvery === 1 ? "how often not given" : noEvery > 1 ? `how often not given for ${noEvery} payments` : null,
  ].filter(Boolean);
  if (blanks.length > 0) return `Owed now: ${owed} (${blanks.join(", ")})`;
  if (open.length === 0) return `Owed now: ${owed}`;
  return `Owed now: ${owed} · about ${money(months.reduce<number>((sum, m) => sum + m!, 0))} a month in payments`;
}
