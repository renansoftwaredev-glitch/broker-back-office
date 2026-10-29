// Task R6d-2 (lead engine spec rev 8 R6d "The yes flow", Screen decisions 4, 7 and 8; Ruling EN418): an answer's words on the Replies board,
// pure (the page, the actions and the tests share them). What a drafted answer's checks allow (Send only once both passed and it quotes only
// current facts; Check again while the Fact check could not run), what a person's Send did, and the wait a "not now" reply asked for.
import { reasonText } from "@/lib/automation/describe";
import { wallClockToIso } from "@/lib/time";

/** What a person's Send on an answer did: it went (or a demo agency recorded it), the gate held or blocked it, or the mailbox's send failed. */
export type AnswerOutcome =
  | { status: "sent" | "demo"; messageId: number }
  | { status: "held"; reason: string; until: string | null }
  | { status: "blocked" | "failed" | "unknown"; reason: string };

/** The outcome in words; `when` writes a time in the account's zone. */
export function answerOutcomeWords(outcome: AnswerOutcome, when: (iso: string) => string): string {
  switch (outcome.status) {
    case "sent":
      return "Answer sent. It is in Waiting on them now.";
    case "demo":
      return "Answer recorded as sent. This is demo data, so nothing left the app.";
    case "held":
      if (outcome.reason === "OUTREACH_DUPLICATE") return "Already sent or sending today."; // EN479 M13, EN482 M-e: a double press; Send would refuse again
      // Task R6f-1 (carry C244): a hold with its time is sent by itself then (laterOf)
      return `Not sent yet: ${reasonText(outcome.reason)}.${outcome.until ? ` ${laterLine(when(outcome.until))} Cancel stops that.` : " Press Send again once that changes."}`;
    case "unknown":
      return `It is not known whether the answer went (${reasonText(outcome.reason)}). Look in the mailbox's Sent folder before sending it again.`;
    default:
      // fix round (EN491 M4): someone else at the business wrote the reply: said as the ruling words it
      return Object.hasOwn(ANSWER_REFUSALS, outcome.reason) ? ANSWER_REFUSALS[outcome.reason]! : `Not sent: ${reasonText(outcome.reason)}.`;
  }
}

/** outreach_answer_send's refusals (and its later send's, outreach_answer_send_later), in an answer's words. */
export const ANSWER_REFUSALS: Readonly<Record<string, string>> = {
  OB024: "This answer can be sent once it passes the Rules check and the Fact check.",
  OB033: "This answer quotes a fact that is out of date or no longer open. Edit it to leave that fact out.",
  OB055: "This reply asks for no answer now: an answer goes to a reply that is interested, wants a time or has a question, or to a not-now reply from the day it gave.",
  "55000": "This answer changed or was sent already. Reload to see it.",
  "42501": "This answer was not found. Reload to see the newest.",
  CR007: "Only owners, admins, the run's reviewers and the person whose mailbox got the reply send its answer.",
  // fix round (Ruling EN491): its later send waited too long (M2), they wrote again (M5), someone else at the business wrote it (M4)
  OB060: "It waited too long to go by itself (3 business days): press Send again.",
  OB061: "They wrote again since: answer their newest reply.",
  OB062: "Someone else at the business wrote this reply; add them as a contact to answer them.",
};

const laterLine = (from: string) => `Send when the window opens: it goes by itself from ${from}, through both checks and the sending rules again.`;

/**
 * Task R6f-1 (carry C244): what an answer's Send leaves for later (outreach_checks.send_at and send_code). A hold with its time (but a same-day
 * duplicate: it went) is sent by itself then, through the same checks and the gate; a block, a failure or a refusal puts it back in Needs you
 * with its code; once it went, nothing is left.
 */
export function laterOf(outcome: AnswerOutcome): { send_at: string | null; send_code: string | null } {
  switch (outcome.status) {
    case "sent":
    case "demo":
      return { send_at: null, send_code: null };
    case "held":
      if (outcome.reason === "OUTREACH_DUPLICATE") return { send_at: null, send_code: null };
      return { send_at: outcome.until, send_code: outcome.reason };
    default:
      return { send_at: null, send_code: outcome.reason };
  }
}

/**
 * The board's line for what laterOf left: the later send waiting (when, the hold it waits for and, fold EN492 N3, until when it goes by
 * itself: `until`, 3 business days after the press), or why it is back in Needs you.
 */
export function laterWords(at: string | null, code: string | null, when: (iso: string) => string, until: string | null): string | null {
  if (at) return `${laterLine(when(at))} Held now: ${reasonText(code)}.${until ? ` It goes by itself until ${when(until)}; after that, press Send again.` : ""}`;
  if (code) return Object.hasOwn(ANSWER_REFUSALS, code) ? ANSWER_REFUSALS[code]! : `Not sent: ${reasonText(code)}.`;
  return null;
}

