// "Add a step" in plain words (Task 95i, direction §2.4): every step the "+" can add, with a title, one sentence on what it does, the job
// it belongs to and the words people search with ("sms", "label"). Also "Often next" (a fixed map by the step before, no learning) and the
// sentence a step whose connection is missing shows. No server imports: the builder (a client component) reads it. A step added to the
// catalog needs an entry here (tests/unit/automation/step-picker.test.ts).
import type { WorkflowNode } from "./definition";
import { listActions } from "./catalog";
import { emailSenderWait, senderName } from "./needs";
import type { ActionSpec, ConnectorKey } from "./registry";
import type { Sending } from "./needs";

export const STEP_GROUPS = ["Send a message", "Wait or decide", "Update records", "Use AI", "Get paid", "Connected apps"] as const;
export type StepGroup = (typeof STEP_GROUPS)[number];

/** A step and a trigger only the agency's own client (agencies.alert_client_id) can use: its billing of its clients (Task 25). */
export const AGENCY_ONLY = new Set(["stripe.invoice_pay_link", "agency.payment_failed", "agency.payment_received"]);

type Words = { group: StepGroup; title: string; does: string; also?: string };

// The steps that shape the flow, then every action of the catalog by its choice ("action:<kind>"), in the order the picker lists them.
const PICKS: Record<string, Words> = {
  "action:send_sms": { group: "Send a message", title: "Send a text", does: "A text from your business number. Add an email to send when a text cannot go.", also: "sms message phone" },
  "action:send_email": { group: "Send a message", title: "Send an email", does: "From your connected email, with your from name and reply-to address.", also: "mail message" },
  "action:signing.send": { group: "Send a message", title: "Send a document to sign", does: "A signing link for a document template, with reminders.", also: "contract signature esign e-sign" },
  "action:internal_notice": { group: "Send a message", title: "Notify the team", does: "A task, an email or an alert in the app for the owner or someone you pick.", also: "alert staff internal notification" },
  "action:digest.send": { group: "Send a message", title: "Send the daily summary", does: "One email a day to owners and admins with what happened.", also: "digest report" },
  wait: { group: "Wait or decide", title: "Wait", does: "For a set time, until a day and hour, or until they reply.", also: "delay pause timer" },
  // EN216: Task 32's approval step, so a draft written by AI can be sent from any workflow
  approval: { group: "Wait or decide", title: "Wait for approval", does: "A person approves or edits a draft before a later step sends it.", also: "approve review sign off check human" },
  if_else: { group: "Wait or decide", title: "If / else", does: "Go one way or another based on their details.", also: "branch condition if else" },
  split: { group: "Wait or decide", title: "Split the traffic", does: "Send a share down each path to compare two versions.", also: "ab a/b test random percent" },
  go_to: { group: "Wait or decide", title: "Go back to an earlier step", does: "Repeat steps, up to a number of times you choose.", also: "loop repeat jump goto" },
  exit: { group: "Wait or decide", title: "End the workflow", does: "Stop here for this contact.", also: "stop finish exit end" },
  "action:create_task": { group: "Update records", title: "Create a task", does: "A to-do for your team, with a due time.", also: "todo to-do reminder follow up call" },
  "action:add_tag": { group: "Update records", title: "Add a tag", does: "Label the contact so lists and other workflows can find them.", also: "label" },
  "action:remove_tag": { group: "Update records", title: "Remove a tag", does: "Take a label off the contact.", also: "label untag" },
  "action:move_stage": { group: "Update records", title: "Move the deal to a stage", does: "Keep the board in step with what happened.", also: "pipeline opportunity deal stage" },
  "action:create_deal": { group: "Update records", title: "Create a deal", does: "A new deal on the board for this contact.", also: "opportunity pipeline" },
  "action:assign_owner": { group: "Update records", title: "Assign an owner", does: "One person, or share leads out in turns.", also: "round robin assign user rep" },
  "action:set_field": { group: "Update records", title: "Set a field", does: "Set a value on the contact or the deal.", also: "custom field update" },
  "action:calc": { group: "Update records", title: "Calculate a value", does: "Change a number, money or date field by an amount.", also: "math add subtract date" },
  "action:add_stage_checklist": { group: "Update records", title: "Add the stage's checklist", does: "The tasks that come with the deal's stage.", also: "checklist tasks stage" },
  "action:add_note": { group: "Update records", title: "Add a note", does: "A note on the record for your team.", also: "comment" },
  "action:contact.set_dnd": { group: "Update records", title: "Turn Do not disturb on or off", does: "Stop or allow texts, emails or calls to this contact.", also: "dnd opt out unsubscribe" },
  "action:workflow.start": { group: "Update records", title: "Add to another workflow", does: "Start one of your other workflows for this contact.", also: "enroll start" },
  "action:workflow.remove": { group: "Update records", title: "Remove from a workflow", does: "Take the contact out of another workflow.", also: "unenroll stop" },
  "action:ai_draft": { group: "Use AI", title: "Write a reply with AI", does: "A draft that a later step sends once a person approves it.", also: "ai write draft respond compose" },
  "action:ai_classify": { group: "Use AI", title: "Sort with AI", does: "Pick one of your categories for a review or a message, and tag the contact with it.", also: "ai classify categorize sentiment" },
  "action:ai_summarize": { group: "Use AI", title: "Summarize with AI", does: "A short note for your team about a review or their last message.", also: "ai summary note" },
  "action:payment.create_link": { group: "Get paid", title: "Create a payment link", does: "A link to pay online, for a later message to send.", also: "invoice pay card money" },
  "action:estimate.send": { group: "Get paid", title: "Send an estimate", does: "The deal's or contact's estimate, with its page to accept or decline it.", also: "quote proposal bid" },
  "action:payment.refund": { group: "Get paid", title: "Refund the payment", does: "Give back the invoice's payment in full.", also: "money return" },
  "action:payment.retry": { group: "Get paid", title: "Try the payment again", does: "Charge the saved card again (Stripe), or send the pay link again.", also: "failed declined dunning retry card" },
  "action:payment.cancel_subscription": { group: "Get paid", title: "Cancel the subscription", does: "End a plan at the payment provider, now or when its paid period ends.", also: "membership plan stop upgrade" },
  "action:stripe.invoice_pay_link": { group: "Get paid", title: "Get the failed invoice's pay link", does: "For the agency's own client: the pay link of a client's failed subscription invoice.", also: "stripe billing" },
  "action:webhook.send": { group: "Connected apps", title: "Send a webhook", does: "Post the record to Zapier, Make, n8n or any web address.", also: "zapier api integration http" },
  "action:calendar.create_event": { group: "Connected apps", title: "Create a calendar event", does: "An event on the business's Google Calendar.", also: "google calendar appointment" },
  "action:gbp.reply": { group: "Connected apps", title: "Post a reply to the review", does: "Your answer on Google, under the review that started this run.", also: "google review respond" },
};

