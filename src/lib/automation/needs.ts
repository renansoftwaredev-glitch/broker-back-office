// What a workflow needs before it can do its work for this client, in plain sentences for the Workflows list ("Needs"), and the
// connections a published version depends on (workflow_versions.needs). No server imports: the builder reads this file too.
import { GOOGLE_SCOPES } from "@/lib/connectors/google/spec";
import { actionSpec, triggerSpec } from "./catalog";
import { type WorkflowDefinition, type WorkflowNode, walkNodes } from "./definition";
import { PLACEHOLDERS, type PlaceholderContext, placeholderKeys } from "./placeholders";
import { CONNECTOR_KEYS, type ConnectorKey, type Needs, textValue } from "./registry";

type Def = Pick<WorkflowDefinition, "triggers" | "nodes">;

// The client's sending settings (messaging_settings), or null when it has none yet.
// payment_provider: the client's default payment provider (payment_settings), where the caller read it (Task 26: a published version
// depends on its connection).
export type Sending = { email_provider: string | null; sms_provider: string | null; payment_provider?: string | null } | null;

// What the client has, read by the list: whether email and texts can go (and through which provider its settings name), the A2P status,
// the other providers, the connectors it set up (a webhook of its own counts for "webhooks") and the placeholderGaps of the workflow.
export type NeedsStatus = {
  email: boolean;
  sms: boolean;
  sending: Sending;
  a2p: string;
  payments: boolean;
  // Task 34a (Task 26 review M8): the default provider is Manual, which makes no links; a text's payment link sentence is then left out
  paymentManual?: boolean;
  calendar: boolean;
  connected: Set<string>;
  gaps: string[];
  // a funding or credit-repair client (isStatusOnly): only status, document, stip and appointment texts (gate 2a); every other text goes by
  // email. ghlOnly: texts through GoHighLevel only (credit repair, twilioOff; Ruling EN962: funding may text through Twilio too)
  statusOnly?: boolean;
  ghlOnly?: boolean;
  // F2-N fix round 1 (review I3): a funding client, whose workflow texts never go (only queued status updates and reminders text, F1-1)
  funding?: boolean;
  // Ruling EN970 (F2-P): a funding client of Trifecta's own agency, whose workflow texts go under the status-only rule (`funding` is false
  // for it), to contacts with a deal who agreed to texts and through the offer check (gate 2a)
  ownFunding?: boolean;
};

const actions = (def: Def) => walkNodes(def).flatMap(({ node }) => (node.type === "action" ? [node] : []));
const hasFallback = (node: { kind: string; params: unknown }) => node.kind === "send_sms" && textValue(node.params, "email_fallback.subject") !== undefined;
// The texts that go by email when they cannot go as texts: each with an email fallback, or right after an email in its own list (Task 100b:
// the same message, sent at once, so it carries none). Task C200 fix round 1 (I1, EN422): the content test's own rule.
function emailedTexts(def: Def): Set<WorkflowNode> {
  const walked = walkNodes(def);
  const out = new Set<WorkflowNode>();
  for (const { node, listPath } of walked) {
    if (node.type !== "action" || node.kind !== "send_sms") continue;
    const list = walked.filter((entry) => entry.listPath === listPath).map((entry) => entry.node);
    const before = list[list.indexOf(node) - 1];
    if (hasFallback(node) || (before?.type === "action" && before.kind === "send_email")) out.add(node);
  }
  return out;
}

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
    // Task 26: a text that sends the pay link needs a provider that makes one (the invoice chaser)
    if ((spec?.textFields ?? []).some((field) => placeholderKeys(textValue(node.params, field) ?? "").includes("invoice.pay_link"))) needs.add("payment_provider");
    if (hasFallback(node)) needs.add("email_provider"); // a text's email fallback sends through the email sender (Task 30)
    // Task 36: "Send an estimate" sends by the channel it names
    if (node.kind === "estimate.send") needs.add(textValue(node.params, "channel") === "sms" ? "sms_provider" : "email_provider");
    // Task 37: "Try the payment again" may send the pay link, by the channel it names (a saved card's charge needs nothing more)
    if (node.kind === "payment.retry") needs.add(textValue(node.params, "channel") === "sms" ? "sms_provider" : "email_provider");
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
    for (const field of actionSpec(node.kind)?.textFields ?? []) for (const key of placeholderKeys(textValue(params, field) ?? "")) used.add(key);
  }
  // the tracked review link (Task 21) needs the client's review link
  if (used.has("review.link")) used.add("business.review_link");
  return [...used].filter((key) => key.startsWith("business.") && Object.hasOwn(PLACEHOLDERS, key) && !PLACEHOLDERS[key]!.resolve(data)?.trim());
}

