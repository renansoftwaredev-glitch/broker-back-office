// Monthly results (engine Task 91, EN224): the month the Results page and the email show, the numbers public.results_month returns, and
// the email's words. Pure: the page, the engine's email phase and the tests read the same functions. Every number is a database count or
// sum (definitions beside results_month in 20261015125258_monthly_results.sql), except the time given back, an [A] estimate (minutes.ts).
import { createHash } from "node:crypto";
import { z } from "zod";
import { CALL_INTENTS, type CallIntent } from "@/lib/calls/after-call";
import { formatCount, formatMoney } from "@/lib/format";
import { localDate, wallClockToIso } from "@/lib/time";
import { timeGivenBack, timeWords } from "./minutes";

/** How far back the page goes: this month (so far) and the 24 before it. */
export const MONTHS_BACK = 24;

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const monthFormat = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const nameFormat = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const asDate = (month: string) => new Date(`${month}-01T00:00:00Z`);

/** "2026-09" `n` months later (earlier when negative). */
export function addMonths(month: string, n: number): string {
  const d = asDate(month);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}

/** The client's month at `now`, on its own calendar. */
export const currentMonth = (now: Date, timeZone: string) => localDate(now, timeZone).slice(0, 7);
/** The last full month on the client's calendar: what the page shows first and the email reports. */
export const defaultMonth = (now: Date, timeZone: string) => addMonths(currentMonth(now, timeZone), -1);

/** The month in the address when it is one the page shows (this one, or one of the 24 before it), else null. */
export function shownMonth(raw: string, now: Date, timeZone: string): string | null {
  const current = currentMonth(now, timeZone);
  return MONTH.test(raw) && raw <= current && raw >= addMonths(current, -MONTHS_BACK) ? raw : null;
}
/** The month in the address when the page shows it, else the default. */
export const readMonth = (raw: string, now: Date, timeZone: string): string => shownMonth(raw, now, timeZone) ?? defaultMonth(now, timeZone);

/** The month's first instant and the next month's, in the client's zone ([start, end)), as results_month counts it. */
export function monthPeriod(month: string, timeZone: string): { start: string; end: string } {
  const at = (m: string) => {
    const iso = wallClockToIso(`${m}-01T00:00`, timeZone);
    if (!iso) throw new Error(`Could not read the start of ${m} in ${timeZone}`);
    return iso;
  };
  return { start: at(month), end: at(addMonths(month, 1)) };
}

/** A source in an address: the first 16 hex characters of the SHA-256 of the source as results_month returns it (trimmed). The words
 * never go into a URL (search_contacts matches the same key). */
export const sourceKey = (source: string) => createHash("sha256").update(source, "utf8").digest("hex").slice(0, 16);

/** "September 2026". */
export const monthWords = (month: string) => monthFormat.format(asDate(month));
/** "September". */
export const monthName = (month: string) => nameFormat.format(asDate(month));

/** The month picker's choices, newest first; this month reads "(so far)". */
export function monthChoices(now: Date, timeZone: string): { value: string; label: string }[] {
  const current = currentMonth(now, timeZone);
  return Array.from({ length: MONTHS_BACK + 1 }, (_, i) => {
    const value = addMonths(current, -i);
    return { value, label: i === 0 ? `${monthWords(value)} (so far)` : monthWords(value) };
  });
}

// ---------------------------------------------------------------- the numbers

const count = z.number().int().min(0);
const cents = z.number().int(); // net of refunds: a sum can be below zero in a month of refunds
const source = z.string().nullable();
const schema = z.object({
  month: z.string(),
  money: z.boolean(),
  leads: z.object({ total: count, sources: z.array(z.object({ source, leads: count })) }),
  revenue: z.object({ cents, invoices: count, sources: z.array(z.object({ source, cents, invoices: count })) }).nullable(),
  recovered: z.object({ cents, payments: count }).nullable(), // paid after a reminder went (EN227)
  installments: z.object({ cents, payments: count }).nullable(), // deposits and installments collected, never summed into recovered
  done: z.object({
    messages: count,
    messages_one_to_one: count,
    texts: count,
    text_back: count,
    review_replies: count,
    review_replies_auto: count,
    approvals: count,
    appointments: count,
  }),
  funding: z.object({ applications: count, funded: count, fees_cents: cents.nullable() }).nullable(),
  // AIO-1 B11: the month's calls by the reason their summary gave, and the urgent ones
  calls: z.object({ intents: z.record(z.string(), count), urgent: count }).default({ intents: {}, urgent: 0 }),
});
export type MonthResults = z.infer<typeof schema>;

/** results_month's answer, checked. */
export const parseResults = (raw: unknown): MonthResults => schema.parse(raw);

export const NO_SOURCE = "No source";
export const sourceLabel = (s: string | null) => s ?? NO_SOURCE;

/** How a number moved since the month before, in words. */
export function change(now: number, before: number): string {
  if (now === before) return "no change";
  return now > before ? `up ${formatCount(now - before)}` : `down ${formatCount(before - now)}`;
}

