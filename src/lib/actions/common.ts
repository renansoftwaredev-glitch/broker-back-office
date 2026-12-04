// Shared plumbing for the CRM server actions. Not a "use server" file: a server-action file may only export
// async functions, and none of this is callable from the browser.
import { z } from "zod";
import { AI_OFF_WORDS, JOB_OFF_WORDS } from "@/lib/ai/activity-words";
import { stripBidi } from "@/lib/bidi";
import { normalizePhone } from "@/lib/contacts/phone";
import { DEMO_WORDS } from "@/lib/demo/words";
import type { Database, Json } from "@/lib/database.types";
import { mergeCustom, validateCustom } from "@/lib/fields/validate";
import { MAX_VALUE_CENTS, toCents } from "@/lib/money";
import { isRecord } from "@/lib/record";
import { createServerSupabase } from "@/lib/supabase/server";
import { ActionError, type ActionResult, fail, NO_AGREEMENT } from "./result";

export type Supabase = Awaited<ReturnType<typeof createServerSupabase>>;
type DbError = { code?: string; message?: string };

// ---------------------------------------------------------------- ending an action early

// ActionError and fail live in result.ts (no imports, so client-safe modules can throw them); re-exported for the actions.
export { ActionError, fail, NO_AGREEMENT };
export const invalid = (fieldErrors: Record<string, string>) =>
  new ActionError({ ok: false, error: "Check the highlighted fields.", fieldErrors });

export async function attempt<T>(run: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ActionError) return error.result;
    throw error;
  }
}

export const ADMIN_ONLY = "Only owners and admins can do this.";