export type StepPick = Words & { choice: string; need: string | null };

/** What the picker needs to know about the client: its connections and senders (the builder's options), the workflow's subject, whether
 *  this is the agency's own client, and the AI steps (Task 33): "ready" with the AI add-on (or the agency's own client), "addon" without
 *  it, "off" for a funding or credit client (never offered). */
export type PickerFacts = { connected: string[]; email: boolean; sms: boolean; sending: Sending; subject: string; agencyOwn: boolean; ai: "ready" | "addon" | "off" };

const AFTER = " You can still add it to the draft.";

/** The sentence a step shows when what it needs is not set up yet (the add menu's words before Task 95i), or null. */
export function missingWords(spec: ActionSpec & { connected: boolean }, facts: PickerFacts): string | null {
  if (spec.needs === "email_provider" && !facts.email) {
    const waits = emailSenderWait(facts.sending, new Set(facts.connected));
    const sender = senderName("email_provider", facts.sending);
    return `${waits ? `${waits}.` : sender ? `Connect ${sender} first.` : "Choose an email sender first."}${AFTER}`;
  }
  if (spec.needs === "sms_provider" && !facts.sms) return `Set up texting first.${AFTER}`;
  if (!spec.connected && spec.connector === "webhooks") return `Add a webhook first.${AFTER}`;
  if (!spec.connected && spec.connector === "google") return `Connect Google first.${AFTER}`;
  if (spec.group === "AI" && facts.ai !== "ready") return `Needs AI Plus or AI Pro on the plan, or the AI add-on.${AFTER}`;
  return null;
}

