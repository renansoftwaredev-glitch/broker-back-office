// A funding deal's facts as lender matching reads them (Funding Task 24): the funding pack's own deal fields (packs/overlays/funding.json,
// a test ties every key), read by key. Money fields are stored in whole cents; the credit range is the pack's option string, unchanged. A
// field that is missing, or not of its type, is null, so matching says what is missing instead of guessing. Pure.
import type { DealFacts } from "./match";

// The pack field each fact reads.
export const DEAL_FACT_FIELDS = {
  product: "product",
  amount_cents: "amount_requested",
  months_in_business: "months_in_business",
  monthly_revenue_cents: "monthly_revenue_stated",
  avg_monthly_deposits_cents: "avg_monthly_deposits",
  nsfs_90d: "nsfs_90d",
  negative_days_90d: "negative_days_90d",
  avg_daily_balance_cents: "avg_daily_balance",
  positions: "positions",
  entity_type: "entity_type",
  state: "state",
  industry: "industry",
  open_bankruptcy: "open_bankruptcy",
  credit_range: "credit_range_stated",
} as const satisfies Record<Exclude<keyof DealFacts, "openSubmissionLenderIds" | "declinedLenderIds">, string>;

const cents = (v: unknown) => (Number.isSafeInteger(v) ? (v as number) : null);
const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : null);

// `open` and `declined`: the lenders of this deal's submissions (submissionLenderIds).
export function dealFacts(custom: Record<string, unknown>, open: number[], declined: number[]): DealFacts {
  const f = (fact: keyof typeof DEAL_FACT_FIELDS) => custom[DEAL_FACT_FIELDS[fact]];
  const bankruptcy = f("open_bankruptcy");
  return {
    product: text(f("product")),
    amount_cents: cents(f("amount_cents")),
    months_in_business: number(f("months_in_business")),
    monthly_revenue_cents: cents(f("monthly_revenue_cents")),
    avg_monthly_deposits_cents: cents(f("avg_monthly_deposits_cents")),
    nsfs_90d: number(f("nsfs_90d")),
    negative_days_90d: number(f("negative_days_90d")),
    avg_daily_balance_cents: cents(f("avg_daily_balance_cents")),
    positions: number(f("positions")),
    entity_type: text(f("entity_type")),
    state: text(f("state")),
    industry: text(f("industry")),
    open_bankruptcy: typeof bankruptcy === "boolean" ? bankruptcy : null,
    credit_range: text(f("credit_range")),
    openSubmissionLenderIds: open,
    declinedLenderIds: declined,
  };
}

// FR46: a declined, funded or withdrawn submission is closed (as submission_package counts them for stacking).
export const CLOSED_STATUSES: readonly string[] = ["declined", "funded", "withdrawn"];

// The lenders this deal has an open submission with, and the ones that declined it, each once.
export function submissionLenderIds(rows: { lender_id: number; status: string }[]): { open: number[]; declined: number[] } {
  const ids = (keep: (status: string) => boolean) => [...new Set(rows.filter((r) => keep(r.status)).map((r) => r.lender_id))];
  return { open: ids((s) => !CLOSED_STATUSES.includes(s)), declined: ids((s) => s === "declined") };
}

// W-1 (b), EN942 (5): on the deal's ask and in its Edit deal form. The pack's State label speaks to both pipelines in legal words ("business:
// principal place of business; …"); the file says the one state it means, plainly. The bracket shows on a small line under "State" (Details' wide labels). Any other label as the pack has it.
const STATE_WORDS: Record<string, string> = { business_funding: "The state where the business mainly works.", personal_funding: "The state where the person lives." };
export const askLabel = (key: string, label: string, pipeline: string): string =>
  key === "state" && Object.hasOwn(STATE_WORDS, pipeline) ? `State (${STATE_WORDS[pipeline]})` : label;
