// The webhook connector's triggers (Task 11). An endpoint that is a lead source emits lead.received with match { source: "webhook",
// endpoint_id }; any other endpoint emits webhook.received. Every later lead connector (Google Ads, Meta, CallRail forms, Zapier) emits
// lead.received with its own source, so one speed-to-lead workflow serves them all. Params are matched exactly in SQL (params <@ match).
import { z } from "zod";
import { defineTrigger, type TriggerSpec } from "@/lib/automation/registry";

// Lead sources in words; each lead connector adds its own.
const SOURCE_WORDS: Record<string, string> = { webhook: "by webhook" };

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
    describe: ({ source, endpoint_id }) => {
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
    describe: ({ endpoint_id }) => (endpoint_id !== undefined ? "One chosen webhook receives a delivery" : "Any webhook receives a delivery"),
  }),
];
