// The one registry of what a workflow can do and what can start it: the core specs, plus one spread line per connector.
// Records and stages are named by key, never by id, so a definition is portable across clients and packs.
import { z } from "zod";
import { type ActionSpec, type ConnectorKey, defineAction, defineTrigger, type TriggerSpec } from "./registry";
import { webhookActions, webhookTriggers } from "@/lib/connectors/webhooks/spec";

// A schema never changes a value (no trim). Free text is stored exactly as typed, so only a blank is refused; a body ending in a newline is normal (EN21).
const filled = (what: string, verb: "Enter" | "Choose") => z.string(`${verb} ${what}`).refine((value) => value.trim() !== "", `${verb} ${what}`);
const text = (what: string, max: number) => filled(what, "Enter").max(max, `Use ${max} characters or fewer`);
// A key or tag is matched or looked up exactly (a trigger's params in SQL, params <@ match), so one with spaces around it would never
// match: it is refused, not trimmed (EN20, EN21).
const exact = (what: string, verb: "Enter" | "Choose") => filled(what, verb).refine((value) => value === value.trim(), `Remove the spaces around ${what.replace(/^an? /, "the ")}`);
const tag = () => exact("a tag", "Enter").max(50, "Use 50 characters or fewer");
const key = (what: string) => exact(what, "Choose");
const userId = z.guid("Choose a person"); // guid, not uuid: a fixture user like 1111…1111 is a real member id
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 07:00");

const STAGE_KINDS = ["open", "won", "lost"] as const;
const STAGE_KIND_SENTENCE = { open: "A deal enters an open stage", won: "A deal is won", lost: "A deal is lost" } as const;

const clip = (value: string, max = 40) => (value.length > max ? `${value.slice(0, max)}…` : value);
const clock = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const inHours = (hours: number) => {
  if (hours === 0) return "now";
  if (hours % 24 === 0) return `in ${hours / 24} ${hours === 24 ? "day" : "days"}`;
  return `in ${hours} ${hours === 1 ? "hour" : "hours"}`;
};
const who = (to: "owners_and_admins" | { user_id: string }) => (to === "owners_and_admins" ? "the owners and admins" : "one team member");

const placeholders = "You can use values like {{contact.first_name}}.";

// assign_owner (Task 68): one person, or turns among 2 to 20 people by whole-number shares. Task 1's { user_id } has no mode and is one
// person, so drafts and versions made before turns existed stay valid; the executor runs on the parsed params (Task 9's carry).
const share = z.number("Use a whole number from 1 to 100").int("Use a whole number from 1 to 100").min(1, "Use a whole number from 1 to 100").max(100, "Use a whole number from 1 to 100");
const ownerParams = z.preprocess(
  (raw) => (typeof raw === "object" && raw !== null && !Array.isArray(raw) && !("mode" in raw) ? { mode: "user", ...raw } : raw),
  z.discriminatedUnion(
    "mode",
    [
      z.strictObject({ mode: z.literal("user"), user_id: userId }),
      z.strictObject({
        mode: z.literal("rotate"),
        users: z
          .array(z.strictObject({ user_id: userId, weight: share }), "Tick the people who take turns")
          .min(2, "Tick at least 2 people to take turns")
          .max(20, "Take turns among 20 people or fewer")
          .refine((users) => new Set(users.map((u) => u.user_id)).size === users.length, "Tick each person once"),
        only_unassigned: z.boolean("Choose whether a record that has an owner is skipped").default(true),
      }),
    ],
    "Choose a person",
  ),
);
const shares = (weights: number[]) => (weights.every((w) => w === weights[0]) ? "an equal share each" : `shares ${weights.slice(0, -1).join(", ")} and ${weights.at(-1)}`);

