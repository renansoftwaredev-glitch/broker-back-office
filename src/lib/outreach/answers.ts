// Task R6d-2 (lead engine spec rev 8 R6d "The yes flow", Screen decisions 7 and 8; Rulings EN418, EN425; EN428 C28, C31; carry C227; R6d-1
// not built 3): the answer to a prospect's positive reply. When a reply is labelled interested, wants a time or has a question (the poll, or a
// person's label on the Replies board), yesFlow makes its lead's deal at "Replied / Interested" (outreach_yes_start), starts the company's full
// audit with its person tasks the run owner's and optional (startFullAuditForReply, EN428 C28), and drafts the answer (draftAnswer): the
// greeting, a thank-you, the three strongest findings as their own sentences, one offer phrase whose company fact exists and that answers a
// finding it states, and the close, checked as kind 'answer' (the Rules check, then the Fact check) and kept as an outreach_checks revision of
// the reply. It shows in Needs you. A person sends it (outreach_answer_send, src/lib/actions/replies.ts), with its one-time booking link as a
// paragraph of its own above the footer (bookingParagraph), through the outreach gate (C227). Nothing here sends.
// Also: answerDueAt, the 2-business-hour clock in Trifecta's own hours and zone (Screen decision 8); waitsUntil, the date a "not now" or
// out-of-office reply asks us to wait until (or the default, said as not read).
import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { outreachContext, serviceFactCheck } from "@/lib/automation/outreach-draft";
import { DbError } from "@/lib/automation/errors";
import { findingsV2, startFullAuditForReply } from "@/lib/business-audit/server";
import { type ClosedDay, type HoursRange } from "@/lib/conversations/hours";
import type { Json } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { runChecks, saveCheck } from "./checks-pipeline";
import type { FactSheet } from "./fact-sheet";
import { PHRASES, type PhraseId, phraseAvailable, slotsOf } from "./phrases";
import { answerDue } from "./replies/board";
import type { CheckCtx } from "./rules-check";
import { type DraftSentence, type DraftStructure, MAX_SUBJECT, type RenderCtx } from "./structure";

// ---------------------------------------------------------------- the clock (Screen decision 8)

/** Trifecta's own business hours: client_business_hours and client_closed_days of the own account, in its zone. */
export type BusinessHours = { hours: HoursRange[]; closed: ClosedDay[]; timeZone: string };

/** When a person's answer is due: 2 hours of the account's open hours after the reply (nights, weekends and closed days skipped). */
export const answerDueAt = (receivedAt: Date, hours: BusinessHours): Date => answerDue(receivedAt, hours.hours, hours.closed, hours.timeZone);

// ---------------------------------------------------------------- the structure

const COURTESY = "Thanks for getting back to me."; // EN428 C31's passing thank-you (rules-check.ts ANSWER_COURTESY)
const OFFERS = (Object.keys(PHRASES) as PhraseId[]).filter((id) => PHRASES[id].answers);
const MAX_FINDINGS = 3;

/**
 * The drafted answer: the thread's subject, "Hi {first name}," (or the team), the thank-you, the three strongest findings (by severity, then
 * the newer day, then the sheet's order) each as its own stored sentence bound to it, the first offer of the library whose company fact exists
 * and that answers one of them, and "If it would help, just reply to this email." Pure.
 */
export function answerStructure(sheet: FactSheet, input: { subject: { text: string; facts: string[] }; severity: Readonly<Record<string, number>> }): DraftStructure {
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
      { text: COURTESY, facts: [] },
      ...findings.map((f): DraftSentence => ({ text: f.text, facts: [f.id] })),
      // an offer's one slot is {trade} (phraseAvailable checked it has a value)
      ...(offer ? [{ phrase: offer, slots: slotsOf(PHRASES[offer].text).map((name) => ({ name, value: sheet.trade?.name ?? "" })) }] : []),
      { phrase: "close_reply", slots: [] },
    ],
  };
}

// ---------------------------------------------------------------- the booking link (made when it is sent; never checked or stored in clear)

/** The link's paragraph, word for word as message_begin reads it (20261028112956_outreach_answers.sql). */
export const BOOKING_LINE = "If it helps to talk it through, pick a time that suits you: {link} (this link works once).";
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

// A month and day with no year: this year's, else next year's when that day has passed.
function nextOn(today: Date, month: number, day: number, year?: number): Date | null {
  if (year !== undefined) return utcDay(year, month, day);
  const date = utcDay(today.getUTCFullYear(), month, day);
  return date && date < today ? utcDay(today.getUTCFullYear() + 1, month, day) : date;
}

