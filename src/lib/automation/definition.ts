// The workflow definition: the JSON a workflow is stored as, its zod schema, `parseDefinition`, and the helpers that walk the tree.
// No server imports: the builder (a client component) reads this file too.
import { z } from "zod";
import type { ContentClass } from "@/lib/funding/templates";
import { type SegmentFilter, segmentFilterSchema } from "@/lib/segments/schema";
import { actionSpec, FROM_NAME, REPLY_TO, triggerSpec } from "./catalog";
import { type BranchWhen, branchWhenSchema } from "./conditions";
import { SUBJECT_TYPES, type SubjectType } from "./registry";
import { fnv1a, SPLIT_PATHS } from "./split";

// Spec section 3 and the amendments [A].
export const LIMITS = { steps: 100, branches: 10, depth: 5, goals: 5, triggers: 10, waitDefaultDays: 90, waitMaxDays: 365, gotoDefault: 3, gotoMax: 20 } as const;

// The largest draft or version the database stores (EN26; workflows_draft_check, workflow_versions_definition_check): 512 KB of the
// database's text of the JSON, which puts a space after every ":" and ",", so it is longer than JSON.stringify's.
export const DEFINITION_MAX_BYTES = 512 * 1024;

// The events a goal or an event wait may name. Each task that adds an event appends it here.
export const GOAL_EVENTS: readonly string[] = [
  "message.replied",
  "payment.received",
  "appointment.booked",
  "link.clicked",
  "review.received",
  "opportunity.stage_entered",
  "appointment.confirmed", // Task 22
  "appointment.cancelled", // Task 22: the reminders template's goal (Task 23)
  "appointment.reschedule_requested", // Task 30: R to the reminder's text
  "payment.disputed", // Task 24 (a provider's dispute; Stripe's webhook adds it, Task 26)
  "invoice.voided", // Task 26: an invoice voided or marked uncollectible at the provider ends the chaser
  "agency.payment_failed", // Task 25: the agency's dunning waits for a second failed payment
  "agency.payment_received", // Task 101: and ends on a payment
  "team.replied", // Task 38: a member's one-off text or email to the contact (message_finish)
  "estimate.accepted", // Task 36: the follow-up's goals
  "estimate.declined",
  "estimate.expired",
];

export type OnFail = { mode: "stop" } | { mode: "continue" } | { mode: "task"; title?: string } | { mode: "path"; nodes: WorkflowNode[] };

type Wait =
  | { kind: "duration"; minutes: number }
  | { kind: "until"; at: string } // an instant: ISO 8601 date and time with its offset (EN19)
  | { kind: "record"; field: "appointment.starts_at" | "invoice.due_on"; offset_minutes: number }
  // on_timeout runs after timeout_minutes, else after max_days (EN18). ends_by (Task 23, EN116): the wait also ends by a time around the run's
  // appointment, whichever comes first; at that end its on_timeout steps run only while the visit is still ahead.
  | { kind: "event"; event: string; timeout_minutes?: number; ends_by?: { field: "appointment.starts_at"; offset_minutes: number }; on_timeout: WorkflowNode[] }
  // Task 74: the next of these days at a local time ("HH:MM") in the workflow's zone (settings.timezone); weekdays 0 = Sunday … 6
  | { kind: "recurring"; weekdays?: number[]; month_days?: number[]; at: string }
  // Task R6b-2 (EN428 C10): `days` business days (Monday to Friday, no holidays [A]) at the same time of day in the workflow's zone
  // (engine_next_fire, private.add_business_days; src/lib/time/business-days.ts)
  | { kind: "business_days"; days: number }
  // Task 74: until the run's records meet `when` (Task 73's conditions), checked every recheck_minutes and at once on any event for the
  // run; on_timeout after timeout_minutes, else after max_days (EN18)
  | { kind: "conditions"; when: BranchWhen; recheck_minutes: number; timeout_minutes?: number; on_timeout: WorkflowNode[] };

