# GHL feature gaps, mapped to the remaining engine plan (2026-10-13)

Read-only analysis. GHL side: `ghl-study.md` and `ghl-api/*.md` (value-free shapes; checklist only, never copy GHL branding or wording). Our side: `supabase/migrations` (newest wins), `src/`, the plan `docs/superpowers/plans/2026-10-09-automation-engine.md`, `progress.md`, `docs/product/GHL-PARITY.md`, `.superpowers/memory/*.md`. Branch `feat/automation-engine`; Task 24 SQL is committed (76e6132), its TypeScript is uncommitted in the working tree.

**States.** HAVE = in code (file:line). PLANNED = an engine-plan task (remaining: 24 in progress, 25, 26, 69, 31–33, 71, 34–38, 72, 39–51, 53–57, 59–63, 65, 66; 52 and 64 dropped). ELSEWHERE = owned by another sub-project in `GHL-PARITY.md` (row id), most with no spec yet. MISSING = in no plan, or a parity row marked Done that the code does not show.
**Priority.** Now = matters for Renan's first clients (Trifecta Funding, agency businesses). Later = polish.
Product rules applied: own design, not a GHL copy (pipelines-own-design); GHL base features are table stakes (ghl-parity-plus); credit repair on hold, funding-only demo (credit-repair-hold); no funding offers to clients' consumers (funding-offer-policy).

---

## Top 20 MISSING (not in the engine plan), most valuable first

