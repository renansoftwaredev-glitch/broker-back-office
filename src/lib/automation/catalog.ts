// The one registry of what a workflow can do and what can start it: the core specs, plus one spread line per connector.
// Records and stages are named by key, never by id, so a definition is portable across clients and packs.
import { z } from "zod";
import { OUTCOME_KEYS } from "@/lib/calls/words";
import { DND_CHANNEL_WORDS, DND_CHANNELS } from "@/lib/contacts/dnd";
import { CALC_OPS, CALC_TYPES, calcSentence } from "./calc";
import { type ActionSpec, type ConnectorKey, defineAction, defineTrigger, type DescribeNames, OPTION_WORDS, type ParamField, type TriggerSpec } from "./registry";
import { googleActions, googleCard, googleTriggers } from "@/lib/connectors/google/spec";
import { ghlTextingCard } from "@/lib/connectors/ghl-sms/spec";
import { resendCard } from "@/lib/connectors/resend/spec";
import { authorizeNetCard } from "@/lib/connectors/authorizenet/spec";
import { calendlyCard } from "@/lib/connectors/calendly/spec";
import { stripeActions, stripeCard, stripeTriggers } from "@/lib/connectors/stripe/spec";
import { twilioCard } from "@/lib/connectors/twilio/spec";
import { webhookActions, webhookTriggers } from "@/lib/connectors/webhooks/spec";
import { paymentActions, paymentTriggers } from "@/lib/payments/spec";

// Task 33: what "Sort with AI" can read, and its labels: 2 to 10 different ones, typed as one line separated by commas (lower-cased).
const AI_SOURCES = ["review.comment", "message.last_inbound"] as const;
// The only values an AI step may send (plan Task 33): never an email address, a phone number or anything funding or credit.
export const AI_INPUT_KEYS = ["contact.first_name", "review.comment", "review.rating", "business.name", "stage.name", "message.last_inbound"] as const;
export type AiInputKey = (typeof AI_INPUT_KEYS)[number];
// Task R4c-1: what "Suggest reply" in the composer may read (src/lib/conversations/suggest.ts builds them): the thread's newest messages,
// masked, the contact's first name, the open deal's stage name and the business's name. Kept apart from AI_INPUT_KEYS, which a workflow's AI
// step offers as ticks: a workflow never reads a thread.
// Task R4c-2: business.hours (open now or when it opens next, and the week), so a reply never promises a time outside them
export const REPLY_INPUT_KEYS = ["thread.messages", "contact.first_name", "stage.name", "business.name", "business.hours"] as const;
// Task RXc-4 (spec rx-receptionist-spec.md §8.6): Auto-pilot also reads the receptionist's knowledge (loadKnowledge); a suggested reply does not
export const AUTOPILOT_INPUT_KEYS = [...REPLY_INPUT_KEYS, "business.knowledge"] as const;
const AI_SOURCE_WORDS = { "review.comment": "the review", "message.last_inbound": "their last message" } as const;
export function aiLabels(value: string): string[] | null {
  const labels = value.split(",").map((label) => label.trim().toLowerCase());
  const fit = labels.every((label) => /^[a-z0-9][a-z0-9 _-]{0,29}$/.test(label)) && labels.length >= 2 && labels.length <= 10 && new Set(labels).size === labels.length;
  return fit ? labels : null;
}
/** The tag "Sort with AI" adds for a label: ai_ and the label, spaces as _. */
export const aiTag = (label: string) => `ai_${label.replace(/ /g, "_")}`;

// A schema never changes a value (no trim). Free text is stored exactly as typed, so only a blank is refused; a body ending in a newline is normal (EN21).
const filled = (what: string, verb: "Enter" | "Choose") => z.string(`${verb} ${what}`).refine((value) => value.trim() !== "", `${verb} ${what}`);
const text = (what: string, max: number) => filled(what, "Enter").max(max, `Use ${max} characters or fewer`);
// A key or tag is matched or looked up exactly (a trigger's params in SQL, params <@ match), so one with spaces around it would never
// match: it is refused, not trimmed (EN20, EN21).
const exact = (what: string, verb: "Enter" | "Choose") => filled(what, verb).refine((value) => value === value.trim(), `Remove the spaces around ${what.replace(/^an? /, "the ")}`);
const tag = () => exact("a tag", "Enter").max(50, "Use 50 characters or fewer");
// Task 92-8 (EN245 a): a message step can tag its contact when the message goes, never while it waits for quiet hours or a closed day
// (engine_begin adds it as the gate lets the message go). The ask templates mark "asked" this way.
const TAG_WHEN_SENT: ParamField = {
  key: "tag_when_sent",
  label: "Tag the contact when it goes (optional)",
  input: "tag",
  help: "Added only when the message goes out: a reply while it waits for quiet hours or a closed day leaves no tag.",
};
const taggedWhenSent = (tag: string | undefined) => (tag ? `, and tag the contact "${tag}" when it goes` : "");
const key = (what: string) => exact(what, "Choose");
const userId = z.guid("Choose a person"); // guid, not uuid: a fixture user like 1111…1111 is a real member id
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 07:00");
// Task 81: an email's from-name (the display name beside the connected address, which never changes: EN96) and its reply-to address, for
// the workflow's settings and a send_email step alike. One line each, nothing a header could be split on; the sender (buildMime) checks
// again.
export const FROM_NAME = text("a from name", 60).regex(/^[^\x00-\x1f\x7f]*$/, "Use one line of text");
export const REPLY_TO = z.email("Enter one email address").max(254, "Use 254 characters or fewer");