// Every new node type that holds lists of nodes also gets a case in `childLists` below.
export type WorkflowNode =
  | { id: string; type: "action"; kind: string; params: unknown; on_fail?: OnFail; purpose?: "marketing" | "transactional"; content_class?: ContentClass; send_anyway?: boolean }
  | { id: string; type: "wait"; wait: Wait; max_days: number; if_passed?: "continue" | "skip" | "exit" }
  | { id: string; type: "if_else"; branches: { label: string; when: BranchWhen; nodes: WorkflowNode[] }[]; else: WorkflowNode[] } // when: Task 73's sets
  // Task 75: the A/B split. A contact takes one path, by a hash of the workflow, step and contact (split.ts); the percents add up to 100
  // (a publish check, SPLIT_TOTAL, so a draft that is part way there still saves). At most SPLIT_PATHS.max paths, below LIMITS.branches.
  // Each path has an id of its own (EN72) that stays with it when it is renamed or moved: the history names the path taken by it and the
  // counts are kept by it. An older draft's paths have none: parseDefinition gives each one, made from the step's id and the path's place.
  | { id: string; type: "split"; paths: { id: string; label: string; percent: number; nodes: WorkflowNode[] }[] }
  | { id: string; type: "go_to"; target: string; max: number }
  | { id: string; type: "exit" }
  | { id: string; type: "approval"; approver: { role: "owner_or_admin" } | { user_id: string }; reviews: string[]; timeout_hours: number; on_timeout: WorkflowNode[] };

export type WorkflowTrigger = { id: string; kind: string; params: unknown; filter?: SegmentFilter };

export type SendWindow = { weekdays: number[]; start: string; end: string };

export type WorkflowDefinition = {
  schema: 1;
  triggers: WorkflowTrigger[];
  // timezone (Task 74): the zone a wait's days and hours follow: the contact's (the business's when the contact has none), or the
  // business's. Parsing fills in "contact"; a definition built by hand may leave it out, which reads the same.
  // send_window (Task 81): customer messages go only on these weekdays (0 = Sunday … 6) from start up to end ("HH:MM"), in the zone
  // `timezone` names; the send gate's quiet hours still apply inside it. sender: email's default from-name and reply-to, which a step's
  // own from_name and reply_to override (the From address stays the connected account, EN96).
  settings: {
    subject: SubjectType;
    reentry: "never" | "after_end" | "queue";
    stop_on_reply: boolean;
    pause_on_closed_days: boolean;
    timezone?: "contact" | "business";
    send_window?: SendWindow;
    sender?: { from_name?: string; reply_to?: string };
  };
  goals: { on: string; then: { exit: true } | { go_to: string } }[];
  nodes: WorkflowNode[];
};

/** An email's from-name and reply-to (Task 81): the step's own (from_name, reply_to params) where it has one, else the workflow's sender. */
export function senderDetails(workflow: { from_name?: string; reply_to?: string } | undefined, step: Record<string, unknown>): { fromName?: string; replyTo?: string } {
  const fromName = typeof step.from_name === "string" ? step.from_name : workflow?.from_name;
  const replyTo = typeof step.reply_to === "string" ? step.reply_to : workflow?.reply_to;
  return { ...(fromName !== undefined && { fromName }), ...(replyTo !== undefined && { replyTo }) };
}

export type PublishError = { nodeId: string | null; code: string; message: string };

// ---- Schemas: structure and value ranges. Registered kinds, params and the tree-wide limits are strict mode's (below).

const nodeId = z.string().regex(/^n_[a-z0-9]{6,16}$/, "A step id is n_ and 6 to 16 lowercase letters or digits");
const triggerId = z.string().regex(/^t_[a-z0-9]{6,16}$/, "A trigger id is t_ and 6 to 16 lowercase letters or digits");

// `Record<...>` fails to compile when F adds or drops a class, so this list cannot drift from `ContentClass`. F2-A0: offer is a client
// message's class only (an email, never a text), so no workflow step carries it.
const CONTENT_CLASSES: Record<Exclude<ContentClass, "offer">, true> = { status: true, document: true, stip: true, appointment: true };
const contentClass = z.custom<Exclude<ContentClass, "offer">>((value) => typeof value === "string" && Object.hasOwn(CONTENT_CLASSES, value), "Choose a message type");

