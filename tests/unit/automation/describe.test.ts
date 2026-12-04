import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import type { DescribeNames } from "@/lib/automation/registry";
import {
  atTime, bulkPreviewSentence, reviewSubject, bulkState, deliveryWords, describeEvent, leadSourceStatus, duration, failureTitle, type LogContext, type LogEvent, REASON_TEXT, reasonText, runStatus, startReason, stepLabel, stepName, triggerSummary, windowWords,
} from "@/lib/automation/describe";

const ctx: LogContext = { stepLabel: (id) => (id === "n_mail01" ? "Thanks for your request" : "Call them"), zone: "America/Chicago" };
const event = (e: Partial<LogEvent>): LogEvent => ({ kind: "step_done", reason_code: null, detail: {}, node_id: "n_mail01", created_at: "2026-10-11T15:00:00Z", test: false, ...e });

test("every reason code has a sentence with no codes in it", () => {
  for (const [code, text] of Object.entries(REASON_TEXT)) {
    expect(text, code).not.toMatch(/[A-Z_]{3,}/);
    // plain client words, no tool or AI names; the AI steps' own reasons (Task 33) name AI, as their steps do ("Write a reply with AI")
    expect(text, code).not.toMatch(code.startsWith("AI_") ? /\b(?:Claude|Anthropic|Twilio|Zapier)\b/ : /\b(?:AI|Claude|Anthropic|Twilio|Zapier)\b/);
  }
});

