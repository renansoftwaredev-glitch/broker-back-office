// If / else conditions (Task 73): rows of field, operator and value on the run's records, joined by AND inside a set, sets joined by OR
// (GoHighLevel's If/Else). The operators and their value rules are the contact list's (segmentFilterSchema, contacts_in_segment), so a
// branch on contact fields agrees with the list's filter (engine-branches.test.ts). Ruling 26: a missing, empty or blank value matches
// only "is empty". No server imports (the builder reads this file); loadFacts reads through the client it is given.
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { consentsInForce } from "@/lib/consents";
import type { Database } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate, wallClockToIso } from "@/lib/time";
import { DbError } from "./errors";
import type { SubjectType } from "./registry";

export type ConditionOp = "eq" | "neq" | "contains" | "gte" | "lte" | "older_than_days" | "newer_than_days" | "is_empty" | "not_empty";
const OPS = ["eq", "neq", "contains", "gte", "lte", "older_than_days", "newer_than_days", "is_empty", "not_empty"] as const satisfies readonly ConditionOp[];

export type ConditionField = {
  key: string;
  label: string;
  record: "contact" | "deal" | "appointment" | "invoice" | "call" | "review" | "run";
  type: "text" | "number" | "money" | "date" | "tags" | "choice";
  options?: string[];
};

// An invoice's statuses (public.invoices.status), in the order an invoice usually goes through them.
export const INVOICE_STATUSES = ["draft", "open", "partially_paid", "paid", "void", "uncollectible", "accepted", "declined", "expired"] as const;

// The fields a condition may read. Pipelines, stages and the run's triggers are the client's and the workflow's own, so the builder fills
// their choices. Custom fields are contact.custom.<key> and deal.custom.<key>. Tasks 22, 24 and 71 added the appointment's, the
// invoice's and the score.
export const CONDITION_FIELDS: ConditionField[] = [
  { key: "contact.email", label: "Email", record: "contact", type: "text" },
  { key: "contact.phone", label: "Phone", record: "contact", type: "text" },
  { key: "contact.source", label: "Source", record: "contact", type: "text" },
  { key: "contact.tags", label: "Tags", record: "contact", type: "tags" },
  { key: "contact.created_at", label: "Contact created", record: "contact", type: "date" },
  // Task 71: the contact's lead score (contact_scores; 0 without a row)
  { key: "contact.score", label: "Score", record: "contact", type: "number" },
  // Task 100 fix rounds 1 and 2 (I5, R1-m3): the contact's newest call (voice) consent for that purpose is granted, as the send gate reads
  // a channel and purpose; No without one, or with Do not disturb on calls. Marketing calls (an offer) and service calls (their own job).
  { key: "contact.marketing_calls", label: "Agreed to marketing calls", record: "contact", type: "choice", options: ["true", "false"] },
  { key: "contact.service_calls", label: "Agreed to service calls", record: "contact", type: "choice", options: ["true", "false"] },
  // Task 101: the contact has a booked or confirmed visit from now on (any, also on an appointment's own run): a rebook skips them
  { key: "contact.future_appointment", label: "Has a future appointment", record: "contact", type: "choice", options: ["true", "false"] },
  { key: "deal.pipeline_key", label: "Deal pipeline", record: "deal", type: "choice" },
  { key: "deal.stage_key", label: "Deal stage", record: "deal", type: "choice" },
  { key: "deal.stage_kind", label: "Deal stage type", record: "deal", type: "choice", options: ["open", "won", "lost"] },
  // Task 100 fix round 1 (I2): whether the deal still sits in its pipeline's first open stage, where a new deal starts
  { key: "deal.first_stage", label: "Deal in its first stage", record: "deal", type: "choice", options: ["true", "false"] },
  { key: "deal.status", label: "Deal status", record: "deal", type: "choice", options: ["open", "won", "lost"] },
  { key: "deal.value_cents", label: "Deal value", record: "deal", type: "money" },
  { key: "deal.created_at", label: "Deal created", record: "deal", type: "date" },
  // Task 22: the run's appointment (its subject), else the contact's next booked or confirmed one [A]
  { key: "appointment.status", label: "Appointment status", record: "appointment", type: "choice", options: ["booked", "confirmed", "cancelled", "no_show", "completed"] },
  { key: "appointment.starts_at", label: "Appointment start", record: "appointment", type: "date" },
  { key: "appointment.title", label: "Appointment title", record: "appointment", type: "text" },
  // Task 24: the run's invoice (its subject), else the contact's most recent open or partly paid invoice [A]
  { key: "invoice.status", label: "Invoice status", record: "invoice", type: "choice", options: [...INVOICE_STATUSES] },
  { key: "invoice.kind", label: "Invoice type", record: "invoice", type: "choice", options: ["invoice", "payment_link", "estimate"] },
  // Task 100 fix round 2 (R1-I1): one payment of a split invoice (its deposit or a part); the whole invoice is paid when the last one is
  { key: "invoice.part_payment", label: "Part payment of a plan", record: "invoice", type: "choice", options: ["true", "false"] },
  // Task 101: a deposit taken as its own invoice or payment link (invoices.deposit), or a part of a split invoice: not the work paid for
  { key: "invoice.deposit", label: "Deposit or part payment", record: "invoice", type: "choice", options: ["true", "false"] },
  // Task 101 (EN245 b): the card was refused for good (a hard decline): retries stop, and the customer must use another card
  { key: "invoice.card_unusable", label: "Card can't be used", record: "invoice", type: "choice", options: ["true", "false"] },
  { key: "invoice.total_cents", label: "Invoice total", record: "invoice", type: "money" },
  { key: "invoice.amount_paid_cents", label: "Invoice amount paid", record: "invoice", type: "money" },
  { key: "invoice.due_on", label: "Invoice due date", record: "invoice", type: "date" },
  // Task R4b-1 (F15 "Better"): the length of the call that started the run (Missed call or After a call: the event's call_id); no call otherwise
  // review N-4: Twilio's length of the whole call, so it counts the time it rang (and, for a call out, the press-1 question)
  { key: "call.duration_seconds", label: "Call length, ringing included (seconds)", record: "call", type: "number" },
  // Task 101: the stars of the review the run is for (a workflow for reviews: "A new review comes in"); none otherwise
  { key: "review.rating", label: "Review stars (1 to 5)", record: "review", type: "number" },
  { key: "run.trigger", label: "Workflow trigger", record: "run", type: "choice" },
];

