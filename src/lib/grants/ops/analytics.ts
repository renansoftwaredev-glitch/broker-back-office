import { z } from "zod";
import { humanize, plural } from "@/lib/format";
import { GRANT_STAGES } from "@/lib/grants/retention";

// Grant platform Phase 5 Task 13 (spec §7): the analytics page's figures, as public.grant_ops_analytics returns them
// (supabase/migrations/20261125001300_grants_ops_analytics.sql). Every figure is a count, sum or date difference of recorded rows; nothing
// here projects, scores or predicts.

// A median over fewer applications than this lists the values instead
export const MEDIAN_MIN_N = 3;

const count = z.number().int().nonnegative();
const cents = z.number().int().nonnegative();
const month = z.string().regex(/^\d{4}-\d{2}$/);
const stage = z.enum(GRANT_STAGES);

const analytics = z.object({
  workload: z.array(z.object({ lead: z.string().nullable(), open_applications: count, open_tasks: count, overdue_tasks: count, deadlines_14_days: count })),
  throughput: z.object({
    entries: z.array(z.object({ month, stage, applications: count })),
    between: z.array(z.object({ from: stage, to: stage, days: z.array(count) })),
    review_rounds: z.array(count), // bridge B5-b: one number per application first released in the period
  }),
  compliance: z.object({
    on_time: count, late: count, deadline_unknown: count, tasks_on_time: count, tasks_late: count, tasks_open: count, tasks_closed_unticked: count,
  }),
  submitted: z.object({
    cents, submissions: count, no_amount: count,
    by_month: z.array(z.object({ month, cents, submissions: count })),
    by_funder: z.array(z.object({ funder: z.string().nullable(), cents, submissions: count })),
  }),
  awards: z.object({ awarded: count, declined: count, withdrawn: count, cents }),
  excluded_test_rows: count,
});
export type AnalyticsView = z.infer<typeof analytics>;

// The reader's answer, checked: a negative sum, a count that is not whole or a stage outside the list throws (the page's error boundary).
export const shapeAnalytics = (raw: unknown): AnalyticsView => analytics.parse(raw);

// Days between two stages (or review rounds before a release, bridge B5-b) over the applications they were counted on: "median 12 days, 7
// applications"; under MEDIAN_MIN_N the values themselves, "12 and 30 days (2 applications)". An even count takes the mean of the two middle
// values, rounded to a whole number.
export function medianLine(values: number[], unit: "day" | "round" = "day"): string {
  const n = values.length;
  if (n === 0) return "no applications";
  const sorted = [...values].sort((a, b) => a - b);
  const apps = plural(n, "application");
  if (n < MEDIAN_MIN_N) return `${sorted.join(" and ")} ${n === 1 && sorted[0] === 1 ? unit : `${unit}s`} (${apps})`;
  const half = Math.floor(n / 2);
  const median = n % 2 === 1 ? sorted[half]! : Math.round((sorted[half - 1]! + sorted[half]!) / 2);
  return `median ${plural(median, unit)}, ${apps}`;
}

// A pair of stages in words: the three pairs of the work by their names (bridge B5-a), any other by its stages
const PAIRS: Readonly<Record<string, string>> = {
  "eligibility_review drafting": "Finding and strategy", "drafting internal_review": "Writing", "internal_review client_review": "Our own review",
};
export function pairWords({ from, to }: { from: string; to: string }): string {
  const name = PAIRS[`${from} ${to}`];
  return name ? `${name} (${humanize(from).toLowerCase()} to ${humanize(to).toLowerCase()})` : `${humanize(from)} to ${humanize(to).toLowerCase()}`;
}

// The period filter (spec §7): its key, its words, and its first and last day (both included) for `today` in the client's zone; all time
// has neither. Last 3 months is this month and the two before it, so each month's figures are whole.
export const PERIODS = [["all", "All time"], ["year", "This year"], ["quarter", "Last 3 months"], ["month", "This month"]] as const;
export type PeriodKey = (typeof PERIODS)[number][0];
export function periodRange(key: PeriodKey, today: string): { from: string | null; to: string | null } {
  if (key === "all") return { from: null, to: null };
  const [year, mon] = today.split("-").map(Number) as [number, number];
  const from = key === "year" ? `${year}-01-01` : new Date(Date.UTC(year, mon - (key === "month" ? 1 : 3), 1)).toISOString().slice(0, 10);
  return { from, to: today };
}

// "2026-11" as "November 2026"
const monthFormat = /* @__PURE__ */ new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
export const monthWords = (m: string) => monthFormat.format(new Date(`${m}-01T00:00:00Z`));