// Every code literal in the engine's source (the automation and connector code, and the engine's migrations) has its words. A literal
// that is not a reason the log can show is listed below with why.
const NOT_REASONS: Record<string, string> = {
  POST: "an HTTP method",
  GET: "an HTTP method",
  PATCH: "an HTTP method (Task R5b-4: a booking's Google event changed)",
  SMS: "the word in a task title (no SMS consent)",
  UTC: "a time zone",
  USD: "a currency code",
  PST: "a time zone abbreviation the zone check refuses",
  UTF8: "an encoding",
  YYYY_MM: "a date pattern for partition names",
  YYYYMMDDHH24: "a date pattern: the hour in the key of the alerts' hourly summary line (Task 82)",
  INSERT: "a trigger operation",
  DELETE: "a trigger operation",
  UPDATE: "a trigger operation (Task 85b's field guard)",
  ECONNREFUSED: "Node's own error name; mapped to <provider>_NETWORK before anything is stored",
  ENOTFOUND: "as above",
  EAI_AGAIN: "as above",
  ENETUNREACH: "as above",
  EHOSTUNREACH: "as above",
  UND_ERR_CONNECT_TIMEOUT: "as above",
  ZN001: "the gate's internal signal, turned into ZONE_NEEDED",
  SENTENCE_EMPTY: "a describe-it refusal: its message is shown as it is, and no run ever logs it",
  SENTENCE_TOO_LONG: "as above",
  DESCRIBE_UNAVAILABLE: "as above",
  SLOT_TAKEN: "appointment_book's and appointment_move's BK001 message (Task R5a-1): the booker is told in words; no run meets it",
  CR007: "a member's refusal, worded by CODE_MESSAGES (agency_set_alert_client, Task 21; client_delete and client_restore refuse anyone but an owner, EN100); no run meets it",
  EN005: "a member's refusal, worded by CODE_MESSAGES (a consent after a link unsubscribe, Task 21); the engine writes no member consent",
  TEMPLATE_REFUSED: "a log code: the template gallery left out a stored template today's checks refuse (Task 80); never shown, never stored",
  // the client trash (ruling EN100), whose migration re-creates the engine's claim functions: refusals and results of deleting a client,
  // never a run's reason
  CR036: "client_delete's typed name does not match; a CODE_MESSAGES code",
  CR032: "the client purge's code for a client it keeps (authorizations); kept_reason holds the words",
  PURGED: "the client purge's code for a client it removed; returned to the cron job, never stored",
  CR037: "a member's refusal from contact_dnd_set (Task 28b, review M2), answered by the card's confirm step; never on a run",
  CR038: "owner_guard's refusal of an owner or a task's new assignee who does not reach the client (Task 86); a member's write only, worded by CODE_MESSAGES; never on a run",
  OPT_OUT_NO_NUMBER: "a log code of the inbound text route (Task 28): an opt-out from a sender with no E.164 number; never stored",
  CONFIRM_TOO_LATE: "a log code of inbound texts (Task 70 review I1): an opt-out read too late for its confirmation; never stored",
  // Task 29: Twilio's own A2P values, stored in a2p_registrations as Twilio gives them; never a run's reason
  SUSPENDED: "Twilio's brand or campaign status (Task 29)",
  APPROVED: "Twilio's brand status (Task 29)",
  VERIFIED: "Twilio's campaign status and a sole proprietor's identity status (Task 29)",
  MIXED: "a Twilio campaign use case (Task 29), a form value",
  CUSTOMER_CARE: "as above",
  ACCOUNT_NOTIFICATION: "as above",
  DELIVERY_NOTIFICATION: "as above",
  MARKETING: "as above",
  EIN: "the A2P form's label for the tax id (Task 29)",
  // Task 83: calls; refusals worded where they are met, never a run's reason
  TWILIO_VOICE_ELSEWHERE: "saveNumberCalls' refusal for a number on a Twilio app or trunk (EN143), worded by VOICE_ELSEWHERE_WORDS",
  TWILIO_VOICEMAIL_TOO_LARGE: "the voicemail route's, worded there; never stored",
  TWILIO_VOICE_BUSY: "voiceToken's, when another request held the calling key's lease too long (Task R4b-2), worded by MY_CALLS_WORDS.browserFailed; never stored",
  P0002: "number_calls_set's refusal of another client's number; saveNumberCalls reads the number first",
  // Task 84c (EN153) re-creates the funding pack's offer_publish without its token: its disclosure gate, a member's refusal; never on a run
  CR023: "offer_publish's refusal of an attached disclosure or a reason given that does not fit the offer, said by publishOffer; never a run's reason",
  CR039: "a fee other than the one the client's fee consent names (Mark funded, the fee line, its invoice), said by the money actions; never a run's reason",
  // Task 84c fix round 1 (EN154) re-creates proposal_send without its token: an owner's refusals, said by sendProposal; never on a run
  PR001: "proposal_send's proposal not found, said by sendProposal; never a run's reason",
  PR002: "proposal_send's missing or past valid-until day, said by sendProposal; never a run's reason",
  // Task 24: the payment settings' and invoices' refusals (CODE_MESSAGES), a provider's name and a voided payment's failure code
  PY001: "Stripe as a funding or credit-repair client's default; a CODE_MESSAGES code, never a run's reason",
  PY002: "an invoice for a credit-repair client; the step refuses first (CREDIT_REPAIR_CHARGE_ONLY), so no run meets it",
  PY003: "connection_disconnect's refusal of a connected Stripe account not yet told (Task 26, M9); disconnectProvider tells Stripe first, never a run's reason",
  STRIPE_LINK_UNKNOWN: "the platform webhook's log code for a paid session no proposal version offered (Task 26, carry 20); never a run's reason",
  SG013: "signing_send_from_template's repeat of one step (EN155 N1); the executor ends the step SIGNING_ALREADY_SENT, never a run's reason",
  NMI: "the provider's name in a timeline line (private.provider_words)",
  VOIDED: "payments.failure_code of a manual payment removed by mistake; never a run's reason",
  // Task 31: Google's own values, read from its answers (an error's status and reason, a reply's moderation state) and an HTTP method
  RESOURCE_EXHAUSTED: "Google's error status for a zero quota or a rate limit (task-31-verify.md row 39); read, never stored",
  SERVICE_DISABLED: "Google's ErrorInfo reason for an API not enabled (row 41); read, never stored",
  PENDING: "Google's reviewReplyState, stored in reviews.reply_state; the Reviews page words it",
  REJECTED: "as above",
  PUT: "the HTTP method of Google's updateReply",
  // Task 89: the names of the test-only base-URL overrides, read through testBase (test-override.ts); never a run's reason
  GOOGLE_BASE_URL: "an environment variable's name",
  RESEND_BASE_URL: "as above",
  STRIPE_BASE_URL: "as above",
  TWILIO_BASE_URL: "as above",
  A2P_SITE_BASE_URL: "as above",
  AUDIT_SITE_BASE_URL: "as above",
  PLACES_BASE_URL: "as above",
  AUTHORIZENET_BASE_URL: "as above",
  CALENDLY_BASE_URL: "as above",
  // Task 48: Calendly's connect and webhook codes, logged or returned to the route; never a run's reason
  CALENDLY_ANSWER_INVALID: "connectCalendly's log code for an answer that does not read",
  MISSING: "verifyCalendly's code for a missing or misshapen signature header (the route answers 401)",
  // Task 48 fix round 1 (I2): the daily check's connection codes; the Calendly card words them (CALENDLY_INVALID_WORDS) and no step waits on Calendly
  CALENDLY_WEBHOOK_DISABLED: "connections.last_error_code from calendlyWebhookPoll; never a run's reason",
  CALENDLY_TOKEN_REVOKED: "as above",
  // Task 92-4 (C03): Authorize.net's daily check, on a connection that stays connected; its card words it (ANET_WEBHOOK_INACTIVE_WORDS)
  ANET_WEBHOOK_INACTIVE: "connections.last_error_code from anetPoll; never a run's reason",
  // Task 69: the invite callback's log codes (src/lib/connectors/invites.ts); the client sees "could not be connected", never a run's reason
  GOOGLE_SCOPES_REFUSED: "the invite callback's log code",
  GOOGLE_NOT_SAVED: "as above",
  STRIPE_NOT_ALLOWED: "as above",
  // Task 92 C02: the end of DB_UNKNOWN, a database error with no code; reasonText words it "something went wrong"
  UNKNOWN: "the end of DB_UNKNOWN (failureCode, gbp's location note)",
  // Task 47: Google Ads' column ids in the preset's sample lead (user_column_data); never a run's reason
  FULL_NAME: "a Google Ads column id",
  EMAIL: "as above",
  PHONE_NUMBER: "as above",
  // Task R4a-1: the inbox's refusal of a conversation the member does not reach (or that does not exist); a CODE_MESSAGES code, never a run's
  CV001: "conversation_read, conversation_unread and conversation_archive's no-oracle refusal, said by CODE_MESSAGES; never a run's reason",
  // Task R4a-2: Send later's refusals (scheduled_message_add, _edit, _cancel), said by CODE_MESSAGES; never a run's reason
  CV002: "the no-oracle refusal of a scheduled message the member does not reach",
  CV003: "a send time not in the next year",
  CV004: "a scheduled message that can no longer change",
  CV005: "a number that is not the client's",
  // Task R4a-3: a note the member may not change (another member's, another client's, unknown: no oracle), a note past its 15 minutes or
  // deleted, and a bulk action on more than 100 conversations; said by CODE_MESSAGES; never a run's reason
  CV006: "the no-oracle refusal of a note the member may not change",
  CV007: "a note that can no longer change",
  CV008: "a bulk action on more than 100 conversations",
  // fix round 1, M-2: a note whose words, once private numbers are masked, would pass 5,000 characters
  CV009: "a note too long once masked",
  // Task R4b-1: calls out (call_start) and outcomes (call_outcome_set), said by CODE_MESSAGES; never a run's reason
  CL001: "call_start's no-oracle refusal of a contact the member does not reach",
  CL002: "a call by someone with no cell saved",
  CL003: "a call to a contact with no phone",
  CL004: "a call from a number that is not the client's",
  CL005: "call_outcome_set's no-oracle refusal of a call the member does not reach",
  CL006: "an outcome on a call that was neither made nor answered, has not ended, or ended over a day ago",
  CL007: "an outcome that can no longer change",
  CL008: "a second call while the person's first still rings (fix round 1, M-1)",
  CL009: "a call in the browser by someone whose mode is My phone (Task R4b-2)",
  CL010: "a call to a number outside the US and Canada (Task R4b-4 fix round 1, EN350)",
  CL011: "a call by someone whose saved cell the list refuses (Task R4b-4 fix round 2, I-2)",
  CL012: "a change to calls to other countries by someone who is not an owner (Task C174, C169)",
  CL013: "a forward number the call rule refuses, on save (Task C174, C169)",
  // Task R4b-4: Settings, Phone numbers (phone_number_label_set, phone_number_default_set), said by CODE_MESSAGES; never a run's reason
  PN001: "the no-oracle refusal of a number the member does not reach",
  // Task RXd-4: Bring your own number (number_port_start, number_port_step_set), said by CODE_MESSAGES; never a run's reason
  PN002: "a porting checklist for a funding or credit-repair client",
  PN003: "the cancel step marked done before test calls pass",
  PN004: "test calls undone while the cancel step is done",
  // Task F2-O (EN963): phone_number_member_set's refusal of someone off the client's team (a CODE_MESSAGES code); no run meets it
  PN005: "a number given to someone who does not reach the client",
  // Task R4c-2: the AI replies settings (ai_replies_set, business_hours_set), said by CODE_MESSAGES; never a run's reason
  AR001: "AI replies switched on for a client they are never for",
  AR002: "Auto-pilot switched on before 20 suggested replies were sent (EN339)",
  AR003: "business hours that overlap or close before they open",
  // the sweep's plan take (ai_reply_take) after its claim's lease was lost: the sweep logs it by code and stops; never a run's reason
  AR004: "an AI reply's claim lost before its written reply was counted",
  // AIO-1 fix round 1 (20261123080644): ai_suggestion_store, re-created, keeps C600's AR005 (the auto-suggestion with an amount; the sweep
  // skips it), and the run ledger's sweep closes a run with NO_RESULT (AI activity's words, AI_RUN_CODE_WORDS); never a run's reason
  // AIO-1 Part B fix round 1 (20261123140327): enrollment_send_back and enrollment_escalate refuse a note with an amount there too
  AR005: "an auto-suggestion, or an approval note, on our own funding client that holds an amount",
  NO_RESULT: "an AI call with no result 30 minutes after it began, on AI activity",
  // message_begin's refusal of an Auto-pilot send after a team member replied (review I3): the sweep skips it; never a run's reason
  STAFF_REPLIED: "an Auto-pilot reply stopped because a team member answered while it was being written",
  // message_begin's refusal of an Auto-pilot text that would use the contact's last text of the day (Ruling EN363): the sweep hands over
  LAST_TEXT: "an Auto-pilot reply held back so the contact's last text of the day stays for a person",
  // audit Task 1: the healthcare guard on clients (a hipaa pack waits for the healthcare cell), said by CODE_MESSAGES; never a run's reason
  BA006: "a client put on a pack that needs the healthcare setup",
  // audit Task 4: createSafePage's refusal of a page whose certificate the handshake refused; the audit's reader reads it, never a run
  PAGE_CERTIFICATE: "a page whose security certificate is not valid",
  // Task R5b-1: a booking that stopped waiting for Google's busy times; logged by code, never a run's reason
  GOOGLE_BUSY_SLOW: "a booking made on the busy times already saved because Google was slow",
  BUSY_EVENTS_CAPPED: "a connected Google calendar with more events in the window than one read takes (logged; fix round 1, m3)",
  // Task R6d-3: a reply to the client's Resend email the app could not file (no sender address, no contact could be made); logged by code
  // on the webhook, never a run's reason
  RESEND_INBOUND_NO_SENDER: "a received email with no sender address",
  RESEND_INBOUND_NO_CONTACT: "a received email whose sender could not become a contact",
  // EN477 I1: a connected Resend row whose sending domain's replies another client reads (the card's words); never a run's reason
  RESEND_REPLIES_ELSEWHERE: "a client whose replies another client on the same sending domain reads",
  // EN477 M10: a connected Resend row whose reply subdomain Resend would not add (the card's words); never a run's reason
  RESEND_REPLY_DOMAIN_REFUSED: "a reply subdomain Resend would not add",
  // Task R6f-3 (M2): the daily re-check found the record for replies gone (the write that turns replies off; the card says the default words);
  // never a run's reason
  RESEND_REPLY_RECORD_GONE: "a reply subdomain whose record for replies the daily re-check no longer finds",
  // EN478 R1: a received email to another client's (or a forged) reply address, logged by code on the webhook; never a run's reason
  RESEND_INBOUND_FOREIGN_TAG: "a received email to a reply address another client issued, or a forged one",
  // R6d-3c C239: a received email whose sender does not authenticate, to no reply address of the client, logged by code; never a run's reason
  RESEND_INBOUND_UNVERIFIED: "a received email whose sender did not authenticate, sent to no reply address of the client",
  // Task R5c-4: why a staff alert did not go (kept on its job, private.staff_alert_jobs.code) and the refusals of a cell's code (said by
  // MY_ALERTS_WORDS); never a run's reason
  SMS_NOT_FOR_TEAM: "a business whose texting cannot reach the team",
  NOT_A_MEMBER: "a person who no longer works on the client",
  TURNED_OFF: "an alert the person no longer ticks",
  NO_VERIFIED_PHONE: "a text to a person whose cell no code checked",
  TRIES: "a staff alert claimed 5 times with no outcome",
  NO_CELL: "a code asked for with no cell on My calls",
  TOO_SOON: "a code asked for within a minute of the last",
  TOO_MANY: "a sixth code in a day",
  SUPERSEDED: "a staff text held through the night that a newer change replaced, or whose visit started (EN494 M6)",
  // Task RXc-1 fix round 1 (I2): a knowledge page's read not made (its turn came after the run's end); the Knowledge screen says it
  // (readFailureWords), never a run
  READER_DEFERRED: "a knowledge page's read not made, backed off an hour",
  // Task SEC-1: a member's save of a funding or credit-repair contact's date of birth (a CODE_MESSAGES code); no engine step writes it
  FN013: "a date of birth refused on a funding or credit-repair contact",
  // SEC-1 fix round 1 (I1): the database's refusal to issue a closed link again; a run's step reads it as LINK_EXPIRED, which has words
  PY004: "a closed link the database will not issue again",
  // Task ES-2a (item 8): signing_code_message_begin's answer to a code asked for on a locked signer link (the signer page's words); never a run's
  LOCKED: "a code not emailed because the signer link is locked",
  // C603: a member's replace of a stored account number before a recorded call-back, and a call-back with no number on file (the vault
  // panel's words, actions/vault.ts); never a run's
  VT001: "a stored account number replaced before a call-back",
  VT002: "a call-back with no phone number on file",
  // C603 fix round 1: a call-back to a number on file that changed recently, and a new number not ending in the call-back's four digits
  VT003: "a call-back to a recently changed number",
  VT004: "a new account number not ending in the confirmed four digits",
};
// WF and BK (Task R5a-1, calendars and booking: a member's or the booking page's refusal) codes are CODE_MESSAGES; no run meets them.
// RC (Task RXa-1, the receptionist: a session's hand-off and an owner's refusal) codes are CODE_MESSAGES too; no run meets them
// Task RXc-1 fix round 1: the knowledge save's BA002 (a site that asked not to be read) is the audit's CODE_MESSAGES code; no run meets it
// DM (Task DS-2, the demo line: an owner's refusal, a typed chat's begin and message) codes are CODE_MESSAGES; no run meets them
// GR (grants Task 1 on: a member's refusal in the grant functions) codes are CODE_MESSAGES; no run meets them
const isNotReason = (code: string) => Object.hasOwn(NOT_REASONS, code) || /^(WF|BK|RC|BA|DM|GR)\d{3}$/.test(code);