const GAP_WORDS: Record<string, string> = {
  "business.phone": "Add the business phone in Settings → Locations",
  "business.address": "Add the business address in Settings → Locations",
  "business.booking_link": "Add the booking link for this client",
  "business.review_link": "Add the review link for this client",
};

// A connector's own setup, by key; each connector task adds its line.
const CONNECTOR_WORDS: Record<Exclude<ConnectorKey, "core">, string> = { webhooks: "Add a webhook for this client first", google: "Connect Google for this client first" };

// The email senders the engine can send through today (src/lib/connectors/email.ts emailSenderFor): Gmail (Task 21) and Resend (Task 58).
// Task 53 adds "microsoft". Until a sender is here, its connection does not count as a way to send email (the M1 ruling of Task 20: the
// Workflows list and the test run say only what works).
export const EMAIL_SENDERS_BUILT: ReadonlySet<string> = new Set<string>(["gmail", "resend"]);
const EMAIL_SENDER_WORDS: Record<string, string> = { gmail: "Gmail", microsoft: "Microsoft", resend: "Resend" };

/** The plain sentence for a chosen email sender whose connection works but whose sending is not built yet; null otherwise. */
export function emailSenderWait(sending: Sending, connected: ReadonlySet<string>): string | null {
  const chosen = sending?.email_provider;
  if (!chosen || EMAIL_SENDERS_BUILT.has(chosen) || !connected.has(connectionProviders(["email_provider"], sending)[0]!)) return null;
  return `Sending email through ${EMAIL_SENDER_WORDS[chosen] ?? chosen} arrives with a later update`;
}

/** Whether email can go: a sender is chosen, the engine has that sender, and its connection works (what a send step checks, Task 9).
 *  `gmailAllowed`: the Google connection still has Gmail's permission (Task 22 review M2: carry 8b takes it away and leaves the connection
 *  on), read only when Gmail is the sender. */
export const emailReady = (sending: Sending, connected: ReadonlySet<string>, gmailAllowed = true): boolean =>
  !!sending?.email_provider &&
  EMAIL_SENDERS_BUILT.has(sending.email_provider) &&
  connected.has(connectionProviders(["email_provider"], sending)[0]!) &&
  (sending.email_provider !== "gmail" || gmailAllowed);

// The sentences the list shows under Needs; none means Ready. Email and texts name the provider the sending settings point at (EN55).
export function workflowNeeds(def: Def, status: NeedsStatus): string[] {
  const needs = new Set(neededConnectors(def));
  const out: string[] = [];
  if (needs.has("email_provider") && !status.email) {
    const sender = senderName("email_provider", status.sending);
    out.push(emailSenderWait(status.sending, status.connected) ?? (sender ? `Connect ${sender} to send email` : "Choose an email sender in the sending settings"));
  }
  if (needs.has("sms_provider")) {
    const all = actions(def).filter((node) => node.kind === "send_sms");
    // a status-only client's texts that gate 2a always refuses (Task 30 fix round 1, M1): they never go as texts, whatever is connected
    const refused = status.statusOnly ? all.filter((node) => status.funding || node.purpose !== "transactional" || !node.content_class) : [];
    const texts = all.filter((node) => !refused.includes(node));
    // every text goes by email (Task 30): until A2P is approved the gate refuses them (gate 5) and the email goes instead; after it, a
    // text with no connection fails at the sender, so no email is promised (M2)
    const byEmail = emailedTexts(def);
    const emailed = texts.length > 0 && texts.every((node) => byEmail.has(node)) && status.a2p !== "approved";
    if (texts.length) {
      // GoHighLevel texting is a switch on the client's GHL connection (Task 70), not a connection of its own; a credit-repair client texts
      // through it only (ghlOnly, Ruling EN962). Task 92-10b (C103): the texting provider and A2P are not named (the owner's words: "texting",
      // "texting registration")
      const connect = status.ghlOnly || status.sending?.sms_provider === "ghl" ? "Turn on GoHighLevel texting" : "Set up texting for this client";
      if (!status.sms) out.push(emailed ? `${connect} (email goes until then)` : connect);
      if (status.a2p !== "approved") out.push(emailed ? "Texts go by email until the texting registration is approved" : "Texts wait until the texting registration is approved");
    }
    if (refused.length && refused.every((node) => byEmail.has(node))) out.push(refused.length === 1 ? "This text goes by email" : "These texts go by email");
    else if (refused.length && status.funding) out.push("Workflow texts never go to funding customers. Give each text an email.");
    else if (refused.length) out.push("Only status, document, stip and appointment texts go to this client's customers");
  }
  if (needs.has("payment_provider") && !status.payments && !(status.paymentManual && !paymentSteps(def))) out.push("Connect a payment provider");
  if (needs.has("calendar_provider") && !status.calendar) out.push("Connect a calendar");
  for (const key of CONNECTOR_KEYS) if (key !== "core" && needs.has(key) && !status.connected.has(key)) out.push(CONNECTOR_WORDS[key]);
  for (const gap of status.gaps) out.push(GAP_WORDS[gap] ?? `Fill in the ${PLACEHOLDERS[gap]?.label.toLowerCase() ?? gap} for this client`);
  return out;
}

