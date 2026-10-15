// Invoice money (engine Task 34b), pure and in integer cents: the totals of lines with a discount, a coupon and tax rates; the next late
// fee due; whether a coupon applies. No server imports: the invoice editor works its totals out as you type with the same code the server
// saves with. The database checks that a saved invoice's parts add up (private.invoices_money_guard) and charges late fees with
// private.late_fee_due, which follows lateFeeDue line for line. There is no processing-charge input: nothing adds a surcharge (M23).
import { formatMoney } from "@/lib/money";

export type Line = { description: string; quantity: number /* whole, 1-9999 */; unit_cents: number; taxable: boolean };
export type Discount = { kind: "percent"; bp: number /* 10% = 1000 */ } | { kind: "fixed"; cents: number };
export type TaxRate = { label: string; rate_ppm: number /* 8.875% = 88,750 */ };
export type LateFeePolicy = ({ kind: "flat"; cents: number } | { kind: "percent"; bp: number }) & {
  grace_days: number;
  every_days?: number | null; // null: charged once
  max_count?: number | null; // with every_days
  cap_cents?: number | null; // all late fees on one invoice together
  since?: string; // set by the server: the policy applies to invoices sent at or after it (Task 34b review I-1)
};
export type Coupon = {
  kind: "percent" | "fixed";
  value: number; // basis points or cents
  active: boolean;
  starts_on: string | null;
  ends_on: string | null;
  max_redemptions: number | null;
  limit_per_contact: number | null;
};
export type Totals = { subtotal: number; discount: number; coupon: number; taxes: (TaxRate & { cents: number })[]; tax: number; total: number };

// n / d rounded half up, for n >= 0 and d > 0, in exact integers.
const halfUp = (n: bigint, d: bigint): bigint => (BigInt(2) * n + d) / (BigInt(2) * d);

const off = (amount: number, d: Discount | null | undefined): number => {
  if (!d || amount <= 0) return 0;
  const cents = d.kind === "percent" ? Number(halfUp(BigInt(amount) * BigInt(d.bp), BigInt(10_000))) : d.cents;
  return Math.min(Math.max(cents, 0), amount);
};

/**
 * The invoice discount comes off the subtotal, then the coupon off what is left. Each tax rate applies to the taxed lines after both (the
 * discounts spread over the lines by their share of the subtotal), worked out exactly and rounded half up once per rate. With
 * taxInclusive the prices already hold the tax: each rate's part is base × rate / (1 + all rates), and the total is not raised by it.
 */
export function invoiceTotals(input: { lines: Line[]; discount?: Discount | null; coupon?: Discount | null; taxes: TaxRate[]; taxInclusive?: boolean }): Totals {
  const subtotal = input.lines.reduce((sum, line) => sum + line.quantity * line.unit_cents, 0);
  const taxed = input.lines.filter((line) => line.taxable).reduce((sum, line) => sum + line.quantity * line.unit_cents, 0);
  const discount = off(subtotal, input.discount);
  const coupon = off(subtotal - discount, input.coupon);
  const after = BigInt(subtotal - discount - coupon);
  const all = BigInt(input.taxes.reduce((sum, rate) => sum + rate.rate_ppm, 0));
  const taxes = input.taxes.map((rate) => {
    if (subtotal === 0 || taxed === 0) return { ...rate, cents: 0 };
    // taxed × after / subtotal is the taxed base; × rate / 1e6, or / (1e6 + all rates) when the prices include the tax
    const n = BigInt(taxed) * after * BigInt(rate.rate_ppm);
    const d = BigInt(subtotal) * (input.taxInclusive ? BigInt(1_000_000) + all : BigInt(1_000_000));
    return { ...rate, cents: Number(halfUp(n, d)) };
  });
  const tax = taxes.reduce((sum, rate) => sum + rate.cents, 0);
  return { subtotal, discount, coupon, taxes, tax, total: subtotal - discount - coupon + (input.taxInclusive ? 0 : tax) };
}

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

/**
 * The next late fee due on an invoice now (0: none): nothing while the days late are within the grace days; then one fee, or with
 * every_days one more each every_days, up to max_count; a percent of what is still due (half up) or a flat amount; never past the cap
 * less what was charged. chargedCount counts every late fee made for the invoice (a waived, voided one is not charged again);
 * chargedCents only the ones not void. As private.late_fee_due.
 */
export function lateFeeDue(input: { due: number; dueOn: string; today: string; policy: LateFeePolicy; chargedCount: number; chargedCents: number }): number {
  const { policy } = input;
  const late = dayNumber(input.today) - dayNumber(input.dueOn);
  if (input.due <= 0 || late <= policy.grace_days) return 0;
  const steps = policy.every_days ? Math.min(1 + Math.floor((late - policy.grace_days - 1) / policy.every_days), policy.max_count ?? 1) : 1;
  if (input.chargedCount >= steps) return 0;
  let fee = policy.kind === "flat" ? policy.cents : Number(halfUp(BigInt(input.due) * BigInt(policy.bp), BigInt(10_000)));
  if (policy.cap_cents != null) fee = Math.min(fee, policy.cap_cents - input.chargedCents);
  return Math.max(fee, 0);
}

export const percentWords = (bp: number) => `${(bp / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
export const rateWords = (ppm: number) => `${(ppm / 10_000).toLocaleString("en-US", { maximumFractionDigits: 4 })}%`;

/** The policy in one sentence, for the settings and the editor's note. */
export function lateFeeWords(p: LateFeePolicy): string {
  const what = p.kind === "flat" ? formatMoney(p.cents) : `${percentWords(p.bp)} of the amount still due`;
  const when = p.grace_days === 0 ? "the day after the due date" : `${p.grace_days} day${p.grace_days === 1 ? "" : "s"} after the due date`;
  const again = p.every_days ? `, then every ${p.every_days} day${p.every_days === 1 ? "" : "s"}, at most ${p.max_count ?? 1} times` : "";
  const cap = p.cap_cents != null ? `${again ? " and" : ", at most"} ${formatMoney(p.cap_cents)} in all` : "";
  return `${what}, ${when}${again}${cap}`;
}

/** Whether a coupon applies today (the client's local day), as public.coupon_redeem decides it. */
export function couponApplies(c: Coupon, ctx: { today: string; redemptions: number; contactRedemptions: number }): boolean {
  if (!c.active) return false;
  if (c.starts_on && ctx.today < c.starts_on) return false;
  if (c.ends_on && ctx.today > c.ends_on) return false;
  if (c.max_redemptions != null && ctx.redemptions >= c.max_redemptions) return false;
  if (c.limit_per_contact != null && ctx.contactRedemptions >= c.limit_per_contact) return false;
  return true;
}

/** A typed coupon code, as codes are kept (capitals), or null when it cannot be one. */
export function couponCode(typed: string): string | null {
  const code = typed.trim().toUpperCase();
  return /^[A-Z0-9_-]{2,30}$/.test(code) ? code : null;
}

/** A coupon as the discount it gives. */
export const couponDiscount = (c: Pick<Coupon, "kind" | "value">): Discount => (c.kind === "percent" ? { kind: "percent", bp: c.value } : { kind: "fixed", cents: c.value });