// The node schema refers to itself through these getters, so a list of nodes is made on first use, once.
let nodeListSchema: z.ZodType<WorkflowNode[]> | undefined;
const nodeList = (): z.ZodType<WorkflowNode[]> => (nodeListSchema ??= z.array(nodeSchema));

const onFailSchema: z.ZodType<OnFail> = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("stop") }),
  z.strictObject({ mode: z.literal("continue") }),
  z.strictObject({ mode: z.literal("task"), title: z.string().optional() }),
  z.strictObject({
    mode: z.literal("path"),
    get nodes(): z.ZodType<WorkflowNode[]> {
      return nodeList();
    },
  }),
]);

const maxMinutes = LIMITS.waitMaxDays * 24 * 60;
const PATH_NAME_MAX = 40;
const PATH_ID_WORDS = "A path id is p_ and 6 to 16 lowercase letters or digits";
const pathId = z.string(PATH_ID_WORDS).regex(/^p_[a-z0-9]{6,16}$/, PATH_ID_WORDS);
const PERCENT_WORDS = "Use a whole percent from 1 to 99";
/** A time of day, "HH:MM" (a recurring wait's `at`; the builder's time field). */
export const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
// A list of days, each once. An empty list saves as a draft (the card's days are not ticked yet); strict mode refuses it.
const days = (min: number, max: number, words: string) =>
  z
    .array(z.number().int(words).min(min, words).max(max, words))
    .max(max - min + 1)
    .refine((list) => new Set(list).size === list.length, "Choose each day once");
const waitTimeout = z.number().int("Use a whole number of minutes").min(1, "Wait at least a minute");
/** A business-days wait's most days [A]: about a year of weekdays (private.add_business_days refuses more). */
export const BUSINESS_DAYS_MAX = 250;
/** The most calendar days `days` business days can take: from a Friday, each started week of five adds a weekend. */
export const businessDaysSpan = (days: number) => days + 2 * Math.ceil(days / 5);
const waitSchema: z.ZodType<Wait> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("duration"), minutes: z.number().int().min(1, "Wait at least a minute").max(maxMinutes, `Wait at most ${LIMITS.waitMaxDays} days`) }),
  z.strictObject({ kind: z.literal("until"), at: z.iso.datetime({ offset: true, error: "Choose a date and time, with its time zone" }) }),
  z.strictObject({
    kind: z.literal("record"),
    field: z.enum(["appointment.starts_at", "invoice.due_on"]),
    offset_minutes: z.number().int().min(-maxMinutes).max(maxMinutes),
  }),
  z.strictObject({
    kind: z.literal("event"),
    event: z.string(),
    timeout_minutes: waitTimeout.optional(),
    ends_by: z.strictObject({ field: z.literal("appointment.starts_at"), offset_minutes: z.number().int().min(-maxMinutes).max(0) }).optional(),
    get on_timeout(): z.ZodType<WorkflowNode[]> {
      return nodeList();
    },
  }),
  z
    .strictObject({
      kind: z.literal("recurring"),
      weekdays: days(0, 6, "A day of the week is 0 (Sunday) to 6 (Saturday)").optional(),
      month_days: days(1, 28, "A day of the month is 1 to 28").optional(),
      at: z.string().regex(TIME_OF_DAY, "Choose a time"),
    })
    .refine((w) => (w.weekdays === undefined) !== (w.month_days === undefined), "Choose days of the week or days of the month, not both"),
  z.strictObject({
    kind: z.literal("business_days"),
    days: z.number().int("Use a whole number of business days").min(1, "Wait at least 1 business day").max(BUSINESS_DAYS_MAX, `Wait at most ${BUSINESS_DAYS_MAX} business days`),
  }),
  z.strictObject({
    kind: z.literal("conditions"),
    when: branchWhenSchema,
    recheck_minutes: z.number().int("Use a whole number of minutes").min(15, "Check at most every 15 minutes").max(1440, "Check at least once a day").default(60), // [A]
    timeout_minutes: waitTimeout.optional(),
    get on_timeout(): z.ZodType<WorkflowNode[]> {
      return nodeList();
    },
  }),
]);

