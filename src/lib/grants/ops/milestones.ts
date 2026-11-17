import { zonedInstant, zonedParts } from "@/lib/grants/time";
import { addDays } from "@/lib/time";
import type { MilestoneKind } from "./contract";

// Grant platform Phase 5 (spec §5.2): the milestone plan from a funder deadline. Its SQL twin is private.grant_milestone_dates
// (supabase/migrations/20261125000200_grants_ops_milestones.sql); the unit and pgTAP tests plan the same three deadlines.

// The words after "Grant milestone: " in a milestone's CRM task title. The title never names the grant or the company (spec §5.2).
export const MILESTONE_WORDS: Record<MilestoneKind, string> = {
  client_documents: "client documents due",
  internal: "internal review done",
  client_approval: "client approval received",
  submit_by: "submit by",
  follow_up: "funder follow-up",
  report_due: "award report due",
};

// MILESTONE_PLAN: days before the deadline (Q3 default, ruling P5-7).
const PLAN: readonly (readonly [MilestoneKind, number])[] = [["client_documents", 14], ["internal", 7], ["client_approval", 4], ["submit_by", 2]];
const UNKNOWN_TIME_PLAN_HOUR = "09:00";

// Each planned milestone still ahead of `now`, on its calendar day in the grant's zone at the deadline's wall time (17:00 stays 17:00 across
// a clock change); 09:00 when the deadline time is unknown. No date plans nothing (GR502).
// Callers pass the funder's deadline as effectiveDeadline (src/lib/grants/status.ts) gives it, the agency's approved review first (ruling
// T2-b; the TS twin of private.grant_ops_deadline): closeAt = e?.at, closeTz = e?.tz ?? close_tz ?? "America/New_York", basis = e?.basis ??
// "unknown", closeDate = close_date. `rolling` only explains a missing date (as in deadlineWords), so any date plans.
export function milestonePlan(input: {
  closeAt: string | null;
  closeDate: string | null;
  closeTz: string;
  basis: "stated" | "source_default" | "unknown";
  rolling: boolean;
  now: Date;
}): { kind: MilestoneKind; dueAt: string; offsetDays: number }[] | { error: "GR502" } {
  const { closeAt, closeDate, closeTz, basis, now } = input;
  const from = basis === "unknown" ? closeDate && { date: closeDate, time: UNKNOWN_TIME_PLAN_HOUR } : closeAt && zonedParts(closeAt, closeTz);
  if (!from) return { error: "GR502" };
  const seconds = basis === "unknown" ? 0 : Date.parse(closeAt!) % 60_000; // zonedParts keeps whole minutes; zone offsets are whole minutes
  return PLAN.map(([kind, offsetDays]) => ({
    kind,
    offsetDays,
    dueAt: new Date(zonedInstant(addDays(from.date, -offsetDays), from.time, closeTz).getTime() + seconds).toISOString(),
  })).filter((m) => Date.parse(m.dueAt) > now.getTime());
}
