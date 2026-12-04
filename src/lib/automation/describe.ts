// The run log in plain words (spec 9, like src/lib/sync/describe.ts): a sentence for every reason code the engine writes, one for every
// history line, why a run started, and the names of steps and triggers. Names are joined in when a page renders, never stored.
// No server imports: the run log (server), the builder's test panel (client) and the executor's task titles (step.ts) read it.
import { AI_JOBS, type AiJob, jobOffCode } from "@/lib/ai/activity-words";
import { formatCount } from "@/lib/format";
import { actionSpec, triggerSpec } from "./catalog";
import type { WorkflowDefinition, WorkflowNode, WorkflowTrigger } from "./definition";
import { type ActionSpec, type DescribeNames } from "./registry";

// A run for a review (Task 31b), as the run log names it: by the review's date (in the client's zone) and stars, never by the reviewer's
// name. `review` is undefined once the review is gone (the 30-day purge, a Google disconnect).
export function reviewSubject(review: { reviewed_at: string | null; rating: number | null } | undefined, zone: string): string {
  if (!review) return "A review no longer kept (reviews are kept 30 days)";
  const date = review.reviewed_at ? `from ${new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: zone }).format(new Date(review.reviewed_at))}` : "with no date";
  return `Review ${date}, ${review.rating === null ? "no rating" : `${review.rating} of 5`}`;
}

// A done step that did nothing, and why (the step's reason code).
const DONE_SKIPPED = new Set(["ALREADY_IN_CALENDAR", "BOOKINGS_IN_CALENDAR", "DIGEST_EMPTY", "NO_EMAIL_SENDER", "ALREADY_REPLIED", "REVIEW_CONSENT", "REVIEW_GONE"]);

// A "Turn Do not disturb off" step that removed a switch the contact set by opting out (Task 28b, EN128): which one, from its history.
export const DND_REMOVED: Readonly<Record<string, string>> = {
  sms_stop: "it turned off the Do not disturb they set by texting stop",
  carrier_opt_out: "it turned off the Do not disturb their phone carrier set when they opted out",
};

