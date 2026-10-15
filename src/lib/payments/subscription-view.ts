// How a subscription at the payment provider is said on screen (Task 37): its state as a chip's words and tone, and what comes next, in
// words. No server imports: the contact page's list and the Payments page's table read it.
import type { ChipTone } from "@/components/ui/chip";
import { dayWords } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { isPaymentProvider, PROVIDER_NAMES } from "./capabilities";

export const SUBSCRIPTION_VIEW_COLUMNS =
  "id, contact_id, provider, status, description, amount_cents, amount_varies, interval, interval_count, next_charge_on, trial_ends_on, cancel_at_period_end, canceled_at";
export type SubscriptionView = {
  id: number;
  contact_id: number | null;
  provider: string;
  status: string;
  description: string | null;
  amount_cents: number;
  amount_varies: boolean; // a metered or tiered price: no fixed amount
  interval: string;
  interval_count: number;
  next_charge_on: string | null;
  trial_ends_on: string | null;
  cancel_at_period_end: boolean;
  canceled_at: string | null;
};

export const planName = (s: Pick<SubscriptionView, "description">) => s.description ?? "Subscription";
export const providerName = (key: string) => (isPaymentProvider(key) ? PROVIDER_NAMES[key] : key);

const UNITS: Record<string, string> = { day: "day", week: "week", month: "month", year: "year" };
const EVERY_ONE: Record<string, string> = { day: "daily", week: "weekly", month: "monthly", year: "yearly" };
/**
 * "$49.00 a month" ("a month" joined by a non-breaking space, so a narrow cell never splits it; re-review N-4), "$120.00 every 3 months";
 * for a metered or tiered price (never $0.00) "Varies, monthly", "Varies, every 2 weeks".
 */
export function priceWords(s: Pick<SubscriptionView, "amount_cents" | "amount_varies" | "interval" | "interval_count">): string {
  const unit = UNITS[s.interval] ?? s.interval;
  if (s.interval_count > 1) return `${s.amount_varies ? "Varies," : formatMoney(s.amount_cents)} every ${s.interval_count} ${unit}s`;
  return s.amount_varies ? `Varies, ${EVERY_ONE[s.interval] ?? `each ${unit}`}` : `${formatMoney(s.amount_cents)} a ${unit}`;
}

/** A running subscription can be cancelled here (owners and admins, at a provider that cancels). */
export const subscriptionRunning = (s: Pick<SubscriptionView, "status">) => ["trialing", "active", "past_due", "unpaid", "paused", "incomplete"].includes(s.status);

/** The chip: words first, colour second. "Ends Nov 3" for one set to end at its period's end. */
export function subscriptionState(s: SubscriptionView): { words: string; tone: ChipTone } {
  if (s.status === "canceled") return { words: "Cancelled", tone: "neutral" };
  if (s.cancel_at_period_end) return { words: s.next_charge_on ? `Ends ${dayWords(s.next_charge_on).replace(/, \d{4}$/, "")}` : "Ending", tone: "warning" };
  switch (s.status) {
    case "active":
      return { words: "Active", tone: "success" };
    case "trialing":
      return { words: "Trial", tone: "info" };
    case "past_due":
      return { words: "Past due", tone: "danger" };
    case "unpaid":
      return { words: "Unpaid", tone: "danger" };
    case "paused":
      return { words: "Paused", tone: "neutral" };
    default:
      return { words: "Not started", tone: "neutral" }; // incomplete: its first payment is not made yet
  }
}

/** What happens next, in words: "renews Nov 12, 2026", "trial until …", "no charge after …", "ended …". */
export function nextWords(s: SubscriptionView, timeZone: string): string {
  if (s.status === "canceled") return s.canceled_at ? `ended ${dayWords(new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(s.canceled_at)))}` : "ended";
  if (!s.next_charge_on) return "no next charge";
  if (s.cancel_at_period_end) return `no charge after ${dayWords(s.next_charge_on)}`;
  if (s.status === "trialing") return `trial until ${dayWords(s.trial_ends_on ?? s.next_charge_on)}`;
  if (s.status === "past_due" || s.status === "unpaid") return "the last payment failed";
  if (s.status === "active") return `renews ${dayWords(s.next_charge_on)}`;
  return `period ends ${dayWords(s.next_charge_on)}`;
}

/** The Payments table's "Next charge" cell. */
export function nextChargeCell(s: SubscriptionView): string {
  if (s.status === "canceled" || s.cancel_at_period_end || !s.next_charge_on) return "None";
  if (s.status === "past_due" || s.status === "unpaid") return "Not paid yet";
  return dayWords(s.next_charge_on);
}