function engineSources(): { file: string; text: string; sql: boolean }[] {
  const ts = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? ts(`${dir}/${entry.name}`) : entry.name.endsWith(".ts") ? [`${dir}/${entry.name}`] : []));
  const migrations = readdirSync("supabase/migrations")
    // ES-2a fix round 1 (R1): _es_2a_fix_1_request_lock re-creates 24 signing bodies with one lock added, partner_document_send's PD codes
    // (CODE_MESSAGES, never a run's) among them; every other code in it is an earlier migration's, checked there
    // engine Task 3 on (re-stamped after main's 20261011050730, EN13), less any other build's migration merged from main in that range
    .filter((file) => file >= "20261011050731" && file.endsWith(".sql") && !/funding|broker_fee_agreement|broker_review_fixes|broker_p1_|plans_|usage_counters|lender_hub_gate|hq_mrr|partner_|business_audit|outbound_(core|imports)|outreach_calls|outreach_checks|sender_mailboxes|review_screens|_qf3_|grants_documents|grants_funders|_es_2a_fix_1_request_lock|^20261123010000_c600_fix_1\.sql$/.test(file)) // partner_*: Tasks 94a and 94b's PT codes are CODE_MESSAGES; business_audit_*: the audit's BA codes are CODE_MESSAGES and its checks' reasons show on the audit page, never a run's; outbound_core (R6a-1): the lead engine's OB codes are CODE_MESSAGES, never a run's; outbound_imports (R6a-2): an import chunk's error codes, never a run's; outreach_calls (R6a-6): call_start's OB codes are CODE_MESSAGES, never a run's; outreach_checks (R6b-1): private.ob_words() lists "ROI", a word outreach never uses, not a code; sender_mailboxes (R6c-2): the sending setup's OB codes are CODE_MESSAGES, never a run's; review_screens (R6b-4): OB032 (a LinkedIn note) and the re-created run save's OB005 are CODE_MESSAGES, never a run's; _qf3_ (QF-3): a member's refusals (vault_open's NO_ACCESS, REASON, STEP_UP and DISPOSED, CR012, CR035, CR041), never a run's; grants_documents (grants Task 2): vault_open re-created, the same refusals
    // 20261123010000_c600_fix_1.sql, that file only (C600 fix round 1; anchored in fix round 2, L3): the mask's shape placeholders (RANGE, NUM, SYM, CODE, WORD, STREET) and AR005, the auto-suggestion
    // store's refusal (Auto-pilot stores nothing then), are never a run's reason
    .map((file) => `supabase/migrations/${file}`)
    // R5d-2: a repeating visit's plan codes (PAST, TAKEN, BUSY: the screens' PROBLEM_WORDS) and BKDRY (it rolls a plan back) are never a run's
    // reason; the engine function that file re-creates (engine_appointment_events) writes no code of its own
    .filter((file) => !file.endsWith("_appointment_series.sql"));
  // src/lib/results: the monthly email's skip codes (Task 91, N-4)
  return [...ts("src/lib/automation"), ...ts("src/lib/connectors"), ...ts("src/lib/results"), ...migrations].map((file) => ({ file, text: readFileSync(file, "utf8"), sql: file.endsWith(".sql") }));
}