const STAGE_KINDS = ["open", "won", "lost"] as const;
const STAGE_KIND_SENTENCE = { open: "A deal enters an open stage", won: "A deal is won", lost: "A deal is lost" } as const;

// A trigger's pipeline and stage, named by key, in the client's own names when the builder passes its pipelines (undefined without them);
// one deleted since (or never made: a template's) is null and reads as one the client does not have, never as its key (Task 92-10b, C112:
// the gallery's words, "This client has no Sales pipeline", where "no longer exists" was false for a template).
const GONE = { pipeline: "a pipeline this client does not have", stage: "a stage this pipeline does not have" } as const;
function pipelineNamed(names: DescribeNames | undefined, pipelineKey: string, stageKey?: string): { pipeline: string | null; stage: string | null } | undefined {
  if (!names?.pipeline) return undefined;
  const pipeline = names.pipeline(pipelineKey);
  return { pipeline: pipeline?.name ?? null, stage: (stageKey && pipeline?.stages.find((s) => s.key === stageKey)?.name) || null };
}
// Task 79: a whole number of days; the sweep and the matcher compare it exactly (params <@ match)
const DAYS = "Use a whole number of days from 1 to 365";
// Task 92-10b (C52, T94d review m6): a partner's triggers run for the referred business, never the partner, so a text or email after them
// reaches that business
const PARTNER_RUN_HELP = "This runs for the business that was referred, not the partner: a text or email in it goes to that business.";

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
const who = (to: "owners_and_admins" | "assigned" | { user_id: string }) =>
  to === "owners_and_admins" ? "the owners and admins" : to === "assigned" ? "the assigned person" : "one team member";