// The explicit dates first (the earliest in the text wins), then a month, then a day said in words.
function readDay(text: string, today: Date): Date | null {
  const explicit: { at: number; date: Date | null }[] = [];
  for (const m of text.matchAll(new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`, "gi"))) {
    explicit.push({ at: m.index, date: nextOn(today, monthOf(m[1]!), Number(m[2]), m[3] ? Number(m[3]) : undefined) });
  }
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b(?:,?\\s+(\\d{4}))?`, "gi"))) {
    explicit.push({ at: m.index, date: nextOn(today, monthOf(m[2]!), Number(m[1]), m[3] ? Number(m[3]) : undefined) });
  }
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) explicit.push({ at: m.index, date: utcDay(Number(m[1]), Number(m[2]) - 1, Number(m[3])) });
  for (const m of text.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?(?![\d/])/g)) {
    const year = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : undefined;
    explicit.push({ at: m.index, date: nextOn(today, Number(m[1]) - 1, Number(m[2]), year) });
  }
  const first = explicit.filter((e) => e.date !== null).sort((a, b) => a.at - b.at)[0];
  if (first) return first.date;
  const lower = text.toLowerCase();
  const month = new RegExp(`\\b(?:in|until|after|by|around|early|mid|late|till|til)\\s+${MONTH}\\b`, "i").exec(lower);
  if (month) {
    const m = monthOf(month[1]!);
    const date = utcDay(today.getUTCFullYear(), m, 1)!;
    return date <= today ? utcDay(today.getUTCFullYear() + 1, m, 1) : date;
  }
  if (/\bnext month\b/.test(lower)) return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
  if (/\bnext week\b/.test(lower)) return addDays(today, ((8 - today.getUTCDay()) % 7) || 7); // the next Monday
  if (/\btomorrow\b/.test(lower)) return addDays(today, 1);
  const span = /\bin\s+(\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a couple of|couple of)\s+(day|week|month)s?\b/.exec(lower);
  if (span) {
    const n = /^\d+$/.test(span[1]!) ? Number(span[1]) : NUMBERS[span[1]!.replace(/^a couple of$|^couple of$/, "couple")]!;
    if (span[2] === "day") return addDays(today, n);
    if (span[2] === "week") return addDays(today, 7 * n);
    return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + n, today.getUTCDate()));
  }
  const weekday = new RegExp(`\\b(?:on|until|till|after|next)\\s+(${WEEKDAYS.join("|")})\\b`).exec(lower);
  if (weekday) return addDays(today, ((WEEKDAYS.indexOf(weekday[1]!) - today.getUTCDay() + 7) % 7) || 7);
  return null;
}

/**
 * The day a "not now" or out-of-office reply asks us to wait until, read from its words in `timeZone` (the first date it names; a day with no
 * year that has passed is next year's), and whether it was read; one it cannot read (or one over 400 days away) is the default wait. Pure.
 */