// The words a choice is shown by (a pipeline, a stage or a trigger by the words the builder gives it).
export const CHOICE_WORDS: Record<string, string> = {
  open: "Open",
  won: "Won",
  lost: "Lost",
  true: "Yes",
  false: "No",
  booked: "Booked",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
  no_show: "No-show",
  completed: "Completed",
};

// An invoice's statuses and kinds (Task 24), read for the invoice's own fields only, so a tag called "paid" stays as it was typed.
export const INVOICE_WORDS: Record<string, string> = {
  draft: "Draft",
  open: "Open",
  partially_paid: "Partly paid",
  paid: "Paid",
  void: "Void",
  uncollectible: "Uncollectible",
  accepted: "Accepted",
  declined: "Declined",
  expired: "Expired",
  invoice: "Invoice",
  payment_link: "Payment link",
  estimate: "Estimate",
};

export type Condition = { field: string; op: ConditionOp; value?: string | number | boolean };
export type BranchWhen = { any: { all: Condition[] }[] };

// [A] the values parity filter v2 will use (parity plan Task 25); filters v2 is not built, so they are defined here (EF39).
export const BRANCH_LIMITS = { sets: 10, conditions: 20 } as const;

/** Whether the card explains which deal its conditions read (EN71): a deal condition in a workflow that reads the contact's most recently
 *  updated deal. A deal workflow reads its own deal, and a run for the whole business has no contact and so no deal to explain. */
export const readsLatestDeal = (subject: SubjectType, when: BranchWhen): boolean =>
  subject !== "opportunity" && subject !== "client" && when.any.some((set) => set.all.some((c) => c.field.startsWith("deal.")));

const CUSTOM = /^(contact|deal)\.custom\.[a-z0-9_]+$/;
/** A field a condition may name: one of CONDITION_FIELDS, or a contact's or a deal's custom field. */
export const knownField = (field: string): boolean => CUSTOM.test(field) || CONDITION_FIELDS.some((f) => f.key === field);

