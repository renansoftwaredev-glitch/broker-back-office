// State deadlines (engine Task 90): the dated duties of state-rules.json (a registration by a date, a yearly renewal or report), each with
// the official source it came from. private.state_deadlines holds the same rows (tests/integration/deadlines.test.ts checks they match);
// public.state_deadlines_due lists the ones a funding client has neither marked done nor marked as not applying, and the hourly job
// (private.state_deadline_alerts) alerts the owners 60, 30 and 7 days before. Nothing here touches the database.
import { z } from "zod";
import { dayWords } from "@/lib/format";
import rules from "./state-rules.json" with { type: "json" };
import { isState, REGISTRATION_KINDS, stateName } from "./rules";

const deadlineSchema = z
  .object({
    kind: z.enum(REGISTRATION_KINDS),
    what: z.string().min(1).max(120), // plain words, lower case first: "register your business with the state"
    due_on: z.iso.date().optional(), // a one-time date
    // a yearly date, "MM-DD", that exists in every year (no 02-29, no 04-31); the table checks the same
    every_year: z
      .string()
      .regex(/^\d\d-\d\d$/)
      .refine((md) => {
        const day = new Date(`2001-${md}T00:00:00Z`); // 2001: not a leap year
        return !Number.isNaN(day.getTime()) && day.toISOString().slice(5, 10) === md;
      }, "a date that exists in every year")
      .optional(),
    if_registered: z.boolean().default(false), // a renewal: shown only while the client holds that registration
    applies_to: z.string().min(1).max(200).optional(), // who the duty is for, when the law does not cover every broker
    source_url: z.url({ protocol: /^https$/ }).max(500),
  })
  .refine((d) => (d.due_on === undefined) !== (d.every_year === undefined), "exactly one of due_on and every_year");

export type StateDeadline = {
  state: string;
  kind: (typeof REGISTRATION_KINDS)[number];
  what: string;
  due_on: string | null;
  every_year: string | null;
  if_registered: boolean;
  applies_to: string | null;
  source_url: string;
};

// The deadlines of a list of state rules. Throws on a deadline with no https source or without exactly one date.
export function parseDeadlines(list: { state: string; deadlines?: unknown[] }[]): StateDeadline[] {
  return list.flatMap((rule) => {
    if (!isState(rule.state)) throw new Error(`not a state: ${rule.state}`);
    return (rule.deadlines ?? []).map((raw) => {
      const d = deadlineSchema.parse(raw);
      return { state: rule.state, kind: d.kind, what: d.what, due_on: d.due_on ?? null, every_year: d.every_year ?? null, if_registered: d.if_registered, applies_to: d.applies_to ?? null, source_url: d.source_url };
    });
  });
}

export const STATE_DEADLINES = parseDeadlines(rules);

// "Texas: register your business with the state by Dec 31, 2026"
export const deadlineText = (d: { state: string; what: string }, due: string) => `${stateName(d.state)}: ${d.what} by ${dayWords(due)}`;

// The renewal date "Mark as done" records: a yearly duty is next due a year after `due`; a one-time duty has none.
export const renewsAfter = (d: Pick<StateDeadline, "every_year">, due: string): string | null =>
  d.every_year === null ? null : `${Number(due.slice(0, 4)) + 1}${due.slice(4)}`;

// A row of public.state_deadlines_due as the HQ pages show it. `today` is the client's own date (localDate in its zone): a one-time date
// before it is past due (a yearly one has already moved to next year). `named`: Agency HQ says whose line it is.
export function deadlineLine(
  row: { client_id: number; client_name: string; state: string; state_name: string; kind: string; what: string; due_on: string; applies_to: string | null; source_url: string },
  { today, canMark, named }: { today: string; canMark: boolean; named: boolean },
) {
  return {
    clientId: row.client_id,
    clientName: named ? row.client_name : null,
    state: row.state,
    stateName: row.state_name,
    kind: row.kind as StateDeadline["kind"],
    text: deadlineText(row, row.due_on),
    pastDue: row.due_on < today,
    appliesTo: row.applies_to,
    sourceUrl: row.source_url,
    canMark,
  };
}

// A row of public.state_deadlines_skipped as the HQ pages show it (ruling EN196): "Texas: register your business with the state".
export const skippedLine = (
  row: { client_id: number; client_name: string; state: string; state_name: string; kind: string; what: string },
  { canMark, named }: { canMark: boolean; named: boolean },
) => ({
  clientId: row.client_id,
  clientName: named ? row.client_name : null,
  state: row.state,
  kind: row.kind as StateDeadline["kind"],
  text: `${row.state_name}: ${row.what}`,
  canMark,
});
