// The shapes of the automation engine's actions and triggers. No server imports: client components (the builder) read this file too.
import type { z } from "zod";

// Each connector task appends its key (its specs go in catalog.ts with one spread line).
export const CONNECTOR_KEYS = ["core", "webhooks", "google"] as const;
export type ConnectorKey = (typeof CONNECTOR_KEYS)[number];

// What happens when a step runs twice (spec 4.3): messages and calendar events are never re-sent, Stripe and payment creates carry an
// idempotency key, an outbound webhook is re-sent with the same webhook-id.
export type Delivery = "internal" | "at_most_once" | "idempotent_key" | "same_id_resend";

export const SUBJECT_TYPES = ["contact", "opportunity", "invoice", "appointment", "client", "review"] as const;
// `client` is the subject of schedule workflows such as the digest; `review` of "Review received" (one run per review, Task 31b).
export type SubjectType = (typeof SUBJECT_TYPES)[number];

export type Needs = "email_provider" | "sms_provider" | "payment_provider" | "calendar_provider" | ConnectorKey;

// What a failed step does without a path of its own: the run stops, goes on, or a staff task is made. (A path needs steps, so it is never a default.)
export type OnFailMode = "stop" | "continue" | "task";

// The builder draws a step's form from `fields`, so a connector's action needs no UI code.
export type ParamField = {
  key: string;
  label: string;
  // users_weighted: the client's team, each with a tick and a share (assign_owner's one person or turns, Task 68)
  // workflow: one of the client's workflows (Task 76); a field keyed "from" also offers this one, every other one and all of them
  // checkbox: ticks among `options` (a list), or one tick for a yes-or-no value when there are no options (Task 23)
  // template: one of the client's saved signing templates (Task 85b)
  // pay_amount: the deal's value, the invoice total, or an amount in dollars stored as { cents } (Task 24)
  // appointment_status: one of the client's own appointment statuses, by its key (Task R5d-4)
  input: "text" | "textarea" | "number" | "select" | "checkbox" | "stage" | "tag" | "field" | "endpoint" | "user" | "users_weighted" | "workflow" | "template" | "pay_amount" | "appointment_status";
  // a "field" input's options are the field types it offers
  options?: string[];
  // a one-tick "checkbox" (no options): ticked while the step has no value yet, as its schema's default is true
  checked?: boolean;
  // a "checkbox" with options: the ticks while the step has no value yet, as its schema's default ("Notify the team"'s task and email)
  ticked?: string[];
  // a "number" input's range (default 0 to 100,000,000,000), and what it counts, named in the range's message ("days": "Use a whole number
  // of days from 1 to 365", the words of the trigger's own schema)
  min?: number;
  max?: number;
  unit?: string;
  help?: string;
};

// `options` are stored values with no labels; these are the words the app shows for them (the app says "deal", never "opportunity").
// A value with no entry shows as it is stored. A connector adds the words for its own options here.
export const OPTION_WORDS: Readonly<Record<string, string>> = {
  deal_balance: "What is left to pay on the deal", // Task 35 review I-3: its value less what its invoices collected
  contact: "Contact",
  opportunity: "Deal",
  deal: "Deal",
  open: "Open",
  won: "Won",
  lost: "Lost",
  webhook: "Webhook",
  // lead sources from other tools (Tasks 45, 47)
  zapier: "Zapier",
  make: "Make",
  n8n: "n8n",
  google_ads: "Google Ads",
  owners_and_admins: "The owners and admins", // the daily summary's "Who gets it" (Task 23)
  // "Cancel the subscription" (Task 37)
  this: "This subscription",
  older_active: "Older plans of the same contact",
  replaced: "The plan this one replaces", // Task 101: the older running plan of the same product
  // "Subscription renewal notice" (Task 100b): how often the plan renews
  day: "Every day",
  week: "Every week",
  month: "Every month",
  year: "Every year",
  // the ways "Notify the team" tells them (Task 82; email as below)
  task: "Task",
  in_app: "In the app",
  // the channels of "Turn Do not disturb on or off" (Task 28b)
  sms: "Texts",
  email: "Email",
  voice: "Calls",
  // the values an outbound webhook may carry (WEBHOOK_FIELDS)
  "contact.first_name": "Contact first name",
  "contact.last_name": "Contact last name",
  "contact.email": "Contact email",
  "contact.phone": "Contact phone",
  "contact.tags": "Contact tags",
  "contact.source": "Contact source",
  "opportunity.name": "Deal name",
  "opportunity.value_cents": "Deal value",
  "opportunity.stage_key": "Deal stage",
  "invoice.number": "Invoice number",
  "invoice.total_cents": "Invoice total",
  "invoice.status": "Invoice status",
  // what an AI step may read (Task 33; contact.first_name as above), its models and what "Sort with AI" sorts
  "review.comment": "Review text",
  "review.rating": "Review stars",
  "business.name": "Business name",
  "stage.name": "Deal stage",
  "message.last_inbound": "Last message in",
  default: "Standard",
  opus: "Careful",
  // "Calculate a value" (Task 76): the field types it works on and its operations
  number: "Number",
  money: "Money",
  date: "Date",
  add: "Add",
  subtract: "Subtract",
  multiply: "Multiply by",
  divide: "Divide by",
  add_days: "Add days",
  add_months: "Add months",
  add_years: "Add years",
  subtract_days: "Subtract days",
  subtract_months: "Subtract months",
  subtract_years: "Subtract years",
  // "After a call" (Task R4b-1): a call's outcomes, and which calls
  connected: "Connected",
  left_voicemail: "Left voicemail",
  no_answer: "No answer",
  wrong_number: "Wrong number",
  booked: "Booked",
  do_not_call: "Do not call", // Task R6a-6
  out: "Calls made",
  in: "Calls answered",
};

