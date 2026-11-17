import { daysBetween, localDate } from "@/lib/time";

// Grant platform Phase 5 (spec §6): which funder-deadline notice is due. Its SQL twin is the deadline rule of public.grant_ops_daily
// (supabase/migrations/20261125000510_grants_ops_reminders_fix.sql), which keys each notice by application, deadline and this threshold.

// DEADLINE_NOTICE_DAYS, smallest first
const DEADLINE_NOTICE_DAYS = [0, 1, 3, 7, 14] as const;

// The largest threshold reached today: the smallest notice day not below the calendar days from `now` to the deadline in its zone `tz`
// (ruling T5-a; America/New_York when the record names none). Null more than 14 days out and once the deadline's day is past. `closeAt` is
// an ISO instant, or the YYYY-MM-DD close date when the time is unknown.
export function deadlineThreshold(closeAt: string, tz: string, now: Date): (typeof DEADLINE_NOTICE_DAYS)[number] | null {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(closeAt) ? closeAt : localDate(new Date(closeAt), tz);
  const days = daysBetween(localDate(now, tz), day);
  return days < 0 ? null : (DEADLINE_NOTICE_DAYS.find((t) => t >= days) ?? null);
}