/** A drafted answer's checks as the board reads them (outreach_checks; `stale`: it quotes a fact no longer current, R6b-4's rule). */
export type AnswerCheck = { rulesResult: string; factResult: string | null; passed: boolean; stale: boolean; problems: string[]; factReasons: string[] };
export type AnswerState = { state: "ready" | "refused" | "unsupported" | "unavailable" | "stale"; words: string; send: boolean; checkAgain: boolean };

/** Whether the answer can be sent, and why not, in words. A failed Rules or Fact check blocks the send (EN418); it is never a warning. */
export function answerState(c: AnswerCheck): AnswerState {
  if (c.rulesResult !== "passed") {
    return { state: "refused", words: `The Rules check refused it${c.problems.length ? `: ${c.problems.join(" ")}` : "."} Edit it to send it.`, send: false, checkAgain: false };
  }
  if (c.factResult === "unsupported") {
    return {
      state: "unsupported", send: false, checkAgain: false,
      words: `The Fact check found words the facts do not support${c.factReasons.length ? `: ${c.factReasons.join(" ")}` : "."} Edit it to send it.`,
    };
  }
  if (c.factResult !== "supported" || !c.passed) {
    return { state: "unavailable", words: "Can't send yet: the Fact check could not run. Nothing is sent meanwhile.", send: false, checkAgain: true };
  }
  if (c.stale) return { state: "stale", words: "It quotes a fact that is out of date or no longer open. Edit it to leave that fact out.", send: false, checkAgain: false };
  return { state: "ready", words: "Both checks passed.", send: true, checkAgain: false };
}

/** What the booking link line says before Send: the run's calendar books, or there is no link. */
export const BOOKING_NOTE = {
  link: "Send adds a link that books one call on the run's calendar (it works once, for 7 days), then the footer.",
  none: "Send adds the footer. No booking link: the run has no calendar whose booking page is on.",
} as const;

/**
 * The wait a "not now" or out-of-office reply asked for (R6d-1 not built 3), in words: the day stored, whether it was read from the reply or
 * is the usual wait, and that nothing goes before the day after. `day` writes a date (YYYY-MM-DD).
 */
export function waitWords(label: "not_now" | "out_of_office", waitsUntil: string | null, read: boolean, day: (date: string) => string): string {
  if (waitsUntil === null) return label === "not_now" ? "Asked us to write again later. The sequence stopped; a person writes when they asked." : "Away: the sequence goes on.";
  const next = new Date(`${waitsUntil}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const after = `nothing goes before ${day(next.toISOString().slice(0, 10))}`;
  const task = label === "not_now" ? ", and the run's owner has a task that day to write again" : "";
  if (!read) return `We could not read a date in the reply, so it waits the usual ${label === "not_now" ? "30 days" : "7 days"}: ${after}${task}.`;
  return label === "not_now" ? `Asked us to wait until ${day(waitsUntil)}: ${after}${task}.` : `Away until ${day(waitsUntil)}: ${after}.`;
}

/** Fix round (EN479 I3): whether the day a "not now" reply gave (YYYY-MM-DD) has come, in the account's zone: from that day on. */
export function waitCame(waitsUntil: string | null, now: Date, timeZone: string): boolean {
  return waitsUntil !== null && new Intl.DateTimeFormat("en-CA", { timeZone }).format(now) >= waitsUntil;
}

/** Fix round (EN479 I3): a "write again" task (outreach_reply_wait's engine key) opens its reply on Replies, where the answer is written. */
export function taskReplyLink(engineKey: string | null, clientId: number): string | null {
  const reply = /^outreach_wait:([1-9][0-9]{0,17})$/.exec(engineKey ?? "")?.[1];
  return reply ? `/clients/${clientId}/prospecting/replies?reply=${reply}#open-reply` : null;
}

/**
 * EN484 C-3: whether an answer (its newest revision, created at `createdAt`) was drafted before the day a "not now" reply gave began in the
 * account's zone: drafted for the reply's earlier positive label, so on the day it is replaced by a not-now draft. One drafted on the day or
 * after (a person's edit included) stays, and so does any answer to another label or to a reply with no day.
 */
export function draftedBeforeDay(createdAt: string, reply: { reply_label: string | null; waits_until: string | null }, timeZone: string): boolean {
  if (reply.reply_label !== "not_now" || reply.waits_until === null) return false;
  const start = wallClockToIso(`${reply.waits_until}T00:00`, timeZone);
  return start !== null && Date.parse(createdAt) < Date.parse(start);
}