// The parity error codes and their messages (spec §9, every code shifted up by one: CR004 already ships as the GHL "sync job queued or
// running" code, handled in ghl.ts). The database raises the code; the message shown is always this one, never the database's text.
export const CODE_MESSAGES: Record<string, string> = {
  CR005: "Choose a lost reason. This pipeline requires one.",
  CR006: "That lost reason is not in this client's list.",
  CR007: ADMIN_ONLY,
  CR008: "Choose 2 to 10 contacts of this client that are not in the trash.",
  CR009: "The merged contact would have more than 50 tags. Remove some tags first.",
  CR010: "This merge can no longer be undone. It was already undone, a contact was deleted permanently, or the kept contact is in the trash.",
  CR011: "The agency needs at least one owner.",
  CR012: "Only an owner can give, change or remove the owner role.",
  CR013: "Select 100,000 records or fewer.",
  CR014: "Exports are limited to 100,000 rows. Narrow the filter or export in parts.",
  CR015: "This bulk action has already finished or was cancelled.",
  // Funding & Credit pack codes (its plan's "Error codes" table)
  CR020: "Sensitive number: store it in the vault",
  CR021: "These figures were attested by the client. Ask the client to attest the new figures.",
  CR022: "The package check did not pass. Open the deal to see what is missing.",
  // EN642: no disclosure is required; one attached, or a reason given, must fit the offer
  CR023: "This disclosure or reason does not fit this offer. Choose another, or leave both blank.",
  CR024: "Use Mark funded to close a funding deal.",
  CR025: "Save the lender's funding confirmation in the vault first.",
  // a funded deal's funding figures (Task 26, private.lock_funded_figures)
  CR033: "The funding figures are locked once the deal is marked funded, so the fee and commission stay true. They cannot be edited.",
  // a deal with a send record, a published offer, a fee or a commission (private.guard_deal_delete, Task 27 carry 9)
  CR034: "This deal has submissions, offers or money on record and cannot be deleted. Move it to a closed stage instead.",
  // a client (or agency) with an authorization captured in the last 5 years cannot be deleted (ruling FR26)
  CR032: "This client has authorizations that must be kept for 5 years.",
  // a client on the funding or credit repair pack keeps that pack (private.pack_key_freeze, Task 36, FR60)
  CR035: "This client's pack cannot change once it is the funding or credit repair pack.",
  // deleting a client: the name typed to confirm is not the client's (client_delete, ruling EN100)
  CR036: "Type the client's name exactly as it is shown.",
  // turning off a Do not disturb switch the contact set by opting out, unconfirmed (contact_dnd_set, Task 28b review M2); setDnd turns it
  // into the card's confirm step, so these words show only to another caller
  CR037: "They opted out themselves. Confirm to turn this off.",
  // an owner of a contact or deal, or a task's new assignee, who does not reach the client (private.owner_guard, Task 86)
  CR038: "Choose someone who works on this client.",
  // FX-0 (C397): a fee other than the one the client's fee consent names (deal_mark_funded, fee_update, a fee's invoice)
  CR039: "This is not the fee the client agreed to. Their fee consent names the fee; ask for a new one on their link to change it.",
  // Task QF-2 (QA-1 F4): an agreement's signed file is tied to another lender (private.lender_agreement_retain)
  CR040: "This file is another lender's agreement. Choose one of this lender's files.",
  // C576 (EN899, EN900): a custom value past 5000 characters that skipped validateCustom (private.reject_long_custom)
  CF001: "A custom field value is too long. Keep each one to 5000 characters or fewer.",
  // Task F1-1 (funding spec §18.4): a funding marketing email with no business address on the broker profile (src/lib/funding/footer.ts;
  // transactional mail still goes), and the send gate's FUNDING_TEXT_NOT_ALLOWED (a funding text that is no status update or reminder)
  FN001: "Add the business address in Broker profile first: funding marketing emails must show it.",
  // Ruling EN968 (F2-N fix round 1): a person's own text goes to anyone who agreed to texts unless it reads as an offer (FUNDING_TEXT_OFFER)
  FN002:
    "On funding, your own texts go to people who agreed to texts, with no offers or amounts, and workflows text only status updates and appointment reminders. Use email for the rest.",
  // Task F1-2b (funding spec §15.2, §18.4): a message whose template needs the link goes only after a person approves it in the Send dialog
  // (queueClientMessage says it as NEEDS_APPROVAL; client_messages' {link} check refuses the row)
  FN003: "This message needs a person's approval before it goes.",
  // Task F1-3b (funding spec §16, §18.4): the bank-statement reader. FN004 to FN008 from its definers (statement_read_request, the confirm);
  // FN005 and FN006 are also the codes a failed read keeps (the worker's own checks; FN006's words are READ_WORDS.pages)
  FN004: "Choose bank statements saved on this deal.",
  // Task F2-N fix round 2 (re-review M6): Send later's refusal of a funding text that reads as an offer (scheduleMessage adds the match)
  FN012: "Send offers and amounts by email, not text.",
  FN013: "A funding or credit-repair contact's date of birth is kept in the vault: save it under Numbers on the contact's page.", // SEC-1
  FN014: NO_AGREEMENT, // broker P0 Task 12: fee_agreement_text_id before the broker publishes its agreement
  FN015: "A client can still sign the current fee agreement on a live link. Wait until it is signed, or turn that link off, then publish again.", // broker P0 Task 12; final review
  FN011: "No other fee text is published. Ask an owner to publish one in Settings › Authorizations.", // F2-B: "Another fee" never takes the agreement's
  FN005: "The monthly AI limit for this client is reached. Raise it in Sending settings, or type the numbers by hand.",
  FN006: "This file is over 60 pages. Upload each statement on its own.",
  FN007: "This file was read 12 times in 30 days. Type the numbers by hand, or try again later.",
  FN008: "This number changed since the page loaded. Check it again.",
  // F1-2b fix round 1 (EN704, I2): an approval names items no open link of the deal asks for (client_message_approve)
  FN010: "No open link of this deal asks for these items. Ask for them on the client's link first.",
  // a vault item under legal hold blocks its change or delete, and the delete of its contact, client or agency (Task 7, FR22)
  "55000": "This item is under legal hold.",
  // the automation engine's workflow functions (engine Tasks 4 and 13); WF001 is also use-auto-save.ts's CONFLICT_MESSAGE
  WF001: "Someone else changed this workflow. Reload to see their version.",
  WF002: "This workflow cannot be published as it is. Check its triggers and its settings.",
  WF003: "Publish the workflow before turning it on.",
  WF004: "This workflow cannot be started by hand.",
  // adding contacts in bulk (engine Task 77; WF006 is ruling EN76)
  WF005: "Pick 10,000 contacts or fewer.",
  WF006: "The last batch would start more than a year from now. Use bigger batches or a shorter gap.",
  WF008: "No contacts match, so nothing was started.",
  // a workflow in the trash: switching it on, publishing, restoring a version into its draft, moving its runs (Tasks 4, 78)
  WF007: "This workflow is in Deleted. Restore it first.",
  // deleting a workflow (engine Task 78; WF009 by ruling EN77)
  WF009: "Turn the workflow off before deleting it.",
  // workflow folders (Task 97)
  WF010: "Folders go 3 levels deep at most. Choose a folder higher up.",
  WF011: "A folder cannot go inside itself or one of its own subfolders.",
  // deciding an approval (engine Task 32, enrollment_approve)
  AP001: "This message is no longer waiting for approval. It was decided already, or its time ran out.",
  AP002: "Only the person this step names can decide it.",
  AP003: "Only the drafts this step reviews can be edited.",
  AP004: "Each message needs some words, at most 1,600 characters, with no special characters.",
  // AIO-1 Part B (B1): Needs changes and Escalate (enrollment_send_back, enrollment_escalate), and a draft that is missing (enrollment_approve)
  AP005: "Write a note of at most 500 characters, with no special characters.",
  AP006: "This step has no draft to write again. Approve or reject it.",
  AP007: "This message is already with an owner.",
  AP008: "A draft this step reviews is missing or blank, so it cannot be approved. Choose Needs changes for a new draft, or reject it.",
  // fix round 1 (security L2): a send-back or escalation note on our own funding client (its run's wait is read by every member)
  AR005: "On this client a note cannot hold an amount of money. Take the amount out.",
  // connecting an outside account for a client of the demo agency (engine Task 20, oauth_state_create)
  EN004: "A demo client never connects to an outside account.",
  // a member recording email marketing consent after the contact unsubscribed by link (Task 21, carry 4)
  EN005: "This contact unsubscribed with the link in an email. Only they can sign up again, for example through a form.",
  // the send gate's block for a text to a contact with no phone number (engine Task 5)
  NO_PHONE: "This contact has no phone number, so no text can go to them.",
  // signing (Task 84a)
  SG001: "This contact has no email address.",
  SG002: "Choose a PDF saved as a contract for this client.",
  SG003: "Tick the box to agree to sign electronically first.",
  SG004: "This document changed after it was sent. Ask the sender for a new link.",
  SG005: "This document can no longer be signed.",
  SG006: "Confirm the document is not one that cannot be signed electronically.",
  SG007: "Use a PDF of 100 pages or fewer, under 10 MB, that is not password-protected.",
  // fields and templates (Task 85b)
  SG008: "Fill every required field first.",
  SG010: "Each signer needs at least one signature field.",
  // several signers (Task 85a)
  SG009: "It is not this signer's turn yet.",
  SG011: "A team member signs from their own email link.",
  SG012: "This team member no longer works on this client.",
  // Task 87: hand-off and bulk send
  SG014: "This is a partner's own document, so it cannot be handed to someone else. Send the partner a new one instead.",
  SG015: "This person is already on this document. Choose someone else.",
  SG016: "This place was handed on 3 times already. Void it and send a new one.",
  SG017: "At most 500 contacts go in one send. Narrow the list.",
  SG018: "No contact matches. Choose other contacts.",
  SG019: "The contact is not one of this template's signers. Choose another template.",
  // Task F1-2d fix round 1 (I1): a funding application is signed by its applicant only
  SG020: "The applicant signs their own funding application, so it cannot be handed to someone else. Send it to the applicant again instead.",
  // Task ES-2b: two of a signing group at the same moment (the signer page signs again on its own); a template saved in another tab since
  SG021: "Someone else signed at the same moment. Try again.",
  SG022: "This template was saved in another tab or by someone else since you opened it. Nothing here was saved: reload the page to see their changes.",
  // the partner portal (Task 94a)
  // the partner portal (Tasks 94a-94c; EN211): PD, never PT and three digits, which PostgREST reads as the HTTP status to answer with
  PD001: "Start the partner program first.",
  PD002: "This partner is paused. Resume them first.",
  PD003: "Choose the templates under Partner agreement and W-9 on Partners first.",
  PD004: "This document is still waiting to be signed. Open it to send the link again, or void it first.",
  PD005: "Partner programs are for clients on the funding pack.",
  PD006: "Someone in this program already uses that email.",
  PD007: "This person already has 3 sign-in links that still work. Wait 15 minutes, then send another.",
  PD008: "The program's deal pipeline is missing. Apply the funding pack to this client first.",
  PD009: "This partner earns no commission, so no W-9 is asked for. Switch Earns commission to Yes first.",
  PD010: "This partner earns no commission. Switch Earns commission to Yes first.",
  PD011: "A payout needs the partner agreement with commission and a W-9, both signed by the person who signs in now, and their taxpayer ID.",
  PD014: "This request was already decided.", // broker P1: a signup request is approved or declined once
  // Plans and entitlements codes (its plan's Error codes table, spec §9.3)
  // payments (engine Task 24): Stripe is never a funding or credit-repair client's default (EF4, EN3); no credit-repair invoice while
  // credit repair is on hold (EN7)
  PY001: "Stripe cannot be used for funding or credit repair clients. Use Authorize.net or NMI.",
  PY002: "Credit repair billing is not available yet.",
  PY003: "Disconnect Stripe from its card, so Stripe is told first.",
  PL001: "Not in your plan. This feature is off for this account.",
  PL002: "This month's allowance is used up. More come on the 1st, or sooner if the plan changes.",
  PL003: "Only an owner can mark an account as the platform's own.",
  // the Conversations inbox (Task R4a-1): a conversation of a client the member does not reach, or one that does not exist (no oracle)
  CV001: "This conversation was not found. Open the inbox again.",
  // Send later (Task R4a-2): a scheduled message of a client the member does not reach, or one that does not exist (no oracle)
  CV002: "This scheduled message was not found. It may have been cancelled.",
  CV003: "Choose a time after now and within a year.",
  CV004: "This message is about to go or has gone, so it can no longer be changed. Cancel works until it starts to go.",
  CV005: "That number is not one of this business's texting numbers.",
  // notes and bulk actions (Task R4a-3): a note the member may not change, the same for one that does not exist (no oracle); a note past
  // its 15 minutes; more than 100 conversations at once
  CV006: "This note was not found, or it is not yours to change.",
  CV007: "Notes can be changed for 15 minutes after they are written. This one can no longer change.",
  CV008: "Choose 100 conversations or fewer at a time.",
  CV009: "This note is too long once private numbers are hidden. Shorten it.", // fix round 1, M-2: masking lengthens the stored words
  // AIO-1 C610: a Send later message whose words hold an amount the member cannot see (scheduled_message_edit)
  CV010: "This message holds an amount you cannot see, so only its time can change here. Someone with the money permission can change its words.",
  // Task R4b-1: calls out (call_start: a contact the member does not reach reads as not found) and their outcomes (call_outcome_set)
  CL001: "This contact was not found. Open the contact again.",
  CL002: "To call, add your cell in Settings, My calls.",
  CL003: "This contact has no phone number to call.",
  CL004: "This business has no number to call from. An owner or admin can connect one in Settings, Phone numbers.",
  CL005: "This call was not found. Open the conversation again.",
  CL006: "An outcome is chosen once a call made or answered has ended, within a day of its end.",
  CL007: "A call's outcome can be changed for 15 minutes after it is chosen. This one can no longer change.",
  CL008: "You already have a call ringing. Finish it first.",
  CL009: "To call in this browser, choose Browser or Both in Settings, My calls.",
  // R4b-4 fix round 1 (EN350); Task C174 (C169, EN361): numbers outside the +1 area once an owner allows them; +1 numbers keep the list
  CL010: "This contact's number can't be called from here. Calls go to US and Canada numbers unless an owner allows other countries. Premium and service numbers in the US and Canada, international premium-rate, satellite and network numbers, and some +1 numbers outside the US and Canada are never called.",
  CL011: "Your cell number in My calls can't be called. Use a US or Canada mobile number.", // R4b-4 fix round 2 (I-2)
  // Task C174 (C169): calls_abroad_set (owners only) and number_calls_set (a forward number is a call too)
  CL012: "Only an owner can change calls to other countries.",
  CL013: "A forward number can't be called. Use US and Canada numbers unless an owner allows other countries. Premium and service numbers in the US and Canada, international premium-rate, satellite and network numbers, and some +1 numbers outside the US and Canada are never called.",
  // Task R4b-4: Settings > Phone numbers (phone_number_label_set, phone_number_default_set): a number that is missing, another client's or
  // not reachable now reads the same (no oracle)
  PN001: "This number was not found. Refresh the page.",
  PN005: "Choose someone on this business's team.", // F2-O (EN963): phone_number_member_set
  // Task RXd-4: Bring your own number (number_port_start, number_port_step_set); PN001 also reads a checklist that is not there
  PN002: "Bringing a number isn't available for this kind of business.",
  PN003: "Mark that test calls pass first: the old service is cancelled only once calls work on the new line.",
  PN004: "Mark the cancel step not done first.",
  // Task R4c-2: Settings, AI replies and Business hours
  AR001: "AI replies are not available for this business.",
  AR002: "Auto-pilot unlocks after 20 suggested replies are sent.",
  AR003: "Check the hours: each one closes after it opens, and hours on the same day do not overlap.",
  // Task R5a-1: calendars and booking. A calendar, appointment, service, schedule or date of a client the member does not reach reads the
  // same as one that does not exist (no oracle).
  BK001: "That time was just taken. Pick another time.",
  BK002: "This calendar was not found, or it is turned off.",
  BK003: "Class calendars cannot take bookings yet.",
  BK004: "Choose a range of 62 days or fewer.",
  BK005: "Choose a contact, or enter a name with a phone number or an email.",
  BK006: "This appointment was not found, or it is already cancelled or over.",
  BK007: "Choose someone who takes bookings on this calendar.",
  BK008: "Choose a service this calendar offers.",
  BK009: "Check the hours: each one closes after it opens, and hours on the same day do not overlap.",
  BK010: "This was not found. Refresh the page.",
  BK011: "A calendar books on this schedule. Choose another schedule for it first.",
  BK012: "Choose a schedule of this person or of the business.",
  // Task R5a-2 fix round 1 (I1): schedule_save does not give a schedule to a person while a calendar books someone else on it
  BK013: "A calendar books someone else on this schedule. Give them another schedule on that calendar first, or keep whose hours these are.",
  // Task R5a-3: a member's booking of a time the calendar does not offer (BK014 to BK018; the Book dialog asks "Book anyway?", EN373), a
  // cancelled appointment whose time was booked again (BK019, carry C181), and a time that has passed (BK020)
  BK014: "That time is outside the hours this calendar takes bookings.",
  BK015: "The business is closed that day.",
  BK016: "That is sooner than this calendar's notice allows.",
  BK017: "That is further ahead than this calendar takes bookings.",
  BK018: "This calendar is fully booked that day.",
  BK019: "That time was booked again after this appointment was cancelled. Book a new time instead.",
  BK020: "That time has passed. Choose a time from now on.",
  // Task R5a-3 fix round 1 (EN386 (1)), round 2 (m1): Record a past visit takes a visit that has ended
  BK021: "That visit has not ended yet. Record it once it is over, or book a time ahead.",
  // Task R5a-3 fix round 1 (M6): a change to an appointment that is neither the member's nor on a calendar they are on
  BK022: "Only its person, people on its calendar, and owners and admins can change this appointment.",
  // Task R5b-1: a member's booking of a time busy in the person's Google Calendar (never booked anyway)
  BK023: "That time is busy in Google Calendar. Pick another time.",
  // Task R5c-1: a reassign to someone who has another booking then, is busy in Google, is off or at their daily limit
  BK026: "That person is not free then. Choose someone else.",
  // fix round 1 (m9): turning on the personal calendar of someone who left the client (C193)
  BK027: "Its person no longer works on this client. Give the calendar to someone who does, then turn it on.",
  // Task R5d-1: paid bookings
  BK028: "To take a deposit when people book, connect Stripe or Authorize.net on the Connections page and choose it in Settings, Payments.",
  BK029: "Give the service a price before you ask for a deposit.",
  BK030: "This booking's service takes no deposit. Set one in Settings, Calendars, Services.",
  BK031: "First enter the state your business works in on Settings, Payments: its limit decides the deposit.",
  // Task R5d-2: repeating bookings
  BK032: "Check how it repeats: its days, its last day or its number of visits.",
  BK033: "A repeating booking takes no deposit yet. Book each visit on its own, or choose a service without a deposit.",
  BK034: "This appointment repeats already. Change it from its repeating booking.",
  BK035: "This appointment does not repeat.",
  BK036: "This calendar does not take repeating bookings.",
  // Task R5d-4: the client's own statuses
  BK037: "That status is no longer offered. Choose another.",
  BK038: "You have 20 statuses offered. Remove one you no longer use first.", // fix round 1 (m4): the control is Remove; Restore says it too
  BK039: "Another status already has this name.",
  // Audit Task 3: the audit functions (business_audit_start, the evidence trigger, business_audit_test_log and _observe)
  BA001: "Audits run in the agency's own account.",
  BA002: "This site asked not to be read.",
  BA003: "This month's audit limit is reached.",
  BA004: "An audit of this business is still running.",
  BA005: "Every gap needs its evidence.",
  // Audit Task 1: the healthcare guard on clients (private.refuse_healthcare_pack): a hipaa pack waits for the healthcare cell
  BA006: "This pack needs the healthcare setup first.",
  BA007: "A test result cannot be in the future or before the test.",
  // Task R6a-3 (Ruling EN414): the lead engine's light audits, 1,000 a month per agency (business_audit_light_start)
  BA008: "This month's light check limit is reached.",
  // Task AR-1 (AI readiness spec §14.4): the owner interview (business_audit_interview_save): never for a health business (any version of the
  // audit's pack holds hipaa), finished only with both confirmations, and only in Trifecta's own account or a demo agency's
  BA009: "The owner interview isn't offered for health businesses.",
  BA010: "Confirm the owner agreed to these questions first.",
  BA011: "Confirm this business is not a health provider first.",
  BA012: "The owner interview isn't offered in this account.",
  // Task AR-4a (carry C358): the freeze (business_audit_review) found the owner interview changed or cleared since the review read it
  BA013: "The owner interview changed while the report was being frozen. Check the preview and freeze it again.",
  // Task AU-1 (audit upgrade spec §8.1): a Found or a still-to-check item needs evidence of its own audit, as a gap does (the evidence trigger)
  BA014: "Every check needs its proof.",
  // Task R6a-1 (lead engine spec rev 8): prospecting (OB001) and open map data (OB018) in Trifecta's own account only (EN434); the run
  // moves (OB002-OB005, worded under EN429); Texas off until registration or counsel (OB017, EN416).
  // OB006-OB009 are reserved (EN428 C30): never assigned, so do not use them.
  OB001: "Prospecting runs only in the platform's own account.",
  OB002: "This run cannot make that move. Reload to see where it is now.",
  OB003: "Clear Check these before starting the run.",
  OB004: "This run cannot start yet: it needs a postal address, a valid sequence and, for email, an outreach mailbox that passed its latest seed test.",
  OB005: "This run has finished and cannot change. Duplicate it to run again.",
  // Task R6a-6 (spec "Phone rules"; EN416, EN419, EN425, EN428 C1): call_start's phone rules. A number that asked not to be called (OB013),
  // sales calls to Texas (OB016) and into Florida (OB019) while their settings are off; the national registry for sales calls (OB021 a
  // registered number, OB022 no list downloaded in the last 31 days) and calling hours for test and sales calls (OB023), codes the spec
  // left open.
  OB013: "This number asked not to be called.",
  OB016: "Sales calls to Texas need registration first.",
  OB017: "Texas is off: prospecting in Texas needs the platform's Texas registration or counsel's written confirmation first.",
  OB018: "Open map data is available to the platform's own account only.",
  OB019: "Sales calls into Florida wait for counsel's written answer.",
  OB021: "This number is on the national do-not-call list, so it is not called for sales. It can still be emailed.",
  OB022: "Sales calls to this area code wait for a do-not-call list downloaded in the last 31 days. An owner uploads it in Settings, Phone numbers.",
  OB023: "Prospecting calls go out from 8 a.m. to 9 p.m. where the business is. If its time zone is missing, set it on the contact.",
  // Task R6c-1 (EN428 C4): message_begin refuses an outreach email that is not the text of a passed check, has no mailbox or no footer
  OB010: "This email has not passed the checks.", // the spec's words (fix round 1, EN454 M3)
  // Task R6b-1 (EN424): the company-facts loader refuses a sending name with a listed word; R6c-3's send gate raises it too
  OB020: "Prospecting email needs a sending name with none of the restricted words. Check Settings → Data sources.",
  // Task R6b-2 (EN428 C5): outreach_draft_approve refuses an email that has not passed both checks; the generic approval refuses a
  // prospecting email, which is approved where both checks show.
  OB024: "This email can be approved once it passes the Rules check and the Fact check.",
  OB025: "Approve prospecting emails on the Prospecting page, where both checks show.",
  // Task R6c-2 (spec "Sending setup", the tenancy decision): the outreach domains and mailboxes on Settings → Sending. The next free code is OB029.
  OB026: "Connect mailboxes once the domain's records pass. Check the records again after adding them.",
  OB027: "Prospecting email never goes out from the account's main email domain. Add a separate domain for it.",
  OB028: "This domain has mailboxes, so it stays.",
  // Task R6c-3 (spec "The one gate"; EN428 C32; carry C225; EN453; EN460 R2): the gate's mailbox holds, a draft written for another
  // sender, Send by hand on an email no person approved, and runs that write prospecting email moved onto a version with no prospecting
  // email step. The next free code is OB032.
  OB011: "This mailbox is paused. A person resumes it on Settings → Sending.",
  OB015: "Prospecting email is off, or the outreach mailbox is not connected, cannot be read, or its mail could not be read for the last 30 minutes.", // EN472 W3
  OB029: "This email was written for another sender than the mailbox it goes from. Write it again for this mailbox.",
  OB030: "Approve this email before you send it.",
  OB031: "These contacts are in a prospecting email sequence, and the published version has no prospecting email step. Publish a version with one before you move them.",
  // Task R6c-4 (spec "Deliverability plan", Screen decision 12; EN461: lane 1 uses OB040 and up): the seed tests, Google's spam rate and
  // moving a paused mailbox's leads; fix round 2 (EN465): a gate-stopped mailbox, an address source's lift, an owner's domain decision.
  OB040: "Record where the email landed in each of the 8 seed inboxes: Inbox, Promotions or another tab, Spam, or Not arrived.",
  OB041: "A seed test is recorded for a connected outreach mailbox, for an email sent in the last 14 days.",
  OB042: "Enter Google's spam rate for a week that has ended, within the last 8 weeks: a number from 0 to 100, or tick that Google shows no number.",
  OB043: "Leads move only to a mailbox on the same domain that is connected, not paused or slowed, and has room today for each of them.",
  OB044: "Only the waiting leads of a paused or unreadable mailbox move: leads that were emailed, are still in their sequence and have not replied.",
  OB045: "This mailbox is not paused, so there is nothing to resume. Its signals keep counting.", // fix round 1 (EN463 D14)
  OB046: "Gate 1 stopped this mailbox's domain, or an owner retired it, so the mailbox is not resumed. An owner keeps or retires the domain on Sending today.",
  OB047: "This address source is not stopped, so there is nothing to lift.",
  OB048: "Only a domain that gate 1 stopped, and that is not retired, is kept or retired.",
  OB049: "Its address source is stopped, so its first email waits until an owner or admin lifts the stop on Sending today.", // fix round 3 (EN466 P1)
  // Task R6b-4 (spec "Voice, LinkedIn"; lane 2's range OB032-OB039, EN461; next free OB033): a LinkedIn note is marked sent only once both checks passed
  OB032: "This note can be marked sent once it passes the Rules check and the Fact check.",
  // R6b-4 fix round 1 (EN467): B4, Q3 a finding past 30 days; B11 a lead no longer waiting (lane 2's next free code is OB035)
  OB033: "This email quotes a fact that is out of date or no longer open, so it cannot be approved. Edit it to leave that fact out, or skip the lead.",
  OB034: "This lead is not waiting for its email any more: it was skipped, ended or already contacted. Reload to see where it is.",
  // Task R6d-1 (spec R6d "Reading"): a person's label on a reply; fix round 1 (EN468 Y6): lifting a stop the stop words read; fix round 2
  // (EN470 Z1, Z5): a lift only while nothing else asks for the block, and a mailbox reading the mail it missed. The next free lane 1 code is
  // OB053.
  OB050: "This is not one of this account's prospecting replies, so it has no label to change.",
  OB051: "This block stays. Only a stop the stop words read is lifted here, and only while nothing else asks to block the address: its unsubscribe link, another reply asking to stop, Do not contact, a bounce or an erasure. A stop a person labelled stays too.",
  OB052: "This mailbox is reading the mail it missed first. Sending from it starts again once that is done.",
  // Task R6d-2 (R6d-1 concern 5 and not built 3): a person's own email to a prospect; a follow-up waiting for the date a reply gave. The next
  // free lane 1 code is OB055.
  OB053: "This prospect is answered from Prospecting, Replies, from the mailbox that wrote to them. Once they book a call, you can email them from here. A prospect who booked and then cancelled cannot be written to from here yet.", // carry C250
  OB054: "Their reply asked us to wait, so the next email waits until the day after the date they gave.",
  // Task R6d-2 fix round (EN479 I3): an answer only to a positive reply, or to a not-now reply from the day it gave. The next free lane 1 code is OB056.
  OB055: "This reply asks for no answer now: an answer goes to a reply that is interested, wants a time or has a question, or to a not-now reply from the day it gave.",
  // Task R6e-1 (carry C233; weekly grading). The next free lane 1 code is OB059.
  OB056: "Only a failed gate 2 that waits for an owner's choice takes one. Reload the page to see the gate as it is now.",
  OB057: "No offer phrase went in this round's first emails, so there is no offer to change. Choose strength 4 or stop email instead.",
  OB058: "This suggestion was already used or ignored. Reload the page to see it.",
  // Task RXa-1 (spec rx-receptionist-spec.md §15.4): the receptionist's codes. RC003 has no fixed line: go-live (RXc-3) says what is missing.
  // RC016 is internal and RC019 for agency staff.
  RC001: "The receptionist isn't available for this kind of business.",
  RC002: "The receptionist comes with your plan's receptionist add-on.",
  RC004: "Approve the emergency script first.",
  RC005: "This month's receptionist minutes are used up.",
  RC006: "This month's receptionist limit is reached.",
  RC007: "Turn on calls for a number first.",
  RC008: "Pick who gets transferred calls first.",
  RC009: "Answers can't hold prices, links or promises.",
  RC010: "The knowledge base is full. Remove something first.",
  RC011: "Only pages on your own website can be added.",
  RC012: "That field isn't on the receptionist's list.",
  RC013: "That workflow isn't on the receptionist's list.",
  RC014: "Owners and admins only.",
  RC015: "That number is blocked.",
  RC016: "Texts need the caller's yes first.",
  RC017: "Confirm this business is not a health provider first.",
  RC018: "Your plan needs a monthly receptionist minutes limit first.",
  RC019: "Texts need the texting campaign to list phone-call sign-ups first.",
  RC020: "Emergency alerts need texting for your team, and a checked cell for each on-call person, first.",
  // Task RXb-3 (internal, kept with the session's actions): a field write or workflow start the database refused
  RC021: "The receptionist can't change this caller's record.",
  RC022: "That value can't be saved in this field.",
  RC023: "This call has ended.",
  // Task RXb-1 (internal, kept on the session's actions): a booking the database refused
  RC024: "That calendar isn't on the receptionist's list.",
  RC025: "A visit with a deposit is booked on the booking page.",
  RC026: "This call already booked a visit.",
  // Task RXb-2 (internal, kept on the session's actions): a text on a call the database refused (the caller then hears it can't be texted now)
  RC027: "Texts go only to a caller whose number is confirmed.",
  RC028: "There is no link to send for that request.",
  // RXb-2 fix round 1 (EN556 I1, N5; internal)
  RC029: "Texts on a call go only through the phone account the call came in on.",
  RC030: "A visit at the caller's address needs the address first.",
  // Task DS-2 (demo-sprint-spec.md §2): the demo line (demo_prospect_save and _live, demo_chat_begin, receptionist_message_take)
  DM001: "Only an agency owner can set up the demo line.",
  DM002: "This client has no demo line.",
  DM003: "This call already took a message.",
  DM004: "This demo has used its 100 chats. Start a new prospect for more.",
  // grant workspaces (grants Task 1): the grant_workspace_* functions
  GR004: "Only owners and admins can do this for grants.",
  GR005: "This person is not assigned to this client account.",
  // grant documents (grants Task 2): grant_document_link and the upload binding, the company trigger, the unscanned-file rule (GR009 is
  // the documents tab's own refusal, Task 11)
  GR001: "This document belongs to another company or to none.",
  GR002: "A document linked to a grant workspace cannot change company.",
  // grant retention (grants Task 4): the delete guards and grant_dispose_confirm (a legal hold, an unknown or later keep-until date)
  GR003: "This company has grant documents that must still be kept.",
  GR009: "This file has not been scanned for malware. Choose Read it anyway to continue.",
  GR010: "Your agency does not read files that have not been scanned for malware.",
  // Task 11 fix round 1: Try again on a grant upload whose file has not arrived (grant_document_retry)
  GR011: "This upload has not finished. If it stopped, upload the file again.",
  // fix wave B (carry, Task 11): the Documents tab's refusals by code (grant_document_link, _read_unscanned, _begin and _retry)
  GR014: "This grant workspace is archived. An owner or admin can restore it.",
  GR015: "This document was disposed of under the retention schedule.",
  GR016: "ID documents, credit reports, credit repair files and consent records are never grant evidence.",
  GR017: "Only owners, admins and staff with vault access can use an existing vault document as grant evidence.",
  GR018: "This file needs no choice: it is read as it is, or never read.",
  GR019: "This document has nothing to read again. Open Documents again to see where it stands.",
  GR020: "This document is being read now. Try again in a minute.",
  // grants Task 13: grant_requirement_review_approve (GR007, GR012, GR013) and the test-data guard on grant_opportunities (GR008)
  GR007: "This review cannot be approved while official documents are missing.",
  GR008: "Test data can only be written by the seed scripts.",
  GR012: "Approve or reject each staff or drafted rule on this grant before approving the review.", // Phase 3 Task 25: drafted rules too
  GR013: "This grant changed after the review was saved. Save the review again before approving it.",
  // grants Task 20: grant_application_start on a record that is certainly closed (Task 14's deadline rule)
  GR006: "This grant is closed.",
  // fix wave C (controller addition 1): the application, judgement and retention refusals by code, never by message text
  GR021: "This grant was not found. Open the Grant Finder again.",
  GR022: "Write the note in the length shown, with no ID or card number.",
  GR023: "This rule is no longer on the grant. Open the application again.",
  GR024: "This application has ended or its grant has closed, so its judgements can no longer change.",
  GR025: "This retention rule was not found. Open Retention again.",
  GR026: "This document was not found. Open Retention again.",
  GR027: "This grant application was not found. Open Retention again.",
  // fix wave C (L5): staff's fourth Try again on one document in a UTC day (grant_document_retry); owners and admins are not capped
  GR028: "Try again was used 3 times on this document today. An owner or admin can try again now, or you can try again tomorrow.",
  // grant intelligence Phase 3 (ruling P3-12)
  GR029: "This source has not been approved for use yet. The platform owner approves it on the Sources page.",
  GR030: "Only the platform owner can do this.",
  GR031: "These words were not found in the official document. Copy the sentence exactly as it is written.",
  GR032: "This item has no recorded license, so its text cannot be stored or used.",
  GR033: "This research changed after the review was saved. Open it again before approving.",
  GR034: "This customer is not eligible for this grant, so strategy work cannot start.",
  GR035: "This brief is out of date. Build it again before approving it.",
  GR036: "This brief cannot be approved as Proceed yet. The page lists what is still open.",
  GR037: "Tell the client that this grant may pay for our services, and record it, before this step.",
  GR038: "A second person must review this before it goes to the client.",
  GR039: "A program can be marked open only with its official page, the sentence that says it is open, and the date you saw it.",
  GR040: "Record who confirmed this, and how, before going on.",
  GR041: "Reviewer comments are kept but not read. Reading them needs the client's signed permission and is not switched on yet.",
  GR042: "This page may not be checked automatically (its robots file or terms say so). Check it by hand.",
  GR043: "This funder does not accept applications written by AI. Strategy, outlines and review are available; drafting sections is not.",
  GR044: "Remove the promise or the odds. We never promise an award or give odds of one.",
  GR045: "This item was reported by another site. Check it on the official page before it is used.",
  GR046: "This funder's rule on AI-written text has not been recorded. Find it in the funder's documents and record it before drafting sections.",
  // residual E1: grant_check_save (service role only) refuses an Eligible check the engine could not have reached
  GR047: "This check cannot be saved as Eligible without an approved, complete review of the grant as it is now. Check eligibility again.",
  // Phase 5 (agency operations, spec §5.10): every code GR501 to GR518, words exactly as the spec
  GR501: "Choose a person who works on this customer's grants.",
  GR502: "This grant has no fixed deadline, so dates cannot be planned from it. Add each date by hand.",
  GR503: "This file is still being checked. Try again in a minute.",
  GR504: "A newer version replaced this one. Use the newest version.",
  GR505: "The client must approve this exact version in writing before it can be submitted.",
  GR506: "Attach the client's written approval: the signed form, or their email saved as a PDF.",
  GR507: "The person approving must be a contact at this customer's company.",
  GR508: "Enter the funder's confirmation number or attach the receipt.",
  GR509: "This application has not been submitted yet.",
  GR510: "Attach the funder's notice (the award or decline letter or email).",
  GR511: "Enter the amount awarded.",
  GR512: "This application is being prepared outside the platform, so the strategy steps do not apply.",
  GR513: "This customer must be eligible for the grant as it is now before writing starts. Check eligibility again.",
  GR514: "The approver must confirm they can approve for the company.",
  GR515: "Only a signed form, a saved email or an e-signature counts as approval.",
  GR516: "Some required documents are not ready. Add a note saying why it can go ahead anyway.",
  GR517: "A closeout needs the award recorded first.",
  GR518: "Approve this version inside the agency first.",
  GR519: "The follow-up date is before the client submitted the application. Choose a date after the submission.", // stage 2 (T9 M3)
  // bridge B1 (spec 2026-11-24): checklist items from the funder's approved research
  GR520: "Approve this grant's funder research before adding its rules to the checklist.",
  GR521: "This grant's funder research is test data. Add the funder's rules to a live application by hand.",
  // Phase 3 Task 15 fix round 1 (ruling T15-h): an allowed or disclosure rule cited from a link_only document, whose text is never stored
  GR048: "This document's text is not stored, so the quote cannot be checked. Only a rule that limits AI can be recorded from it.",
  // Phase 3 Task 28c fix round 1 (ruling T28c-a): grant_profile_review_approve, for a review saved without the licence tick (spec §8.3 step 3)
  GR049: "Tick that each source is the funder's own document, then save the review before approving.",
  // Phase 3 Task 29 fix round 1 (ruling T29-a (b) and M-3): grant_brief_request, when the agency has not approved the grant's current research,
  // and when a live grant's approved research is test data
  GR050: "Approve this grant's funder research before building a strategy brief.",
  GR051: "This grant's funder research is test data. Build briefs from live research only.",
  // Phase 3 Task 39 (ruling T39-a): grant_consent_record, for every input it refuses
  GR052: "This permission cannot be recorded. Choose the client's signed permission form from this customer's documents, and confirm the client received this as the applicant.",
  // Phase 3 Task 42a (Gate 3C I-6): grant_profile_item_add, for a statement naming one of the agency's customers that its checked quote does not
  GR053: "Write only what the funder's document says. This statement names one of your customers.",
  // Phase 4: the grant writer (writer spec §16.6; GR100 to GR149 reserved)
  GR100: "The research for this application is not ready for writing. Open the Strategy page to see what is missing.",
  GR101: "The research changed since this text was written. Take the new research before going on.",
  GR102: "Test data cannot be released to the client or exported as a client package.",
  GR103: "Confirm the application plan before writing sections.",
  GR104: "A section is over the funder's limit. Shorten it before going on.",
  GR105: "Some sentences are not linked to a verified source, or a required section has no text. Fix them before going on.",
  GR106: "Some text still says information is needed. Fill it in or remove it before going on.",
  GR107: "Every budget line needs an amount and where the amount comes from.",
  GR108: "The budget total is outside the award range the funder states.",
  GR109: "Run the internal review on the current text before this step.",
  GR110: "Resolve every critical review finding before this step.",
  GR111: "Build the client package from the current text, and let it pass every check, before releasing it to the client.",
  GR112: "A grant professional's review, or an owner's or admin's waiver of each listed point, is needed before approval.",
  GR113: "Only an owner or admin can do this.",
  GR114: "This funder's rule does not allow AI-written text. Rewrite the marked sections by hand.",
  GR115: "This export can no longer be rebuilt exactly. Create a new export.",
  GR116: "The PDF cannot show some characters in this text. Replace them, or export DOCX only.",
  GR117: "This source is not part of the research this text was written from.",
  GR118: "The funder's documents we read list no application questions or criteria. Add them on the Funder research page before planning.",
  GR119: "Tick each item that must be checked by hand before approval.",
  GR120: "Writing cannot start yet: the research handoff is not switched on in this build.",
  // Phase 3 Task 43a fix round 1 (M-4): grant_program_verify, for a program's quote over 30 words (Open's own evidence keeps GR039)
  GR054: "A quote from a program's page can be up to 30 words. Paste the part that says this.", // FR-3 (L51): the fields' hint says the same
  // Phase 3 Task 43a fix round 1 (M-8): the program writers, for a staff note naming one of the agency's customers
  GR055: "A note on a program is read by everyone in your agency. Leave out the customer's name.",
  // Phase 3 Task 43b fix round 1 (I-2): grant_opportunity_review, for an Upcoming staff grant without its evidence (Open keeps GR039)
  GR056: "A program can be marked upcoming only with its official page, the sentence that gives its dates, and the date you saw it.",
  // Phase 3 Task 48a fix round 1 (m-3): grant_watched_page_add, for a grant that is not a staff program (its own source's sync checks it)
  GR057: "A public grant is checked by its own source's sync. Watch a program staff verified, or a list of programs.",
  // Phase 3 final review I-1 (b): grant_brief_request, while a re-check of the application is queued or running (it saves a new check)
  GR058: "Being recalculated. Try again in a minute.",
  // Phase 3 FR-2 (security review L-4): a removal note, an AI rule's replace note or a knowledge item's summary note naming one of the agency's
  // customers (every owner, admin and staff member of the agency reads them)
  GR059: "This note is read by everyone in your agency. Leave out the customer's name.",
  // C609: a demo prospect saved outside our own agency before C608 never goes live and starts no chat
  DM005: "The demo line is not available for this agency.",
  // C609: the page and Start, before anything is made, for an owner of any agency but our own (demo_line_open)
  DM006: "The demo line is only for the platform's own agency, so it is not available for your agency.",
  // AIO-1 B3: every model door refuses while an owner or admin has turned AI off for the client
  AI001: AI_OFF_WORDS,
  // AIO-1 fix round 1, item 12: one AI job off (ai_run_begin, message_begin, ai_suggestion_store, receptionist_live); a door's own refusal
  // names its job (JOB_OFF_WORDS)
  AI002: "An AI job this needs is off for this client. An owner or admin can turn it back on in Settings, AI.",
  // AIO-1 Part B (B2): the standing rules (ai_rule_add, ai_rule_change)
  AI003: "A client keeps at most 30 rules, and 30 waiting to be confirmed. Delete one first.",
  AI004: "This rule was not found. It may have been deleted.",
  AI005: "A rule is one line of 1 to 200 characters.",
  ...JOB_OFF_WORDS,
};

