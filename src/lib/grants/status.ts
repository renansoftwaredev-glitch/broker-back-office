// What a grant shows as its status, how its deadline reads, and whether there is time to prepare (spec section 6, F2, F4, R3).
// Pure: no I/O, and `now` is always passed in.
import { DAY_MS, localDate } from "@/lib/time";
import { dateWords, unknownTimeWindow, zonedInstant, zonedWords } from "./time";

export { unknownTimeWindow, zonedInstant };

export type BaseStatus = "open" | "upcoming" | "closed" | "historical" | "program_only";
export type Verification = "verified" | "stale" | "unreviewed" | "no_close_date" | "closes_today_time_unknown" | "test_data";
export type StatusInput = {
  record_type: "opportunity" | "program"; source_key: string; source_status: string; data_origin: "live" | "simulated" | "fixture";
  close_date: string | null; close_at: string | null; close_tz: string | null; close_time_basis: "stated" | "source_default" | "unknown"; rolling: boolean;
  archive_date: string | null; last_verified_at: string | null; review_state: "pending" | "approved" | "rejected" | null; recheck_due: string | null;
  reviewed_deadline?: { at: string; tz: string } | null; // from the approved requirement review; when present it wins as "stated"
};

export const STATUS_WORDS: Readonly<Record<BaseStatus | "unverified" | "test_data", string>> = {
  open: "Open", upcoming: "Upcoming", closed: "Closed", historical: "Historical", program_only: "Program only",
  unverified: "Unverified", test_data: "Test data: not a real funding opportunity",
};

const STALE_MS = 72 * 3_600_000;

// The deadline instant when one is known: the reviewed (funder-stated) deadline first, then close_at.
const deadlineAt = (r: Pick<StatusInput, "close_at" | "close_time_basis"> & { reviewed_deadline?: StatusInput["reviewed_deadline"] }): Date | null =>
  r.reviewed_deadline ? new Date(r.reviewed_deadline.at) : r.close_time_basis !== "unknown" && r.close_at ? new Date(r.close_at) : null;

// Where the deadline puts a posted grant: open, closed, or (inside the unknown-time window) unverified-today.
function byDeadline(r: StatusInput, now: Date): { underlying: BaseStatus; reason: string | null; verification: Verification | null } {
  const at = deadlineAt(r);
  if (at) return { underlying: now > at ? "closed" : "open", reason: null, verification: null };
  if (r.close_date) {
    const { start, end } = unknownTimeWindow(r.close_date);
    if (now < start) return { underlying: "open", reason: null, verification: null };
    if (now <= end) return { underlying: "open", reason: "closes today, time unknown", verification: "closes_today_time_unknown" };
    return { underlying: "closed", reason: null, verification: null };
  }
  if (r.rolling) return { underlying: "open", reason: null, verification: null };
  return { underlying: "open", reason: "no close date stated", verification: "no_close_date" };
}

export function grantStatus(r: StatusInput, now: Date): { shown: BaseStatus | "unverified" | "test_data"; underlying: BaseStatus; reason: string | null; verification: Verification } {
  let underlying: BaseStatus;
  let reason: string | null = null;
  let verification: Verification | null = null;

  if (r.record_type === "program") underlying = "program_only";
  else if (r.source_status === "archived" || (r.archive_date !== null && r.archive_date <= localDate(now, "America/New_York"))) underlying = "historical";
  else if (r.source_status === "forecasted" || r.source_status === "upcoming") underlying = "upcoming";
  else if (r.source_status === "posted" || r.source_status === "open") ({ underlying, reason, verification } = byDeadline(r, now));
  else underlying = "closed";

  if (r.data_origin !== "live") return { shown: "test_data", underlying, reason: STATUS_WORDS.test_data, verification: "test_data" };

  // Freshness: API data goes stale after 72 hours; a staff record needs an approved review that is not past its re-check.
  if (!verification) {
    if (r.source_key === "staff") {
      if (r.review_state !== "approved" || (r.recheck_due !== null && new Date(r.recheck_due) < now)) {
        verification = "unreviewed";
        reason = r.review_state !== "approved" ? "staff record not approved" : "re-check is due";
      }
    } else if (r.last_verified_at === null || now.getTime() - new Date(r.last_verified_at).getTime() > STALE_MS) {
      verification = "stale";
      reason = "last verified more than 72 hours ago";
    }
  }

  // A passed deadline, an archive or a program listing cannot be undone by stale data, so only open and upcoming give way.
  const unsure = verification !== null && (underlying === "open" || underlying === "upcoming");
  return { shown: unsure ? "unverified" : underlying, underlying, reason: verification ? reason : null, verification: verification ?? "verified" };
}

export function deadlineWords(r: Pick<StatusInput, "close_date" | "close_at" | "close_tz" | "close_time_basis">, sourceName: string): string {
  if (r.close_time_basis !== "unknown" && r.close_at) {
    const when = zonedWords(new Date(r.close_at), r.close_tz ?? "America/New_York");
    return `Closes ${when} (${r.close_time_basis === "stated" ? "stated by the funder" : `${sourceName} default, cited`})`;
  }
  return r.close_date ? `Closes ${dateWords(r.close_date)}; time not stated` : "No close date stated";
}

// A warning only (R3): whole days to the deadline (or to the unknown-time window's start, so the count never runs long) against the
// days the application needs. Enough: on track. At least half: tight. Less: not enough time. No deadline, or one passed: no level.
export function readiness(r: Pick<StatusInput, "close_date" | "close_at" | "close_time_basis">, prepDays: number, now: Date): { level: "on_track" | "tight" | "not_enough_time" | null; daysLeft: number | null } {
  const target = r.close_time_basis !== "unknown" && r.close_at ? new Date(r.close_at) : r.close_date ? unknownTimeWindow(r.close_date).start : null;
  if (!target) return { level: null, daysLeft: null };
  const daysLeft = Math.floor((target.getTime() - now.getTime()) / DAY_MS);
  if (target < now) return { level: null, daysLeft };
  return { level: daysLeft >= prepDays ? "on_track" : daysLeft >= prepDays / 2 ? "tight" : "not_enough_time", daysLeft };
}