// segmentFilterSchema's rules on the prefixed fields: a value for every operator but the two empty ones, "includes" on tags only, a day
// count a whole number above 0. Which fields exist is a publish check (UNKNOWN_FIELD), so a draft naming a field deleted since still saves.
const conditionSchema = z
  .strictObject({
    field: z.string().regex(/^[a-z]+(\.[a-z0-9_]+){1,2}$/, "Choose a field"),
    op: z.enum(OPS, "Choose how to compare"),
    value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  })
  .check((ctx) => {
    const { field, op, value } = ctx.value;
    const reject = (message: string, path: string[]) => void ctx.issues.push({ code: "custom", message, input: ctx.value, path });
    if (op === "is_empty" || op === "not_empty") return;
    if (value === undefined) return reject("Enter a value", ["value"]);
    if ((op === "older_than_days" || op === "newer_than_days") && !(typeof value === "number" && Number.isInteger(value) && value > 0)) reject("Enter a whole number of days above 0", ["value"]);
    if (op === "contains" && field !== "contact.tags") reject("Includes works only with tags", ["op"]);
  });

// A branch saved before Task 73 holds one contact filter ({ all: [...] }): it is read as one set, each field prefixed "contact.".
const fromContactFilter = (raw: unknown): unknown => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw) || "any" in raw || !Array.isArray((raw as { all?: unknown }).all)) return raw;
  const rows = (raw as { all: unknown[] }).all.map((row) =>
    typeof row === "object" && row !== null && typeof (row as { field?: unknown }).field === "string" ? { ...row, field: `contact.${(row as { field: string }).field}` } : row,
  );
  return { any: [{ all: rows }] };
};

export const branchWhenSchema: z.ZodType<BranchWhen> = z.preprocess(
  fromContactFilter,
  z.strictObject({
    any: z
      .array(z.strictObject({ all: z.array(conditionSchema).max(BRANCH_LIMITS.conditions, `A set can hold at most ${BRANCH_LIMITS.conditions} conditions`) }))
      .min(1, "A path needs a set of conditions")
      .max(BRANCH_LIMITS.sets, `A path can match at most ${BRANCH_LIMITS.sets} sets of conditions`),
  }),
);

// ---------------------------------------------------------------- matching

/** What a run's conditions read: its records (null when the run has none), the trigger it was started by, and the clock and the client's
 *  zone that day counts use. Money is cents; dates are "YYYY-MM-DD", times ISO instants. */
