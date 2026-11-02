// "What starts it" in plain words (Task 95, direction §2.2): every trigger of the catalog with a title, one sentence saying where it comes
// from, and the group of the job it belongs to. The start page's "Build your own" list reads it, and the builder's trigger picker will
// (Task 95i). No server imports. A trigger added to the catalog needs an entry here (tests/unit/automation/trigger-picker.test.ts).
import { listTriggers } from "./catalog";
import { AGENCY_ONLY } from "./step-picker";

export const TRIGGER_GROUPS = ["Contacts", "Deals", "Calls and messages", "Appointments", "Documents", "Money", "Reviews and connected apps", "Time and by hand"] as const;
export type TriggerGroup = (typeof TRIGGER_GROUPS)[number];

type Pick = { group: TriggerGroup; title: string; does: string; also?: string; top?: true };

// `also`: words people search with that the title and sentence do not say ("sms", "form"). `top`: one of the main triggers, shown in its
// group at once; the others wait behind "More" until a search or a click (95-1 review M4: the whole list ran past the gallery).
const PICKS: Record<string, Pick> = {
  "lead.received": { group: "Contacts", title: "A new lead arrives", does: "From a web form, an ad or a lead source sent to this business's lead webhook", also: "form ad web", top: true },
  "contact.created": { group: "Contacts", title: "A contact is added", does: "Any way a contact gets in: by hand, an import or a new lead", also: "new person customer", top: true },
  "contact.tag_added": { group: "Contacts", title: "A tag is added", does: "For example, tagged “maintenance plan”", also: "label", top: true },
  "contact.tag_removed": { group: "Contacts", title: "A tag is removed", does: "A tag comes off a contact", also: "label" },
  "contact.score_changed": { group: "Contacts", title: "A score changes", does: "Their score goes up or down. Add a filter like Score is at least 50. It starts on every change, so set Runs again to Never to start once per contact.", also: "lead scoring points hot engaged" },
  "referral.received": { group: "Contacts", title: "A partner sends a referral", does: "A partner refers a business from their portal or their link. Texts and emails from this workflow go to that business, not the partner", also: "affiliate partner referral broker" },
  "task.completed": { group: "Contacts", title: "A task is done", does: "Someone on the team marks a task as done", also: "to-do complete" },
  "opportunity.stage_entered": { group: "Deals", title: "A deal moves to a stage", does: "For example, moved to Won or Estimate sent", also: "pipeline opportunity won lost", top: true },
  "opportunity.stale": { group: "Deals", title: "A deal has not moved", does: "It sat in one stage for a number of days", also: "pipeline opportunity stuck stale", top: true },
  "message.replied": { group: "Calls and messages", title: "They reply", does: "A text or email reply comes in", also: "sms answer response", top: true },
  "call.missed": { group: "Calls and messages", title: "A call is missed", does: "Nobody picked up one of your numbers", also: "phone", top: true },
  "call.outcome": { group: "Calls and messages", title: "After a call", does: "Someone chooses the call's outcome, like Booked or No answer", also: "phone outcome booked voicemail" },
  "appointment.booked": { group: "Appointments", title: "An appointment is booked", does: "A new appointment is set for a contact", also: "calendar booking visit", top: true },
  "appointment.changed": { group: "Appointments", title: "An appointment moves", does: "Its date or time changes", also: "calendar reschedule" },
  "appointment.no_show": { group: "Appointments", title: "Someone does not show up", does: "An appointment is marked as a no-show", also: "calendar missed", top: true },
  "appointment.completed": { group: "Appointments", title: "An appointment is done", does: "An appointment is marked as completed", also: "calendar visit finished" },
  // Task R5d-4 (D23): one of the client's own statuses
  "appointment.status_changed": { group: "Appointments", title: "An appointment's status changes", does: "It is set to one of your own statuses, like On the way", also: "calendar status on the way arrived quote custom" },
  "appointment.cancelled": { group: "Appointments", title: "An appointment is cancelled", does: "Any cancellation, or only the late ones (less than 2 days ahead)", also: "calendar cancel late refill waitlist" },
  "document.sent": { group: "Documents", title: "A document is sent to sign", does: "A document goes out for signature", also: "contract signature e-sign" },
  "document.viewed": { group: "Documents", title: "A document is opened", does: "The signer opens a document sent for signature", also: "contract viewed" },
  "document.signed": { group: "Documents", title: "A document is signed", does: "A document sent for signature is signed", also: "contract signature e-sign", top: true },
  "document.declined": { group: "Documents", title: "A document is declined", does: "A signer declines to sign", also: "contract refused" },
  "payment.received": { group: "Money", title: "A payment comes in", does: "From any payment provider this business connected", also: "paid card", top: true },
  "payment.failed": { group: "Money", title: "A payment fails", does: "A card is declined or a payment does not go through", also: "declined" },
  "payment.refunded": { group: "Money", title: "A payment is refunded", does: "Money goes back to the customer", also: "refund" },
  "partner.commission_earned": { group: "Money", title: "A partner earns a commission", does: "A fee from a partner's referral is paid, so their commission waits for approval. Texts and emails from this workflow go to the referred business, not the partner", also: "affiliate partner referral payout" },
  "invoice.sent": { group: "Money", title: "An invoice is sent", does: "An invoice goes out to a contact", also: "bill" },
  "invoice.viewed": { group: "Money", title: "An invoice is opened", does: "The customer opens an invoice for the first time", also: "bill viewed" },
  "invoice.paid": { group: "Money", title: "An invoice is paid", does: "An invoice is paid in full", also: "bill" },
  "invoice.overdue": { group: "Money", title: "An invoice is past due", does: "Checked every hour", also: "bill late overdue", top: true },
  "invoice.voided": { group: "Money", title: "An invoice is voided", does: "Here or at the payment provider", also: "bill cancelled" },
  "invoice.created": { group: "Money", title: "A repeating invoice makes its next one", does: "Trifecta then sends it by email", also: "recurring bill subscription" },
  "estimate.sent": { group: "Money", title: "An estimate is sent", does: "An estimate goes out to a contact", also: "quote proposal bid" },
  "estimate.viewed": { group: "Money", title: "An estimate is opened", does: "The customer opens an estimate's page for the first time", also: "quote proposal bid viewed seen" },
  "estimate.accepted": { group: "Money", title: "An estimate is accepted", does: "The customer accepts it on its page, which makes its invoice", also: "quote proposal bid yes won" },
  "estimate.declined": { group: "Money", title: "An estimate is declined", does: "The customer declines it on its page, with an optional reason", also: "quote proposal bid no lost" },
  "estimate.expired": { group: "Money", title: "An estimate expires", does: "It passes its valid-until day unanswered (checked every hour)", also: "quote proposal bid late" },
  "subscription.created": { group: "Money", title: "A subscription starts", does: "A plan at the payment provider (Stripe) starts or its trial begins", also: "membership plan recurring stripe upgrade" },
  "subscription.cancelled": { group: "Money", title: "A subscription is cancelled", does: "A plan at the payment provider ends", also: "membership plan churn stripe" },
  "subscription.charge_upcoming": { group: "Money", title: "A subscription renews soon", does: "Three days before each renewal (checked every hour)", also: "membership plan reminder recurring stripe" },
  "subscription.renewal_notice": { group: "Money", title: "A subscription renewal notice is due", does: "A set number of days before each renewal, such as 30 for a yearly plan", also: "membership plan annual yearly notice auto-renewal stripe" },
  "agency.payment_failed": { group: "Money", title: "A client's payment to you fails", does: "A client's subscription payment to the agency does not go through", also: "agency subscription" },
  "agency.payment_received": { group: "Money", title: "A client pays you", does: "A client's subscription payment to the agency goes through", also: "agency subscription paid" },
  "review.received": { group: "Reviews and connected apps", title: "A new review comes in", does: "A new Google review for this business", also: "google rating", top: true },
  "webhook.received": { group: "Reviews and connected apps", title: "A webhook comes in", does: "Another app sends data to one of this business's webhooks", also: "api integration" },
  "a2p.status_changed": { group: "Reviews and connected apps", title: "Texting registration changes", does: "The texting registration is approved, refused or changes status", also: "a2p sms 10dlc" },
  schedule: { group: "Time and by hand", title: "On a schedule", does: "Every day, or one day a month, at a set time", also: "daily monthly time recurring", top: true },
  manual: { group: "Time and by hand", title: "You start it", does: "From a contact page, or for a list of contacts", also: "manual by hand", top: true },
};