// Every reason code the engine can write, in the words a client reads after "Held:", "Blocked:" or "Failed:". No codes and no tool or AI
// names in them (describe.test.ts reads the engine's source for code literals and checks each has words here). Tasks append theirs.
export const REASON_TEXT: Record<string, string> = {
  // the send gate (Task 5) and a message's own checks (Tasks 7, 8, 9)
  QUIET_HOURS: "quiet hours",
  NO_CONSENT: "no consent for this message",
  OPTED_OUT: "they opted out",
  DND: "Do not disturb is on for this channel", // Task 28b: the contact's switch for the message's channel
  A2P_NOT_APPROVED: "texts wait until the texting registration is approved",
  CLOSED_DAY: "the business is closed that day",
  CAP_MARKETING: "the daily limit of marketing texts",
  CAP_SMS: "the daily limit of texts",
  CAP_CHASE: "one payment reminder a day",
  ZONE_NEEDED: "their time zone is unknown",
  TAGS_FULL: "the contact has 50 tags, the most a contact can hold", // Task 92-8 fix round 1 (I-1): "tag when it goes" has no room
  COUNSEL_HOLD: "messages for this client are paused",
  TEXT_BACK_BLOCKED: "after a call, only the missed-call reply can text",
  // F2-N fix round 1 (review I2): credit repair, and a client with no provider it may use (no sending row, or one set to Telnyx)
  SMS_PROVIDER_NOT_ALLOWED: "texting is not set up with a provider this client may use (credit repair texts go only through GoHighLevel)",
  SMS_CONTENT_CLASS: "only status texts can go to this client's customers",
  SMS_NOT_A_CLIENT: "they have no deal, so they get no status texts",
  // Task F1-1 (funding spec §9, §10): FN002's words for the gate's refusal, and FN001 (a funding marketing email with no footer)
  // Ruling EN968 (F2-N fix round 1): a person's own text goes (FUNDING_TEXT_OFFER when it reads as an offer); the rest (a workflow's, the
  // system's, a single invoice a person texts) is refused. Fix round 2 (re-review M1): words that name no workflow
  FUNDING_TEXT_NOT_ALLOWED: "on funding, only your team's own texts, status updates and appointment reminders go by text",
  FUNDING_TEXT_OFFER: "offers and amounts go to funding customers by email, not text",
  FN001: "the business address is missing from Broker profile, and funding marketing emails must show it",
  DEMO_CLIENT: "this is a typed demo client, so no calls or messages go out", // Task DS-9 (C541): the gate's block for a demo prospect's client
  GATE_ERROR: "the sending rules could not be checked",
  NO_CONTACT: "the run has no contact to send it to",
  SCHEDULED_BY_GONE: "the person who scheduled it no longer works on this client", // Send later (Task R4a-2)
  TOO_LATE: "it was due over a day ago", // Send later, EN280: a row claimed more than 24 hours late is never sent
  // Send later, AIO-1 fix round 2 (security F2): words with a figure go only to the address they were scheduled for
  RECIPIENT_CHANGED: "the contact's address changed since this was scheduled; schedule it again",
  COPY_OPTED_OUT: "a copy goes to a contact who opted out of email", // EN279: a CC or BCC address
  COPY_DND: "a copy goes to a contact with Do not disturb on for email", // EN279
  NO_PHONE: "they have no phone number",
  NO_EMAIL: "they have no email address",
  // a one-off message's outcome (Task 38, one-off.ts): never stored, said in the form
  SEND_FAILED: "the message was not sent",
  SEND_UNKNOWN: "it is not known whether the message was sent",
  ALREADY_FAILED: "this message was not sent; open the form again to send a new one",
  MISSING_VALUE: "a value in the message is empty",
  UNKNOWN_PLACEHOLDER: "the message names a value that does not exist",
  CLIENT_COPY_CLAIM: "the message breaks the funding copy rules",
  UNKNOWN_TEMPLATE: "the message's template no longer exists", // a queued funding or credit-repair client message (Task 72)
  NOT_SYSTEM: "only the system sends this message", // Task F1-2a: a system email queued without its mark or its link
  LINK_OFF: "the file's link was turned off before the message went", // Task F1-2a: a system email's link
  // Task F1-2b (funding spec §15.2, I15, FN003): why a person-approved message did not go (skipped) or went to staff
  RECEIVED: "everything it asked for was already in hand", // F1-2g: the client sent it, or staff hold it in the vault
  DEAL_CLOSED: "the deal closed before the message went",
  REPLACED: "another approved message of the same kind already asks for it",
  NOTHING_ASKED: "the link no longer asks for anything this message names",
  FN003: "the message needs a person's approval before it goes",
  CARD_NUMBER: "the message holds a card or Social Security number",
  REG_Z_TERM: "a marketing message cannot name payment terms",
  REVENUE_PROMISE: "the message promises results",
  TEXT_TOO_LONG: "the text is longer than 1,600 characters",
  PURPOSE_MISSING: "the message is not marked marketing or transactional",
  CONNECTION_MISSING: "nothing is connected to send this",
  CONNECTION_INVALID: "the connection needs to be renewed",
  TWILIO_21610: "they unsubscribed from texts",
  // the client's own texting account (Task 27): the words name no provider (the run log is read by staff in client terms)
  TWILIO_21211: "the phone number is not a valid number",
  TWILIO_21614: "the phone number cannot get texts (it may be a landline)",
  TWILIO_21608: "the texting account can text only verified numbers until its business profile is approved",
  TWILIO_ACCOUNT_INACTIVE: "the texting account was stopped: fix it there, then press Check again on the Connections page",
  TWILIO_HTTP_401: "the texting account did not accept the saved token",
  TWILIO_20003: "the texting account did not accept the saved token",
  TWILIO_20005: "the texting account is not active",
  TWILIO_30002: "the texting account was suspended",
  TWILIO_NOT_CONNECTED: "texting is not connected for this client",
  TWILIO_ANSWER_INVALID: "the texting service's answer could not be read",
  TWILIO_21704: "no number texts from here yet: move or add one on the Phone numbers page", // F2-O: a shared service with none moved
  // texting through the client's own GoHighLevel account (Task 70)
  GHL_DND: "they are on do-not-disturb in GoHighLevel",
  GHL_TEXTING_OFF: "GoHighLevel texting is off for this client",
  GHL_A2P_UNREGISTERED: "GoHighLevel refused the text: check that this account's approved texting campaign is there and the sending number shows A2P Verified",
  GHL_HTTP_401: "GoHighLevel did not accept the saved key for texting",
  GHL_HTTP_403: "GoHighLevel did not accept the saved key for texting",
  GHL_HTTP_429: "GoHighLevel asked to slow down",
  GHL_UNREACHABLE: "GoHighLevel could not be reached, so it tries again",
  GHL_TIMEOUT: "no answer in time, so the text may have gone and is not sent again",
  GHL_ANSWER_INVALID: "GoHighLevel's answer could not be read",
  // records (Tasks 7, 9) and the database refusing a change (EF6)
  FIELD_UNKNOWN: "that field does not exist for this client",
  FIELD_INVALID: "the value does not fit the field",
  TIER2_LOCKED: "the Tier 2 checklist opens after enough verified tradelines",
  TIMEZONE_INVALID: "the client's time zone is not valid",
  CF001: "the custom field value was longer than 5000 characters", // C576: private.reject_long_custom
  CR020: "the text held a sensitive number",
  CR021: "these funding figures are locked",
  CR024: "funding deals are closed with Mark funded",
  CR033: "these funding figures are locked",
  EN001: "that person does not work on this client",
  // the signing functions' refusals (Task 84a; Task 85b's "Send for signature" step can meet them)
  SG001: "the contact has no email address",
  SG002: "the document is not a contract saved for this client",
  SG003: "the signer has not agreed to sign electronically",
  SG005: "the document can no longer be signed",
  SG006: "the document was not confirmed as one that can be signed electronically",
  // several signers in order (Task 85a)
  SG008: "a required field of the document is empty", // Task 85b
  SG009: "it is not this signer's turn yet",
  SG011: "a team member signs from their own email link",
  SG010: "each signer of the template needs a signature field",
  SG012: "the team member no longer works on this client",
  // Task 85b: "Send a document to sign"
  SIGNER_NOT_MEMBER: "a team member who signs the template no longer works on this client",
  TEMPLATE_GONE: "the template was archived or no longer exists",
  // ES-2a fix round 2 (N3): a template saved before today's box floors or option checks makes no new request
  TEMPLATE_RESAVE: "a box or an option of the template would not print: open the template and save it again",
  // fix round 1 (M3)
  SIGNING_ALREADY_SENT: "this step had already sent the document, so it was not sent again",
  SIGNER_TWICE: "the same person is a signer of the template twice",
  DEAL_NOT_CONTACTS: "the run's deal is not its contact's",
  SIGNER_INVALID: "a signer of the template has no valid name or email address",
  // Task 87: hand-off and bulk send
  SG014: "a partner's own document cannot be handed to someone else",
  SG015: "this person is already on the document",
  SG016: "this place was handed on too many times",
  SG017: "at most 500 contacts go in one send",
  SG018: "no contact matches",
  SG019: "the contact is not one of the template's signers",
  // Task ES-2b: two of a signing group signed at the same moment (the sign step signs again on its own); a template saved in another tab since
  SG021: "another signer of the same group signed at the same moment",
  SG022: "the template was saved somewhere else since it was opened",
  DUPLICATE: "they already have this document open",
  DEMO: "a demo client sends nothing",
  BLOCKED: "the sending rules stopped it",
  HELD: "the sending rules held it for now",
  // a signing email whose outcome was lost (Task 84a review I4): it may have gone, so it is never sent again
  OUTCOME_UNKNOWN: "it is not known whether the email went, so it is not sent again",
  // a signing reminder whose fresh link could not be made (Task 84b): nothing went
  LINK_FAILED: "the link could not be made, so nothing was sent",
  // an owner step's turns (Task 68): engine_effect's EN002, which the executor records as NO_ASSIGNEE
  NO_ASSIGNEE: "nobody in the step can take this record",
  EN002: "nobody in the step can take this record",
  // other workflows and calculations (Task 76): engine_effect's EN003 is recorded as TARGET_NOT_STARTABLE
  TARGET_NOT_STARTABLE: "the other workflow is off or cannot be started by hand",
  EN003: "the other workflow is off or cannot be started by hand",
  TARGET_GONE: "the other workflow no longer exists", // Task 92-10b (C105): gone, or never this client's
  TARGET_DELETED: "the other workflow is in Deleted",
  CALC_DIVIDE_BY_ZERO: "a calculation divided by zero",
  CALC_TYPE: "the calculation does not fit the field's type",
  CALC_EMPTY: "a field it calculates with is empty",
  CALC_AMOUNT_TYPE: "the field the amount comes from is not the right kind for this calculation",
  "23503": "a record it needs does not exist",
  "23514": "the record does not allow this change",
  // starting and the loop guards (Tasks 4, 6, 7)
  SELF_TRIGGER: "the workflow started itself again",
  LOOP_NODE_VISITS: "the run reached 500 steps",
  RUNS_PER_DAY: "10 runs for this contact in 24 hours",
  REENTRY_NEVER: "they already went through it, and it runs once per contact",
  REENTRY_LIVE: "they are still in it",
  WORKFLOW_OFF: "the workflow is off",
  // waiting and ending (Tasks 4, 7, 9)
  REPLIED: "they replied",
  GOAL: "it reached its goal",
  REMOVED: "a person removed it",
  REMOVED_BY_WORKFLOW: "another workflow removed it",
  REMOVED_BY_STEP: "a step removed it from this workflow",
  WORKFLOW_DELETED: "the workflow was deleted", // Task 78 (EN78)
  CLIENT_DELETED: "the client was deleted", // a run paused and an event set aside by Delete client (EN102); a person resumes the run
  WAIT_PASSED: "the date had already passed",
  VISIT_STARTS_FIRST: "the visit starts before texts may go", // a visit's text that quiet hours would hold past its start (Task 30, EN146)
  // Task C200 fix round 1 (M2, EN422): every line was the sentence of a link it cannot give (a closed change link, no payment link)
  NOTHING_LEFT: "nothing is left to send once the sentences with links it cannot give are left out",
  WAIT_MAX: "the wait would be longer than its limit",
  WAIT_TIMEOUT: "the time to wait ran out",
  CONDITION_WAIT: "waiting until its conditions are met",
  SEND_WINDOW: "outside this workflow's sending hours", // Task 81
  INVALID_DEFINITION: "this version of the workflow cannot be read",
  NOT_BUILT: "this kind of step is not available yet",
  INTERRUPTED: "the step was cut off before its outcome was known",
  STALE: "another try had already taken the run",
  TRANSIENT: "a short outage",
  RATE_LIMIT: "the provider asked to slow down",
  UNEXPECTED: "something unexpected went wrong",
  FAILED: "the step failed",
  TEST_STOPPED: "the workflow kept looping, so the test stopped",
  // webhooks in and out (Tasks 11, 12)
  WEBHOOK_URL_REFUSED: "the webhook address is not allowed",
  WEBHOOK_ADDRESS_REFUSED: "the webhook address points to a private network",
  WEBHOOK_TIMEOUT: "no answer from the webhook in time",
  WEBHOOK_NETWORK: "the webhook could not be reached",
  WEBHOOK_UNREACHABLE: "the webhook could not be reached",
  WEBHOOK_REQUEST_INVALID: "the webhook request could not be made",
  WEBHOOK_FIELD_NOT_ALLOWED: "this client's invoice amounts cannot be sent to another tool",
  WEBHOOK_ENDPOINT_MISSING: "the webhook it sends to no longer exists",
  WEBHOOK_ENDPOINT_OFF: "the webhook it sends to is off",
  WEBHOOK_SECRET_MISSING: "the webhook's signing key is missing",
  WEBHOOK_HTTP_401: "the receiving tool refused the webhook: it was not signed in",
  WEBHOOK_HTTP_403: "the receiving tool refused the webhook",
  MAPPING_INVALID: "the webhook's field mapping cannot be read",
  // the Google connection (Task 20): what a step's access token, a poll or the connect flow can meet
  GOOGLE_AUTH_REVOKED: "Google stopped the connection, so it must be connected again",
  GOOGLE_NOT_CONNECTED: "Google is not connected for this client",
  GOOGLE_NOT_SET_UP: "Google is not set up in this app yet",
  GOOGLE_CLIENT_INVALID: "Google refused this app's sign-in settings",
  GOOGLE_ANSWER_INVALID: "Google's answer could not be read",
  GOOGLE_NO_REFRESH_TOKEN: "Google did not give lasting access, so it must be connected again",
  GOOGLE_CODE_INVALID: "Google's sign-in answer had expired",
  GOOGLE_ADMIN_BLOCKED: "the client's Google Workspace admin blocked this app",
  EN004: "a demo client never connects to an outside account",
  // email through Gmail and the public links (Task 21). Google's limits as Google states them (task-21-verify.md rows 8-9).
  GMAIL_SCOPE_MISSING: "Google was connected without permission to send email: connect Google again and allow sending email",
  GOOGLE_EMAIL_MISSING: "the connected Google account's address is not known: connect Google again",
  GMAIL_RATE_LIMIT: "Gmail asked to slow down",
  GMAIL_DAILY_LIMIT:
    "the Gmail account reached its daily sending limit (Google allows 500 emails a day from a personal Gmail account and 2,000 a day per Google Workspace user, shared with the person's own email), so it waits for the next day",
  GMAIL_DOMAIN_POLICY: "the client's Google Workspace admin turned off Gmail for apps",
  GMAIL_BAD_RECIPIENT: "Gmail refused the email address as invalid",
  // Task R6d-1: a bounce the outreach poll read, recorded on the email it answers (it stays sent)
  GMAIL_BOUNCED: "the email bounced: the receiving server says the address does not exist, so it is never emailed again",
  GMAIL_BOUNCED_SOFT: "the email bounced for now: the receiving server could not take it yet; nothing is blocked",
  // R6d-1 fix round 1 (EN468 Y3): a 5.7.x policy, reputation or authentication rejection of our mail, never of the address
  GMAIL_REJECTED: "the receiving server refused our email (a policy or reputation block); it counts against the mailbox, and the address is not blocked",
  GMAIL_HTTP_403: "Gmail refused the email: the Google account does not allow it",
  GMAIL_BAD_MESSAGE: "the email could not be made: check its subject and the contact's email address",
  MESSAGE_TOO_LARGE: "the email is larger than 1 MB, the most this app sends",
  // email through the client's own Resend account (Task 58); its limits as Resend states them (task-58-verify.md rows 40-43)
  RESEND_NOT_CONNECTED: "Resend is not connected with a verified domain for this client: connect it on the Connections page",
  RESEND_SEND_ONLY_KEY: "the saved Resend key can only send: connect Resend again with a Full access key",
  RESEND_KEY_OFF: "Resend turned the saved key off: connect Resend again with a new Full access key",
  RESEND_DOMAIN_NOT_VERIFIED: "Resend says the sending domain is not verified: press Check again on the Connections page",
  RESEND_RATE_LIMIT: "Resend asked to slow down",
  RESEND_DAILY_QUOTA: "Resend's daily sending limit for this account is reached (100 emails a day on Resend's free plan), so it waits for the next day",
  RESEND_MONTHLY_QUOTA: "Resend's monthly sending limit for this account is reached, so it waits for the next month or a larger Resend plan",
  RESEND_IN_FLIGHT: "Resend was still sending the first try of this email",
  RESEND_KEY_REUSED: "an earlier try of this email may have gone out, so it is not sent again",
  IDEMPOTENCY_KEY_EXPIRED: "an earlier try of this email may have gone out more than a day ago, so it is not sent again",
  SENDER_CHANGED: "the email may already have gone out through the earlier sender, so it is not sent again through the new one",
  RESEND_BAD_MESSAGE: "the email could not be made: check its subject, the from name and the contact's email address",
  RESEND_ANSWER_INVALID: "Resend's answer could not be read",
  RESEND_BOUNCED: "the email bounced: the address does not take mail",
  RESEND_BOUNCED_SOFT: "the email bounced for now (for example a full mailbox)",
  RESEND_FAILED: "Resend could not send the email",
  RESEND_SUPPRESSED: "Resend has this address on its own block list",
  RESEND_COMPLAINED: "the contact marked the email as spam, so marketing email to them stopped",
  EMAIL_BOUNCED: "email to this address bounced before, so it is not emailed again until the address changes",
  // the monthly results email (Task 91): why one was not sent to an owner
  NO_SENDER: "no email account was set to send the agency's mail",
  NO_ADDRESS: "this person has no email address",
  NOT_OWNER: "this person is no longer an owner of the agency",
  UNSUBSCRIBED: "this person turned the email off",
  CLIENT_CLOSED: "the client is deleted or not active",
  // appointments and Google Calendar (Task 22)
  NO_APPOINTMENT: "there is no upcoming appointment to work from",
  APPOINTMENT_CLOSED: "the appointment was cancelled or is already over",
  ALREADY_IN_CALENDAR: "the appointment came from the calendar, so it is there already",
  BOOKINGS_IN_CALENDAR: "bookings made here go to Google Calendar already, so a second event was not added", // Task R5b-4 fix round 1
  // payments (Task 24)
  CREDIT_REPAIR_CHARGE_ONLY: "credit repair billing is not available yet",
  NO_PAY_LINKS: "the client's payment provider does not make payment links (Manual records cash and checks only)",
  NO_PAYMENT_PROVIDER: "the client's default payment provider is not connected",
  NO_AMOUNT: "there is no amount to ask for: the deal has no value or there is no open invoice",
  DEPOSIT_NOT_NEEDED: "the deal already has money in or an invoice from its accepted estimate, so no deposit was asked for and the workflow ended", // Task 35 review I-1, Task 36
  NO_INVOICE: "there is no open invoice to work from",
  // estimates (Task 36)
  NO_ESTIMATE: "there is no draft or open estimate to send",
  INVOICE_IN_PARTS: "this invoice is paid in parts; each part has its own Pay button", // Task 36 re-review N-1
  INVOICE_NOT_SENT: "the invoice made from the estimate is not sent yet",
  ESTIMATE_BY_EMAIL: "an estimate of this client is sent by email, never by text",
  ESTIMATE_PAST_DATE: "the estimate's valid-until day has passed",
  ESTIMATE_NOT_OPENED: "the estimate could not be made ready to send, so nothing was sent", // Task C166 (C164 review m4; review m1)
  ESTIMATE_BEING_SENT: "the estimate was being sent from somewhere else at that moment, so nothing was sent", // Task C166
  INVOICE_CLOSED: "the invoice was paid or closed",
  NO_DUE_DATE: "the invoice has no due date",
  NO_PAYMENT: "the invoice has no payment to refund",
  REFUND_NOT_SUPPORTED: "the payment's provider does not refund from a workflow",
  REFUND_IN_STRIPE: "the payment was recorded while Stripe could not be reached, so it has no Stripe payment to refund here; refund it in Stripe",
  // AIO-1 fix round 1 (security L2): Stripe answers the same refund the same way for 24 hours
  REFUND_REFUSED: "Stripe refused this refund, and trying again within a day gets the same answer; check the payment in Stripe and refund it there by hand if it is still owed",
  // subscriptions (Task 37)
  NO_SUBSCRIPTION: "there is no subscription to work from",
  NO_OTHER_SUBSCRIPTION: "the contact has no other running subscription at that provider",
  ALREADY_CANCELLED: "the subscription was already cancelled, or already ends at the end of its period",
  CANCEL_NOT_SUPPORTED: "the subscription's provider does not cancel from a workflow",
  CANCEL_IN_PROGRESS: "a cancel of this subscription is being sent right now",
  ALREADY_PAID: "the invoice is already paid",
  RETRY_NOT_SUPPORTED: "the invoice's provider cannot charge the saved card again",
  PAYMENT_DECLINED: "the card was declined again",
  CARD_UNUSABLE: "the card can't be used any more (the bank refused it for good), so it was not tried again; the customer needs to pay with another card", // Task 101
  PLAN_UNCLEAR: "it is not clear which older plan this one replaces (another product, or more than one), so none was ended; choose which one to end", // Task 101
  STRIPE_UNKNOWN_STATUS: "Stripe gave the subscription a status this app does not know yet",
  PROVIDER_RETRYING: "the payment provider will try this payment again itself, so the card was not charged twice", // EN230
  CANCEL_OUT_OF_DATE: "the subscription changed at the payment provider since; the next run sees it as it is now",
  // the daily summary (Task 23)
  DIGEST_EMPTY: "there was nothing to report for the day",
  NO_EMAIL_SENDER: "no email is connected for this client",
  // "Notify the team" to the assigned person (Task 82)
  ASSIGNED_NONE: "nobody is assigned, so owners and admins were told",
  CALENDAR_SCOPE_MISSING: "Google was connected without permission to add calendar events: connect Google again and allow it",
  CALENDAR_HTTP_401: "Google Calendar refused the connection: connect Google again and allow adding calendar events",
  CALENDAR_HTTP_403: "Google Calendar refused the event: the Google account does not allow it",
  CALENDAR_RATE_LIMIT: "Google Calendar asked to slow down",
  CALENDAR_QUOTA_EXCEEDED: "the Google account reached Google Calendar's usage limit",
  CALENDAR_SYNC_RESET: "Google Calendar asked for a fresh full read of the calendar",
  CALENDAR_EXISTS: "the calendar event was already there",
  CALENDAR_ANSWER_INVALID: "Google Calendar's answer could not be read",
  CALENDAR_NETWORK: "it is not known whether Google Calendar added the event, so it is not added again",
  CALENDAR_TIMEOUT: "Google Calendar did not answer in time",
  // Google busy times (Task R5b-1): the poll's part, as its connection's last error
  BUSY_SCOPE_MISSING: "Google was connected without permission to see busy times: connect Google again and allow it",
  BUSY_ANSWER_INVALID: "Google Calendar's busy times could not be read",
  // Bookings added to Google Calendar (Task R5b-4): why a booking was not, as the appointment shows it
  CALENDAR_WRITE_403: "Google Calendar refused the booking: connect Google again and allow adding calendar events",
  NO_GOOGLE: "Google is not connected",
  NO_SCOPE: "Google was connected without permission to add calendar events", // DEMO (a demo agency's client) has its words above
  // Task R5c-3: a person's own Google Calendar, and Meet links (D22)
  PERSON_GOOGLE_NOT_CONNECTED: "the person's own Google Calendar is not connected now: they connect it again in Settings, My calendar",
  MEET_PENDING: "Google was still making the booking's Google Meet link, so it is read again",
  MEET_LINK_PENDING: "waiting a moment for the booking's Google Meet link, so the message carries it",
  // Google Business Profile reviews (Task 31)
  REVIEW_CONSENT: "the client's owner has not let workflows post review replies (Reviews page), so nothing was posted",
  NO_REVIEW: "there is no review to reply to: the run did not start from one, or it is no longer kept",
  // the approval step (Task 32)
  APPROVAL_WAIT: "waiting for an approval",
  // AIO-1 Part B (B1): Needs changes and Escalate
  APPROVAL_SENT_BACK: "a person sent the draft back for changes",
  APPROVAL_REDRAFTED: "the draft was written again with the note, and waits for an approval",
  APPROVAL_ESCALATED: "the approval was escalated to an owner",
  NO_DRAFT_STEP: "no draft step in this workflow writes this draft",
  REJECTED: "the message was rejected, so nothing was sent",
  APPROVAL_TIMEOUT: "nobody approved the message in time, so nothing was sent",
  DRAFT_NOT_APPROVED: "the draft was not approved, so it was not sent",
  // enrollment_approve's refusals (a person's decision, never a run's; CODE_MESSAGES has the sentences the Approvals page shows)
  AP001: "the message is no longer waiting for approval",
  AP002: "only the person the step names can decide it",
  AP003: "only the drafts the step reviews can be edited",
  AP004: "an edit must be 1 to 1,600 characters",
  AP005: "a note must be 1 to 500 characters",
  AP006: "the step reviews no draft to write again",
  AP007: "the message is already with an owner",
  AP008: "a draft the step reviews is missing or blank",
  REVIEW_GONE: "the review is no longer kept (reviews are kept 30 days), so nothing was posted", // Task 31b: a run for a purged review
  ALREADY_REPLIED: "the review already has a reply",
  REPLY_INVALID: "the reply is empty or longer than Google takes",
  GBP_WAITING_APPROVAL: "Google has not approved this app's Business Profile access yet",
  GBP_FORBIDDEN: "Google refused: the connected Google account does not manage this location",
  GBP_NOT_FOUND: "Google no longer has this review or location",
  GBP_SCOPE_MISSING: "Google was connected without permission to manage the Business Profile: connect Business Profile again",
  GBP_HTTP_401: "Google refused the Business Profile connection: connect Business Profile again",
  GBP_HTTP_429: "Google asked to slow down",
  GBP_REPLY_UNKNOWN: "it is not known whether Google posted the reply, so it is not posted again",
  GBP_ANSWER_INVALID: "Google's answer could not be read",
  GBP_TIMEOUT: "Google did not answer in time",
  GBP_NETWORK: "it is not known whether Google got the request",
  GBP_UNREACHABLE: "Google could not be reached",
  LINK_SECRET_MISSING: "the app's key for signing links is not set up yet",
  APP_URL_MISSING: "the app's web address is not set up yet",
  LINK_EXPIRED: "the customer's link has expired (30 days after it was paid or closed); an owner or admin can make a new link", // SEC-1 fix round 1 (I1)
  APP_URL_NOT_HTTPS: "the app's web address does not start with https, so a payment link cannot be made",
  BAD_SIGNATURE: "the webhook's signature did not match",
  MISSING_HEADERS: "the webhook came without its signature",
  // Trifecta's own Stripe account (Task 25): the agency's dunning step and the proposal's setup-fee link
  STRIPE_NETWORK: "Stripe could not be reached",
  STRIPE_NOT_SET_UP: "card payments through the platform's Stripe account are not set up yet",
  // Task 89: a test-only base-URL override set in production; the connector refuses rather than call a mock
  TEST_OVERRIDE_IN_PRODUCTION: "a test-only setting is on in production, so this provider was not called; whoever runs the app must remove it",
  STRIPE_NO_INVOICE: "this run has no failed Stripe invoice to send (it must start from Agency subscription payment failed)",
  STRIPE_AGENCY_ONLY: "the invoice is not one this contact pays: this step works only in the agency's own client, for a client's billing contact",
  STRIPE_NO_PAY_LINK: "Stripe has no pay page for this invoice",
  STRIPE_KEY_IN_USE: "Stripe was still working on an earlier try, so it tries again",
  STRIPE_LOCKED: "Stripe was busy with this record, so it tries again",
  // Task 26: the client's own Stripe account
  STRIPE_DEAUTHORIZED: "Stripe access was removed in the client's Stripe account; it waits for Stripe to be connected again",
  STRIPE_DISCONNECTING: "Stripe is being disconnected for this client",
  STRIPE_ANSWER_INVALID: "Stripe's answer could not be read",
  // Task 41: the client's own Authorize.net account
  ANET_OUTCOME_UNKNOWN: "it is not known whether Authorize.net made this refund, so it is not sent again; check the payment in Authorize.net and refund it there by hand if it is still owed",
  ANET_PARTIAL_BEFORE_SETTLEMENT: "Authorize.net can only cancel the whole payment before it settles; refund part of it after it settles (usually the next day)",
  ANET_NOT_REFUNDABLE: "Authorize.net cannot refund this payment as it is now",
  ANET_E00007: "Authorize.net no longer accepts the saved keys; it waits for Authorize.net to be connected again",
  ANET_E00011: "Authorize.net refused to show the transactions; turn on Transaction Details in its settings, then connect again",
  // publish checks (Task 2), should a version that breaks one ever run
  INVALID_STRUCTURE: "the workflow's steps cannot be read",
  INVALID_PARAMS: "a step's settings are not filled in right",
  UNKNOWN_KIND: "a step is not available",
  UNKNOWN_EVENT: "it waits for something that cannot happen",
  GOTO_TARGET: "it goes back to a step that does not exist",
  SUBJECT_MISMATCH: "its triggers work on different kinds of records",
  DUPLICATE_ID: "two steps share one name",
  TOO_MANY_STEPS: "it has more than 100 steps",
  TOO_MANY_GOALS: "it has more than 5 goals",
  TOO_DEEP: "its steps sit too many levels deep",
  ONE_SCHEDULE: "it has more than one schedule",
  UNREACHABLE: "some steps can never run",
  WAIT_TOO_LONG: "a wait is longer than its limit",
  SEND_NEEDS_CONTACT: "a message needs a contact to send to",
  CALL_TRIGGER_SMS: "after a call, only the missed-call reply can text",
  AI_NEEDS_APPROVAL: "a draft must be approved before it is sent",
  // the AI steps (Task 33)
  AI_PACK_EXCLUDED: "AI steps are off for funding and credit clients",
  AI_OFF: "AI is off for this client (an owner or admin turned it off in Settings, AI)", // AIO-1 B3
  // AIO-1 fix round 1, item 12: one job off, by its name (jobOffCode: a door's refusal and aiBlocked's early answer)
  ...Object.fromEntries((Object.keys(AI_JOBS) as AiJob[]).map((job) => [jobOffCode(job), `the AI job "${AI_JOBS[job].name}" is off for this client (an owner or admin can turn it back on in Settings, AI)`])),
  AI001: "the assistant is switched off for this client (an owner or admin turned it off in Settings)", // AIO-1 B3: ai_run_begin's code (a run keeps AI_OFF)
  AI002: "the assistant's job this step needs is switched off for this client (an owner or admin can turn it back on in Settings)", // item 12: a run keeps its job's own code
  // AIO-1 Part B (B2, C610): the standing rules' and Send later's refusals (a person's, never a run's)
  AI003: "the client keeps at most 30 standing rules",
  AI004: "the standing rule was not found",
  AI005: "a standing rule must be one line of 1 to 200 characters",
  CV010: "the message holds an amount the person cannot see",
  AI_ADDON_NEEDED: "this client has no AI on its plan and no AI add-on",
  AI_HEALTHCARE_EXCLUDED: "AI steps are off for healthcare clients",
  AI_CAP_REACHED: "this month's AI spending cap is reached (Sending rules)",
  AI_REPLIES_USED_UP: "this month's written replies are used up", // EN217: the plan's ai_messages
  AI_NOT_CONFIGURED: "AI not configured",
  AI_REFUSED: "the AI declined to write this",
  AI_AMOUNT: "the AI wrote an amount of money, so the draft was not kept (amounts come from fields)",
  AI_BAD_OUTPUT: "the AI's answer could not be used (cut short, too long or not in the form asked for)",
  AI_NO_ANSWER: "the AI did not answer",
  AI_NO_INPUT: "there was nothing for the AI to read",
  // prospecting emails (Task R6b-2: ai_draft in outreach mode; outreach_draft_approve's refusals are a person's, CODE_MESSAGES words them)
  OUTREACH_NO_LEAD: "this contact has no lead in a prospecting run that uses this workflow",
  OUTREACH_NOT_APPROVED: "the lead's first email is not approved with both checks passed, so nothing was sent",
  OUTREACH_NO_TIME: "there was no time left to write the email again, so it tries again in a minute",
  OUTREACH_STEP_GONE: "the step this email was written for is no longer in the workflow",
  OUTREACH_NO_DRAFT: "both tries to write this email failed, so there is nothing to approve; write it by hand on the Prospecting page",
  STRUCTURE: "the email does not fit its structure",
  OB010: "the email was not exactly the text that passed both checks, or had no sending mailbox or footer", // Task R6c-1: message_begin
  OB020: "the sending name has a word prospecting email never uses (Settings, Data sources)",
  OB024: "the email has not passed both checks",
  OB025: "a prospecting email is approved on the Prospecting page, where both checks show",
  // Task R6c-3: the gate's outreach branch (spec "The one gate"), the send and Send by hand
  OUTREACH_STOPPED: "Stop all prospecting email is on (Settings, Sending)",
  OUTREACH_BLOCKED: "this address or its domain asked not to get prospecting email, so it is never emailed again",
  OB015: "prospecting email is off, or the lead's mailbox is not connected or cannot be read, or its mail could not be read for 30 minutes (Settings, Sending)", // EN472 W3
  OB011: "the lead's mailbox is paused (Settings, Sending)",
  WAITING_FOR_SEND: "this run sends by hand: it waits for a person to press Send",
  OUTREACH_WINDOW: "prospecting email goes Monday to Friday, 9 a.m. to 5 p.m. where the business is",
  OUTREACH_CAP: "the mailbox, its domain or the account reached today's cap (25, 50, 100)",
  OUTREACH_RECIPIENTS: "a prospecting email goes to one person, with no copies",
  OUTREACH_DUPLICATE: "the mailbox sent the same words today",
  OB029: "the email was written for another sender than the mailbox it goes from; write it again for this mailbox",
  OUTREACH_FOOTER: "the footer did not match the sender, the postal address, the site or this email's own unsubscribe link (Settings, Sending)",
  OUTREACH_RE_FIRST: "a first email never starts its subject with Re: or Fwd:",
  OUTREACH_EMAIL_ONLY: "a prospecting run sends email only, never a text",
  OB030: "the email is sent once a person approved it",
  OB031: "runs that send prospecting email move only onto a version with a prospecting email step",
  MAILBOX_PAUSED: "the lead's mailbox is paused (Settings, Sending)",
  // Task R6c-4 (spec "Deliverability plan"; carry C226): a held step ends after 5 business days; a paused mailbox's leads move
  HELD_TOO_LONG: "the email was held more than 5 business days, so this lead's sequence ended",
  MAILBOX_MOVED: "a person moved the lead to another mailbox, so its next email is written again from that mailbox",
  OB040: "a seed test records where the email landed in each of the 8 seed inboxes",
  OB041: "a seed test is for a connected outreach mailbox, sent in the last 14 days",
  OB042: "Google's spam rate is entered for a week that has ended, within the last 8 weeks",
  OB043: "leads move only to a healthy mailbox on the same domain with room today",
  OB044: "only the waiting leads of a paused or unreadable mailbox move",
  OB045: "only a paused mailbox is resumed",
  OB049: "its address source is stopped: its first email waits until an owner or admin lifts the stop on Sending today",
  OB050: "only one of the account's prospecting replies takes a label", // Task R6d-1
  // Task R6d-1 fix round 1 (EN468 Y6); fix round 2 (EN470 Z1, Z5)
  OB051: "only a stop the stop words read is lifted here, and only while nothing else asks to block the address: its unsubscribe link, another reply, Do not contact, a bounce or an erasure",
  OB052: "the lead's mailbox is reading the mail it missed first (Settings, Sending)",
  // Task R6d-2 (carries C227, C236; R6d-1 concern 5 and not built 3): the answer's path, a fact no longer current, a person's own email to a
  // prospect, the date a reply asked us to wait until
  OUTREACH_ANSWER: "an answer goes only to a reply from this prospect, from the mailbox that got it, in its thread, with a one-time link of the run's calendar",
  OB033: "the email quotes a fact more than 30 days old or no longer open, so it waits for a fresh check",
  OB053: "a prospect who booked no call is answered from Prospecting, Replies (one who booked and then cancelled cannot be written to yet)",
  OB055: "an answer goes only to a reply that is interested, wants a time or has a question, or to a not-now reply from the day it gave",
  OB054: "their reply asked us to wait, so the follow-up waits until the day after the date they gave",
  // Task R6f-1 (carry C248): an answer only to the address that wrote
  OB059: "an answer goes only to the address the reply came from, and the contact's email is not that address now",
  // Task R6f-1 fix round (Ruling EN491): a later send that waited too long (M2), a newer reply (M5), someone else at the business (M4)
  OB060: "the answer waited too long to go by itself (3 business days), so a person presses Send again",
  OB061: "they wrote again since, so their newest reply is the one answered",
  OB062: "someone else at the business wrote this reply; add them as a contact to answer them",
  // Task R6e-1 (carry C233; weekly grading): a person's choice or decision, never a run's reason; said for completeness
  OB056: "only a failed gate 2 that waits for an owner's choice takes one",
  OB057: "no offer phrase went in the round's first emails, so there is no offer to change",
  OB058: "a weekly suggestion is used or ignored once",
  // Task R6e-1 fix round (EN488 I1): the Rules check's code on a first email held for a new draft after gate 2's new offer
  PHRASE_UNAVAILABLE: "the email uses a library phrase this lead or run cannot take, so it waits for a new draft",
  OB046: "gate 1 stopped the mailbox's domain, or an owner retired it: an owner decides on Sending today",
  OB047: "only a stopped address source is lifted",
  OB048: "only a domain gate 1 stopped, and not retired, is kept or retired",
  APPROVAL_TIMEOUT_SENDS: "a timed-out approval never sends",
  APPROVAL_TIMEOUT_JOINS: "a timed-out approval's steps go back to earlier steps",
  APPROVAL_DRAFT_MISSING: "an approval step can be reached without a draft it reviews", // AIO-1 Part B fix round 1 (publish check)
  UNKNOWN_FIELD: "a condition uses a field that does not exist",
  UNKNOWN_TRIGGER: "a condition names a trigger the workflow no longer has",
  CONDITION_EMPTY: "a condition has no value",
  SPLIT_TOTAL: "a split's paths do not add up to 100%",
  SPLIT_NEEDS_RECORD: "a split needs contacts or deals to share out, and this workflow runs for the whole business",
  STEP_NEEDS_CONTACT: "this step works on a contact, and this workflow runs for the whole business",
  STEP_NEEDS_DEAL: "this step changes a deal's field, and this workflow does not run for deals",
};