// "Notify the team" (Task 21, Task 82): the ways a step tells the team. Texts to the team are not built (EN136).
export const NOTICE_CHANNELS = ["task", "email", "in_app"] as const;
const NOTICE_WAYS = { task: "a task", email: "an email", in_app: "an alert in the app" } as const;
const listed = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** The help under a text that can hold values; the builder's Personalize menu says it instead (Task 95h). */
export const PLACEHOLDER_HELP = "You can use values like {{contact.first_name}}.";
const placeholders = PLACEHOLDER_HELP;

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
// Task 76: a workflow named by a pack template's key (a template knows no ids) or by its id (built in the client); the executor finds it in
// the run's own client.
const workflowRef = z.union(
  [z.strictObject({ key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Choose a workflow") }), z.strictObject({ id: z.number().int().positive() })],
  "Choose a workflow",
);
const workflowName = (name: string | undefined) => (name ? `the workflow "${clip(name)}"` : "another workflow");
// a calculation's amount: a plain decimal (no 1e-7), 0 or more; money added or taken away is in cents
const calcAmount = z
  .number("Enter a number")
  .min(0, "Use a number of 0 or more")
  .max(100_000_000_000, "That is too large")
  .refine((n) => /^\d+(\.\d{1,6})?$/.test(String(n)), "Use at most 6 decimal places");
const words = (key: string) => key.replace(/_/g, " ");

const shares = (weights: number[]) => (weights.every((w) => w === weights[0]) ? "an equal share each" : `shares ${weights.slice(0, -1).join(", ")} and ${weights.at(-1)}`);

const coreActions: ActionSpec[] = [
  defineAction({
    kind: "send_email",
    connector: "core",
    group: "Messages",
    label: "Send an email",
    params: z.strictObject({ subject: text("a subject", 200), body: text("the message", 10_000), from_name: FROM_NAME.optional(), reply_to: REPLY_TO.optional(), tag_when_sent: tag().optional() }),
    delivery: "at_most_once",
    sends: "email",
    needs: "email_provider",
    defaultOnFail: "task",
    textFields: ["subject", "body"],
    fields: [
      { key: "subject", label: "Subject", input: "text", help: placeholders },
      // carry 18 (Task 21): "Sent" is the sender accepting it; with Gmail, the app cannot read bounces
      {
        key: "body",
        label: "Message",
        input: "textarea",
        help: `${placeholders} Marketing email gets an unsubscribe line at the end. "Sent" means the email service accepted it; an email that bounces comes back to the connected inbox, not to this app.`,
      },
      { key: "from_name", label: "From name", input: "text", help: "Leave it empty to use the workflow's from name." },
      { key: "reply_to", label: "Replies go to", input: "text", help: "Leave it empty to use the workflow's address for replies." },
      TAG_WHEN_SENT,
    ],
    describe: ({ subject, tag_when_sent }) => `Send the email "${clip(subject)}"${taggedWhenSent(tag_when_sent)}`,
  }),
  defineAction({
    kind: "send_sms",
    connector: "core",
    group: "Messages",
    label: "Send a text",
    // Task 30: the email sent in its place when the gate refuses the text with an email fallback (before A2P approval, no consent to
    // texts, Do not disturb on texts, a status-only client's text: spec section 7); it goes through its own gate
    params: z.strictObject({
      body: text("the message", 1_600),
      email_fallback: z.strictObject({ subject: text("the email's subject", 200), body: text("the email's message", 10_000) }, "Enter the email's subject and message").optional(),
      tag_when_sent: tag().optional(),
    }),
    delivery: "at_most_once",
    sends: "sms",
    needs: "sms_provider",
    defaultOnFail: "task",
    textFields: ["body", "email_fallback.subject", "email_fallback.body"],
    fields: [
      { key: "body", label: "Message", input: "textarea", help: placeholders },
      { key: "email_fallback.subject", label: "Email subject, when a text cannot go (optional)", input: "text", help: "Fill both email boxes to send an email when a text is not allowed, for example before texting is approved." },
      { key: "email_fallback.body", label: "Email message, when a text cannot go (optional)", input: "textarea", help: placeholders },
      TAG_WHEN_SENT,
    ],
    describe: ({ body, email_fallback, tag_when_sent }) =>
      `Send the text "${clip(body)}"${email_fallback ? `, or the email "${clip(email_fallback.subject)}" when a text cannot go` : ""}${taggedWhenSent(tag_when_sent)}`,
  }),
  defineAction({
    kind: "internal_notice",
    connector: "core",
    group: "Messages",
    label: "Notify the team",
    // Task 21's { to } is a task and an email with Task 21's own words (channels' default, no message)
    params: z.strictObject({
      to: z.union([z.literal("owners_and_admins"), z.literal("assigned"), z.strictObject({ user_id: userId })], "Choose who to tell"),
      channels: z
        .array(z.enum(NOTICE_CHANNELS, "Choose a task, an email or an alert in the app"), "Choose how to tell them")
        .min(1, "Choose at least one way to tell them")
        .refine((ways) => new Set(ways).size === ways.length, "Choose each way once")
        .default(["task", "email"]),
      message: text("a message", 300).optional(),
    }),
    delivery: "at_most_once", // the staff email is never sent twice; the task and the alerts are keyed by the step
    defaultOnFail: "stop",
    textFields: ["message"],
    fields: [
      { key: "to", label: "Who to tell", input: "user", help: "The assigned person is the deal's owner for a deal, else the contact's owner; with nobody assigned, the owners and admins are told." },
      { key: "channels", label: "How", input: "checkbox", options: [...NOTICE_CHANNELS], ticked: ["task", "email"], help: "Texts to the team are not available yet." },
      { key: "message", label: "Message", input: "textarea", help: `What the task and the alert say. ${placeholders} Leave it empty to say which workflow asks them to follow up.` },
    ],
    describe: ({ to, channels }) => `Tell ${who(to)} with ${listed(channels.map((way) => NOTICE_WAYS[way]))}`,
  }),
  // Task 85b: a saved template sent to the run's contact (the role "contact"), on the run's deal when it is one, through
  // signing_send_from_template (the service role, review C2), then the request email. At most once: a request is never sent twice.
  defineAction({
    kind: "signing.send",
    connector: "core",
    group: "Messages",
    label: "Send a document to sign",
    params: z.strictObject({
      template_id: z.number("Choose a template").int("Choose a template").positive("Choose a template"),
      expires_in_days: z.number("Use 1 to 60 days").int("Use 1 to 60 days").min(1, "Use 1 to 60 days").max(60, "Use 1 to 60 days").default(30), // [A]
      remind_every_days: z.number("Use 0 to 14 days").int("Use 0 to 14 days").min(0, "Use 0 to 14 days").max(14, "Use 0 to 14 days").default(3), // [A]
    }),
    delivery: "at_most_once",
    needs: "email_provider",
    defaultOnFail: "task",
    fields: [
      { key: "template_id", label: "Template", input: "template", help: "Make templates on the Documents page. The contact of the run signs as the template's contact." },
      { key: "expires_in_days", label: "Link works for (days)", input: "number", min: 1, max: 60, unit: "days" },
      { key: "remind_every_days", label: "Remind every (days)", input: "number", min: 0, max: 14, unit: "days", help: "0 sends no reminders. At most 3 reminders." },
    ],
    describe: ({ template_id, expires_in_days, remind_every_days }, names) => {
      const name = names?.template?.(template_id);
      return `Send ${name ? `"${clip(name)}"` : "a saved template"} for signature, link open ${expires_in_days} ${expires_in_days === 1 ? "day" : "days"}, ${
        remind_every_days === 0 ? "no reminders" : `reminders every ${remind_every_days} ${remind_every_days === 1 ? "day" : "days"}`
      }`;
    },
  }),
  // Task 23: the morning summary to the team (purpose internal, as a staff notice: no consent gate, quiet hours or sending hours). Its
  // numbers come from client_daily_digest only (executors.ts digestSentence; Task 101: new leads, won deals, money in, replies waiting, tasks).
  defineAction({
    kind: "digest.send",
    connector: "core",
    group: "Messages",
    label: "Send the daily summary",
    params: z.strictObject({
      to: z.literal("owners_and_admins", "Choose who gets it"),
      skip_if_empty: z.boolean("Choose whether a day with nothing to report is skipped").default(false),
    }),
    delivery: "at_most_once", // the team's email is never sent twice
    defaultOnFail: "stop",
    fields: [
      { key: "to", label: "Who gets it", input: "select", options: ["owners_and_admins"] },
      { key: "skip_if_empty", label: "Skip a day with nothing to report", input: "checkbox" },
    ],
    describe: ({ skip_if_empty }) =>
      `Email the owners and admins yesterday's leads, won deals and money in, the replies waiting, and today's tasks${skip_if_empty ? ", unless there is nothing to report" : ""}`,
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
  // Task 28b: the contact's Do not disturb switches (EN128: off removes any of them, an opt-out's too; the run log names the source
  // removed). engine_effect's dnd_set, through contact_dnd_auto.
  defineAction({
    kind: "contact.set_dnd",
    connector: "core",
    group: "Records",
    label: "Turn Do not disturb on or off",
    params: z.strictObject({
      channels: z
        .array(z.enum(DND_CHANNELS, "Choose texts, email or calls"), "Tick the channels")
        .min(1, "Tick at least one channel")
        .max(3, "Tick each channel once")
        .refine((channels) => new Set(channels).size === channels.length, "Tick each channel once"),
      on: z.boolean("Choose on or off").default(true), // review I2: a step left as it was added turns it on, never off
    }),
    delivery: "internal",
    defaultOnFail: "stop",
    fields: [
      { key: "channels", label: "Channels", input: "checkbox", options: [...DND_CHANNELS] },
      {
        key: "on",
        label: "Turn Do not disturb on (untick to turn it off)",
        input: "checkbox",
        checked: true,
        help: "Turning it off also clears what they set themselves by opting out.",
      },
    ],
    describe: ({ channels, on }) =>
      `Turn Do not disturb ${on ? "on" : "off"} for ${
        channels.length === DND_CHANNELS.length ? "all channels" : channels.map((c) => DND_CHANNEL_WORDS[c].toLowerCase()).join(" and ")
      }`,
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
        // Task 35 review I-3: the run's deal's value less what its invoices collected (a job after its deposit)
        value: z.literal("deal_balance", "Choose the deal's balance or leave it empty").optional(),
      })
      .refine((p) => !p.stage_key || p.pipeline_key, { error: "A stage needs its pipeline", path: ["stage_key"] })
      .refine((p) => p.value === undefined || p.value_cents === undefined, { error: "Use a value or the deal's balance, not both", path: ["value"] }),
    delivery: "internal",
    defaultOnFail: "stop",
    textFields: ["name"],
    fields: [
      { key: "name", label: "Deal name", input: "text", help: placeholders },
      { key: "pipeline_key", label: "Pipeline (optional)", input: "stage", help: "Empty uses the client's first pipeline." },
      { key: "stage_key", label: "Stage (optional)", input: "stage", help: "Empty uses the pipeline's first stage." },
      { key: "value_cents", label: "Value in cents (optional)", input: "number" },
      { key: "value", label: "Or its value from the deal (optional)", input: "select", options: ["deal_balance"], help: "What is left to pay on this run's deal: its value less what its invoices collected." },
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
  // Task 76: GoHighLevel's "Add to workflow", "Remove from workflow" and math step. All three change only the client's own records.
  defineAction({
    kind: "workflow.start",
    connector: "core",
    group: "Records",
    label: "Add to another workflow",
    params: z.strictObject({ workflow: workflowRef }),
    delivery: "internal",
    // a workflow that is off or cannot be started by hand leaves a person a task, and the run goes on
    defaultOnFail: "task",
    fields: [{ key: "workflow", label: "Workflow", input: "workflow", help: "Only a workflow that is on and has a “Started from a contact” trigger can take them." }],
    describe: ({ workflow }, names) => `Add them to ${workflowName(names?.workflow?.(workflow))}`,
  }),
  defineAction({
    kind: "workflow.remove",
    connector: "core",
    group: "Records",
    label: "Remove from a workflow",
    // other_runs (Task 100 fix round 1): the contact's other runs of this same workflow end, and this one goes on, so of two runs started at
    // once for one person (two jobs paid together) one asks
    params: z.strictObject({ from: z.union([z.enum(["this", "other_runs", "all_others", "all"]), workflowRef], "Choose a workflow") }),
    delivery: "internal",
    defaultOnFail: "stop",
    fields: [{ key: "from", label: "Remove them from", input: "workflow" }],
    describe: ({ from }, names) =>
      from === "this" ? "Remove them from this workflow"
      : from === "other_runs" ? "End their other runs of this workflow"
      : from === "all_others" ? "Remove them from every other workflow"
      : from === "all" ? "Remove them from every workflow, this one too"
      : `Remove them from ${workflowName(names?.workflow?.(from))}`,
  }),
  defineAction({
    kind: "calc",
    connector: "core",
    group: "Records",
    label: "Calculate a value",
    params: z
      .strictObject({
        object: z.enum(["contact", "deal"], "Choose contact or deal"),
        field: key("a field"),
        op: z.enum(CALC_OPS, "Choose what to do"),
        amount: z.union([calcAmount, z.strictObject({ field: key("a field") })], "Enter a number"),
      })
      .refine((p) => !(p.op === "divide" && p.amount === 0), { error: "A number cannot be divided by 0", path: ["amount"] })
      .refine((p) => !(p.op.includes("_") && typeof p.amount === "number" && !Number.isInteger(p.amount)), { error: "Use a whole number of days, months or years", path: ["amount"] }),
    delivery: "internal",
    defaultOnFail: "stop",
    fields: [
      { key: "object", label: "Record", input: "select", options: ["contact", "deal"] },
      { key: "field", label: "Field", input: "field", options: [...CALC_TYPES], help: "A number, money or date field." },
      { key: "op", label: "Operation", input: "select", options: [...CALC_OPS] },
      { key: "amount", label: "Amount", input: "number" },
    ],
    describe: ({ object, field, op, amount }, names) => {
      const found = (key: string) => names?.field?.(object === "deal" ? "opportunity" : "contact", key);
      const by = typeof amount === "number" ? amount : { label: found(amount.field)?.label ?? words(amount.field) };
      return calcSentence(op, by, { label: found(field)?.label ?? words(field), type: found(field)?.type });
    },
  }),
  // Task 33: the AI steps, for clients with the AI add-on (step.ts runAi; src/lib/ai/step.ts). They read only the values ticked (AI_INPUT_KEYS)
  // and reach no customer: a draft goes out only from a later step, after an approval (publish's AI_NEEDS_APPROVAL, EN23 at send time).
  defineAction({
    kind: "ai_classify",
    connector: "core",
    group: "AI",
    label: "Sort with AI",
    params: z.strictObject({
      labels: z.string("Enter 2 to 10 labels, separated by commas").refine((value) => aiLabels(value) !== null, "Enter 2 to 10 different labels, separated by commas, each of letters, numbers, spaces, _ or - (30 characters at most)"),
      source: z.enum(AI_SOURCES, "Choose what to sort"),
      tag: z.boolean().default(true),
    }),
    delivery: "internal",
    defaultOnFail: "continue",
    fields: [
      { key: "labels", label: "Labels", input: "text", help: 'For example "praise, complaint, question". The AI picks one, or none when no label fits.' },
      { key: "source", label: "What to sort", input: "select", options: [...AI_SOURCES] },
      { key: "tag", label: "Tag the contact with the label (ai_ and the label), so an If / else can check it", input: "checkbox", checked: true, help: "Only a run with a contact gets the tag; a review's run has none." },
    ],
    describe: ({ labels, source }) => `Sort ${AI_SOURCE_WORDS[source]} into ${listed(aiLabels(labels) ?? [])}`,
  }),
  defineAction({
    kind: "ai_draft",
    connector: "core",
    group: "AI",
    label: "Write a reply with AI",
    // Task R6b-2 (EN428 C3): mode "outreach" is a prospecting email for one step of Trifecta's sequence (step.ts runOutreach): step 1 takes
    // the lead's first email, approved with the lead, without writing again; steps 2 and 3 are written and checked (the Rules check, then
    // the Fact check) for a person to approve. It writes {{draft.<name>}} and {{draft.<name>_subject}} and takes no instructions.
    params: z
      .strictObject({
        name: exact("a name for the draft", "Enter").regex(/^[a-z][a-z0-9_]{0,30}$/, "Use lower-case letters, numbers and _, starting with a letter (31 at most)"),
        mode: z.enum(["reply", "outreach"], "Choose what it writes").optional(), // none: reply
        instructions: text("what to write", 500).optional(),
        step: z.int("Choose step 1, 2 or 3").min(1, "Choose step 1, 2 or 3").max(3, "Choose step 1, 2 or 3").optional(),
        inputs: z.array(z.enum(AI_INPUT_KEYS, "Choose what the AI may read"), "Choose what the AI may read").refine((keys) => new Set(keys).size === keys.length, "Choose each value once").default([]),
        model: z.enum(["default", "opus"], "Choose a model").default("default"),
      })
      .check((ctx) => {
        const p = ctx.value;
        const issue = (message: string, key: string) => ctx.issues.push({ code: "custom", message, input: p, path: [key] });
        if (p.mode !== "outreach" && p.instructions === undefined) issue("Enter what to write", "instructions");
        if (p.mode !== "outreach" && p.step !== undefined) issue("Only a prospecting email has a step", "step");
        if (p.mode === "outreach" && p.step === undefined) issue("Choose step 1, 2 or 3", "step");
        if (p.mode === "outreach" && p.instructions !== undefined) issue("A prospecting email is written from the lead's facts, not from instructions", "instructions");
      }),
    delivery: "internal",
    defaultOnFail: "task",
    fields: [
      { key: "name", label: "Draft name", input: "text", help: "Later steps can use this draft, for example in the reply to a review, as {{draft.reply}} for a draft named reply. It is sent only after a \"Wait for approval\" step that reviews it." },
      { key: "instructions", label: "What to write", input: "textarea", help: "For example: Thank them for the review in two sentences, in a warm tone." },
      { key: "inputs", label: "What the AI may read", input: "checkbox", options: [...AI_INPUT_KEYS], ticked: [] },
      { key: "model", label: "Model", input: "select", options: ["default", "opus"], help: "The careful model costs about twice as much a draft." },
    ],
    describe: ({ name, mode, step }) =>
      mode !== "outreach" ? `Draft "${name}" for a person to approve`
      : step === 1 ? `Send the first email approved with the lead, as "${name}"`
      : `Write and check prospecting email ${step} as "${name}" for a person to approve`,
  }),
  defineAction({
    kind: "ai_summarize",
    connector: "core",
    group: "AI",
    label: "Summarize with AI",
    params: z.strictObject({
      inputs: z
        .array(z.enum(AI_INPUT_KEYS, "Choose what the AI may read"), "Choose what to summarize")
        .min(1, "Choose at least one thing to summarize")
        .refine((keys) => new Set(keys).size === keys.length, "Choose each value once"),
    }),
    delivery: "internal",
    defaultOnFail: "continue",
    fields: [{ key: "inputs", label: "What to summarize", input: "checkbox", options: [...AI_INPUT_KEYS], help: "The summary is added as a note on the contact or the deal, for your team." }],
    describe: ({ inputs }) => `Summarize ${listed(inputs.map((key) => OPTION_WORDS[key]?.toLowerCase() ?? key))} into a note`,
  }),
];



// Task 22: the appointment's own events. A workflow for appointments runs once per appointment; one for contacts runs for its contact.
const appointmentTrigger = (kind: string, label: string, sentence: string) =>
  defineTrigger({ kind, connector: "core", label, subjects: ["appointment", "contact"], params: z.strictObject({}), fields: [], describe: () => sentence });

const documentTrigger = (kind: string, label: string, sentence: string) =>
  defineTrigger({ kind, connector: "core", label, subjects: ["contact", "opportunity"], params: z.strictObject({}), fields: [], describe: () => sentence });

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
  // Task 71: a contact's lead score changed (private.apply_scoring, once per scored event that moved it). The threshold is the trigger's
  // filter ("Score is at least 50"); with re-entry Never it starts once per contact.
  defineTrigger({
    kind: "contact.score_changed",
    connector: "core",
    label: "Score changed",
    subjects: ["contact"],
    params: z.strictObject({}),
    help: "It starts on every change of score that passes its filter. To start once per contact, set Runs again to Never.",
    fields: [],
    describe: () => "A contact's score changes",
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
    describe: ({ pipeline_key, stage_key, stage_kind }, names) => {
      const known = pipeline_key ? pipelineNamed(names, pipeline_key, stage_key) : undefined;
      const pipeline = !pipeline_key ? "any pipeline" : !known ? `the ${pipeline_key} pipeline` : known.pipeline ? `the ${known.pipeline} pipeline` : GONE.pipeline;
      // Task 92-10b (C121): a kind of stage set beside the stage is said too (both must match)
      const only = stage_kind ? `, only if it is ${stage_kind === "open" ? "an open" : `a ${stage_kind}`} stage` : "";
      if (stage_key) return `A deal enters ${!known ? `the stage ${stage_key}` : known.stage ? `the stage ${known.stage}` : GONE.stage} in ${pipeline}${only}`;
      if (stage_kind) return `${STAGE_KIND_SENTENCE[stage_kind]} in ${pipeline}`;
      return `A deal enters any stage of ${pipeline}`;
    },
  }),
  // Task 79: no stage change for a number of days. The hourly sweep (private.stale_deal_sweep) adds one event per deal, stage visit and
  // number of days, so a deal that stays put starts it once, and again only after it moves and sits again. A workflow switched on after
  // that event was made gets its own catch-up event at the next sweep (EN83), keyed on the switch-on only (EN84: a version published while
  // it is on gets none), which is what the help says.
  defineTrigger({
    kind: "opportunity.stale",
    connector: "core",
    label: "Deal has not moved",
    subjects: ["opportunity"],
    params: z
      .strictObject({
        days: z.number(DAYS).int(DAYS).min(1, DAYS).max(365, DAYS),
        pipeline_key: key("a pipeline").optional(),
        stage_key: key("a stage").optional(),
      })
      .refine((p) => !p.stage_key || p.pipeline_key, { error: "A stage needs its pipeline", path: ["stage_key"] }),
    fields: [
      {
        key: "days",
        label: "Days without a stage change",
        input: "number",
        min: 1,
        max: 365,
        unit: "days",
        help: "Only open deals count. Deals already past the days count start at the next hourly check after the workflow is switched on.",
      },
      { key: "pipeline_key", label: "Pipeline (optional)", input: "stage", help: "Empty watches deals in every pipeline." },
      { key: "stage_key", label: "Stage (optional)", input: "stage", help: "Empty watches every stage of the pipeline." },
    ],
    describe: ({ days, pipeline_key, stage_key }, names) => {
      const span = `No stage change for ${days} ${days === 1 ? "day" : "days"}`;
      if (!pipeline_key) return `${span} in any pipeline`;
      const known = pipelineNamed(names, pipeline_key, stage_key);
      if (!known) return `${span} in one chosen ${stage_key ? "stage" : "pipeline"}`;
      if (!known.pipeline) return `${span} in ${GONE.pipeline}`;
      return `${span} in ${known.pipeline}${stage_key ? ` · ${known.stage ?? GONE.stage}` : ""}`;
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
  appointmentTrigger("appointment.booked", "Appointment booked", "An appointment is booked"),
  appointmentTrigger("appointment.changed", "Appointment changed", "An appointment's time changes"),
  appointmentTrigger("appointment.no_show", "Appointment no-show", "An appointment is marked no-show"),
  appointmentTrigger("appointment.completed", "Appointment completed", "An appointment is marked completed"),
  // Task R5d-4 (D23): a change to one of the client's own statuses (appointment_status_set; once per change, never while the booking is held:
  // engine_appointment_events' match.status_key). Named by its key, kept through renames, so a definition is portable (a template names a
  // status the client may not have yet: the sentence says so). The main statuses keep their own triggers.
  defineTrigger({
    kind: "appointment.status_changed",
    connector: "core",
    label: "Appointment status changes",
    subjects: ["appointment", "contact"],
    params: z.strictObject({ status_key: key("a status") }),
    fields: [
      {
        key: "status_key",
        label: "Status",
        input: "appointment_status",
        help: "One of your own statuses (Settings, Calendars, Statuses). Booked, Confirmed, Completed, No-show and Cancelled have their own triggers.",
      },
    ],
    describe: ({ status_key }, names) => {
      if (!names?.status) return "An appointment's status changes to one chosen status";
      const name = names.status(status_key);
      return name ? `An appointment's status changes to "${name}"` : "An appointment's status changes to a status this client does not have";
    },
  }),
  // Task 101: a cancellation (it was only a goal before); late = cancelled less than 48 hours [A] before a visit still ahead (the event's
  // match.late, engine_appointment_events), the late-cancel refill
  defineTrigger({
    kind: "appointment.cancelled",
    connector: "core",
    label: "Appointment cancelled",
    subjects: ["appointment", "contact"],
    params: z.strictObject({ late: z.literal(true).optional() }),
    fields: [{ key: "late", label: "Only late cancellations (less than 2 days before the visit)", input: "checkbox" }],
    describe: ({ late }) => (late ? "An appointment is cancelled less than 2 days ahead" : "An appointment is cancelled"),
  }),
  // Task 30 (Task 28's carry): a text from the contact (every provider, handleInboundSms) or a person's "Mark replied" (Task 23)
  defineTrigger({
    kind: "message.replied",
    connector: "core",
    label: "Reply received",
    subjects: ["contact"],
    params: z.strictObject({}),
    fields: [],
    describe: () => "A contact replies",
  }),
  // Task 83: a call to one of the client's Twilio numbers that nobody picked up (call_record, once per call, only with a contact; the voice
  // route). A call trigger: gate 1 (TEXT_BACK_BLOCKED) and the publish check CALL_TRIGGER_SMS let only the missed-call reply text (a
  // transactional text in a workflow that only this trigger starts; Task 93, EN179). {{event.caller}}: the contact's first name, else the number. Twilio is a card, not a step connector (Task 27).
  defineTrigger({
    kind: "call.missed",
    connector: "core",
    label: "Missed call",
    subjects: ["contact"],
    params: z.strictObject({}),
    call: true,
    vars: ["caller"],
    fields: [],
    describe: () => "A call to one of your numbers is not answered",
  }),
  // Task R4b-1: a person chose a call's outcome (call_outcome_set, once per change; changed within 15 minutes, once more with the new one).
  // Not a call trigger for gate 1 (no `call`): its texts meet the normal consent rules, and the missed-call reply's exception does not extend
  // to it. {{event.outcome}}: the outcome in words; the run reads the call's length (call.duration_seconds).
  defineTrigger({
    kind: "call.outcome",
    connector: "core",
    label: "After a call",
    subjects: ["contact"],
    params: z.strictObject({ outcome: z.enum(OUTCOME_KEYS).optional(), direction: z.enum(["out", "in"]).optional() }),
    vars: ["caller", "outcome"],
    help: "Starts when someone chooses a call's outcome, once the call has ended. Changing the outcome within 15 minutes starts it again with the new one. A call's length counts the time it rang too.",
    fields: [
      { key: "outcome", label: "Only this outcome (optional)", input: "select", options: [...OUTCOME_KEYS], help: "Empty starts it for any outcome." },
      { key: "direction", label: "Only these calls (optional)", input: "select", options: ["out", "in"], help: "Empty starts it for calls made and calls answered." },
    ],
    describe: ({ outcome, direction }) =>
      `${outcome ? `A call's outcome is set to "${OPTION_WORDS[outcome]}"` : "A call's outcome is chosen"}${direction ? ` (${OPTION_WORDS[direction]!.toLowerCase()} only)` : ""}`,
  }),
  // Task 29: a2p_status_set adds one event per change, in the client (subject the client) and on its onboarding deal in the agency's alert
  // client (subject that deal), with the status's label for {{event.status_label}}.
  defineTrigger({
    kind: "a2p.status_changed",
    connector: "core",
    label: "Texting registration changed",
    subjects: ["client", "opportunity"],
    params: z.strictObject({}),
    vars: ["status_label"],
    fields: [],
    describe: () => "The texting registration changes status",
  }),
  // Task 84b: a document sent for signature (its first email went), opened, or signed by everyone (Task 84a's signing_emit, once per
  // request). The subject is the deal the request was sent from, else the contact.
  documentTrigger("document.sent", "Document sent for signature", "A document is sent for signature"),
  documentTrigger("document.viewed", "Document opened", "The signer opens a document sent for signature"),
  documentTrigger("document.signed", "Document signed", "A document sent for signature is signed"),
  // Task 85a: a signer declined (signing_decline, once per request)
  documentTrigger("document.declined", "Document declined", "A signer declines to sign a document sent for signature"),
  // Task 94b: a partner's referral from the partner portal's form or the partner's link (partner_referral_submit, once per referral). The
  // subject is the new deal, else the existing contact (a claim). {{event.partner}}: the partner's name; {{event.partner_code}}: P-0001.
  defineTrigger({
    kind: "referral.received",
    connector: "core",
    label: "Partner referral received",
    subjects: ["contact", "opportunity"],
    params: z.strictObject({}),
    vars: ["partner", "partner_code"],
    help: PARTNER_RUN_HELP,
    fields: [],
    describe: () => "A partner sends a referral",
  }),
  // Task 94d: a partner's commission line is made, pending approval, when a fee from their referral is paid (the fee trigger, once per
  // referral). The subject is the deal. {{event.partner}}, {{event.partner_code}}; never the amount (EN10: run history is read without the
  // money grant).
  defineTrigger({
    kind: "partner.commission_earned",
    connector: "core",
    label: "Partner commission earned",
    subjects: ["opportunity"],
    params: z.strictObject({}),
    vars: ["partner", "partner_code"],
    help: PARTNER_RUN_HELP,
    fields: [],
    describe: () => "A partner earns a commission",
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

// One spread line per connector: ...webhookTriggers (Task 11), ...webhookActions (Task 12), Google's (Task 20; Tasks 21, 22 and 31 fill
// them), the payment seam's (Task 24), the agency's Stripe dunning (Task 25), and so on.
export const ACTIONS: ActionSpec[] = [...coreActions, ...webhookActions, ...googleActions, ...paymentActions, ...stripeActions];
export const TRIGGERS: TriggerSpec[] = [...coreTriggers, ...webhookTriggers, ...googleTriggers, ...paymentTriggers, ...stripeTriggers];

export const actionSpec = (kind: string): ActionSpec | undefined => ACTIONS.find((spec) => spec.kind === kind);
export const triggerSpec = (kind: string): TriggerSpec | undefined => TRIGGERS.find((spec) => spec.kind === kind);

// Every action, marked with whether its connector is connected. An unconnected action stays in the list so a draft can still hold it.
// Core needs no connection; with no set given everything counts as connected.
export const listActions = (connected?: Set<ConnectorKey>): (ActionSpec & { connected: boolean })[] =>
  ACTIONS.map((spec) => ({ ...spec, connected: !connected || spec.connector === "core" || connected.has(spec.connector) }));

export const listTriggers = (): TriggerSpec[] => [...TRIGGERS];

// The client's Connections page: one card per connection, in this order. `does` says in one sentence what it is for; `outsideWait` what
// must happen outside this app first (a provider's approval, a code to enter), or null when nothing does; `billedBy` who bills the client
// for it (PR1), from the provider's own pricing page, or nothing for a card that is not a provider. Each connector task adds its card here,
// never in the page (Task 15).
// `hiddenForPacks`: the packs whose clients never see the card (Task 26's interface; Twilio for credit repair, whose texts go through
// GoHighLevel only, gate 2a; Ruling EN962: funding sees it); `afterDisconnect`: the sentence shown after "Disconnect" (EN28 16), and a card with one has the
// button. Twilio and GoHighLevel texting, Resend email and Stripe (Task 26) are cards, not step connectors: "Send a text" and "Send an email" are core steps whose
// sender the sending settings name (Tasks 27, 70 and 58).
export type ConnectorCard = {
  key: ConnectorKey | "webhooks_in" | "webhooks_out" | "twilio" | "ghl" | "resend" | "stripe" | "authorize_net" | "calendly";
  label: string;
  does: string;
  outsideWait: string | null;
  billedBy?: string;
  hiddenForPacks?: string[];
  afterDisconnect?: string;
};
export const CONNECTOR_CARDS: readonly ConnectorCard[] = [
  { key: "webhooks_in", label: "Webhooks in", does: "Receive leads from forms and other tools, such as Zapier, Make, n8n and Google Ads lead forms.", outsideWait: null },
  { key: "webhooks_out", label: "Webhooks out", does: "Send records to Zapier, Make, n8n or any tool.", outsideWait: null },
  googleCard,
  twilioCard,
  ghlTextingCard,
  resendCard,
  stripeCard,
  authorizeNetCard,
  calendlyCard,
];
