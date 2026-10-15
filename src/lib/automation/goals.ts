// The start page's ready-made workflows by goal (Task 95c, direction §2.2): each template's goal, a title that names the result, and one
// sentence whose "When …" part comes first. Kept here by template key rather than in the pack files, so no pack version changes for words
// (EN64). A template with no entry falls back to its name and its "Starts when …" sentence. Facts only: each sentence says what the
// template's steps do, nothing more.

export const GOALS = ["Win new leads", "Keep appointments", "Get paid", "Get reviews", "Keep the team on track"] as const;
export type Goal = (typeof GOALS)[number];

export type TemplateGoal = { goal: Goal; title: string; when: string; rest: string };

const TEMPLATE_GOALS: Record<string, TemplateGoal> = {
  speed_to_lead: {
    goal: "Win new leads",
    title: "Answer every new lead right away",
    when: "When a new lead arrives",
    rest: ", open a deal, text them, follow up if they do not reply in 15 minutes, and give your team a call task.",
  },
  missed_call_text_back: {
    goal: "Win new leads",
    title: "Never lose a missed call",
    when: "When a call is missed",
    rest: ", tell your team at once, create a call-back task, then text the caller back.",
  },
  partner_referral_received: {
    goal: "Win new leads",
    title: "Call every partner referral within the hour",
    when: "When a partner sends a referral",
    rest: ", alert your team in the app and give them a call task due in an hour.",
  },
  appointment_reminders: {
    goal: "Keep appointments",
    title: "Cut no-shows",
    when: "When an appointment is booked or moved",
    rest: ", confirm it, then remind them the day before and 2 hours before.",
  },
  no_show_rebook: {
    goal: "Keep appointments",
    title: "Win back a no-show",
    when: "When someone does not show up",
    rest: ", email them to choose a new time and give your team a call task.",
  },
  invoice_chaser: {
    goal: "Get paid",
    title: "Get paid faster",
    when: "When an invoice is past due",
    rest: ", send a reminder at once, after 6 days and after 13 days, then give your team a call task.",
  },
  invoice_reminders: {
    goal: "Get paid",
    title: "Remind before the due date",
    when: "When an invoice is sent",
    rest: ", email the customer 3 days before it is due, with its page to pay it.",
  },
  deposit_on_won: {
    goal: "Get paid",
    title: "Take a deposit when a job is won",
    when: "When a job is won in Sales",
    rest: ", email a link for a 30% deposit and, once it is paid, put the job on the Delivery board.",
  },
  estimate_follow_up: {
    goal: "Get paid",
    title: "Follow up every estimate",
    when: "When an estimate is sent",
    rest: ", email the customer its page after 1, 3, 7, 30, 60 and 90 days, with a call task at 7 days, until they accept, decline or reply.",
  },
  payment_receipt: {
    goal: "Get paid",
    title: "Thank every payment",
    when: "When a payment comes in",
    rest: ", email the customer a receipt.",
  },
  payment_link_on_complete: {
    goal: "Get paid",
    title: "Send the bill when the job is done",
    when: "When a job moves to Completed",
    rest: ", email a payment link for the deal's value and move the deal to Invoiced.",
  },
  // Task 37: subscriptions at the payment provider
  failed_payment: {
    goal: "Get paid",
    title: "Recover failed payments",
    when: "When a payment fails",
    rest: ", tell your team, tag the contact past due, and try again after 1, 4 and 9 days, with a call task after the second try.",
  },
  payment_recovered: {
    goal: "Get paid",
    title: "Clear the past-due tag when they pay",
    when: "When a payment comes in",
    rest: ", remove the contact's past due tag.",
  },
  subscription_reminder: {
    goal: "Get paid",
    title: "Remind before each renewal",
    when: "When a subscription renews in 3 days",
    rest: ", tell the customer by text the day of their next payment, or by email when a text cannot go.",
  },
  plan_change: {
    goal: "Get paid",
    title: "End the old plan on an upgrade",
    when: "When a subscription starts",
    rest: ", cancel every other plan of that contact at the same provider that started before it, add-ons too, when its paid period ends.",
  },
  agency_dunning: {
    goal: "Get paid",
    title: "Recover a client's failed payment",
    when: "When a client's payment to you fails",
    rest: ", email them a pay link, and if it fails again, give your team a call task.",
  },
  review_request: {
    goal: "Get reviews",
    title: "Ask every happy customer for a review",
    when: "When a deal is won",
    rest: ", ask for a review the next day, and once more 3 days later.",
  },
  review_reply: {
    goal: "Get reviews",
    title: "Answer every new review",
    when: "When a new Google review comes in",
    rest: ", draft a reply, wait for an owner or admin to approve or edit it, then post it under the review.",
  },
  daily_digest: {
    goal: "Keep the team on track",
    title: "Start each day knowing what matters",
    when: "Every day at 7:00 AM",
    rest: ", email the owners and admins yesterday's leads and won deals and today's tasks.",
  },
  agency_contract_signed: {
    goal: "Keep the team on track",
    title: "Close the deal when the contract is signed",
    when: "When a document is signed",
    rest: ", move the deal to Won in the Sales pipeline.",
  },
  agency_sales_checklists: {
    goal: "Keep the team on track",
    title: "Give every sales stage its checklist",
    when: "When a deal enters a Sales stage",
    rest: ", add that stage's checklist as tasks.",
  },
  agency_onboarding_checklists: {
    goal: "Keep the team on track",
    title: "Give every onboarding stage its checklist",
    when: "When a deal enters an Onboarding stage",
    rest: ", add that stage's checklist as tasks.",
  },
  agency_a2p_status: {
    goal: "Keep the team on track",
    title: "Track the texting registration",
    when: "When the texting registration changes",
    rest: ", note it on the onboarding deal and create a task.",
  },
};

/** A template's goal and words; null when it has none (the page then shows its name and its "Starts when …" sentence). */
export const templateGoal = (key: string): TemplateGoal | null => (Object.hasOwn(TEMPLATE_GOALS, key) ? TEMPLATE_GOALS[key]! : null);