// A reason in words, codes the engine builds from parts included: DB_<state> or a bare SQLSTATE (EN43), <PROVIDER>_TIMEOUT,
// <PROVIDER>_NETWORK and <PROVIDER>_HTTP_<status> (connectors/http.ts). Status 0 is "no answer" (carry 4).
/** OB011's words with the pause's reason (spec: "This mailbox is paused: {reason}."). */
export const pausedWords = (reason: string): string => `the lead's mailbox is paused: ${reason.trim().replace(/\.$/, "")}`;

export function reasonText(code: string | null | undefined): string {
  if (!code) return "no reason was given";
  if (Object.hasOwn(REASON_TEXT, code)) return REASON_TEXT[code]!;
  const http = /^[A-Z][A-Z0-9]*_HTTP_(\d{1,3})$/.exec(code);
  if (http) return http[1] === "0" ? "no answer" : `the other side answered with error ${http[1]}`;
  if (/^[A-Z][A-Z0-9]*_TIMEOUT$/.test(code)) return "no answer in time";
  if (/^[A-Z][A-Z0-9]*_NETWORK$/.test(code)) return "the other side could not be reached";
  const state = /^(?:DB_)?([0-9A-Z]{5})$/.exec(code)?.[1];
  if (state) return /^(40|53|57|58)/.test(state) || state === "55P03" ? "the database was busy, so it tries again" : "the database refused this step";
  return "something went wrong";
}