| # | Gap | Evidence | Fits | Priority |
|---|---|---|---|---|
| 1 | Contact owner and deal owner are not shown or editable anywhere in the app. The columns exist and workflows write them (round robin, Task 68), but no screen shows who owns a contact or deal. GHL-PARITY A1/B2 say Done. | `contacts.owner_user_id` core_schema.sql:87, `opportunities.owner_user_id` :172; action field contacts.ts:19; contact Details lists no owner (contacts/[contactId]/page.tsx:143-150); grep finds no owner field in contact-form, edit-contact, opportunity-form, board-card | New small task now (owner picker plus display on contact, deal, board card), before the E3 gate | Now |
| 2 | A funding fee line cannot become an invoice. `deal_fees` stops at "to_invoice", and the money section tells staff to invoice in another tool. ROADMAP F promises "funded → automatic fee invoice". | src/lib/funding/money.ts:101, :141 | Carry to Task 34 ("Invoice this fee": creates the invoice on the default provider, Authorize.net or Manual; a payment event moves the fee line to paid; money-grant rules EN10) or Task 41 | Now |
| 3 | No invoice page hosted by Trifecta. Manual has no link, and Authorize.net has only a hosted payment step (Task 41). The customer has nothing to view, print or save as PDF. | invoices.hosted_url only (payments.sql:100); Task 34 "Send (by the default provider)" says nothing for Manual | Task 34: `/i/[token]` (no-store, token-only URL; reuse Task 36's `/e/` pattern) with business details, lines, totals, due date, pay button or pay instructions, print stylesheet | Now |
| 4 | No client-level Invoices and payments screen. Task 24 lists invoices only on contact and deal pages. GHL shows four totals (draft, due, received, overdue: count and amount), date range, search, status filter, export, and a transactions list. | Task 24 UI (plan, Task 24 Interfaces "UI"); GHL `invoices/dashboard`, `payments/transactions` (rea-invoices.md, rea-pay-Transactions.md); parity M4 is ELSEWHERE #9 with no spec | Task 34 (or a new task right after 26); totals come from the same query as `payment_summary` | Now |
| 5 | There is no way to void, edit, resend or copy an invoice. The status `void` exists, but no action sets it. | invoices status check payments.sql:95; actions in payments.ts (working tree): createInvoice, recordPayment, voidManualPayment, setDefaultProvider only | Task 34 (void stops the sweep and chaser, since both read open invoices only) | Now |
| 6 | Invoice numbers are `INV-<global id>`: not sequential per client, and they reveal platform-wide volume. GHL uses a prefix plus a sequence per account; estimates have their own prefix. | private.invoice_number() payments.sql:119-126 | Task 34: `payment_settings.invoice_prefix` and a per-client counter (row lock); estimate prefix in Task 36 | Now |
| 7 | No invoice defaults: due-after days, terms and notes, title. The business details on an invoice (name, address, phone, logo) are not specified. | `payment_settings` has the provider only (payments.sql:41-44); Task 34 adds tax_rates and late_fee only | Task 34 (business details from the client record; logo when brand kit 1b lands) | Now |
| 8 | No customer receipt after a payment, and no team alert templates for payment failed, invoice not sent, or estimate accepted/declined. GHL has both lists. | Task 82 built team alerts and the `internal_notice` action (catalog kind); no template in Tasks 26/36/37 uses them for payments | Templates: `payment_receipt` (Task 26), team alert nodes in `failed_payment` (37) and `estimate_follow_up` (36) | Now |
| 9 | No one-off text or email from the contact page. Task 38 builds `message_begin` for text-to-pay only, although its title says "every one-off customer message". | plan Task 38 Interfaces (`requestPayment` is the only caller) | Carry to Task 38: a plain "Send a text / Send an email" box through the same gate (the cheapest step toward the #3 inbox) | Now |
| 10 | No product or service catalog. GHL products have prices (one-time or recurring, setup fee, trial, compare-at), variants and taxes. Our invoice lines are typed every time. | Task 34 `Line` type; parity M13 ELSEWHERE #9 (Gap) | Task 34 minimal: saved items (name, description, unit price, taxable), picked into lines; recurring prices with Task 35/37 | Now for agency packages |
| 11 | Standard contact fields missing: address (street, city, state, ZIP), date of birth, website. The company is stored but not shown on the contact page. Invoices need the customer's address. | contacts table core_schema.sql:77-95 (no address, DOB or website); page.tsx:143-150; packs define only `state` | 1e (A1/A2) or carry the address to Task 34 for invoices | Now (address), Later (rest) |
| 12 | Tasks: no edit (due date, assignee, title), priority or description. Notes: no edit, delete or pin. | actions: createTask, completeTask (tasks.ts:16, :26); addNote (activities.ts:21) | ELSEWHERE 1e (A35, A38), but editing tasks is basic: new small task | Now (task edit), Later (rest) |
| 13 | Appointments have no assigned team member, location or meeting link, and cannot be rescheduled from the UI. GHL events carry an assigned user, resources, an address, all-day and recurring flags. | appointments.sql:13-33; actions createAppointment, markAppointment (appointments.ts:23, :34) | Calendar booking is #8 (no spec). Carry to Tasks 48 and 66 (map the booking host to a team member), plus a small column now so team alerts can reach the person who has the meeting | Now (assigned member) |
| 14 | Attribution is only `contacts.source`. GHL keeps first and latest touch with UTM fields, gclid/fbclid, referrer, landing page and ad ids, on contacts and deals. | core_schema.sql:86; webhook mapping maps `source` and custom fields only (webhooks.ts:87-99) | ELSEWHERE #6 (N6). Carry to Tasks 47 and 50: write UTM and click ids into first-touch fields when a lead is created | Now for agency ad clients |
| 15 | The subscription mirror has no trial and no setup fee, and there is no way to create a subscription in the app (GHL "+ Add subscription"). | Task 37 `subscriptions` columns (plan) | Carry to Task 37 (`trial_ends_on`, status words incl. "Trialing"); creating one: #9 (M14) | Later (recurring invoices in Task 35 cover retainers) |
| 16 | No reusable payment links: named, with items, an on/off switch, a redirect after paying and a usage count. Today a link exists only per workflow step or per text-to-pay. | spec.ts:23-47 (`payment.create_link`); Task 38 | #9 (M11 partly), or a Task 38 extension | Later |
| 17 | A late fee is charged once. GHL repeats it (every N days or weeks, up to a maximum count) and tracks collected late fees. | Task 34 `LateFee` (grace_days, cap_cents only) | Carry to Task 34 (frequency plus max count; the cap still applies) | Later |
| 18 | Estimates: no expiry setting or sweep, although the status `expired` exists; no estimate prefix. | invoices status check payments.sql:95; Task 36 Interfaces | Carry to Task 36 (`estimate_expiry_days`, the daily sweep sets expired and emits `estimate.expired`) | Now for agency proposals to their customers |
| 19 | Coupons: no on/off switch, no per-customer count (only `once_per_contact`), no product restriction. | Task 34 `coupons` columns | Carry to Task 34 (`active`, `limit_per_contact int`); product restriction after item 10 | Later |
| 20 | No general files on a contact (internal uploads, received files). Documents show only for funding packs (vault) plus signing requests. | page.tsx:51-52 (`isFundingPack`), :224, :314 | ELSEWHERE #7 (O13 media) or 1e; Task 65 (Drive) is client-Google only | Later |

---

## 1. Contact record

| Feature | State | Where | Notes |
|---|---|---|---|
| Name, email, phone (E.164), source, tags, custom fields, time zone, added date | HAVE | core_schema.sql:77-95; timezone engine_tables.sql:241; page.tsx:142-157 | |
| Owner (assigned to) | MISSING in UI | see Top 20 #1 | Data and workflow assignment exist (Task 68) |
| Followers | ELSEWHERE #11 (A4) | none | Later |
| Several emails and phones | ELSEWHERE 1e (A2) | one each, core_schema.sql:84-85 | Later |
| Address, DOB, website | MISSING | Top 20 #11 | |
| Contact type (lead, customer) | HAVE via pack field | GHL-PARITY A3 | |
| DND per channel (sms, email, voice; "all" = three rows), with source and audit | HAVE | contact_dnd 20261013045153_contact_dnd.sql:21-32; contact_dnd_set 20261013053455_contact_dnd_fixes.sql:45; UI page.tsx:219-220 | Better: the source is kept (STOP, carrier, unsubscribe, GHL, workflow), opt-outs need a plain confirm to lift (EN127, EN128) |
| DND for Facebook, WhatsApp, inbound calls and SMS | MISSING | GHL dndSettings and inboundDndSettings (rea-contact-detail.md) | #3 when those channels exist; inbound DND is Later |
| Consents with evidence and history | HAVE | consents core_schema.sql:229-245; page.tsx:171-216 | Better than GHL's on/off flag |
| Tags (inline, settings list) | HAVE | core_schema.sql:88; settings/tags | Tag rename across contacts: 1e (A11); tag categories SKIP (A12) |
| Custom fields (10 types, required, order) | HAVE | field_definitions core_schema.sql:104-118 | Folders, search, file upload, hide-empty: 1e (A7, A8) |
| Custom values (named reusable values) | PLANNED elsewhere | placeholder registry done (Task 2); user-defined values: brand kit 1b (A9) | |
| Attribution (first and latest touch, UTM, click ids) | MISSING / ELSEWHERE #6 (N6) | Top 20 #14 | |
| Lead score with its reasons | PLANNED Task 71 | plan Task 71 | Better: every score shows the events behind it |
| Activity timeline (notes, calls, texts, emails, stage changes, signing, system lines) | HAVE | activities core_schema.sql:211-224; page.tsx:250-256 | Payments add a timeline line (Task 24, payments.sql:239 `payment_effects`). Form submitted and page visited: #7 and #6 (K20). Timeline filters by kind: MISSING (Later) |
| Notes | HAVE (add only) | activities.ts:21 | Edit, pin, title: 1e (A38) |
| Tasks | HAVE (create, complete, assign, due) | tasks.ts:16, :26; page.tsx:260-265; My tasks page | Edit and priority: Top 20 #12 |
| Appointments on the contact | HAVE (manual create, status) | appointments.sql:13-33; page.tsx:267-275 | Top 20 #13 |
| Opportunities on the contact (one card per deal) | HAVE | page.tsx:277-312 | |
| Documents | HAVE for funding (vault) and signing | page.tsx:224, :314; Documents & Contracts 84a–85b | General files: Top 20 #20 |
| Companies (associations) | HAVE (table, actions); no list or contact display | companies core_schema.sql:64-73; companies.ts:11, :22 | Company list: 1e (A31); several companies per contact: 1e (A33); custom-object associations: Task 67 spec, waiting for Renan |
| Workflows the contact is in | HAVE | ContactAutomations page.tsx:335-336 | |
| Payments rail (customer since, total spent, invoices, subscriptions) | PLANNED Task 24 (invoices section); totals MISSING | Task 24 UI | "Total paid" and "customer since" are cheap from `payment_summary`: carry to Task 24's follow-up or Task 34 |
| AI action log | PLANNED Task 33 (run log keeps model, tokens, label) | plan Task 33 | |
| Created-by footer, audit link per contact | MISSING / ELSEWHERE 1a (O9) | | Later |
| Client portal link | ELSEWHERE #9 (K10) | | Later |

## 2. Conversations

| Feature | State | Where | Notes |
|---|---|---|---|
| Texts out (client's own Twilio, GHL as SMS provider), inbound texts, STOP and plain-language opt-outs | HAVE | Tasks 27, 28, 70 (twilio_own_account, sms_opt_out, ghl_sms migrations) | Better: plain-language opt-outs honoured and confirmed once (A28) |
| Email out (Gmail, Resend), unsubscribe link, bounces and complaints | HAVE | Tasks 21, 58 (resend migrations) | Gmail is send-only; replies are marked by hand ("Mark replied", Task 23) |
| Calls, voicemail, missed-call text-back | HAVE | Task 83 (calls.sql:23) | |
| Messages and calls in the contact timeline | HAVE | page.tsx:255 (timelineMessages, timelineCalls) | |
| One-off send from the contact | MISSING | Top 20 #9 | |
| Unified inbox (my or team, unread, filters) | ELSEWHERE #3 (E1, E14) | no spec | |
| Drafts and scheduled send | ELSEWHERE #3 (E12) | | |
| Snippets (saved replies) | ELSEWHERE #3 (E11) | | Could ride on item 9 later |
| Internal comments with @mentions | ELSEWHERE #3 (E10) | | |
| Response-time SLA | ELSEWHERE #6 (E16) | | |
| WhatsApp, Facebook, Instagram | ELSEWHERE #3 (E6, E7) | | Later |
| Email open and click tracking | Not offered by design | Task 71 note: "it sends without open tracking" | Link clicks are tracked (`link.clicked`, Task 21) |
| "Mark as read" from a workflow | ROADMAP 4c (after the inbox) | ROADMAP.md row 4c | |

## 3. Opportunities and pipelines

| Feature | State | Where | Notes |
|---|---|---|---|
| Several pipelines, stages with kind open/won/lost, board with drag, deal page | HAVE | core_schema.sql:133-191; src/lib/pipelines/board.ts | |
| Stage checklists | HAVE | 20261008181313_stage_checklists.sql | Better (GHL has none) |
| "Deal has not moved" trigger | HAVE | Task 79 (20261011191726_stale_deals.sql) | Better |
| Deal page lists only that deal's invoices and appointments | PLANNED Task 24 / HAVE (appointments) | parity B21 | Better (348-vote GHL request) |
| Owner on the deal and board card | MISSING in UI | Top 20 #1 | |
| Lost reasons, cross-pipeline move, filters, saved views, totals per stage, bulk actions, deal CSV import | ELSEWHERE 1a (B6, B8–B10, B13, B15, A20) | parity plan Tasks 28–34, 39 | |
| Stage win probability, forecast | ELSEWHERE #6 (B18) | | |
| Conditional fields, pipeline permissions, card layouts, extra contacts on a deal | ELSEWHERE 1e (B4, B7, B14, B17) | | |
| Followers on deals | ELSEWHERE #11 (A4) | | |
| Attribution on the deal | MISSING / ELSEWHERE #6 | Top 20 #14 | |

## 4. Calendars and appointments

| Feature | State | Where | Notes |
|---|---|---|---|
| Appointments with status (booked, confirmed, cancelled, no-show, completed), Google Calendar sync | HAVE | appointments.sql:13-33; Task 22 | Google sync writes no Google invites (EN106) |
| Reminders, confirm by reply, reschedule request, no-show rebook | HAVE | `appointment_reminders`, `no_show_rebook` (packs/shared/workflows.json); EN116, EN117, EN146, EN147 | Better: a moved appointment moves its reminders |
| Assigned member, location or meeting link, reschedule in the UI | MISSING | Top 20 #13 | |
| Booking pages, availability, round robin, services | ELSEWHERE #8 (D1–D15) | no spec | Interim: Calendly Task 48, Cal.com Task 66, Microsoft 365 Task 53 (PLANNED) |
| Recurring events | ELSEWHERE #8 (D11) | | |

## 5. Payments

| Feature | State | Where | Notes |
|---|---|---|---|
| Default provider per client, Manual provider | HAVE (SQL), Task 24 in progress | payment_settings payments.sql:41-44; providers/manual.ts | Stripe refused for funding and credit repair (PY001, payments.sql:54) |
| Invoices: contact, deal, provider, number, kind (invoice, payment link, estimate), status, total, paid, due date, hosted link, sent and paid times | HAVE (SQL) | payments.sql:85-110 | No issue date (created_at serves); no title, terms, attachments |
| Numbering with prefix and sequence | MISSING | Top 20 #6 | |
| Line items, discount, coupons, several tax rates, totals while typing | PLANNED Task 34 | plan Task 34 | Tax-inclusive prices: MISSING (Later; carry to Task 34 as a flag) |
| Product catalog with recurring prices and variants | MISSING / ELSEWHERE #9 (M13) | Top 20 #10 | |
| Payment schedule, deposits, installments | PLANNED Task 35 | | Better: works on every provider (GHL: Stripe, Authorize.net, NMI only) |
| Partial payments | HAVE (status `partially_paid`; manual amount) | payments.sql:95, :412 | A minimum-percent setting for online partial payments: MISSING (Later) |
| Late fees (flat or percent, grace, cap) | PLANNED Task 34 | | Repeat frequency: Top 20 #17 |
| Processing fees passed to the customer | SKIP by design (M23) | Task 34 reserves `processing_fee_cents` with check = 0 | Safer: counsel first |
| Tips | PLANNED Task 34 (where the provider's page supports them) | | |
| Attachments on invoices | MISSING | | Later |
| Terms on invoices | MISSING | Top 20 #7 | |
| Reminders: before due (−3 days), chaser after due (days 1, 7, 14; task on day 30) | PLANNED Tasks 35 and 26 | | Better: an editable workflow; covers every open invoice, not only invoices made after switching on (M5); quiet hours, send window and closed days apply (Tasks 5, 81, 3); contact or business time zone (Task 74) |
| Customer notifications (invoice sent, receipt, failed payment, renewal reminder) | Partly PLANNED (Tasks 34, 37); receipt MISSING | Top 20 #8 | |
| Team notifications | MISSING as templates | Top 20 #8 | The alert channel exists (Task 82) |
| Estimates with accept and decline, follow-up cadence | PLANNED Task 36 | | Expiry and prefix: Top 20 #18. Better: coupons on estimates (GHL cannot) |
| Recurring invoices | PLANNED Task 35 | | Better: every provider, our scheduler |
| Subscriptions: mirror, renewal reminder, Cancel action, retry on every provider | PLANNED Task 37 | | Better: cancel action and "an upgrade cancels the old plan" (M16, 199 votes); trial and setup fee: Top 20 #15 |
| Transactions list with refunds and filters | MISSING | Top 20 #4 | Card brand and last 4 digits: MISSING (Later) |
| Refunds | PLANNED Tasks 24 (action), 26 (Stripe) | spec.ts:47 | Better: shown only where the provider supports them (capabilities.ts) |
| Payment links | PLANNED Task 24 (`payment.create_link` step), Task 38 (text-to-pay) | spec.ts:27 | Reusable links: Top 20 #16. Better: AI can never set an amount (AI_AMOUNT) |
| Coupons | PLANNED Task 34 | | Top 20 #19 |
| Providers: Stripe Connect, Square, PayPal, Authorize.net, NMI, LawPay (held), QuickBooks Payments | PLANNED Tasks 26, 39–42, 44, 54 | | Better: one capability matrix; no platform fee (FR66) |
| Accounting sync (QuickBooks, Xero) | PLANNED Tasks 54, 63 | | |
| Invoice viewed tracking, test mode | MISSING | GHL `lastVisitedAt`, `liveMode` | Later; viewed tracking comes free with Top 20 #3 |
| Money numbers: collected this month (client dashboard, HQ) | HAVE (SQL) | payment_summary payments.sql:491; agency_hq_summary :513 | |
| Funding fee line to invoice | MISSING | Top 20 #2 | |
| Gift cards, order forms, Tap to Pay | SKIP (M24, M18, M19) | | |
| Documents & Contracts (e-sign) | HAVE | Tasks 84a–85b (signing migrations 20261013144804 to 20261013214752) | Our own module (EN122) |

Note: GHL-PARITY.md still lists invoices (M3), late fees (M7), deposits (M8) and recurring invoices (M6) under #9. The engine plan now builds them (Tasks 24, 34–37), so #9 keeps only the catalog, subscription creation, payment-links page, ACH and the client portal.

## 6. Workflows

| GHL definition part | State | Where | Notes |
|---|---|---|---|
| Triggers with conditions | HAVE | definition.ts:267-270 (kind, params, segment `filter`); catalog.ts:455-631; spec.ts:64-70 | Better: params match by containment (H2) |
| Actions | HAVE (core, webhooks, Google, payments, signing) | catalog.ts:630 | Email attachments: MISSING (Later) |
| If/else branches with AND/OR condition sets | HAVE | definition.ts:51; Task 73 | |
| Waits (duration, until, record date, event, recurring, condition) | HAVE | definition.ts:135-160; Task 74 | Better: a condition wait re-checks without writing history |
| Allow re-entry (`allowMultiple`) | HAVE | definition.ts:251 (`never`, `after_end`, `queue`) | Better: a queued re-entry keeps one pending start (H5) |
| Stop on response | HAVE | definition.ts:252 (`stop_on_reply`), goals :272 | Better: goals can also jump (`go_to`) |
| Time zone | HAVE | definition.ts:254 (contact or business) | |
| Sender (from name, reply-to) | HAVE | definition.ts:263; Task 81 | GHL also sets a from-number; ours picks the client's number (Tasks 27, 70) |
| Send window | HAVE | definition.ts:255-262 | |
| Scheduled pauses | HAVE | client_closed_days engine_tables.sql:198; `pause_on_closed_days` definition.ts:253 | Better: no 15-range cap; yearly ranges (H7) |
| Versions, restore a version | HAVE | workflow_versions engine_tables.sql:43; workflow_restore_version 20261011185029_workflow_trash_guards.sql:72 | Better: a run started on v1 finishes on v1 (H4) |
| Auto-save | HAVE | workflow-builder.tsx:23, :63 | |
| Validation before publish | HAVE | publish-check.ts; workflow_publish 20261011185029_workflow_trash_guards.sql:10 | Better: errors shown on their step card |
| Counts per step, split counts | HAVE | workflow_step_counts 20261011050750_workflow_list.sql:26; workflow_split_counts 20261011145850_split_path_ids.sql:13 | |
| Folders, trash and restore, Needs attention, failing alert | HAVE | workflows.folder, deleted_at engine_tables.sql:25-26; Tasks 16, 78 | |
| Test run and run log | HAVE | workflow_test_log 20261011050752_workflow_test_log.sql:85 | Better: a test run sends nothing |
| Approval step | PLANNED Task 32 (in the schema already, definition.ts:59) | | Better: GHL has no approval node (G4) |
| AI steps | PLANNED Task 33 | | Off for funding and credit clients (AI_PACK_EXCLUDED) |
| Describe-it builder | HAVE (seam), Task 18; full version: #2b | | |
| Sticky notes, workflow notes | MISSING | GHL `sticky-notes-all`, `workflowNote` | Later: a `notes text` column on workflows, shown in the builder |
| Permission per workflow (read, write) | MISSING | GHL `permissionMeta` | Later; roles cover it today |
| Custom code step | Not placed (H10) | plan "Not placed" | Needs a spec and a ruling |

## 7. Reporting

| Feature | State | Where | Notes |
|---|---|---|---|
| Client dashboard (pipelines, open deals, won, leads by source) | HAVE | src/lib/dashboard/summary.ts:18-42 | |
| Agency HQ across clients | HAVE | agency_hq_summary payments.sql:513 (newest); src/app/(app)/hq | |
| Collected this month, new reviews this month, AI use this month | PLANNED Tasks 24, 31, 33 | | |
| Funding numbers tiles | HAVE | src/components/funding/hq-panels.tsx:29-65 | |
| Custom dashboards, scheduled report emails, call, appointment and agent reports | ELSEWHERE #6 (N1, N2, N7–N9) | no spec | |
| Monthly "time given back, money recovered" report (ROADMAP mission) | ELSEWHERE #6; no task builds it | Task 24 builds `payment_summary.recovered_cents` only | Now for retention: a small monthly email per client could follow Task 26 |

## 8. Reputation

| Feature | State | Where | Notes |
|---|---|---|---|
| Review request by workflow, tracked review link, ends on click | HAVE | `review_request` template (packs/shared/workflows.json); `clients.review_url` engine_tables.sql:245; Task 21 | |
| Google reviews list, reply, "Review received" trigger, dashboard count and average | PLANNED Task 31 | | Better: a reviewer who matches two contacts makes a task instead of guessing (I5) |
| AI reply drafts | PLANNED Task 33 | | Better: always behind an approval; no auto-pilot (I6) |
| Facebook and other review sources | MISSING | GHL `reputation/integrations/sources` | Later |
| Review QR code, trend chart, review widget, listings | ELSEWHERE #5, #7, #4b (I2, I3, I7, I10) | | Later |

---

## Where our design is already better (cited above)
Version pinning, queued re-entry, uncapped closed days, send windows and condition waits (workflows); DND with source and confirmation, plus consent history with evidence (contact); stage checklists and the stale-deal trigger (pipelines); the invoice chaser as an editable workflow covering every open invoice on every provider; reversible manual payments (GHL cannot undo "Paid"); a capability matrix that hides unsupported actions; no platform fee on client payments; surcharges blocked until counsel answers; coupons on invoices and estimates; a Cancel Subscription action that also ends the old plan on an upgrade; AI behind approvals with a monthly cap; our own e-signature.

## Carries for the controller, by task
- **New small task (now):** owner picker and display on contact, deal and board card (#1); task edit (#12).
- **Task 24 follow-up or 34:** "Total paid, customer since" on the contact.
- **Task 26:** `payment_receipt` template (#8).
- **Task 34:** fee line to invoice (#2), `/i/` invoice page with print (#3), client Invoices page with totals and transactions (#4), void, edit, resend, copy (#5), per-client prefix and sequence (#6), defaults for due days, terms and title plus business details (#7), saved items (#10), customer address (#11), late-fee frequency (#17), coupon on/off and per-contact limit (#19), tax-inclusive flag.
- **Task 36:** estimate expiry sweep and prefix (#18); team alert on accept or decline (#8).
- **Task 37:** trial and setup fee in the mirror (#15); team alert in `failed_payment` (#8).
- **Task 38:** a general one-off text or email box on the contact (#9).
- **Tasks 47, 50:** first-touch UTM and click ids (#14).
- **Tasks 48, 66:** map the booking host to a team member; an `assigned_user_id` on appointments (#13).
