// Task R6d-1 (lead engine spec rev 8 R6d "Reading": "Stop words first, then ai_classify into: interested, wants a time, has a question, not now
// (date), not interested, wrong person, out of office, bounce or auto-reply, spam or abuse, stop"; EN428 C29): a reply's label. The new text
// above the quoted thread (replyText) is read; the stop words decide first, with no model call (the texts' own opt-out reading, classifyInbound,
// plus the phrases people use in email), and a stop that calls the mail spam or abuse is spam; anything else goes to the model through the
// account's AI caps as every AI step does (ai_step_facts: having AI, the healthcare exclusion, the month's dollar cap; the plan's written replies
// taken first; its cost added after). No label (null) when the model cannot be asked or answers none: a person labels it on the Replies board.
// Labels are messages.reply_label's closed list; what each does is the database's (outreach_reply_settle). Logs carry codes only.
import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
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
// a stop that also calls the mail spam or abuse is a complaint (spam or abuse: blocked for every account, the mailbox paused)
const COMPLAINT = /\b(?:spam|spamming|spammer|spammers|abuse|abusive|harass|harassing|harassment|report you|reporting you|reported)\b/;

/** The stop words' label, before any model call: stop, spam (a stop that calls it spam or abuse), or null. */
export function stopRule(text: string): "stop" | "spam" | null {
  const kind = classifyInbound(text);
  const words = ` ${normalise(text)} `;
  const stop = kind === "opt_out_keyword" || kind === "opt_out_phrase" || EMAIL_STOPS.some((phrase) => words.includes(` ${phrase} `));
  if (!stop) return null;
  return COMPLAINT.test(words) ? "spam" : "stop";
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
  if (aiBlocked(false, facts) || !aiConfigured(client)) return null;
  if (facts!.plan_counts && must(await db.rpc("usage_take", { p_metric: "ai_messages", p_qty: 1, p_always: false }), "count the written replies") === "limit") return null;
  const spend = async (usage: { model: string; costMicrocents: number }) => must(await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents }), "count the AI use");
  try {
    const out = await runAiStep({ kind: "classify", input: { "message.last_inbound": text }, labels: Object.keys(MODEL_WORDS), guardrails: facts!.never, facts: facts!.jobs, client });
    await spend(out);
    return Object.hasOwn(MODEL_WORDS, out.output) ? MODEL_WORDS[out.output]! : null;
  } catch (failure) {
    if (!(failure instanceof AiError)) throw failure;
    if (failure.usage) await spend(failure.usage);
    console.error("reply label: no model answer", { code: failure.code });
    return null;
  }
}
