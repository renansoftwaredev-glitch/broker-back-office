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
    title: "Call every partner referral right away",
    when: "When a partner sends a referral",
    rest: ", alert your team by email and in the app and give them a call task due now.",
  },
  appointment_reminders: {
    goal: "Keep appointments",
    title: "Cut no-shows",
    when: "When an appointment is booked or moved",
    rest: ", confirm it by email and text, then remind them 3 days before, the day before and 2 hours before, with a call task when they do not answer.",
  },
  no_show_rebook: {
    goal: "Keep appointments",
    title: "Win back a no-show",
    when: "When someone does not show up",
    rest: ", text them a link to choose a new time, follow up by email and text, and give your team call tasks on days 1 and 7.",
  },
  // Task R5d-4 (D23): the job-estimate packs' text when the team sets their own "On the way" status
  on_the_way: {
    goal: "Keep appointments",
    title: "Tell customers you are on the way",
    when: "When your team sets an appointment to On the way",
    rest: ", text the customer that you are on your way, or email them when a text cannot go. Add the On the way status in Settings, Calendars, Statuses first.",
  },
  invoice_chaser: {
    goal: "Get paid",
    title: "Get paid faster",
    when: "When an invoice is past due",
    rest: ", send a reminder at once, after 6 days and after 13 days (offering a plan), then give your team a call task and an alert; an invoice of $500 or more alerts the team at once.",
  },
  invoice_reminders: {
    goal: "Get paid",
    title: "Remind before the due date",
    when: "When an invoice is sent",
    rest: ", email the customer 3 days before it is due and on the due day, with its page to pay it; switched on, it also covers the invoices already sent and still open.",
  },
  deposit_on_won: {
    goal: "Get paid",
    title: "Take a deposit when a job is won",
    when: "When a job is won in Sales",
    rest: ", email a link for the deposit set in Payments settings (held under the California, Maryland and Pennsylvania limits), remind them after 1 and 3 days, and once it is paid, put the job on the Delivery board.",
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
    rest: ", email the customer a receipt with a link to the invoice.",
  },
  payment_link_on_complete: {
    goal: "Get paid",
    title: "Send the bill when the job is done",
    when: "When a job moves to Completed",
    rest: ", email a payment link for the deal's value, move the deal to Invoiced, and remind them after 1 and 3 days.",
  },
  // Task 37: subscriptions at the payment provider
  failed_payment: {
    goal: "Get paid",
    title: "Recover failed payments",
    when: "When a payment fails",
    rest: ", tell your team, tag the contact past due, email the customer the invoice's page, try again after 1 and 7 days, remind them on days 3 and 10, and give your team a call task on day 4; a card the bank refused for good is not tried again: the customer is asked for another card and your team gets a task.",
  },
  payment_recovered: {
    goal: "Get paid",
    title: "Clear the past-due tag when they pay",
    when: "When a payment comes in",
    rest: ", note the recovery when the contact was past due, and remove the past due tag.",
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
    rest: ", cancel the contact's older plan of the same product when its paid period ends; otherwise your team gets a task to choose.",
  },
  agency_dunning: {
    goal: "Get paid",
    title: "Recover a client's failed payment",
    when: "When a client's payment to you fails",
    rest: ", email them a pay link, and if it fails again, give your team a call task; their payment ends it, and after 10 days with neither, your team gets a task to check.",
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
    rest: ", draft a reply, wait for an owner or admin to approve or edit it, then post it under the review; with no approval in 3 days, a task.",
  },
  daily_digest: {
    goal: "Keep the team on track",
    title: "Start each day knowing what matters",
    when: "Every day at 7:00 AM",
    rest: ", email the owners and admins yesterday's new leads, won deals and money in, the replies waiting for an answer, and today's tasks.",
  },
  agency_contract_signed: {
    goal: "Keep the team on track",
    title: "Close the deal when the contract is signed",
    when: "When a document is signed",
    rest: ", move the deal to Won in the Sales pipeline and email the client a welcome with a link to book the kickoff call.",
  },
  // Task R6b-2 (lead engine spec rev 8 "Sequences")
  prospecting_3: {
    goal: "Win new leads",
    title: "Email a prospect three times, each email checked and approved",
    when: "When a prospecting run starts a lead whose first email was approved",
    rest: ", send that email, write and check a second one 3 business days later and a short close 4 business days after that, each sent only once a person approves it, until they reply or book.",
  },
  winback_2: {
    goal: "Win new leads",
    title: "Win back past customers who agreed to email",
    when: "When you start a win-back for a list of contacts",
    rest: ", email the ones who agreed to marketing email, and once more 5 business days later, until they reply or book.",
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
    rest: ", note it on the onboarding deal, create a task due now and email the client the new status.",
  },
  // Task 100c: the templates the packs were missing (template research, section 5)
  reply_alert: {
    goal: "Keep the team on track",
    title: "Know when someone replies",
    when: "When a contact replies",
    rest: ", tell the person assigned to them by email and in the app.",
  },
  seasonal_tune_up: {
    goal: "Keep appointments",
    title: "Book every plan's next tune-up",
    when: "When a maintenance plan's first tune-up was 150 days ago",
    rest: ", text the member to book the next one, and give your team a call task 3 days later unless a visit is booked.",
  },
  storm_check_in: {
    goal: "Win new leads",
    title: "Check in after a storm",
    when: "When you tag a contact as a storm lead, or start it for them",
    rest: ", email them an offer to look at their roof, text them 2 days later, and give your team a call task for those who agreed to marketing calls.",
  },
  conflict_check_notice: {
    goal: "Win new leads",
    title: "Tell new inquiries about the conflict check",
    when: "When an inquiry reaches the conflict check",
    rest: ", email them that the firm is checking for conflicts and to hold the details for now.",
  },
  second_visit_rebook: {
    goal: "Keep appointments",
    title: "Book the next visit",
    when: "When a customer's first visit is completed",
    rest: ", text them a booking link 2 days later, and give your team a call task 3 days after that, unless they have a visit booked.",
  },
  member_welcome: {
    goal: "Keep appointments",
    title: "Welcome every new member",
    when: "When someone joins",
    rest: ", email a welcome, text on day 2, email on day 7, and give your team a 30-day check-in call; a cancellation or a freeze ends it.",
  },
  win_back_lapsed: {
    goal: "Win new leads",
    title: "Win back lapsed members",
    when: "When a member is tagged lapsed",
    rest: ", email them, text a week later, and give your team a call task a week after that.",
  },
  lead_nurture: {
    goal: "Win new leads",
    title: "Stay in touch with leads who are not ready",
    when: "When a contact is tagged for long-term nurture",
    rest: ", email them once a month, 6 times, until they reply or book.",
  },
  referral_ask: {
    goal: "Win new leads",
    title: "Ask happy customers for referrals",
    when: "When a job is paid, or a past client is ready for a referral ask",
    rest: ", ask once by text for a referral, and once more by email 14 days later.",
  },
  win_back_lost: {
    goal: "Win new leads",
    title: "Win back lost estimates",
    when: "When a deal is lost in Sales",
    rest: ", wait 30 to 90 days by the reason it was lost, then email, text a week later, and give your team a call task.",
  },
  // Task 101: the engine gaps' templates
  estimate_viewed_nudge: {
    goal: "Get paid",
    title: "Call when an estimate is opened",
    when: "When a customer first opens an estimate",
    rest: ", give your team a call task a day later, unless they accept, decline or reply first.",
  },
  low_star_review_alert: {
    goal: "Get reviews",
    title: "Hear about a low-star review at once",
    when: "When a Google review of 3 stars or fewer comes in",
    rest: ", alert the owners and admins by email, in the app and with a task. Nothing is posted.",
  },
  late_cancel_refill: {
    goal: "Keep appointments",
    title: "Fill a late cancellation",
    when: "When a visit is cancelled less than 2 days ahead",
    rest: ", alert the owners and admins by email, in the app and with a task to offer the time to someone else.",
  },
};

/** A template's goal and words; null when it has none (the page then shows its name and its "Starts when …" sentence). */
export const templateGoal = (key: string): TemplateGoal | null => (Object.hasOwn(TEMPLATE_GOALS, key) ? TEMPLATE_GOALS[key]! : null);