const coreActions: ActionSpec[] = [
  defineAction({
    kind: "send_email",
    connector: "core",
    group: "Messages",
    label: "Send email",
    params: z.strictObject({ subject: text("a subject", 200), body: text("the message", 10_000) }),
    delivery: "at_most_once",
    sends: "email",
    needs: "email_provider",
    defaultOnFail: "task",
    textFields: ["subject", "body"],
    fields: [
      { key: "subject", label: "Subject", input: "text", help: placeholders },
      { key: "body", label: "Message", input: "textarea", help: placeholders },
    ],
    describe: ({ subject }) => `Send the email "${clip(subject)}"`,
  }),
  defineAction({
    kind: "send_sms",
    connector: "core",
    group: "Messages",
    label: "Send text",
    params: z.strictObject({ body: text("the message", 1_600) }),
    delivery: "at_most_once",
    sends: "sms",
    needs: "sms_provider",
    defaultOnFail: "task",
    textFields: ["body"],
    fields: [{ key: "body", label: "Message", input: "textarea", help: placeholders }],
    describe: ({ body }) => `Send the text "${clip(body)}"`,
  }),
  defineAction({
    kind: "internal_notice",
    connector: "core",
    group: "Messages",
    label: "Notify the team",
    params: z.strictObject({ to: z.union([z.literal("owners_and_admins"), z.strictObject({ user_id: userId })], "Choose who to tell") }),
    delivery: "at_most_once", // the staff email is never sent twice; the task is keyed by the step
    defaultOnFail: "stop",
    fields: [{ key: "to", label: "Who to tell", input: "user", help: "A team member, or the owners and admins." }],
    describe: ({ to }) => `Create a task and email ${who(to)}`,
  }),
  defineAction({
    kind: "create_task",
    connector: "core",
    group: "Records",
    label: "Create a task",
    params: z.strictObject({ title: text("a title", 200), due_in_hours: z.number().int("Use a whole number of hours").min(0, "Use 0 or more hours").max(8_760, "Use a year or less").optional() }),
    delivery: "internal",
    defaultOnFail: "stop",
    textFields: ["title"],
    fields: [
      { key: "title", label: "Task", input: "text", help: placeholders },
      { key: "due_in_hours", label: "Due in (hours)", input: "number", help: "Leave empty to make it due when the step runs." },
    ],
    describe: ({ title, due_in_hours }) => `Create the task "${clip(title)}"${due_in_hours === undefined ? "" : `, due ${inHours(due_in_hours)}`}`,
  }),
  defineAction({
    kind: "add_stage_checklist",
    connector: "core",
    group: "Records",
    label: "Add the stage's checklist",
    params: z.strictObject({}),
    delivery: "internal",
    defaultOnFail: "stop",
    fields: [],
    describe: () => "Add the checklist of the deal's stage as tasks",
  }),
  defineAction({
    kind: "add_note",
    connector: "core",
    group: "Records",
    label: "Add a note",
    params: z.strictObject({ text: text("a note", 5_000) }),
    delivery: "internal",
    defaultOnFail: "stop",
    textFields: ["text"],
    fields: [{ key: "text", label: "Note", input: "textarea", help: placeholders }],
    describe: ({ text: note }) => `Add the note "${clip(note)}"`,
  }),
  defineAction({
    kind: "add_tag",
    connector: "core",
    group: "Records",
    label: "Add a tag",
    params: z.strictObject({ tag: tag() }),
    delivery: "internal",
    defaultOnFail: "stop",
    fields: [{ key: "tag", label: "Tag", input: "tag" }],
    describe: ({ tag }) => `Add the tag "${tag}"`,
  }),
  defineAction({
    kind: "remove_tag",
    connector: "core",
    group: "Records",
    label: "Remove a tag",
    params: z.strictObject({ tag: tag() }),
    delivery: "internal",
    defaultOnFail: "stop",
    fields: [{ key: "tag", label: "Tag", input: "tag" }],
    describe: ({ tag }) => `Remove the tag "${tag}"`,
  }),
  defineAction({
    kind: "set_field",
    connector: "core",
    group: "Records",
    label: "Set a field",
    params: z.strictObject({ object: z.enum(["contact", "opportunity"], "Choose contact or deal"), key: key("a field"), value: text("a value", 1_000) }),
    delivery: "internal",
    defaultOnFail: "stop",
    textFields: ["value"],
    fields: [
      { key: "object", label: "Record", input: "select", options: ["contact", "opportunity"] },
      { key: "key", label: "Field", input: "field" },
      { key: "value", label: "Value", input: "text", help: placeholders },
    ],
    describe: ({ object, key: field, value }) => `Set ${field} on the ${object === "opportunity" ? "deal" : "contact"} to "${clip(value)}"`,
  }),
  defineAction({
    kind: "move_stage",
    connector: "core",
    group: "Records",
    label: "Move the deal to a stage",
    params: z.strictObject({ pipeline_key: key("a pipeline"), stage_key: key("a stage") }),
    delivery: "internal",
    defaultOnFail: "stop",
    fields: [
      { key: "pipeline_key", label: "Pipeline", input: "stage" },
      { key: "stage_key", label: "Stage", input: "stage" },
    ],
    describe: ({ pipeline_key, stage_key }) => `Move the deal to ${stage_key} in the ${pipeline_key} pipeline`,
  }),
  defineAction({
    kind: "create_deal",
    connector: "core",
    group: "Records",
    label: "Create a deal",
    params: z
      .strictObject({
        name: text("a name", 200),
        pipeline_key: key("a pipeline").optional(),
        stage_key: key("a stage").optional(),
        value_cents: z.number().int("Use whole cents").min(0, "Use 0 or more").max(100_000_000_000, "That is too large").optional(),
      })
      .refine((p) => !p.stage_key || p.pipeline_key, { error: "A stage needs its pipeline", path: ["stage_key"] }),
    delivery: "internal",
    defaultOnFail: "stop",
    textFields: ["name"],
    fields: [
      { key: "name", label: "Deal name", input: "text", help: placeholders },
      { key: "pipeline_key", label: "Pipeline (optional)", input: "stage", help: "Empty uses the client's first pipeline." },
      { key: "stage_key", label: "Stage (optional)", input: "stage", help: "Empty uses the pipeline's first stage." },
      { key: "value_cents", label: "Value in cents (optional)", input: "number" },
    ],
    describe: ({ name, pipeline_key, stage_key }) => `Create the deal "${clip(name)}"${pipeline_key ? ` in the ${pipeline_key} pipeline` : ""}${stage_key ? `, stage ${stage_key}` : ""}`,
  }),
  defineAction({
    kind: "assign_owner",
    connector: "core",
    group: "Records",
    label: "Assign an owner",
    params: ownerParams,
    delivery: "internal",
    // a lead nobody can take still gets the rest of its workflow, and a person is told (NO_ASSIGNEE, EN001)
    defaultOnFail: "task",
    fields: [
      {
        key: "users",
        label: "Who becomes the owner",
        input: "users_weighted",
        help: "Tick one person, or several to take turns. A share is how many each gets per round: 2 and 1 gives the first person two of every three.",
      },
    ],
    describe: (p) =>
      p.mode === "user"
        ? "Make one team member the owner"
        : `Take turns among ${p.users.length} people, ${shares(p.users.map((u) => u.weight))}${p.only_unassigned ? ", only where there is no owner yet" : ""}`,
  }),
];