// A reason once the step or run has stopped (failed, paused, or left a person a task): "so it tries again" (a busy database, a provider
// asking to wait) is no longer true there, so it is left out (Task 92-10b, C106; T76 review M5). A hold keeps it: that one does try again.
export const finalText = (code: string | null | undefined): string => reasonText(code).replace(/, so it tries again$/, "");

// The task a failed or blocked step leaves when its on_fail makes one (Task 9; the test run shows the same words). `workflow`: the name of
// the workflow "Add to another workflow" could not start (Task 76), read when the step ran.
export function failureTitle(spec: Pick<ActionSpec, "label">, code: string, detail: Record<string, unknown>, channel: "sms" | "email" | undefined, workflow?: string): string {
  if (code === "NO_ASSIGNEE") return "Nobody to assign: check the people in this step";
  if (code === "TARGET_NOT_STARTABLE") return `Could not add them to ${workflow ?? "the other workflow"}: turn it on and give it a 'Started from a contact' trigger`;
  if (code === "TARGET_GONE") return "Could not add them to the other workflow: it no longer exists. Choose another in this step";
  if (code === "TARGET_DELETED") return `Could not add them to ${workflow ?? "the other workflow"}: it is in Deleted. Restore it, or choose another in this step`;
  let words = code === "NO_CONSENT" ? `no ${channel === "sms" ? "SMS" : "email"} consent` : Object.hasOwn(REASON_TEXT, code) ? finalText(code) : "it could not be done";
  if (typeof detail.key === "string") words += ` (${detail.key})`;
  return channel ? `${channel === "sms" ? "Text" : "Email"} not sent: ${words}. Contact them another way.` : `Step "${spec.label}" did not run: ${words}.`;
}