test("every code the engine's source can write has words", () => {
  const missing: string[] = [];
  const sources = engineSources();
  expect(sources.filter((s) => s.sql).length).toBeGreaterThan(10);
  for (const { file, text, sql } of sources) {
    const literal = sql ? /['"]([A-Z][A-Z0-9_]{2,})['"]/g : /["'`]([A-Z][A-Z0-9_]{2,})["'`]/g;
    for (const [, code] of text.matchAll(literal)) {
      if (!isNotReason(code!) && !Object.hasOwn(REASON_TEXT, code!)) missing.push(`${code} (${file})`);
    }
  }
  expect([...new Set(missing)]).toEqual([]);
});

// EN102: deleting a client pauses its live runs and sets aside its queued events; the run log says why
test("a run paused by a client's delete says so in its status and its history", () => {
  expect(runStatus({ status: "paused", error_code: "CLIENT_DELETED", next_run_at: null }, Date.now())).toBe("Paused: the client was deleted");
  expect(describeEvent(event({ kind: "paused", reason_code: "CLIENT_DELETED" }), ctx)).toBe("Paused: the client was deleted");
  expect(reasonText("CLIENT_DELETED")).toBe("the client was deleted");
});

// Task 92-10b (C106, T76 review M5): the last try's failure never promises another try; a hold still does
test("a failed, paused or task-making step never says it tries again", () => {
  const ctx: LogContext = { stepLabel: () => "Calculate a value", zone: "America/Chicago" };
  const line = (kind: string, reason_code: string): LogEvent => ({ kind, reason_code, detail: {}, node_id: "n_calc0001", created_at: "2026-10-09T14:00:00Z", test: false });
  expect(describeEvent(line("step_failed", "DB_40001"), ctx)).toBe("Failed: the database was busy");
  expect(describeEvent(line("failed", "GHL_UNREACHABLE"), ctx)).toBe("Failed: GoHighLevel could not be reached");
  expect(describeEvent(line("paused", "STRIPE_LOCKED"), ctx)).toBe("Paused: Stripe was busy with this record");
  expect(runStatus({ status: "failed", error_code: "DB_40001", next_run_at: null }, 0)).toBe("Failed: the database was busy");
  expect(failureTitle({ label: "Calculate a value" }, "STRIPE_KEY_IN_USE", {}, undefined)).toBe('Step "Calculate a value" did not run: Stripe was still working on an earlier try.');
  expect(describeEvent({ ...line("held", "DB_40001"), detail: {} }, ctx)).toBe("Held: the database was busy, so it tries again");
});

test("codes built from parts read as words too", () => {
  expect(reasonText("WEBHOOK_HTTP_500")).toBe("the other side answered with error 500");
  expect(reasonText("WEBHOOK_HTTP_0")).toBe("no answer"); // carry 4
  expect(reasonText("TWILIO_TIMEOUT")).toBe("no answer in time");
  expect(reasonText("GOOGLE_NETWORK")).toBe("the other side could not be reached");
  expect(reasonText("DB_40001")).toBe("the database was busy, so it tries again");
  expect(reasonText("DB_22023")).toBe("the database refused this step");
  expect(reasonText("23505")).toBe("the database refused this step");
  expect(reasonText("CR024")).toBe("funding deals are closed with Mark funded");
  expect(reasonText(null)).toBe("no reason was given");
  expect(reasonText("SOMETHING_ELSE_ENTIRELY")).toBe("something went wrong");
  for (const code of ["WEBHOOK_HTTP_418", "DB_XX000", "NEW_PROVIDER_TIMEOUT", "WHATEVER"]) expect(reasonText(code)).not.toMatch(/[A-Z_]{3,}/);
});

test("the executor's task titles keep their words (Task 9)", () => {
  expect(failureTitle({ label: "Send email" }, "MISSING_VALUE", { key: "business.booking_link" }, "email")).toBe(
    "Email not sent: a value in the message is empty (business.booking_link). Contact them another way.",
  );
  expect(failureTitle({ label: "Send text" }, "NO_CONSENT", {}, "sms")).toBe("Text not sent: no SMS consent. Contact them another way.");
  expect(failureTitle({ label: "Call a test service" }, "TEST_HTTP_404", {}, undefined)).toBe('Step "Call a test service" did not run: it could not be done.');
});

describe("startReason", () => {
  const def: Pick<WorkflowDefinition, "triggers"> = {
    triggers: [
      { id: "t_manual01", kind: "manual", params: {} },
      { id: "t_tagvip01", kind: "contact.tag_added", params: { tag: "vip" } },
    ],
  };
  const names = (id: string) => (id === "u1" ? "owner@example.com" : "a former team member");
  test("startReason names the trigger, the person who started it by hand, or a test run", () => {
    expect(startReason({ trigger_id: "t_tagvip01", started_by: null, test: false }, def, names)).toBe('Started when: The tag "vip" is added to a contact');
    expect(startReason({ trigger_id: "t_manual01", started_by: "u1", test: false }, def, names)).toBe("Started by hand by owner@example.com");
    expect(startReason({ trigger_id: null, started_by: "u1", test: true }, def, names)).toBe("Test run");
    expect(startReason({ trigger_id: "t_gone0001", started_by: null, test: false }, null, names)).toBe("Started by a trigger");
  });
  test("a bulk add names the person and the list (Task 77)", () => {
    const lists = (id: number) => (id === 7 ? "Last year" : undefined);
    expect(startReason({ trigger_id: "t_manual01", started_by: "u1", test: false, job_id: 7 }, def, names, lists)).toBe("Added in bulk by owner@example.com (Last year)");
    // the person's account was removed since (started_by is set null with it), or they left the team
    expect(startReason({ trigger_id: "t_manual01", started_by: null, test: false, job_id: 7 }, def, names, lists)).toBe("Added in bulk by a former team member (Last year)");
    expect(startReason({ trigger_id: "t_manual01", started_by: "u9", test: false, job_id: 7 }, def, names, lists)).toBe("Added in bulk by a former team member (Last year)");
    // a list the page did not read
    expect(startReason({ trigger_id: "t_manual01", started_by: "u1", test: false, job_id: 8 }, def, names, lists)).toBe("Added in bulk by owner@example.com");
    expect(startReason({ trigger_id: "t_manual01", started_by: "u1", test: false, job_id: null }, def, names, lists)).toBe("Started by hand by owner@example.com");
  });
  test("a bulk add's state: adding, done, cancelled, or stopped once the workflow is off or was turned on again after it (EN75)", () => {
    const job = { created_at: "2026-10-11T10:00:00Z", cancelled_at: null, cancelled_contacts: 0 };
    const on = { enabled: true, enabled_at: "2026-10-01T00:00:00Z", trigger_kinds: ["manual"] };
    expect(bulkState(job, 3, on)).toEqual({ state: "Adding", stopped: false });
    expect(bulkState(job, 0, on)).toEqual({ state: "Done", stopped: false });
    expect(bulkState({ ...job, cancelled_at: "2026-10-11T11:00:00Z", cancelled_contacts: 3 }, 0, on)).toEqual({ state: "Cancelled: 3 not added", stopped: false });
    expect(bulkState(job, 3, { ...on, enabled: false })).toEqual({ state: "Stopped: the workflow was turned off", stopped: true });
    expect(bulkState(job, 3, { ...on, enabled_at: "2026-10-11T10:30:00Z" })).toEqual({ state: "Stopped: the workflow was turned off", stopped: true });
    expect(bulkState(job, 0, { ...on, enabled: false, enabled_at: null })).toEqual({ state: "Done", stopped: false }); // nothing left to stop
    // M5: a version published without the "Started from a contact" trigger takes no one by hand: the batches left are skipped
    expect(bulkState(job, 3, { ...on, trigger_kinds: ["contact.created"] })).toEqual({ state: "Stopped: the workflow no longer starts by hand", stopped: true });
    // M8: counts read like every other number
    expect(bulkState({ ...job, cancelled_at: "2026-10-11T11:00:00Z", cancelled_contacts: 1000 }, 0, on).state).toBe("Cancelled: 1,000 not added");
  });
  test("the preview sentence follows the workflow's re-entry rule (I1)", () => {
    const p = { total: 312, already_in: 40, filtered_out: 0, no_marketing_sms: 25, no_marketing_email: 0 };
    expect(bulkPreviewSentence({ ...p, reentry: "after_end" })).toBe(
      "312 contacts. 40 are already in this workflow and will be skipped. 25 have not agreed to marketing texts: their texts will not be sent.",
    );
    expect(bulkPreviewSentence({ ...p, reentry: "never" })).toBe(
      "312 contacts. 40 have been in this workflow before and will be skipped. 25 have not agreed to marketing texts: their texts will not be sent.",
    );
    expect(bulkPreviewSentence({ ...p, reentry: "queue" })).toBe(
      "312 contacts. 40 are already in this workflow; they will start again when their current run ends. 25 have not agreed to marketing texts: their texts will not be sent.",
    );
    // one of each, the email count, and a list over the limit
    const one = { total: 1, already_in: 1, filtered_out: 0, no_marketing_sms: 1, no_marketing_email: 1 };
    expect(bulkPreviewSentence({ ...one, reentry: "after_end" })).toBe(
      "1 contact. 1 is already in this workflow and will be skipped. 1 has not agreed to marketing texts: their texts will not be sent. 1 has not agreed to marketing emails: their marketing emails will not be sent.",
    );
    expect(bulkPreviewSentence({ ...one, reentry: "never" })).toMatch(/^1 contact\. 1 has been in this workflow before and will be skipped\./);
    expect(bulkPreviewSentence({ ...one, reentry: "queue" })).toMatch(/^1 contact\. 1 is already in this workflow; it will start again when its current run ends\./);
    const none = { already_in: 0, filtered_out: 0, no_marketing_sms: 0, no_marketing_email: 0, reentry: "after_end" };
    expect(bulkPreviewSentence({ ...none, total: 10_001 })).toBe("10,001 contacts. Pick 10,000 contacts or fewer.");
    expect(bulkPreviewSentence({ ...none, total: 0 })).toBe("No contacts match.");
  });
  test("the preview says how many the start filter will skip (fix round 2)", () => {
    expect(bulkPreviewSentence({ total: 312, already_in: 40, filtered_out: 12, no_marketing_sms: 0, no_marketing_email: 0, reentry: "after_end" })).toBe(
      "312 contacts. 40 are already in this workflow and will be skipped. 12 do not match this workflow's start filter and will be skipped.",
    );
    expect(bulkPreviewSentence({ total: 3, already_in: 0, filtered_out: 1, no_marketing_sms: 0, no_marketing_email: 0, reentry: "queue" })).toBe(
      "3 contacts. 1 does not match this workflow's start filter and will be skipped.",
    );
  });
  // Task 92-10b (C109): the trigger's own sentence in the client's names, never its keys ("Deal has not moved: 14, sales, quote_sent")
  test("a trigger's summary is its sentence in the client's names, never its keys", () => {
    const names: DescribeNames = {
      pipeline: (key) => (key === "sales" ? { name: "Sales", stages: [{ key: "quote_sent", name: "Quote sent" }] } : undefined),
      endpoint: (id) => (id === 4 ? "Site form" : undefined),
    };
    const stale = { id: "t_stale001", kind: "opportunity.stale", params: { days: 14, pipeline_key: "sales", stage_key: "quote_sent" } };
    expect(triggerSummary(stale, names)).toBe("No stage change for 14 days in Sales · Quote sent");
    expect(triggerSummary({ ...stale, params: { ...stale.params, stage_key: "gone" } }, names)).toBe("No stage change for 14 days in Sales · a stage this pipeline does not have");
    expect(triggerSummary(stale)).toBe("No stage change for 14 days in one chosen stage");
    expect(triggerSummary({ id: "t_stage001", kind: "opportunity.stage_entered", params: { stage_kind: "won" } })).toBe("A deal is won in any pipeline");
    expect(triggerSummary({ id: "t_lead0001", kind: "lead.received", params: { endpoint_id: 4 } }, names)).toBe("A new lead arrives through the webhook “Site form”");
    expect(triggerSummary({ id: "t_what0001", kind: "no.such_trigger", params: {} })).toBe("A trigger that is not available");
  });
});

describe("describeEvent", () => {
  test("a quiet-hours hold names the time and the contact's zone", () =>
    expect(
      describeEvent({ kind: "held", reason_code: "QUIET_HOURS", detail: { until: "2026-10-13T14:00:00Z", zone: "America/Chicago" }, node_id: "n_sms001", created_at: "…", test: false }, ctx),
    ).toBe("Held: quiet hours, sends 9:00 AM Tue (contact's zone America/Chicago)"));

  test("a hold far ahead gives the date; an unknown zone reads in Eastern time; other holds try again", () => {
    expect(describeEvent(event({ kind: "held", reason_code: "CAP_MARKETING", detail: { until: "2026-10-20T14:00:00Z" } }), ctx)).toBe(
      "Held: the daily limit of marketing texts, sends 9:00 AM Tue, Oct 20 (contact's zone America/Chicago)",
    );
    expect(describeEvent(event({ kind: "held", reason_code: "QUIET_HOURS", detail: { until: "2026-10-13T16:00:00Z" } }), { ...ctx, zone: null })).toBe(
      "Held: quiet hours, sends 12:00 PM Tue (Eastern time)",
    );
    expect(describeEvent(event({ kind: "held", reason_code: "TRANSIENT", detail: { until: "2026-10-11T15:05:00Z", code: "WEBHOOK_HTTP_503" } }), ctx)).toBe(
      "Held: a short outage, tries again 10:05 AM Sun (contact's zone America/Chicago)",
    );
    expect(describeEvent(event({ kind: "held", reason_code: "QUIET_HOURS" }), ctx)).toBe("Held: quiet hours");
    // the run log falls back to the client's zone and says so
    expect(describeEvent(event({ kind: "waiting", detail: { until: "2026-10-12T14:00:00Z" } }), { ...ctx, zone: "America/Denver", zoneOf: "client" })).toBe(
      "Waiting until 8:00 AM Mon (the client's zone America/Denver)",
    );
    expect(describeEvent(event({ kind: "held", reason_code: "QUIET_HOURS", detail: { until: "2026-10-12T14:00:00Z" } }), { ...ctx, zone: "America/Denver", zoneOf: "client" })).toBe(
      "Held: quiet hours, sends 8:00 AM Mon (the client's zone America/Denver)",
    );
  });

  test("a block with a task fallback says so", () => {
    expect(describeEvent(event({ kind: "blocked", reason_code: "NO_CONSENT", detail: { channel: "sms", then: "task" } }), ctx)).toBe("Blocked: no SMS consent → task created");
    expect(describeEvent(event({ kind: "blocked", reason_code: "A2P_NOT_APPROVED", detail: { channel: "sms", then: "email" } }), ctx)).toBe(
      "Blocked: texts wait until the texting registration is approved → email instead",
    );
    expect(describeEvent(event({ kind: "blocked", reason_code: "RUNS_PER_DAY", node_id: null }), ctx)).toBe("Not started again: 10 runs for this contact in 24 hours");
  });

  test("an unknown send says it will not be sent again", () => {
    expect(describeEvent(event({ kind: "step_unknown", reason_code: "TWILIO_TIMEOUT", detail: { message_id: 9, step_run_id: 3 } }), ctx)).toBe(
      "Not sure it was sent: the provider did not answer. It will not be sent again.",
    );
    expect(describeEvent(event({ kind: "step_unknown", reason_code: "INTERRUPTED", detail: { channel: "email" } }), ctx)).toBe(
      "Not sure it was sent: the step was cut off before its outcome was known. It will not be sent again.",
    );
  });

  // Task 68 fix round 1: an owner step that found an owner already did nothing, and says so
  test("a skipped assignment says it already has an owner; nobody to assign names no contact on a deal's run", () => {
    expect(describeEvent(event({ node_id: "n_own0001", detail: { kind: "owner_rotate", skipped: "has_owner" } }), ctx)).toBe("Skipped: already has an owner");
    expect(describeEvent(event({ node_id: "n_own0001", detail: { kind: "owner_rotate", user_id: "11111111-1111-1111-1111-111111111111" } }), ctx)).toMatch(/^Done: /);
    expect(reasonText("NO_ASSIGNEE")).toBe("nobody in the step can take this record");
    expect(failureTitle({ label: "Assign an owner" }, "NO_ASSIGNEE", {}, undefined)).toBe("Nobody to assign: check the people in this step");
  });

  test("a demo send says Demo: not sent", () => {
    expect(describeEvent(event({ detail: { channel: "email", demo: true } }), ctx)).toBe("Demo: not sent");
  });

  test("a sent message is named by its step, never its body; other lines in words", () => {
    expect(describeEvent(event({ detail: { channel: "email", message_id: 4 } }), ctx)).toBe("Sent: email «Thanks for your request»");
    expect(describeEvent(event({ detail: { channel: "email" }, test: true }), ctx)).toBe("Test: would send the email «Thanks for your request». Nothing was sent.");
    expect(describeEvent(event({ node_id: "n_task01" }), ctx)).toBe("Done: Call them");
    expect(describeEvent(event({ kind: "step_failed", reason_code: "MISSING_VALUE", detail: { key: "business.booking_link", then: "task" } }), ctx)).toBe(
      "Failed: a value in the message is empty (business.booking_link) → task created",
    );
    expect(describeEvent(event({ kind: "branch", detail: { branch: "else" } }), ctx)).toBe("No path matched: took Otherwise");
    expect(describeEvent(event({ kind: "branch", detail: { branch: 1 } }), { ...ctx, branchLabel: (_id, i) => ["VIP", "Others"][i]! })).toBe("Took «Others»");
    // an A/B split (Task 75): the line says it was a split and which path
    expect(describeEvent(event({ kind: "branch", detail: { branch: 1, split: true } }), { ...ctx, branchLabel: (_id, i) => ["Short email", "Long email"][i]! })).toBe("Split: took «Long email»");
    expect(describeEvent(event({ kind: "branch", detail: { branch: 0, split: true } }), ctx)).toBe("Split: took path 1");
    // EN72: the line names the path by its id, so a path renamed or moved since is read by the name it has now; one removed says so
    const names: Record<string, string> = { p_shortpath: "Short email (new)", p_longpath1: "Long email" };
    const named = { ...ctx, pathLabel: (_node: string, path: string) => names[path], branchLabel: () => "WRONG: by place" };
    expect(describeEvent(event({ kind: "branch", detail: { branch: 0, path: "p_shortpath", split: true } }), named)).toBe("Split: took «Short email (new)»");
    expect(describeEvent(event({ kind: "branch", detail: { branch: 1, path: "p_longpath1", split: true } }), named)).toBe("Split: took «Long email»");
    expect(describeEvent(event({ kind: "branch", detail: { branch: 1, path: "p_gonepath1", split: true } }), named)).toBe("Split: took a path that was removed since");
    // a test run's line reads the same as a live one
    expect(describeEvent(event({ kind: "branch", test: true, detail: { branch: 0, path: "p_shortpath", split: true } }), named)).toBe("Split: took «Short email (new)»");
    expect(describeEvent(event({ kind: "waiting", detail: { until: "2026-10-12T14:00:00Z" } }), ctx)).toBe("Waiting until 9:00 AM Mon (contact's zone America/Chicago)");
    expect(describeEvent(event({ kind: "paused", reason_code: "SELF_TRIGGER" }), ctx)).toBe("Paused: the workflow started itself again");
    expect(describeEvent(event({ kind: "exited", reason_code: "REPLIED" }), ctx)).toBe("Ended: they replied");
    expect(describeEvent(event({ kind: "exited" }), ctx)).toBe("Ended at an End step");
    expect(describeEvent(event({ kind: "resumed", reason_code: "WAIT_TIMEOUT" }), ctx)).toBe("The time to wait ran out: went on");
    // a condition wait (Task 74): its line keeps the time it gives up; its quiet re-checks write none
    expect(describeEvent(event({ kind: "waiting", reason_code: "CONDITION_WAIT", detail: { until: "2026-11-10T15:00:00Z" } }), ctx)).toBe(
      "Waiting until its conditions are met, at most until 9:00 AM Tue, Nov 10 (contact's zone America/Chicago)",
    );
    expect(describeEvent(event({ kind: "resumed", reason_code: "CONDITION_WAIT" }), ctx)).toBe("Its conditions were met: went on");
    expect(describeEvent(event({ kind: "removed", reason_code: "REMOVED_BY_WORKFLOW" }), ctx)).toBe("Removed by another workflow");
    // Task 76: the line names the workflow that removed the run, by the name it has when the log is shown
    const byName: LogContext = { ...ctx, workflowName: (id) => (id === 12 ? "Booked lead" : undefined) };
    expect(describeEvent(event({ kind: "removed", reason_code: "REMOVED_BY_WORKFLOW", detail: { by_workflow: 12 } }), byName)).toBe("Removed by the workflow «Booked lead»");
    expect(describeEvent(event({ kind: "removed", reason_code: "REMOVED_BY_WORKFLOW", detail: { by_workflow: 13 } }), byName)).toBe("Removed by another workflow");
    expect(describeEvent(event({ kind: "exited", reason_code: "REMOVED_BY_STEP" }), ctx)).toBe("Ended: a step removed it from this workflow");
    expect(failureTitle({ label: "Add to another workflow" }, "TARGET_NOT_STARTABLE", {}, undefined, "Reminders")).toBe(
      "Could not add them to Reminders: turn it on and give it a 'Started from a contact' trigger",
    );
    expect(failureTitle({ label: "Add to another workflow" }, "TARGET_NOT_STARTABLE", {}, undefined)).toBe(
      "Could not add them to the other workflow: turn it on and give it a 'Started from a contact' trigger",
    );
    expect(describeEvent(event({ kind: "skipped", reason_code: "WAIT_PASSED" }), ctx)).toBe("Skipped the next step: the date had already passed");
    // Task C200 fix round 1 (M2): the step itself was skipped
    expect(describeEvent(event({ kind: "skipped", reason_code: "NOTHING_LEFT" }), ctx)).toBe("Skipped: nothing is left to send once the sentences with links it cannot give are left out");
  });

  test("no line ever shows a code", () => {
    const kinds = ["started", "step_done", "step_failed", "step_unknown", "held", "blocked", "branch", "waiting", "resumed", "goal", "paused", "failed", "completed", "exited", "retried", "skipped", "removed", "moved", "approved", "rejected", "other"];
    for (const kind of kinds) for (const reason_code of [null, ...Object.keys(REASON_TEXT), "DB_42P01", "WEBHOOK_HTTP_502"]) {
      const text = describeEvent(event({ kind, reason_code, detail: { until: "2026-10-12T14:00:00Z" } }), ctx);
      expect(text.replace(/\bSMS\b|\bA2P\b/g, ""), `${kind} ${reason_code}`).not.toMatch(/[A-Z_]{3,}/);
    }
  });
});

test("run statuses in words, with what Retry would do to a run at its step limit (carry 2)", () => {
  const now = Date.parse("2026-10-11T15:00:00Z");
  expect(runStatus({ status: "active", error_code: null, next_run_at: "2026-10-12T15:00:00Z" }, now)).toBe("Waiting");
  expect(runStatus({ status: "active", error_code: null, next_run_at: "2026-10-11T14:00:00Z" }, now)).toBe("Active");
  expect(runStatus({ status: "failed", error_code: "WEBHOOK_HTTP_503", next_run_at: null }, now)).toBe("Failed: the other side answered with error 503");
  expect(runStatus({ status: "paused", error_code: "LOOP_NODE_VISITS", next_run_at: null }, now)).toBe("Paused: the run reached 500 steps. Remove it; Retry and Skip would pause it again.");
  expect(runStatus({ status: "exited", error_code: "REMOVED", next_run_at: null }, now)).toBe("Removed");
});

test("a length of time in the largest whole unit (moved here from the test run, so the builder does not carry the test run)", () => {
  expect([1, 90, 120, 1440, 2880, 1500].map(duration)).toEqual(["1 minute", "90 minutes", "2 hours", "1 day", "2 days", "25 hours"]);
});

test("a split is called Split the traffic, as the picker calls it", () => {
  expect(stepLabel({ id: "n_split001", type: "split", paths: [] })).toBe("Split the traffic");
  expect(stepName({ id: "n_split001", type: "split", paths: [] })).toBe("Split the traffic");
});

test("a step's name is its author's words: an email's subject, a text's first words, or the label", () => {
  expect(stepName({ id: "n_mail0001", type: "action", kind: "send_email", params: { subject: "Thanks for your request", body: "Hi {{contact.first_name}}" } })).toBe("Thanks for your request");
  expect(stepName({ id: "n_text0001", type: "action", kind: "send_sms", params: { body: "We are on our way to you now, see you very soon" } })).toBe("We are on our way to you now, see you ve…");
  expect(stepName({ id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 15 }, max_days: 90 })).toBe("Wait");
  expect(atTime("not a date", "America/Chicago")).toBeNull();
});

test("a webhook's last delivery in words, in the client's zone; status 0 is no answer (Task 15)", () => {
  const at = "2026-10-09T14:02:00Z"; // 9:02 AM in Chicago
  expect(deliveryWords(at, 200, "America/Chicago")).toBe("Delivered Oct 9, 9:02 AM (answer 200)");
  expect(deliveryWords(at, 204, "America/Chicago")).toBe("Delivered Oct 9, 9:02 AM (answer 204)");
  expect(deliveryWords(at, 503, "America/Chicago")).toBe("Failed Oct 9, 9:02 AM (answer 503)");
  expect(deliveryWords(at, 401, "America/Chicago")).toBe("Failed Oct 9, 9:02 AM (answer 401)");
  expect(deliveryWords(at, 0, "America/Chicago")).toBe("Failed Oct 9, 9:02 AM (no answer)");
  expect(deliveryWords(null, null, "America/Chicago")).toBe("No delivery yet");
  // Task 92-10b (C78): an incoming endpoint's stored status the sender never got is said in words; one it got keeps its answer
  expect(deliveryWords(at, 202, "America/Chicago", "in")).toBe("Test lead received Oct 9, 9:02 AM: it started nothing");
  expect(deliveryWords(at, 422, "America/Chicago", "in")).toBe("Received Oct 9, 9:02 AM, nothing saved: no name, email or phone came through");
  expect(deliveryWords(at, 500, "America/Chicago", "in")).toBe("Failed Oct 9, 9:02 AM: it could not be saved");
  expect(deliveryWords(at, 200, "America/Chicago", "in")).toBe("Delivered Oct 9, 9:02 AM (answer 200)");
  expect(deliveryWords(at, 401, "America/Chicago", "in")).toBe("Failed Oct 9, 9:02 AM (answer 401)");
  expect(deliveryWords(at, 202, "America/Chicago", "out")).toBe("Delivered Oct 9, 9:02 AM (answer 202)"); // the receiving tool's own answer
});

// Tasks 45, 47: a lead source's card says whether its last post came through, and what to do when it did not
test("a lead source's status names the last post's outcome and the fix, never a bare code", () => {
  const at = "2026-10-09T14:02:00Z";
  const zone = "America/Chicago";
  expect(leadSourceStatus(null, null, zone)).toEqual({ tone: "wait", chip: "Waiting for a test lead", title: "Waiting for a test lead.", text: null });
  expect(leadSourceStatus(at, 200, zone)).toEqual({ tone: "ok", chip: "Receiving leads", title: "Lead received", text: "Oct 9, 9:02 AM. It was saved." });
  expect(leadSourceStatus(at, 401, zone)).toMatchObject({ tone: "bad", chip: "Last post refused", text: "Oct 9, 9:02 AM: the key did not match. Copy the key again, or make a new one." });
  // fix round 2, N1: a test lead is not a live lead, so the card keeps waiting and says what to take out
  expect(leadSourceStatus(at, 202, zone)).toEqual({
    tone: "wait",
    chip: "Test lead received",
    title: "Test lead received",
    text: "Oct 9, 9:02 AM: saved with the tag test_lead, and it started nothing.",
  });
  expect(leadSourceStatus(at, 202, zone, { testField: true }).text).toBe(
    "Oct 9, 9:02 AM: saved with the tag test_lead, and it started nothing. Take “test” out before you turn it on.",
  );
  expect(leadSourceStatus(at, 200, zone, { testField: true }).text).toBe("Oct 9, 9:02 AM. It was saved.");
  expect(leadSourceStatus(at, 422, zone).text).toBe("Oct 9, 9:02 AM: no name, email or phone came through. Check the names under Data: first_name, last_name, email, phone.");
  for (const status of [400, 413, 422, 500, 404, 0]) {
    const words = leadSourceStatus(at, status, zone);
    expect(words.tone, String(status)).toBe("bad");
    if (status > 0) expect(words.text, String(status)).not.toContain(String(status));
  }
});

// Task 31b: a run for a review names the review by its date and stars, never by the reviewer's name; a purged one says it is gone
test("a review run is named by the review's date and rating, and a purged review's step reads as skipped", () => {
  expect(reviewSubject({ reviewed_at: "2026-10-14T03:30:00Z", rating: 4 }, "America/Chicago")).toBe("Review from Oct 13, 2026, 4 of 5");
  expect(reviewSubject({ reviewed_at: null, rating: null }, "UTC")).toBe("Review with no date, no rating");
  expect(reviewSubject(undefined, "UTC")).toBe("A review no longer kept (reviews are kept 30 days)");
  expect(describeEvent(event({ kind: "step_done", reason_code: "REVIEW_GONE" }), ctx)).toBe("Skipped: the review is no longer kept (reviews are kept 30 days), so nothing was posted");
});

test("a calendar step for a booking the calendar brought in reads as skipped, in words (Task 22 review I2)", () => {
  expect(describeEvent(event({ kind: "step_done", reason_code: "ALREADY_IN_CALENDAR" }), ctx)).toBe("Skipped: the appointment came from the calendar, so it is there already");
  expect(describeEvent(event({ kind: "step_failed", reason_code: "APPOINTMENT_CLOSED" }), ctx)).toMatch(/^Failed: the appointment was cancelled or is already over/);
});

// Task 81 review M3: the days read Monday first, as the builder shows them, so a weekend run is one range
test("sending hours read Monday first, three days in a row as a range", () => {
  const w = (weekdays: number[]) => windowWords({ weekdays, start: "09:00", end: "17:00" });
  expect(w([1, 2, 3, 4, 5])).toBe("Mon–Fri 9:00 AM–5:00 PM");
  expect(w([5, 6, 0])).toBe("Fri–Sun 9:00 AM–5:00 PM");
  expect(w([0, 6])).toBe("Sat, Sun 9:00 AM–5:00 PM");
  expect(w([0, 1])).toBe("Mon, Sun 9:00 AM–5:00 PM");
  expect(w([1, 3, 5])).toBe("Mon, Wed, Fri 9:00 AM–5:00 PM");
  expect(w([0, 1, 2, 3, 4, 5, 6])).toBe("Every day 9:00 AM–5:00 PM");
});

// 95-1 review M9: a webhook trigger's sentence names its webhook when the names are given (the list, the builder's card).
test("a webhook trigger names its webhook", async () => {
  const { triggerSpec } = await import("@/lib/automation/catalog");
  const names = { endpoint: (id: number) => (id === 4 ? "Site form" : undefined) };
  expect(triggerSpec("lead.received")!.describe({ endpoint_id: 4 }, names)).toBe("A new lead arrives through the webhook “Site form”");
  expect(triggerSpec("webhook.received")!.describe({ endpoint_id: 4 }, names)).toBe("The webhook “Site form” receives a delivery");
  expect(triggerSpec("lead.received")!.describe({ endpoint_id: 9 }, names)).toBe("A new lead arrives through one chosen webhook");
  expect(triggerSpec("lead.received")!.describe({ endpoint_id: 4 })).toBe("A new lead arrives through one chosen webhook");
});

// Task R6c-3 fix round 1 (EN457 M3): a paused mailbox's hold says why it is paused (the gate's detail, OB011's words "paused: {reason}")
test("a prospecting email held by a paused mailbox says why the mailbox is paused", () => {
  const ctx: LogContext = { stepLabel: () => "Send an email", zone: "America/New_York" };
  const held = (detail: Record<string, unknown>): LogEvent => ({ kind: "held", reason_code: "OB011", detail: { until: "2026-10-27T15:00:00Z", ...detail }, node_id: "n_psend001", created_at: "2026-10-27T14:00:00Z", test: false });
  expect(describeEvent(held({ reason: "A reply called our email spam." }), ctx)).toBe("Held: the lead's mailbox is paused: A reply called our email spam, tries again 11:00 AM Tue (contact's zone America/New_York)");
  expect(describeEvent(held({}), ctx)).toBe("Held: the lead's mailbox is paused (Settings, Sending), tries again 11:00 AM Tue (contact's zone America/New_York)");
});

// R6d-1 EN472 W3: the gate's OB015 also holds a mailbox whose mail could not be read for 30 minutes
test("OB015 says the mailbox's mail could not be read for 30 minutes", () => {
  expect(reasonText("OB015")).toContain("its mail could not be read for 30 minutes");
});