const nodeSchema: z.ZodType<WorkflowNode> = z.discriminatedUnion("type", [
  z.strictObject({
    id: nodeId,
    type: z.literal("action"),
    kind: z.string(),
    params: z.unknown(),
    on_fail: onFailSchema.optional(),
    purpose: z.enum(["marketing", "transactional"]).optional(),
    content_class: contentClass.optional(),
    send_anyway: z.boolean().optional(),
  }),
  z
    .strictObject({
      id: nodeId,
      type: z.literal("wait"),
      wait: waitSchema,
      max_days: z.number().int().min(1, "A wait lasts at least 1 day").max(LIMITS.waitMaxDays, `A wait can last at most ${LIMITS.waitMaxDays} days`).default(LIMITS.waitDefaultDays),
      if_passed: z.enum(["continue", "skip", "exit"]).optional(),
    })
    // Runs on the output, so max_days is the defaulted one.
    .refine((node) => !("timeout_minutes" in node.wait) || node.wait.timeout_minutes === undefined || node.wait.timeout_minutes <= node.max_days * 24 * 60, {
      error: "The timeout cannot be longer than the wait's limit",
      path: ["wait", "timeout_minutes"],
    }),
  z.strictObject({
    id: nodeId,
    type: z.literal("if_else"),
    branches: z
      .array(
        z.strictObject({
          label: z.string(),
          when: branchWhenSchema, // an older branch's contact filter reads as one set (conditions.ts)
          get nodes(): z.ZodType<WorkflowNode[]> {
            return nodeList();
          },
        }),
      )
      .min(1, "An if/else needs at least one path")
      .max(LIMITS.branches, `An if/else can have at most ${LIMITS.branches} paths`),
    get else(): z.ZodType<WorkflowNode[]> {
      return nodeList();
    },
  }),
  z.strictObject({
    id: nodeId,
    type: z.literal("split"),
    paths: z
      .array(
        z.strictObject({
          id: pathId.default(""), // "" (none given) is filled in by parseDefinition
          label: z.string().max(PATH_NAME_MAX, `A path name can have at most ${PATH_NAME_MAX} characters`).refine((label) => label.trim() !== "", "Name each path"),
          percent: z.number(PERCENT_WORDS).int(PERCENT_WORDS).min(1, PERCENT_WORDS).max(99, PERCENT_WORDS),
          get nodes(): z.ZodType<WorkflowNode[]> {
            return nodeList();
          },
        }),
      )
      .min(SPLIT_PATHS.min, `A split needs at least ${SPLIT_PATHS.min} paths`)
      .max(SPLIT_PATHS.max, `A split can have at most ${SPLIT_PATHS.max} paths`),
  }),
  z.strictObject({
    id: nodeId,
    type: z.literal("go_to"),
    target: z.string(),
    max: z.number().int().min(1, "Go back at least once").max(LIMITS.gotoMax, `Go back at most ${LIMITS.gotoMax} times`).default(LIMITS.gotoDefault),
  }),
  z.strictObject({ id: nodeId, type: z.literal("exit") }),
  z.strictObject({
    id: nodeId,
    type: z.literal("approval"),
    approver: z.union([z.strictObject({ role: z.literal("owner_or_admin") }), z.strictObject({ user_id: z.string() })]),
    reviews: z.array(z.string()),
    timeout_hours: z.number().int().min(1, "Wait at least an hour").max(168, "Wait at most 168 hours"),
    get on_timeout(): z.ZodType<WorkflowNode[]> {
      return nodeList();
    },
  }),
]);

const settingsSchema = z.strictObject({
  subject: z.enum(SUBJECT_TYPES).default("contact"),
  reentry: z.enum(["never", "after_end", "queue"]).default("after_end"),
  stop_on_reply: z.boolean().default(false),
  pause_on_closed_days: z.boolean().default(false),
  timezone: z.enum(["contact", "business"]).default("contact"),
  send_window: z
    .strictObject({
      weekdays: days(0, 6, "A day of the week is 0 (Sunday) to 6 (Saturday)").min(1, "Choose at least one day to send on"),
      start: z.string().regex(TIME_OF_DAY, "Choose a start time"),
      end: z.string().regex(TIME_OF_DAY, "Choose an end time"),
    })
    .refine((w) => w.end > w.start, { error: "The end time must be after the start time", path: ["end"] })
    .optional(),
  sender: z.strictObject({ from_name: FROM_NAME.optional(), reply_to: REPLY_TO.optional() }).optional(),
});