// Plain messages only: the database error text is never passed on to the user.
export function dbFailure(error: DbError, what: string): ActionError {
  if (error.code && Object.hasOwn(CODE_MESSAGES, error.code)) return fail(CODE_MESSAGES[error.code]!);
  if (error.code === "42501") return fail("You do not have access to this client. Sign in again with MFA and retry.");
  if (error.code === "23503") return fail("A linked record does not exist for this client.");
  if (error.code === "23505") return fail("That already exists.");
  // The code only (SEC-1): a database's message can quote a value too (a check or a raise names it), so no text goes to the logs.
  console.error(`could not ${what}`, { code: error.code });
  return fail(`Could not ${what}. Please try again.`);
}

// The generated types call every argument of client_plan_set a string; p_ai_tier is null for "no AI add-on of its own" (the plan's tier, if it
// has one, applies). One narrowing assertion here, for every caller.
type PlanSetArgs = Database["public"]["Functions"]["client_plan_set"]["Args"];
export const planSetArgs = (args: Omit<PlanSetArgs, "p_ai_tier"> & { p_ai_tier: string | null }): PlanSetArgs => args as PlanSetArgs;

// The id of the first row a write returned. No row means the id is not the caller's to change (or does not exist).
export function writtenId(rows: { id: number }[] | null, error: DbError | null, what: string, notFound: string) {
  if (error) throw dbFailure(error, what);
  const row = rows?.[0];
  if (!row) throw fail(notFound);
  return { ok: true, data: { id: row.id } } as const;
}

