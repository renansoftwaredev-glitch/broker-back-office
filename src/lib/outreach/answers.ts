// Task R6d-2 (lead engine spec rev 8 R6d "The yes flow", Screen decisions 7 and 8; Rulings EN418, EN425; EN428 C28, C31; carry C227; R6d-1
// not built 3): the answer to a prospect's positive reply. When a reply is labelled interested, wants a time or has a question (the poll, or a
// person's label on the Replies board), yesFlow makes its lead's deal at "Replied / Interested" (outreach_yes_start), starts the company's full
// audit with its person tasks the run owner's and optional (startFullAuditForReply, EN428 C28), and drafts the answer (draftAnswer): the
// greeting, a thank-you, the three strongest findings as their own sentences, one offer phrase whose company fact exists and that answers a
// finding it states, and the close, checked as kind 'answer' (the Rules check, then the Fact check) and kept as an outreach_checks revision of
// the reply. It shows in Needs you. A person sends it (sendAnswer: outreach_answer_send with their own session, then message_begin and the
// mailbox), with its one-time booking link as a paragraph of its own above the footer (bookingParagraph), through the outreach gate (C227), in
// the reply's Gmail thread. Nothing goes without a person's Send.
// Also: answerDueAt, the 2-business-hour clock in Trifecta's own hours and zone (Screen decision 8); waitsUntil, the date a "not now" or
// out-of-office reply asks us to wait until (or the default, said as not read); afterReplyLabel, what a reply's label starts (the yes flow, or
// the wait it asked for), for the poll and a person's label alike.
import "server-only";
import { randomUUID } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appUrl } from "@/lib/app-url";
import { classify, DbError, ProviderError } from "@/lib/automation/errors";
import { answerDraftContext, serviceFactCheck } from "@/lib/automation/outreach-draft";
import { findingsV2, startFullAuditForReply } from "@/lib/business-audit/server";
import { type ClosedDay, type HoursRange } from "@/lib/conversations/hours";
import type { Database, Json } from "@/lib/database.types";
import { newLinkToken } from "@/lib/proposals/token";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { runChecks, saveCheck } from "./checks-pipeline";
import { CompanyFactError } from "./company-facts";
import type { FactSheet } from "./fact-sheet";
import { sendFromMailbox } from "./mailboxes";
import { PHRASES, type PhraseId, phraseAvailable, slotsOf } from "./phrases";
import { type AnswerOutcome, draftedBeforeDay, laterOf, waitCame } from "./answer-words";
import { answerDue } from "./replies/board";
import { POSITIVE, type ReplyLabel, stopText } from "./replies/labels";
import { outreachFooter, OutreachSendError } from "./send";
import type { DraftSentence, DraftStructure } from "./structure";

// ---------------------------------------------------------------- the clock (Screen decision 8)

/** Trifecta's own business hours: client_business_hours and client_closed_days of the own account, in its zone. */
export type BusinessHours = { hours: HoursRange[]; closed: ClosedDay[]; timeZone: string };

/** When a person's answer is due: 2 hours of the account's open hours after the reply (nights, weekends and closed days skipped). */
export const answerDueAt = (receivedAt: Date, hours: BusinessHours): Date => answerDue(receivedAt, hours.hours, hours.closed, hours.timeZone);

// ---------------------------------------------------------------- the structure

const COURTESY = "Thanks for getting back to me."; // EN428 C31's passing thank-you (rules-check.ts ANSWER_COURTESY)
// Fix round 2 (Ruling EN482 R1): a not-now reply's answer, written on the day they gave: it opens and closes for the time they asked for
const LATER_OPEN = "You asked to hear back around now.";
const LATER_CLOSE = "If now is a better time to talk, just reply to this email.";
const OFFERS = (Object.keys(PHRASES) as PhraseId[]).filter((id) => PHRASES[id].answers);
const MAX_FINDINGS = 3;

/**
 * The drafted answer: the thread's subject, "Hi {first name}," (or the team), the thank-you, the three strongest findings (by severity, then
 * the newer day, then the sheet's order) each as its own stored sentence bound to it, the first offer of the library whose company fact exists
 * and that answers one of them, and "If it would help, just reply to this email." Pure.
 */
