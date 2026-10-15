"use client";

import { FormError, SelectField, TextField } from "@/components/text-field";
import type { PlanInput, RepeatPlanRow, SplitPlanRow } from "@/lib/actions/payments";
import { formatMoney, toCents } from "@/lib/money";
import { issueDate, type RepeatRule, splitInstallments, splitProblem } from "@/lib/payments/schedule";
import { addDays } from "@/lib/time";

// The invoice editor's "How it is paid" (engine Task 35): one payment; split into payments (an optional deposit percent, then a number of
// payments, the first due date and the days between), with the amounts and dates the customer will see before it is sent; or repeat
// (every N weeks, months, years or days, an end, how many days before each due date it is sent), with the next invoices' dates and
// amounts. The amounts are worked out with the code the server saves with (schedule.ts); the database splits the same way.
// Task 36: an estimate names how it is paid once accepted: one payment or a split whose dates count from the day it is accepted
// (`fromAcceptance`: no first due date to choose; the table says "When accepted" and "N days after"), never a repeat.

export type PlanState = {
  kind: "one" | "split" | "repeat";
  deposit: boolean;
  depositPct: string;
  count: string;
  firstDue: string;
  everyDays: string;
  frequency: RepeatRule["frequency"];
  interval: string;
  ends: "never" | "after" | "on";
  maxCount: string;
  endsOn: string;
  sendBefore: string;
};

export function initialPlan(split: SplitPlanRow | null, repeat: RepeatPlanRow | null, firstDue: string): PlanState {
  return {
    kind: split ? "split" : repeat ? "repeat" : "one",
    deposit: split ? !!split.deposit_bp : true,
    depositPct: split?.deposit_bp ? String(split.deposit_bp / 100) : "30",
    count: String(split?.count ?? 2),
    firstDue: split?.first_due ?? firstDue,
    everyDays: String(split?.every_days ?? 30),
    frequency: repeat?.frequency ?? "monthly",
    interval: String(repeat?.interval ?? 1),
    ends: repeat?.max_count ? "after" : repeat?.ends_on ? "on" : "never",
    maxCount: String(repeat?.max_count ?? 12),
    endsOn: repeat?.ends_on ?? "",
    sendBefore: String(repeat?.send_days_before ?? 7),
  };
}

/** What the editor sends (actions/payments.ts PlanInput). */
export function planInput(p: PlanState): PlanInput {
  if (p.kind === "split") return { kind: "split", deposit: p.deposit ? p.depositPct : "", count: p.count, first_due: p.firstDue, every_days: p.everyDays };
  if (p.kind === "repeat") return { kind: "repeat", frequency: p.frequency, interval: p.interval, ends: p.ends, max_count: p.maxCount, ends_on: p.endsOn, send_days_before: p.sendBefore };
  return { kind: "one" };
}

const whole = (typed: string) => (/^\d{1,4}$/.test(typed.trim()) ? Number(typed) : 0);
const day = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
export const dayWords = (date: string) => (/^\d{4}-\d{2}-\d{2}$/.test(date) ? day.format(new Date(`${date}T00:00:00Z`)) : date);

// An estimate's split has no first due date to choose (its dates count from the day it is accepted): any day stands in for the preview
const ANY_DAY = "2000-01-01";

/** The split as the editor reads it now: the payments, or what is wrong. */
export function splitPreview(p: PlanState, totalCents: number) {
  const bp = p.deposit ? toCents(p.depositPct.trim().replace(/%$/, "")) : null;
  const plan = { ...(p.deposit && { deposit: { percent_bp: bp ?? 0 } }), count: whole(p.count), firstDue: p.firstDue, everyDays: whole(p.everyDays) };
  const problem = splitProblem(totalCents, plan);
  if (problem) return { problem, rows: [] };
  const rows = splitInstallments(totalCents, plan).map((row) => ({
    ...row,
    label: p.deposit && row.seq === 1 ? `Deposit (${(bp! / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%)` : `Payment ${row.seq} of ${plan.count + (p.deposit ? 1 : 0)}`,
  }));
  return { problem: null, rows };
}

