// No phone code here: formatPhone, contactName and formatCustomValue are in src/lib/contacts/phone.ts, so the pages that only format money,
// counts and dates do not bundle libphonenumber.

import { isRecord } from "@/lib/record";

/** A whole number with thousands separators: 1,234. */
export const formatCount = (n: number) => n.toLocaleString("en-US");

const dayFormat = /* @__PURE__ */ new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
// A date column ("2027-01-31") as "Jan 31, 2027": a calendar day, so read in UTC.
export const dayWords = (iso: string) => dayFormat.format(new Date(iso));
/** An instant as "Oct 24, 2026", the day it is in `timeZone` (an audit's sentences read in the account's zone, Audit fix round 1 I1). */
export const dayIn = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone }).format(new Date(iso));

// "1 task", "3 tasks"; `many` for a noun that does not just add an s.
// with the thousands separator (Task QF-4, QA-2 SC11: "1,157 files", as money is written)
export const plural = (n: number, one: string, many = `${one}s`) => `${formatCount(n)} ${n === 1 ? one : many}`;

export { formatMoney, formatMoneyShort } from "@/lib/money";

// A stored key as words (Task 98-1, S7): "do_not_contact" is "Do not contact". Only the key's own words, nothing added.
const ACRONYMS = new Set(["vip", "sms", "ai", "b2b", "dnc"]);
export const humanize = (key: string): string => {
  const words = key.replace(/[_-]+/g, " ").trim().split(" ").map((word) => (ACRONYMS.has(word) ? word.toUpperCase() : word)).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

// In the client's own time zone, which is the one its customers and appointments live in.
export const formatDateTime = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short", timeZone }).format(
    new Date(iso),
  );

// A stage_change activity ({from_stage_id, to_stage_id}) as a sentence, led by the deal's name when it is given.
// Stage names are looked up by id; a stage that has since been deleted is left out.
export function stageChangeText(body: unknown, names: ReadonlyMap<number, string>, deal?: string): string {
  const fields = isRecord(body) ? body : {};
  const name = (key: string) => (typeof fields[key] === "number" ? names.get(fields[key]) : undefined);
  const [from, to] = [name("from_stage_id"), name("to_stage_id")];
  const sentence = from && to ? `Moved from ${from} to ${to}` : to ? `Moved to ${to}` : "The opportunity moved to another stage.";
  return deal ? `${deal}: ${sentence}` : sentence;
}

// "5 minutes ago", "in 2 hours", "3 days ago" (Task 95l: the run log's times); past a week, the date in the client's zone ("Sep 29", with the
// year when it is not this year's).
export function relativeTime(iso: string, now: number, timeZone: string): string {
  const diff = Date.parse(iso) - now;
  const minutes = Math.floor(Math.abs(diff) / 60_000);
  if (minutes < 1) return "just now";
  const [n, unit] = minutes < 60 ? [minutes, "minute"] : minutes < 1_440 ? [Math.floor(minutes / 60), "hour"] : [Math.floor(minutes / 1_440), "day"];
  if (unit === "day" && n >= 7) {
    const year = (ms: number) => new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone }).format(new Date(ms));
    const sameYear = year(Date.parse(iso)) === year(now);
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), timeZone }).format(new Date(iso));
  }
  const words = `${n} ${unit}${n === 1 ? "" : "s"}`;
  return diff < 0 ? `${words} ago` : `in ${words}`;
}