// Drops fields the caller left out (undefined) so an update sends only what changed; null still clears a column.
export function changes<T extends Record<string, unknown>>(row: T): Partial<T> {
  const set = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)) as Partial<T>;
  if (Object.keys(set).length === 0) throw fail("Nothing to change.");
  return set;
}

// ---------------------------------------------------------------- input and session

// Task SEC-1: the signed-in user of a full MFA session (aal2), from the session's verified claims. Row-level security asks for aal2 too, but
// an action may go on with the service role once its member checks pass, so every entry point that resolves a user asks here first.
export const MFA_WORDS = "Sign in again with the code from your authenticator app, then try again.";
export async function sessionUserId(supabase: Supabase): Promise<string> {
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims.sub) throw fail("Sign in to continue.");
  if (data.claims.aal !== "aal2") throw fail(MFA_WORDS);
  return data.claims.sub;
}

// Validates the input, then resolves the signed-in user (aal2). Failures end the action through `attempt`.
export async function begin<S extends z.ZodType>(schema: S, input: unknown) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[issue.path.join(".")] ??= issue.message;
    throw invalid(fieldErrors);
  }
  const supabase = await createServerSupabase();
  return { data: parsed.data as z.output<S>, supabase, userId: await sessionUserId(supabase) };
}

// ---------------------------------------------------------------- input fields