// A step that makes or refunds a payment (payment.create_link, payment.refund): Manual cannot do it, whatever a text says.
const paymentSteps = (def: Def) => actions(def).some((node) => actionSpec(node.kind)?.needs === "payment_provider");

/** What the list says under Ready that does not stop a workflow (Task 26 review M8): under Manual a text's payment link sentence is left out.
 *  Ruling EN970 (F2-P): our own funding client's texts, who gets them and what they never say. */
export function workflowHints(def: Def, status: NeedsStatus): string[] {
  return [
    ...(status.paymentManual && !paymentSteps(def) && neededConnectors(def).includes("payment_provider") ? ["Manual makes no payment links, so texts leave out the payment link sentence"] : []),
    ...(status.ownFunding && actions(def).some((node) => node.kind === "send_sms") ? [OWN_FUNDING_TEXTS] : []),
  ];
}
export const OWN_FUNDING_TEXTS = "Funding texts go only to contacts with a deal who agreed to texts, and never with offers or amounts.";

export const PROVIDER_WORDS: Record<string, string> = { google: "Google", microsoft: "Microsoft", resend: "Resend", twilio: "Twilio", telnyx: "Telnyx", ghl: "GoHighLevel" };

// The provider the sending settings point at for email or texts, in words ("Microsoft"); null for email when no sender is chosen yet.
export function senderName(need: "email_provider" | "sms_provider", sending: Sending): string | null {
  if (need === "email_provider" && !sending?.email_provider) return null;
  const provider = connectionProviders([need], sending)[0]!;
  return PROVIDER_WORDS[provider] ?? provider;
}

// The connection (connections.provider) behind each email sender messaging_settings.email_provider names; Google when none is set yet.
const EMAIL_CONNECTIONS: Record<string, string> = { gmail: "google", microsoft: "microsoft", resend: "resend" };
// Not connections: core needs nothing, and a webhook is an endpoint of its own (Task 11).
const NOT_CONNECTIONS = new Set<string>(["core", "webhooks"]);

// The connection providers a version needs (workflow_publish's p_needs; Task 16 flags an invalid one), from the workflow's needs and
// the client's sending settings. Payments (Task 26) name the default provider; calendars are added by the task that builds them (documents are signed in the app, Task 84b).
export function connectionProviders(needs: Needs[], settings: Sending): string[] {
  const providers = new Set<string>();
  for (const need of needs) {
    if (need === "email_provider") providers.add(EMAIL_CONNECTIONS[settings?.email_provider ?? "gmail"] ?? "google");
    else if (need === "sms_provider") providers.add(settings?.sms_provider ?? "twilio");
    // Task 26 (carry 9): the default payment provider's connection; Manual has none
    else if (need === "payment_provider") {
      if (settings?.payment_provider && settings.payment_provider !== "manual") providers.add(settings.payment_provider);
    }
    else if ((CONNECTOR_KEYS as readonly string[]).includes(need) && !NOT_CONNECTIONS.has(need)) providers.add(need);
  }
  return [...providers].sort();
}

/** Whether the client's email and texts can go (what a send step checks, Task 9; Task 20's M1 ruling): a sender is chosen, the engine has
 *  it, and its connection works; Gmail also needs its permission. From the client's sending settings and its connections' rows. Shared by
 *  clientFacts and Agency HQ's "x of y set up" (Task 98-1 fix I-2), so both judge a client the same way. */
export function sendingReady(sending: Sending, connections: { provider: string; status: string; scopes: string[] | null }[]): { email: boolean; sms: boolean } {
  const live = new Set(connections.filter((c) => c.status === "connected").map((c) => c.provider));
  return {
    email: emailReady(sending, live, connections.some((c) => c.provider === "google" && (c.scopes ?? []).includes(GOOGLE_SCOPES.gmail))),
    sms: live.has(connectionProviders(["sms_provider"], sending)[0]!),
  };
}
