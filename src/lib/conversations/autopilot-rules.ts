// Task R4c-2 (EN354): Auto-pilot's rules, pure (the sweep in autopilot.ts and the pages read them). When it hands a conversation to a person
// instead of answering: the contact asks for a person; money, prices, payments, funding or credit come up; it has answered AUTO_PER_DAY
// times in that conversation today; or its reply names a day or time the thread does not hold. When it is paused in a conversation: a
// person paused it (until turned back on), a handover (until a team member replies), a team member's reply (STAFF_PAUSE_MS after it).
// Ruling EN358: a text that comes while the business is closed or in the contact's quiet hours waits for both to allow, and is handed over
// ("late") once it is 12 hours old [A] (the queue's own rule: ai_reply_claim, ai_reply_done).
export const UNLOCK_AT = 20; // [A] EN339: suggested replies sent before Auto-pilot can be turned on
export const SETTLE_SECONDS = 60; // [A] a burst of texts gets one answer
export const AUTO_PER_DAY = 3; // [A] auto replies per conversation in 24 hours
export const STAFF_PAUSE_MS = 24 * 3_600_000; // [A] a team member's reply pauses it in that conversation

export type HandoverReason = "person" | "unsure" | "checks" | "limit" | "topic" | "used_up" | "late" | "claim" | "blocked" | "failed" | "crossed" | "cap" | "unknown" | "unsent" | "outreach";
export type AiPause = "paused" | HandoverReason;

/** Why it handed over, after "Auto-pilot handed this to a person: the contact ..." (staff only). */
export const HANDOVER_WORDS: Record<HandoverReason, string> = {
  person: "the contact asked for a person",
  unsure: "it was not sure how to answer",
  checks: "its reply broke a rule, so nothing was sent",
  limit: `it already answered ${AUTO_PER_DAY} times today in this conversation`,
  topic: "the contact asked about money, prices, dates or funding",
  used_up: "this month's AI replies are used up",
  late: "it could not answer within 12 hours (the business was closed, or it was the contact's quiet hours)",
  claim: "its reply named AI or a tool, or made a promise, so nothing was sent",
  // review m2: the ends that used to leave no one told
  blocked: "a sending rule stopped its reply, so nothing was sent",
  failed: "it could not answer after 3 tries", // also written by ai_reply_claim (the migration), which gives such a burst up
  crossed: "a new text came in while it was answering",
  cap: "its reply would have used the contact's last text of the day, so that one is kept for you", // Ruling EN363
  // re-review r1-3: a lost send may have gone; a refused one is the text service's, not a sending rule
  unknown: "its reply may have gone (the text service did not answer), so check the thread before you reply",
  unsent: "the text service did not take its reply, so nothing was sent",
  // Task R6d-1 (spec R6d: Auto-pilot never answers outreach contacts; they always hand over)
  outreach: "the contact is a prospect from outreach, and a person answers every prospect",
};

// Task RXa-2 (spec rx §8.5, M12): the receptionist's voice test is this list without "agent" and "call me"
export const PERSON_PHRASES: readonly string[] = ["person", "human", "agent", "manager", "representative", "operator", "call me", "(?:talk|speak) (?:to|with) (?:someone|somebody|anyone|a real)"];
const PERSON = new RegExp(`\\b(?:${PERSON_PHRASES.join("|")})\\b`, "i");
// review m4: also expensive, cheap, afford, rates, dollars, budget, cash, and "free" as a price ("is free", "for free"; not "free to")
const TOPIC =
  /\$|\bhow much\b|\b(?:price|prices|pricing|cost|costs|fee|fees|charge|charges|pay|paying|payment|payments|refund|refunds|invoice|invoices|bill|billing|quote|quotes|estimate|estimates|discount|deposit|money|financing|finance|loan|loans|credit|funding|fund|lender|expensive|inexpensive|cheap|cheaper|cheapest|afford|affordable|rate|rates|dollar|dollars|budget|cash)\b|\bfree\b(?!\s+to\b)/i;

// Ruling EN584 (RXc-4 review C1): the money and offer terms, the one test every check shares: Auto-pilot's burst (beforeCall) and replies
// (replyProblem), through touchesTopic; the receptionist's sentences and the caller's money question, through voiceTopic, which alone takes
// out the words of the client's own active service names (§8.5); and what the knowledge keeps (knowledge.ts). Percent and "% off", APR,
// discounts, specials, offers, deals, complimentary, bucks, cents, financing, lending, payment plans, coupons, promotions and rebates, in
// their usual forms. Not counted: the verb "offer" after its subject or a helper ("we offer boiler repair", "do you offer ..."), and "deal
// with". Accepted on the safe side: "special" anywhere ("a special request"), "Apr" as April, "Bucks County", "lend a hand".
const MONEY_TERMS =
  /%|\bper\s?cent(?:s|age|ages)?\b|\ba\.?p\.?r\b\.?(?!\p{L})|\bhalf[\s-]off\b|\bdiscount(?:s|ed|ing)?\b|\bspecials?\b|\boffer(?:s|ed|ing|ings)?\b|\bdeals?\b|\bcomplimentary\b|\bbucks?\b|\bcents?\b|\bfinanc(?:e|es|ed|ing|ial|ially)\b|\blend(?:s|ing|er|ers)?\b|\bpayment\s+plans?\b|\bcoupons?\b|\bpromo(?:s|tion|tions|tional)?\b|\brebates?\b/iu;
const OFFER_VERB = /\b(?:we|you|they|i|also|do|does|did|can|could|still|now|not|to)\s+offer(?:s|ed|ing)?\b|\bdeal(?:s|t|ing)?\s+with\b/gi;
export const moneyTerms = (text: string) => MONEY_TERMS.test(text.replace(OFFER_VERB, " "));

