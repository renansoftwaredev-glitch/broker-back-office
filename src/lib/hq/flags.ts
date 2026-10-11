import { daysBetween } from "@/lib/time";

// Agency HQ thresholds. Each constant sits beside its basis, so one edit changes the rule.

// A client with no lead for this many days gets "No new leads". Assumption: the churn signal "call volume drops" ([A] in
// workflows.md 6.2) has no published number. It must stay at or below the lead history agency_hq_summary reads (61 days back, about
// 60 days): a client with no lead in that window shows last_lead_on null, which flags, so a larger value here would flag too early.
export const NO_LEADS_DAYS = 14;
// "No new leads" waits until a client has been live this many days, so a new client is not flagged for having no leads yet. Assumption.
export const LIVE_DAYS = 30;
// "Overdue work" fires when the oldest overdue task is due more than this many days before today. Assumption.
export const OVERDUE_DAYS = 3;
// "Renewal due" fires from the day a billing term ends back to this many days before. workflows.md 6.1 (spec §3).
export const RENEWAL_DAYS = 30;
// "Onboarding slow" fires once this many business days have passed since the start without a go-live. Basis: the vendor's 5 to 10
// business-day onboarding target, [S18] in workflows.md; the limit is the slow end of that range.
export const GO_LIVE_BUSINESS_DAYS = 10;

export const BILLING_STATUSES = ["active", "past_due", "paused", "canceled"] as const;
export type BillingStatus = (typeof BILLING_STATUSES)[number];
export const isBillingStatus = (value: string): value is BillingStatus => BILLING_STATUSES.some((status) => status === value);

// The eight flags, in the order they are shown.
export type FlagKey =
  | "no_leads"
  | "overdue_work"
  | "sync_failed"
  | "funding_stuck"
  | "workflow_failing"
  | "payment_problem"
  | "renewal_due"
  | "onboarding_slow";

export const FLAG_LABELS: Record<FlagKey, string> = {
  no_leads: "No new leads",
  overdue_work: "Overdue work",
  sync_failed: "Sync failed",
  funding_stuck: "Funding files stuck",
  workflow_failing: "Workflow failing",
  payment_problem: "Payment problem",
  renewal_due: "Renewal due",
  onboarding_slow: "Onboarding slow",
};

// What clientFlags reads from one row of agency_hq_summary. Dates are "YYYY-MM-DD" in the client's own time zone. The billing
// fields are null for staff and for a client with no billing record.
export type FlagInput = {
  client_since: string;
  last_lead_on: string | null;
  oldest_overdue_on: string | null;
  last_sync_status: string | null;
  // Open funding files with at least one stuck reason (src/lib/funding/hq.ts stuckReasons); a count only, never money (spec §9.3)
  funding_stuck: number;
  // What in the client's workflows waits for a person (agency_hq_summary, engine Task 16): failed runs, runs a loop guard paused, starts
  // the 10-runs-a-day guard refused in the last 24 hours, broken connections a live workflow needs, stopped schedules, stalled runs and
  // events set aside in the last 24 hours. A count only.
  workflow_problems: number;
  billing_status: BillingStatus | null;
  term_ends_on: string | null;
  started_on: string | null;
  went_live_on: string | null;
};

// True when at least `target` Monday-to-Friday dates fall after `start` and on or before `end`. Stops counting at `target`.
// ponytail: no holiday calendar, so a public holiday counts as a business day. Add a holiday list if the flag fires early around one.
function businessDaysReach(start: string, end: string, target: number): boolean {
  const startDay = new Date(`${start}T00:00:00Z`).getUTCDay(); // 0 is Sunday, 6 is Saturday
  const span = daysBetween(start, end);
  let count = 0;
  for (let i = 1; i <= span && count < target; i++) {
    const day = (startDay + i) % 7;
    if (day !== 0 && day !== 6) count++;
  }
  return count >= target;
}

// The flags that apply to one client on `today` (the client's own local date), in FLAG_LABELS order. The three billing flags need a
// billing record, so they never fire for staff or for a client without one. A canceled client gets no flags.
export function clientFlags(summary: FlagInput, today: string): FlagKey[] {
  const { billing_status: billing } = summary;
  // A canceled client has churned: it is not waiting on anyone, and the owner archives it. (AF30)
  if (billing === "canceled") return [];
  const flags: FlagKey[] = [];

  // Live since the go-live date. Without one, a client being onboarded (a start date, no go-live) is not live yet, and any other client
  // (no billing record, or a record with neither date) is live since it was added.
  const live = summary.went_live_on ?? (summary.started_on === null ? summary.client_since : null);
  if (live !== null && daysBetween(live, today) >= LIVE_DAYS && (summary.last_lead_on === null || daysBetween(summary.last_lead_on, today) >= NO_LEADS_DAYS)) {
    flags.push("no_leads");
  }
  if (summary.oldest_overdue_on !== null && daysBetween(summary.oldest_overdue_on, today) > OVERDUE_DAYS) flags.push("overdue_work");
  if (summary.last_sync_status === "failed") flags.push("sync_failed");
  if (summary.funding_stuck > 0) flags.push("funding_stuck");
  // A product fact, like a failed sync: one problem is enough (spec §9).
  if (summary.workflow_problems > 0) flags.push("workflow_failing");
  if (billing === "past_due") flags.push("payment_problem");

  if (billing !== null && summary.term_ends_on !== null) {
    const left = daysBetween(today, summary.term_ends_on);
    if (left >= 0 && left <= RENEWAL_DAYS) flags.push("renewal_due");
  }
  if (billing !== null && summary.started_on !== null && summary.went_live_on === null && businessDaysReach(summary.started_on, today, GO_LIVE_BUSINESS_DAYS)) {
    flags.push("onboarding_slow");
  }
  return flags;
}
