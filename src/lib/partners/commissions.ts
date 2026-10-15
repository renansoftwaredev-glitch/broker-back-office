import { formatMoney } from "@/lib/money";
import { csvCell } from "@/lib/payments/invoice-list";

// Partner commissions and payouts (Task 94d; spec §11): the words staff and partners read, and the two spreadsheets. Partners read amounts
// and words only (EN182): never a rate, a fee, a base, a deal value or a payout's reference. Client-safe (no server imports).

export type LineKind = "earned" | "reversal" | "adjustment";
export type LineStatus = "pending" | "approved" | "paid" | "void";
export type OnFile = { agreement: boolean; w9: boolean; tin: boolean };

export const PAYOUT_METHODS = [
  ["check", "Check"],
  ["ach", "Bank transfer (ACH)"],
  ["wire", "Wire"],
  ["other", "Other"],
] as const;
export const methodWord = (method: string) => PAYOUT_METHODS.find(([k]) => k === method)?.[1] ?? method;

const PARTNER_WORDS: Record<LineStatus, string> = { pending: "In review", approved: "Approved", paid: "Paid", void: "Cancelled" };
const STAFF_WORDS: Record<LineStatus, string> = { pending: "To approve", approved: "Approved", paid: "Paid", void: "Cancelled" };

/** One line's word. A reversal (a paid fee was voided later) reads Reversed for the partner until it is cancelled. */
export function lineWord(line: { kind: string; status: string }, who: "partner" | "staff"): string {
  const status = line.status as LineStatus;
  if (line.kind === "reversal" && status !== "void") {
    if (who === "partner") return "Reversed";
    return status === "pending" ? "Reversal to approve" : `Reversal ${STAFF_WORDS[status].toLowerCase()}`;
  }
  return (who === "partner" ? PARTNER_WORDS : STAFF_WORDS)[status] ?? line.status;
}

/** What a line is about: the business the partner typed, or "Adjustment" (fix round 1, I2: never its reason). */
export const lineName = (line: { kind: string; business: string | null }): string => (line.kind === "adjustment" || !line.business ? "Adjustment" : line.business);

/** A rate in words, for staff (partners never see it). */
export function rateWords(rule: { kind: string; rate_bp: number | null; flat_cents: number | null } | null): string {
  if (!rule) return "No rate set";
  return rule.kind === "percent" ? `${(rule.rate_bp ?? 0) / 100}% of the fee` : `${formatMoney(rule.flat_cents ?? 0)} for each paid fee`;
}

/** What a payout still needs (staff words), from partner_documents_on_file. A partner who earns no commission is never paid. */
export function onFileWords(f: OnFile | undefined, earns: boolean): { ready: boolean; words: string } {
  const on = f ?? { agreement: false, w9: false, tin: false };
  if (!earns) return { ready: false, words: on.agreement ? "Agreement signed" : "Agreement not signed" };
  const missing = [!on.agreement && "the agreement", !on.w9 && "the W-9", !on.tin && "the taxpayer ID"].filter((m): m is string => !!m);
  if (missing.length === 0) return { ready: true, words: "Ready for payouts" };
  const list = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} and ${missing.at(-1)}`;
  return { ready: false, words: `Needs ${list}` };
}

// Dollars with cents, a minus sign for a reversal; written raw, since a signed number is not a formula.
const amount = (cents: number) => ({ raw: (cents < 0 ? "-" : "") + (Math.abs(cents) / 100).toFixed(2) });
const csv = (rows: (string | number | null | { raw: string })[][]) =>
  rows.map((row) => row.map((v) => (v !== null && typeof v === "object" ? v.raw : csvCell(v))).join(",")).join("\r\n") + "\r\n";

export type EarningsLine = { date: string; business: string | null; kind: string; amount_cents: number; status: string; paid_on: string | null };

/** The partner's statement: one row per line and a total of the lines not cancelled. */
export function earningsCsv(lines: EarningsLine[]): string {
  const total = lines.filter((l) => l.status !== "void").reduce((sum, l) => sum + l.amount_cents, 0);
  return csv([
    ["Date", "Business", "Amount", "Status", "Paid on"],
    ...lines.map((l) => [l.date, lineName(l), amount(l.amount_cents), lineWord(l, "partner"), l.paid_on ?? ""]),
    ["Total", "", amount(total), "", ""],
  ]);
}

/** The year-end report: the total paid to each partner in the year, by name, and whether a taxpayer ID is on file (never its digits). */
export function yearEndCsv(year: number, partners: { name: string; code: string; paid_cents: number; payouts: number; tin: boolean }[]): string {
  return csv([
    ["Partner", "Partner code", `Paid in ${year}`, "Payouts", "Taxpayer ID on file"],
    ...[...partners].sort((a, b) => a.name.localeCompare(b.name)).map((p) => [p.name, p.code, amount(p.paid_cents), p.payouts, p.tin ? "Yes" : "No"]),
  ]);
}

/** The person who signs in for a partner, as the database reads it: the lowest id (C53). */
export const firstPerson = <T extends { id: number }>(users: T[]): T | null => users.reduce<T | null>((a, u) => (a === null || u.id < a.id ? u : a), null);

type PaidReferral = { id: number; business_name: string; partner_id: number; opportunity_id: number | null };

/** Paid fees of an earning partner's referral with no live line, for the catch-up list: `open` (credit given or Earns commission switched on
 *  after the fee was paid), and `cancelled`: a line staff cancelled on purpose, with the newest reason, set apart so it does not ask again
 *  and again (C55). */
export function paidWithoutLine<R extends PaidReferral>(
  referrals: R[],
  earning: Set<number>,
  paidDeals: Set<number | null>,
  live: Set<number | null>,
  voids: { referral_id: number | null; void_reason: string | null; created_at: string }[],
): { open: R[]; cancelled: (R & { reason: string })[] } {
  const missing = referrals.filter((r) => earning.has(r.partner_id) && r.opportunity_id && paidDeals.has(r.opportunity_id) && !live.has(r.id));
  const reason = (id: number) =>
    voids.filter((v) => v.referral_id === id && v.void_reason).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]?.void_reason ?? null;
  const open: R[] = [];
  const cancelled: (R & { reason: string })[] = [];
  for (const r of missing) {
    const why = reason(r.id);
    if (why === null) open.push(r);
    else cancelled.push({ ...r, reason: why });
  }
  return { open, cancelled };
}