export type TriggerPick = Pick & { kind: string };

/** Every trigger of the catalog with its words, by group in TRIGGER_GROUPS's order, then in the order above. A trigger with no entry is left
 *  out (the unit test makes sure there is none), and so is the agency's billing trigger outside the agency's own client (`agencyOwn`). */
export function triggerPicks({ agencyOwn = false }: { agencyOwn?: boolean } = {}): TriggerPick[] {
  const known = new Set(listTriggers().map((t) => t.kind).filter((kind) => agencyOwn || !AGENCY_ONLY.has(kind)));
  const order = Object.keys(PICKS);
  return order
    .filter((kind) => known.has(kind))
    .map((kind) => ({ kind, ...PICKS[kind]! }))
    .sort((a, b) => TRIGGER_GROUPS.indexOf(a.group) - TRIGGER_GROUPS.indexOf(b.group) || order.indexOf(a.kind) - order.indexOf(b.kind));
}

export const triggerPick = (kind: string): TriggerPick | undefined => (Object.hasOwn(PICKS, kind) ? { kind, ...PICKS[kind]! } : undefined);

/** The picks whose title, sentence, group or search words hold every word typed (in any order, any case). */
export function searchTriggerPicks(picks: TriggerPick[], term: string): TriggerPick[] {
  const words = term.toLocaleLowerCase("en-US").split(/\s+/).filter(Boolean);
  if (!words.length) return picks;
  return picks.filter((pick) => {
    const text = `${pick.title} ${pick.does} ${pick.group} ${pick.also ?? ""}`.toLocaleLowerCase("en-US");
    return words.every((word) => text.includes(word));
  });
}

/** A new workflow's name when none is typed: "When a new lead arrives"; a trigger that is not a clause keeps its title ("On a schedule"). */
export function triggerWorkflowName(kind: string): string {
  if (kind === "schedule") return "On a schedule";
  if (kind === "manual") return "Started by hand";
  const title = triggerPick(kind)?.title;
  return title ? `When ${/^[A-Z](?![A-Z])/.test(title) ? title.charAt(0).toLowerCase() + title.slice(1) : title}` : "New workflow";
}

/** How a new workflow of `kind` runs again (Task 71 fix round 1, I1): "A score changes" starts on every change of score that passes its
 *  filter, so a workflow made from it runs once per contact; any other runs again after the last run ends. */
export const newReentry = (kind: string): "never" | "after_end" => (kind === "contact.score_changed" ? "never" : "after_end");

/** The params a new trigger of `kind` starts with: a schedule runs every day at 9:00 until it is changed; any other starts empty. */
export const newTriggerParams = (kind: string): Record<string, unknown> => (kind === "schedule" ? { daily_at: "09:00" } : {});