/** Sources by leads, most first; "No source" after a named one with as many. */
export const bySize = <T extends { source: string | null }>(rows: T[], size: (row: T) => number) =>
  [...rows].sort((a, b) => size(b) - size(a) || Number(a.source === null) - Number(b.source === null));

/** What "Done for you" lists, in its order (the page and the email). */
export const DONE_LINES = [
  { key: "text_back", label: "Missed calls answered by text" },
  { key: "review_replies_auto", label: "Review replies posted by a workflow" }, // never the replies a person wrote (I-2)
  { key: "approvals", label: "Messages approved and sent" },
  { key: "appointments", label: "Appointments booked online" },
  { key: "messages", label: "Texts and emails sent by workflows" },
] as const satisfies readonly { key: keyof MonthResults["done"]; label: string }[];

// ---------------------------------------------------------------- the email

/**
 * The monthly email, as plain text (the transactional senders send text). Its numbers are the page's headline numbers, last month in
 * brackets, and the link to the page. A funding or credit-repair client's email names no source (a lead tool's free text) and has no
 * revenue or recovery lines; a funding client's says applications, funded deals and fees. No contact, no lender, no AI wording. Ruling EN970
 * (F2-P): our own agency's funding client's (`own`) has the revenue, recovered and installment lines too (only owners are sent it, and
 * they hold the money power); still no sources.
 */
export function resultsEmail({
  clientName,
  agencyName,
  packKey,
  own = false,
  month,
  results: r,
  previous: p,
  link,
}: {
  clientName: string;
  agencyName: string;
  packKey: string | null;
  own?: boolean;
  month: string;
  results: MonthResults;
  previous: MonthResults;
  link: string;
}): { subject: string; body: string } {
  const statusOnly = packKey === "funding" || packKey === "credit-repair";
  const moneyLines = !statusOnly || (own && packKey === "funding");
  const n = (v: number, was: number) => `${formatCount(v)} (${formatCount(was)})`;
  const money = (v: number, was: number) => `${formatMoney(v)} (${formatMoney(was)})`;
  const lines: string[] = [
    `${clientName}: your ${monthWords(month)} in numbers, from your own records. ${monthName(addMonths(month, -1))} is in brackets.`,
    "",
    `Leads in: ${n(r.leads.total, p.leads.total)}`,
  ];
  if (!statusOnly && r.leads.sources.length > 0) {
    const top = bySize(r.leads.sources, (s) => s.leads);
    const more = top.length > 3 ? `, and ${top.length - 3} more` : "";
    lines.push(`Top sources: ${top.slice(0, 3).map((s) => `${sourceLabel(s.source)} ${formatCount(s.leads)}`).join(", ")}${more}`);
  }
  if (r.funding && p.funding) {
    lines.push(`Applications in: ${n(r.funding.applications, p.funding.applications)}`, `Funded deals: ${n(r.funding.funded, p.funding.funded)}`);
    if (r.funding.fees_cents !== null && p.funding.fees_cents !== null) lines.push(`Fees collected: ${money(r.funding.fees_cents, p.funding.fees_cents)}`);
  }
  if (moneyLines && r.revenue && p.revenue) {
    lines.push("", `Revenue from paid invoices: ${money(r.revenue.cents, p.revenue.cents)}`);
  }
  if (moneyLines && r.recovered && p.recovered) lines.push(`Money recovered after a reminder: ${money(r.recovered.cents, p.recovered.cents)}`);
  if (moneyLines && r.installments && p.installments) lines.push(`Deposits and installments collected: ${money(r.installments.cents, p.installments.cents)}`);
  // AIO-1 B11: calls by why they called (the reasons the month or the one before has, in the list's order), and the urgent ones
  const reasons = (Object.keys(CALL_INTENTS) as CallIntent[]).filter((k) => (r.calls.intents[k] ?? 0) + (p.calls.intents[k] ?? 0) > 0);
  if (reasons.length > 0 || r.calls.urgent + p.calls.urgent > 0) {
    lines.push("", "Calls by reason:", ...reasons.map((k) => `- ${CALL_INTENTS[k]}: ${n(r.calls.intents[k] ?? 0, p.calls.intents[k] ?? 0)}`), `Urgent calls: ${n(r.calls.urgent, p.calls.urgent)}`);
  }
  lines.push("", "Done for you:", ...DONE_LINES.map((d) => `- ${d.label}: ${n(r.done[d.key], p.done[d.key])}`));
  const now = timeGivenBack(r.done).minutes;
  const was = timeGivenBack(p.done).minutes;
  lines.push(
    "",
    `Time given back: about ${timeWords(now)} (${timeWords(was)}). This is an estimate: each action is counted at a set number of minutes, shown under "How we count" on the page.`,
    "",
    "See every number and the lists behind them:",
    link,
    "",
    `You get this email because you are an owner at ${agencyName}. To stop it, open the page above and choose "Stop emailing me this".`,
  );
  return { subject: `${clientName}: your ${monthWords(month)} results`, body: `${lines.join("\n")}\n` };
}