export function answerStructure(sheet: FactSheet, input: { subject: DraftStructure["subject"]; severity: Readonly<Record<string, number>>; notNow?: boolean }): DraftStructure {
  const findings = sheet.facts
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => f.kind === "finding")
    .sort((a, b) => (input.severity[b.f.id] ?? 0) - (input.severity[a.f.id] ?? 0) || b.f.date.localeCompare(a.f.date) || a.i - b.i)
    .slice(0, MAX_FINDINGS)
    .map(({ f }) => f);
  const stated = new Set(findings.map((f) => f.key));
  const offer = OFFERS.find((id) => phraseAvailable(id, sheet.company, sheet) && PHRASES[id].answers!.some((key) => stated.has(key)));
  const greeting: DraftSentence = sheet.contactFirstName
    ? { phrase: "greet_name", slots: [{ name: "first_name", value: sheet.contactFirstName }] }
    : { phrase: "greet_team", slots: [{ name: "business_name", value: sheet.business.name }] };
  return {
    subject: input.subject,
    sentences: [
      greeting,
      { text: input.notNow ? LATER_OPEN : COURTESY, facts: [] },
      ...findings.map((f): DraftSentence => ({ text: f.text, facts: [f.id] })),
      // an offer's one slot is {trade} (phraseAvailable checked it has a value)
      ...(offer ? [{ phrase: offer, slots: slotsOf(PHRASES[offer].text).map((name) => ({ name, value: sheet.trade?.name ?? "" })) }] : []),
      input.notNow ? { text: LATER_CLOSE, facts: [] } : { phrase: "close_reply", slots: [] },
    ],
  };
}

// ---------------------------------------------------------------- the booking link (made when it is sent; never checked or stored in clear)

/** The link's paragraph, word for word as message_begin reads it (20261029032540_outreach_answers.sql). */
// fix round (EN479 M5): its 7 days said, as calendars.ts says them, so the sentence is still true after a week
export const BOOKING_LINE = "If it helps to talk it through, pick a time that suits you: {link}. The link works for one booking within 7 days.";
export const bookingParagraph = (link: string) => BOOKING_LINE.replace("{link}", link);
/** The answer's body as sent: the checked text, the link's paragraph when there is a link, the footer. */
export const answerBody = (checked: string, link: string | null, footer: string) => [checked, ...(link ? [bookingParagraph(link)] : []), footer].join("\n\n");

// ---------------------------------------------------------------- the date a reply asks us to wait until (R6d-1 not built 3)

/** [A] the wait when no date can be read: a "not now" a month, an out-of-office a week. */
export const ANSWER_WAIT_DAYS = { not_now: 30, out_of_office: 7 } as const;
const MAX_WAIT_DAYS = 400;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, couple: 2 };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utcDay = (y: number, m: number, d: number) => {
  const day = new Date(Date.UTC(y, m, d));
  return day.getUTCMonth() === ((m % 12) + 12) % 12 && day.getUTCDate() === d ? day : null; // no Feb 30
};
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const monthOf = (word: string) => MONTHS.indexOf(word.slice(0, 3).toLowerCase());

const RECENT_PAST_DAYS = 60; // [A] fix round (EN479 I2): a day with no year this many days back or fewer is that past day, not next year's
// A month and day with no year: this year's; one that has passed is next year's. Fix round 2 (EN482 M-a): for out of office only
// (`recentPast`), one that passed 60 days ago or less stays that past day (an old note's date), so it is not read; a "not now" day is the next.
function nextOn(today: Date, month: number, day: number, year: number | undefined, recentPast: boolean): Date | null {
  if (year !== undefined) return utcDay(year, month, day);
  const date = utcDay(today.getUTCFullYear(), month, day);
  return date && date < addDays(today, recentPast ? -RECENT_PAST_DAYS : 0) ? utcDay(today.getUTCFullYear() + 1, month, day) : date;
}

