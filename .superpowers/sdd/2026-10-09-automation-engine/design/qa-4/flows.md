# QA-4 phase A: the flow map (2026-11-12)

Read from lane 1 (`feat/automation-engine` at `acafe75b`, which is QF-6's fix on top of `cd3c3b0a`) with file reads and `git grep` only. No app,
browser, database or subagent was used. Every file:line below was read at `acafe75b`.

**How to read it.**
- Paths under `src/` are as written. A bare migration name (for example `signing_handoff_fixes.sql:159`) is the newest body of that function, under
  `supabase/migrations/` (the file names carry their timestamp; the short name is enough to find it).
- "Event" is the workflow trigger kind the step emits. "In builder: yes" means the trigger is in the catalog (`src/lib/automation/catalog.ts:584-848`,
  `src/lib/connectors/webhooks/spec.ts:21`, `src/lib/connectors/google/spec.ts:146`, `src/lib/payments/spec.ts:192`, `src/lib/connectors/stripe/spec.ts:77`)
  and in the picker (`src/lib/automation/trigger-picker.ts:12-60`). "Goal only" means a workflow can wait for it but cannot start on it
  (`src/lib/automation/definition.ts:19-37`).
- "Told" is who learns of the step without opening the record: an in-app alert (`notification_add`), an email or text to staff, an email or text to
  the contact, or an unread badge. "Nobody" means none of these.
- Ready-made workflows come with every pack **switched off** (`src/lib/packs/describe.ts:205`). Where a step depends on one, the map says "(workflow, off
  by default)".

## 0. Totals

| | Count |
|---|---|
| Journeys | 16 |
| Steps mapped | 157 |
| Gaps | 27: 13 Broken, 10 Confusing, 4 Missing (parity) |
| QA-3 rows that already cover a mapped step | 21 (section 4.3). None of the 27 gaps repeats one; 12 of them can ride in a QA-3 round that owns the same files |
| Product rules (offers by email to businesses only, lender names after consent, no commission to a client) | No break found on any step. The lender-name break QA-3 found is fixed by QF-6 at `acafe75b` (`src/lib/vault/link.ts`) |

## 1. The journeys