const UNIT: Record<RepeatRule["frequency"], [string, string]> = { weekly: ["week", "weeks"], monthly: ["month", "months"], yearly: ["year", "years"], every_n_days: ["day", "days"] };
const every = (p: PlanState) => {
  const n = whole(p.interval) || 1;
  const [one, many] = UNIT[p.frequency];
  return n === 1 ? `every ${one}` : `every ${n} ${many}`;
};

/** The repeat as the editor reads it now: the next three invoices (due, sent, amount) and its end in words. The coupon comes off while
 *  its duration lasts (the first only, some months from the first due date, or every one). */
export function repeatPreview(p: PlanState, firstDue: string, amounts: { first: number; withCoupon: number; plain: number }, coupon: { code: string; duration: string; duration_months: number | null } | null) {
  const rule: RepeatRule = { frequency: p.frequency, interval: whole(p.interval) || 1, anchor: firstDue };
  const before = whole(p.sendBefore);
  const until = !coupon || coupon.duration === "once" ? null : coupon.duration === "forever" ? "9999-12-31" : issueDate({ frequency: "monthly", interval: coupon.duration_months ?? 1, anchor: firstDue }, 1);
  const count = p.ends === "after" ? whole(p.maxCount) : null;
  const rows = [0, 1, 2]
    .map((n) => issueDate(rule, n))
    .filter((due, n) => (count === null || n < count) && (p.ends !== "on" || !p.endsOn || n === 0 || due <= p.endsOn))
    .map((due, n) => ({ due, sent: n === 0 ? "Now" : dayWords(addDays(due, -before)), amount: n === 0 ? amounts.first : until && due < until ? amounts.withCoupon : amounts.plain }));
  const end =
    p.ends === "after" && count && count >= 2 ? `${count} invoices in all, the last due ${dayWords(issueDate(rule, count - 1))}.` : p.ends === "on" && p.endsOn ? `The last one is due on or before ${dayWords(p.endsOn)}.` : "It repeats until you stop it.";
  const couponWords = coupon ? (coupon.duration === "once" ? ` Coupon ${coupon.code} comes off the first one only.` : coupon.duration === "forever" ? ` Coupon ${coupon.code} comes off every one.` : ` Coupon ${coupon.code} comes off the ones due in its first ${coupon.duration_months} months.`) : "";
  return { rows, words: `${end}${couponWords} Trifecta sends each one by email on its day.`, every: every(p) };
}

/** The plan in one sentence for the totals column (announced politely). */
export function planSummary(p: PlanState, totalCents: number, fromAcceptance = false): string | null {
  if (p.kind === "split") {
    const { problem, rows } = splitPreview(fromAcceptance ? { ...p, firstDue: ANY_DAY } : p, totalCents);
    if (problem || rows.length === 0) return null;
    const [first, ...rest] = rows;
    const same = rest.every((row) => row.amount_cents === rest[0]!.amount_cents);
    const then = same ? `then ${rest.length} of ${formatMoney(rest[0]!.amount_cents)}` : `then ${rest.length} more`;
    if (fromAcceptance) return `If accepted, in ${rows.length} payments: ${formatMoney(first!.amount_cents)} due that day, ${then}, ${whole(p.everyDays)} days apart.`;
    return `In ${rows.length} payments: ${formatMoney(first!.amount_cents)} due ${dayWords(first!.due_on)}, ${then}.`;
  }
  if (p.kind === "repeat") return `Repeats ${every(p)}. The first goes now; Trifecta sends the next ones.`;
  return null;
}

type Props = {
  plan: PlanState;
  onChange: (next: Partial<PlanState>) => void;
  totalCents: number;
  firstDue: string; // the due date field's (repeat)
  repeatAmounts: { first: number; withCoupon: number; plain: number };
  coupon: { code: string; duration: string; duration_months: number | null } | null;
  canRepeat: boolean; // a fee invoice is never repeated, nor an estimate
  fromAcceptance?: boolean; // Task 36: an estimate's split, counted from the day it is accepted
  fieldErrors: Record<string, string>;
};