// Fix round (EN479 I2): the words before a date that make it the day they are back or the wait's end ("until Nov 3", "Oct 28 - Nov 3",
// "back on Monday, Dec 21", "returning Nov 4", "in the office Jan 4"), so a range reads as its end, never its start
const ENDS = /(?:\b(?:until|through|thru|till|til|to|back|return|returns|returning|in the office)|[-–—])\s*(?:on\s+)?(?:the\s+)?(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\s+)?$/i;
// EN484 C-2: the words before a date in an out-of-office reply that make it no return day ("closed Nov 11", "since 06/15", "est. March 3",
// "sale Dec 5", "ends Nov 30")
const NOT_RETURN = /\b(?:closed|since|est\.|sale|ends)\s*(?:on\s+)?(?:the\s+)?$/i;
const WEEKDAY = new RegExp(`\\b(next\\s+)?(${WEEKDAYS.join("|")})\\b`, "gi");
// Task R6f-1 (carry C256): "next week" right before or after a weekday ("Friday, next week", "Friday of next week", "next week, on Friday")
// is one date: that weekday in the week that starts next Monday
const WEEKDAY_NEXT_WEEK = new RegExp(`\\b(?:(${WEEKDAYS.join("|")}),?\\s+(?:of\\s+)?next week|next week,?\\s+(?:on\\s+)?(${WEEKDAYS.join("|")}))\\b`, "gi");
const SPAN = /\bin\s+(\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a couple of|couple of)\s+(day|week|month)s?\b/gi;

type Candidate = { at: number; date: Date | null; end: boolean; explicit: boolean; prefixed: boolean };

/**
 * Every date the text names, each with where it is and whether an end word comes right before it. Explicit dates ("Nov 3", "3 November",
 * "2026-11-03", "11/3") and, fix round 2 (EN482 R3), dates said in words ("Monday", "next week", "tomorrow", "in 3 weeks", "in February",
 * "next month"), so "back Monday" is an end like "back Nov 3".
 */
function candidates(text: string, today: Date, recentPast: boolean): Candidate[] {
  const out: Candidate[] = [];
  const add = (at: number, date: Date | null, explicit: boolean, prefixed = true) => {
    // EN484 C-2: out of office, a date right after "closed", "since", "est.", "sale" or "ends" is a closure, a signature or a promotion
    if (recentPast && NOT_RETURN.test(text.slice(Math.max(0, at - 40), at))) return;
    out.push({ at, date, explicit, prefixed, end: ENDS.test(text.slice(Math.max(0, at - 40), at)) });
  };
  for (const m of text.matchAll(new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`, "gi"))) {
    add(m.index, nextOn(today, monthOf(m[1]!), Number(m[2]), m[3] ? Number(m[3]) : undefined, recentPast), true);
  }
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b(?:,?\\s+(\\d{4}))?`, "gi"))) {
    add(m.index, nextOn(today, monthOf(m[2]!), Number(m[1]), m[3] ? Number(m[3]) : undefined, recentPast), true);
  }
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) add(m.index, utcDay(Number(m[1]), Number(m[2]) - 1, Number(m[3])), true);
  for (const m of text.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?(?![\d/])/g)) {
    const year = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : undefined;
    add(m.index, nextOn(today, Number(m[1]) - 1, Number(m[2]), year, recentPast), true);
  }
  for (const m of text.matchAll(new RegExp(`\\b(?:in|until|after|by|around|early|mid|late|till|til)\\s+${MONTH}\\b(?!\\.?\\s+\\d)`, "gi"))) {
    const month = monthOf(m[1]!);
    const first = utcDay(today.getUTCFullYear(), month, 1)!;
    add(m.index + m[0].length - m[1]!.length, first <= today ? utcDay(today.getUTCFullYear() + 1, month, 1) : first, false);
  }
  for (const m of text.matchAll(/\bnext month\b/gi)) add(m.index, new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1)), false);
  const nextMonday = addDays(today, ((8 - today.getUTCDay()) % 7) || 7);
  const qualified = [...text.matchAll(WEEKDAY_NEXT_WEEK)].map((m) => ({ from: m.index, to: m.index + m[0].length, day: (m[1] ?? m[2])!.toLowerCase() }));
  const inQualified = (at: number) => qualified.some((q) => at >= q.from && at < q.to);
  for (const q of qualified) add(q.from, addDays(nextMonday, (WEEKDAYS.indexOf(q.day) + 6) % 7), false);
  for (const m of text.matchAll(/\bnext week\b/gi)) if (!inQualified(m.index)) add(m.index, nextMonday, false); // the next Monday
  for (const m of text.matchAll(/\btomorrow\b/gi)) add(m.index, addDays(today, 1), false);
  for (const m of text.matchAll(SPAN)) {
    const word = m[1]!.toLowerCase();
    const n = /^\d+$/.test(word) ? Number(word) : NUMBERS[word.replace(/^a couple of$|^couple of$/, "couple")]!;
    const date = m[2]!.toLowerCase() === "day" ? addDays(today, n) : m[2]!.toLowerCase() === "week" ? addDays(today, 7 * n)
      : new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + n, today.getUTCDate()));
    add(m.index, date, false);
  }
  const explicitAt = out.filter((c) => c.explicit).map((c) => c.at);
  for (const m of text.matchAll(WEEKDAY)) {
    // "Monday, December 21st" is one day: the explicit date that starts right after the weekday names it (EN484 C-1: only such a date, by
    // position; "Friday 5pm" and "Monday the 2nd" keep the weekday)
    const after = m.index + m[0].length;
    if (inQualified(m.index)) continue; // C256: read with its "next week" above
    if (explicitAt.some((at) => at >= after && /^[\s,]{1,3}$/.test(text.slice(after, at)))) continue;
    const before = text.slice(Math.max(0, m.index - 12), m.index);
    add(m.index, addDays(today, ((WEEKDAYS.indexOf(m[2]!.toLowerCase()) - today.getUTCDay() + 7) % 7) || 7), false,
      m[1] !== undefined || /\b(?:on|until|till|after)\s+$/i.test(before));
  }
  return out;
}

