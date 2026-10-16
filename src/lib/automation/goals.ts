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
    rest: ", alert your team and give them a call task due now, email and text the lead, then keep calling and following up for 7 days until they reply or book.",
  },
  missed_call_text_back: {
    goal: "Win new leads",
    title: "Never lose a missed call",
    when: "When a call is missed",
    rest: ", alert your team by email and in the app, create a call-back task due now, text the caller back, and email them 20 minutes later if they have not replied.",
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
    rest: ", email a link for the deposit set in Payments settings (never more than the state allows), remind them after 1 and 3 days, and once it is paid, put the job on the Delivery board.",
  },
  estimate_follow_up: {
    goal: "Get paid",
    title: "Follow up every estimate",
    when: "When an estimate is sent",
    rest: ", email the customer its page after 1, 5, 30 and 90 days, text them after 2 and 7 days, and give your team call tasks at 3 and 14 days, until they accept, decline or reply.",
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
    rest: ", tell your team, tag the contact past due, email the customer the invoice's page, try again after 1 and 7 days, remind them on days 3 and 10, and give your team a call task on day 4.",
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
    rest: ", email and text the customer the day, the amount, how often it renews and how to cancel.",
  },
  renewal_notice_annual: {
    goal: "Get paid",
    title: "Give yearly plans 30 days' notice",
    when: "When a yearly subscription renews in 30 days",
    rest: ", email the customer the day, the amount, how often it renews and how to cancel.",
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
    title: "Ask every customer for a review",
    when: "When the work is done or paid",
    rest: ", ask once per customer by text the next day or 3 days later, and once more by email 3 days after that.",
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
