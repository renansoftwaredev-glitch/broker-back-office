// The webhook connector's triggers (Task 11) and its "Send a webhook" step (Task 12, below the triggers).
// An endpoint that is a lead source emits lead.received with match { source, endpoint_id }: source is the endpoint's preset (zapier,
// make, n8n, google_ads; Tasks 45, 47), or "webhook" for any other; an endpoint that is not a lead source emits webhook.received. Every
// later lead connector (Meta, CallRail forms) emits lead.received with its own source, so one speed-to-lead workflow serves them all. Params are matched exactly in SQL (params <@ match).
import { z } from "zod";
import { type ActionSpec, defineAction, defineTrigger, type TriggerSpec } from "@/lib/automation/registry";

// Lead sources in words; each lead connector adds its own. Zapier, Make and n8n (Task 45) are inbound endpoints made with their preset:
// webhook_delivery names the preset as the source.
const SOURCE_WORDS: Record<string, string> = {
  webhook: "by webhook",
  zapier: "from Zapier",
  make: "from Make",
  n8n: "from n8n",
  google_ads: "from a Google Ads lead form", // Task 47
};

const endpointId = z.number("Choose a webhook").int("Choose a webhook").positive("Choose a webhook");
const endpointField = { key: "endpoint_id", label: "Only this webhook (optional)", input: "endpoint", help: "Empty starts it for every webhook." } as const;

export const webhookTriggers: TriggerSpec[] = [
  defineTrigger({
    kind: "lead.received",
    connector: "webhooks",
    label: "New lead",
    subjects: ["contact"],
    params: z.strictObject({
      source: z.string("Choose where the lead comes from").regex(/^[a-z][a-z0-9_]{0,39}$/, "Choose where the lead comes from").optional(),
      endpoint_id: endpointId.optional(),
    }),
    fields: [
      { key: "source", label: "Only leads from (optional)", input: "select", options: Object.keys(SOURCE_WORDS), help: "Empty starts it for a lead from anywhere." },
      endpointField,
    ],
    describe: ({ source, endpoint_id }, names) => {
      const named = endpoint_id !== undefined ? names?.endpoint?.(endpoint_id) : undefined;
      if (named) return `A new lead arrives through the webhook “${named}”`;
      if (endpoint_id !== undefined) return "A new lead arrives through one chosen webhook";
      if (source !== undefined) return `A new lead arrives ${SOURCE_WORDS[source] ?? "from a connected tool"}`;
      return "A new lead arrives";
    },
  }),
  defineTrigger({
    kind: "webhook.received",
    connector: "webhooks",
    label: "Webhook received",
    subjects: ["contact"],
    params: z.strictObject({ endpoint_id: endpointId.optional() }),
    fields: [endpointField],
    describe: ({ endpoint_id }, names) => {
      const named = endpoint_id !== undefined ? names?.endpoint?.(endpoint_id) : undefined;
      return named ? `The webhook “${named}” receives a delivery` : endpoint_id !== undefined ? "One chosen webhook receives a delivery" : "Any webhook receives a delivery";
    },
  }),
];

// What an outbound webhook may carry: contact data leaves only by an owner's explicit choice, one ticked value at a time. The list is closed,
// so no SSN, card, vault field, custom field or document or proposal link can ever be one. Sent as data.<object>.<key>.
export const WEBHOOK_FIELDS = [
  "contact.first_name",
  "contact.last_name",
  "contact.email",
  "contact.phone",
  "contact.tags",
  "contact.source",
  "opportunity.name",
  "opportunity.value_cents",
  "opportunity.stage_key",
  "invoice.number",
  "invoice.total_cents",
  "invoice.status",
] as const;
export type WebhookField = (typeof WEBHOOK_FIELDS)[number];

// A funding or credit-repair client's money is not for an outside tool (EN10): its step fails with WEBHOOK_FIELD_NOT_ALLOWED when one is ticked.
export const STATUS_ONLY_REFUSED: readonly WebhookField[] = ["invoice.total_cents"];

export const webhookActions: ActionSpec[] = [
  defineAction({
    kind: "webhook.send",
    connector: "webhooks",
    group: "Hand-off",
    label: "Send a webhook",
    // the address and its secret are the endpoint's, which only owners and admins set (spec §11)
    params: z.strictObject({ endpoint_id: endpointId, fields: z.array(z.enum(WEBHOOK_FIELDS, "Choose values from the list"), "Choose the values to send") }),
    delivery: "same_id_resend", // a resend carries the same webhook-id, so the receiver can drop a repeat
    defaultOnFail: "stop",
    fields: [
      { key: "endpoint_id", label: "Webhook", input: "endpoint", help: "Add one under Connections. Zapier, Make and n8n give you the address." },
      { key: "fields", label: "Values to send", input: "checkbox", options: [...WEBHOOK_FIELDS], help: "Only the values you tick leave this workspace." },
    ],
    describe: ({ fields }) => (fields.length === 0 ? "Send a webhook with no values" : `Send ${fields.length} ${fields.length === 1 ? "value" : "values"} to a webhook`),
  }),
];