export const recordId = (message = "Invalid id") => z.int({ error: message }).positive(message);
export const idOnly = z.object({ id: recordId() });

// QF-3 SI2 (fix round 1): direction controls out first, as blankText does
export const requiredText = (message: string, max = 200) =>
  z.string().overwrite(stripBidi).trim().min(1, message).max(max, `Use ${max} characters or fewer`);

// Blank becomes null, so a form can clear a column. QF-3 SI2: direction controls are taken out first, so a name can never draw as another.
export const blankText = (max: number) =>
  z.string().overwrite(stripBidi).trim().max(max, `Use ${max} characters or fewer`).transform((v) => v || null);
export const optionalText = (max = 200) => blankText(max).nullish();

export const phone = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const e164 = value && normalizePhone(value);
    if (value && !e164) ctx.issues.push({ code: "custom", message: "Phone not valid", input: value });
    return e164 || null; // stored as E.164
  })
  .nullish();

export const email = z
  .string()
  .trim()
  .refine((v) => v === "" || (v.length <= 254 && z.email().safeParse(v).success), "Email not valid")
  .transform((v) => v || null)
  .nullish();

export const teamMember = z.guid({ error: "Not a team member" }).nullish();

// A real calendar day as YYYY-MM-DD, as the date column reads it (the column has no year 0).
export const isDay = (text: unknown): text is string => typeof text === "string" && text >= "0001-01-01" && z.iso.date().safeParse(text).success;
// Blank is null.
export const anyDay = z
  .string()
  .trim()
  .refine((t) => t === "" || isDay(t), "Use a date")
  .transform((t) => t || null);
