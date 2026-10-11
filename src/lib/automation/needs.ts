// What a workflow needs before it can do its work for this client, in plain sentences for the Workflows list ("Needs"), and the
// connections a published version depends on (workflow_versions.needs). No server imports: the builder reads this file too.
import { actionSpec, triggerSpec } from "./catalog";
import { type WorkflowDefinition, walkNodes } from "./definition";
import { PLACEHOLDERS, type PlaceholderContext, placeholderKeys } from "./placeholders";
import { CONNECTOR_KEYS, type ConnectorKey, type Needs } from "./registry";

type Def = Pick<WorkflowDefinition, "triggers" | "nodes">;

// What the client has, read by the list: a sender for email and texts, the A2P status, the other providers, the connectors it set up
// (a webhook of its own counts for "webhooks") and the placeholderGaps of the workflow.
export type NeedsStatus = { email: boolean; sms: boolean; a2p: string; payments: boolean; calendar: boolean; esign: boolean; connected: Set<string>; gaps: string[] };

const actions = (def: Def) => walkNodes(def).flatMap(({ node }) => (node.type === "action" ? [node] : []));

// The providers its steps need and the connectors (other than core) its steps and triggers come from, each once.
export function neededConnectors(def: Def): Needs[] {
  const needs = new Set<Needs>();
  const add = (connector: ConnectorKey | undefined) => {
    if (connector && connector !== "core") needs.add(connector);
  };
  for (const trigger of def.triggers) add(triggerSpec(trigger.kind)?.connector);
  for (const node of actions(def)) {
    const spec = actionSpec(node.kind);
    if (spec?.needs) needs.add(spec.needs);
    add(spec?.connector);
  }
  return [...needs];
}

// The business values (registry keys) the workflow's texts use that are empty for this client, in the order the workflow uses them. A
// contact's, appointment's or invoice's value is filled per run, so only the business.* keys can be judged here.
export function placeholderGaps(def: Def, data: PlaceholderContext): string[] {
  const used = new Set<string>();
  for (const node of actions(def)) {
    const params = typeof node.params === "object" && node.params !== null ? (node.params as Record<string, unknown>) : {};
    for (const field of actionSpec(node.kind)?.textFields ?? []) {
      const value = params[field];
      if (typeof value === "string") for (const key of placeholderKeys(value)) used.add(key);
    }
  }
  return [...used].filter((key) => key.startsWith("business.") && Object.hasOwn(PLACEHOLDERS, key) && !PLACEHOLDERS[key]!.resolve(data)?.trim());
}

const GAP_WORDS: Record<string, string> = {
  "business.phone": "Add the business phone in Settings → Locations",
  "business.address": "Add the business address in Settings → Locations",
  "business.booking_link": "Add the booking link for this client",
  "business.review_link": "Add the review link for this client",
};

// A connector's own setup, by key; each connector task adds its line.
const CONNECTOR_WORDS: Record<Exclude<ConnectorKey, "core">, string> = { webhooks: "Add a webhook for this client first" };

// The sentences the list shows under Needs; none means Ready.
export function workflowNeeds(def: Def, status: NeedsStatus): string[] {
  const needs = new Set(neededConnectors(def));
  const out: string[] = [];
  if (needs.has("email_provider") && !status.email) out.push("Connect Google to send email");
  if (needs.has("sms_provider")) {
    if (!status.sms) out.push("Connect Twilio to send texts");
    if (status.a2p !== "approved") out.push("Texts wait for A2P approval");
  }
  if (needs.has("payment_provider") && !status.payments) out.push("Connect a payment provider");
  if (needs.has("calendar_provider") && !status.calendar) out.push("Connect a calendar");
  if (needs.has("esign_provider") && !status.esign) out.push("Connect an e-signature tool");
  for (const key of CONNECTOR_KEYS) if (key !== "core" && needs.has(key) && !status.connected.has(key)) out.push(CONNECTOR_WORDS[key]);
  for (const gap of status.gaps) out.push(GAP_WORDS[gap] ?? `Fill in the ${PLACEHOLDERS[gap]?.label.toLowerCase() ?? gap} for this client`);
  return out;
}

// The connection (connections.provider) behind each email sender messaging_settings.email_provider names; Google when none is set yet.
const EMAIL_CONNECTIONS: Record<string, string> = { gmail: "google", microsoft: "microsoft", resend: "resend" };
// Not connections: core needs nothing, and a webhook is an endpoint of its own (Task 11).
const NOT_CONNECTIONS = new Set<string>(["core", "webhooks"]);

// The connection providers a version needs (workflow_publish's p_needs; Task 16 flags an invalid one), from the workflow's needs and
// the client's sending settings. Payments, calendars and e-signatures are added by the tasks that build them.
export function connectionProviders(needs: Needs[], settings: { email_provider: string | null; sms_provider: string | null } | null): string[] {
  const providers = new Set<string>();
  for (const need of needs) {
    if (need === "email_provider") providers.add(EMAIL_CONNECTIONS[settings?.email_provider ?? "gmail"] ?? "google");
    else if (need === "sms_provider") providers.add(settings?.sms_provider ?? "twilio");
    else if ((CONNECTOR_KEYS as readonly string[]).includes(need) && !NOT_CONNECTIONS.has(need)) providers.add(need);
  }
  return [...providers].sort();
}