const coreTriggers: TriggerSpec[] = [
  defineTrigger({
    kind: "contact.created",
    connector: "core",
    label: "Contact created",
    subjects: ["contact"],
    params: z.strictObject({}),
    fields: [],
    describe: () => "A contact is created",
  }),
  defineTrigger({
    kind: "contact.tag_added",
    connector: "core",
    label: "Tag added",
    subjects: ["contact"],
    params: z.strictObject({ tag: tag().optional() }),
    fields: [{ key: "tag", label: "Only this tag (optional)", input: "tag", help: "Empty starts it for any tag." }],
    describe: ({ tag }) => (tag ? `The tag "${tag}" is added to a contact` : "Any tag is added to a contact"),
  }),
  defineTrigger({
    kind: "contact.tag_removed",
    connector: "core",
    label: "Tag removed",
    subjects: ["contact"],
    params: z.strictObject({ tag: tag().optional() }),
    fields: [{ key: "tag", label: "Only this tag (optional)", input: "tag", help: "Empty starts it for any tag." }],
    describe: ({ tag }) => (tag ? `The tag "${tag}" is removed from a contact` : "Any tag is removed from a contact"),
  }),
  defineTrigger({
    kind: "opportunity.stage_entered",
    connector: "core",
    label: "Deal entered a stage",
    subjects: ["opportunity"],
    // EN17: a pipeline, a kind of stage (any pipeline's won stage), or both; a stage key only means something inside its pipeline.
    params: z
      .strictObject({
        pipeline_key: key("a pipeline").optional(),
        stage_key: key("a stage").optional(),
        stage_kind: z.enum(STAGE_KINDS, "Choose open, won or lost").optional(),
      })
      .refine((p) => !p.stage_key || p.pipeline_key, { error: "A stage needs its pipeline", path: ["stage_key"] })
      .refine((p) => p.pipeline_key || p.stage_kind, { error: "Choose a pipeline or a kind of stage" }),
    fields: [
      { key: "pipeline_key", label: "Pipeline (optional)", input: "stage", help: "Choose a pipeline, a kind of stage, or both." },
      { key: "stage_key", label: "Stage (optional)", input: "stage", help: "Empty starts it for any stage of the pipeline." },
      { key: "stage_kind", label: "Kind of stage (optional)", input: "select", options: [...STAGE_KINDS], help: "Won, for example, starts it when a deal is won in any pipeline." },
    ],
    describe: ({ pipeline_key, stage_key, stage_kind }) => {
      if (stage_key) return `A deal enters the stage ${stage_key} in the ${pipeline_key} pipeline`;
      const where = pipeline_key ? `in the ${pipeline_key} pipeline` : "in any pipeline";
      if (stage_kind) return `${STAGE_KIND_SENTENCE[stage_kind]} ${where}`;
      return `A deal enters any stage of the ${pipeline_key} pipeline`;
    },
  }),
  defineTrigger({
    kind: "task.completed",
    connector: "core",
    label: "Task completed",
    subjects: ["contact", "opportunity"],
    params: z.strictObject({}),
    fields: [],
    describe: () => "A task is marked done",
  }),
  defineTrigger({
    kind: "schedule",
    connector: "core",
    label: "On a schedule",
    subjects: ["client"],
    params: z.union([z.strictObject({ daily_at: time }), z.strictObject({ monthly_day: z.number().int().min(1).max(28), at: time })], "Pick a time every day, or a day of the month (1 to 28) and a time"),
    fields: [
      { key: "daily_at", label: "Every day at (HH:MM)", input: "text" },
      { key: "monthly_day", label: "Or on this day of the month (1 to 28)", input: "number" },
      { key: "at", label: "At (HH:MM), with the day of the month", input: "text" },
    ],
    describe: (p) => ("daily_at" in p ? `Every day at ${clock(p.daily_at)}` : `On day ${p.monthly_day} of every month at ${clock(p.at)}`),
  }),
  defineTrigger({
    kind: "manual",
    connector: "core",
    label: "Started from a contact",
    subjects: ["contact"],
    params: z.strictObject({}),
    fields: [],
    describe: () => "You start it from a contact",
  }),
];

