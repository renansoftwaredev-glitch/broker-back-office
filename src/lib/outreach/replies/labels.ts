// Task R6d-1 (lead engine spec rev 8 R6d "Reading": "Stop words first, then ai_classify into: interested, wants a time, has a question, not now
// (date), not interested, wrong person, out of office, bounce or auto-reply, spam or abuse, stop"; EN428 C29): a reply's label. The new text
// above the quoted thread (replyText) is read; the stop words decide first, with no model call: an explicit complaint ("this is spam",
// "marking you as spam") labels spam, even beside a stop phrase (fix round 1, EN468 Y4; fix round 2, EN470 Z2); else a stop phrase (the texts'
// own opt-out reading, classifyInbound, plus the phrases people use in email, above the signature and outside list-footer lines, EN468 Y6) or
// a first-person request on any line (EN470 Z3) labels stop; anything else goes to the model through the
// account's AI caps as every AI step does (ai_step_facts: having AI, the healthcare exclusion, the month's dollar cap; the plan's written replies
// taken first; its cost added after). No label (null) when the model cannot be asked or answers none: a person labels it on the Replies board.
// Labels are messages.reply_label's closed list; what each does is the database's (outreach_reply_settle). Logs carry codes only.
import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { aiRun } from "@/lib/ai/run";
import { AiError, type AiFacts, aiBlocked, aiConfigured, runAiStep } from "@/lib/ai/step";
import { DbError } from "@/lib/automation/errors";
import { classifyInbound, normalise } from "@/lib/connectors/sms-inbound";
import type { ScopedDb } from "@/lib/sync/scoped-db";

export const REPLY_LABELS = ["interested", "wants_time", "question", "not_now", "not_interested", "wrong_person", "out_of_office", "auto_reply", "spam", "stop"] as const;
export type ReplyLabel = (typeof REPLY_LABELS)[number];

/** Each label in the board's words (the mock's chips). */
export const LABEL_WORDS: Record<ReplyLabel, string> = {
  interested: "Interested",
  wants_time: "Wants a time",
  question: "Has a question",
  not_now: "Not now",
  not_interested: "Not interested",
  wrong_person: "Wrong person",
  out_of_office: "Out of office",
  auto_reply: "Bounce or auto-reply",
  spam: "Spam or abuse",
  stop: "Stop",
};
/** What each label does (the board's Closed list; outreach_reply_settle and outreach_reply_effects do it). */
export const LABEL_DOES: Record<ReplyLabel, string> = {
  interested: "A person answers. The sequence stopped.",
  wants_time: "A person answers with a time. The sequence stopped.",
  question: "A person answers the question. The sequence stopped.",
  not_now: "The sequence stopped. A person writes again when they asked.",
  not_interested: "Never emailed again by any run. The lead ends.",
  wrong_person: "The lead ends. Nobody else at the business is guessed.",
  out_of_office: "An automatic answer: the sequence goes on.",
  auto_reply: "An automatic answer: the sequence goes on.",
  spam: "Blocked for every account, and the mailbox is paused until a person reviews it.",
  stop: "Said stop. The address is blocked for good before the next send.",
};
/** The labels that need a person's answer (Needs you). */
export const POSITIVE: ReadonlySet<ReplyLabel> = new Set<ReplyLabel>(["interested", "wants_time", "question"]);

// ---------------------------------------------------------------- the new text

// Where a quoted thread starts: Gmail's and Apple's "On <date> <name> wrote:" (often over two lines), Outlook's rule and From/Sent block, an
// original or forwarded message's line, and our own footer quoted without marks.
const QUOTE_STARTS = [
  /^On\s[^\n]*(?:\n[^\n]*)?\swrote:[ \t]*$/m,
  /^_{10,}[ \t]*$/m,
  /^From:[^\n]*\n(?:[^\n]*\n){0,3}?(?:Sent|Date):/m,
  /^-{2,}\s*(?:Original Message|Forwarded message)\s*-{2,}/im,
  /^[^\n]*This is a sales email from /m,
];
const MAX_TEXT = 4_000;

/** A reply's own words: the text above the quoted thread, without lines quoted with ">", trimmed (at most 4,000 characters). */
export function replyText(body: string): string {
  let text = body.replace(/\r\n?/g, "\n");
  const cut = Math.min(...QUOTE_STARTS.map((start) => start.exec(text)?.index ?? text.length));
  text = text.slice(0, cut);
  return text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_TEXT);
}

// ---------------------------------------------------------------- stop words

// [A] Email's own ways to say stop, read as the texts' phrases are (normalised: lower case, no apostrophes, punctuation as spaces), anywhere
const EMAIL_STOPS = [
  "remove us",
  "unsubscribe us",
  "take us off",
  "stop emailing",
  "stop email",
  "stop emails",
  "stop contacting",
  "do not email",
  "dont email",
  "do not contact",
  "dont contact",
  "no more emails",
  "no more email",
].map(normalise);
// Fix round 1 (Ruling EN468 Y4): spam only from an explicit complaint about our mail, read as the stop words are; anything else is the model's
const COMPLAINTS = [
  "this is spam",
  "reported as spam",
  "report as spam",
  "reporting this as spam",
  "reported you as spam",
  "reporting you as spam",
  "marking you as spam",
  "marked you as spam",
  "marking this as spam",
  "marking as spam",
  "marked as spam",
  "flagged as spam",
].map(normalise);
// EN472 W1 [A]: a complaint phrase after one of these in its clause ("not marked as spam", "I don't think this is spam") is no complaint
const NEGATIONS = new Set(["not", "no", "never", "nor", "isnt", "wasnt", "arent", "werent", "dont", "didnt", "doesnt", "havent", "hasnt", "hadnt", "wont", "wouldnt", "cant", "cannot"]);
/** An explicit complaint in one of the text's clauses (split at . , ; : ! ? and line breaks) with no negation before it in that clause. */
const complains = (text: string) =>
  text.split(/[.,;:!?\n]+/).some((clause) => {
    const words = ` ${normalise(clause)} `;
    return COMPLAINTS.some((phrase) => {
      const at = words.indexOf(` ${phrase} `);
      return at !== -1 && !words.slice(0, at).split(" ").some((word) => NEGATIONS.has(word));
    });
  });