// ---------------------------------------------------------------- names

/** A length of time in the largest whole unit: "1 day", "2 hours", "90 minutes". (Here, not in the test run, so the builder's bundle does
 *  not carry the test run and the code it reads.) */
export const duration = (minutes: number): string => {
  const [n, unit] = minutes % 1_440 === 0 ? [minutes / 1_440, "day"] : minutes % 60 === 0 ? [minutes / 60, "hour"] : [minutes, "minute"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
};
/** A business-days wait (Task R6b-2): "Wait 3 business days". */
export const businessDaysWords = (days: number): string => `Wait ${days} business day${days === 1 ? "" : "s"}`;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
const paramsOf = (params: unknown): Record<string, unknown> => (typeof params === "object" && params !== null ? (params as Record<string, unknown>) : {});

/** What the builder calls a step: its action's label, or the flow step's name. */
export function stepLabel(node: WorkflowNode): string {
  switch (node.type) {
    case "action":
      return actionSpec(node.kind)?.label ?? "A step that is not available";
    case "wait":
      return "Wait";
    case "if_else":
      return "If / else";
    case "split":
      return "Split the traffic";
    case "go_to":
      return "Go back to an earlier step";
    case "exit":
      return "End the workflow";
    case "approval":
      return "Wait for approval";
  }
}

/** A step by the words its author gave it: an email by its subject, a text by its first words (as written, before any value is filled
 *  in), anything else by its label. */
export function stepName(node: WorkflowNode): string {
  if (node.type === "action") {
    const sends = actionSpec(node.kind)?.sends;
    const params = paramsOf(node.params);
    const text = sends === "email" ? params.subject : sends === "sms" ? params.body : undefined;
    if (typeof text === "string" && text.trim()) return clip(text.trim(), sends === "email" ? 80 : 40);
  }
  return stepLabel(node);
}

/** A trigger in a sentence, in the client's own names when `names` holds them ("No stage change for 14 days in Sales · Quote sent"), never
 *  by its keys; one deleted since reads as one the client does not have (Task 92-10b, C109: it used to read "Deal has not moved: 14,
 *  sales, quote_sent"). */
export function triggerSummary(trigger: WorkflowTrigger, names?: DescribeNames): string {
  return triggerSpec(trigger.kind)?.describe(trigger.params, names) ?? "A trigger that is not available";
}

/** The days of the week by their number in a recurring wait (0 = Sunday). */
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
// "Tuesday", "Tuesday or Thursday", "Monday, Wednesday or Friday"
const either = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} or ${items.at(-1)}` : (items[0] ?? ""));

/** A recurring wait's time in words (Task 74), never computed: "the next Tuesday or Thursday at 9:00 AM (contact's time zone)". The zone
 *  is the workflow's setting (settings.timezone). */
export function recurringWords(w: { weekdays?: number[]; month_days?: number[]; at: string }, zone: "contact" | "business" | undefined): string {
  const sorted = (list: number[]) => [...list].sort((a, b) => a - b);
  const days = w.weekdays ? either(sorted(w.weekdays).map((d) => WEEKDAYS[d] ?? "")) : `${either(sorted(w.month_days ?? []).map(ordinal))} of the month`;
  return `the next ${days} at ${clock(w.at)} (${zone === "business" ? "business's" : "contact's"} time zone)`;
}

// "HH:MM" as "9:00 AM"
function clock(at: string): string {
  const [hour = 0, minute = 0] = at.split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/** A workflow's sending hours (Task 81): "Mon–Fri 9:00 AM–5:00 PM", "Mon, Wed, Fri 8:00 AM–12:00 PM", "Every day 9:00 AM–5:00 PM". The
 *  days read Monday first, as the builder shows them (review M3: "Fri–Sun"); three or more days in a row read as a range. */
export function windowWords(w: { weekdays: number[]; start: string; end: string }): string {
  const place = (d: number) => (d + 6) % 7; // Monday 0 … Sunday 6
  const days = [...new Set(w.weekdays)].sort((a, b) => place(a) - place(b));
  const name = (d: number) => WEEKDAYS[d]?.slice(0, 3) ?? "";
  const runs: number[][] = [];
  for (const d of days) {
    const last = runs.at(-1);
    if (last && place(last.at(-1)!) === place(d) - 1) last.push(d);
    else runs.push([d]);
  }
  const said = days.length === 7 ? "Every day" : runs.flatMap((run) => (run.length >= 3 ? [`${name(run[0]!)}–${name(run.at(-1)!)}`] : run.map(name))).join(", ");
  return `${said} ${clock(w.start)}–${clock(w.end)}`;
}

/** A person who started something and is no longer on the team, or whose account is gone. */
export const FORMER_MEMBER = "a former team member";

/** Why a run started: a test, a bulk add ("Added in bulk by <name> (<list>)", Task 77; `jobLabel` gives a job's list by its id), a person
 *  by hand, or a trigger. A bulk add whose person's account is gone (started_by set null with it) still says it was a person. */
export function startReason(
  run: { trigger_id: string | null; started_by: string | null; test: boolean; job_id?: number | null },
  def: Pick<WorkflowDefinition, "triggers"> | null,
  memberName: (userId: string) => string,
  jobLabel: (jobId: number) => string | undefined = () => undefined,
  names?: DescribeNames,
): string {
  if (run.test) return "Test run";
  if (run.job_id != null) {
    const label = jobLabel(run.job_id);
    return `Added in bulk by ${run.started_by ? memberName(run.started_by) : FORMER_MEMBER}${label ? ` (${label})` : ""}`;
  }
  if (run.started_by) return `Started by hand by ${memberName(run.started_by)}`;
  const trigger = run.trigger_id ? def?.triggers.find((t) => t.id === run.trigger_id) : undefined;
  return trigger ? `Started when: ${triggerSummary(trigger, names)}` : "Started by a trigger";
}

/** Where a bulk add stands (Task 77), in words. EN75: once the workflow is off, or was turned on again after the add was made, none of the
 *  batches still waiting will start (each is skipped as it comes due), and none will once a version without the "Started from a contact"
 *  trigger is live (the matcher starts manual events only for a workflow that has one), so the list says so instead of showing them as
 *  waiting forever. */
export function bulkState(
  job: { created_at: string; cancelled_at: string | null; cancelled_contacts: number },
  pending: number,
  workflow: { enabled: boolean; enabled_at: string | null; trigger_kinds: string[] },
): { state: string; stopped: boolean } {
  if (job.cancelled_at !== null) return { state: `Cancelled: ${formatCount(job.cancelled_contacts)} not added`, stopped: false };
  if (pending === 0) return { state: "Done", stopped: false };
  if (!workflow.enabled || (workflow.enabled_at !== null && Date.parse(workflow.enabled_at) > Date.parse(job.created_at))) {
    return { state: "Stopped: the workflow was turned off", stopped: true };
  }
  if (!workflow.trigger_kinds.includes("manual")) return { state: "Stopped: the workflow no longer starts by hand", stopped: true };
  return { state: "Adding", stopped: false };
}

/** A bulk add's preview in one paragraph (Task 77): "312 contacts. 40 are already in this workflow and will be skipped. 25 have not agreed
 *  to marketing texts: their texts will not be sent." The contacts already in are worded by the workflow's re-entry rule, as the preview
 *  counted them: skipped (after the last run ends: a live run; never: any earlier run) or, for "queue", started again later. Then those the
 *  workflow's start filter will skip. */
export function bulkPreviewSentence(p: { total: number; already_in: number; filtered_out: number; no_marketing_sms: number; no_marketing_email: number; reentry: string }): string {
  if (p.total === 0) return "No contacts match.";
  const n = (count: number, one: string, many: string) => `${formatCount(count)} ${count === 1 ? one : many}`;
  const parts = [`${n(p.total, "contact", "contacts")}.`];
  if (p.total > 10_000) parts.push("Pick 10,000 contacts or fewer.");
  if (p.already_in) {
    const one = p.already_in === 1;
    parts.push(
      p.reentry === "never"
        ? `${formatCount(p.already_in)} ${one ? "has" : "have"} been in this workflow before and will be skipped.`
        : p.reentry === "queue"
          ? `${formatCount(p.already_in)} ${one ? "is" : "are"} already in this workflow; ${one ? "it" : "they"} will start again when ${one ? "its" : "their"} current run ends.`
          : `${formatCount(p.already_in)} ${one ? "is" : "are"} already in this workflow and will be skipped.`,
    );
  }
  // the "Started from a contact" trigger's own filter, read as the matcher reads it (each contact counted once)
  if (p.filtered_out) parts.push(`${n(p.filtered_out, "does", "do")} not match this workflow's start filter and will be skipped.`);
  if (p.no_marketing_sms) parts.push(`${n(p.no_marketing_sms, "has", "have")} not agreed to marketing texts: their texts will not be sent.`);
  if (p.no_marketing_email) parts.push(`${n(p.no_marketing_email, "has", "have")} not agreed to marketing emails: their marketing emails will not be sent.`);
  return parts.join(" ");
}

