// The "Send a webhook" step (Task 12): hand a run's chosen values to Zapier, Make, n8n or any tool. Runs between engine_begin and
// engine_finish (step.ts), so a lost outcome is re-sent with the same step key, and the failure classes are the engine's.
// - The endpoint is read for the run's own client (scopedDb), so another client's endpoint is never posted to; its secret is read from
//   Vault for this call only (connection_secret_read) and is never logged, returned or stored.
// - The body is { type, timestamp, data }, data holding only the ticked values, each passed through Task 5's redaction. A status-only
//   client (funding, credit-repair) never sends an invoice total (EN10): such a step fails with WEBHOOK_FIELD_NOT_ALLOWED.
// - Signed as Standard Webhooks: webhook-id is the step key, the same on every attempt of the step, so the receiver can drop a repeat.
// - Every attempt writes the endpoint's last_delivery_at and last_status (0 when no answer came); that write never changes the outcome.
// - 2xx is done. Anything else is a ProviderError WEBHOOK_HTTP_<status> for classify: 3xx and 4xx permanent (429 waits for Retry-After;
//   408 and 425 retry); a 5xx, a timeout or a reset goes on the ladder with the same id (EN53). A database read that fails throws its
//   DbError, which step.ts sorts by EN43.
import "server-only";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { ActionNode } from "@/lib/automation/executors";
import type { SafePost } from "@/lib/automation/net";
import type { StepContext } from "@/lib/automation/step";
import { signStandardWebhook } from "@/lib/automation/webhooks";
import type { Json } from "@/lib/database.types";
import { findSensitive, stripSensitive } from "@/lib/funding/sensitive";
import { fold } from "@/lib/proposals/modules";
import { STATUS_ONLY_REFUSED, type WebhookField } from "./spec";

const refusal = (code: string) => new ProviderError(code, 400, false, null); // nothing was sent

// Task 5's private.redact_text, the same patterns in the same order: document and proposal link tokens (with a scheme, without one, or
// with %2F for a slash), then SSNs and card numbers (F's stripSensitive, the TypeScript twin of private.mask_sensitive). The numbers are
// looked for in the folded text (EN41, as messages are checked): fullwidth digits, en-dashes or hidden zero-width characters are the same
// number to whoever reads it. A value with no such number goes out as it was.
const LINKS: [RegExp, string][] = [
  [/https?:\/\/\S*\/d\/[A-Za-z0-9_-]{43}/gi, "[document link]"],
  [/https?:\/\/\S*\/p\/[A-Za-z0-9_-]{43}/gi, "[proposal link]"],
  [/[^\s/]*(?:\/|%2f)d(?:\/|%2f)[A-Za-z0-9_-]{43}/gi, "[document link]"],
  [/[^\s/]*(?:\/|%2f)p(?:\/|%2f)[A-Za-z0-9_-]{43}/gi, "[proposal link]"],
];
export function redact(value: Json): Json {
  if (typeof value === "string") {
    const text = LINKS.reduce((out, [pattern, words]) => out.replace(pattern, words), value);
    const folded = fold(text);
    return findSensitive(folded) ? stripSensitive(folded).text : text;
  }
  if (Array.isArray(value)) return value.map(redact);
  return value;
}

const oneOf = <T>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? (value[0] ?? null) : (value ?? null));

// The values the step may send, read for the run's client. A contact's run has no deal; a deal's run reads its own deal.
// ponytail: invoice.* go as null until Task 24 gives runs an invoice to read.
async function readValues(ctx: StepContext, fields: readonly WebhookField[]): Promise<Partial<Record<WebhookField, Json>>> {
  const { db, run } = ctx;
  const wants = (object: string) => fields.some((field) => field.startsWith(`${object}.`));
  const found: Partial<Record<WebhookField, Json>> = {};
  if (wants("contact") && run.contact_id !== null) {
    const { data, error } = await db.select("contacts", "first_name, last_name, email, phone, tags, source").eq("id", run.contact_id).maybeSingle();
    if (error) throw new DbError("read the contact", error.code);
    for (const [key, value] of Object.entries((data ?? {}) as Record<string, Json>)) found[`contact.${key}` as WebhookField] = value;
  }
  if (wants("opportunity") && run.subject_type === "opportunity") {
    const { data, error } = await db.select("opportunities", "name, value_cents, pipeline_stages(key)").eq("id", run.subject_id).maybeSingle();
    if (error) throw new DbError("read the deal", error.code);
    const deal = data as { name: string; value_cents: number; pipeline_stages: { key: string } | { key: string }[] | null } | null;
    if (deal) Object.assign(found, { "opportunity.name": deal.name, "opportunity.value_cents": deal.value_cents, "opportunity.stage_key": oneOf(deal.pipeline_stages)?.key ?? null });
  }
  return found;
}

// The endpoint's last delivery and its answer. A failure to write it is logged by code and never changes what the step did.
async function recordDelivery(ctx: StepContext, endpointId: number, status: number) {
  const { error } = await ctx.db.update("webhook_endpoints", { last_delivery_at: new Date().toISOString(), last_status: status }).eq("id", endpointId);
  if (error) ctx.log.error("engine: webhook status not saved", { code: `DB_${error.code}`, runId: ctx.run.id, endpointId });
}

export async function sendWebhook(ctx: StepContext, node: ActionNode, key: string): Promise<{ status: "done" }> {
  const { endpoint_id: endpointId, fields } = node.params as { endpoint_id: number; fields: WebhookField[] };
  if (ctx.statusOnly && fields.some((field) => STATUS_ONLY_REFUSED.includes(field))) throw refusal("WEBHOOK_FIELD_NOT_ALLOWED");

  const { data, error } = await ctx.db.select("webhook_endpoints", "id, direction, url, enabled").eq("id", endpointId).maybeSingle();
  if (error) throw new DbError("read the webhook", error.code);
  const endpoint = data as { id: number; direction: string; url: string | null; enabled: boolean } | null;
  if (!endpoint || endpoint.direction !== "out" || !endpoint.url) throw refusal("WEBHOOK_ENDPOINT_MISSING");
  if (!endpoint.enabled) throw refusal("WEBHOOK_ENDPOINT_OFF");
  const secret = await ctx.db.rpc("connection_secret_read", { p_name: `conn_hook_${endpoint.id}` });
  if (secret.error) throw new DbError("read the webhook secret", secret.error.code);
  if (!secret.data) throw refusal("WEBHOOK_SECRET_MISSING");

  const found = await readValues(ctx, fields);
  const values: Record<string, Record<string, Json>> = {};
  for (const field of fields) {
    const [object, name] = field.split(".") as [string, string];
    (values[object] ??= {})[name] = redact(found[field] ?? null);
  }
  const body = JSON.stringify({ type: "trifecta.workflow.step", timestamp: new Date(ctx.now).toISOString(), data: values });
  const timestamp = Math.floor(ctx.now / 1000);
  const headers = { "content-type": "application/json", "webhook-id": key, "webhook-timestamp": String(timestamp), "webhook-signature": signStandardWebhook(secret.data, key, timestamp, body) };

  let answer: Awaited<ReturnType<SafePost>>;
  try {
    answer = await ctx.post(endpoint.url, body, headers);
  } catch (failure) {
    await recordDelivery(ctx, endpoint.id, 0);
    throw failure;
  }
  await recordDelivery(ctx, endpoint.id, answer.status);
  if (answer.status >= 200 && answer.status < 300) return { status: "done" };
  throw new ProviderError(`WEBHOOK_HTTP_${answer.status}`, answer.status, true, answer.retryAfterMs ?? null);
}