/**
 * The day the text asks us to wait until. Fix round 2 (EN482 R3): when it says when they are back or the wait ends (a date right after
 * "until", "back", "returning" and the like, in figures or in words), the first such date in range (from today to 400 days on) wins, and one
 * already past or too far is passed over; only with no such phrase at all, the latest explicit date, else the first date said in words.
 */
function readDay(text: string, today: Date, recentPast: boolean): Date | null {
  const inRange = (d: Date | null): d is Date => d !== null && d >= today && d <= addDays(today, MAX_WAIT_DAYS);
  const all = candidates(text, today, recentPast);
  const ends = all.filter((c) => c.end);
  if (ends.length > 0) return ends.filter((c) => inRange(c.date)).sort((a, b) => a.at - b.at)[0]?.date ?? null;
  const explicit = all.filter((c) => c.explicit && c.date !== null).sort((a, b) => b.date!.getTime() - a.date!.getTime())[0];
  if (explicit) return explicit.date;
  // a weekday alone ("we open Monday to Friday") is no date; "on Monday", "next Monday" is
  return all.filter((c) => !c.explicit && c.prefixed && c.date !== null).sort((a, b) => a.at - b.at)[0]?.date ?? null;
}

/**
 * The day a "not now" or out-of-office reply asks us to wait until, read from its words in `timeZone` (fix round 2, EN482 R3: only the
 * words above a signature and outside list-footer lines, as the stop words read them), and whether it was read; one it cannot read (or one
 * over 400 days away) is the default wait. Pure.
 */