export function PlanFields({ plan, onChange, totalCents, firstDue, repeatAmounts, coupon, canRepeat, fromAcceptance = false, fieldErrors }: Props) {
  const kinds = (["one", "split", "repeat"] as const).filter((kind) => kind !== "repeat" || canRepeat);
  const split = plan.kind === "split" ? splitPreview(fromAcceptance ? { ...plan, firstDue: ANY_DAY } : plan, totalCents) : null;
  const repeat = plan.kind === "repeat" ? repeatPreview(plan, firstDue, repeatAmounts, coupon) : null;
  const error = (key: string) => fieldErrors[`plan.${key}`] ?? null;
  // review M-6: the field the split's problem is about points to it (aria-describedby) and is marked invalid
  const problemOf = split?.problem ? (/deposit/i.test(split.problem) ? "deposit" : /days between/i.test(split.problem) ? "every" : /due date/i.test(split.problem) ? "first" : "count") : null;
  const named = (field: "deposit" | "count" | "first" | "every") => (problemOf === field ? "plan-problem" : undefined);
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-1.5 text-sm font-medium">{fromAcceptance ? "If it is accepted, it is paid in" : "How it is paid"}</legend>
      <div className="inline-flex w-fit flex-wrap overflow-hidden rounded-md border border-input">
        {kinds.map((kind) => (
          <label key={kind} className="flex min-h-9 cursor-pointer items-center border-r border-input px-3 text-sm font-medium last:border-r-0 has-[:checked]:bg-primary has-[:checked]:text-primary-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring">
            <input type="radio" name="plan-kind" value={kind} className="sr-only" checked={plan.kind === kind} onChange={() => onChange({ kind })} />
            {kind === "one" ? "One payment" : kind === "split" ? "Split into payments" : "Repeat"}
          </label>
        ))}
      </div>

      {plan.kind === "split" && split && (
        <div className="flex flex-col gap-3 rounded-md border bg-muted/40 p-4">
          <label className="flex min-h-6 w-fit items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={plan.deposit} onChange={(e) => onChange({ deposit: e.target.checked })} />
            Take a deposit
          </label>
          <div className={`grid grid-cols-2 items-start gap-3 ${fromAcceptance ? "sm:grid-cols-[minmax(0,7rem)_minmax(0,9rem)_minmax(0,8rem)]" : "sm:grid-cols-[minmax(0,7rem)_minmax(0,9rem)_minmax(0,11rem)_minmax(0,8rem)]"}`}>
            {plan.deposit && (
              <TextField label="Deposit (%)" id="plan-deposit" inputMode="decimal" autoComplete="off" value={plan.depositPct} onChange={(e) => onChange({ depositPct: e.target.value })} error={error("deposit")} errorId={named("deposit")} />
            )}
            <TextField label={plan.deposit ? "Payments after it" : "Number of payments"} id="plan-count" inputMode="numeric" autoComplete="off" value={plan.count} onChange={(e) => onChange({ count: e.target.value })} error={error("count")} errorId={named("count")} />
            {!fromAcceptance && (
              <TextField label={plan.deposit ? "Deposit due" : "First payment due"} id="plan-first-due" type="date" value={plan.firstDue} onChange={(e) => onChange({ firstDue: e.target.value })} error={error("first_due")} errorId={named("first")} />
            )}
            <TextField label="Days between" id="plan-every" inputMode="numeric" autoComplete="off" value={plan.everyDays} onChange={(e) => onChange({ everyDays: e.target.value })} error={error("every_days")} errorId={named("every")} />
          </div>
          {split.problem ? (
            <p id="plan-problem" role="status" className="text-sm text-destructive">
              {split.problem}
            </p>
          ) : (
            <table className="w-full overflow-hidden rounded-md border bg-card text-sm">
              <caption className="pb-1.5 text-left text-sm font-medium">The payments the customer sees</caption>
              <thead className="bg-muted/60 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left font-medium">Payment</th>
                  <th scope="col" className="px-3 py-2 text-left font-medium">Due</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {split.rows.map((row, i) => (
                  <tr key={row.seq} className="border-t">
                    <td className="px-2.5 py-2 sm:px-3">{row.label}</td>
                    <td className="px-2.5 py-2 whitespace-nowrap sm:px-3">{fromAcceptance ? (i === 0 ? "When accepted" : `${i * whole(plan.everyDays)} days after`) : dayWords(row.due_on)}</td>
                    <td className="px-2.5 py-2 text-right whitespace-nowrap tabular-nums sm:px-3">{formatMoney(row.amount_cents)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-semibold">
                  <td colSpan={2} className="px-3 py-2">In all</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMoney(totalCents)}</td>
                </tr>
              </tfoot>
            </table>
          )}
          <p className="meta">
            {fromAcceptance ? "The dates count from the day the customer accepts. " : ""}Each payment is its own invoice with its own Pay button. The invoice is paid when every payment is. A late fee, if you charge one, is on the late payment only.
          </p>
        </div>
      )}

      {plan.kind === "repeat" && repeat && (
        <div className="flex flex-col gap-3 rounded-md border bg-muted/40 p-4">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
            <div className="w-24">
              <TextField label="Every" id="plan-interval" inputMode="numeric" autoComplete="off" value={plan.interval} onChange={(e) => onChange({ interval: e.target.value })} error={error("interval")} />
            </div>
            <div className="w-36">
              <SelectField label="How often" id="plan-frequency" value={plan.frequency} onChange={(e) => onChange({ frequency: e.target.value as RepeatRule["frequency"] })}>
                <option value="weekly">Week</option>
                <option value="monthly">Month</option>
                <option value="yearly">Year</option>
                <option value="every_n_days">Days</option>
              </SelectField>
            </div>
            <div className="w-44">
              <TextField label="Send each one" hint="Days before it is due" id="plan-before" inputMode="numeric" autoComplete="off" value={plan.sendBefore} onChange={(e) => onChange({ sendBefore: e.target.value })} error={error("send_days_before")} />
            </div>
          </div>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-sm font-medium">It ends</legend>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              {(["never", "after", "on"] as const).map((end) => (
                <label key={end} className="flex min-h-6 items-center gap-2 text-sm">
                  <input type="radio" name="plan-ends" value={end} className="size-4" checked={plan.ends === end} onChange={() => onChange({ ends: end })} />
                  {end === "never" ? "Never" : end === "after" ? "After a number of invoices" : "On a date"}
                </label>
              ))}
            </div>
            {plan.ends === "after" && (
              <div className="w-40">
                <TextField label="Invoices in all" id="plan-max" inputMode="numeric" autoComplete="off" value={plan.maxCount} onChange={(e) => onChange({ maxCount: e.target.value })} error={error("max_count")} />
              </div>
            )}
            {plan.ends === "on" && (
              <div className="w-44">
                <TextField label="Last day" id="plan-ends-on" type="date" value={plan.endsOn} onChange={(e) => onChange({ endsOn: e.target.value })} error={error("ends_on")} />
              </div>
            )}
          </fieldset>
          <table className="w-full overflow-hidden rounded-md border bg-card text-sm">
            <caption className="pb-1.5 text-left text-sm font-medium">The next invoices</caption>
            <thead className="bg-muted/60 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">Due</th>
                <th scope="col" className="px-3 py-2 text-left font-medium">Sent</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {repeat.rows.map((row) => (
                <tr key={row.due} className="border-t">
                  <td className="px-2.5 py-2 whitespace-nowrap sm:px-3">{dayWords(row.due)}</td>
                  <td className="px-2.5 py-2 whitespace-nowrap sm:px-3">{row.sent}</td>
                  <td className="px-2.5 py-2 text-right whitespace-nowrap tabular-nums sm:px-3">{formatMoney(row.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="meta">{repeat.words}</p>
        </div>
      )}
      <FormError id="plan-error" message={fieldErrors.plan ?? null} />
    </fieldset>
  );
}