// Before 2200; blank is null.
export const BEFORE_2200 = "Use a date before 2200";
export const optionalDay = z
  .string()
  .trim()
  .refine((t) => t === "" || isDay(t), "Use a date")
  .refine((t) => t === "" || t < "2200-01-01", BEFORE_2200)
  .transform((t) => t || null);

// Dollars as typed ("5,000" and "$5000.50" read as dollars) to integer cents; blank is null. `example` is the amount named in the message.
export const optionalDollars = (example = "5000") =>
  z
    .string()
    .trim()
    .transform((text, ctx) => {
      if (text === "") return null;
      const cents = toCents(text.replace(/^\$/, "").replaceAll(",", ""));
      if (cents === null || cents > MAX_VALUE_CENTS) ctx.issues.push({ code: "custom", message: `Enter an amount like ${example} or ${example}.50`, input: text });
      return cents;
    });

// A whole number from min to max as typed; blank is null.
export const optionalWhole = (min: number, max: number) =>
  z
    .string()
    .trim()
    .transform((t, ctx) => {
      if (t === "") return null;
      if (!/^\d{1,9}$/.test(t) || Number(t) < min || Number(t) > max) ctx.issues.push({ code: "custom", message: `Enter a whole number from ${min} to ${max}`, input: t });
      return Number(t);
    });