export function waitsUntil(label: "not_now" | "out_of_office", text: string, receivedAt: Date, timeZone: string): { day: string; read: boolean } {
  const today = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone }).format(receivedAt)}T00:00:00Z`);
  const day = readDay(stopText(text), today, label === "out_of_office");
  if (day && day >= today && day <= addDays(today, MAX_WAIT_DAYS)) return { day: iso(day), read: true };
  return { day: iso(addDays(today, ANSWER_WAIT_DAYS[label])), read: false };
}

// ---------------------------------------------------------------- drafting (through the service role's scopedDb for Trifecta's own account)

const rows = <T>({ data, error }: { data: unknown; error: { code?: string } | null }, what: string): T[] => {
  if (error) throw new DbError(what, error.code);
  return (data ?? []) as T[];
};

/**
 * The answer to reply `messageId`, drafted and checked once (asked again, it answers the reply's newest revision): its id. The Fact check as
 * the poll's (a demo agency's answers without the model; no AI for the account: unavailable, so it waits for Check again).
 */
export async function draftAnswer(db: ScopedDb, messageId: number, opts: { client?: Anthropic; now?: Date } = {}): Promise<{ checkId: number }> {
  const [existing] = rows<{ id: number; created_at: string }>(
    await db.select("outreach_checks", "id, created_at").eq("kind", "answer").eq("reply_message_id", messageId).is("superseded_by", null).limit(1),
    "read the answer",
  );
  if (existing && !(await replacedOnItsDay(db, messageId, existing, opts.now ?? new Date()))) return { checkId: existing.id };
  const answer = await answerDraftContext(db, messageId, opts.now);
  const findings = answer.companyId === null ? [] : await findingsV2(db, answer.companyId);
  const severity = Object.fromEntries(findings.map((f) => [`finding:${f.id}`, f.severity]));
  const { sheet, ctx, render } = answer.context;
  const structure = answerStructure(sheet, { subject: answer.subject, severity, notNow: answer.notNow });
  const result = await runChecks({ structure, sheet, ctx, render, fact: await serviceFactCheck(db, answer.leadId, opts.client) });
  return { checkId: await saveCheck(db, { leadId: answer.leadId, key: { kind: "answer", replyMessageId: messageId }, result }) };
}

const AUDIT_EVERY_DAYS = 30; // [A] Ruling EN481: a lead's reply-started full audit at most once in this many days
// EN484 C-3: on a not-now reply's day, an answer drafted before that day (for its earlier positive label) and not sent is drafted again as a
// not-now answer (saveCheck makes the new one its next revision); any other answer stays
async function replacedOnItsDay(db: ScopedDb, messageId: number, answer: { id: number; created_at: string }, now: Date): Promise<boolean> {
  const [reply] = rows<{ reply_label: string | null; waits_until: string | null; clients: { timezone: string } | null }>(
    await db.select("messages", "reply_label, waits_until, clients(timezone)").eq("id", messageId), "read the reply");
  const zone = reply?.clients?.timezone ?? "America/New_York";
  if (!reply || !waitCame(reply.waits_until, now, zone) || !draftedBeforeDay(answer.created_at, reply, zone)) return false;
  const went = rows(await db.select("messages", "id").eq("check_id", answer.id).in("status", ["sending", "sent", "delivered", "unknown", "demo"]).limit(1), "read whether it went");
  return went.length === 0;
}

type YesStart = { lead_id: number; company_id: number | null; owner: string | null; opportunity_id: number | null; made: boolean; received_at: string };

/**
 * The "yes" flow for a positive reply (spec R6d 1 to 3): the deal, the full audit (once per lead per 30 days [A], Ruling EN481), the
 * drafted answer. Null for a reply that is not positive or has no prospecting lead. A refusal of the audit (a site that asked not to be read,
 * the month's audits used up) is logged by code and the answer is still drafted.
 */
export async function yesFlow(db: ScopedDb, messageId: number, opts: { client?: Anthropic; now?: Date } = {}): Promise<{ checkId: number; opportunityId: number | null } | null> {
  const { data, error } = await db.rpc("outreach_yes_start", { p_message_id: messageId });
  if (error) throw new DbError("make the deal", error.code);
  const start = data as YesStart | null;
  if (!start) return null;
  if (start.company_id !== null && start.owner !== null) {
    const since = new Date((opts.now ?? new Date()).getTime() - AUDIT_EVERY_DAYS * 86_400_000).toISOString();
    // fix round 2 (EN482 M-c): an audit that failed does not count, so a reply after it starts another
    const started = rows(await db.select("business_audits", "id").eq("company_id", start.company_id).eq("mode", "full").gte("started_at", since)
      .not("status", "in", "(failed,auto_failed)").limit(1), "read the audits");
    if (started.length === 0) {
      try {
        await startFullAuditForReply(db, start.company_id, start.owner, start.opportunity_id); // C246: on the reply's deal
      } catch (failure) {
        console.error("yes flow: the full audit did not start", { code: failure instanceof DbError ? failure.code : "UNEXPECTED", messageId });
      }
    }
  }
  const { checkId } = await draftAnswer(db, messageId, opts);
  return { checkId, opportunityId: start.opportunity_id };
}

type ReplyZone = { body: string | null; created_at: string; contacts: { timezone: string | null; clients: { timezone: string } | null } | null };

/**
 * What a reply's label starts once it is stored (the poll's label, a person's label or lift): a positive label, the yes flow; "not now" and
 * out of office, the day they asked us to wait until, read from the reply in the contact's zone (else the account's) and kept on it
 * (outreach_reply_wait: the follow-ups wait until the day after; a "not now" gives the run's owner a task for that day); any other label clears
 * a wait an earlier label set. Answers whether a date was read (null when the label asks for no wait).
 */
export async function afterReplyLabel(db: ScopedDb, messageId: number, label: string | null, opts: { client?: Anthropic; now?: Date } = {}): Promise<{ read: boolean | null }> {
  if (label !== null && POSITIVE.has(label as ReplyLabel)) {
    await yesFlow(db, messageId, opts);
    return { read: null };
  }
  let wait: { day: string; read: boolean } | null = null;
  if (label === "not_now" || label === "out_of_office") {
    const [reply] = rows<ReplyZone>(await db.select("messages", "body, created_at, contacts(timezone, clients(timezone))").eq("id", messageId), "read the reply");
    if (!reply) throw new DbError("read the reply", "P0002");
    const zone = reply.contacts?.timezone ?? reply.contacts?.clients?.timezone ?? "America/New_York";
    wait = waitsUntil(label, reply.body ?? "", new Date(reply.created_at), zone);
  }
  const { error } = await db.rpc("outreach_reply_wait", { p_message_id: messageId, p_until: (wait?.day ?? null) as string });
  if (error) throw new DbError("keep the wait the reply asked for", error.code);
  return { read: wait?.read ?? null };
}

// ---------------------------------------------------------------- a person's Send (Screen decision 7; carry C227)

type AnswerSend = {
  lead_id: number; contact_id: number | null; mailbox_id: number | null; subject: string | null; body: string | null; link: boolean; reply_provider_id: string | null;
  thread_id: string | null; company_name: string;
};

// the send's outcome, recorded (the timeline line)
async function finish(db: ScopedDb, messageId: number, status: "sent" | "failed" | "unknown", providerRef: string | null, code: string | null) {
  const { error } = await db.rpc("message_finish", { p_message_id: messageId, p_status: status, p_provider_ref: providerRef as string, p_error_code: code as string });
  if (error) throw new DbError("record the answer", error.code);
}

/**
 * A person's Send on answer `checkId` (`userId` is theirs, `people` their own session: outreach_answer_send lets owners, admins, the run's
 * reviewers and the mailbox's own person send an answer that passed both checks, quotes only current facts and has not gone). It makes the
 * one-time booking link (its token here, only its hash stored), puts it and the footer under the checked text, and begins the send through
 * message_begin, so the gate decides it (carry C227: the reply's contact, mailbox and thread; never the caps; every block and hold); the
 * mailbox then sends it in the reply's Gmail thread. Throws DbError with outreach_answer_send's code, or for the database. Task R6f-1 (carry
 * C244): what it leaves for later is kept (keepLater): a hold with its time is sent by itself then (sendAnswerLater).
 */
export async function sendAnswer(
  people: SupabaseClient<Database>,
  db: ScopedDb,
  input: { clientId: number; checkId: number; userId: string; requestId: string; now?: Date },
): Promise<AnswerOutcome> {
  const once = newLinkToken();
  const { data, error } = await people.rpc("outreach_answer_send", { p_client_id: input.clientId, p_check_id: input.checkId, p_link_hash: once.hash });
  if (error || !data) throw new DbError("send the answer", error?.code);
  return keepLater(db, input.checkId, await deliver(db, data as AnswerSend, { ...input, once }), "press", once.hash);
}

// outreach_answer_send_later's refusals: the same checks as a person's Send (who may send it, the newest version, both checks, current facts,
// not gone, a reply that asks for an answer); fix round (EN491): within 3 business days of the press (OB060), and no newer reply (OB061)
const LATER_REFUSALS = new Set(["CR007", "55000", "OB024", "OB033", "OB055", "OB060", "OB061"]);

/**
 * Task R6f-1 (carry C244): the answers job's later send of answer `checkId`, held after a person's Send, once its time came:
 * outreach_answer_send_later takes it once through the same checks, for the person who pressed Send, and it goes as their Send goes (the
 * gate decides it again). A refusal puts it back in Needs you with its code; held again, it waits for the new time. Null when nothing was
 * due (cancelled, taken by another run, or not its time); any other failure leaves it for the next run.
 */
export async function sendAnswerLater(db: ScopedDb, input: { checkId: number; now?: Date }): Promise<AnswerOutcome | null> {
  const once = newLinkToken();
  const { data, error } = await db.rpc("outreach_answer_send_later", { p_check_id: input.checkId, p_link_hash: once.hash });
  if (error) {
    if (error.code && LATER_REFUSALS.has(error.code)) return keepLater(db, input.checkId, { status: "blocked", reason: error.code }, "later", null);
    throw new DbError("send the held answer", error.code);
  }
  if (!data) return null;
  const answer = data as AnswerSend & { user_id: string };
  let outcome: AnswerOutcome;
  try {
    outcome = await deliver(db, answer, { checkId: input.checkId, userId: answer.user_id, requestId: randomUUID(), now: input.now, once });
  } catch (failure) {
    // it was taken: back in Needs you with the failure's code (never left looking held); the job logs it. Fold (EN492 N1): its link stays,
    // since a step after the take (the mailbox's send, its record) may have failed with the email gone
    await keepLater(db, input.checkId, { status: "failed", reason: failureCode(failure) }, "later", null);
    throw failure;
  }
  return keepLater(db, input.checkId, outcome, "later", once.hash);
}

// C244: what a Send left for later, kept on the answer (laterOf) by its one writer, outreach_answer_later_set (fix round EN491 M3); the try's
// one-time link goes when nothing went with it (M2: held, blocked or failed; one that may have gone keeps it), and a later try is audited
async function keepLater(db: ScopedDb, checkId: number, outcome: AnswerOutcome, attempt: "press" | "later", linkHash: string | null): Promise<AnswerOutcome> {
  const later = laterOf(outcome);
  const unused = outcome.status === "held" || outcome.status === "blocked" || outcome.status === "failed";
  const { error } = await db.rpc("outreach_answer_later_set", {
    p_check_id: checkId, p_at: later.send_at as string, p_code: later.send_code as string, p_try: attempt, p_link_hash: (unused ? linkHash : null) as string,
  });
  if (error) throw new DbError("keep the answer's later send", error.code);
  return outcome;
}

// The send of an answer outreach_answer_send (or its later send) took: the link, the footer, message_begin and the gate, then the mailbox.
async function deliver(
  db: ScopedDb,
  answer: AnswerSend,
  input: { checkId: number; userId: string; requestId: string; now?: Date; once: ReturnType<typeof newLinkToken> },
): Promise<AnswerOutcome> {
  const { once } = input;
  if (answer.contact_id === null || answer.mailbox_id === null || answer.subject === null || answer.body === null) return { status: "blocked", reason: "OUTREACH_ANSWER" };
  let footer: Awaited<ReturnType<typeof outreachFooter>>;
  try {
    footer = await outreachFooter(db, { leadId: answer.lead_id, mailboxId: answer.mailbox_id, companyName: answer.company_name, now: input.now ?? new Date(), answer: true });
  } catch (failure) {
    if (failure instanceof OutreachSendError || failure instanceof CompanyFactError) return { status: "blocked", reason: failure.code };
    throw failure;
  }
  const body = answerBody(answer.body, answer.link ? appUrl(`/b/t/${once.token}`) : null, footer.footer);
  const send = {
    channel: "email", purpose: "outreach", provider: "gmail", subject: answer.subject, body, check_id: input.checkId, mailbox_id: answer.mailbox_id,
    unsubscribe_token: footer.token, user_id: input.userId, thread_id: answer.thread_id, request_id: input.requestId,
  };
  const begun = await db.rpc("message_begin", { p_contact_id: answer.contact_id, p_send: send as Json });
  if (begun.error) throw new DbError("check the sending rules", begun.error.code);
  const gate = begun.data as { go?: boolean; existing?: string; message_id?: number; to?: string; decision?: string; reason?: string; until?: string };
  if (gate.existing) return gate.existing === "failed" ? { status: "failed", reason: "ALREADY_FAILED" } : { status: gate.existing === "demo" ? "demo" : "sent", messageId: gate.message_id! };
  if (gate.decision === "demo") return { status: "demo", messageId: gate.message_id! };
  if (!gate.go) {
    const reason = gate.reason ?? "GATE_ERROR";
    return gate.decision === "hold" ? { status: "held", reason, until: gate.until ?? null } : { status: "blocked", reason };
  }
  const messageId = gate.message_id!;
  let providerId: string;
  try {
    ({ providerId } = await sendFromMailbox(db, answer.mailbox_id, {
      to: String(gate.to), subject: answer.subject, body, unsubscribeUrl: footer.unsubscribeUrl, thread: { id: answer.thread_id!, replyTo: answer.reply_provider_id },
    }));
  } catch (failure) {
    const code = failure instanceof ProviderError && /^[A-Z0-9_]{1,64}$/.test(failure.code) ? failure.code : "UNEXPECTED";
    console.error("answer: the mailbox's send failed", { code, messageId });
    // one that may have gone is unknown and never sent again; anything else (a read before the send among them) was refused: nothing went
    const status = !(failure instanceof DbError) && classify(failure, "at_most_once") === "unknown" ? "unknown" : "failed";
    await finish(db, messageId, status, null, code);
    return { status, reason: code };
  }
  await finish(db, messageId, "sent", providerId, null);
  return { status: "sent", messageId };
}
