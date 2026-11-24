// What a grant shows as its status, how its deadline reads, and whether there is time to prepare (spec section 6, F2, F4, R3).
// Pure: no I/O, and `now` is always passed in.
import { plural } from "@/lib/format";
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

type DeadlineFields = Pick<StatusInput, "close_date" | "close_at" | "close_time_basis"> & Partial<Pick<StatusInput, "close_tz" | "rolling" | "reviewed_deadline">>;

// The deadline instant when one is known: the reviewed (funder-stated) deadline first, then close_at. grantStatus, deadlineWords and
// readiness all read it, so they agree.
export function effectiveDeadline(r: DeadlineFields): { at: Date; tz: string | null; basis: "stated" | "source_default" } | null {
  if (r.reviewed_deadline) return { at: new Date(r.reviewed_deadline.at), tz: r.reviewed_deadline.tz, basis: "stated" };
  return r.close_time_basis !== "unknown" && r.close_at ? { at: new Date(r.close_at), tz: r.close_tz ?? null, basis: r.close_time_basis } : null;
}

// Where the deadline puts a posted grant: open, closed, or (inside the unknown-time window) unverified-today.
function byDeadline(r: StatusInput, now: Date): { underlying: BaseStatus; reason: string | null; verification: Verification | null } {
  const at = effectiveDeadline(r)?.at;
  // Closed at the instant itself, and on an unparseable instant (NaN makes every comparison false).
  if (at) return { underlying: now < at ? "open" : "closed", reason: null, verification: null };
  if (r.close_date) {
    const { start, end } = unknownTimeWindow(r.close_date);
    if (now < start) return { underlying: "open", reason: null, verification: null };
    if (now <= end) return { underlying: "open", reason: "closes today, time unknown", verification: "closes_today_time_unknown" };
    return { underlying: "closed", reason: null, verification: null };
  }
  if (r.rolling) return { underlying: "open", reason: null, verification: null };
  return { underlying: "open", reason: "no close date stated", verification: "no_close_date" };
}

/** Phase 3 Task 45 (spec §4.9's source map): a status that reads as posted, open by its deadline. The California Grants Portal's own word is active. */
export const readsAsPosted = (r: Pick<StatusInput, "source_key" | "source_status">): boolean =>
  r.source_status === "posted" || r.source_status === "open" || (r.source_key === "ca_grants_portal" && r.source_status === "active");

// Callers never render `underlying` ("last seen ...") when shown is "test_data".
export function grantStatus(r: StatusInput, now: Date): { shown: BaseStatus | "unverified" | "test_data"; underlying: BaseStatus; reason: string | null; verification: Verification } {
  let underlying: BaseStatus;
  let reason: string | null = null;
  let verification: Verification | null = null;
  let unknownStatus = false;

  if (r.record_type === "program") underlying = "program_only";
  else if (r.source_status === "archived" || (r.archive_date !== null && r.archive_date <= localDate(now, "America/New_York"))) underlying = "historical";
  else if (r.source_status === "forecasted" || r.source_status === "upcoming") underlying = "upcoming";
  else if (readsAsPosted(r)) ({ underlying, reason, verification } = byDeadline(r, now));
  else if (r.source_status === "closed") underlying = "closed";
  else {
    underlying = "closed"; // stays non-open for gating, but we do not know the status, so it is never shown as Closed
    unknownStatus = true;
  }

  if (r.data_origin !== "live") return { shown: "test_data", underlying, reason: STATUS_WORDS.test_data, verification: "test_data" };

  // Freshness: API data goes stale after 72 hours; a staff record needs an approved review that is not past its re-check.
  if (!verification) {
    if (r.source_key === "staff") {
      if (r.review_state !== "approved" || r.recheck_due === null || !(new Date(r.recheck_due) >= now)) {
        verification = "unreviewed";
        // Task 22: the Finder shows a pending one as "Unverified: awaiting review" (spec §9.7)
        reason = r.review_state === "pending" ? "awaiting review" : r.review_state === "rejected" ? "rejected in review" : r.review_state !== "approved" ? "staff record not approved" : "re-check is due";
      }
    } else if (r.last_verified_at === null || !(now.getTime() - new Date(r.last_verified_at).getTime() <= STALE_MS)) {
      verification = "stale";
      reason = "last verified more than 72 hours ago";
    }
  }

  // Only open and upcoming give way to stale or unreviewed data. R3: a passed deadline is Closed, and closed records leave the sync
  // (spec section 6), so the literal "in place of the above" would turn every Closed grant Unverified after 72 hours (ruling T14-a).
  if (unknownStatus) return { shown: "unverified", underlying, reason: "status not recognised", verification: "unreviewed" };
  const unsure = verification !== null && (underlying === "open" || underlying === "upcoming");
  return { shown: unsure ? "unverified" : underlying, underlying, reason: verification ? reason : null, verification: verification ?? "verified" };
}

// `source`: who gave the record ("Grants.gov", "staff"), or null for test data, which never names a real source or a funder (F4). Every
// branch says who gave the deadline (foundation check P1, P2).
export function deadlineWords(r: DeadlineFields, source: string | null): string {
  const e = effectiveDeadline(r);
  if (e) {
    const basis = e.basis === "stated" ? (source === null ? "stated in the test data" : "stated by the funder") : source === null ? "the test data's default, cited" : `${source} default, cited`;
    return `Closes ${zonedWords(e.at, e.tz ?? "America/New_York")} (${basis})`;
  }
  if (r.close_date) return `Closes ${dateWords(r.close_date)} (${source === null ? "date in the test data" : `date given by ${source}`}); time not stated`;
  return r.rolling ? "Rolling deadline" : "No close date stated";
}