export const asksForPerson = (text: string) => PERSON.test(text);
export const touchesTopic = (text: string) => TOPIC.test(text) || moneyTerms(text);

/** The handover decided before any AI call, or null: a person first, then a topic, then the day's limit. */
export function beforeCall({ burst, autoToday }: { burst: string[]; autoToday: number }): HandoverReason | null {
  if (burst.some(asksForPerson)) return "person";
  if (burst.some(touchesTopic)) return "topic";
  if (autoToday >= AUTO_PER_DAY) return "limit";
  return null;
}

const DAYS = "monday|tuesday|wednesday|thursday|friday|saturday|sunday";
const MONTHS = "january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec";
// review m3: relative times too ("this afternoon", "in an hour", "noon")
const RELATIVE = "today|tonight|tomorrow|next week|this (?:morning|afternoon|evening|weekend|week)|noon|midnight|in an hour|in a few (?:minutes|hours)|in \\d+ (?:min(?:ute)?s?|h(?:ou)?rs?)";
// Ruling EN584 (RXc-4 review M1): a day name in the plural too ("closed on Sundays")
const WHEN = new RegExp(`\\b(?:(?:${DAYS})s?|${MONTHS}|${RELATIVE})\\b|\\bmay \\d|\\b\\d{1,2}(?::\\d{2})?\\s?(?:a\\.?m\\.?|p\\.?m\\.?)|\\b\\d{1,2}:\\d{2}\\b|\\b\\d{1,2}/\\d{1,2}\\b`, "gi");
const norm = (text: string) => text.toLowerCase().replace(/[\s.]/g, "");

const CALENDAR = new RegExp(`^(?:(?:${DAYS})s?|${MONTHS})$`, "i");

// re-review r1-1: a sentence that states the business's hours, and one that promises a visit. Task RXa-2 (NI8, C178): VISIT also holds
// "send someone out", "head over" and "swing by", and feeds only replyProblem's hours rule (the receptionist's sentence check too): it holds
// "book" and "visit", so it never fails a sentence by itself
const HOURS_TALK = /\b(?:open|opens|opening|close|closes|closing|closed|hours)\b/i;
export const VISIT =
  /\b(?:come|coming|be there|arrive|arriving|visit|technician|tech|crew|appointment|book|booked|schedule|scheduled|see you|stop by|drop by|on the way|send someone out|head over|swing by)\b/i;

/** A reply that names a day or time the thread does not hold is unsure; one about money or funding is a topic; else null. Review m3 and
 *  re-review r1-1: the business's own hours (`hours`, the AI's business.hours) hold a time or "today" only in a sentence that states the hours
 *  as hours ("We close at 5:00 PM today") and promises no visit ("A technician can be there at 8:00 AM" hands over); never a day or month
 *  name ("See you Friday" hands over). A time the thread itself holds is fine anywhere. Task RXa-2 (NI8): `topic` is the money test: the
 *  receptionist's voice variant (src/lib/receptionist/checks.ts), or Auto-pilot's touchesTopic by default. */
export function replyProblem(reply: string, thread: string, hours = "", topic: (text: string) => boolean = touchesTopic): "unsure" | "topic" | null {
  if (topic(reply)) return "topic";
  const held = norm(thread);
  const fromHours = norm(hours);
  for (const sentence of reply.split(/(?<=[.!?])\s+(?=[A-Z])/)) {
    const statesHours = HOURS_TALK.test(sentence) && !VISIT.test(sentence);
    for (const when of sentence.match(WHEN) ?? [])
      if (!held.includes(norm(when)) && !(statesHours && !CALENDAR.test(when) && fromHours.includes(norm(when)))) return "unsure";
  }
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

// ---------------------------------------------------------------- what the thread shows staff (never the customer)

/** "What it used", from an auto reply's ai_sources (the input keys and the thread's message ids), in words. */
export function sourceWords(sources: unknown, firstName: string | null): string[] {
  const s = sources as { keys?: unknown; messages?: unknown } | null;
  if (!s || !Array.isArray(s.keys)) return [];
  const count = Array.isArray(s.messages) ? s.messages.length : 0;
  const words: Record<string, string> = {
    "thread.messages": count === 1 ? "The last message in this conversation" : `The last ${count} messages in this conversation`,
    "contact.first_name": firstName ? `${firstName}'s first name` : "The contact's first name",
    "stage.name": "The deal's stage",
    "business.name": "The business's name",
    "business.hours": "The business hours",
    "business.knowledge": "The receptionist's knowledge", // Task RXc-4
  };
  return s.keys.flatMap((key) => (typeof key === "string" && Object.hasOwn(words, key) ? [words[key]!] : []));
}

/** Why Auto-pilot is paused in a conversation (pauseOf's answer and the conversation's ai_pause), for the note under its header. */
export function pausedWords(state: "paused" | "handover" | "staff", reason: string | null, firstName: string): string {
  if (state === "paused") return "Auto-pilot is paused in this conversation. Turn it back on from More.";
  if (state === "staff") return "Auto-pilot is paused here for 24 hours after a team member's reply.";
  const why = reason && Object.hasOwn(HANDOVER_WORDS, reason) ? HANDOVER_WORDS[reason as HandoverReason] : HANDOVER_WORDS.unsure;
  return `Auto-pilot handed this conversation to a person: ${why}. A task is waiting, and ${firstName} has the tag Needs a person. It stays paused until a team member replies, then 24 hours more, or turn it back on from More.`;
}
