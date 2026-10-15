// Payment plans and repeating invoices (engine Task 35): the pure date and cents arithmetic. Integer cents; the editor previews with the
// same code the server saves with, and the database works the same split out again (private.installment_rows) and refuses one that does
// not add up. No server imports.
import { addDays } from "@/lib/time";

export type SplitPlan = { deposit?: { percent_bp: number }; count: number; firstDue: string; everyDays: number };
export type Installment = { seq: number; due_on: string; amount_cents: number };

export const MAX_INSTALLMENTS = 24; // [A] two years of monthly payments
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const isDay = (text: string) => DAY.test(text) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;

/** The installments of a total: the deposit first (its percent of the total, rounded half up), then `count` payments of what is left,
 *  split evenly with the remainder on the last. The deposit is due on firstDue and payment k everyDays × k later; with no deposit, the
 *  first payment is due on firstDue. They add up to the total exactly. */
export function splitInstallments(totalCents: number, plan: SplitPlan): Installment[] {
  const deposit = plan.deposit ? Math.floor((totalCents * plan.deposit.percent_bp + 5000) / 10_000) : null;
  const rest = totalCents - (deposit ?? 0);
  const each = Math.floor(rest / plan.count);
  const rows: Installment[] = deposit === null ? [] : [{ seq: 1, due_on: plan.firstDue, amount_cents: deposit }];
  for (let k = 1; k <= plan.count; k++) {
    rows.push({
      seq: rows.length + 1,
      due_on: addDays(plan.firstDue, plan.everyDays * (deposit === null ? k - 1 : k)),
      amount_cents: k === plan.count ? rest - each * (plan.count - 1) : each,
    });
  }
  return rows;
}

/** What is wrong with a split, in words, or null. */
export function splitProblem(totalCents: number, plan: SplitPlan): string | null {
  const payments = plan.count + (plan.deposit ? 1 : 0);
  if (!Number.isInteger(plan.count) || plan.count < 1 || payments < 2) return "Split it into at least 2 payments.";
  if (payments > MAX_INSTALLMENTS) return `Split it into ${MAX_INSTALLMENTS} payments or fewer.`;
  if (plan.deposit && !(Number.isInteger(plan.deposit.percent_bp) && plan.deposit.percent_bp >= 1 && plan.deposit.percent_bp <= 9900)) return "Enter a deposit from 0.01% to 99%.";
  if (!Number.isInteger(plan.everyDays) || plan.everyDays < 1 || plan.everyDays > 365) return "Enter 1 to 365 days between payments.";
  if (!isDay(plan.firstDue)) return "Enter the first due date.";
  if (splitInstallments(totalCents, plan).some((row) => row.amount_cents < 1)) return "Each payment must be at least $0.01. Use fewer payments.";
  return null;
}

// ---------------------------------------------------------------- repeating invoices

export type RepeatRule = { frequency: "weekly" | "monthly" | "yearly" | "every_n_days"; interval: number; anchor: string };

const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate(); // month 0-11

/** The n-th date of a rule (n = 0 is the anchor), counted from the anchor each time, so a monthly rule on the 31st falls on each month's
 *  last day and comes back to the 31st (private.recurring_date in the database is the same). */
export function issueDate(rule: RepeatRule, n: number): string {
  if (rule.frequency === "weekly") return addDays(rule.anchor, 7 * rule.interval * n);
  if (rule.frequency === "every_n_days") return addDays(rule.anchor, rule.interval * n);
  const [year, month, day] = rule.anchor.split("-").map(Number) as [number, number, number];
  const months = (month - 1) + n * rule.interval * (rule.frequency === "yearly" ? 12 : 1);
  const y = year + Math.floor(months / 12);
  const m = months % 12;
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(Math.min(day, daysIn(y, m))).padStart(2, "0")}`;
}

/** The shortest a period of the rule can be, in days (a month is 28 at least): a repeat is sent fewer days than this before it is due
 *  (Task 35 review M-2; private.invoices_plan_guard says the same). */
export const periodDays = (rule: Pick<RepeatRule, "frequency" | "interval">) =>
  rule.interval * (rule.frequency === "weekly" ? 7 : rule.frequency === "monthly" ? 28 : rule.frequency === "yearly" ? 365 : 1);

/** The rule's first date after `after`. */
export function nextIssueDate(rule: RepeatRule, after: string): string {
  if (!Number.isInteger(rule.interval) || rule.interval < 1) throw new RangeError("interval");
  for (let n = 0; ; n++) {
    const date = issueDate(rule, n);
    if (date > after) return date;
  }
}