/** Every step the "+" offers this client, by group in STEP_GROUPS's order: a split is not offered for the whole business (EN74), and the
 *  agency's billing step only in the agency's own client. */
export function stepPicks(facts: PickerFacts): StepPick[] {
  const specs = new Map(listActions(new Set(facts.connected) as Set<ConnectorKey>).map((spec) => [`action:${spec.kind}`, spec]));
  const order = Object.keys(PICKS);
  return order
    .filter((choice) => {
      if (choice === "split") return facts.subject !== "client";
      if (specs.get(choice)?.group === "AI" && facts.ai === "off") return false;
      if (!choice.startsWith("action:")) return true;
      return specs.has(choice) && (facts.agencyOwn || !AGENCY_ONLY.has(choice.slice("action:".length)));
    })
    .map((choice) => {
      const spec = specs.get(choice);
      return { choice, ...PICKS[choice]!, need: spec ? missingWords(spec, facts) : null };
    })
    .sort((a, b) => STEP_GROUPS.indexOf(a.group) - STEP_GROUPS.indexOf(b.group) || order.indexOf(a.choice) - order.indexOf(b.choice));
}

/** The picks whose title, sentence, group or search words hold every word typed (in any order, any case); those whose title holds them
 *  come first ("email" finds Send an email before Send a text, whose sentence says email). */
export function searchStepPicks<T extends { title: string; does: string; group: string; also?: string }>(picks: T[], term: string): T[] {
  const words = term.toLocaleLowerCase("en-US").split(/\s+/).filter(Boolean);
  if (!words.length) return picks;
  const has = (text: string) => words.every((word) => text.toLocaleLowerCase("en-US").includes(word));
  const found = picks.filter((pick) => has(`${pick.title} ${pick.does} ${pick.group} ${pick.also ?? ""}`));
  return [...found.filter((pick) => has(pick.title)), ...found.filter((pick) => !has(pick.title))];
}

/** A step's title in the picker's words ("Send a text"), or undefined for a step it does not list. */
export const pickTitle = (choice: string): string | undefined => (Object.hasOwn(PICKS, choice) ? PICKS[choice]!.title : undefined);

/** A node's choice: "action:send_sms", "wait", "if_else"… */
export const choiceOf = (node: WorkflowNode): string => (node.type === "action" ? `action:${node.kind}` : node.type);

// "Often next": three steps people add after a step of this kind (or at the start, after the trigger). Fixed: nothing is learned.
const OFTEN: Record<string, string[]> = {
  start: ["action:send_sms", "action:send_email", "wait"],
  "action:send_sms": ["wait", "action:internal_notice", "action:add_tag"],
  "action:send_email": ["wait", "action:send_sms", "action:create_task"],
  wait: ["action:send_sms", "action:send_email", "if_else"],
  if_else: ["action:send_sms", "action:send_email", "action:add_tag"],
  split: ["action:send_sms", "action:send_email", "wait"],
  "action:create_task": ["action:internal_notice", "action:add_tag", "wait"],
  "action:internal_notice": ["wait", "action:create_task", "action:add_tag"],
  "action:add_tag": ["action:send_sms", "wait", "action:workflow.start"],
  "action:remove_tag": ["action:send_sms", "wait", "action:workflow.start"],
  "action:move_stage": ["action:internal_notice", "action:send_email", "action:create_task"],
  "action:create_deal": ["action:assign_owner", "action:internal_notice", "action:create_task"],
  "action:ai_draft": ["approval", "action:send_sms", "action:send_email"],
  approval: ["action:send_sms", "action:send_email", "action:gbp.reply"],
};
const OFTEN_ELSE = ["wait", "action:send_sms", "action:internal_notice"];

/** Up to three picks often added after `before` (a step's choice, or "start"), among the picks this client has. */
export function oftenNext(before: string, picks: StepPick[]): StepPick[] {
  const offered = new Map(picks.map((pick) => [pick.choice, pick]));
  return (OFTEN[before] ?? OFTEN_ELSE).flatMap((choice) => (offered.has(choice) ? [offered.get(choice)!] : [])).slice(0, 3);
}