export const customInput = z.record(z.string(), z.unknown()).optional();

// Trimmed, non-empty, no repeats.
export const tagList = (max: number) =>
  z
    .array(z.string().trim().min(1, "Enter a tag").max(50, "Use 50 characters or fewer"))
    .max(max, `Use ${max} tags or fewer`)
    .transform((tags) => [...new Set(tags)]);

// Intl lists canonical zones only, and "UTC" (the clients.timezone default) is not one of them.
const timeZones = new Set([...Intl.supportedValuesOf("timeZone"), "UTC"]);
export const timeZone = z.string().refine((tz) => timeZones.has(tz), "Choose a valid time zone");

// ---------------------------------------------------------------- checks that need the database

// The tags a typed tag may already be (Task QF-2, review I1): the client's tag options, then the tags its contacts carry
// (client_tags_in_use, A to Z, at most 500), so a word tag already in use from a GoHighLevel import, the booking page or the lead webhook is
// that tag, never a second key that reads the same. tagKeys takes the first whose words match.
export async function clientTags(supabase: Supabase, clientId: number): Promise<string[]> {
  const [client, inUse] = await Promise.all([
    supabase.from("clients").select("tag_options").eq("id", clientId).maybeSingle(),
    supabase.rpc("client_tags_in_use", { p_client_id: clientId }),
  ]);
  if (client.error) throw dbFailure(client.error, "read the client's tags");
  if (inUse.error) throw dbFailure({ code: inUse.error.code }, "read the tags in use");
  return [...(client.data?.tag_options ?? []), ...(inUse.data ?? [])];
}