const definitionSchema: z.ZodType<WorkflowDefinition> = z.strictObject({
  schema: z.literal(1),
  triggers: z
    .array(z.strictObject({ id: triggerId, kind: z.string(), params: z.unknown(), filter: segmentFilterSchema.optional() }))
    .min(1, "A workflow needs a trigger")
    .max(LIMITS.triggers, `A workflow can have at most ${LIMITS.triggers} triggers`),
  settings: settingsSchema.prefault({}),
  goals: z.array(z.strictObject({ on: z.string(), then: z.union([z.strictObject({ exit: z.literal(true) }), z.strictObject({ go_to: z.string() })]) })).default([]),
  nodes: z.array(nodeSchema),
});

// ---- Tree helpers

// `closed`: the node sits in an approval's timeout list (at any depth), whose end ends the run (Task 32).
type Entry = { node: WorkflowNode; depth: number; listPath: string; next: string | null; closed: boolean };

// The lists a node holds, with their path under the node. Exported so the publish checks walk the same tree.
export const childLists = (node: WorkflowNode): [string, WorkflowNode[]][] => {
  switch (node.type) {
    case "action":
      return node.on_fail?.mode === "path" ? [[".on_fail.nodes", node.on_fail.nodes]] : [];
    case "wait":
      return node.wait.kind === "event" || node.wait.kind === "conditions" ? [[".wait.on_timeout", node.wait.on_timeout]] : [];
    case "if_else":
      return [...node.branches.map((branch, i): [string, WorkflowNode[]] => [`.branches[${i}].nodes`, branch.nodes]), [".else", node.else]];
    case "split":
      return node.paths.map((path, i): [string, WorkflowNode[]] => [`.paths[${i}].nodes`, path.nodes]);
    case "approval":
      return [[".on_timeout", node.on_timeout]];
    default:
      return [];
  }
};

// Document order. `next` is the node after this one in its list; at the end of a list it is the node after the list's parent, so a
// branch, an on_fail path or a wait's timeout list rejoins the main line, and null ends the workflow. An approval's timeout list never
// rejoins (Task 32, ledger l.58): the steps after the approval are the ones it approves, so a timed-out run ends at that list's end.
const entries = (list: WorkflowNode[], listPath: string, depth: number, after: string | null, closed = false, out: Entry[] = []): Entry[] => {
  list.forEach((node, i) => {
    const next = list[i + 1]?.id ?? after;
    out.push({ node, depth, listPath, next, closed });
    for (const [suffix, children] of childLists(node)) {
      const timedOut = node.type === "approval";
      entries(children, `${listPath}[${i}]${suffix}`, depth + 1, timedOut ? null : next, closed || timedOut, out);
    }
  });
  return out;
};

// `depth` is 0 for the top list and grows by one inside each branch, path or timeout list. `listPath` locates the list the node sits in,
// such as "nodes[2].branches[0].nodes" or "nodes[1].else".
export const walkNodes = (def: Pick<WorkflowDefinition, "nodes">): { node: WorkflowNode; depth: number; listPath: string }[] =>
  entries(def.nodes, "nodes", 0, null).map(({ node, depth, listPath }) => ({ node, depth, listPath }));

export const findNode = (def: Pick<WorkflowDefinition, "nodes">, id: string): WorkflowNode | undefined => entries(def.nodes, "nodes", 0, null).find((entry) => entry.node.id === id)?.node;

export const firstNodeId = (def: Pick<WorkflowDefinition, "nodes">): string | null => def.nodes[0]?.id ?? null;

export const nextNodeId = (def: Pick<WorkflowDefinition, "nodes">, id: string): string | null => entries(def.nodes, "nodes", 0, null).find((entry) => entry.node.id === id)?.next ?? null;