// A warning only (R3): whole days to the deadline (or to the unknown-time window's start, so the count never runs long) against the
// days the application needs. Enough: on track. At least half: tight. Less: not enough time. No deadline, or one passed: no level.
export function readiness(r: Pick<StatusInput, "close_date" | "close_at" | "close_time_basis"> & Partial<Pick<StatusInput, "reviewed_deadline">>, prepDays: number, now: Date): { level: "on_track" | "tight" | "not_enough_time" | null; daysLeft: number | null } {
  const target = effectiveDeadline(r)?.at ?? (r.close_date ? unknownTimeWindow(r.close_date).start : null);
  if (!target) return { level: null, daysLeft: null };
  const daysLeft = Math.floor((target.getTime() - now.getTime()) / DAY_MS);
  if (target < now) return { level: null, daysLeft };
  return { level: daysLeft >= prepDays ? "on_track" : daysLeft >= prepDays / 2 ? "tight" : "not_enough_time", daysLeft };
}

/** FR-3 (L13, L41): the days left with the deadline they count to (readiness's: the rules review's deadline, else the grant record's), and the days needed with their unit. */
export const preparationWords = (daysLeft: number, prepDays: number, reviewed: boolean): string =>
  `${plural(daysLeft, "day")} left to ${reviewed ? "the deadline recorded in the rules review" : "the close date on the grant's record"}; this application usually needs ${plural(prepDays, "day")}`;

const TRIGGER_WORDS: Readonly<Record<string, string>> = {
  manual: "run by a person", fact_change: "the customer's facts changed", opportunity_change: "the grant's record changed", fact_expired: "a fact expired",
  review_approved: "the grant's rules were reviewed", scheduled: "the daily re-check",
};
/**
 * FR-3 fix round 1 (M-1): what ran a check, from its trigger. checked_by is null only for the worker (no foreign key clears it), and the
 * worker saves "manual" when it runs again a first check or an assessment that could not finish (grant-applications.ts, build-brief.ts).
 */
export const triggerWords = (trigger: string, checkedBy: string | null): string =>
  trigger === "manual" && checkedBy === null ? "run again automatically after a step could not finish" : (TRIGGER_WORDS[trigger] ?? "re-check");

export const NO_REASON_RECORDED = "This check recorded no reason, and every finding below is met. Next: choose Check eligibility again.";
/**
 * FR-3 (L11): what a NEEDS VERIFICATION check left to settle when it recorded no reason (the engine always records one; an older or hand-saved
 * check may not), from its own findings: each one not met or not known, with what is missing and its next step; with none, that it runs again.
 */
export function unsettledWords(findings: readonly { outcome: string; requirement_text: string; missing: string | null; action: string | null }[]): string[] {
  const open = findings.filter((f) => f.outcome !== "met");
  if (open.length === 0) return [NO_REASON_RECORDED];
  return open.map((f) => `${f.requirement_text}: ${f.missing ? `${f.missing} is missing` : "not settled yet"}.${f.action ? ` Next: ${f.action.replace(/\.$/, "")}.` : ""}`);
}

// Task 23a (spec §9.4, R3): whether a grant is closed, as grant_application_start refuses it (private.grant_opportunity_closed: archived
// or past its archive date, closed at the source, or posted past its deadline), and the day of its deadline when that has passed, for
// "Closed on <date>: the deadline has passed". A closed grant never changes an eligibility decision.
export function closedOn(r: StatusInput, s: ReturnType<typeof grantStatus>, now: Date): { closed: boolean; on: string | null } {
  const closed = r.record_type !== "program" && (s.underlying === "historical" || (s.underlying === "closed" && (r.source_status === "closed" || readsAsPosted(r))));
  if (!closed) return { closed, on: null };
  const e = effectiveDeadline(r);
  if (e) return { closed, on: now >= e.at ? dateWords(localDate(e.at, e.tz ?? "America/New_York")) : null };
  return { closed, on: r.close_date && now > unknownTimeWindow(r.close_date).end ? dateWords(r.close_date) : null };
}

// Fix wave A, F-A4 (I-1): a daily job checks every open application again once its check is a day old; a check older than this may no
// longer hold (a record gone stale, a close day reached, a year in business crossed), so the screens say so instead of its date.
export const CHECK_STALE_HOURS = 36;
// The stages that end an application, as private.grant_stage_open names them (decision-safety.test.ts reads the migration to keep them equal)
export const ENDED_STAGES = ["submitted", "awarded", "declined", "withdrawn"] as const;
/** Residual I-N3: the daily re-check skips it for good (private.grant_rechecks_daily): its stage ended, or its grant is certainly closed (T23-c). */
export const neverRechecked = (stage: string, grantClosed: boolean): boolean => grantClosed || (ENDED_STAGES as readonly string[]).includes(stage);
/** `final`: never checked again by design (neverRechecked), so its result keeps its date and is never called out of date. */
export function checkedWords(checkedAt: string | null, now: Date, timeZone: string, final = false): { words: string; stale: boolean } {
  if (checkedAt === null) return { words: "Not checked yet", stale: false };
  if (!final && now.getTime() - Date.parse(checkedAt) > CHECK_STALE_HOURS * 3_600_000) return { words: "This result may be out of date", stale: true };
  return { words: `Checked ${dateWords(localDate(new Date(checkedAt), timeZone))}`, stale: false };
}
