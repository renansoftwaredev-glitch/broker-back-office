// Task AU-1 (spec §8.2): a person's 1-minute answer on a still-to-check item, or "It is not there" on a Found, as the finding's fixed sentence
// (spec §3 rule 8), built on the server (carry C186: the browser never sends a finding sentence). Only the visitor items that a person can
// judge by looking have one: the form, booking, chat, phone and privacy items, the pack's offers and its signals. Code items (page title,
// description, open to search engines, business details, secure connection) have none. Pure.
import { dayIn } from "@/lib/format";
import type { AuditBlock } from "./industries";

// what a visitor looks for, in the site rules' own words (site-rules.ts)
const LOOKED_FOR: Record<string, string> = {
  no_web_form: "a contact form",
  no_online_booking: "a way to book online",
  no_chat_or_text: "a way to chat or send a text",
  phone_not_on_site: "a phone number",
  no_privacy_policy: "a privacy policy",
  no_prices_shown: "prices or price ranges",
  no_financing_shown: "a financing option",
  no_membership_shown: "a membership or plan",
};
const PATH_MAX = 100; // [A] so the longest sentence stays inside its 300 characters

// The visitor items "It is not there" may answer on an automatic Found (spec §8.2, R-M3): the booking, offers and industry checks, the phone
// number and the privacy policy. business_audit_finding_confirm holds the same two lists (a unit test reads them from its migration).
export const VISITOR_CHECKS: readonly string[] = ["booking", "offers", "industry"];
export const VISITOR_KEYS: readonly string[] = ["phone_not_on_site", "no_privacy_policy"];
export const isVisitorItem = (check: string, key: string) => VISITOR_CHECKS.includes(check) || VISITOR_KEYS.includes(key);

export type ConfirmInput = { key: string; found: boolean; page: string; at: string; zone: string; pack: AuditBlock | null };
export type ConfirmSentences = { sentence: string; twins: { key: string; sentence: string }[] };

// "your home page" or "your page /contact", never a query or a fragment
function pageWords(page: string): string {
  const path = URL.canParse(page) ? new URL(page).pathname : "/";
  if (path === "/" || path === "") return "your home page";
  return `your page ${path.length > PATH_MAX ? `${path.slice(0, PATH_MAX)}…` : path}`;
}

const sentenceOf = (what: string, found: boolean, where: string, on: string) =>
  found ? `We found ${what} on ${where} when we looked on ${on}.` : `When we looked at ${where} on ${on}, we did not find ${what}.`;

/**
 * The answer's sentence, and on book online its twins' (the pack's signals met by booking): a Yes reads as book online's Found, a No as the
 * twin's own gap words. Null when the key has no 1-minute question here (a code item, or a signal of another pack).
 */
export function confirmSentences({ key, found, page, at, zone, pack }: ConfirmInput): ConfirmSentences | null {
  const what = LOOKED_FOR[key] ?? pack?.signals.find((s) => s.key === key)?.lack;
  if (!what) return null;
  const where = pageWords(page);
  const on = dayIn(at, zone);
  const twins = key !== "no_online_booking" ? [] : (pack?.signals ?? []).filter((s) => s.met_by === "booking")
    .map((s) => ({ key: s.key, sentence: found ? sentenceOf(LOOKED_FOR.no_online_booking!, true, where, on) : sentenceOf(s.lack, false, where, on) }));
  return { sentence: sentenceOf(what, found, where, on), twins };
}