/** Whether the node sits in an approval's timeout list, at any depth (Task 32: those steps end the run and never go back). */
export const inApprovalTimeout = (def: Pick<WorkflowDefinition, "nodes">, id: string): boolean => entries(def.nodes, "nodes", 0, null).find((entry) => entry.node.id === id)?.closed ?? false;

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const randomId = (prefix: string, random: () => number) => prefix + Array.from({ length: 10 }, () => ID_ALPHABET[Math.floor(random() * ID_ALPHABET.length) % ID_ALPHABET.length]).join("");
export const newNodeId = (random: () => number = Math.random): string => randomId("n_", random);
export const newTriggerId = (random: () => number = Math.random): string => randomId("t_", random);
/** A split path's id (EN72). */
export const newPathId = (random: () => number = Math.random): string => randomId("p_", random);

// ---- parseDefinition

const MAX_ERRORS = 50;

const issueKey = (issue: { code: string; path?: PropertyKey[] }) => `${issue.code}|${(issue.path ?? []).join(".")}`;

// The id of the step (or trigger) an issue sits in: the last object with a string `id` on the way down the issue's path.
function idAt(raw: unknown, path: PropertyKey[]): string | null {
  let found: string | null = null;
  let current: unknown = raw;
  for (const part of [...path, undefined]) {
    if (typeof current !== "object" || current === null) break;
    const id = (current as { id?: unknown }).id;
    if (typeof id === "string") found = id;
    if (part !== undefined) current = (current as Record<PropertyKey, unknown>)[part];
  }
  return found;
}

// An older draft's split paths have no id: each gets one made from its step's id and its place, so every read of the same draft gives the
// same ids, and the builder saves them with the draft from then on.
function fillPathIds(def: WorkflowDefinition) {
  for (const { node } of walkNodes(def)) {
    if (node.type !== "split") continue;
    node.paths.forEach((path, i) => {
      if (path.id === "") path.id = `p_${fnv1a(`${node.id}:${i}`).toString(36).padStart(7, "0")}`;
    });
  }
}

function duplicateIds(def: WorkflowDefinition): PublishError[] {
  const seen = new Set<string>();
  const errors: PublishError[] = [];
  const ids = [...def.triggers.map((trigger) => ({ id: trigger.id, what: "triggers" })), ...walkNodes(def).map(({ node }) => ({ id: node.id, what: "steps" }))];
  for (const { id, what } of ids) {
    if (seen.has(id)) errors.push({ nodeId: id, code: "DUPLICATE_ID", message: `Two ${what} share the same id.` });
    else seen.add(id);
  }
  // a path is named within its split
  for (const { node } of walkNodes(def)) {
    if (node.type === "split" && new Set(node.paths.map((path) => path.id)).size < node.paths.length) errors.push({ nodeId: node.id, code: "DUPLICATE_ID", message: "Two paths share the same id." });
  }
  return errors;
}

// A kind that is registered, with params its schema accepts.
function kindErrors(id: string, what: "step" | "trigger", kind: string, spec: { params: z.ZodType } | undefined, params: unknown): PublishError[] {
  if (!spec) return [{ nodeId: id, code: "UNKNOWN_KIND", message: kind ? `The ${what} "${kind}" is not available.` : `Choose what this ${what} does.` }];
  if (params === undefined || params === null) return [{ nodeId: id, code: "INVALID_PARAMS", message: `This ${what} needs its settings filled in.` }];
  const result = spec.params.safeParse(params);
  return result.success ? [] : [{ nodeId: id, code: "INVALID_PARAMS", message: result.error.issues[0]?.message ?? "Check this step's settings." }];
}