export type ConditionFacts = {
  now: number;
  zone: string;
  contact: Record<string, unknown> | null;
  deal: Record<string, unknown> | null;
  appointment: Record<string, unknown> | null;
  invoice: Record<string, unknown> | null;
  call: Record<string, unknown> | null;
  review?: Record<string, unknown> | null; // Task 101: the run's review (a run for a review), else none
  run: { trigger: string | null };
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER = /^-?\d+(\.\d+)?$/;
const NO_RECORD = Symbol("no record");

const own = (row: unknown, key: string | undefined): unknown =>
  key !== undefined && typeof row === "object" && row !== null && Object.hasOwn(row, key) ? (row as Record<string, unknown>)[key] : undefined;

// The value a field names, or NO_RECORD when the run has no such record.
function read(field: string, facts: ConditionFacts): unknown {
  const [record, name, key] = field.split(".");
  const row =
    record === "run"
      ? facts.run
      : record === "contact" || record === "deal" || record === "appointment" || record === "invoice" || record === "call"
        ? facts[record]
        : record === "review"
          ? (facts.review ?? null)
          : null;
  if (row === null) return NO_RECORD;
  return name === "custom" ? own(own(row, "custom"), key) : own(row, name);
}

const numberOf = (value: unknown): number => (typeof value === "number" ? value : typeof value === "string" && NUMBER.test(value.trim()) ? Number(value) : Number.NaN);
const compare = (op: ConditionOp, a: number | string, b: number | string): boolean =>
  op === "eq" ? a === b : op === "neq" ? a !== b : op === "gte" ? a >= b : op === "lte" ? a <= b : false;

// The "YYYY-MM-DD" day an instant falls on in the client's zone (a zone the runtime does not know counts in UTC). Ruling EN70: a day is the
// client's, here and in the contact list (contacts_in_segment).
function dayOf(ms: number, zone: string): string {
  try {
    return localDate(new Date(ms), zone);
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

// An instant a condition names: a date is its midnight in the client's zone (EN19 rule for wall-clock values).
function instantOf(value: unknown, zone: string): number {
  if (typeof value !== "string") return Number.NaN;
  if (DATE.test(value)) {
    try {
      const at = wallClockToIso(`${value}T00:00`, zone);
      return at ? Date.parse(at) : Number.NaN;
    } catch {
      return Number.NaN;
    }
  }
  return Date.parse(value);
}

function holds(c: Condition, facts: ConditionFacts): boolean {
  const value = read(c.field, facts);
  if (value === NO_RECORD) return c.op === "is_empty";
  // a list (tags, a multi-select field) as the contact list reads it: "is"/"includes" holds the option, "is not" lacks it
  if (Array.isArray(value)) {
    if (c.op === "is_empty" || c.op === "not_empty") return (value.length === 0) === (c.op === "is_empty");
    const has = value.includes(String(c.value));
    return c.op === "eq" || c.op === "contains" ? has : c.op === "neq" ? !has : false;
  }
  // ruling 26
  if (value === null || value === undefined || (typeof value === "string" && value.trim() === "")) return c.op === "is_empty";
  if (c.op === "is_empty") return false;
  if (c.op === "not_empty") return true;

  const days = c.op === "older_than_days" || c.op === "newer_than_days" ? c.value : undefined;
  if (typeof value === "boolean") {
    const want = c.value === true || c.value === "true" ? true : c.value === false || c.value === "false" ? false : null;
    return want !== null && (c.op === "eq" || c.op === "neq") && compare(c.op, value ? 1 : 0, want ? 1 : 0);
  }
  // a custom value is read by its stored shape: validateCustom stores numbers, money (cents), yes/no and lists in their own types, and dates
  // as YYYY-MM-DD (ponytail: a number stored as text by hand compares as text, where the contact list would read it as a number)
  if (typeof value === "number") {
    const n = numberOf(c.value);
    return !Number.isNaN(n) && compare(c.op, value, n);
  }
  if (typeof value !== "string") return false;
  if (DATE.test(value)) {
    // a calendar date (a date field): whole days in the client's zone
    if (days !== undefined) {
      if (typeof days !== "number" || !Number.isInteger(days) || days < 1) return false;
      const cutoff = addDays(dayOf(facts.now, facts.zone), -days);
      return c.op === "older_than_days" ? value < cutoff : value >= cutoff;
    }
    return typeof c.value === "string" && DATE.test(c.value) && compare(c.op, value, c.value);
  }
  const at = CONDITION_FIELDS.find((f) => f.key === c.field)?.type === "date" ? Date.parse(value) : Number.NaN;
  if (!Number.isNaN(at)) {
    // an instant (created_at): whole days back from today, by the day it fell on in the client's zone (EN70); or compared with an instant
    // (a date alone is its midnight in the client's zone)
    if (days !== undefined) {
      if (typeof days !== "number" || !Number.isInteger(days) || days < 1) return false;
      const cutoff = addDays(dayOf(facts.now, facts.zone), -days);
      return c.op === "older_than_days" ? dayOf(at, facts.zone) < cutoff : dayOf(at, facts.zone) >= cutoff;
    }
    // "now" is the moment the condition is read (Task 30 fix round 2: "the visit is still ahead")
    const other = c.value === "now" ? facts.now : instantOf(c.value, facts.zone);
    return !Number.isNaN(other) && compare(c.op, at, other);
  }
  // text, compared as the owner typed it (gte/lte by character code; ponytail: the database orders by its collation, so a text range
  // can disagree with the contact list on mixed case or accents. The builder offers ranges only on numbers, money and dates.)
  return days === undefined && c.value !== undefined && compare(c.op, value, String(c.value));
}

/** True when any set has every condition true (a set with no conditions always does). */
export const matchesWhen = (when: BranchWhen, facts: ConditionFacts): boolean => when.any.some((set) => set.all.every((condition) => holds(condition, facts)));

// ---------------------------------------------------------------- the records a run's conditions read

type Row = Record<string, unknown>;
type Query = PromiseLike<{ data: unknown; error: { code?: string } | null }> & {
  eq(column: string, value: unknown): Query;
  in(column: string, values: unknown[]): Query;
  gte(column: string, value: unknown): Query;
  order(column: string, options: { ascending: boolean }): Query;
  limit(count: number): Query;
  maybeSingle(): PromiseLike<{ data: unknown; error: { code?: string } | null }>;
};

const first = (value: unknown): Row | null => {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "object" && one !== null ? (one as Row) : null;
};

type Db = ScopedDb | SupabaseClient<Database>;
// Rows of the run's client: through scopedDb, or a member's client (the test run) filtered to the client, under row-level security.
const fromClient = (db: Db, clientId: number, table: "contacts" | "contact_scores" | "consents" | "contact_dnd" | "opportunities" | "pipeline_stages" | "appointments" | "invoices" | "calls" | "reviews", columns: string): Query =>
  ("from" in db ? db.from(table).select(columns).eq("client_id", clientId) : db.select(table, columns)) as unknown as Query;

const APPOINTMENT_COLUMNS = "id, contact_id, title, starts_at, ends_at, status, source, external_id";
export type RunAppointment = { id: number; contact_id: number; title: string; starts_at: string; ends_at: string; status: string; source: string; external_id: string | null };
/** Whether an appointment is still on: booked or confirmed (not cancelled, a no-show or completed). */
export const appointmentOpen = (appointment: Pick<RunAppointment, "status">): boolean => appointment.status === "booked" || appointment.status === "confirmed";

/** The run's appointment (Task 22): its subject when the run is an appointment's, else its contact's next booked or confirmed appointment
 *  from `now` on [A] (the soonest; null when there is none). What a record wait, a branch, {{appointment.when}} and "Create a calendar
 *  event" read. */
export async function loadAppointment(
  db: Db,
  run: { client_id: number; contact_id: number | null; subject_type: string; subject_id: number },
  now: number,
): Promise<RunAppointment | null> {
  const columns = APPOINTMENT_COLUMNS;
  const query =
    run.subject_type === "appointment"
      ? fromClient(db, run.client_id, "appointments", columns).eq("id", run.subject_id).maybeSingle()
      : run.contact_id === null
        ? null
        : fromClient(db, run.client_id, "appointments", columns)
            .eq("contact_id", run.contact_id)
            .in("status", ["booked", "confirmed"])
            .gte("starts_at", new Date(now).toISOString())
            .order("starts_at", { ascending: true })
            .order("id", { ascending: true })
            .limit(1)
            .maybeSingle();
  if (!query) return null;
  const { data, error } = await query;
  if (error) throw new DbError("read the appointment", error.code);
  return (data as RunAppointment | null) ?? null;
}

/** One appointment of the client by its id (a record wait keeps the one it waits for, re-review N1), or null when it is gone. */
export async function loadAppointmentById(db: Db, clientId: number, id: number): Promise<RunAppointment | null> {
  const { data, error } = await fromClient(db, clientId, "appointments", APPOINTMENT_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new DbError("read the appointment", error.code);
  return (data as RunAppointment | null) ?? null;
}

const INVOICE_COLUMNS =
  "id, number, contact_id, opportunity_id, provider, provider_invoice_id, kind, status, total_cents, amount_paid_cents, due_on, hosted_url, subscription_id, installment_of, deposit, card_unusable_at";
export type RunInvoice = {
  id: number;
  number: string | null; // INV-0001 (Task 26: {{invoice.number}})
  contact_id: number | null;
  opportunity_id: number | null;
  provider: string;
  provider_invoice_id: string | null;
  kind: string;
  status: string;
  total_cents: number;
  amount_paid_cents: number;
  due_on: string | null;
  hosted_url: string | null;
  subscription_id: number | null; // Task 37: a provider subscription's renewal kept here (its retry charges the saved card)
  installment_of: number | null; // Task 35: the split invoice this is one payment of
  deposit: boolean; // Task 101: a deposit taken as its own invoice or payment link
  card_unusable_at: string | null; // Task 101: the card was refused for good (a hard decline)
};
/** Whether an invoice still waits for money: a draft, open or partly paid. */
export const invoiceOpen = (invoice: Pick<RunInvoice, "status">): boolean => invoice.status === "draft" || invoice.status === "open" || invoice.status === "partially_paid";

/** The run's invoice (Task 24): its subject when the run is an invoice's, else its contact's most recent open or partly paid invoice [A]
 *  (fix round 1, M4; null when there
 *  is none). What a record wait, a branch, {{invoice.pay_link}} and the payment steps read. A member's client (the test run) reads it under
 *  row-level security, so a funding client's invoice stays hidden from staff without the money grant (EN10). */
export async function loadInvoice(db: Db, run: { client_id: number; contact_id: number | null; subject_type: string; subject_id: number }): Promise<RunInvoice | null> {
  const query =
    run.subject_type === "invoice"
      ? fromClient(db, run.client_id, "invoices", INVOICE_COLUMNS).eq("id", run.subject_id).maybeSingle()
      : run.contact_id === null
        ? null
        : fromClient(db, run.client_id, "invoices", INVOICE_COLUMNS)
            .eq("contact_id", run.contact_id)
            .in("kind", ["invoice", "payment_link"]) // Task 36: an open estimate is no invoice to chase or pay
            .in("status", ["open", "partially_paid"])
            .order("id", { ascending: false })
            .limit(1)
            .maybeSingle();
  if (!query) return null;
  const { data, error } = await query;
  if (error) throw new DbError("read the invoice", error.code);
  return (data as RunInvoice | null) ?? null;
}

/** One invoice of the client by its id (a record wait keeps the one it waits for), or null when it is gone. */
export async function loadInvoiceById(db: Db, clientId: number, id: number): Promise<RunInvoice | null> {
  const { data, error } = await fromClient(db, clientId, "invoices", INVOICE_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new DbError("read the invoice", error.code);
  return (data as RunInvoice | null) ?? null;
}

/** The run's records, read once per visit: the contact; the deal = the run's own deal, else the contact's most recently updated deal of
 *  any status (EN71: so a contact workflow can wait until "the deal is won"), with its pipeline's and stage's keys and the stage's kind;
 *  the trigger that started the run. A member's client (the test run)
 *  reads only what row-level security lets that member read. The appointment is loadAppointment's (Task 22), the invoice loadInvoice's
 *  (Task 24); the contact's score is contact_scores' (Task 71); whether they agreed to calls is their newest voice consent's, and whether the deal is in its first stage is read from its pipeline (Task 100). */
export async function loadFacts(
  db: Db,
  run: { client_id: number; contact_id: number | null; subject_type: SubjectType; subject_id: number; trigger_id: string | null; vars?: unknown },
  now: number,
  zone: string,
): Promise<ConditionFacts> {
  const from = (table: "contacts" | "opportunities", columns: string): Query => fromClient(db, run.client_id, table, columns);
  const got = async (query: PromiseLike<{ data: unknown; error: { code?: string } | null }>, what: string): Promise<Row | null> => {
    const { data, error } = await query;
    if (error) throw new DbError(what, error.code);
    return first(data);
  };

  const found = run.contact_id === null ? null : await got(from("contacts", "email, phone, source, tags, created_at, custom").eq("id", run.contact_id).maybeSingle(), "read the contact");
  // Task 71: the contact's score (0 without a row)
  const scored = found && (await got(fromClient(db, run.client_id, "contact_scores", "score").eq("contact_id", run.contact_id).maybeSingle(), "read the score"));
  // Task 100 fix rounds 1 and 2 (I5, R1-m3): the newest call (voice) consent of each purpose decides, as the send gate reads a channel and
  // purpose (consentsInForce); Do not disturb on calls (Task 28b) overrides both
  type CallConsent = { id: number; channel: string; purpose: string; status: string; captured_at: string };
  const voice = found ? await fromClient(db, run.client_id, "consents", "id, channel, purpose, status, captured_at").eq("contact_id", run.contact_id).eq("channel", "voice") : { data: [], error: null };
  if (voice.error) throw new DbError("read the call consents", voice.error.code);
  const calls = consentsInForce((voice.data ?? []) as CallConsent[]);
  const quiet = calls.length > 0 && (await got(fromClient(db, run.client_id, "contact_dnd", "id").eq("contact_id", run.contact_id).eq("channel", "voice").limit(1).maybeSingle(), "read Do not disturb"));
  const agreed = (purpose: string) => !quiet && calls.some((c) => c.purpose === purpose && c.status === "granted");
  // Task 101: a visit booked or confirmed from now on: the run's own next one, or on an appointment's run the contact's (it may be that one)
  const booked = await loadAppointment(db, run, now);
  const ahead = run.subject_type !== "appointment" ? booked : found ? await loadAppointment(db, { ...run, subject_type: "contact", subject_id: run.contact_id! }, now) : null;
  const contact = found && {
    ...found,
    score: typeof scored?.score === "number" ? scored.score : 0,
    marketing_calls: agreed("marketing"),
    service_calls: agreed("transactional"),
    future_appointment: !!ahead,
  };
  const columns = "pipeline_id, stage_id, status, value_cents, created_at, custom, pipelines(key), pipeline_stages(key, kind)";
  const row =
    run.subject_type === "opportunity"
      ? await got(from("opportunities", columns).eq("id", run.subject_id).maybeSingle(), "read the deal")
      : run.contact_id === null
        ? null
        : await got(
            from("opportunities", columns).eq("contact_id", run.contact_id).order("updated_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
            "read the deal",
          );
  // the pipeline's first open stage, as a new deal is placed (deal_create: lowest position, then id)
  const opening =
    row &&
    (await got(
      fromClient(db, run.client_id, "pipeline_stages", "id").eq("pipeline_id", row.pipeline_id).eq("kind", "open").order("position", { ascending: true }).order("id", { ascending: true }).limit(1).maybeSingle(),
      "read the pipeline's first stage",
    ));
  const deal = row && {
    pipeline_key: first(row.pipelines)?.key ?? null,
    stage_key: first(row.pipeline_stages)?.key ?? null,
    stage_kind: first(row.pipeline_stages)?.kind ?? null,
    first_stage: opening !== null && opening.id === row.stage_id,
    status: row.status,
    value_cents: row.value_cents,
    created_at: row.created_at,
    custom: row.custom,
  };
  const appointment = booked && { status: booked.status, starts_at: booked.starts_at, title: booked.title };
  const billed = await loadInvoice(db, run);
  const part = typeof billed?.installment_of === "number";
  const invoice = billed && {
    status: billed.status,
    kind: billed.kind,
    total_cents: billed.total_cents,
    amount_paid_cents: billed.amount_paid_cents,
    due_on: billed.due_on,
    part_payment: part,
    deposit: billed.deposit === true || part,
    card_unusable: billed.card_unusable_at !== null && billed.card_unusable_at !== undefined,
  };
  // Task R4b-1: the call that started the run (call.missed and call.outcome carry its id in the event's vars, which the run keeps)
  const callId = Number(typeof run.vars === "object" && run.vars !== null ? (run.vars as Record<string, unknown>).call_id : undefined);
  const call = Number.isSafeInteger(callId) && callId > 0 ? await got(fromClient(db, run.client_id, "calls", "duration_seconds").eq("id", callId).maybeSingle(), "read the call") : null;
  // Task 101: the run's review (its subject), for "Review stars"
  const review = run.subject_type === "review" ? await got(fromClient(db, run.client_id, "reviews", "rating").eq("id", run.subject_id).maybeSingle(), "read the review") : null;
  return { now, zone, contact, deal, appointment, invoice, call, review, run: { trigger: run.trigger_id } };
}

// ---------------------------------------------------------------- in words

const lowerFirst = (text: string) => (/^[A-Z](?![A-Z])/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text); // a word in capitals stays
/** A trigger's sentence as the value of a "Workflow trigger" condition: quoted, in lower case ("workflow trigger is “a deal enters a stage”"),
 *  never "workflow trigger is A deal enters a stage" (Task 92-10b fix round 1, M3). The builder and the gallery say it the same way. */
export const triggerValue = (summary: string): string => `“${lowerFirst(summary)}”`;
const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
// formatMoney's words (@/lib/format), without that module's phone library in the builder's bundle
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
/** Cents in dollars: "$5,000.00". */
export const dollars = (cents: number): string => usd.format(cents / 100);
const day = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });

/** A field in words: CONDITION_FIELDS' label, or a custom field's own (a deal's reads "Deal <label>"). */
export function conditionLabel(field: string, custom: { object: string; key: string; label: string }[]): string {
  const known = CONDITION_FIELDS.find((f) => f.key === field);
  if (known) return known.label;
  const match = /^(contact|deal)\.custom\.([a-z0-9_]+)$/.exec(field);
  const def = match && custom.find((f) => f.object === (match[1] === "deal" ? "opportunity" : "contact") && f.key === match[2]);
  if (!def) return "A field this client does not have";
  return match[1] === "deal" ? `Deal ${lowerFirst(def.label)}` : def.label;
}

// The operator in words (the builder's select says the same). A date compares by its day; tags "include" or "do not include".
export function opWords(op: ConditionOp, type: ConditionField["type"] | undefined): string {
  if (type === "tags" && op === "neq") return "does not include";
  if (type === "date" && op === "gte") return "is on or after";
  if (type === "date" && op === "lte") return "is on or before";
  return {
    eq: "is",
    neq: "is not",
    contains: "includes",
    gte: "is at least",
    lte: "is at most",
    older_than_days: "more than N days ago",
    newer_than_days: "within the last N days",
    is_empty: "is empty",
    not_empty: "is not empty",
  }[op];
}

function valueWords(c: Condition, type: ConditionField["type"] | undefined, words?: (field: string, value: string) => string | undefined): string {
  const value = c.value;
  if (value === undefined || value === "") return "(blank)";
  const given = words?.(c.field, String(value));
  if (given !== undefined) return given;
  if (type === "money" && !Number.isNaN(numberOf(value))) return dollars(numberOf(value));
  if (typeof value === "number") return value.toLocaleString("en-US");
  if (typeof value === "string" && DATE.test(value) && !Number.isNaN(Date.parse(value))) return day.format(new Date(`${value}T00:00:00Z`));
  if (c.field.startsWith("invoice.") && Object.hasOwn(INVOICE_WORDS, String(value))) return INVOICE_WORDS[String(value)]!;
  return CHOICE_WORDS[String(value)] ?? String(value);
}

function sentence(c: Condition, label: (field: string) => string, words?: (field: string, value: string) => string | undefined): string {
  const field = CONDITION_FIELDS.find((f) => f.key === c.field);
  const name = lowerFirst(label(c.field));
  const many = field?.type === "tags"; // "tags include", "tags are empty"
  const count = typeof c.value === "number" ? c.value : Number(c.value);
  const days = `${count} day${count === 1 ? "" : "s"}`;
  switch (c.op) {
    case "is_empty":
      return `${name} ${many ? "are" : "is"} empty`;
    case "not_empty":
      return `${name} ${many ? "are" : "is"} not empty`;
    case "older_than_days":
      return `${name} more than ${days} ago`;
    case "newer_than_days":
      return `${name} within the last ${days}`;
    default: {
      const verb = many ? { eq: "include", contains: "include", neq: "do not include", gte: "include", lte: "include" }[c.op] : opWords(c.op, field?.type);
      // a tag in quotes, as typed (Task 100c), as "Add the tag" and the tag triggers say it
      const value = valueWords(c, field?.type, words);
      return `${name} ${verb} ${many ? `"${value}"` : value}`;
    }
  }
}

/** The conditions as one sentence: sets joined by ", or ", conditions by " and " ("Deal value is at least $5,000.00, or tags include "vip"").
 *  `label` names a field; `words`, when it knows one, names a value (a stage, a trigger, a custom field's money or yes/no). */
export function describeWhen(when: BranchWhen, label: (field: string) => string, words?: (field: string, value: string) => string | undefined): string {
  const sets = when.any.map((set) => (set.all.length ? set.all.map((c) => sentence(c, label, words)).join(" and ") : "always"));
  return upperFirst(sets.join(", or "));
}