// Fix round 2 (EN470 Z3) [A]: a person asking for themselves ("I'd like to opt out", "please unsubscribe me"): a stop on any line of the reply,
// a footer's or the signature's included, read line by line (words that only meet across a line break are not one)
const FIRST_PERSON = [
  "please unsubscribe",
  "unsubscribe me",
  "unsubscribe us",
  "opt me out",
  "opt us out",
  "please opt out",
  ...["i want", "i would like", "id like", "we want", "we would like", "wed like"].flatMap((who) => [`${who} to opt out`, `${who} to unsubscribe`]),
].map(normalise);
// Fix round 1 (EN468 Y6 + Q2): what the stop words never read: a prospect's signature (from an RFC 3676 "-- " line, or a bare "--" line) and
// their list's footer lines. Fix round 2 (EN470 Z3): a list-footer line only: one that tells the reader how to unsubscribe ("To unsubscribe,
// click …", "To opt out of …"), why they got it ("You are receiving this because …") or "If you no longer wish to receive …"
const SIGNATURE = /^--[ \t]*$/m;
const FOOTER_LINE =
  /^\s*(?:to (?:unsubscribe|opt[ -]?out)\b|you(?: are|'re| were)? receiv(?:ing|ed) this\b.*\bbecause\b|if you (?:no longer|do not|don't) wish to receive\b|click here to (?:unsubscribe|opt[ -]?out)\b)/i;
/** The part of a reply the stop words read: above a signature line, without list-footer lines. */
export function stopText(text: string): string {
  const cut = SIGNATURE.exec(text);
  return (cut ? text.slice(0, cut.index) : text).split("\n").filter((line) => !FOOTER_LINE.test(line)).join("\n");
}

/**
 * The stop words' label, before any model call: spam (an explicit complaint not negated in its clause, EN472 W1, which beats a stop phrase:
 * fix round 2, EN470 Z2; spam's blocks
 * include stop's client block), stop (a stop phrase, or a first-person request on any line), or null.
 */
export function stopRule(text: string): "stop" | "spam" | null {
  const own = stopText(text);
  const kind = classifyInbound(own);
  const words = ` ${normalise(own)} `;
  if (complains(own)) return "spam";
  if (kind === "opt_out_keyword" || kind === "opt_out_phrase" || EMAIL_STOPS.some((phrase) => words.includes(` ${phrase} `))) return "stop";
  const lines = text.split("\n").map((line) => ` ${normalise(line)} `);
  return lines.some((line) => FIRST_PERSON.some((phrase) => line.includes(` ${phrase} `))) ? "stop" : null;
}

// ---------------------------------------------------------------- the model

// The closed list in words the model reads (classify answers one of them, or none)
const MODEL_WORDS: Record<string, ReplyLabel> = {
  interested: "interested",
  "wants a time": "wants_time",
  "has a question": "question",
  "not now": "not_now",
  "not interested": "not_interested",
  "wrong person": "wrong_person",
  "out of office": "out_of_office",
  "automatic reply": "auto_reply",
  "spam or abuse": "spam",
  stop: "stop",
};

const must = <T>(result: { data: T; error: { code?: string } | null }, what: string): T => {
  if (result.error) throw new DbError(what, result.error.code);
  return result.data;
};

/**
 * The label of a reply's text for the client of `db`: the stop words first (no model call, nothing counted); else one classify call on the
 * account's AI, within its caps; null when the text is empty, the account cannot use AI now, or the model gives none or fails.
 */
export async function labelReply(db: ScopedDb, text: string, client?: Anthropic): Promise<ReplyLabel | null> {
  const rule = stopRule(text);
  if (rule) return rule;
  if (text.trim() === "") return null;
  const facts = must(await db.rpc("ai_step_facts", {}), "read the AI add-on") as AiFacts | null;
  if (aiBlocked(false, facts, "outreach") || !aiConfigured(client)) return null;
  if (facts!.plan_counts && must(await db.rpc("usage_take", { p_metric: "ai_messages", p_qty: 1, p_always: false }), "count the written replies") === "limit") return null;
  const spend = async (usage: { model: string; costMicrocents: number }) => must(await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents }), "count the AI use");
  try {
    // funding: false: prospecting runs only in Trifecta's own ai-agency account (OB001), never a funding one
    const out = await runAiStep({ kind: "classify", input: { "message.last_inbound": text }, labels: Object.keys(MODEL_WORDS), guardrails: facts!.never, facts: facts!.jobs, funding: false, timeZone: facts!.timezone ?? "UTC", run: aiRun(db, "reply_labels"), client });
    await spend(out);
    return Object.hasOwn(MODEL_WORDS, out.output) ? MODEL_WORDS[out.output]! : null;
  } catch (failure) {
    if (!(failure instanceof AiError)) throw failure;
    if (failure.usage) await spend(failure.usage);
    console.error("reply label: no model answer", { code: failure.code });
    return null;
  }
}
