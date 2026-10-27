// Task R6c-4 (lead engine spec rev 8 "Pilot gates"; Rulings EN417, EN420; EN428 C22; carry C226): gate 2's cohort is the leads behind a
// domain's first 1,000 outreach sends. Each lead matures 10 business days after its last step or its stop (EN428 C22: from each lead's own,
// not the first email; a lead whose step was held and then ended matures from when it ended), counted with R6b-2's business-day helper across
// DST. The gate is judged once every lead has matured: at least 2 positive replies and at least 1 booked call.
import { addBusinessDays } from "@/lib/time/business-days";

export const MATURE_BUSINESS_DAYS = 10;
export const GATE2_POSITIVE = 2;
export const GATE2_BOOKED = 1;

/** When a cohort lead matures: 10 business days after its last step or its stop, in `zone`, at the same wall-clock time. */
export const leadMaturesAt = (lastStepOrStopAt: Date, zone: string): Date => addBusinessDays(lastStepOrStopAt, MATURE_BUSINESS_DAYS, zone);

export type CohortLead = { matured: boolean; positive: boolean; booked: boolean };

export function gate2(cohort: CohortLead[]): "pending" | "pass" | "fail" {
  if (cohort.length === 0 || cohort.some((l) => !l.matured)) return "pending";
  const positive = cohort.filter((l) => l.positive).length;
  const booked = cohort.filter((l) => l.booked).length;
  return positive >= GATE2_POSITIVE && booked >= GATE2_BOOKED ? "pass" : "fail";
}

/** A cohort lead as outreach_gates_read gives it: its last step or stop (null while its sequence runs), a positive reply, a booked call. */
export type CohortRow = { contact_id: number; last_at: string | null; positive: boolean; booked: boolean };

/** The cohort at `now`, and the day it will be judged once every sequence has ended (the latest maturity), else null. */
export function cohortOf(rows: CohortRow[], zone: string, now: Date): { leads: CohortLead[]; judgedOn: Date | null } {
  const matures = rows.map((r) => (r.last_at === null ? null : leadMaturesAt(new Date(r.last_at), zone)));
  const leads = rows.map((r, i) => ({ matured: matures[i] !== null && matures[i]! <= now, positive: r.positive, booked: r.booked }));
  const judgedOn = matures.length > 0 && matures.every((m) => m !== null) ? new Date(Math.max(...matures.map((m) => m!.getTime()))) : null;
  return { leads, judgedOn };
}
