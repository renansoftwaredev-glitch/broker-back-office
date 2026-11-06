// The person checks' findings (Audit Task 10; spec §5.5, §5.6, §5.8, §5.9), built on the server from the rows people logged, never sent by a
// browser (carry C186). Every sentence states the exact event and when, in the account's time zone; one or two tests are anecdotes, so
// nothing here is a rate or a percentage (spec §5.5). Pure.
import { dayWords } from "@/lib/format";
import { type AuditValue, type CheckKey, FINDINGS, type FindingKey } from "./checks";
import { CALLBACK_WINDOW_HOURS, REVIEWS_REPLY_SHARE_MIN, REVIEWS_STALE_DAYS, SOCIAL_INACTIVE_DAYS, TEXT_SLOW_MINUTES } from "./thresholds";

export type PersonCheck = "response" | "reviews" | "ads" | "social";
export type TestRow = {
  id: number;
  channel: "call" | "text" | "form";
  placed_at: string;
  outside_hours: boolean | null;
  outcome: string;
  answer_seconds: number | null;
  reply_at: string | null; // a call back, or a text's first reply
  checked_until: string | null; // when a person last looked for one
  evidence_id: number | null;
};
export type ObservationRow = { check_key: string; field: string; value: unknown; seen_at: string; evidence_id: number | null };
// The row business_audit_findings_replace takes (its evidence ids are the person evidence already stored). Task AU-1: a check that passes
// is its lack key's Found (`ok`), so every answered item has a row.
export type PersonFinding = {
  key: FindingKey;
  check_key: CheckKey;
  kind: "lack" | "info" | "ok";
  severity: number;
  sentence: string;
  values: AuditValue[];
  evidence_ids: number[];
  measured_at: string;
};

export const SOCIAL_NETWORKS = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube", linkedin: "LinkedIn" } as const;
export type SocialNetwork = keyof typeof SOCIAL_NETWORKS;

type FieldType = "number" | "date" | "count_of_10";
// What a person records on the public listing, the ad libraries and the profiles; typed by hand, never filled from Google (spec §7).
export const OBSERVATION_FIELDS: Record<"reviews" | "ads", { field: string; label: string; type: FieldType }[]> = {
  reviews: [
    { field: "rating", label: "Rating shown (stars)", type: "number" },
    { field: "review_count", label: "Number of reviews", type: "number" },
    { field: "newest_review_on", label: "Date of the newest review", type: "date" },
    { field: "replies_in_newest_10", label: "Owner replies among the 10 newest reviews", type: "count_of_10" },
  ],
  ads: [
    { field: "meta_active_ads", label: "Active ads in Meta's Ad Library", type: "number" },
    { field: "google_active_ads", label: "Active ads in Google's Ads Transparency Center", type: "number" },
  ],
};
/** The social fields: the newest post's date on each network the site links. */
export const socialField = (network: SocialNetwork) => ({ field: `newest_post_on:${network}`, label: `Date of the newest post on ${SOCIAL_NETWORKS[network]}`, type: "date" as const });

const MISSED = new Set(["voicemail", "rang_out", "busy", "phone_menu"]);
const OUTCOME_WORDS: Record<string, string> = { voicemail: "went to voicemail", rang_out: "rang out", busy: "was busy", phone_menu: "reached a phone menu" };
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