| Id | Journey | Who walks it |
|---|---|---|
| J1 | A new lead arrives, from each door, to its first reply, deal and workflow | Contact, staff |
| J2 | Booking: booked, confirmed, reminded, moved or cancelled, attended or no-show, follow-up | Contact, staff |
| J3 | Selling: estimate, accepted, invoice, paid or failed, receipt, deal Won, review request | Contact, staff |
| J4 | Signing (Renan's example), traced end to end | Signers, staff |
| J5 | Funding: application to renewal | Applicant, staff, lender (outside) |
| J6 | Conversations: text, email or call in, inbox, reply, history, missed call, voicemail | Contact, staff |
| J7 | Reviews: asked, left, answered | Contact, staff |
| J8 | Workflows: trigger, steps, approval, failure, who is told | Staff, owners |
| J9 | Win-back: started, sent, reply, booking | Staff, contact |
| J10 | Tasks: made by hand or by a workflow, assigned, due, done | Staff |
| J11 | A new client business: made, pack, settings and connections, first users, first lead | Agency owner |
| J12 | A team member: invited, signs in, authenticator, access, removed | Owner, member |
| J13 | Agency work: audit, prospecting, outreach, reply, booked, proposal, becomes a client, results, billing | Agency staff, prospect |
| J14 | The client's funding portal (`/d/`) | Applicant |
| J15 | Every other public page a contact or signer takes | Contact, signer |
| J16 | Partners: referral, commission, partner portal (added; not in the brief's list) | Partner, staff |

## 2. The maps

Columns: **Step** · **Starts at** (page or trigger; action, route or function) · **Record** made or changed · **Shows** (page and component) ·
**Told** · **Event** (in builder?) · **Next step offered**.

### J1. A new lead arrives

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Webhook, Zapier, Make, n8n, Google Ads lead form (the "website form" door: there is no form builder, see FLOW-024) | `src/app/api/hooks/in/[publicId]/route.ts:188` → `webhook_delivery` (`lead_source_presets.sql:55`) | Contact made or matched through `import_contacts` (email, then phone); consents; event | Contacts list, "New leads" (imported_at cleared, `lead_source_presets.sql:95`) | Nobody, unless Speed to lead is on (workflow, off by default: `packs/shared/workflows.json` `speed_to_lead`) | `lead.received` (yes) for a lead source, else `webhook.received` (yes), `lead_source_presets.sql:133`; never `contact.created` (`:93`) | None on any page; the workflow makes the deal and the task |
| 2 | Same lead: owner | — | Contact owner stays empty | — | — | — | Owner only by hand (`src/components/owner-form.tsx`), the inbox's Assign, or the Assign step (`engine_other_workflows.sql:206`). See FLOW-017 |
| 3 | Same lead: first reply | Speed to lead's email and text (transactional) | Messages | Contact timeline, Conversations | Contact by email and text | — | — |
| 4 | Same lead: deal and task | Speed to lead's `create_deal` and `create_task` | Deal in the first pipeline; a task **with no assignee** | Deal board; the task only on the contact page | In-app alert to the owner, else owners and admins (`src/lib/automation/executors.ts:66-78`) | `opportunity.stage_entered` (yes) | The task is on nobody's My tasks (FLOW-001) |
| 5 | Inbound text from a new number | Twilio or GoHighLevel inbound → `handleInboundSms`, `src/lib/connectors/sms-inbound.ts:153` (`contactFor` :258) | Contact (source "Text message", a lead); inbound message; AI reply queued (:209) | Conversations (unread badge, `conversations.sql` trigger); contact timeline | Unread badge | `message.replied` only (:193); no `lead.received`, no `contact.created` (engine.bulk, `import_contacts_lead.sql:34`) | Reply in the inbox. Speed to lead never starts (FLOW-003) |
| 6 | Inbound email from a new address | Resend inbound, `src/lib/connectors/resend/inbound.ts:133` (contact :102-125) | Contact (source "Email"); inbound message | Conversations, timeline | Unread badge | `message.replied` only (:202) | As step 5 (FLOW-003) |
| 7 | Inbound call from a new number | `src/app/api/hooks/twilio/voice/[step]/route.ts:367` (`contactFor`, "Phone call") → `call_record` (`receptionist_fields.sql:38`) | Contact; call; activity (`:63` of the function) | Conversations ("Missed call", "Voicemail"), timeline call row | Unread badge for a missed call or voicemail; the browser rings the members on duty | `call.missed` (yes) if unanswered; an answered call emits nothing until someone picks an outcome (`call.outcome`, yes) | Missed-call text back (workflow, off by default) |
| 8 | Booking page, new booker | `src/app/(public)/b/[client]/[calendar]` → `booking_page_book` (`appointment_series.sql:1186`) | Contact (or match); consents; appointment through `appointment_book` (`round_robin_groups.sql:484`) | Calendar, contact's Appointments | Staff alert (J2 step 1) | `contact.created` (yes) for a new person (`appointment_series.sql:1303`), `appointment.booked` (yes); no `lead.received` | Contact owner not set although round robin chose a person (FLOW-017) |
| 9 | Booking page, partial lead (left before booking) | `booking_page_lead` (`booking_page.sql`) | Contact marked as a booking lead; a task | Contact page task list | Nobody (task has no assignee) | None (`trifecta.booking_lead` stops `contact.created`, `prospecting_screens.sql:31`) | FLOW-001 |
| 10 | Calendly or Cal.com booking | `src/lib/connectors/booking.ts:40` | Contact (import, lead); appointment | Calendar | Staff alert (appointment trigger) | `contact.created` (yes, :90-91), `appointment.booked` (yes) | — |
| 11 | CSV or GoHighLevel import | `src/app/(app)/clients/[clientId]/contacts/import/page.tsx:113` → `importCsvChunk` (`src/lib/actions/import.ts:17`) | Contacts made or updated, silently (engine.bulk) | Contacts list | Nobody | None by design (EN35) | Only counts: "N created, N updated" (`import/page.tsx:233-249`); no link to them, no "start a workflow" (FLOW-019) |
| 12 | Online funding application | `src/app/(public)/apply/[client]` → `submitIntake` (`src/lib/funding/intake-server.ts:64`) → `funding_intake_submit` (`funding_f1_intake_fix_3.sql:9`) | Contact (:101), deal in New Application **with no owner** (:105), document link, held consents, activity | Funding HQ "N new applications" (`src/lib/funding/hq.ts:432-443`), deal board | Applicant: the continue email. Staff: nobody | `contact.created` (yes), `opportunity.stage_entered` (yes); no `lead.received` | J5 (FLOW-008, FLOW-018) |
| 13 | Funding application taken by phone | `src/components/funding/apply/staff-form.tsx` | Company, contact, deal (no owner, $0: QA-3 row 16) | Deal page | — | `contact.created`, `opportunity.stage_entered` | QA-3 rows 4 and 16 (QF-10) |
| 14 | Partner referral | Partner portal form or link → `partner_referral_submit` (`partner_carries.sql:69`) | Deal (or claim on an existing contact) | Partner page, deal board | Staff alert (`partner_referrals_review.sql`) | `referral.received` (yes) | J16 |
| 15 | Prospect replies to outreach | Gmail poll → `outreach_replies.sql` | Inbound email on the lead's contact; label | Prospecting Replies, Conversations | Unread badge | `message.replied` (yes) for a person's reply | J13 |
| 16 | Added by hand | Add contact (`src/lib/actions/contacts.ts:55`) | Contact | Contacts | — | `contact.created` (yes) | Duplicate choice only in Add contact (QA-3 row 4) |

### J2. Booking

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Booked (page, one-time link, staff Book dialog, Calendly) | `booking_page_book` (`appointment_series.sql:1186`); Book dialog `src/components/calendars/book-dialog.tsx`; `/b/t/[token]` | Appointment (assigned person by round robin); booking confirm token | Calendar, contact's Appointments (`contacts/[contactId]/page.tsx:486-493`); no "Booked" line (QA-3 row 35) | Assigned person and opted-in calendar members: in app, then email (booked and cancelled on by default) or text (`appointment_alerts`, `appointment_statuses.sql:404`; settings `staff_alerts.sql`) | `appointment.booked` (yes, `appointment_statuses.sql:302`) | The booker's page says "Reminders: By email" (`src/components/booking/booking-flow.tsx:597`) |
| 2 | Confirmation to the booker | Workflow "Appointment reminders" (off by default); "Confirm new bookers" link for a first-time booker (`booking_page.sql`, `/b/confirm/[token]`) | Messages | Timeline | Contact | — | — |
| 3 | Confirmed (link, reply "C", staff) | `/b/confirm/[token]` → `booking_confirm_use`; reply C (`sms-inbound.ts`); `markAppointment` (`src/lib/actions/appointments.ts:18`) | Appointment status confirmed; activity | Calendar, timeline | Staff alert "confirmed" when the customer did it | `appointment.confirmed`: fires (`appointment_statuses.sql:355`) but is **goal only**; the help says it has its own trigger (`catalog.ts:718`) (FLOW-011) | — |
| 4 | Reminded | Workflow "Appointment reminders" (3 days, 1 day, 2 hours; text with email fallback) | Messages | Timeline | Contact | — | If the workflow is off, nothing goes, though the page promised reminders (FLOW-004) |
| 5 | Moved by the customer | `/b/reschedule/[token]` → `booking_change_move` (`booking_after.sql`) | Appointment time | Calendar | Staff alert "moved" (`appointment_statuses.sql:439`) | `appointment.changed` (yes) | Timeline has no line (FLOW-021); inside the change window see QA-3 row 27 |
| 6 | Cancelled by the customer | `/b/cancel/[token]` → `booking_change_cancel` | Status cancelled; activity "marked cancelled" | Calendar, timeline | Staff alert "cancelled" | `appointment.cancelled` (yes, with "late") | Fill a late cancellation (appointment pack workflow, off) |
| 7 | Asks for a new time by text ("R") | `sms-inbound.ts:237-250` | Task "Reschedule <name>" with no assignee | Contact page task list only | Nobody | `appointment.reschedule_requested` (goal only) | FLOW-001 |
| 8 | Attended | Mark completed (`appointments.ts:18`), Record visit (`:47`) | Status completed; activity | Calendar, timeline | — | `appointment.completed` (yes) | Review request and Book the next visit (appointment pack workflows, off) |
| 9 | No-show | Mark no-show | Status; activity | Calendar, timeline | Staff alert "no_show" | `appointment.no_show` (yes) | No-show rebook (workflow, off) |
| 10 | Custom status (for example On the way) | Status menu | `custom_status_id`; activity | Calendar, timeline | — | `appointment.status_changed` (yes) | — |
| 11 | Deposit or full price at booking | `/b/pay/[token]`; `booking_payments.sql` | Booking payment; held until paid | Appointment panel | — | `payment.received` (yes) on payment; the booking's event waits while held | — |

### J3. Selling

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Estimate written | Invoice editor on a contact or deal (`src/components/invoice-editor.tsx`; `saveInvoiceDraft`, `src/lib/actions/payments.ts:468`) | Invoice of kind estimate, draft | Contact and deal "Invoices and estimates" (`contacts/[contactId]/page.tsx:446`), Payments | — | — | Send |
| 2 | Estimate sent | `sendEstimate` (`payments.ts:1131`) | Status open, link | Same | Contact by email or text | `estimate.sent` (yes) | Estimate follow-up (workflow, off) |
| 3 | Estimate opened | `/e/[token]` → `recordEstimateView` (`src/app/(public)/e/[token]/actions.ts:10`) | viewed_at | Estimate row | — | `estimate.viewed` (yes) | "Call when an estimate is opened" (workflow, off) |
| 4 | Accepted | `/e/[token]/answer` (`route.ts:21`) → `estimate_decide` (`estimates_fixes.sql:56`) | Estimate accepted; invoice made and opened (`src/lib/payments/estimates.ts:68`); deal to Won (not funding pipelines); activities | Contact, deal, Payments | Owners and admins (`estimate_tell`, `estimates.sql:312`); extra alert when the invoice stays a draft (`route.ts:63-80`) | `estimate.accepted` (yes) | The customer sees the invoice; see QA-3 row 28 for manual payment |
| 5 | Declined or expired | Same route; hourly sweep | Status, reason; activity on decline | Contact, deal | Owners and admins | `estimate.declined`, `estimate.expired` (yes) | — |
| 6 | Invoice sent (by hand) | `sendInvoice` (`payments.ts:828`) | Invoice open, sent_at | Payments, contact, deal | Contact | `invoice.sent` (yes) | Invoice reminders (workflow, off) |
| 7 | Invoice opened | `/i/[token]` | viewed | Invoice row | — | `invoice.viewed` (yes) | — |
| 8 | Paid | `/pay/[token]`, Stripe or Authorize.net webhooks → `payment_effects` (`booking_payments.sql:845`); `recordPayment` (`payments.ts:1391`) | Payment; invoice paid; deal Won when fully paid; activity "Payment received" | Contact, deal, Payments, client home "collected" | Nobody (only odd cases: void or overpaid, `src/lib/payments/record.ts:30-66`) | `payment.received`, `invoice.paid` (yes) | — |
| 9 | Receipt | Workflow "Payment receipt" (off by default) | Message | Timeline | Contact | — | Nothing on Payments settings says receipts depend on it (FLOW-023) |
| 10 | Failed | Provider webhook → `payment_effects` | Payment failed; **no activity line** (only a newly succeeded payment writes one) | Payments row | **Nobody** (FLOW-009) | `payment.failed` (yes) | Failed payment recovery (workflow, off) |
| 11 | Overdue | Hourly sweep (`invoice_sweep.sql`) | — | Payments "Due" | — | `invoice.overdue` (yes) | Invoice chaser (workflow, off) |
| 12 | Deal Won | Automatic at steps 4 and 8; by hand (`moveOpportunity`, `src/lib/actions/opportunities.ts:82`) | Stage, status, closed_at, activity | Deal page, board | — | `opportunity.stage_entered` with kind won (yes) | Lost asks no reason (QA-3 row 17) |
| 13 | Review request | Workflow "Review request" on `invoice.paid` (shared), `appointment.completed` (appointment pack) or a stage (consult pack); all off | Message with review link | Timeline | Contact | `link.clicked` (goal only) | J7 |

### J4. Signing (Renan's example)

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Template written | Documents → Templates → write or upload (`saveSigningTemplate`, `src/lib/actions/signing.ts:454`; `src/components/document-writer.tsx`, `signing-field-editor.tsx`) | `signing_templates`, fields | Templates list (`documents/templates/page.tsx`) | — | — | "Saved the template. Send it from a contact or a deal, or from a workflow step." with no Send button (`templates/[templateId]/page.tsx:70`) (FLOW-014) |
| 2 | Sent from a contact | Contact → Documents for signature → Send for signature (`contacts/[contactId]/page.tsx:501-513`) → `sendForSignature` (`signing.ts:95`) or `sendFromTemplate` (`:588`) → `signing_create` | Request; signers in order; a typed document stored in the vault as a pending contract (`signing.ts:75-93`) | Contact's table (`:495-500`), Documents list (`documents/(list)/page.tsx`), request page | First signer by email (`src/lib/signing/mail.ts`) | `document.sent` (yes) once the first email goes | — |
| 3 | Sent from a deal | Deal page "Send for signature" (`(deal)/page.tsx:437`, section `:728`) | Request on the deal | Deal's table, contact's, Documents | Same | `document.sent` (subject: the deal) | — |
| 4 | Sent by a workflow | Step "Send a document to sign" (`catalog.ts:223`) → `signingSend` (`src/lib/automation/executors.ts:311`) → `signing_send_from_template` (`signing_repeat_code.sql:6`) | Request with `sent_by` empty | Same | First signer | `document.sent` | — |
| 5 | Sent in bulk | Documents → Send to many (`documents/bulk/new`) → `startBulkSend` (`signing.ts:811`) | Bulk send; one request per contact | Documents "Sent to many" (`(list)/page.tsx:49-62`), `documents/bulk/[bulkId]` | Each first signer | `document.sent` per request | Staff fill the form before learning only owners send (QA-3 row 39) |
| 6 | Sent from Documents itself | — | — | Documents has Templates and Send to many but **no Send for signature**; empty state "Open a contact or a deal" (`(list)/page.tsx:41-48`, `:76`) | — | — | FLOW-014 |
| 7 | Opened | `/s/[token]` → `private.signing_view` (`signing.sql:210`) | Signer viewed; timeline line | Request page history | — | `document.viewed` (yes) | — |
| 8 | Consent and sign (not the last signer) | `/s/[token]/sign` (`route.ts:18`) → `signStep` (`src/lib/signing/steps.ts:136`) → `signing_complete` partly path (`signing_handoff_fixes.sql:159`, partly at `:239`) | Signer signed; next signer's link; request partly_signed | Request page history | Next signer by email (`steps.ts:199-213`). **Sender: nobody; no timeline line** | None | FLOW-015 |
| 9 | Reminders | Signing tick (`remind_every_days`, at most 3) | Reminder messages | Request history | Current signer | — | — |
| 10 | Replace signer, hand-off, in person | `replaceSigner` (`signing.ts:259`), `/s/[token]/hand-off`, `startInPerson` (`:293`) | Signer row; events | Request page | New signer | — | — |
| 11 | Expired | `signing_expire` (`signing_expire_batch.sql:7`) | Signer and request expired; timeline line (`:28`) | Request page, contact table | **Nobody** | **None**; no "Document expired" trigger | Send again exists on the request page, but nobody is sent there (FLOW-005) |
| 12 | Declined | `/s/[token]/decline` → `signing_decline` (`signing_handoff_fixes.sql:303`) | Declined, reason; timeline | Request page | Sender, else the assigned person, else owners (`signing_alert`, `signing_fields.sql:673`) | `document.declined` (yes) | — |
| 13 | Asked for paper | `/s/[token]/paper` | paper_requested | Request page | Sender (alert "paper") | None | QA-3 row 58 (confirm step) |
| 14 | Voided by staff | `voidSigning` (`signing.ts:223`) → `signing_void` (`signing_multi_fixes.sql:287`) | Voided; timeline | Request page | Every signer who had a link, by email | None | — |
| 15 | Everyone signed | `signStep` last-signer path (`steps.ts:217-261`) → `signing_complete` (`signing_handoff_fixes.sql:266`) | Signed copy stamped and stored as a vault document, class contract, with the request's contact and deal; request signed | Request page "Signed copy" for owners, admins and staff with the vault grant (`documents/[requestId]/page.tsx:173`); contact and deal tables show "Signed"; the vault "Documents" panel only for funding and credit-repair clients (`contacts/[contactId]/page.tsx:148`, `:371`) where it is named `contract-N.pdf` (QA-3 row 38) | Sender, else the assigned person, else owners: "<name> signed" or "Everyone signed" with a link to the request (`signing_alert`, `signing_fields.sql:681-695`); every signer by email with a link to the copy (`steps.ts:237-260`); audit | `document.signed` (yes; subject the deal, else the contact, `signing_staff.sql:24`) | Nothing on the request page; any next step (invoice, Won, onboarding) needs a workflow (FLOW-016, FLOW-026) |
| 16 | The signer keeps the copy | Emailed link, 90 days (`signing_handoff_fixes.sql`, `expires_at` +90 days) | — | `/s/[token]` shows the copy | — | — | — |
| 17 | Funding application signed in the portal | `/d/[token]/sign` (`route.ts:99`) → the same `signStep` with portal | As step 15 | Portal "What you signed" (`src/lib/funding/portal.ts:295-312`) | Sender alert as step 15 | `document.signed` | J5 |

### J5. Funding

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Application (online) | J1 step 12 | Contact, deal without owner, link | HQ "N new applications" (`hq.ts:432-443`) | Applicant: continue email. Staff: **nobody** | `contact.created`, `opportunity.stage_entered` | HQ links to the board (FLOW-018, FLOW-008) |
| 2 | Application (phone) | Funding HQ → New application (`funding/apply`, staff form) | Company, contact, deal (no owner: QA-3 row 16) | Deal page | — | Same | — |
| 3 | Application signed | `sendApplicationToSign` (`src/lib/actions/applications.ts:79`) → portal sign | Signing request, signed copy | Deal headline, portal | Sender alert | `document.signed` | Headline "Send the application" until then (`src/lib/funding/headline.ts:176`) |
| 4 | Documents asked | Request documents (`createDocumentLink`, `src/lib/actions/links.ts:186`); stips (`askClientForStip`, `src/lib/actions/offers.ts:185`) | Document requests; client message queued (email, needs approval) | Deal headline "N documents to go" (`headline.ts:167-171`) | Applicant by email after a person approves it | — | "Ask <name>" |
| 5 | Documents and statements uploaded by the client | `/d/[token]/files` → `link_document_complete` (`funding_f1_intake.sql:279`) | Vault document stored; request received; vault log | Deal headline "N documents in. Accept them next." (`headline.ts:172`), deal Documents panel | **Nobody; no timeline line; HQ has no item** | None | FLOW-007 |
| 6 | Review: accept or replace | `reviewDocumentRequest` (`links.ts:278`); statement reader | Request status | Deal page | Applicant on replace | — | Readiness checklist |
| 7 | Submissions to lenders | `packageSubmission` (`src/lib/actions/submissions.ts:78`), `markSubmissionSent` (`:104`) | Submission | Deal "Submissions" | — | — | — |
| 8 | Lender's answer and offers | `setSubmissionStatus` (`offers.ts:89`), `saveOffer` (`:310`) | Submission status; offer | Deal | — | — | "The lender's answer" starts on Acknowledged (QA-3 row 32) |
| 9 | Offer published to the client | `publishOffer` (`offers.ts:383`) → `offer_publish` (`funding_fx0_fixes.sql:546`) | Offer published; link | Portal offer card ("A lender" until consent, QF-6) | Applicant by email "Your offer is ready to review", no lender name (`src/lib/funding/templates.ts:44-48`) | None | — |
| 10 | The client chooses (accept or decline) | `/d/[token]/offers` → `link_offer_choice` (`funding_f1_intake_fix.sql:237`) | `offers.client_choice`, chosen_at; nothing else | Deal headline "<name> chose <lender>" (`headline.ts:111-115`) | **Nobody; no timeline line; no event** | None | FLOW-006 |
| 11 | Lender accepts, closing conditions | Deal page | Submission accepted; stips | Headline | — | — | QA-3 row 12 (headline at Closing) |
| 12 | Contract signed | The lender's own contract is signed outside the app; a funding confirmation is stored before Mark funded (CR025, `(deal)/page.tsx:585`) | Vault document | Deal Documents | — | — | Mark funded |
| 13 | Funded | Mark funded → `deal_mark_funded` (`funding_fx0_fixes.sql:262`) | Deal Won at Funded; activity; submission funded; fee line; expected commission with late-payout and clawback tasks; renewal check date | Deal headline "Funded. Invoice the fee next." (`headline.ts:105-108`) | — | `opportunity.stage_entered` (won) | Invoice this fee |
| 14 | Fee invoiced and paid | `invoiceFee` (`payments.ts:1225`) → `fee_invoice` | Invoice (draft); then J3 steps 6-8 | Deal, Payments | Contact on send | `invoice.sent`, `invoice.paid` | — |
| 15 | Commission from the lender | Expected commission; "Check the commission arrived" task (`deal_mark_funded`); `recordPayout` (`src/lib/actions/commissions.ts:155`) | Commission, payout | Partners → Commissions; HQ "payment problem" (`hq.ts:397-403`) | Task | — | Never shown to the client (rule held) |
| 16 | Partner commission | Fee paid on a referred deal | Partner commission line, pending approval | Partner page, partner portal earnings | — | `partner.commission_earned` (yes) | Approve (`commissions.ts:76`) |
| 17 | Renewal | Renewal check date; HQ "renewal checks" (`hq.ts:411-430`, `src/components/funding/hq/renewals.tsx:27`) | Task | HQ renewals, linking to the funded deal | Task | None | No "Start the renewal" (FLOW-022) |
| 18 | Client closes the file | `/d/[token]/close` → `link_close_file` (`funding_f1_intake.sql:1013`) | Deal lost (Changed mind); links off; queued messages cancelled; activity; withdraw task | Deal | Deal owner only (`:1044`): **nobody** on an online application's deal | `opportunity.stage_entered` (lost) | FLOW-008 |

### J6. Conversations

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Text in | `sms-inbound.ts:153-212` | Message; conversation unread +1 | Conversations (`src/lib/conversations/inbox.ts`), timeline | Unread badge in the menu (`src/lib/nav.ts:69`) | `message.replied` (yes) | Reply, AI suggestion, Auto-pilot |
| 2 | Email in | `resend/inbound.ts:133` | Same | Same | Same | `message.replied` | Same |
| 3 | Call in, answered | Voice route; browser or forward phone | Call; activity | Conversations "Call, 3 min", timeline | — | `call.outcome` once someone picks an outcome (`setCallOutcome`, `src/lib/actions/calls.ts:292`) | Pick an outcome |
| 4 | Missed call | `call_record` (`receptionist_fields.sql:38`) | Call, unanswered; unread +1 | Conversations "Missed call" | Unread badge | `call.missed` (yes) | Missed-call text back (workflow, off) |
| 5 | Voicemail | Voice route recording | Voicemail ref; transcript | Conversations "Voicemail, 0:42"; timeline player | Unread badge | — | QA-3 row 30 (bare page when it cannot play) |
| 6 | Reply by hand | Thread composer → `sendContactMessage` (`src/lib/actions/messages.ts:74`) | Message out | Thread, timeline | Contact | `team.replied` (goal only) | — |
| 7 | Suggested reply | `suggestReply` (`src/lib/actions/conversations.ts:203`) | Suggestion | Thread | — | — | Send |
| 8 | Auto-pilot hands over | `src/lib/conversations/autopilot-rules.ts:168` | Task; tag Needs a person | Thread note | Task for the contact's owner, else one for each client owner (`ai_reply_handover`, `outreach_replies.sql`) | — | — |
| 9 | Assign, archive, star, note | `src/lib/actions/conversations.ts:81-177` | Conversation, contact owner | Inbox tabs (Mine, Unassigned) | — | — | — |

### J7. Reviews

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Asked | Review request workflow (off by default) | Message with tracked link (`/r/[token]`) | Timeline | Contact | `link.clicked` (goal only) | — |
| 2 | Left on Google | 30-minute poll → `reviews_record` (`review_subject.sql:354`) | Review; matched to a contact when it can | Reviews page | Nobody for a new review; owners and admins only when it fits two or more contacts (`review_subject.sql:410-424`); low stars only through a workflow that is off (step 4) | `review.received` (yes) | Reply |
| 3 | Answered | Reviews page → `replyToReview` (`src/lib/actions/reviews.ts:43`); step "Reply on Google" | Reply posted | Reviews page | Public on Google | — | — |
| 4 | Low star | "Tell the team about a low-star review" (workflow, off) | Alert | — | Staff | — | — |

### J8. Workflows

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Made from a template or a trigger | `addTemplate` (`src/lib/actions/workflows.ts:222`), `createWorkflow` (`:103`) | Workflow draft, off | Workflows list | — | — | Publish, switch on |
| 2 | Published and switched on | `publishWorkflow` (`:281`), `setWorkflowEnabled` (`:328`) | Version | Builder | — | — | QA-3 row 49 (asks before checking) |
| 3 | Trigger fires | `engine_match_events` (tick) | Run | Run log; contact's Automations (`contacts/[contactId]/page.tsx:516-518`) | — | — | — |
| 4 | Steps run | `src/lib/automation/executors.ts:640-660` | Messages, tasks, notes, tags, deals | Each record | Per step | Writes may emit their own events (a run never restarts its own workflow) | — |
| 5 | A "Create a task" step | `catalog.ts:268-281` (no assignee field) → `task_create` (`contact_dnd_fixes.sql:270-280`) | Task **with no assignee** | Contact or deal page only | **Nobody** | — | FLOW-001 |
| 6 | "Tell the team" step | `internal_notice` (`executors.ts:120-160`) | Task for the assigned person (none when no owner); in-app alert; email | Alerts, task | Assigned person, else owners and admins | — | — |
| 7 | Approval waits | Step "Wait for approval" (`src/lib/automation/step.ts:670-686`) | Approval task | Approvals page, menu count (`nav.ts:81`) | Menu count | — | Decide (`src/lib/actions/approvals.ts:28`) |
| 8 | Approval times out | `step.ts:688-708` | Task to the client owner | Alerts | Owners and admins in app | — | — |
| 9 | A step fails | Per step `on_fail`: stop, continue, task, path | Task (no assignee, `step.ts:319`) or the run stops | Run log; Workflows menu count "attention" (`nav.ts:79`) | Daily "Workflow failing" email, only when the agency chose an alert client (`email_and_alerts.sql`) | — | Retry, Skip (`workflows.ts:629-637`) |
| 10 | Triggers that fire but cannot be chosen | `appointment.confirmed`, `appointment.reschedule_requested`, `link.clicked`, `payment.disputed`, `team.replied` | — | — | — | Goal only | FLOW-011 for Confirmed (the help says it exists) |
| 11 | Triggers that can be chosen and never fire for some doors | `contact.created` (picker: "by hand, an import or a new lead"), `lead.received` ("A new lead arrives") | — | — | — | — | FLOW-002, FLOW-003 |

### J9. Win-back

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Started | Win-back page → `startWinbackAction` (`src/lib/actions/winback.ts:21`) → `winback_start` (`review_screens.sql:926`) | A copy of "Win-back, 2 emails" switched on; runs for the audience with marketing consent | Win-back page, Workflows | — | `manual` | QA-3 row 7 (starts with failing emails), row 51 (copy's name) |
| 2 | Sent | Two emails, 1 step apart | Messages | Timeline | Contact | — | — |
| 3 | Reply | `stop_on_reply` | Run ends | Conversations | Unread badge | `message.replied` | Reply in the inbox |
| 4 | Booking | Goal `appointment.booked` exits | Run ends | Calendar | Staff alert (J2) | `appointment.booked` | — |
| 5 | Call list (no consent) | Win-back page count | — | Count only (QA-3 row 36) | — | — | — |

### J10. Tasks

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Made by hand | New task on a contact or deal → `createTask` (`src/lib/actions/tasks.ts:26`) | Task with an optional assignee | Contact or deal Tasks; assignee's My tasks | **Assignee: nobody** (no alert on tasks; `owners_and_task_edit.sql:97` writes a timeline line only) | — | FLOW-013 |
| 2 | Made by a workflow or the system | Create a task step; on-fail task; reminders' tasks; text "R"; booking partial lead; client close-file task | Task, mostly with no assignee | Contact or deal page only; **not** My tasks (`src/app/(app)/tasks/page.tsx:36`) nor the client home count (`src/lib/dashboard/load.ts:32`) | Nobody | — | FLOW-001 |
| 3 | Assigned or handed to someone | `updateTask` (`tasks.ts:37`) | Assignee; timeline line | Their My tasks | Nobody | — | FLOW-013 |
| 4 | Due, overdue | — | — | My tasks order; client home "Due today" (own tasks only) | Nobody (no reminder) | — | FLOW-013 |
| 5 | Done | `completeTask` (`tasks.ts:49`) | done_at | Lists | — | `task.completed` (yes) | — |

### J11. A new client business

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Made | `/clients/new` → `createClientWithPack` (`src/lib/actions/clients.ts:53`) | Client, first location, pack copy (pipelines, fields, tags, workflows switched off), plan (`:43-50`) | Clients list, client home | — | — | Client home checklist (`src/lib/home/checklist.ts:41-80`) |
| 2 | Business details | Checklist → Locations | Location | — | — | — | — |
| 3 | Connections | Settings → Connections; connect invite `/c/[token]` (`c/[token]/start`) | Connection secrets | Connections cards | — | — | — |
| 4 | Texting registration | Settings → Connections (Twilio) | A2P registration | — | — | `a2p.status_changed` (yes) | — |
| 5 | First workflow on | Checklist "Switch on your first workflow" (`checklist.ts:73-80`) | Workflow on | — | — | — | Only one is asked for; reminders, receipts, review requests and missed-call text back stay off (FLOW-023) |
| 6 | First users | Agency → Team: assign staff to the client (`setAssignments`, `src/lib/actions/team.ts:90`) | Assignments | — | — | — | — |
| 7 | First lead | J1 | — | — | — | — | — |
| 8 | Plan and billing | Settings → Plan, Billing (`saveClientBilling`, `src/lib/actions/billing.ts:99`) | Plan, Stripe billing | — | — | `agency.payment_*` (agency's own client) | — |

### J12. A team member

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Invited | Agency → Team → `inviteMember` (`team.ts:53`) | Member row, assignments; audit | Team page | Invitee by email | — | Invite asks for no name (QA-3 row 10) |
| 2 | Signs in, sets a password | `/auth/confirm`, `/set-password` | Account | — | — | — | — |
| 3 | Authenticator | `/mfa/enroll` | Factor | — | — | — | — |
| 4 | Gets access | Role and client assignments (`team.ts:76`, `:90`); vault grant (`src/lib/actions/grants.ts:17`) | Grants | Menus | — | — | — |
| 5 | Removed | `removeMember` (`team.ts:100`) → `remove_member` (`audit_log.sql:277`) | Member row deleted; audit | Team page | — | — | Their contacts, deals, open tasks, appointments, round-robin seats, steps that name them and documents they sent keep pointing at them; signing alerts still go to `sent_by` (`signing_fields.sql:681`) (FLOW-010); their sign-in lands on an empty HQ (QA-3 row 48) |

### J13. Agency work

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Audit of a prospect | Audits → `startBusinessAudit` (`src/lib/actions/business-audits.ts:70`) | Audit tied to a deal | Audit page, link to the deal (`business-audits/[auditId]/page.tsx:126`), printed report (`:219`) | — | — | — |
| 2 | Prospecting run | Prospecting → `startRun` (`src/lib/actions/prospecting.ts:65`) | Leads; contacts made by the finder (no `contact.created`, `prospecting_screens.sql:31`) | Prospecting tabs | Owners, for a run's problems only (few addresses, area or plan used up: `outbound_pipeline.sql:335-345`) | — | Approve first emails (`prospecting.ts:105`) |
| 3 | Outreach | Approved first emails, sequence | Sends | Prospecting Sending | — | — | — |
| 4 | A reply | Gmail poll (`outreach_replies.sql`) | Inbound email; label | Replies, Conversations | Unread badge | `message.replied` | Answer (`prospecting/replies/answer/[checkId]`) |
| 5 | Booked | The agency's booking page | Appointment | Calendar | Staff alert | `appointment.booked` | — |
| 6 | Proposal | Deal → Proposal (`proposal-section.tsx:28`) → send | Proposal version, link | Deal "Proposal" (`proposal-section.tsx:26-38`) | Prospect by link | — | — |
| 7 | Accepted | The proposal page's "Reply to accept" is a mailto (`src/lib/proposals/build.ts:423-424`) | **Nothing** | — | The agency's inbox, outside the app | None | FLOW-025 |
| 8 | Becomes a client | "Accepted? Create the client on <plan>" (`proposal-section.tsx:32-36`) → `/clients/new?plan=` | New client | Clients | — | — | Name, contact and time zone typed again; the agency deal is not moved to Won and not tied to the new client (FLOW-012) |
| 9 | Monthly results | Client home → Results (`(home)/page.tsx:52`, `results/page.tsx:17`); results email toggle (`src/lib/actions/results.ts:11`) | — | Results page | Client by monthly email when on | — | — |
| 10 | Billing | Stripe billing; webhooks | Invoices at Stripe | Settings → Billing | Agency's dunning workflow | `agency.payment_failed`, `agency.payment_received` (agency's own client) | — |

### J14. The client's funding portal (`/d/[token]`)

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Opens the link | `src/app/(public)/d/[token]/page.tsx` | — | Stops, "We still need", offers, What you signed (`src/lib/funding/portal.ts`) | — | — | "We still need" heads received items (QA-3 row 56) |
| 2 | Answers and details | `/d/[token]/answers`, `/details` | Answers | Deal | Nobody | — | — |
| 3 | Uploads | `/d/[token]/files` (`route.ts:32`), `/files/[documentId]` (`route.ts:24`) | Vault document | Deal headline | **Nobody** | — | FLOW-007 |
| 4 | Gives a permission | `/d/[token]/authorizations` → `link_authorize` | Grant | Contact's consent card | **Nobody** | — | FLOW-007 |
| 5 | Signs the application | `/d/[token]/sign` | J4 step 17 | — | Sender alert | `document.signed` | — |
| 6 | Chooses an offer | `/d/[token]/offers` | `client_choice` | Deal headline | **Nobody** | None | FLOW-006 |
| 7 | Preferences | `/d/[token]/preferences` → `link_preferences_set` | Consent rows | Contact's consent card | — | — | — |
| 8 | New link | `/d/[token]/new-link` | New link emailed to the address on file | — | Applicant | — | — |
| 9 | Closes the file | `/d/[token]/close` | J5 step 18 | — | Deal owner only | `opportunity.stage_entered` (lost) | FLOW-008 |

### J15. Other public pages

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Booking page | `/b/[client]/[calendar]`, groups `/b/[client]/g/[group]` | J2 | — | — | — | — |
| 2 | Confirm, reschedule, cancel, pay | `/b/confirm`, `/b/reschedule`, `/b/cancel`, `/b/pay` | J2 | — | — | — | — |
| 3 | One-time booking link | `/b/t/[token]` | J2 | — | — | — | — |
| 4 | Estimate | `/e/[token]`, `/e/[token]/answer` | J3 | — | — | — | — |
| 5 | Invoice and pay | `/i/[token]`, `/pay/[token]` | J3 | — | — | — | QA-3 row 55 (Authorize.net failure page) |
| 6 | Sign | `/s/[token]` and its steps | J4 | — | — | — | — |
| 7 | Unsubscribe | `/u/[token]` | Consent withdrawn | Contact consent | — | — | — |
| 8 | Tracked link | `/r/[token]` (`route.ts:32`) | Event | — | — | `link.clicked` (goal only) | — |
| 9 | Texting page | `/b/[client]/texts` | — | — | — | — | — |
| 10 | Connect invite | `/c/[token]`, `/c/[token]/start`, `/c/callback/[provider]`, `/c/done` | Connection | Connections | — | — | — |
| 11 | Agency proposal | `/p/[token]` | Visit count | Deal "opened N times" | — | None | FLOW-025 |
| 12 | A non-funding contact's own page of everything | None exists | — | — | — | — | FLOW-027 |

### J16. Partners (added)

| # | Step | Starts at | Record | Shows | Told | Event | Next step offered |
|---|---|---|---|---|---|---|---|
| 1 | Partner added | Funding → Partners → `addPartner` (`src/lib/actions/partners.ts:84`) | Partner, sign-in link | Partners list | Partner by email | — | Send documents |
| 2 | Partner documents signed | `sendPartnerDocument` (`signing.ts:632`); partner portal `/partners/[code]/documents/[kind]/sign` | J4 | Partner page | Sender alert | `document.signed` | — |
| 3 | Referral | `/partners/[code]/refer`, `/partners/[code]/r/[ref]` → `partner_referral_submit` | Deal or claim | Partner page, board | Staff alert | `referral.received` (yes) | Approve or decline a claim (`partners.ts:202`) |
| 4 | Commission earned, approved, paid | J5 step 16; `approveCommissionLine`, `recordPayout` | Lines, payouts | Partner portal earnings and statement | Partner sees it in the portal | `partner.commission_earned` (yes) | — |

## 3. The gaps

Kinds: **Broken** (a result with no home, a dead end, a step that should tell someone and does not, a trigger promise that is not kept, data
lost or not carried, a rule broken), **Confusing** (shown where a person would not look, a hidden next step, two places that disagree),
**Missing** (a link GoHighLevel has and we do not; GHL notes used as a checklist only).

### Broken

| Id | Journey, step | What is missing | Where | One-line fix |
|---|---|---|---|---|
| FLOW-001 | J10.2, J1.4, J1.9, J2.7, J8.5, J8.9 | Tasks made by a workflow or by the system have no assignee, and My tasks and the client home count only tasks assigned to the viewer, so they show nowhere but the contact or deal page. Speed to lead's "Call them within 5 minutes" task, every on-fail task, the reminders' tasks, the text "R" reschedule task and the booking page's partial-lead task are all invisible | `src/lib/automation/catalog.ts:268-281` (no assignee field); `contact_dnd_fixes.sql:270-280`; `src/lib/automation/step.ts:319`; `src/lib/connectors/sms-inbound.ts:250`; `src/app/(app)/tasks/page.tsx:36`; `src/lib/dashboard/load.ts:32` | "Create a task" gets "Give it to" (default: the assigned person through `engine_assigned_member`, else the client's owner), system tasks use the same default, and My tasks gets an "Unassigned on my clients" view |
| FLOW-002 | J1.1, J1.5-7, J1.11, J8.11 | The trigger "A contact is added" says "Any way a contact gets in: by hand, an import or a new lead", but `contact.created` never fires for a CSV or GHL import, a webhook lead, a contact made by an inbound text, email or call, a prospect or a partner contact | `src/lib/automation/trigger-picker.ts:16`; `import_contacts_lead.sql:34` (engine.bulk); `lead_source_presets.sql:93`; `prospecting_screens.sql:31` | Say what it does ("Added by hand, from a booking or the online application"), and point to "A new lead arrives" for the rest (FLOW-003) |
| FLOW-003 | J1.5-8, J1.12 | "A new lead arrives" fires only for webhook doors. A new person who texts, emails, calls, books online or applies online never starts Speed to lead, the one workflow every pack ships for new leads | `lead_source_presets.sql:133` (the only `lead.received`); `sms-inbound.ts:192-193`; `resend/inbound.ts:202`; voice route `:367`; `appointment_series.sql` (`booking_page_book`); `funding_f1_intake_fix_3.sql:101-105` | Emit `lead.received` with a source (text, email, call, booking, application) wherever a door makes a new contact, and add those sources to the trigger's "Only leads from" list |
| FLOW-004 | J2.1, J2.4 | The booking page tells every booker "Reminders: By email" (or by text and email), but reminders come only from the "Appointment reminders" workflow, which every pack adds switched off | `src/components/booking/booking-flow.tsx:597`; `src/lib/booking/words.ts:40-42`; `src/lib/packs/describe.ts:205`; `packs/shared/workflows.json` (`appointment_reminders`) | Show the line only while an on workflow starts on `appointment.booked` for that calendar, and warn on the calendar's settings when no reminders go out, with a Switch on link |
| FLOW-005 | J4.11 | A signing request that expires tells nobody and fires no trigger; only a timeline line is written. The sender never learns the contract lapsed | `signing_expire_batch.sql:7-31` (`:28`); no `document.expired` in `catalog.ts:794-798` | Call `signing_alert(r, '"<title>" expired before <name> signed. Send it again or void it.', 'expired')` and emit `document.expired`, with a "Document expired" trigger |
| FLOW-006 | J5.10, J14.6 | When the client accepts or declines an offer on the link, nothing but the offer row changes: no alert, no timeline line, no event. Staff find out only by opening the deal | `funding_f1_intake_fix.sql:237-268` | Add an activity line and an alert to the deal owner (else owners and admins), "<name> accepted the offer from <lender>", and an HQ Needs you item until the lender's acceptance is recorded |
| FLOW-007 | J5.5, J14.3, J14.4 | The client's uploads and permissions on the link tell nobody and write no timeline line, and Funding HQ has no "documents to check" item; the headline asks to accept them only once someone opens the deal | `funding_f1_intake.sql:279` (`link_document_complete`: no alert, no activity); `link_authorize` (same file); `src/lib/funding/hq.ts:370-470` | One alert per upload batch to the deal owner, an activity line per document, and an HQ item "N documents to check" |
| FLOW-008 | J1.12, J5.1, J5.18, J14.9 | An online application's deal has no owner, so "Close my file" alerts nobody and its withdraw task is unassigned, and HQ's processor filter never finds the file. QA-3 row 16 fixes only the phone form | `funding_f1_intake_fix_3.sql:105`; `funding_f1_intake.sql:1039-1046` | Give the online application's deal an owner (a client setting "New applications go to", else the client's owner), and make close-file fall back to owners and admins |
| FLOW-009 | J3.10 | A failed payment tells nobody and writes no timeline line; only "Failed payment recovery" (off by default) would act. The same for a dispute | `booking_payments.sql:845` (`payment_effects`: a line only for a newly succeeded payment; no alert); `src/lib/payments/record.ts:30-66` (alerts only for void or overpaid) | Alert the deal or contact owner (else owners and admins) and write "Payment failed: <amount> (<provider>)" on failure and dispute, as `estimate_tell` does for an answered estimate |
| FLOW-010 | J12.5 | Removing a member deletes the membership only. Their contacts, deals, open tasks, appointments, round-robin seats, steps that name them and documents they sent stay theirs, with no hand-over; signing alerts still go to `sent_by` | `audit_log.sql:277` (`remove_member`); `signing_fields.sql:681` (`signing_alert` trusts `sent_by`); `src/lib/actions/team.ts:100` | Remove asks who takes over and moves open work; `signing_alert` checks the sender still reaches the client before using them |
| FLOW-011 | J2.3, J8.10 | `appointment.confirmed` fires on every confirmation but is goal only, while the builder's help says Confirmed has its own trigger. No workflow can start on a confirmation | `appointment_statuses.sql:355`; `src/lib/automation/definition.ts:26`; `src/lib/automation/catalog.ts:718` | Add an "Appointment confirmed" trigger (the event already exists) to the catalog and the picker |
| FLOW-012 | J13.8 | "Accepted? Create the client on <plan>" carries only the plan. The prospect's business name, contact, phone and time zone are typed again, the agency's deal stays open, and the new client is not tied to it | `src/components/proposal-section.tsx:32-36`; `src/app/(app)/clients/new/page.tsx:17-60` | Carry the deal (name, contact, time zone) into New client, then move the agency deal to Won and link the two |
| FLOW-013 | J10.1, J10.3, J10.4 | Nobody is told when a task is given to them, and nothing reminds them when it falls due | `src/lib/actions/tasks.ts:26-60`; `owners_and_task_edit.sql:97` (a timeline line only) | An in-app alert on assignment (not to the person who assigned it), and a daily "due today" alert per person |

### Confusing

| Id | Journey, step | What is missing | Where | One-line fix |
|---|---|---|---|---|
| FLOW-014 | J4.1, J4.6 | Documents has no Send for signature, and a saved template says "Send it from a contact or a deal" with no button | `documents/(list)/page.tsx:41-48`, `:76`; `documents/templates/[templateId]/page.tsx:70` | "Send a document" on Documents and "Send this template" on a template, each choosing a contact first and then opening the existing send form |
| FLOW-015 | J4.8 | When a signer who is not last signs, nothing is written on the timeline and the sender is not told; they learn only when everyone has signed | `signing_handoff_fixes.sql:222-247` (partly path) | A timeline line "<name> signed; waiting for <next>" through `signing_timeline` |
| FLOW-016 | J4.15 | For a client outside funding, the signed copy has no place among the contact's or deal's files: the tables say "Signed" and the copy is one page deeper on the request page | `contacts/[contactId]/page.tsx:371`, `:495-500`; `documents/[requestId]/page.tsx:173` | A "Signed copy" link in the table row for members with the vault power |
| FLOW-017 | J1.2, J1.8 | No door sets the contact's owner. Round-robin booking picks a person for the appointment and leaves the contact unowned, so "Mine" in the inbox, owner alerts and "Tell the assigned person" fall to owners and admins | `round_robin_groups.sql:484`; `src/lib/automation/executors.ts:66-78`; `team_alerts.sql:115` | A client setting "New leads go to" (a person or round robin), and booking sets the contact's owner to the appointment's person when it has none |
| FLOW-018 | J5.1 | A new online application raises no alert; it shows only as a count on Funding HQ | `src/lib/funding/hq.ts:432-443` | Alert the file's owner (FLOW-008), else owners and admins, once per application |
| FLOW-019 | J1.11 | Import ends with counts only: no link to the contacts it made, and since imports start nothing (EN35), the next step (a tag, a workflow) is hidden | `contacts/import/page.tsx:233-249` | "See these contacts" (filtered to this import) and "Add them to a workflow" (the existing bulk add) |
| FLOW-020 | J5 (HQ), J10.2 | HQ's "Messages that fell back to a task" opens My tasks, which shows only the viewer's own tasks, so an owner sees a count and then "No open tasks" | `src/lib/funding/hq.ts:444-454`; `tasks/page.tsx:36` | Link to the client's open tasks for everyone (the view FLOW-001 adds) |
| FLOW-021 | J2.5 | A customer who moves their booking online leaves no line in the contact's history; only the staff alert says it | `booking_after.sql` (`booking_change_move`: no activity); `appointment_statuses.sql:302-380` (lines for status changes only) | "Appointment moved to <time> by the customer" in `booking_change_move` |
| FLOW-022 | J5.17 | A renewal check links back to the funded deal; nothing offers to start the renewal as a new file for the same business | `src/components/funding/hq/renewals.tsx:27`; `src/lib/funding/headline.ts:105-108` | "Start the renewal" on a funded deal and the HQ card: a new deal in New Application with the same contact and company and a new link |
| FLOW-023 | J11.5, J2.4, J3.9, J3.13, J6.4, J1.1 | Every customer-facing follow-up (reminders, receipts, review requests, missed-call text back, speed to lead, invoice reminders) is a workflow added switched off, and the checklist asks for only one; the pages that rely on them do not say | `src/lib/packs/describe.ts:205`; `src/lib/home/checklist.ts:73-80` | The checklist lists the core follow-ups, each with its own Switch on, and Calendar, Payments and Calls settings say whether their follow-up is on |

### Missing (parity)

**Answered 2026-11-12 (EN803): Renan approved all four as features to build (FLOW-027 last).**

| Id | Journey, step | What is missing | Where | One-line fix |
|---|---|---|---|---|
| FLOW-024 | J1.1 | No form builder: "website form" is only Webhooks in, so a business without another tool has no form of its own and no "A form is submitted" trigger. Renan's "website into CRM" plan needs it | `src/lib/automation/catalog.ts:883` (the Webhooks in card) | A hosted form with its own `lead.received` source ("form") |
| FLOW-025 | J13.7, J15.11 | The agency proposal has no Accept, signature or payment on its page; "Reply to accept" is a mailto and records nothing | `src/lib/proposals/build.ts:423-426` | Accept on `/p/`, signed through the existing signing, then the first invoice; acceptance moves the deal to Won and alerts the sender |
| FLOW-026 | J4.15 | A document for signature cannot ask for payment when it is signed | `src/lib/actions/signing.ts:46-63` (no price or payment in the send) | Optional "Ask for payment after signing": an invoice on `document.signed`, emailed with the signed copy |
| FLOW-027 | J15.12 | A contact outside funding has no page of their own: each invoice, estimate, booking change and signing is its own link | `src/app/(public)/` (no contact portal; funding has `/d/`) | Later: a contact page of links built from the existing tokens. Note only |

## 4. Counts and order

### 4.1 Counts

- Journeys: 16 (J1 to J16; J16 added).
- Steps mapped: 157 (J1 16, J2 11, J3 13, J4 17, J5 18, J6 9, J7 4, J8 11, J9 5, J10 5, J11 8, J12 5, J13 10, J14 9, J15 12, J16 4).
- Gaps: 27. Broken 13, Confusing 10, Missing 4.
- Trigger check against the code: 48 triggers in the builder (25 core, 2 webhook, 1 Google, 18 payment, 2 agency billing), each with an emitter
  (schedule and manual are the engine's own). Five events fire and are goal only (`appointment.confirmed`,
  `appointment.reschedule_requested`, `link.clicked`, `payment.disputed`, `team.replied`); only Confirmed is a gap, because the help promises it
  (FLOW-011). Two triggers are promised for doors they never fire for (FLOW-002, FLOW-003). Steps with no trigger at all: a document expired
  (FLOW-005), an offer chosen (FLOW-006), a client upload (FLOW-007).

### 4.2 Phase B: walk these first (riskiest first)

1. **J1, every door, as staff and as the contact.** FLOW-001, 002, 003, 017. Check after reload: who owns the contact, whether Speed to lead (switched on
   first) starts for the text, email, call, booking and application doors, and whose My tasks shows its "Call them" task.
2. **J10 and J8.** FLOW-001, 013, 020: make a task by a workflow, by an on-fail, and by hand for someone else; look on My tasks, the client home and HQ
   as each person.
3. **J4, the signing flow, as sender, two signers and an owner.** FLOW-005, 014, 015, 016: contact send, deal send, workflow send, bulk send, middle
   signer, expiry (set a 1-day link), decline, void, then find the signed copy from the contact, the deal and Documents as staff without the vault
   grant.
4. **J5 and J14 together, as staff and as the applicant.** FLOW-006, 007, 008, 018, 022: an online application with no owner, uploads, an offer chosen,
   close my file; watch Alerts, the timeline and HQ after each.
5. **J2 as the booker.** FLOW-004, 011, 021: book with the reminders workflow off, then on; confirm, move and cancel from the links.
6. **J3.** FLOW-009: a failed card in Stripe test mode (needs the Stripe test account, QA-3 section 5).
7. **J12.** FLOW-010: remove a member who owns contacts, a sent document and a round-robin seat.
8. **J13.** FLOW-012, 025: proposal to client.
9. The rest (J6, J7, J9, J11, J15, J16) once, to confirm the map.

### 4.3 What QA-3's rounds already own (do not fix twice)

| Flow gap or step | QA-3 row and round | What is left for QA-4 |
|---|---|---|
| J1.13, J5.2: a phone application's deal has no owner or value | Row 16, QF-10 | FLOW-008 is the online application's deal and close-my-file; join QF-10 if it has room, else its own round |
| J1.16, J1.13: duplicate contact dead end; Book dialog's silent match | Row 4 and 6, QF-10 | Nothing |
| J2.1: no "Booked" line after a public booking | Row 35, QF-17 | FLOW-021 (the "moved" line) belongs in the same function family; add it to QF-17 |
| J2.5: Reschedule and Cancel inside the change window | Row 27, QF-17 | Nothing |
| J3.4 (manual payment): "pay on the next page" | Row 28, QF-17 | Nothing |
| J3.12: Lost asks no reason | Row 17, QF-16 | Nothing |
| J4.5: staff learn late that only owners send to many | Row 39, QF-15 | FLOW-014 sits in the same files (Documents list, templates); add it to QF-15 |
| J4.15: signed copies named `contract-N.pdf` | Row 38, QF-15 | FLOW-016 is the same table; add it to QF-15 |
| J4: retry words disagree | Row 26, QF-15 | Nothing |
| J5.8, J5.11: the lender's answer starts on Acknowledged; the Closing headline | Rows 32 and 12, QF-13 | FLOW-006, 007, 018, 022 are funding flow fixes; add to QF-13 if it has room, else a QF-13b |
| J9: win-back starts with failing emails; call list; copy name | Rows 7, 36, 51, QF-9 | Nothing |
| J11.5, J1.11: import maps only exact names; CSV phone match | Rows 29 and 11, QF-16 | FLOW-019 is the same page; add it to QF-16 |
| J12.1, J12.5: members shown as emails; removed member's empty HQ | Rows 10 (QF-14) and 48 (QF-21) | FLOW-010 (hand-over) is new work; it can ride with QF-21 |
| J8: step-card words, Until list | Rows 21 and 31, QF-18 | FLOW-002's words and FLOW-011's trigger touch `trigger-picker.ts` and `catalog.ts`; add to QF-18 |

New rounds needed for what no QA-3 round owns: tasks and alerts (FLOW-001, 013, 017, 020), lead doors (FLOW-003, with FLOW-002's code half),
signing and payment alerts (FLOW-005, 009, 015), booking reminders and the follow-up checklist (FLOW-004, 023), agency proposal to client (FLOW-012,
025). Parity rows FLOW-024, 026, 027 are product calls for Renan, not fix rounds.