// One spread line per connector: ...webhookTriggers (Task 11), ...webhookActions (Task 12), and so on.
export const ACTIONS: ActionSpec[] = [...coreActions, ...webhookActions];
export const TRIGGERS: TriggerSpec[] = [...coreTriggers, ...webhookTriggers];

export const actionSpec = (kind: string): ActionSpec | undefined => ACTIONS.find((spec) => spec.kind === kind);
export const triggerSpec = (kind: string): TriggerSpec | undefined => TRIGGERS.find((spec) => spec.kind === kind);

// Every action, marked with whether its connector is connected. An unconnected action stays in the list so a draft can still hold it.
// Core needs no connection; with no set given everything counts as connected.
export const listActions = (connected?: Set<ConnectorKey>): (ActionSpec & { connected: boolean })[] =>
  ACTIONS.map((spec) => ({ ...spec, connected: !connected || spec.connector === "core" || connected.has(spec.connector) }));

export const listTriggers = (): TriggerSpec[] => [...TRIGGERS];

// The client's Connections page: one card per connection, in this order. `does` says in one sentence what it is for; `outsideWait` what
// must happen outside this app first (a provider's approval, a code to enter), or null when nothing does. Each connector task adds its
// card here, never in the page (Task 15).
export type ConnectorCard = { key: ConnectorKey | "webhooks_in" | "webhooks_out"; label: string; does: string; outsideWait: string | null };
export const CONNECTOR_CARDS: readonly ConnectorCard[] = [
  { key: "webhooks_in", label: "Webhooks in", does: "Receive leads from forms and other tools.", outsideWait: null },
  { key: "webhooks_out", label: "Webhooks out", does: "Send records to Zapier, Make, n8n or any tool.", outsideWait: null },
];