// "Tue Oct 6 at 2:14 PM", in the account's zone.
function whenWords(iso: string, zone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: zone }).formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.weekday} ${parts.month} ${parts.day} at ${parts.hour}:${parts.minute} ${parts.dayPeriod}`;
}
// "Oct 10, 2026" for an instant, in the account's zone.
const dayOf = (iso: string, zone: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: zone }).format(new Date(iso));
const plainDate = (value: unknown): string | null => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : null);
const count = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null);
function lengthWords(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const unit = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  return [h > 0 ? unit(h, "hour") : null, m > 0 || h === 0 ? unit(m, "minute") : null].filter(Boolean).join(" ");
}

// `ok` makes the lack key's Found, with the lack's severity (spec §8.1; fix round 1, I2)
const finding = (key: FindingKey, sentence: string, evidence: (number | null)[], at: string, ok = false): PersonFinding | null => {
  const def = FINDINGS[key];
  const evidence_ids = evidence.filter((id): id is number => id !== null);
  if ((ok || def.kind === "lack") && evidence_ids.length === 0) return null; // a gap needs its proof (BA005), and so does a Found (BA014)
  return { key, check_key: def.check, kind: ok ? "ok" : (def.kind as "lack" | "info"), severity: def.severity, sentence, values: [], evidence_ids, measured_at: at };
};
const found = (key: FindingKey, sentence: string, evidence: (number | null)[], at: string) => finding(key, sentence, evidence, at, true);

function responseFindings(tests: TestRow[], zone: string): (PersonFinding | null)[] {
  const out: (PersonFinding | null)[] = [];
  const window = CALLBACK_WINDOW_HOURS * HOUR_MS;
  for (const t of [...tests].sort((a, b) => a.placed_at.localeCompare(b.placed_at))) {
    const at = whenWords(t.placed_at, zone);
    const placed = Date.parse(t.placed_at);
    const lookedLongEnough = t.checked_until !== null && Date.parse(t.checked_until) >= placed + window;
    if (t.channel === "call" && t.outcome === "answered_live") {
      out.push(t.outside_hours === true
        ? found("after_hours_not_answered", `Our call after business hours on ${at} was answered.`, [t.evidence_id], t.placed_at)
        : found("call_not_answered", `Our call on ${at} was answered.`, [t.evidence_id], t.placed_at));
    }
    if (t.channel === "call" && MISSED.has(t.outcome)) {
      out.push(t.outside_hours === true
        ? finding("after_hours_not_answered", `Our call after business hours on ${at} ${OUTCOME_WORDS[t.outcome]}.`, [t.evidence_id], t.placed_at)
        : finding("call_not_answered", `Our call on ${at} ${OUTCOME_WORDS[t.outcome]}.`, [t.evidence_id], t.placed_at));
      const calledBack = t.reply_at !== null && Date.parse(t.reply_at) <= placed + window;
      if (calledBack) {
        out.push(found("no_callback", `Someone called back ${lengthWords(Date.parse(t.reply_at!) - placed)} after our call on ${at}.`, [t.evidence_id], t.reply_at!));
      } else if (lookedLongEnough) {
        out.push(finding("no_callback", `No one called back within ${CALLBACK_WINDOW_HOURS} hours of our call on ${at}.`, [t.evidence_id], t.checked_until!));
      }
    }
    if (t.channel === "text") {
      if (t.reply_at !== null && (t.outcome === "replied" || t.outcome === "auto_reply")) {
        const took = Date.parse(t.reply_at) - placed;
        const sentence = `Our text on ${at} got its first reply ${lengthWords(took)} later.`;
        out.push(took > TEXT_SLOW_MINUTES * 60_000 ? finding("text_slow_reply", sentence, [t.evidence_id], t.reply_at) : found("text_no_reply", sentence, [t.evidence_id], t.reply_at));
      } else if ((t.outcome === "no_reply" || t.outcome === "waiting") && lookedLongEnough) {
        out.push(finding("text_no_reply", `Our text on ${at} had no reply within ${CALLBACK_WINDOW_HOURS} hours.`, [t.evidence_id], t.checked_until!));
      }
    }
  }
  return out;
}

/** The findings of one person check from its stored rows (`now` is unused today and kept for the call; the zone is the account's). */
export function personFindings(check: PersonCheck, rows: { tests: TestRow[]; observations: ObservationRow[] }, _now: Date, zone: string): PersonFinding[] {
  const seen = new Map(rows.observations.filter((o) => o.check_key === check).map((o) => [o.field, o]));
  const out: (PersonFinding | null)[] = [];
  if (check === "response") out.push(...responseFindings(rows.tests, zone));

  if (check === "reviews") {
    const replies = seen.get("replies_in_newest_10");
    const total = count(seen.get("review_count")?.value);
    const replied = count(replies?.value);
    if (replies && replied !== null) {
      const newest = total !== null && total < 10 ? total : 10;
      const day = dayOf(replies.seen_at, zone);
      if (newest > 0 && replied <= newest) {
        const which = newest === 10 ? "10 newest reviews" : `${newest} ${newest === 1 ? "review" : "reviews"}`;
        const sentence = `Seen on your Google listing on ${day}: ${replied} of your ${which} ${replied === 1 ? "has" : "have"} a reply.`;
        out.push((replied < newest * REVIEWS_REPLY_SHARE_MIN ? finding : found)("reviews_unreplied", sentence, [replies.evidence_id], replies.seen_at));
      }
    }
    const newest = seen.get("newest_review_on");
    const on = plainDate(newest?.value);
    if (newest && on) {
      const stale = Date.parse(newest.seen_at) - Date.parse(`${on}T00:00:00Z`) > REVIEWS_STALE_DAYS * DAY_MS;
      out.push((stale ? finding : found)("reviews_stale", `The newest review on your Google listing was from ${dayWords(on)} when we looked on ${dayOf(newest.seen_at, zone)}.`,
        [newest.evidence_id], newest.seen_at));
    }
  }

  if (check === "ads") {
    const meta = seen.get("meta_active_ads");
    const google = seen.get("google_active_ads");
    const m = count(meta?.value);
    const g = count(google?.value);
    if (meta && google && m !== null && g !== null) {
      const day = dayOf(meta.seen_at, zone);
      const missed = [...rows.tests].sort((a, b) => a.placed_at.localeCompare(b.placed_at)).find((t) => t.channel === "call" && MISSED.has(t.outcome));
      const adsWords = (n: number) => (n === 0 ? "none" : `${n} active ${n === 1 ? "ad" : "ads"}`);
      if (m + g === 0) {
        out.push(finding("no_ads_seen", `We saw no active ads in Meta's Ad Library or Google's Ads Transparency Center on ${day}.`, [meta.evidence_id, google.evidence_id], meta.seen_at));
      } else if (missed) {
        // the two facts side by side, and nothing more (spec §5.8)
        const where = m > 0 ? `${adsWords(m)} in Meta's Ad Library` : `${adsWords(g)} in Google's Ads Transparency Center`;
        out.push(finding("ads_running", `You have ${where} (seen ${day}), and our test call on ${whenWords(missed.placed_at, zone)} ${OUTCOME_WORDS[missed.outcome]}.`,
          [(m > 0 ? meta : google).evidence_id, missed.evidence_id], meta.seen_at));
      } else {
        out.push(finding("ads_running", `We saw ${adsWords(m)} in Meta's Ad Library and ${adsWords(g)} in Google's Ads Transparency Center on ${day}.`, [meta.evidence_id, google.evidence_id], meta.seen_at));
      }
    }
  }

  if (check === "social") {
    for (const network of Object.keys(SOCIAL_NETWORKS) as SocialNetwork[]) {
      const post = seen.get(`newest_post_on:${network}`);
      const on = plainDate(post?.value);
      if (post && on) {
        const inactive = Date.parse(post.seen_at) - Date.parse(`${on}T00:00:00Z`) > SOCIAL_INACTIVE_DAYS * DAY_MS;
        out.push((inactive ? finding : found)("social_inactive",
          `The newest post on your ${SOCIAL_NETWORKS[network]} profile was from ${dayWords(on)} when we looked on ${dayOf(post.seen_at, zone)}.`, [post.evidence_id], post.seen_at));
      }
    }
  }
  return out.filter((f): f is PersonFinding => f !== null);
}