/** A run's status in words. */
export function runStatus(run: { status: string; error_code: string | null; next_run_at: string | null }, now: number): string {
  switch (run.status) {
    case "active":
      return run.next_run_at !== null && Date.parse(run.next_run_at) > now ? "Waiting" : "Active";
    case "paused":
      // Retry or Skip would pause it again at once (it is at its 500th step): only Remove helps (carry 2)
      if (run.error_code === "LOOP_NODE_VISITS") return "Paused: the run reached 500 steps. Remove it; Retry and Skip would pause it again.";
      return `Paused: ${finalText(run.error_code)}`;
    case "failed":
      return `Failed: ${finalText(run.error_code)}`;
    case "completed":
      return "Completed";
    case "exited":
      if (run.error_code === "REMOVED") return "Removed";
      return run.error_code ? `Ended: ${reasonText(run.error_code)}` : "Ended at an End step";
    default:
      return run.status;
  }
}

// ---------------------------------------------------------------- history lines

export type LogEvent = { kind: string; reason_code: string | null; detail: Record<string, unknown>; node_id: string | null; created_at: string; test: boolean };
export type LogContext = {
  stepLabel(nodeId: string): string;
  zone: string | null; // the zone times are shown in: the contact's, else the client's (the run log passes one); null for Eastern time
  zoneOf?: "contact" | "client"; // whose zone `zone` is (the contact's unless said)
  branchLabel?(nodeId: string, branch: number): string;
  pathLabel?(nodeId: string, pathId: string): string | undefined; // a split's path by its id (EN72); undefined when the path is gone
  workflowName?(id: number): string | undefined; // a workflow of the client by its id (Task 76: the one that removed a run)
};