export function waitsUntil(label: "not_now" | "out_of_office", text: string, receivedAt: Date, timeZone: string): { day: string; read: boolean } {
  const today = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone }).format(receivedAt)}T00:00:00Z`);
  const day = readDay(text, today);
  if (day && day >= today && day <= addDays(today, MAX_WAIT_DAYS)) return { day: iso(day), read: true };
  return { day: iso(addDays(today, ANSWER_WAIT_DAYS[label])), read: false };
}

// ---------------------------------------------------------------- drafting (through the service role's scopedDb for Trifecta's own account)

const rows = <T>({ data, error }: { data: unknown; error: { code?: string } | null }, what: string): T[] => {
  if (error) throw new DbError(what, error.code);
  return (data ?? []) as T[];
};

type Reply = { id: number; contact_id: number; mailbox_id: number; body: string | null; created_at: string; direction: string };
export type AnswerContext = { leadId: number; companyId: number | null; sheet: FactSheet; ctx: CheckCtx; render: RenderCtx; subject: { text: string; facts: string[] } };

/**
 * What an answer to reply `messageId` is written and checked with (the poll's draft and a person's edit share it): its lead's sheet and the
 * renderer's context as a follow-up's, from the mailbox that received the reply (its person signs it and its footer), the subject of the
 * email the reply answered (its own fact-bound line, or its words), shown as "Re:", and the reply's words for the Rules check (EN428 C31).
 */
export async function answerContext(db: ScopedDb, messageId: number, now = new Date()): Promise<AnswerContext> {
  const [reply] = rows<Reply>(await db.select("messages", "id, contact_id, mailbox_id, body, created_at, direction").eq("id", messageId), "read the reply");
  if (!reply || reply.direction !== "in" || reply.mailbox_id === null) throw new DbError("read the reply", "P0002");
  const [lead] = rows<{ id: number; company_id: number | null }>(
    await db.select("outbound_leads", "id, company_id, outbound_runs!inner(kind)").eq("contact_id", reply.contact_id).eq("outbound_runs.kind", "prospecting")
      .order("id", { ascending: false }).limit(1),
    "read the lead",
  );
  if (!lead) throw new DbError("read the lead", "P0002");
  const [base, boxes, sends] = await Promise.all([
    outreachContext(db, lead.id, 2, { now }),
    db.select("sender_mailboxes", "person_id, first_name, last_name").eq("id", reply.mailbox_id),
    db.select("messages", "subject, check_id").eq("contact_id", reply.contact_id).eq("mailbox_id", reply.mailbox_id).eq("purpose", "outreach").eq("direction", "out")
      .lte("created_at", reply.created_at).order("created_at", { ascending: false }).limit(1),
  ]);
  const box = rows<{ person_id: string | null; first_name: string; last_name: string }>(boxes, "read the mailbox")[0];
  const send = rows<{ subject: string | null; check_id: number | null }>(sends, "read the email it answers")[0];
  const [carried] = send?.check_id
    ? rows<{ structure: Json; subject: string | null }>(await db.select("outreach_checks", "structure, subject").eq("id", send.check_id), "read the email's check")
    : [];
  const stored = (carried?.structure as { subject?: { text?: unknown; facts?: unknown } } | undefined)?.subject;
  const words = (carried?.subject ?? send?.subject ?? "").replace(/^\s*(?:(?:re|fwd?)\s*:\s*)+/i, "").trim().slice(0, MAX_SUBJECT);
  const subject = typeof stored?.text === "string" && Array.isArray(stored.facts) ? { text: stored.text, facts: stored.facts as string[] } : { text: words || "Your reply", facts: [] };
  return {
    leadId: lead.id,
    companyId: lead.company_id,
    sheet: base.sheet,
    ctx: { kind: "answer", step: 2, earlierStepSent: true, conversationOnRecord: true, names: [], replyText: reply.body },
    render: {
      ...base.render,
      sender: box?.person_id ? { personId: box.person_id, firstName: box.first_name, name: `${box.first_name} ${box.last_name}` } : base.render.sender,
      replying: true,
    },
    subject,
  };
}

/**
 * The answer to reply `messageId`, drafted and checked once (asked again, it answers the reply's newest revision): its id. The Fact check as
 * the poll's (a demo agency's answers without the model; no AI for the account: unavailable, so it waits for Check again).
 */
export async function draftAnswer(db: ScopedDb, messageId: number, opts: { client?: Anthropic; now?: Date } = {}): Promise<{ checkId: number }> {
  const [existing] = rows<{ id: number }>(
    await db.select("outreach_checks", "id").eq("kind", "answer").eq("reply_message_id", messageId).is("superseded_by", null).limit(1),
    "read the answer",
  );
  if (existing) return { checkId: existing.id };
  const context = await answerContext(db, messageId, opts.now);
  const findings = context.companyId === null ? [] : await findingsV2(db, context.companyId);
  const severity = Object.fromEntries(findings.map((f) => [`finding:${f.id}`, f.severity]));
  const structure = answerStructure(context.sheet, { subject: context.subject, severity });
  const result = await runChecks({ structure, sheet: context.sheet, ctx: context.ctx, render: context.render, fact: await serviceFactCheck(db, context.leadId, opts.client) });
  return { checkId: await saveCheck(db, { leadId: context.leadId, key: { kind: "answer", replyMessageId: messageId }, result }) };
}

type YesStart = { lead_id: number; company_id: number | null; owner: string | null; opportunity_id: number | null; made: boolean; received_at: string };

/**
 * The "yes" flow for a positive reply (spec R6d 1 to 3): the deal, the full audit (once per reply; one already running is left to run), the
 * drafted answer. Null for a reply that is not positive or has no prospecting lead. A refusal of the audit (a site that asked not to be read,
 * the month's audits used up) is logged by code and the answer is still drafted.
 */
export async function yesFlow(db: ScopedDb, messageId: number, opts: { client?: Anthropic; now?: Date } = {}): Promise<{ checkId: number; opportunityId: number | null } | null> {
  const { data, error } = await db.rpc("outreach_yes_start", { p_message_id: messageId });
  if (error) throw new DbError("make the deal", error.code);
  const start = data as YesStart | null;
  if (!start) return null;
  if (start.company_id !== null && start.owner !== null) {
    const started = rows(await db.select("business_audits", "id").eq("company_id", start.company_id).eq("mode", "full").gte("started_at", start.received_at).limit(1), "read the audits");
    if (started.length === 0) {
      try {
        await startFullAuditForReply(db, start.company_id, start.owner);
      } catch (failure) {
        console.error("yes flow: the full audit did not start", { code: failure instanceof DbError ? failure.code : "UNEXPECTED", messageId });
      }
    }
  }
  const { checkId } = await draftAnswer(db, messageId, opts);
  return { checkId, opportunityId: start.opportunity_id };
}