/** A workflow as a step names it: a pack template by its key, a workflow built in the client by its id (Task 76). */
export type WorkflowRef = { key: string } | { id: number };

// What a step's or a trigger's sentence may name: a custom field's label and type, a workflow's name, a pipeline's and its stages' names.
// The builder and the test run know them; without them a sentence reads a field's key as words and says "another workflow".
export type DescribeNames = {
  field?(object: string, key: string): { label: string; type: string } | undefined;
  workflow?(ref: WorkflowRef): string | undefined;
  pipeline?(key: string): { name: string; stages: { key: string; name: string }[] } | undefined;
  template?(id: number): string | undefined; // a signing template's name (Task 85b)
  endpoint?(id: number): string | undefined; // a webhook's name (95-1 review M9)
  status?(key: string): string | undefined; // one of the client's own appointment statuses' name, by its key (Task R5d-4)
};

/** The names a sentence uses, from the client's custom fields, workflows and, when given, pipelines. */
export function describeNames(
  fields: { object: string; key: string; label: string; type: string }[],
  workflows: { id: number; key: string | null; name: string }[],
  pipelines?: { key: string; name: string; stages: { key: string; name: string }[] }[],
  templates?: { id: number; name: string }[],
  endpoints?: { id: number; name: string }[],
  statuses?: { key: string; name: string }[],
): DescribeNames {
  return {
    field: (object, key) => fields.find((f) => f.object === object && f.key === key),
    workflow: (ref) => workflows.find((w) => ("id" in ref ? w.id === ref.id : w.key === ref.key))?.name,
    ...(pipelines && { pipeline: (key: string) => pipelines.find((p) => p.key === key) }),
    ...(templates && { template: (id: number) => templates.find((t) => t.id === id)?.name }),
    ...(endpoints && { endpoint: (id: number) => endpoints.find((e) => e.id === id)?.name }),
    ...(statuses && { status: (key: string) => statuses.find((s) => s.key === key)?.name }),
  };
}

export type ActionSpec = {
  kind: string;
  connector: ConnectorKey;
  group: "Messages" | "Records" | "Payments" | "Calendar" | "AI" | "Hand-off";
  label: string;
  params: z.ZodType;
  delivery: Delivery;
  sends?: "sms" | "email";
  needs?: Needs;
  defaultOnFail: OnFailMode;
  // Params that may hold {{placeholders}}; the publish check reads them. A dotted name is a field inside an object param
  // ("email_fallback.subject", Task 30): read it with textValue.
  textFields?: string[];
  fields: ParamField[];
  // A sentence in plain words for the step card. Safe on any params, including a half-filled draft.
  describe(params: unknown, names?: DescribeNames): string;
};

/** A text field's value in a step's params, a dotted name read one object deep at a time; undefined when it is not a string. */
export function textValue(params: unknown, field: string): string | undefined {
  let value: unknown = params;
  for (const key of field.split(".")) value = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined;
  return typeof value === "string" ? value : undefined;
}

export type TriggerSpec = {
  kind: string;
  connector: ConnectorKey;
  label: string;
  subjects: SubjectType[];
  params: z.ZodType;
  // A call-event trigger (compliance gate 1).
  call?: true;
  // The values its events carry for {{event.<name>}}.
  vars?: string[];
  // What people should know before they build on it, shown under the trigger in the builder (Task 31: each review gets its own run).
  help?: string;
  fields: ParamField[];
  // A sentence in plain words for the trigger card. Safe on any params, including a half-filled draft.
  describe(params: unknown, names?: DescribeNames): string;
};

type Typed<S extends { params: z.ZodType; describe(params: unknown): string }, P> = Omit<S, "params" | "describe"> & {
  params: z.ZodType<P>;
  describe(params: P, names?: DescribeNames): string;
};

// A spec's `describe` is written for valid params (P). Whatever a draft holds, the spec we return answers with the label instead of throwing.
const safeDescribe = <P>(spec: { label: string; params: z.ZodType<P>; describe(params: P, names?: DescribeNames): string }) =>
  (raw: unknown, names?: DescribeNames): string => {
    const parsed = spec.params.safeParse(raw);
    return parsed.success ? spec.describe(parsed.data, names) : spec.label;
  };

// The helpers carry the params type into `describe`, so a spec is written without casts.
export const defineAction = <P>(spec: Typed<ActionSpec, P>): ActionSpec => ({ ...spec, describe: safeDescribe(spec) });
export const defineTrigger = <P>(spec: Typed<TriggerSpec, P>): TriggerSpec => ({ ...spec, describe: safeDescribe(spec) });