// Holds the send gate decides: the message goes out at that time. Other holds try again then.
// Task R6c-3: the outreach window, caps and same-day words hold an email that then sends
const SENDS_AT = new Set(["SEND_WINDOW", "QUIET_HOURS", "CLOSED_DAY", "CAP_MARKETING", "CAP_SMS", "CAP_CHASE", "ZONE_NEEDED", "GATE_ERROR", "OUTREACH_WINDOW", "OUTREACH_CAP", "OUTREACH_DUPLICATE", "OB054"]); // Task R6d-2: OB054, the date a reply gave
// Lines the matcher writes on a run that was not started again.
const NOT_STARTED = new Set(["SELF_TRIGGER", "RUNS_PER_DAY", "REENTRY_NEVER", "REENTRY_LIVE"]);
// What happened after a block or a failure (detail.then).
const THEN: Record<string, string> = {
  task: " → task created",
  email: " → email instead",
  stop: " → the run stopped",
  continue: " → went on to the next step",
  path: " → took its own steps",
  none: " → went on",
};
const DAY_MS = 86_400_000;

// "9:00 AM Tue (contact's zone America/Chicago)": the time in the given zone, with the date too when it is more than 6 days after `from`.
// The instant is the same in any zone; the run log names the contact's zone, else the client's. Given no zone at all it shows Eastern
// time (for a contact whose zone is unknown the gate opens at the later of New York's and Los Angeles's hours, which is noon Eastern).
export function atTime(iso: unknown, zone: string | null, from?: string, zoneOf: "contact" | "client" = "contact"): string | null {
  if (typeof iso !== "string" || Number.isNaN(Date.parse(iso))) return null;
  const at = new Date(iso);
  const timeZone = zone ?? "America/New_York";
  let parts: Record<string, string>;
  try {
    parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true })
        .formatToParts(at)
        .map((part) => [part.type, part.value]),
    );
  } catch {
    return at.toISOString(); // a zone the runtime does not know
  }
  const start = from === undefined ? Number.NaN : Date.parse(from);
  const far = !Number.isNaN(start) && at.getTime() - start > 6 * DAY_MS;
  const whose = zoneOf === "client" ? "the client's zone" : "contact's zone";
  return `${parts.hour}:${parts.minute} ${parts.dayPeriod} ${parts.weekday}${far ? `, ${parts.month} ${parts.day}` : ""} (${zone ? `${whose} ${zone}` : "Eastern time"})`;
}

// A webhook endpoint's last delivery, in or out (Connections page, Task 15): "Delivered Oct 9, 9:02 AM (answer 200)", "Failed … (answer
// 503)", and status 0, a delivery that got no answer (Task 12), "Failed … (no answer)". The time is in the client's zone. An incoming
// endpoint can store a status the sender never got (the route's `stored`): a test lead (202), a signed post with nothing to save (422) or
// a failure every retry repeats (500) all answered 200, so those are said in words, never as an answer (Task 92-10b, C78).
export function deliveryWords(at: string | null, status: number | null, zone: string, direction: "in" | "out" = "out"): string {
  if (at === null || status === null) return "No delivery yet";
  const when = new Intl.DateTimeFormat("en-US", { timeZone: zone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));
  if (direction === "in" && status === 202) return `Test lead received ${when}: it started nothing`;
  if (direction === "in" && status === 422) return `Received ${when}, nothing saved: no name, email or phone came through`;
  if (direction === "in" && status === 500) return `Failed ${when}: it could not be saved`;
  if (status >= 200 && status < 300) return `Delivered ${when} (answer ${status})`;
  return `Failed ${when} (${status === 0 ? "no answer" : `answer ${status}`})`;
}

