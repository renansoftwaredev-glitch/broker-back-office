// Task R4c-2 (EN354): Auto-pilot's rules, pure (the sweep in autopilot.ts and the pages read them). When it hands a conversation to a person
// instead of answering: the contact asks for a person; money, prices, payments, funding or credit come up; it has answered AUTO_PER_DAY
// times in that conversation today; or its reply names a day or time the thread does not hold. When it is paused in a conversation: a
// person paused it (until turned back on), a handover (until a team member replies), a team member's reply (STAFF_PAUSE_MS after it).
import { createHash } from "node:crypto";

export const UNLOCK_AT = 20; // [A] EN339: suggested replies sent before Auto-pilot can be turned on
export const SETTLE_SECONDS = 60; // [A] a burst of texts gets one answer
export const AUTO_PER_DAY = 3; // [A] auto replies per conversation in 24 hours
export const STAFF_PAUSE_MS = 24 * 3_600_000; // [A] a team member's reply pauses it in that conversation

export type HandoverReason = "person" | "unsure" | "checks" | "limit" | "topic" | "used_up";
export type AiPause = "paused" | HandoverReason;

/** Why it handed over, after "Auto-pilot handed this to a person: the contact ..." (staff only). */
export const HANDOVER_WORDS: Record<HandoverReason, string> = {
  person: "the contact asked for a person",
  unsure: "it was not sure how to answer",
  checks: "its reply broke a rule, so nothing was sent",
  limit: `it already answered ${AUTO_PER_DAY} times today in this conversation`,
  topic: "the contact asked about money, prices, dates or funding",
  used_up: "this month's AI replies are used up",
};

const PERSON = /\b(?:person|human|agent|manager|representative|operator|call me|(?:talk|speak) (?:to|with) (?:someone|somebody|anyone|a real))\b/i;
const TOPIC =
  /\$|\bhow much\b|\b(?:price|prices|pricing|cost|costs|fee|fees|charge|charges|pay|paying|payment|payments|refund|refunds|invoice|invoices|bill|billing|quote|quotes|estimate|estimates|discount|deposit|money|financing|finance|loan|loans|credit|funding|fund|lender)\b/i;

export const asksForPerson = (text: string) => PERSON.test(text);
export const touchesTopic = (text: string) => TOPIC.test(text);

/** The handover decided before any AI call, or null: a person first, then a topic, then the day's limit. */
export function beforeCall({ burst, autoToday }: { burst: string[]; autoToday: number }): HandoverReason | null {
  if (burst.some(asksForPerson)) return "person";
  if (burst.some(touchesTopic)) return "topic";
  if (autoToday >= AUTO_PER_DAY) return "limit";
  return null;
}

const DAYS = "monday|tuesday|wednesday|thursday|friday|saturday|sunday";
const MONTHS = "january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec";
const WHEN = new RegExp(`\\b(?:${DAYS}|${MONTHS}|tomorrow|tonight|next week)\\b|\\bmay \\d|\\b\\d{1,2}(?::\\d{2})?\\s?(?:a\\.?m\\.?|p\\.?m\\.?)|\\b\\d{1,2}:\\d{2}\\b|\\b\\d{1,2}/\\d{1,2}\\b`, "gi");
const norm = (text: string) => text.toLowerCase().replace(/[\s.]/g, "");

/** A reply that names a day or time the thread does not hold is unsure; one about money or funding is a topic; else null. */
export function replyProblem(reply: string, thread: string): "unsure" | "topic" | null {
  if (touchesTopic(reply)) return "topic";
  const held = norm(thread);
  for (const when of reply.match(WHEN) ?? []) if (!held.includes(norm(when))) return "unsure";
  return null;
}

/** Whether Auto-pilot is paused in a conversation now, and why. */
export function pauseOf({ aiPause, aiPausedAt, lastStaffAt, now }: { aiPause: string | null; aiPausedAt: string | null; lastStaffAt: string | null; now: Date }): "paused" | "handover" | "staff" | null {
  if (aiPause === "paused") return "paused";
  const staff = lastStaffAt ? Date.parse(lastStaffAt) : null;
  if (aiPause && aiPausedAt && (staff === null || staff <= Date.parse(aiPausedAt))) return "handover";
  if (staff !== null && now.getTime() - staff < STAFF_PAUSE_MS) return "staff";
  return null;
}

export const unlockWords = (sent: number) => `${sent} of ${UNLOCK_AT} suggested replies sent`;

/** The send's request id for the burst ending at the newest text: a retried claim finds the message already made and never sends twice. */
export function autoRequestId(clientId: number, newestTextId: number): string {
  const hex = createHash("sha256").update(`auto-reply:${clientId}:${newestTextId}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
