// Grant platform Phase 5 (spec §6): which funder-deadline notice is due. Its SQL twin is the deadline rule of public.grant_ops_daily
// (supabase/migrations/20261125000500_grants_ops_reminders.sql), which keys each notice by application, deadline and this threshold.

// DEADLINE_NOTICE_DAYS, smallest first
const DEADLINE_NOTICE_DAYS = [0, 1, 3, 7, 14] as const;

// The largest threshold reached today: the smallest notice day not below the UTC calendar days from `now` to the deadline. Null more than
// 14 days out and once the deadline's day is past. `closeAt` is an ISO instant, or a YYYY-MM-DD date when the time is unknown.
export function deadlineThreshold(closeAt: string, now: Date): (typeof DEADLINE_NOTICE_DAYS)[number] | null {
  const day = (d: Date) => Date.parse(d.toISOString().slice(0, 10));
  const days = (day(new Date(closeAt)) - day(now)) / 86_400_000;
  return days < 0 ? null : (DEADLINE_NOTICE_DAYS.find((t) => t >= days) ?? null);
}