// Why the route refused a post, and what the owner can do (Tasks 45, 47). The answers are the inbound route's.
const REFUSED: Readonly<Record<number, string>> = {
  400: "what was sent was not JSON. Set the body type to JSON.",
  401: "the key did not match. Copy the key again, or make a new one.",
  404: "this address is switched off or gone.",
  413: "it was larger than 256 KB.",
  422: "no name, email or phone came through. Check the names under Data: first_name, last_name, email, phone.",
};

/**
 * A lead source's last post for its Connections card: none yet, a test lead (the route stores 202: saved with the tag test_lead, starting
 * nothing, so the card keeps waiting for a live one; fix round 2, N1), received, or refused with the fix. Words only, never a status code.
 * `testField`: the tool marks a test with a `test` field the owner added, which must come out before the tool goes live.
 */
export function leadSourceStatus(
  at: string | null,
  status: number | null,
  zone: string,
  opts: { testField?: boolean } = {},
): { tone: "wait" | "ok" | "bad"; chip: string; title: string; text: string | null } {
  if (at === null || status === null) return { tone: "wait", chip: "Waiting for a test lead", title: "Waiting for a test lead.", text: null };
  const when = new Intl.DateTimeFormat("en-US", { timeZone: zone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));
  if (status === 202) {
    const takeOut = opts.testField ? " Take “test” out before you turn it on." : "";
    return { tone: "wait", chip: "Test lead received", title: "Test lead received", text: `${when}: saved with the tag test_lead, and it started nothing.${takeOut}` };
  }
  if (status >= 200 && status < 300) return { tone: "ok", chip: "Receiving leads", title: "Lead received", text: `${when}. It was saved.` };
  const why = REFUSED[status] ?? "something went wrong on our side. The tool can send it again.";
  return { tone: "bad", chip: "Last post refused", title: "Last post refused", text: `${when}: ${why}` };
}

const channelOf = (detail: Record<string, unknown>) => (detail.channel === "sms" || detail.channel === "email" ? detail.channel : undefined);
const channelWord = (channel: "sms" | "email") => (channel === "sms" ? "text" : "email");

/** One history line in words. A message line's detail carries `channel` (and `demo` for a demo send), joined in from the message at
 *  render time. */
export function describeEvent(e: LogEvent, ctx: LogContext): string {
  const { detail } = e;
  const name = e.node_id ? ctx.stepLabel(e.node_id) : "";
  const reason = reasonText(e.reason_code);
  const channel = channelOf(detail);
  const then = typeof detail.then === "string" ? (THEN[detail.then] ?? "") : "";
  const key = typeof detail.key === "string" ? ` (${detail.key})` : "";
  switch (e.kind) {
    case "started":
      return "Started";
    case "step_done":
      if (channel) {
        if (detail.demo === true) return "Demo: not sent";
        return e.test ? `Test: would send the ${channelWord(channel)} «${name}». Nothing was sent.` : `Sent: ${channelWord(channel)} «${name}»`;
      }
      if (detail.skipped === "has_owner") return "Skipped: already has an owner"; // an owner step's turns, only for those with no owner yet
      // Task 22 review I2: a booking the calendar brought in; Task 23: a daily summary with nothing to report, or no email to send it with
      if (e.reason_code && DONE_SKIPPED.has(e.reason_code)) return `Skipped: ${reason}`;
      // Task 82: "Notify the team" told the owners and admins because nobody is assigned
      if (e.reason_code === "ASSIGNED_NONE") return `Done: ${name} (${reason})`;
      // Task 28b (EN128): a workflow turned off what the contact set by opting out; the line names it
      if (typeof detail.dnd_removed === "string" && Object.hasOwn(DND_REMOVED, detail.dnd_removed)) return `Done: ${name} (${DND_REMOVED[detail.dnd_removed]})`;
      return e.test ? `Test: would do «${name}». Nothing was changed.` : `Done: ${name}`;
    case "step_failed":
      return `Failed: ${finalText(e.reason_code)}${key}${then}`;
    case "step_unknown": {
      const why = e.reason_code === "INTERRUPTED" ? "the step was cut off before its outcome was known" : "the provider did not answer";
      return channel || detail.message_id !== undefined ? `Not sure it was sent: ${why}. It will not be sent again.` : `Not sure it ran: ${why}. It will not run again.`;
    }
    case "held": {
      const when = typeof detail.zone === "string" ? atTime(detail.until, detail.zone, e.created_at) : atTime(detail.until, ctx.zone, e.created_at, ctx.zoneOf);
      const verb = e.reason_code && SENDS_AT.has(e.reason_code) ? "sends" : "tries again";
      // Task R6c-3 fix round 1 (EN457 M3): a paused mailbox's hold carries the pause's reason (a person's words, masked as every detail is)
      const why = e.reason_code === "OB011" && typeof detail.reason === "string" && detail.reason.trim() ? pausedWords(detail.reason) : reason;
      return `Held: ${why}${when ? `, ${verb} ${when}` : ""}`;
    }
    case "blocked": {
      if (e.reason_code && NOT_STARTED.has(e.reason_code)) return `Not started again: ${reason}`;
      const words = e.reason_code === "NO_CONSENT" && channel ? `no ${channel === "sms" ? "SMS" : "email"} consent` : reason;
      return `Blocked: ${words}${then}`;
    }
    case "branch": {
      if (detail.branch === "else") return "No path matched: took Otherwise";
      const index = typeof detail.branch === "number" ? detail.branch : 0;
      // an A/B split's line says so and names the path by its id, so a path renamed or moved since reads by the name it has now (Task 75, EN72)
      if (detail.split === true && typeof detail.path === "string" && e.node_id && ctx.pathLabel) {
        const name = ctx.pathLabel(e.node_id, detail.path);
        return name === undefined ? "Split: took a path that was removed since" : `Split: took «${name}»`;
      }
      const path = e.node_id && ctx.branchLabel ? `«${ctx.branchLabel(e.node_id, index)}»` : `path ${index + 1}`;
      return detail.split === true ? `Split: took ${path}` : `Took ${path}`;
    }
    case "waiting": {
      const when = atTime(detail.until, ctx.zone, e.created_at, ctx.zoneOf);
      // a condition wait's line keeps the time it gives up
      if (e.reason_code === "CONDITION_WAIT") return when ? `Waiting until its conditions are met, at most until ${when}` : "Waiting until its conditions are met";
      if (e.reason_code === "APPROVAL_WAIT") return when ? `Waiting for an approval, at most until ${when}` : "Waiting for an approval";
      // AIO-1 Part B (B1)
      if (e.reason_code === "APPROVAL_SENT_BACK") return "Sent back for changes";
      if (e.reason_code === "APPROVAL_REDRAFTED") return when ? `Wrote the draft again with the note; waiting for an approval, at most until ${when}` : "Wrote the draft again with the note";
      if (e.reason_code === "APPROVAL_ESCALATED") return "Escalated to an owner";
      return when ? `Waiting until ${when}` : "Waiting";
    }
    case "resumed":
      if (e.reason_code === "WAIT_TIMEOUT") return "The time to wait ran out: went on";
      if (e.reason_code === "APPROVAL_TIMEOUT") return "Nobody approved it in time: nothing was sent";
      if (e.reason_code === "CONDITION_WAIT") return "Its conditions were met: went on";
      return detail.event_id !== undefined ? "What it waited for happened: went on" : "Went on again";
    case "goal":
      return "Reached a goal";
    case "paused":
      return `Paused: ${finalText(e.reason_code)}`;
    case "failed":
      return `Failed: ${finalText(e.reason_code)}`;
    case "completed":
      return "Completed";
    case "exited":
      return e.reason_code ? `Ended: ${reason}` : "Ended at an End step";
    case "retried":
      return "Retried by a person";
    case "skipped":
      if (e.reason_code === "VISIT_STARTS_FIRST" || e.reason_code === "NOTHING_LEFT") return `Skipped: ${reason}`; // this step itself, not the next one
      return e.reason_code ? `Skipped the next step: ${reason}` : "Step skipped by a person";
    case "removed": {
      if (e.reason_code !== "REMOVED_BY_WORKFLOW") return "Removed by a person";
      const by = typeof detail.by_workflow === "number" ? ctx.workflowName?.(detail.by_workflow) : undefined;
      return by ? `Removed by the workflow «${by}»` : "Removed by another workflow";
    }
    case "moved":
      return "Moved to the newest version";
    case "approved":
      return typeof detail.edited === "number" && detail.edited > 0 ? "Approved with edits" : "Approved";
    case "rejected":
      return "Rejected";
    default:
      return "Something happened";
  }
}