// Owners and assignees must be able to reach the client (spec §7.9): an owner or admin of the client's agency, or staff assigned to
// the client.
async function teamErrors(supabase: Supabase, userId: string, clientId: number, people: Record<string, string | null | undefined>) {
  // The caller needs no lookup: a write by someone who cannot reach the client is refused by row-level security anyway.
  const others = Object.entries(people).filter((entry): entry is [string, string] => !!entry[1] && entry[1] !== userId);
  if (others.length === 0) return {};
  const { data: client, error } = await supabase.from("clients").select("agency_id").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "check the agency team");
  if (!client) throw fail("Client not found.");
  const ids = others.map(([, user]) => user);
  const [members, assigned] = await Promise.all([
    supabase.from("agency_members").select("user_id, role").eq("agency_id", client.agency_id).in("user_id", ids),
    supabase.from("client_assignments").select("user_id").eq("client_id", clientId).in("user_id", ids),
  ]);
  if (members.error) throw dbFailure(members.error, "check the agency team");
  if (assigned.error) throw dbFailure(assigned.error, "check the agency team");
  const assignedIds = new Set((assigned.data ?? []).map((a) => a.user_id));
  const onTeam = new Set(
    (members.data ?? []).filter((m) => m.role === "owner" || m.role === "admin" || assignedIds.has(m.user_id)).map((m) => m.user_id),
  );
  return Object.fromEntries(others.filter(([, user]) => !onTeam.has(user)).map(([field]) => [field, "Not a team member for this client"]));
}

// Throws a field-error response for every person in `people` who is not a team member.
export async function checkTeam(supabase: Supabase, userId: string, clientId: number, people: Record<string, string | null | undefined>) {
  const errors = await teamErrors(supabase, userId, clientId, people);
  if (Object.keys(errors).length > 0) throw invalid(errors);
}

const isAdminRole = (role: string | undefined) => role === "owner" || role === "admin";

// Task DS-9 (C541): a typed demo client (a demo prospect's) calls and messages no one. Every call and send action asks first, as the member
// (client_is_demo: any role that reaches the client), so nothing is made or sent before the refusal; the send gate blocks it too (DEMO_CLIENT).
export async function refuseDemo(supabase: Supabase, clientId: number): Promise<void> {
  const { data, error } = await supabase.rpc("client_is_demo", { p_client_id: clientId });
  if (error) throw dbFailure(error, "read the client");
  if (data) throw fail(DEMO_WORDS.refused);
}

// Ends the action with ADMIN_ONLY unless the caller owns or administers the client's agency. Both reads go through row-level security,
// so a client the caller cannot see (or a session without MFA) is refused the same way. The database enforces the same rule; this
// check stops an action before it calls anything else (GHL, the service role).
export async function requireClientAdmin(supabase: Supabase, userId: string, clientId: number): Promise<void> {
  const { data: client, error } = await supabase.from("clients").select("agency_id").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "check your role");
  if (!client) throw fail(ADMIN_ONLY);
  const { data: member, error: memberError } = await supabase
    .from("agency_members")
    .select("role")
    .eq("agency_id", client.agency_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (memberError) throw dbFailure(memberError, "check your role");
  if (!isAdminRole(member?.role)) throw fail(ADMIN_ONLY);
}

// The agency the caller owns or administers, for agency-level actions (the Team page). Staff memberships elsewhere do not count, so a
// user who owns one agency and is staff in another gets their own agency.
export async function requireAgencyAdmin(supabase: Supabase, userId: string): Promise<{ agencyId: number }> {
  const { data, error } = await supabase.from("agency_members").select("agency_id, role").eq("user_id", userId);
  if (error) throw dbFailure(error, "check your role");
  const administered = (data ?? []).filter((m) => isAdminRole(m.role));
  if (administered.length === 0) throw fail(ADMIN_ONLY);
  if (administered.length > 1) throw fail("Your account administers more than one agency, which is not supported yet.");
  return { agencyId: administered[0]!.agency_id };
}

const RECORDS = {
  contact: { table: "contacts", label: "Contact" },
  company: { table: "companies", label: "Company" },
  opportunity: { table: "opportunities", label: "Opportunity" },
} as const;

type References = {
  clientId: number;
  object: keyof typeof RECORDS;
  /** The custom values from the input; undefined leaves the stored values alone. */
  custom?: Record<string, unknown>;
  /** Users that must belong to the client's agency team, keyed by the input field they came from. */
  people?: Record<string, string | null | undefined>;
  /** The id of the record being updated. Its `custom` is then merged over the stored values (ruling 22). */
  updating?: number;
};

// Validates `custom` against the client's field definitions for `object` (spec section 5) and checks that every
// user in `people` is a team member. Throws one field-error response covering all problems; otherwise returns the
// custom value to store (undefined when `custom` was not given).
export async function checkReferences(
  supabase: Supabase,
  userId: string,
  { clientId, object, custom, people = {}, updating }: References,
): Promise<Record<string, Json> | undefined> {
  const fieldErrors: Record<string, string> = {};
  let value: Record<string, Json> | undefined;
  if (custom) {
    let stored: Record<string, unknown> = {};
    if (updating !== undefined) {
      const { table, label } = RECORDS[object];
      const { data: row, error } = await supabase.from(table).select("custom").eq("client_id", clientId).eq("id", updating).maybeSingle();
      if (error) throw dbFailure(error, `check the ${object}`);
      if (!row) throw fail(`${label} not found.`);
      stored = isRecord(row.custom) ? row.custom : {};
    }
    const { data: defs, error } = await supabase
      .from("field_definitions")
      .select("key, label, type, options, required")
      .eq("client_id", clientId)
      .eq("object", object);
    if (error) throw dbFailure(error, "check the custom fields");
    const result = updating === undefined ? validateCustom(defs ?? [], custom) : mergeCustom(defs ?? [], stored, custom);
    if (result.ok) value = result.value as Record<string, Json>; // validation only produces JSON values
    else for (const [key, message] of Object.entries(result.errors)) fieldErrors[`custom.${key}`] = message;
  }
  Object.assign(fieldErrors, await teamErrors(supabase, userId, clientId, people));
  if (Object.keys(fieldErrors).length > 0) throw invalid(fieldErrors);
  return value;
}