// Workflow-wide errors first, so the first error is the one that explains the most.
function strictErrors(def: WorkflowDefinition): PublishError[] {
  const errors: PublishError[] = [];
  if (def.triggers.filter((trigger) => trigger.kind === "schedule").length > 1) errors.push({ nodeId: null, code: "ONE_SCHEDULE", message: "A workflow can have one schedule." });
  if (def.goals.length > LIMITS.goals) errors.push({ nodeId: null, code: "TOO_MANY_GOALS", message: `A workflow can have at most ${LIMITS.goals} goals.` });
  const all = walkNodes(def);
  if (all.length > LIMITS.steps) errors.push({ nodeId: null, code: "TOO_MANY_STEPS", message: `A workflow can have at most ${LIMITS.steps} steps.` });
  const tooDeep = all.find(({ depth }) => depth > LIMITS.depth);
  if (tooDeep) errors.push({ nodeId: tooDeep.node.id, code: "TOO_DEEP", message: `Steps can sit at most ${LIMITS.depth} levels deep.` });
  for (const trigger of def.triggers) errors.push(...kindErrors(trigger.id, "trigger", trigger.kind, triggerSpec(trigger.kind), trigger.params));
  for (const { node } of all) {
    if (node.type === "action") errors.push(...kindErrors(node.id, "step", node.kind, actionSpec(node.kind), node.params));
    if (node.type === "wait" && node.wait.kind === "recurring" && !(node.wait.weekdays ?? node.wait.month_days ?? []).length)
      errors.push({ nodeId: node.id, code: "INVALID_PARAMS", message: "Choose at least one day for this wait." });
  }
  return errors;
}

// `draft` checks structure only (node types, ids, nesting, the else list, 1 to 10 triggers with unique ids), so a half-filled step can be
// saved. `strict` also checks the limits, that every kind is registered with params its schema accepts, and at most one schedule.
// The returned definition has defaults filled in; a step's `params` stay exactly as given.
// When the triggers allow only some kinds of record, "Who it runs for" follows them (a schedule runs for the whole business). Ruling EN110
// (Task 22): when the triggers become all appointment triggers, a contact workflow becomes an appointment workflow, so a wait around the
// visit reads that visit. Only on that change: a person who then picks Contact keeps it through later trigger edits.
const allAppointments = (def: Pick<WorkflowDefinition, "triggers">) => def.triggers.length > 0 && def.triggers.every((t) => t.kind.startsWith("appointment."));
export function fitSubject(next: WorkflowDefinition, previous?: Pick<WorkflowDefinition, "triggers">): WorkflowDefinition {
  if (next.settings.subject === "contact" && allAppointments(next) && !(previous && allAppointments(previous))) {
    return { ...next, settings: { ...next.settings, subject: "appointment" } };
  }
  const lists = next.triggers.flatMap((trigger) => {
    const spec = triggerSpec(trigger.kind);
    return spec ? [spec.subjects] : [];
  });
  const shared = SUBJECT_TYPES.filter((subject) => lists.every((subjects) => subjects.includes(subject)));
  return lists.length && shared.length && !shared.includes(next.settings.subject) ? { ...next, settings: { ...next.settings, subject: shared[0]! } } : next;
}

export function parseDefinition(raw: unknown, mode: "draft" | "strict"): { ok: true; def: WorkflowDefinition } | { ok: false; errors: PublishError[] } {
  try {
    // The per-parse error map is consulted only for an issue the schema gave no message of its own, so it marks zod's wording.
    const zodWording = new Set<string>();
    const parsed = definitionSchema.safeParse(raw, {
      error: (issue) => {
        zodWording.add(issueKey(issue));
        return undefined;
      },
    });
    if (!parsed.success) {
      const errors = parsed.error.issues.slice(0, MAX_ERRORS).map((issue) => ({
        nodeId: idAt(raw, issue.path),
        code: "INVALID_STRUCTURE",
        // Our own messages read on their own (nodeId says where); zod's wording needs the path.
        message: issue.path.length && zodWording.has(issueKey(issue)) ? `${issue.path.join(".")}: ${issue.message}` : issue.message,
      }));
      return { ok: false, errors };
    }
    fillPathIds(parsed.data);
    const errors = [...duplicateIds(parsed.data), ...(mode === "strict" ? strictErrors(parsed.data) : [])];
    return errors.length ? { ok: false, errors: errors.slice(0, MAX_ERRORS) } : { ok: true, def: parsed.data };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error; // a stack overflow: a tree nested far past any limit
    return { ok: false, errors: [{ nodeId: null, code: "INVALID_STRUCTURE", message: "This workflow is nested too deeply to read." }] };
  }
}
