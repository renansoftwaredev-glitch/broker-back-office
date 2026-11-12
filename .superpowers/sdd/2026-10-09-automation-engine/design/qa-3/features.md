# QA-3 phase A: the feature map

Read-only map of everything a user can do in the app, written for phase B (every item operated by hand, with real clicks and real typing).
Brief: `LEDGER\qa-3-brief.md`. Code read: lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine` at
`6e5be416` (QF-3 + QF-4 merged, merge gate running). Nothing was run against the app or the database; no file outside this folder changed.

## How to read it

- **ID**: area prefix and number. `FUN` funding, `CRM` CRM core, `AUT` automate, `PAY` get paid, `AGY` agency level and the shell, `SET` client
  Settings (part of area 5), `PUB` public pages, `JOB-<area>-n` a background job a user starts or sees.
- **Route**: `:c` is a client id, `:d` a deal, `:id` a contact, `:w` a workflow, `:token` a link's token. "…/settings/x" is `/clients/:c/settings/x`.
- **Control**: the words on screen, in quotes where they are the exact words; "·" separates the fields from the button that sends them.
- **Action / API**: the server action or route the control reaches. `A/` = `src/lib/actions/`, `C/` = `src/components/`; other paths are from
  the repo root or `src/app/`. The line is the `export async function` line.
- **Outcome**: what proves it worked: what is saved, where it shows after a reload, what the contact or signer then sees.
- **Roles**: `O` owner, `A` admin, `S` staff assigned to the client, `S$` staff with the money grant, `SV` staff with the vault grant (plus a
  recent code where it says step-up). Most rules are also enforced by the database (row-level security and RPC checks); the column says who
  the screen offers it to. Public pages name who uses them.
- **E2E**: the spec and the test's line, then HOW the test drives it:
  `T` typed with `keyboard.type` or `pressSequentially`; `K` keyboard keys only (Tab, Enter, arrows, Escape); `C` mouse clicks (a
  `selectOption` counts as a choice); `F` `fill` (the value is set, not typed); `D` mouse drag (`mouse.down/move/up` or Playwright `dragTo`);
  `U` `setInputFiles`; `R` a direct HTTP request (a webhook, a worker tick, a form post, an action reached without the page); `S` the state
  was made by SQL, the admin client or a script, not by the control; `H` the DOM or clipboard set by `evaluate`; `—` no test.
  Every e2e runs in **Chromium only** (`playwright.config.ts` has no other project) and with every vendor on a local mock.
- **GAP**: no test drives it the way a person does: no test at all, or the text it needs is only ever `fill`ed, or it is only reached by
  `R`/`S`/`H`. A click-only control covered by `C` is not a GAP.
- **EDITOR**: a rich editor, a drag and drop, or a custom input (contenteditable, canvas, a typeahead or combobox, a key-driven grid, a code
  box, a file sealed in the browser). These broke in signing; phase B tests them also in Firefox and WebKit.

What the e2e suite does, in numbers (tests/e2e, 105 files, 640 tests): `fill` 678 times, `keyboard.type`/`pressSequentially` 73, mouse drag
in 4 places (the deal board, the stage list, a workflow folder, the signature pad), `setInputFiles` 25. Real typing reaches the booking
pages, the Book dialog, the composer's "/" and "@", the workflow message editor, the signing field editor and writer, the receptionist
knowledge page, number porting, the owner interview, statuses and the staff code. Everything else that takes text is filled.

**For phase B (from the code, not run):** in a production build (`next start`) a vendor address that is not the vendor's own makes that
connector refuse to start (`TEST_OVERRIDE_IN_PRODUCTION`, src/lib/connectors/test-override.ts:68). With QA-1's dead-port setup every item
whose outcome needs an outside service (section 7) can be operated but its last step fails by design: an email or text received, a payment
marked paid, a Google event, an AI answer, a statement read. Those outcomes need either the test accounts in section 7 or a `next dev` run
on the e2e mocks.

## 1. Funding

Funding HQ and the deal page show on the `funding` pack only (`FundingOnly`, 404 elsewhere: funding-hq.spec.ts:593). Lenders, Programs and Broker profile also need the `lender_hub` module on the plan (`module: "lender_hub"`, src/lib/nav.ts; plans.spec.ts:674-772). Dollar amounts need the money grant; opening stored documents and numbers needs the vault grant and a recent code (step-up).

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| FUN-001 | /clients/:c/funding | Page loads: headline sentence, Needs you, numbers, route | page `funding/(hq)/page.tsx`; `loadBroker`, `fundingFiles` (src/lib/data/lenders.ts:33, :183) | Counts match the deals; stuck file named as Agency HQ names it | O/A/S (dollars S$ only) | funding-hq.spec.ts:168, :407, :704 · C+S; demo-funding.spec.ts:122 · S | |
| FUN-002 | /clients/:c/funding | "Choose a processor" select | `C/funding/hq/header.tsx:31` (URL filter) | Route, sentence and needs narrow to that owner; money stays client-wide | O/A/S | funding-hq.spec.ts:479 · C | |
| FUN-003 | /clients/:c/funding | "Scorecard period" (Jan 1 to today, other dates) | `C/funding/hq/scorecard.tsx:112` (URL) | Scorecard numbers for that period; an unreadable period said so | O/A/S | funding-hq.spec.ts:529 · F | GAP |
| FUN-004 | /clients/:c/funding | "Review the numbers" card (statement numbers waiting) | link to the deal's Review phase | Card only for vault holders; opens the deal at Review | O/A/SV | funding-hq.spec.ts:651 · C | |
| FUN-005 | /clients/:c/funding | "Next lender to join" · "Open now" | `startProgram` A/programs.ts:102 (`C/funding/hq/next-lender.tsx`) | A lender-program deal is made and opened | O/A/S (lender_hub) | — | GAP |
| FUN-006 | /clients/:c/funding | "New application" / New deal → staff form | link to /funding/apply | Opens the staff application form | O/A/S | funding-hq.spec.ts:545 · C | |
| FUN-007 | /clients/:c/funding/apply | Staff application form · "Save the application" (held boxes, each lender in or out, owners) | `createContact` A/contacts.ts:55, `createCompany`/`updateCompany` A/companies.ts:11/:22, `createOpportunity` A/opportunities.ts:33 (`C/funding/apply/staff-form.tsx`) | A business funding deal with contact and company; lender choices kept; client's required field asked first | O/A/S | funding-apply.spec.ts:567 · F; funding-hq.spec.ts:545 · F | GAP |
| FUN-008 | /clients/:c/funding/apply | Custom fields on the staff form | `C/custom-field-input.tsx` | Required custom field blocks save until answered | O/A/S | funding-hq.spec.ts:545 · F | GAP, EDITOR |
| FUN-009 | /clients/:c/funding/lenders | "Lender views" tabs, "Find lenders" search, "Show offboarded" | page `funding/lenders/(list)/page.tsx:74,88` (URL) | List narrows; offboarded tab appears | O/A/S (lender_hub) | lenders.spec.ts:42 · C | GAP (search typed by nobody) |
| FUN-010 | /clients/:c/funding/lenders | "Add a lender" · "Add lender" (name, kind, channel, portal, turn time, bans double funding, next review, conduct notes) | `saveLender` A/lenders.ts:122 (`C/funding/lender-form.tsx:219-252`) | Lender row in the list and on its page after reload | O/A/S | lenders.spec.ts:42 · F | GAP |
| FUN-011 | /clients/:c/funding/lenders | Research directory loads once ("programs from the research") | `loadLenderDirectory` A/lenders.ts:161 | Programs listed once, not doubled on a second load | O/A | lenders.spec.ts:42 · C | |
| FUN-012 | /clients/:c/funding/lenders/:l | "Edit lender" · "Save lender" | `saveLender` A/lenders.ts:122 | New values after reload | O/A/S | lenders.spec.ts:191 · F | GAP |
| FUN-013 | /clients/:c/funding/lenders/:l | Pause / Offboard (asks first) / Reactivate | `setLenderStatus` A/lenders.ts:143 | Status word changes; records kept; Audit log names it; paused lender drops out of new matches, open submission stays | O/A | lenders.spec.ts:191 · C; submissions.spec.ts:312 · S+C | |
| FUN-014 | /clients/:c/funding/lenders/:l | "Add an agreement" · "Add agreement"/"Save agreement" (program, signed agreement file, status) | `saveAgreement` A/lenders.ts:207 (`C/funding/agreement-form.tsx:92-114`) | Agreement on this lender only; blank terms read "not stated" | O/A | lenders.spec.ts:97 · F+U | GAP |
| FUN-015 | /clients/:c/funding/lenders/:l | Commission rules · "Add rule"/"Save rule" (product, position, rate, paid on, timing, renewal rate, section) | `saveCommissionRule` A/lenders.ts:263 (`C/funding/commission-rules.tsx:85-106`) | Rule row after reload; hidden from staff without money | O/A, S$ | lenders.spec.ts:170 · C (hidden check only) | GAP |
| FUN-016 | /clients/:c/funding/lenders/:l | "Add criteria for a product" · "Save criteria" (needs source and checked date) | `saveCriteria` A/lenders.ts:366 (`C/funding/criteria-form.tsx`) | Criteria with source and date shown; missing source refused | O/A | lenders.spec.ts:134 · F | GAP |
| FUN-017 | /clients/:c/funding/programs | "Program views" tabs, "Find programs" | page `funding/programs/page.tsx:128,142` | Groups programs; Kapitus gap in words | O/A/S (lender_hub) | lenders.spec.ts:244 · C | GAP (search) |
| FUN-018 | /clients/:c/funding/programs | Program card · "Start the application" | `startProgram` A/programs.ts:102 (`C/funding/program-card.tsx`) | A deal tracks the application | O/A/S | lenders.spec.ts:330 · C | |
| FUN-019 | /clients/:c/funding/programs | Program card · "Mark submitted" | `markProgramSubmitted` A/programs.ts:164 | Follow-up task added | O/A/S | lenders.spec.ts:330 · C | |
| FUN-020 | /clients/:c/funding/programs | Application pack: each document's download; "Reveal" owner's SSN (reason + code) | `openLastFour` A/programs.ts:188, `openVaultItem` A/vault.ts:166 (`C/funding/vault-open-dialog.tsx:166`, `C/funding/step-up.tsx:48`) | Value shown after reason and fresh code; each open logged | O/A/SV | lenders.spec.ts:353 · F; lenders.spec.ts:409 · C | GAP, EDITOR (6-digit code) |
| FUN-021 | /clients/:c/funding/profile | Broker profile form (legal name, DBA, entity, address, phone, email, staff, states, insurance, references) · Save | `saveBrokerProfile` A/programs.ts:82 (`C/funding/broker-profile-form.tsx:63-109`) | Values after reload; footer line on every public funding page; warning while no address | O/A | funding-consent.spec.ts:356 · F | GAP |
| FUN-022 | /clients/:c/funding/profile | Copy the footer line | clipboard | Clipboard holds the line as typed | O/A | funding-consent.spec.ts:356 · C | |
| FUN-023 | /clients/:c/funding/partners | "Start the program"/"Save program" (program name, type) | `savePartnerProgram` A/partners.ts:38 (`C/funding/partner-forms.tsx:70`) | Program saved; partner link issued | O/A | partners.spec.ts:92 · F | GAP |
| FUN-024 | /clients/:c/funding/partners | "Add a partner" · "Add and send sign-in link" (partner name, type, person's name, email) | `addPartner` A/partners.ts:84 | Partner row; sign-in email sent (mail) | O/A | partners.spec.ts:92 · F | GAP |
| FUN-025 | /clients/:c/funding/partners | "Send a sign-in link to all active partners" · "Send the links" | `sendAllPartnerSignInLinks` A/partners.ts:163 | One email per active partner | O/A | partners.spec.ts:796 · C | |
| FUN-026 | /clients/:c/funding/partners | "Add the starter documents" | `addPartnerStarterDocuments` A/signing.ts:683 | Agreement and W-9 templates exist for partners | O/A | partners.spec.ts:428 · C | |
| FUN-027 | /clients/:c/funding/partners/:p | "Edit details" · "Save details"; "Edit person" · "Save person" | `updatePartner` A/partners.ts:111, `updatePartnerPerson` A/partners.ts:123 | New values after reload | O/A | partners.spec.ts:194 · F | GAP |
| FUN-028 | /clients/:c/funding/partners/:p | "Pause" / "Resume partner" | `setPartnerStatus` A/partners.ts:135 | Paused partner's sign-in refused in the same words | O/A | partners.spec.ts:194 · C | |
| FUN-029 | /clients/:c/funding/partners/:p | "Send a sign-in link"; "Copy the sign-in address" | `sendPartnerSignInLink` A/partners.ts:147 | Email to the partner; address copied | O/A | partners.spec.ts:92 · C | |
| FUN-030 | /clients/:c/funding/partners/:p | Referral claims · "Give credit" / "No credit" | `decidePartnerClaim` A/partners.ts:202 | Referral credited; partner sees it on Referrals | O/A/S | partners.spec.ts:248 · C | |
| FUN-031 | /clients/:c/funding/partners/:p | Documents · "Save partner documents"; "Send the agreement" / "Send the W-9" | `savePartnerDocuments` A/partners.ts:219, `sendPartnerDocument` A/signing.ts:632 | Signing request to the partner; status on the page | O/A | partners.spec.ts:428 · C | |
| FUN-032 | /clients/:c/funding/partners/:p | "Set a rate for this partner" / "Change this partner's rate" · "Save rate" / "Use the program rate" | `setPartnerCommission` A/partners.ts:237 | Rate shown; commission lines use it | O/A | — | GAP |
| FUN-033 | /clients/:c/funding/partners/commissions | Commission rule · save / clear | `saveCommissionRule` A/commissions.ts:37, `clearCommissionRule` A/commissions.ts:55 (`C/funding/commission-forms.tsx`) | Rule shown; lines computed from it | O/A, S$ | — | GAP |
| FUN-034 | /clients/:c/funding/partners/commissions | Line · "Approve" / "Cancel line" / catch up | `approveCommissionLine` :76, `cancelCommissionLine` :88, `catchUpCommissionLine` :100 (A/commissions.ts) | Line state changes; partner Earnings shows it | O/A, S$ | — | GAP |
| FUN-035 | /clients/:c/funding/partners/commissions | "Add an adjustment" · "Add the adjustment" (amount, why) | `adjustCommission` A/commissions.ts:118 | Adjustment line in the list and partner statement | O/A, S$ | — | GAP |
| FUN-036 | /clients/:c/funding/partners/commissions | "Record payout of $X" (paid on, how, reference) / "Void payout" | `recordPayout` A/commissions.ts:155, `voidPayout` A/commissions.ts:130 | Payout shown to the partner under Payments to you | O/A, S$ | — | GAP |
| FUN-037 | /clients/:c/funding/partners/commissions | Year-end export ("Check 1042") | GET `(app)/clients/[clientId]/funding/partners/commissions/year-end/route.ts:10` | Spreadsheet downloads with each partner's year | O/A, S$ | — | GAP |
| FUN-038 | /clients/:c/opportunities/:d (funding) | The six phases (Apply, Documents, Review, Lenders, Offers, Funded) · "Open <phase>", "Show more", More (Details, Tasks, Appointments, Invoices, Custom fields, History) | `C/funding/deal/phase.tsx`, `funding-deal-view.tsx` | Current phase open; others fold; headline action opens its phase | O/A/S | funding-deal.spec.ts:229, :374, :390 · C+S | |
| FUN-039 | /clients/:c/opportunities/:d | Header · "Send a status update" (Email a status update) · "Send" | `sendStatusUpdate` A/client-messages.ts:16 (`C/funding/status-update-button.tsx`) | Timeline shows the update; client gets the email | O/A/S | client-messages.spec.ts:51 · C+S | |
| FUN-040 | /clients/:c/opportunities/:d | Header · "Send the application to sign" / "Sign again" | `sendApplicationToSign` A/applications.ts:79 (`C/funding/deal/header-panels.tsx`) | Signing request made; Apply phase shows it with Void | O/A/S | funding-deal.spec.ts:914, :933 · C | |
| FUN-041 | /clients/:c/opportunities/:d | Header · "Cancel reminders" | `cancelClientMessages` A/client-messages.ts:89 | Waiting messages gone from "Messages waiting to go" | O/A/S | funding-deal.spec.ts:403 · C | |
| FUN-042 | /clients/:c/opportunities/:d | Missing band · "Ask <name> for these N items" · "Send" | `askClientForStips` A/offers.ts:221, `createDocumentLink` A/links.ts:186 (`C/funding/deal/missing-band.tsx`) | One link and one email chain for all items; items show as asked | O/A/S | funding-deal.spec.ts:403, :697, :802 · C | |
| FUN-043 | /clients/:c/opportunities/:d | Missing band · "Remind" | `approveClientMessage` A/client-messages.ts:66 | Reminder previews the newest open link's items, then goes | O/A/S | funding-deal.spec.ts:403, :874 · C | |
| FUN-044 | /clients/:c/opportunities/:d | Review · "Read statements" (bank statements by AI) | `readStatements` A/statements.ts:51 → statement worker (JOB-FUN-1) | "What the statements say" fills with figures and their pages | O/A/SV | funding-deal.spec.ts:493 · C+S | |
| FUN-045 | /clients/:c/opportunities/:d | Review · "Confirm $X" / correct the number ("Save the number", why) / "Keep $X" / "Read" again | `confirmStatementFigure` A/statements.ts:103, `readStatementAgain` A/statements.ts:77 (`C/funding/deal/review-panel.tsx:301`) | Confirmed figure shown on the deal and in Funding HQ; a newer read refuses (FN008); a kept correction stays | O/A/SV | funding-deal.spec.ts:493, :585 · F | GAP |
| FUN-046 | /clients/:c/opportunities/:d | Lenders · match panel (fit, exclusion, unknown) · "Make the package" | `checkPackage` A/submissions.ts:60, `packageSubmission` A/submissions.ts:78 (`C/funding/lender-match-panel.tsx`) | Package made, or missing items named (e.g. the authorization) | O/A/S | submissions.spec.ts:89, :116 · C+S | |
| FUN-047 | /clients/:c/opportunities/:d | Package dialog · document downloads, "Copy the cover note", "Mark submitted" | `markSubmissionSent` A/submissions.ts:104 (`C/funding/package-dialog.tsx`) | Each download is a logged vault open naming the lender; submission marked sent; no send button | O/A/S (downloads SV) | submissions.spec.ts:193, :238 · C | |
| FUN-048 | /clients/:c/opportunities/:d | Submissions · answer (approved / declined with reason code) · "Save the answer" | `setSubmissionStatus` A/offers.ts:89 (`C/funding/submissions-panel.tsx`) | Decline needs a reason code and lists next lenders | O/A/S | submissions.spec.ts:531 · F | GAP |
| FUN-049 | /clients/:c/opportunities/:d | Submissions · "Withdraw for good" | `withdrawSubmission` A/submissions.ts:122 | Submission withdrawn on the deal | O/A/S | — | GAP |
| FUN-050 | /clients/:c/opportunities/:d | Offer form (amount, term, factor rate, APR, holdback, expires, personal guarantee, disclosure) · "Save the offer" | `saveOffer` A/offers.ts:310 (`C/funding/offer-form.tsx:178-197`) | Offer card shows figures as the lender states them | O/A/S | submissions.spec.ts:427, :562 · F+U | GAP |
| FUN-051 | /clients/:c/opportunities/:d | Offer · "Publish" | `publishOffer` A/offers.ts:383 | Offer reaches the client's link, figures first | O/A/S | submissions.spec.ts:427, :562 · C | |
| FUN-052 | /clients/:c/opportunities/:d | Conditions (stips) · "Save the condition" / "Delete" | `saveStip` A/offers.ts:129, `deleteStip` A/offers.ts:161 (`C/funding/stips-list.tsx`) | Condition listed; asked of the client from the band | O/A/S | submissions.spec.ts:353, :405 · F | GAP |
| FUN-053 | /clients/:c/opportunities/:d | Header ⋮ / headline · "Mark funded" · "Mark this deal funded" (amounts, confirmation in the vault) | `markFunded` A/money.ts:69 (`C/funding/mark-funded-form.tsx`) | Deal Funded; To-invoice fee line ($5,000 on $50,000); no fee without consent | O/A/S | funding-money.spec.ts:122, :278; plans.spec.ts:772 · F | GAP |
| FUN-054 | /clients/:c/opportunities/:d | Money · fee line · "Save the fee line" | `updateFee` A/money.ts:109 (`C/funding/money-section.tsx`) | Fee shown; locked once funded (CR033) | O/A, S$ | funding-money.spec.ts:122 · F | GAP |
| FUN-055 | /clients/:c/opportunities/:d | Money · "Invoice this fee" | `invoiceFee` A/payments.ts:1225 | Draft invoice for the fee; one click | O/A, S$ | invoices.spec.ts:273 · C | |
| FUN-056 | /clients/:c/opportunities/:d | Money · record commission / clawback / returned · "Yes, record it" | `recordCommission` :137, `recordClawback` :151, `recordReturned` :165 (A/money.ts) | Rows in Money; Funding HQ commissions by month | O/A, S$ | funding-hq.spec.ts:168 · F | GAP |
| FUN-057 | /clients/:c/opportunities/:d | Money · "Save the payout" | `recordPayout` A/commissions.ts:155 | Late-payout task closes | O/A, S$ | funding-money.spec.ts:196 · F | GAP |
| FUN-058 | /clients/:c/opportunities/:d | "Request documents" link panel (what the client uploads, type, fee $ or %, who receives the application, product, summary business) · "Make the link" · "Copy link" / "Copy message" | `createDocumentLink` A/links.ts:186 (`C/funding/link-panel.tsx:286-461`) | Link made; lender name refused by the claims check focuses the picker | O/A/S (fee S$) | document-link.spec.ts:320, :399 · F | GAP |
| FUN-059 | /clients/:c/opportunities/:d | Uploaded request · "Accept" / "Send back to the client" (reason) | `reviewDocumentRequest` A/links.ts:278 | Client sees the reason; reminder task stays true | O/A/SV | document-link.spec.ts:320, :418 · F | GAP |
| FUN-060 | /clients/:c/opportunities/:d | Link · "Turn off for good" | `turnOffDocumentLink` A/links.ts:254 | Link page 404s | O/A/S | document-link.spec.ts:430 · C | |
| FUN-061 | /clients/:c/opportunities/:d and contact | Authorizations given · "Record the revocation" | `revokeAuthorization` A/links.ts:295 | Revoke shows only while in force; authorization ends | O/A/S | document-link.spec.ts:430 · C | |
| FUN-062 | contact + deal | Vault · "Upload a document" (document type, file; sealed in the browser) | `beginVaultUpload` A/vault.ts:50, `finishVaultUpload` A/vault.ts:82 (`C/funding/vault-upload.tsx:120-136`) | List shows bank-statement-1.pdf, never the original name | O/A/SV | vault.spec.ts:46 · U | EDITOR (WebCrypto seal, HEIC) |
| FUN-063 | contact | Vault · "Save a number" (kind, number) · "Save number" | `saveVaultValue` A/vault.ts:114 (`C/funding/vault-panel.tsx:177-188`) | Contact shows •••• 6789 | O/A/SV | vault.spec.ts:103 · F | GAP |
| FUN-064 | contact + deal | Vault · "Open" / "Reveal" (reason, 6-digit code) | `openVaultItem` A/vault.ts:166 | File opens / value shows; access log row with reason | O/A/SV | vault.spec.ts:78, :103 · F | GAP, EDITOR (step-up code) |
| FUN-065 | contact + deal | Readiness card · "Update the inputs" (score, bureau, model) · "Save inputs" | `saveReadinessInputs` A/readiness.ts:17 (`C/funding/readiness-card.tsx:285-301`) | Label, "Personal: N of M ready", blockers in words; judged against a chosen lender | O/A/S | business-credit.spec.ts:134; submissions.spec.ts:289 · F | GAP |
| FUN-066 | business-credit deal | Tradelines · "Add a tradeline" / "Save tradeline" (vendor, type, dates, limit, terms, fee) | `saveTradeline` A/tradelines.ts:58 (`C/funding/tradelines-panel.tsx:248-281`) | Claimed list shows it | O/A/S | business-credit.spec.ts:42 · F | GAP |
| FUN-067 | business-credit deal | Tradeline · "Record as verified" (bureau, date seen, report) | `recordTradelineReport` A/tradelines.ts:103 | Verified list; Tier 2 checklist after the second | O/A/S | business-credit.spec.ts:42, :95 · F+U | GAP |
| FUN-068 | business-credit deal | "Remove for good" (tradeline or report) | `removeTradeline` :166, `removeTradelineReport` :173 (A/tradelines.ts) | Row gone after reload | O/A/S | — | GAP |
| FUN-069 | contact (funding) | Consent card · "Record an opt-out": Stop texts / Stop calls / Stop emails / Stop sharing (asks first) | `stopTexts` :82, `stopCalls` :87, `stopFundingEmails` :77, `stopSharing` :92 (A/consents.ts; `C/funding/consent-opt-outs.tsx`) | Card shows the channel stopped; confirm stays open while running | O/A/S | funding-consent.spec.ts:127, :282 · C | |
| FUN-070 | contact (funding) | Consent card read: every channel, permission and its text | `loadFundingConsents` src/lib/data/funding-consents.ts:30 | Words match the signed text | O/A/S | funding-consent.spec.ts:127; demo-funding.spec.ts:191 · S | |
| FUN-071 | /clients/:c/settings/authorizations | "Publish a new version" (authorization, title, text, counsel reviewed on) | `publishAuthorizationText` A/authorizations.ts:30 (`C/funding/authorization-text-form.tsx:39-63`) | Version 2 live; version 1 still readable | O/A (funding/credit-repair) | authorizations.spec.ts:30 · F | GAP |
| FUN-072 | /clients/:c/settings/registrations | "Add a registration" (state, kind, number, status, renews, bond) · "Save registration"; remove | `saveRegistration` A/rules.ts:76, `removeRegistration` A/rules.ts:99 (`C/funding/rules-forms.tsx:200-227`) | Registration listed with its bond | O/A (funding/credit-repair) | rules.spec.ts:96 · F | GAP; check: Renan 2026-11-07 said no registration tracker |
| FUN-073 | /clients/:c/settings/vault-log | Vault access log, pages | page `settings/vault-log/page.tsx:61` | Every open with who, why and when | O/A | vault.spec.ts:155 · C | |
| FUN-074 | contact (funding) | "Open the business credit file", "Open tradelines", "Open lenders" links | page links | Land on the right deal or tab | O/A/S | demo-funding.spec.ts:180 · C | |

**Funding jobs a user starts or sees**

| ID | Job | Started by | Code | Outcome a user sees | E2E | Flags |
|---|---|---|---|---|---|---|
| JOB-FUN-1 | Bank-statement reader (AI) | "Read statements" (FUN-044) | POST src/app/api/statement-worker/route.ts:13, pg_cron each minute | Figures with pages in Review; Needs you card in HQ | funding-deal.spec.ts:493 · S (reads seeded) | GAP (worker never run against a real file) |
| JOB-FUN-2 | Missing-item reminders and status texts (approval queue) | Ask / Remind (FUN-042/043), engine | src/app/api/engine/route.ts:24 | "Messages waiting to go"; emails in order | funding-deal.spec.ts:403 · S | |
| JOB-FUN-3 | Vault disposal (daily 04:23 UTC) | schedule | src/app/api/vault/dispose/route.ts:14 | Documents past their keep date gone | — | GAP |
| JOB-FUN-4 | Late-payout and renewal tasks | engine | engine tick | Late commission and renewal check in Funding HQ | demo-funding.spec.ts:122 · S | |

## 2. CRM core

### 2a. Contacts

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| CRM-001 | /clients/:c/contacts | "Search" (Search contacts) | `searchContacts` A/contacts.ts:153 (`C/contact-list.tsx:78`) | Rows narrow as typed; the text never in the URL | O/A/S | clients-contacts.spec.ts:134 · F | GAP |
| CRM-002 | /clients/:c/contacts | "Filter contacts": Tag, Owner, Segment · "Clear filters" | page `contacts/(list)/page.tsx:130-152`, `listSegmentContacts` A/segments.ts:52, `countContacts` A/contacts.ts:190 | Total and rows match the filter after reload | O/A/S | clients-contacts.spec.ts:134; volume.spec.ts:110 · C | |
| CRM-003 | /clients/:c/contacts | "Previous page" / "Next page"; row link (prefetch on hover/focus) | page `contacts/(list)/page.tsx:205-209` | Newest first; pages forward and back; stale cursor shows page 1 | O/A/S | volume.spec.ts:110; prefetch.spec.ts:26 (prod only, skipped otherwise) · C | |
| CRM-004 | /clients/:c/contacts/new | "Add contact" form (first, last, email, phone, source, street, city, state, ZIP, date of birth, website, tags, custom fields) · "Save contact" | `createContact` A/contacts.ts:55 (`C/contact-form.tsx:97-112`) | Contact page opens; values after reload; invalid phone named at the field | O/A/S | clients-contacts.spec.ts:36, :122 · F | GAP |
| CRM-005 | /clients/:c/contacts/new | Duplicate warning · "Add anyway" / "Open their page" | `createContact` A/contacts.ts:55 | Same email or phone asks first; Add anyway makes the second | O/A/S | clients-contacts.spec.ts:233 · F+C | GAP |
| CRM-006 | contact form | Tags picker · "Add new tag" (Enter adds, Enter on empty sends) | `C/tag-picker.tsx:124` | Tag chips saved as the pack's own tag (QA-1 C1: typed tags stored as different tags) | O/A/S | clients-contacts.spec.ts:255 · F+K | GAP, EDITOR |
| CRM-007 | contact and deal forms | Custom field inputs (text, number, money, date, dropdown, yes/no) | `C/custom-field-input.tsx` | Value saved in its type; dropdown offers the options set in Fields | O/A/S | settings.spec.ts:65; clients-contacts.spec.ts:36 · F | GAP, EDITOR |
| CRM-008 | /clients/:c/contacts/import | "Import contacts from CSV": choose file, map columns, "Preview", Import | `importCsvChunk` A/import.ts:17 (page `contacts/import/page.tsx:143`) | Contacts created; row-by-row report; "Import finished" | O/A/S | csv-import.spec.ts:42 · U+C | EDITOR (file + column mapper) |
| CRM-009 | /clients/:c/contacts/:id | Header · "Edit contact" · "Save changes" | `updateContact` A/contacts.ts:77 (`C/edit-contact.tsx`, `C/contact-form.tsx`) | New values after reload | O/A/S | clients-contacts.spec.ts:186 · F | GAP |
| CRM-010 | /clients/:c/contacts/:id | Header · "Add note" · "Save note" | `addNote` A/activities.ts:21 (`C/contact-forms.tsx:35-38`) | Note on the timeline after reload | O/A/S | clients-contacts.spec.ts:36 · F | GAP |
| CRM-011 | /clients/:c/contacts/:id | Header · "New task" · "Add task" (task, due, assigned to, "Assign to me") | `createTask` A/tasks.ts:26 (`C/contact-forms.tsx:78-84`) | Task due in the client's zone; in My tasks | O/A/S | clients-contacts.spec.ts:269 · F | GAP |
| CRM-012 | contact / deal | Task row · edit (title, due, assigned to) · "Save task"; complete | `updateTask` A/tasks.ts:37, `completeTask` A/tasks.ts:49 | New due date and assignee; done task leaves the open list | O/A/S | pipelines-tasks.spec.ts:368; clients-contacts.spec.ts:269 · F+C | GAP |
| CRM-013 | /clients/:c/contacts/:id | Header · "Send a message" (Text message / Email) · Send | `sendContactMessage` A/messages.ts:74 (`SendMessageForm` in `C/request-payment.tsx:188-189`) | Message on the timeline and in Conversations; contact receives it | O/A/S | — (Conversations composer covers the same action) | GAP |
| CRM-014 | /clients/:c/contacts/:id | Header · "Change time zone" · "Save time zone" | `saveContactTimezone` A/connections.ts:1960 (`C/contact-forms.tsx:234-243`) | Zone shown; "Not set" explained | O/A/S | connections.spec.ts:219 · C (select) | |
| CRM-015 | /clients/:c/contacts/:id | ⋮ "Delete contact" (asks first) | `deleteContact` A/contacts.ts:110 (`C/delete-contact-button.tsx`) | Contact gone from the list | O/A/S | clients-contacts.spec.ts:307 · C | |
| CRM-016 | /clients/:c/contacts/:id | Owner select | `updateContact` A/contacts.ts:77 (`C/owner-form.tsx:69`) | Owner on the timeline and in the contacts list; going back mid-save keeps the saved owner | O/A/S | pipelines-tasks.spec.ts:282, :318 · C | |
| CRM-017 | /clients/:c/contacts/:id | Do not disturb: "All channels" and each channel; "Yes, turn it off" | `setDnd` A/dnd.ts:17 (`C/contact-dnd.tsx:78-95`) | Channel state with where it came from; STOP keeps texts blocked until START | O/A/S | contact-dnd.spec.ts:38, :66 · C | |
| CRM-018 | /clients/:c/contacts/:id | "Record consent" (channel, purpose, status, source, evidence) | `recordConsent` A/consents.ts:20 (`C/contact-forms.tsx:194-209`) | Consent in force listed | O/A/S | clients-contacts.spec.ts:269 · F | GAP |
| CRM-019 | /clients/:c/contacts/:id | Custom fields "Show N empty fields" / "Hide empty fields"; timeline "Show N earlier entries" | `C/contact-sections.tsx`, `C/empty-fields.tsx` | Sections expand and fold | O/A/S | design.spec.ts:294 · C | |
| CRM-020 | /clients/:c/contacts/:id | Deals · "New deal" (deal name, value, pipeline and stage) · "Add deal" | `createOpportunity` A/opportunities.ts:33 (`C/opportunity-form.tsx:95-98`) | Deal listed on the contact and on the board | O/A/S | pipelines-tasks.spec.ts:86 · F | GAP |
| CRM-021 | /clients/:c/contacts/:id | Score chip · "Set up scoring" | `C/contact-score.tsx` | Score with its reason after a paid invoice | O/A/S | scoring.spec.ts:43 · C | |
| CRM-022 | /clients/:c/contacts/:id | Voicemail play on the timeline | GET `(app)/clients/[clientId]/calls/[callId]/voicemail/route.ts:21` | Audio plays; 404 to another agency | O/A/S | calls.spec.ts:162, :188 · C+R | |
| CRM-023 | timeline | Inbound text shows as received | POST src/app/api/hooks/twilio/inbound/route.ts:65 | Timeline row "received" | — | clients-contacts.spec.ts:292 · R | |

### 2b. Deals and pipelines

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| CRM-030 | /clients/:c/pipelines | "Pipelines" tabs; "View" (Board / List); "Show every deal"/"Show every stage" | page `pipelines/page.tsx:145-181` | Board or list of that pipeline | O/A/S | pipelines-tasks.spec.ts:191; design.spec.ts:246 · C | |
| CRM-031 | /clients/:c/pipelines | Drag a deal card to another column | `moveOpportunity` A/opportunities.ts:82 (`C/pipeline-board.tsx`, `C/board-card.tsx:32`) | Card in the new column after reload; a failed move is undone with the error | O/A/S | pipelines-tasks.spec.ts:112 (mouse), :169 · D | EDITOR |
| CRM-032 | /clients/:c/pipelines | Card "Move to…" menu (keyboard path) | `moveOpportunity` A/opportunities.ts:82 (`C/board-card.tsx:67`) | Same as a drag | O/A/S | pipelines-tasks.spec.ts:112 · K | EDITOR |
| CRM-033 | /clients/:c/pipelines | Column "Show more" | `moreDealCards` A/opportunities.ts:97 | 20 more cards; counts from every deal (past 500) | O/A/S | volume.spec.ts:42 · C | |
| CRM-034 | /clients/:c/pipelines | List "Previous page"/"Next page" | page `pipelines/page.tsx:227-230` | Pages of 50 reach the oldest deal | O/A/S | volume.spec.ts:68, :87 · C | |
| CRM-035 | /clients/:c/pipelines | "New deal" dialog: "Find a contact", "No contact", "A new contact" (first, last, phone, email) · Add | `createContact` A/contacts.ts:55, `createOpportunity` A/opportunities.ts:33 (`C/new-deal-dialog.tsx`, `C/contact-picker.tsx:83-115`) | Deal on the board linked to the contact | O/A/S | crm-flow.spec.ts:68 · F | GAP, EDITOR (contact picker) |
| CRM-036 | /clients/:c/opportunities/:d | Header · "Edit deal" · "Save changes" | `updateOpportunity` A/opportunities.ts:59 (`EditDealForm` in `C/opportunity-form.tsx`) | New name/value after reload | O/A/S | pipelines-tasks.spec.ts:191 · F | GAP |
| CRM-037 | /clients/:c/opportunities/:d | ⋮ "Move to another stage" · "Move to stage" · "Move" (lost reason when required) | `moveOpportunity` A/opportunities.ts:82 (`C/move-stage-form.tsx:42-47`) | Stage rail and timeline show the move; funding deals offer no won stage | O/A/S | crm-flow.spec.ts:90; funding-money.spec.ts:98; pipelines-tasks.spec.ts:238 · C | |
| CRM-038 | /clients/:c/opportunities/:d | "Move to <next stage>" button | `moveOpportunity` A/opportunities.ts:82 (`C/move-next-button.tsx`) | Next stage | O/A/S | — | GAP |
| CRM-039 | /clients/:c/opportunities/:d | Stage checklist button (adds the stage's tasks once) | `addStageChecklist` A/checklists.ts:16 (`C/checklist-button.tsx`) | Tasks added once; no button on a stage without one | O/A/S | agency-os.spec.ts:72, :91 · C | |
| CRM-040 | /clients/:c/opportunities/:d | Owner select; New task; appointments; invoices; "Open documents" | `updateOpportunity` A/opportunities.ts:59 (`C/owner-form.tsx`) | Owner on the board card | O/A/S | pipelines-tasks.spec.ts:348 · C | |
| CRM-041 | /clients/:c/opportunities/:d | Delete a funded deal is refused in words | database guard (CR034) | Message, deal stays | O/A | funding-money.spec.ts:190 · C | |

### 2c. My tasks

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| CRM-045 | /tasks | "Filter tasks" · Client · "Apply" / "Clear filter" | page `tasks/page.tsx:55-63` | Only that client's open tasks | O/A/S | pipelines-tasks.spec.ts:250 · C | |
| CRM-046 | /tasks | Complete a task; "Answer them on Knowledge", "Write it on Replies" links | `completeTask` A/tasks.ts:49 | Task leaves the list after reload | O/A/S | pipelines-tasks.spec.ts:250 · C | |

### 2d. Conversations and calls

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| CRM-050 | /clients/:c/conversations | Tabs "Mine / Unassigned / All" (arrow keys), Archived | `loadConversations` A/conversations.ts:40 (`C/conversations/inbox-list.tsx:285`) | List per tab; empty states in words | O/A/S | conversations.spec.ts:142 · C+K | |
| CRM-051 | /clients/:c/conversations | "Search conversations" (finds words in messages and notes, marked) | `loadConversations` A/conversations.ts:40 (`inbox-list.tsx:318`) | Matching threads with the words marked | O/A/S | conversations.spec.ts:740 · F | GAP |
| CRM-052 | /clients/:c/conversations | "Show only" chips: unread, starred, awaiting, Texts / Emails / Calls, tag | `inbox-list.tsx:336` (URL) | List filters; chip state in the URL | O/A/S | conversations.spec.ts:142 · C | |
| CRM-053 | /clients/:c/conversations | Open a thread (clears its dot, badge drops); at 390 opens on its own with "Back to Conversations" | `markConversationRead` A/conversations.ts:58 | Dot gone after reload; sidebar count drops | O/A/S | conversations.spec.ts:82, :307 · C | |
| CRM-054 | /clients/:c/conversations | Select rows, "Select all on this page" · toolbar Mark read / Mark unread / Archive / Star / Unstar / "Assign to…" | `bulkConversations` A/conversations.ts:177 (`inbox-list.tsx:392-440`) | Each chosen thread changes; assignment back to nobody | O/A/S | conversations.spec.ts:761 · C | |
| CRM-055 | /clients/:c/conversations | "Load more" | `loadConversations` A/conversations.ts:40 | List stays whole when a refresh brings a new thread | O/A/S | conversations.spec.ts:609 · C | |
| CRM-056 | thread | Thread actions: "Star", "Mark unread", "Archive", "Open contact" | `starConversation` :92, `markConversationUnread` :69, `archiveConversation` :81 (A/conversations.ts; `C/conversations/thread-actions.tsx`) | State after reload | O/A/S | conversations.spec.ts:142 · C | |
| CRM-057 | thread | "More for this conversation" · "Pause Auto-pilot here" / "Turn Auto-pilot back on here" | `pauseAutoPilot` A/conversations.ts:278 | Auto-pilot stops or resumes on this thread | O/A/S | conversations-autopilot.spec.ts:119 · C | |
| CRM-058 | thread composer | Channel (Text / Email), "Write as", From, Subject, CC, BCC, message · Send (Ctrl+Enter) | `sendContactMessage` A/messages.ts:74 (`C/conversations/composer.tsx:438-492`) | Message in the thread with its CC; refused text keeps its words and says why | O/A/S | conversations.spec.ts:270, :448 · F | GAP, EDITOR |
| CRM-059 | thread composer | "/" inserts a saved reply (arrows, Enter, Escape); counter counts; draft survives leaving | `C/conversations/composer.tsx:230-248` | Saved reply text in the box; draft back after leaving | O/A/S | conversations.spec.ts:358, :497 · T | EDITOR |
| CRM-060 | thread composer | Note tab · "@" mention a teammate · save note | `addConversationNote` A/conversations.ts:132 | Internal note in the thread; the mentioned person's bell | O/A/S | conversations.spec.ts:675 · T | EDITOR |
| CRM-061 | thread | Note · "Edit the note" / "Delete the note" (asks first) | `editConversationNote` :144, `deleteConversationNote` :156 (A/conversations.ts; `C/conversations/note.tsx:70-101`) | New words / "Note deleted" | O/A/S | — | GAP |
| CRM-062 | thread composer | "Send later" (time) | `scheduleMessage` A/messages.ts:142 | "Scheduled for …" row in the thread | O/A/S | conversations.spec.ts:448 · F | GAP |
| CRM-063 | thread | Scheduled message · edit (subject, CC, BCC, message) / Cancel | `editScheduledMessage` :173, `cancelScheduledMessage` :202 (A/messages.ts; `C/conversations/scheduled.tsx:79-82`) | Edited text goes at its time; cancelled row gone | O/A/S | conversations.spec.ts:448 (cancel only) · C | GAP (edit) |
| CRM-064 | thread composer | "Suggest reply" (AI) · "Edit the suggested reply" / "Send the suggested reply"; second press asks "Replace your draft?" | `suggestReply` A/conversations.ts:203 | Box filled with "Suggested by AI"; sent text marked for staff; none on funding | O/A/S | conversations-suggest.spec.ts:49, :124 · T; conversations-autopilot.spec.ts:143 · C | EDITOR |
| CRM-065 | /clients/:c/conversations | "Export conversation" (CSV) | POST `(app)/clients/[clientId]/conversations/export/route.ts:32` | CSV with messages and the internal note | O/A/S | conversations.spec.ts:800 · C | |
| CRM-066 | /clients/:c/conversations | Live updates (new text in list and open thread without reload) | Supabase realtime | Second browser sees it | O/A/S | conversations.spec.ts:826 · R | |
| CRM-067 | contact / thread / deal | "Call" (Call <first name>, Call back) · "Call how?" This browser / My phone | `startCall` A/calls.ts:85 (`C/calls.tsx:130-155`) | Call row in the thread; disabled with no phone; says what is missing on a client not set up | O/A/S | calls-browser.spec.ts:74; calls-dialer.spec.ts:171; calls-out.spec.ts:53 · C | |
| CRM-068 | top bar | Phone button → "Make a call" dialer: keypad, "Delete the last digit", contact search, Call, "Add and call", "Allow calls to other countries" | `dialNumber` A/calls.ts:162 (`C/dialer.tsx:45-184`) | Typed number of a contact calls them; a new number asks then makes the contact | O/A/S | calls-dialer.spec.ts:98, :130 · K+T | EDITOR (keypad) |
| CRM-069 | any page | Incoming call: caller card and open deal · Answer / Decline; Mute; "Open contact" | `incomingCaller` A/calls.ts:256, `voiceToken` A/calls.ts:218 (`C/phone.tsx:234-314`) | Answer takes it; other tab stops ringing | O/A/S | calls-browser.spec.ts:160 · C | |
| CRM-070 | after a call | "Outcome of this call" buttons; "Do not call" asks first | `setCallOutcome` A/calls.ts:292, `doNotCall` A/prospecting.ts:155 | Outcome on the call; outcome starts a workflow; number never called again | O/A/S | calls-dialer.spec.ts:320; calls-out.spec.ts:53 · C | |
| CRM-071 | thread / timeline | Call notes: transcript, three-line summary, "Copy" | `C/call-notes.tsx` (transcript hook JOB-CRM-2) | Transcript and summary shown; funding: no summary, nothing to the AI | O/A/S | calls-transcripts.spec.ts:87, :136 · S+C | |
| CRM-072 | browser | Refused microphone says how to allow it, offers My phone | `browserCallFailed` A/calls.ts:193 | Words shown | O/A/S | calls-browser.spec.ts:224 · C | |

### 2e. Calendar and booking (team side)

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| CRM-080 | /clients/:c/calendar | "View": Day / Week / Month / List; previous/next | `C/calendars/calendar-board.tsx:157` (URL) | Grid of that range; month says why a day is empty; at 390 an agenda | O/A/S | calendar.spec.ts:95, :215, :254 · C | |
| CRM-081 | /clients/:c/calendar | "Filter the calendar": Calendar, Person; List: Status, Calendar, Person, From, To | `calendar-board.tsx:272-377` | Only matching appointments | O/A/S (staff: own calendar) | calendar.spec.ts:95, :215, :335 · C | |
| CRM-082 | /clients/:c/calendar | "Times and appointments" grid: arrow keys, Home/End, Enter on a free time | `C/calendars/calendar-grid.tsx:55-122` | Focus moves by slot; Enter opens Book with that time | O/A/S | calendar.spec.ts:356 · K | EDITOR |
| CRM-083 | calendar / contact / deal / thread | "Book appointment" dialog: Calendar, Service, Day ("The day before"/"The day after", typed day), time, "Another time", contact picker or "A new contact", "Notes (optional)" · "Book" | `calendarSlots` A/calendars.ts:458, `bookAppointment` A/calendars.ts:515 (`C/calendars/book-dialog.tsx:238-334`) | Appointment on the grid, contact and deal; Google event after the job | O/A/S | calendar.spec.ts:130, :282, :356, :411 · K+T | EDITOR (typed day field) |
| CRM-084 | Book dialog | "Book anyway" outside the hours (asks, names why) | `bookAppointment` A/calendars.ts:515 | Booked only on the confirm; a taken time never books | O/A | calendar.spec.ts:147 · C | |
| CRM-085 | Book dialog | Repeats (every week/month, count) | `bookSeries` A/calendars.ts:727 (`C/calendars/repeat-fields.tsx`) | N visits; a taken one shown first then the nearest free time | O/A/S | appointment-series.spec.ts:77 · K+T | |
| CRM-086 | Book dialog | "Deposit" · "Ask for it by email" / "Ask for it by text" | `sendDepositLink` A/calendars.ts:663 | Pending payment on the appointment; pay link sent | O/A/S | booking-pay.spec.ts:202 · C | |
| CRM-087 | Book dialog | "Send a one-time link" | `sendOnceLink` A/calendars.ts:630 | Contact gets a link that books once | O/A/S | booking-after.spec.ts:303 · C | |
| CRM-088 | appointment panel | "Status" (incl. custom statuses) | `saveStatus` A/appointment-statuses.ts:30, `markAppointment` A/appointments.ts:18 (`C/calendars/appointment-panel.tsx:123`) | Status chip on grid and list; "Appointment status changes" trigger fires | O/A/S | calendar.spec.ts:176; appointment-statuses.spec.ts:112 · K+T | |
| CRM-089 | appointment panel | Move (new day and time) · "Move" | `moveAppointment` A/calendars.ts:541 | New time on the grid and in Google | O/A/S | calendar.spec.ts:176 · C | |
| CRM-090 | appointment panel | Series: "this and the following" change | `changeSeries` A/calendars.ts:790, `startSeries` A/calendars.ts:757 | Later visits moved; rule shown | O/A/S | appointment-series.spec.ts:130 · K | |
| CRM-091 | appointment panel | Reassign ("Assign anyway?") | `reassignAppointment` A/calendars.ts:561 | New person; flagged booking of a person who left | O/A | round-robin.spec.ts:199 · C | |
| CRM-092 | appointment panel | "Cancel appointment" · "Reason (optional)" / "Cancel the visits" | `cancelAppointment` A/calendars.ts:576 | Cancelled with its reason; "Appointment cancelled" trigger | O/A/S | calendar.spec.ts:176 · F | GAP |
| CRM-093 | appointment panel | Notes | `saveAppointmentNotes` A/calendars.ts:588 | Notes after reload | O/A/S | — | GAP |
| CRM-094 | List view | Save the filter as a list · open it again · "Remove" | `saveList` A/appointment-statuses.ts:123, `deleteList` A/appointment-statuses.ts:137 | Saved list reopens with its filter | O/A/S | appointment-statuses.spec.ts:112, :179 · T | |
| CRM-095 | contact | Appointments · "Mark completed" / "Mark no-show" | `markAppointment` A/appointments.ts:18 (`C/contact-appointments.tsx`) | Status on the contact; no-show workflow starts | O/A/S | workflows.spec.ts:2247 · C | |
| CRM-096 | contact | "Record a past visit" (what it was, length, notes) | `recordVisit` A/appointments.ts:47 (`C/calendars/record-visit.tsx:62-71`) | Visit on the timeline | O/A/S | — | GAP |

### 2f. Reviews

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| CRM-100 | /clients/:c/reviews | Review list; "Business Profile locations" link | page `reviews/page.tsx:58` | Reviews from Google | O/A/S | reviews.spec.ts:41 · S | |
| CRM-101 | /clients/:c/reviews | "Post a reply to the review" · "Post reply" | `replyToReview` A/reviews.ts:43 (`C/review-list.tsx:84`) | Reply posted once to Google; shown under the review | O/A | reviews.spec.ts:67 · F | GAP |
| CRM-102 | /clients/:c/reviews | "Let workflows post review replies" Turn on / Turn off | `setReviewAutoReply` A/reviews.ts:81 | Switch state after reload | O/A | — | GAP |

**CRM jobs a user starts or sees**

| ID | Job | Started by | Code | Outcome a user sees | E2E | Flags |
|---|---|---|---|---|---|---|
| JOB-CRM-1 | Inbound texts, delivery status | the contact / Twilio | src/app/api/hooks/twilio/inbound/route.ts:65, status/route.ts:89 | Thread and timeline rows; delivery state | clients-contacts.spec.ts:292; conversations.spec.ts:826 · R | |
| JOB-CRM-2 | Calls: voice steps, outbound leg, transcripts and summaries | a call | src/app/api/hooks/twilio/voice/[step]/route.ts:516, voice/out/route.ts:143, transcript/route.ts:109; engine sweep | Missed-call text, voicemail, transcript and summary | calls-browser.spec.ts:74; calls-transcripts.spec.ts:87 · R | |
| JOB-CRM-3 | Auto-pilot and auto-suggest replies (AI) | inbound text | engine tick src/app/api/engine/route.ts:24 | "Sent by Auto-pilot" with "What it used"; hand-over note, task and tag | conversations-autopilot.spec.ts:100, :119, :143 · R | |
| JOB-CRM-4 | Google Calendar writes and busy times | a booking | engine / google-writes | Event in Google with Meet link; busy times blocked | google-busy.spec.ts:236; my-calendar.spec.ts:151 · R | |
| JOB-CRM-5 | Appointment alerts to staff (email and text) | a booking | engine staff-alerts | Ana gets email and text | staff-alerts.spec.ts:162 · R | |
| JOB-CRM-6 | Inbound email replies | Resend | src/app/api/hooks/resend/[publicId]/route.ts:57 | New thread from a new sender | resend.spec.ts:92 · R | |
| JOB-CRM-7 | Reviews fetch and review replies | Google Business Profile | engine / reviews | New reviews this month on Home | reviews.spec.ts:41 · S | |

## 3. Automate

### 3a. Workflows list, folders and the start page

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| AUT-001 | /clients/:c/workflows | "Workflow views" (All, On, Off, Draft, failing, Deleted) and "Find workflows" | `C/workflow-list.tsx:474-494` (URL holds filters only) | Rows narrow; the name typed never in the URL | O/A/S | workflows.spec.ts:1448 · F+C | GAP |
| AUT-002 | /clients/:c/workflows | Row switch "Turn on" (asks first), "Publish to switch it on" | `setWorkflowEnabled` A/workflows.ts:328 | On in 2 clicks; state after reload | O/A | workflows.spec.ts:352, :300 · C | |
| AUT-003 | /clients/:c/workflows | Row ⋮ "Duplicate" | `duplicateWorkflow` A/workflows.ts:200 | Copy is Off, never published, open to edit | O/A | workflows.spec.ts:688 · C | |
| AUT-004 | /clients/:c/workflows | Row ⋮ "Delete" (asks first); Deleted view "Restore" | `deleteWorkflow` A/workflows.ts:366, `restoreWorkflow` A/workflows.ts:377 | Off workflow in Deleted; restored back | O/A | workflows.spec.ts:1756 · C | |
| AUT-005 | /clients/:c/workflows | Folder tree: "New folder" (at the top / here / inside), "Rename", "Move folder…", "Delete folder" ("Move them up and delete the folder"), arrow keys in the tree | `createFolder` :444, `renameFolder` :454, `moveFolder` :465, `deleteFolder` :480 (A/workflows.ts; `C/workflow-folders.tsx:177-636`) | Folder tree after reload; delete moves contents up | O/A | workflows.spec.ts:1514, :1658 · F+K | GAP, EDITOR (tree) |
| AUT-006 | /clients/:c/workflows | Drag a workflow row or folder onto a folder | `moveToFolder` A/workflows.ts:405, `moveFolder` A/workflows.ts:465 (`workflow-list.tsx:734`, `workflow-folders.tsx:132-171`) | Workflow inside the folder after reload | O/A | workflows.spec.ts:1514 (one Playwright `dragTo`) · D | EDITOR |
| AUT-007 | /clients/:c/workflows | Bulk bar: "Select every workflow shown", "Move to…", turn on, delete; "Include subfolders" | `moveToFolder`, `setWorkflowEnabled`, `deleteWorkflow` (A/workflows.ts) (`workflow-list.tsx:846-922`) | Each chosen workflow changed | O/A | workflows.spec.ts:1514 · C | |
| AUT-008 | /clients/:c/workflows | Problems line ("Workflow problems", "Paused", "2 to set up", reconnect where) | `C/workflow-list.tsx:252-258` | Failing and broken-connection workflows named with where to fix | O/A/S | workflows.spec.ts:366; hq.spec.ts:281 · S | |
| AUT-009 | /clients/:c/workflows/new | Start page: "Show by goal", ready-made "Use this" / "Add a copy" ("Added · Off", in Deleted) | `addTemplate` A/workflows.ts:222 (`C/template-gallery.tsx:35`) | Draft opens; one already added says so and opens it | O/A | workflows.spec.ts:1836, :1965, :1981, :2210 · C | |
| AUT-010 | /clients/:c/workflows/new | Build your own: "Pick what starts it" trigger picker, "Save it in" folder | `createWorkflow` A/workflows.ts:103 (`C/trigger-picker.tsx`, `workflow-folders.tsx:636`) | Workflow starts on that trigger; saved in the folder; blank draft renamed after the trigger | O/A | workflows.spec.ts:1921, :1658, :2177 · C | EDITOR (search listbox) |
| AUT-011 | /clients/:c/workflows/templates | Old gallery address | redirect | Lands on the start page | O/A/S | workflows.spec.ts:2210 · C | |

### 3b. The builder

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| AUT-020 | /clients/:c/workflows/:w | Name · "Rename the workflow" (Escape ends) | `saveWorkflowDraft` A/workflows.ts:259 (`C/workflow-builder.tsx:748-761`) | New name in the list | O/A | workflows.spec.ts:2002 · K+T | |
| AUT-021 | builder | Auto-save of every edit; leaving with an edit not saved asks first | `saveWorkflowDraft` A/workflows.ts:259 (`C/use-auto-save.ts`) | Draft after reload; an edit just before leaving is saved | O/A | workflows.spec.ts:156, :402 · F | GAP |
| AUT-022 | builder | Tabs (flow, settings, test) with back and forward | `C/workflow-builder.tsx` (URL) | Browser back/forward moves between tabs | O/A/S | workflows.spec.ts:2156 · C | |
| AUT-023 | builder | "+" / "Add a step" → "Steps to add" picker (search, arrows, Enter) | `C/step-picker.tsx:85`, `C/workflow-builder.tsx:397` | Step card added where the + was; focus kept in view | O/A | workflows.spec.ts:2002, :1292 · K+T | EDITOR |
| AUT-024 | builder | "What can start it": add a second trigger ("or") and set its fields | `C/workflow-builder.tsx:415`, `C/flow.tsx:43` | List shows both triggers joined by "or" | O/A | workflows.spec.ts:274 · C | |
| AUT-025 | builder | Step card fields per kind: Send an email / text, Notify the team, Create a task, Add a note, Add/Remove a tag, Do not disturb, Set a field, Move the deal, Create a deal, Assign an owner, Add to / Remove from a workflow, Calculate a value, Send a document to sign, Send the daily summary, Create a payment link | `C/step-card.tsx`, catalog src/lib/automation/catalog.ts:144-470 | Card reads back as a sentence after reload | O/A | workflows.spec.ts:1125, :1314 · F | GAP |
| AUT-026 | builder | Message editor with values: typing, "{{key}}" chips, Backspace, copy, paste, drag text; "Personalize"; "Preview with sample values" | `C/text-with-values.tsx:197-213` | Chips keep {{key}}; pasted text plain; sent text has the values | O/A | workflows.spec.ts:1224 · T+H+D; :1165 · C; :2002 · T | EDITOR |
| AUT-027 | builder | Wait: "Wait for", "Wait until", "Repeats on", "At", "Business days", "Check again every", "Give up after", "Stop waiting after" | `C/step-card.tsx:1560-1782` | Card reads "Tuesday and Thursday at 9 AM" etc. | O/A | workflows.spec.ts:801 · F | GAP |
| AUT-028 | builder | If / else: conditions in sets ("Condition", "Field", "Compare", "Date", "Compared with", now) | `C/step-card.tsx:717-939` | Card reads the two-set condition as a sentence | O/A | workflows.spec.ts:748, :2302 · F | GAP, EDITOR (condition builder) |
| AUT-029 | builder | Split: "Share" / "Percent", "Path name"; count per path | `C/step-card.tsx:500, :1406-1453` | 2:1 and 50/50 saved; counts per path; offered for contacts and deals only | O/A | workflows.spec.ts:708, :963, :1080 · F | GAP |
| AUT-030 | builder | "Go back to" (step, at most N times), "Stop here" (End the workflow) | `C/step-card.tsx:1325-1329`, `C/flow.tsx` | Lane says where and how often | O/A | workflows.spec.ts:2193 · C | |
| AUT-031 | builder | AI steps: "Sort with AI", "Write a reply with AI", "Summarize with AI"; "Wait for approval" ("Who approves", "Wait at most (hours)") | `C/step-card.tsx:1371-1380`; catalog.ts:501-570 | Panel names drafts, approver and wait; says when AI is not on the plan; spending vs cap | O/A | ai-steps.spec.ts:41, :61, :80 · C | |
| AUT-032 | builder | "Deal has not moved for N days" trigger; date trigger "Add 6 months to Last service" | `C/step-card.tsx`, `C/workflow-builder.tsx:1079` | Card reads it back | O/A | workflows.spec.ts:928, :1314 · F | GAP |
| AUT-033 | builder | Step menu: move up/down, remove; step panel sheet ("Close the panel", Escape) | `C/step-panel.tsx:44-83` | Order after reload | O/A | workflows.spec.ts:1165 · C | |
| AUT-034 | builder settings | "Who it runs for", "Runs again", "Days and hours follow", "Send only on these days and hours" (Start/End time), "From name", "Replies go to", schedule "Repeats" / "On day (1 to 28)" / "At" | `saveWorkflowDraft` A/workflows.ts:259 (`C/workflow-builder.tsx:990-1247`) | Settings after reload | O/A | workflows.spec.ts:888 · F | GAP |
| AUT-035 | builder | "Publish" (errors on their card first) | `publishWorkflow` A/workflows.ts:281 | Published version; errors named on cards | O/A | workflows.spec.ts:217 · C | |
| AUT-036 | builder | Switch "Turn on" (asks first); "Publish first to switch it on" | `setWorkflowEnabled` A/workflows.ts:328 | On | O/A | workflows.spec.ts:2002, :352 · C | |
| AUT-037 | builder ⋮ | "More for this workflow": Duplicate, Delete | `duplicateWorkflow` :200, `deleteWorkflow` :366 (A/workflows.ts) | As AUT-003/004 | O/A | workflows.spec.ts:688 · C | |
| AUT-038 | builder | Versions · "Restore" an older version (asks); "Move them" running contacts to the current version | `restoreWorkflowVersion` A/workflows.ts:340, `moveRunsToCurrent` A/workflows.ts:353 | Restored draft; runs on the new version | O/A | workflows.spec.ts:379 · C | |
| AUT-039 | builder | "Test with a contact": "Find a contact to test with", "Choose the contact", "Test run" | `runWorkflowTest` A/workflows.ts:498 (`C/test-run.tsx:68-70`) | "Test result" log; nothing sent | O/A | workflows.spec.ts:465, :2002 · F/T | GAP (465 fills the contact search) |
| AUT-040 | builder | "Add contacts" / "Start this workflow for many contacts": Who (saved list or conditions), "Date and time", "Contacts per batch", "Every", unit · preview · start | `previewBulkAdd` A/workflows.ts:744, `startBulkAdd` A/workflows.ts:755 (`C/bulk-add.tsx:107-162`) | Preview list; batches enrol on schedule; staff see the preview with no Start | O/A (preview S) | workflows.spec.ts:1351, :1426 · F | GAP |

### 3c. Run log

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| AUT-050 | /clients/:c/workflows/:w/runs | "Run log views"; "Filter by status"; "More filters" (Version, Started from/to, Runs to a page) | page `workflows/[workflowId]/runs/page.tsx:73-152` | Rows narrow; why each run started; when its next step runs | O/A/S | workflows.spec.ts:555 · C | |
| AUT-051 | runs | Steps view: "Filter the step results" (Step, Result) | page `runs/page.tsx:196-206` | Filters in the URL only | O/A/S | workflows.spec.ts:639 · C | |
| AUT-052 | runs | "Select all runs on this page" · Retry / "Skip this step" / Remove | `retryRuns` :629, `skipRuns` :633, `removeRuns` :637 (A/workflows.ts; `C/run-log.tsx:111`) | Failed runs run again; skipped step moves on | O/A | workflows.spec.ts:576 (Retry only) · C | GAP (Skip, Remove) |
| AUT-053 | runs | "Find a contact's runs" (Contact) | `findContactRuns` A/workflows.ts:809 (`C/run-log.tsx:258`) | That contact's runs; name never in the URL | O/A/S | workflows.spec.ts:617 · F | GAP |
| AUT-054 | runs | Bulk adds · "Next batch" · cancel "Yes, cancel the rest" | `cancelBulkAdd` A/workflows.ts:791 (`C/run-log.tsx:395`) | Remaining batches cancelled | O/A | workflows.spec.ts:1351 · C | |

### 3d. Contact automations, approvals, win-back

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| AUT-060 | /clients/:c/contacts/:id | Automations · "Start a workflow" select · start | `startManualRun` A/workflows.ts:643 (`C/contact-automations.tsx:97-99`) | Run listed on the contact and in the run log | O/A/S | workflows.spec.ts:541 · C | |
| AUT-061 | /clients/:c/contacts/:id | "Mark replied" | `markReplied` A/workflows.ts:654 | Follow-up run ends | O/A/S | workflows.spec.ts:2279 · C | |
| AUT-062 | /clients/:c/approvals | Approval card: edit the text, "Approve and send" / "Reject" | `decideApproval` A/approvals.ts:28 (`C/approval-card.tsx:111-117`) | "Approved: … goes out within a minute" / "Rejected"; staff cannot decide owner-or-admin approvals | O/A (S by rule) | approvals.spec.ts:58, :47 · C | GAP (Reject, edit) |
| AUT-063 | /clients/:c/win-back | "Pick an audience" (e.g. No visit in 18 months), counts: can be emailed / called / neither | page `win-back/page.tsx:50` | Counts; a failed count says so | O/A (campaigns module) | winback.spec.ts:76, :104 · C | |
| AUT-064 | /clients/:c/win-back | "Start" (asks how many) · "Open the workflow"; "Call list" | `startWinbackAction` A/winback.ts:21 (`C/winback-start.tsx:27-65`) | Emailable customers enrolled | O/A | winback.spec.ts:136 · C | |

**Automate jobs a user starts or sees**

| ID | Job | Started by | Code | Outcome a user sees | E2E | Flags |
|---|---|---|---|---|---|---|
| JOB-AUT-1 | The engine tick (every 30 s): triggers, waits, steps, sends, AI steps, approvals, bulk-add batches, daily "Workflow failing" alert | pg_cron | POST src/app/api/engine/route.ts:24 | Run log rows; messages sent; HQ "Workflow failing" | workflows.spec.ts (tick by request) · R | |
| JOB-AUT-2 | Inbound lead webhooks (Zapier, Google Ads, any sender) | an outside system | POST src/app/api/hooks/in/[publicId]/route.ts:50 | Contact created; "received" on the endpoint card | connections.spec.ts:51, :94, :141 · R | |
| JOB-AUT-3 | Outbound webhooks | a workflow step | engine webhooks | Delivery to the address | connections.spec.ts:188 (setup only) | GAP |
| JOB-AUT-4 | Tracked review link click | the contact | GET src/app/(public)/r/[token]/route.ts:16 | link.clicked event ends a wait | — | GAP |

## 4. Get paid

Payment settings (Settings, Payment settings) are in area 5 with the other Settings pages. The customer's own pages (/i, /e, /p, /s, /pay, /b/pay) are in area 6.

### 4a. Invoices, payments, estimates

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| PAY-001 | /clients/:c/invoices | Totals; "Filter invoices": Made from, Made to, Status, "Number or what it is for"; pages | page `invoices/page.tsx:133-221` | Totals and rows match the filter | O/A, S$ | invoices.spec.ts:188 · F | GAP |
| PAY-002 | /clients/:c/invoices | Export the list | GET `(app)/clients/[clientId]/invoices/export/route.ts:17` | CSV of the filtered list | O/A, S$ | invoices.spec.ts:188 · C | |
| PAY-003 | contact / deal | "New invoice" / "New estimate" ("Choose who the invoice is for", "Continue") | `invoiceEditorOptions` A/payments.ts:402 (`C/new-invoice-button.tsx:68-74`, `C/invoice-list.tsx`) | Editor opens for that contact or deal | O/A, S$ | invoices.spec.ts:106 · C | EDITOR (contact picker) |
| PAY-004 | invoice editor | Lines: "Add a line", "Add a saved item", item, qty, price, tax; "Title"; "Valid until (optional)"; "Terms and notes" | `saveInvoiceDraft` A/payments.ts:468 (`C/invoice-editor.tsx:439-557`) | Totals right; draft after reload | O/A, S$ | invoices.spec.ts:106, :323 · F | GAP, EDITOR (line grid, Enter key) |
| PAY-005 | invoice editor | Coupon code · "Apply" | `checkCoupon` A/payments.ts:377 | Discount in the totals; a coupon that cannot be used is dropped with words | O/A, S$ | invoices.spec.ts:323 · F | GAP |
| PAY-006 | invoice editor | Payment plan: "Deposit (%)", "Days between"; repeat: "Every", "How often", "Send each one", "Invoices in all", "Last day" | `saveInvoiceDraft` A/payments.ts:468 (`C/invoice-plan.tsx:154-234`) | Deposit and two payments; next invoices previewed before sending | O/A, S$ | invoices.spec.ts:416, :465 · F | GAP |
| PAY-007 | invoice editor | "Save draft" / "Save and send" ("Send by" email or text) | `saveInvoiceDraft` A/payments.ts:468, `sendInvoice` A/payments.ts:828 | Invoice Sent; the customer's /i page shows it; email/text out | O/A, S$ | invoices.spec.ts:106, :323 · C | |
| PAY-008 | invoice editor | "Send as estimate" | `sendEstimate` A/payments.ts:1131 | Estimate link sent; /e page shows it | O/A, S$ | estimates.spec.ts:79 · C | |
| PAY-009 | invoice row | "Change" (draft) | `saveInvoiceDraft` A/payments.ts:468 (`C/invoice-actions.tsx`) | Changed values on the customer's page | O/A, S$ | invoices.spec.ts:106 · F | GAP |
| PAY-010 | invoice row | "Send" / "Send again" | `sendInvoice` A/payments.ts:828 | Sent again; timeline row | O/A, S$ | invoices.spec.ts:106 · C | |
| PAY-011 | invoice row | "Copy link" | `invoiceLink` A/payments.ts:1102 | Clipboard holds the /i link | O/A, S$ | invoices.spec.ts:236 · C | |
| PAY-012 | invoice row | "Make a copy" | `copyInvoice` A/payments.ts:664 | New draft with the same lines | O/A, S$ | invoices.spec.ts:236 · C | |
| PAY-013 | invoice row | "Mark as sent" | `markInvoiceSent` A/payments.ts:1046 | Sent without email | O/A | invoices.spec.ts:236 · C | |
| PAY-014 | invoice row | "Void" | `voidInvoice` A/payments.ts:753 | Customer page shows only that it was voided; provider link cancelled | O/A, S$ | invoices.spec.ts:236 · C | |
| PAY-015 | invoice row | "Remove" (draft) | `removeDraftInvoice` A/payments.ts:716 | Draft gone | O/A | — | GAP |
| PAY-016 | invoice row | "Record a payment" ("Amount paid", "Paid by", "Note (optional)") · "Save" | `recordPayment` A/payments.ts:1391 (`C/invoice-list.tsx:446-452`) | Paid / partly paid; deal shows Paid; score rule fires | O/A, S$ | payments.spec.ts:67; scoring.spec.ts:43 · F | GAP |
| PAY-017 | invoice row | Void a recorded payment | `voidManualPayment` A/payments.ts:1417 | Balance back | O/A, S$ | — | GAP |
| PAY-018 | invoice list | "Stop repeating" | `stopRepeating` A/payments.ts:1028 | No next invoice | O/A, S$ | invoices.spec.ts:465 · C | |
| PAY-019 | estimate row | "Extend" / "Withdraw" / "Copy link" | `extendEstimate` A/payments.ts:1187, `estimateLink` A/payments.ts:1206 | New valid-until; link copied | O/A, S$ | — | GAP |
| PAY-020 | contact | "Request a payment" (Amount, "What it is for", "Deal (optional)", Subject, Message, "Send by" Email/Text) | `requestPayment` A/payments.ts:1276 (`C/request-payment.tsx:125-189`) | Payment link sent; invoice on the contact | O/A/S (S$) | payments.spec.ts:174 · F | GAP |
| PAY-021 | contact | Subscriptions · "Cancel subscription" (confirm in words, end of paid period) | `cancelSubscription` A/payments.ts:1712 (`C/subscription-list.tsx:137`) | Cancels at period end at the provider | O/A | payments.spec.ts:354 · C | |
| PAY-022 | deal | Deal's invoices only | `C/invoice-list.tsx` | Only that deal's invoices | O/A, S$ | payments.spec.ts:122 · S | |

### 4b. Proposals (AI agency pack)

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| PAY-030 | /clients/:c/opportunities/:d | Proposal section · "Create proposal" / "Edit proposal" | `C/proposal-section.tsx` | Editor opens; staff see no section | O/A (ai-agency) | proposals.spec.ts:455, :757 · C | |
| PAY-031 | /clients/:c/opportunities/:d/proposal | Editor: Business name, Person's name, Industry, Locations, staff hours, hourly wage, gross margin, "Show the hourly wage", tools ("Add a tool", Tool, Plan, Replaced by, Quantity, Monthly cost, "Use the catalog price"), test (Test date, Calls placed/answered, Recording link), "Option A plan", "Include your options", Note · "Save proposal" | `saveProposalDraft` A/proposals.ts:54 (`C/proposal-editor.tsx:198-474`) | Draft after reload; Preview updates; funding not offered as an industry | O/A | proposals.spec.ts:455, :592, :745 · F | GAP |
| PAY-032 | proposal editor | "Use audit findings" / "Stop using the audit findings" | `C/proposal-editor.tsx:217` | Blank hours and wage filled from the interview; a typed value kept | O/A | proposals.spec.ts:615, :687 · F | GAP |
| PAY-033 | proposal editor | "Valid until" · "Send proposal" | `sendProposal` A/proposals.ts:72 | Version N on the link; timeline entry | O/A | proposals.spec.ts:455, :543 · F | GAP |
| PAY-034 | proposal editor | "Copy link" / "New link" / "Turn off link" | `newProposalLink` A/proposals.ts:157, `turnOffProposalLink` A/proposals.ts:179 (`C/proposal-link.tsx:32-77`) | Old link dead, new link works | O/A | proposals.spec.ts:565 · C | |

### 4c. Documents and signing

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| PAY-040 | /clients/:c/documents | "Filter documents" Status · "Apply" / "Clear filter"; "Templates" | page `documents/(list)/page.tsx:43-70` | Requests of that status | O/A/S | signing.spec.ts:168 · C | |
| PAY-041 | contact / deal | "Send for signature": Template or Saved contract or "PDF file" or Text; Deal; Title; signers ("Add a signer", role, Move up/down); "Link works for (days)", "Remind every (days)" · Send | `sendForSignature` A/signing.ts:95, `sendFromTemplate` A/signing.ts:588 (`C/send-for-signature-form.tsx:198-298`) | Request on the deal "Sent"; signer gets the email (QA-1 #7: refuses at the last click with no email account) | O/A/S | signing.spec.ts:62; signing-signers.spec.ts:91; signing-write.spec.ts:214 · F+U | GAP |
| PAY-042 | /clients/:c/documents/:r | "Send again" (Not sent yet) | `sendSigningAgain` A/signing.ts:200 | "Sent again"; email out | O/A/S | signing.spec.ts:137 · C | |
| PAY-043 | request page | Void (asks first) | `voidSigning` A/signing.ts:223 | Request Void; every link dead | O/A/S | funding-deal.spec.ts:933 · C | GAP (non-funding) |
| PAY-044 | request page | "Replace" signer ("New signer's full name", "New signer's email", "Why") | `replaceSigner` A/signing.ts:259 (`C/signing-buttons.tsx:344-346`) | New signer's link; old one dead | O/A/S | signing-handoff.spec.ts:112 · F | GAP |
| PAY-045 | request page | "Sign in person" (host the signer on this device) | `startInPerson` A/signing.ts:293 | One-use link opens on this device; signed | O/A/S | signing-signers.spec.ts:117 · C | |
| PAY-046 | request page | Download the signed copy (fresh code) | GET `(app)/clients/[clientId]/documents/[requestId]/signed/route.ts:30` | PDF downloads; staff without vault grant see status only | O/A/SV | signing.spec.ts:93, :119 · C | |
| PAY-047 | /clients/:c/documents/templates | Template list · "Archive" | `archiveSigningTemplate` A/signing.ts:548 | No longer offered | O/A | — | GAP |
| PAY-048 | /clients/:c/documents/templates/:t (new) | "Template name", "Document title", Document: "Choose a saved contract" / "Or upload a PDF" / "Or photos or scans of the pages" / "Write it here" | `C/signing-field-editor.tsx:356-405` | Pages render; photos become one PDF, the turned page upright | O/A | signing-write.spec.ts:234 · U; signing-fields.spec.ts:58 · T | EDITOR |
| PAY-049 | template editor | **The writer** (Write it here): typing, Enter, Backspace, "Text style" (paragraph/heading), Bold (Ctrl+B), Italic, "Bulleted list", "Numbered list", toolbar arrow keys, paste (HTML stripped), unprintable characters named | `C/document-writer.tsx:284-677` (contenteditable) | Saved text, styles and lists after reload; preview pages match | O/A | signing-write.spec.ts:68, :185 · T+H (Chromium only) | EDITOR; **broken on staging (QF-5)**: the tests type in Chromium at 1440 only |
| PAY-050 | the writer | "Insert a value" (First name, …: chip, copy gives its label) | `C/document-writer.tsx:701` | Chip in the text; signer sees the value filled in | O/A | signing-write.spec.ts:68, :214 · C+H | EDITOR |
| PAY-051 | the writer | "Add a signing box" ("Who fills it", "Label under it (optional)", "Add it after this paragraph"); box "Move up" / "Move down" / "Remove"; "Page break" | `C/document-writer.tsx:718-797` | Box for signer N at that place; order after reload | O/A | signing-write.spec.ts:68 · F+C | GAP, EDITOR |
| PAY-052 | the writer | "Choose a logo" / "Change logo" (PNG/JPG, 10 MB) | `C/document-writer.tsx:697` | Logo on every page | O/A | — | GAP, EDITOR |
| PAY-053 | the writer | "Write or preview" tabs · "Preview pages" · "Check the document" | `previewWrittenDocument` A/signing.ts:535 | Pages as the signer will see them | O/A | signing-write.spec.ts:68 · C | EDITOR |
| PAY-054 | template editor | Field editor: drag a kind of field onto a page ("Kinds of field to drag onto a page"); keyboard: "Kind of field to add", "Who fills it", "On page", Add field; placed field: page, kind, who, "Label (optional)", "Filled in from the record", arrow keys move, Delete | `C/signing-field-editor.tsx:509-643`, `C/pdf-pages.tsx` | Fields at their places after reload; signer page shows them | O/A | signing-fields.spec.ts:58 · K+T (no mouse drag) | GAP (mouse drag), EDITOR |
| PAY-055 | template editor | Signer roles, "Link works for (days)", "Remind every (days)" · Save template | `saveSigningTemplate` A/signing.ts:454 | Template listed; offered in Send for signature | O/A | signing-fields.spec.ts:58 · T | |
| PAY-056 | template | Template PDF | GET `(app)/clients/[clientId]/documents/templates/[templateId]/pdf/route.ts:30` | The template's PDF | O/A | — | GAP |
| PAY-057 | /clients/:c/documents/bulk/new | "Send to many": "Which template", "Choose contacts by" ("Find contacts" / "Saved list"), days, "Start time", "End time", "See who is skipped" · Send | `previewBulkSend` A/signing.ts:792, `startBulkSend` A/signing.ts:811 (`C/bulk-send-form.tsx:134-304`) | Progress page; each contact's request goes | O/A | signing-handoff.spec.ts:148 · F | GAP |
| PAY-058 | /clients/:c/documents/bulk/:b | "Show" filter · "Pause sending" / "Resume sending" | `pauseBulkSend` A/signing.ts:847 | Sending stops and resumes | O/A | signing-handoff.spec.ts:148 (watch only) · C | GAP (pause) |

**Get-paid jobs a user starts or sees**

| ID | Job | Started by | Code | Outcome a user sees | E2E | Flags |
|---|---|---|---|---|---|---|
| JOB-PAY-1 | Stripe events (paid, failed, refunds, subscriptions) | Stripe | POST src/app/api/hooks/stripe/connect/[hookKey]/route.ts:110, platform/[hookKey]/route.ts:63 | Invoice Paid; HQ payment problem | — (e2e sets no webhook secret) | GAP |
| JOB-PAY-2 | Authorize.net events | Authorize.net | POST src/app/api/hooks/authorizenet/[hookKey]/route.ts:115 | Invoice Paid | payments.spec.ts:304 · R | |
| JOB-PAY-3 | Repeating invoices, payment-plan sends, late fees, estimate expiry | engine | engine tick | Next invoice sent; late fee line | invoices.spec.ts:465 (preview only) | GAP |
| JOB-PAY-4 | Signing reminders, expiry, bulk send batches | engine | engine tick | Reminder emails; Expired | signing-handoff.spec.ts:148 · R | |

## 5. Agency level, Settings, the shell

### 5a. Sign-in and the shell

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| AGY-001 | /login | "Email", "Password" · "Sign in" | Supabase `signInWithPassword` (`(auth)/login/page.tsx:33`) | On to /mfa; a wrong password says so and stays | anyone | auth.spec.ts:12, :20 · F | GAP |
| AGY-002 | /login | "Forgot password?" | `resetPasswordForEmail` (`login/page.tsx:47-79`) | Same answer for any email; reset email sent | anyone | auth.spec.ts:111 · F | GAP |
| AGY-003 | /mfa | "6-digit code" · "Verify"; Sign out | Supabase MFA (`(auth)/mfa/page.tsx:69`) | /hq with a full session; a wrong code stays | member | auth.spec.ts:20, :37, :50, :90 · F | GAP, EDITOR (one-time-code input) |
| AGY-004 | /mfa/enroll | QR code, "6-digit code" | Supabase MFA enroll (`mfa/enroll/page.tsx:25-81`) | Authenticator set up; /hq | member without one | auth.spec.ts:125, :136 · F | GAP |
| AGY-005 | /set-password | "New password" · "Save password" | `updateUser` (`set-password/page.tsx:39-62`) | Invited member sets a password, then enrolls | invited member | auth.spec.ts:149, :169 · F | GAP |
| AGY-006 | /auth/confirm | Email link (invite, recovery) | GET src/app/auth/confirm/route.ts:7 | Session; bad link goes to /login with words | anyone | auth.spec.ts:103 · R | |
| AGY-007 | every page | Sidebar "Main": client switcher (keyboard, type a name), groups, counts (unread, approvals, attention, prospecting); "Settings and agency" pinned | `C/app-sidebar.tsx:131-144`, POST src/app/api/shell/route.ts:11 | Right menu by client, pack and role; current page marked | O/A/S | design.spec.ts:455, :524, :563, :583; navigation.spec.ts:47, :74, :83 · K+T | EDITOR (switcher typeahead) |
| AGY-008 | every page (390 px) | "Open navigation" / "Close navigation" sheet; icon rail | `C/top-bar.tsx:170-181` | Menu sheet holds My tasks, alerts, account | O/A/S | design.spec.ts:640; navigation.spec.ts:322 · C | |
| AGY-009 | every page | "Find anything": Ctrl K or "/", arrows, Ctrl Home/End, Enter, "Close (Esc)" | `C/command-palette.tsx:96-253`, POST src/app/api/shell/route.ts:11 | Opens the contact, deal, workflow, page or action; text only in a POST body | O/A/S | navigation.spec.ts:275, :342 · K+F | GAP (search text filled), EDITOR (shortcut) |
| AGY-010 | top bar | Account menu: theme (light/dark/system), "Sign out" | `setTheme` A/theme.ts:10 (`C/top-bar.tsx:247`, `C/sign-out-button.tsx`) | Theme kept after reload; failure says so; signed out | O/A/S | design.spec.ts:693, :716, :751 · C | |
| AGY-011 | top bar | Bell "Alerts" · "Latest alerts" · "Mark all read" | `markAllAlertsRead` A/alerts.ts:9 (`C/notification-bell.tsx:124-135`) | Badge clears; /alerts lists them | O/A/S | alerts.spec.ts:33 · C | |
| AGY-012 | /alerts | Alerts page | page `alerts/page.tsx:41` | Every alert with its link | O/A/S | alerts.spec.ts:68 · C | |
| AGY-013 | every page | Skip link; not-found page in the shell; loading state names the page | `C/not-found-content.tsx`, `C/page-skeleton.tsx` | Focus to content; 404 in the app's words | anyone | design.spec.ts:512; navigation.spec.ts:154; loading.spec.ts:79, :100 · K+C | |
| AGY-014 | client Home | Getting started: "Hide for now" / "Show all steps" / "Hide the steps" | `hideGettingStarted` A/shell.ts:15, `showGettingStarted` A/shell.ts:30 (`C/getting-started.tsx`) | Hidden for that user only; reflects the client's own data | O/A/S | navigation.spec.ts:362 · C | |
| AGY-015 | demo agency | Demo badge on every page | `C/top-bar.tsx` | Shown only on demo clients | O/A/S | demo-badge.spec.ts:36-51 · S | |

### 5b. HQ, clients, client Home and Results

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| AGY-020 | /hq | Tiles (each links to its list), clients table, flags, "Show all clients" | page `hq/page.tsx`, `C/hq-panels.tsx` | Numbers match; staff see no money tiles | O/A/S | hq.spec.ts:44, :153, :175, :319 · C | |
| AGY-021 | /hq | System health · "Mark done"; Errors list | `markHealthProblemDone` A/alerts.ts:21 (`C/hq-health.tsx:131`) | Problem stays until Mark done; error rows with no personal data | O (platform agency) | hq.spec.ts:82, :131, :340 · C | |
| AGY-022 | /hq | "Outreach needs you" tile · "Stop all" prospecting email | `setOutreachStopped` A/sending.ts:198 (`C/hq-outreach.tsx`) | Email off and on; state for everyone | O/A | hq.spec.ts:399 · C | |
| AGY-023 | /hq | "Workflow failing" and broken connection lines | `C/hq-panels.tsx` | Links to the client's workflows | O/A/S | hq.spec.ts:257, :281 · S | |
| AGY-024 | /clients | "Client views" (Active / Deleted); row "Open" | page `clients/(list)/page.tsx:63`, `C/client-list.tsx` | List and Deleted view | O/A/S | client-trash.spec.ts:68, :122 · C | |
| AGY-025 | /clients | "Delete client" (type its name) · Restore | `deleteClient` A/clients.ts:120, `restoreClient` A/clients.ts:132 (`C/client-list.tsx:188`) | Leaves the switcher and list; in Deleted; Restore brings it back | O/A | client-trash.spec.ts:68, :110 · F | GAP |
| AGY-026 | /clients/new | "New client": Name, Time zone (US first, other zones), Location name/address/phone, "Industry pack", "Plan" · "Create client" | `createClientWithPack` A/clients.ts:53 (`C/new-client-form.tsx:66-138`) | Client Home on its setup checklist; pack installed (pipelines, workflows Off, templates); plan fee | O/A | clients-contacts.spec.ts:36, :95; plans.spec.ts:510-617 · F | GAP |
| AGY-027 | /clients/:c | Home: key numbers, stage panel, due today, client checklist, links ("Open the deal list", …) | page `clients/[clientId]/(home)/page.tsx`, `C/dashboard-panels.tsx`, `C/client-checklist.tsx` | Numbers match the data; empty client shows zeros | O/A/S | design.spec.ts:375, :422, :437 · S | |
| AGY-028 | /clients/:c/results | "Choose a month" · "Show"; links "Open these contacts" | page `results/page.tsx:44-52` | Each number with its meaning and list | O/A/S | results.spec.ts:51, :161 · C | |
| AGY-029 | /clients/:c/results | "Email me this each month" / "Stop emailing me this" | `setResultsEmail` A/results.ts:11 (`C/results-email-toggle.tsx:33`) | Switch state; audited; why last month's email could not go | O/A, S$ | results.spec.ts:116, :133, :151 · C | |

### 5c. Team, plans and prices, records

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| AGY-040 | /agency/team | "Invite member" (Email, Role) · "Send invite" | `inviteMember` A/team.ts:53 (`C/invite-member-form.tsx:50-66`) | "Invite sent"; same words for someone of another agency, nobody added | O/A (admin: no Owner role) | team.spec.ts:42, :98, :154 · F | GAP |
| AGY-041 | /agency/team | "Change role" (New role) | `changeMemberRole` A/team.ts:76 (`C/team-table.tsx:92-101`) | Role after reload; announced | O/A | team.spec.ts:238 · C | |
| AGY-042 | /agency/team | "Assign clients" · "Save clients" | `setAssignments` A/team.ts:90 | Staff sees only those clients | O/A | team.spec.ts:98, :238 · C | |
| AGY-043 | /agency/team | "Remove from the team" (Remove member) | `removeMember` A/team.ts:100 | Gone; announced | O/A | team.spec.ts:238 · C | |
| AGY-044 | /agency/offer | Plans and prices: each plan's "Edit/View/Close <plan>"; Name, monthly and setup fee per location, Usage, Term, groups ("Add a group", Group title, Module, Title, What it does, Why it is in here, price, "Add a line", "Remove group"), AI tier, add-ons, annual prepay discount, guarantees, Pilot/Onboarding/Prices valid days, Booking link, Reply email, Demo workspace link, FAQ · save bar | `saveAgencyOffer` A/offer.ts:19 (`C/offer-form.tsx:389-658`) | Values after reload; existing client fees unchanged; a line on a module the plan lacks is refused | O (A reads only) | plans.spec.ts:133, :212, :232, :260; proposals.spec.ts:55, :217, :231 · F | GAP, EDITOR (save bar, nested groups) |
| AGY-045 | /agency/audit | Audit log: "Filter the audit log" (Who, Client, Area, From/To UTC), "Show changes", "Newer/Older entries" | page `agency/audit/page.tsx:156-207` | Entries by code; invite under Team, rename under Settings | O/A | team.spec.ts:192; lenders.spec.ts:191 · C | |
| AGY-046 | /agency/state-rules | Load the state rules from the research ("Yes") | `seedStateRules` A/rules.ts:24 | CA $500,000 with its source link | O/A | rules.spec.ts:48, :203 · C | check: Renan 2026-11-07 "no state warnings" |
| AGY-047 | /agency/incidents | "Record an incident" (Discovered on, What happened, Consumers affected by state) · "Record incident"; "Edit this incident" · "Save incident" | `saveIncident` A/rules.ts:177 (`C/funding/rules-forms.tsx:394-403`) | Notice clocks with their basis | O only | rules.spec.ts:144, :190 · F | GAP |
| AGY-048 | /agency/incidents | "Record notices sent" | `saveIncidentNotices` A/rules.ts:201 | Notices marked sent | O | — | GAP |
| AGY-049 | /agency/site-optouts | "Add a site" (Site, Why) · "Add site"; "Remove from the list" | `setSiteOptOut` A/business-audits.ts:498 (`C/business-audit/site-optouts.tsx:85-120`) | A new audit of that site is refused in words | O/A | business-audits.spec.ts:177 · F | GAP |
| AGY-050 | /packs | Search, "Clear the search", "Use for a new client" | `C/pack-list.tsx:68` | Pack list; internal packs labelled, never offered | O/A (S reads) | settings.spec.ts:303, :373, :464 · F | GAP |
| AGY-051 | /packs/:key/:version | "Versions", sections "Show N more" / "Show fewer", "On this page" | page `packs/[key]/[version]/page.tsx:110`, `C/pack-sections.tsx` | Pack detail in plain words | O/A/S | settings.spec.ts:303, :400 · C | |

### 5d. Business audits (AI agency, own account)

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| AGY-060 | /clients/:c/business-audits/new | "New audit": "Website (required)", Business name, City, Industry; "Find on Google" place picker · "Start audit" | `startBusinessAudit` A/business-audits.ts:70, `findBusinessPlaces` A/business-audits.ts:115 (`C/business-audit/new-audit-form.tsx:54-68`, `place-picker.tsx:69`) | Audit queued; worker fills checks and findings with proof | O/A/S (assigned) | business-audits.spec.ts:89, :214, :229 · F | GAP |
| AGY-061 | audit page | Live Google panel · "Show Google data" / "Show again" | `showGoogleData` A/business-audits.ts:134 | Listing, gaps and nearby places with attribution; read on a click only | O/A/S | business-audits.spec.ts:229 · C | |
| AGY-062 | audit page | Person checks: "Log the test call" / "Log the test text" ("Outside the business's hours?", "What happened", "Seconds until a person answered", "When the first reply came", "Note") · Save; follow up | `logAuditTest` A/business-audits.ts:203, `followUpAuditTest` A/business-audits.ts:222 (`C/business-audit/test-log-form.tsx:76-116`) | Gaps with the person's evidence; call-back task | O/A/S | business-audits.spec.ts:289 · F | GAP |
| AGY-063 | audit page | "Save the reviews check" / "Save the ads check" / "Save the social check" (Note) | `recordAuditObservation` A/business-audits.ts:276 (`C/business-audit/person-checks.tsx:58-69`) | Observation listed | O/A/S | business-audits.spec.ts:289 · F | GAP |
| AGY-064 | audit page | Screenshot upload · "View screenshot" | `beginEvidenceUpload` A/business-audits.ts:298, `evidenceFileUrl` A/business-audits.ts:317 (`C/business-audit/evidence-upload.tsx:34-55`) | Screenshot attached to the gap | O/A/S | business-audits.spec.ts:289 · U | |
| AGY-065 | audit page | Finding · "Why is this wrong?" · "Dismiss"; open again | `dismissAuditFinding` A/business-audits.ts:460 (`C/business-audit/audit-controls.tsx:63-72`) | Leaves the list; can be opened again | O/A | business-audits.spec.ts:137, :321 · F | GAP |
| AGY-066 | audit page | Owner interview: "Take the owner interview" / "Continue" / "Edit the answers"; "Save draft", "Save and finish", "Clear the answers" (asks), Cancel ("Keep editing" / "Leave without saving") | `saveInterviewDraft` :91, `finishInterview` :96, `clearInterview` :101 (A/business-audit-interview.ts; `C/business-audit/interview-form.tsx:101-400`) | Answers kept; deal line at each step | O/A/S | owner-interview.spec.ts:106, :255 · K+T | |
| AGY-067 | audit page | "Freeze report" (readiness page switch, evidence page) | `freezeAuditReport` A/business-audits.ts:434 (`C/business-audit/freeze-form.tsx:87`) | Deal timeline "Audit reviewed"; printed report frozen | O/A | business-audits.spec.ts:321; readiness-page.spec.ts:143 · K+T | |
| AGY-068 | /clients/:c/business-audits/:a/report | "Download PDF" / "Save as PDF" | print page `(print)/clients/[clientId]/business-audits/[auditId]/report/page.tsx` | One or two Letter pages; no dismissed gap; no tool word | O/A/S | business-audits.spec.ts:346; readiness-page.spec.ts:215-292 · C | |
| AGY-069 | audit page | "More actions for this audit" · "Delete audit" | `deleteBusinessAudit` A/business-audits.ts:474 | List empty again | O/A | business-audits.spec.ts:200 · C | |
| AGY-070 | deal page | Audit section: "Open the audit", "Print report", "Run again" / "Run an audit" | `C/business-audit/audit-section.tsx:62-63` | New audit from the deal names its business | O/A/S | business-audits.spec.ts:379 · C | |
| AGY-071 | audit list | Cost panel (audits this month, Google calls per SKU) | page | Owner only | O | business-audits.spec.ts:391 · S | |

### 5e. Prospecting (Trifecta's own account)

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| AGY-080 | /clients/:c/prospecting/new | New run in six steps: kind, trades, areas ("Add area"), sequence, calendar, cap · "Preview today's finding" · "Save as draft" · "Start run" · Back | `previewRunAction` A/prospecting.ts:42, `saveRun` A/outreach.ts:52, `startRun` A/prospecting.ts:65 (`C/prospecting/new-run.tsx:139-354`) | Preview writes nothing; Start puts leads in Ready with first emails; a Texas county refused | O/A | prospecting.spec.ts:129, :192 · F+K | GAP |
| AGY-081 | run page | "Leads", "Edit setup", "Duplicate run"; Start run / Pause / Resume / Stop ("Stop this run?") | `startRun` A/prospecting.ts:65, `moveProspectingRun` A/prospecting.ts:90 (`C/prospecting/run-controls.tsx:39-59`) | Run state; duplicate named "(copy)" | O/A | prospecting-review.spec.ts:392; prospecting-results.spec.ts:197 · C | |
| AGY-082 | leads page | Ready list: "Search leads", Strength, Trade, Area; "Start with the first", "Read email"/"Hide email", "Review it", "Approve", "Approve all shown", "Skip" (Choose why) | `approveFirstEmails` A/prospecting.ts:105, `decideLead` A/outreach.ts:105 (`C/prospecting/ready-list.tsx:91-195`, `skip-dialog.tsx`) | Approve only on an opened email; all shown approves exactly those | O/A | prospecting.spec.ts:192, :230; prospecting-review.spec.ts:133 · K | |
| AGY-083 | leads | "Check these" · "Keep" / "Skip" / "I checked the licence, keep" | `decideLead` A/outreach.ts:105 (`C/prospecting/check-these.tsx:57-87`) | Licence typed by the person recorded | O/A | prospecting.spec.ts:270 · F | GAP |
| AGY-084 | lead drawer | Facts with sources; "Test call"; "Write a LinkedIn note"; Google: "Show on Google", "This is the business", "Pick another place" | `findLeadOnGoogle` A/prospecting.ts:182, `showLeadOnGoogle` A/prospecting.ts:200 (`C/prospecting/lead-drawer.tsx`, `google-panel.tsx`) | Test call starts the call-back watch | O/A | prospecting.spec.ts:304 · C | GAP (Google pick) |
| AGY-085 | lead drawer | "Do not contact" ("Block this business"), "Do not call", "Erase" (asks; keep contact/company) | `doNotContact` A/prospecting.ts:142, `doNotCall` A/prospecting.ts:155, `eraseLead` A/outreach.ts:132 (`C/prospecting/lead-actions.tsx:104-157`) | Business blocked; erase says what stayed, recorded with no address | O/A | prospecting.spec.ts:335 · C | GAP (Do not contact, Do not call) |
| AGY-086 | /prospecting/review | Drafts to review: open, "Approve" (only after passing), "Approve all shown" | `approveFirstEmails` A/prospecting.ts:105 (`C/prospecting/editor/review-list.tsx:75-120`) | Approved drafts leave To review | O/A | prospecting-review.spec.ts:94 · K | |
| AGY-087 | /prospecting/review/:check | Structured email editor: sentence rows (words, bound fact), "Another subject line" · "Use", phrase "Add the phrase", "Add a fact sentence", "Add a fact" ("Add fact"), "Remove the sentence", move rows, "Check again", Save, "Skip this lead", "Approve" | `saveDraft` :52, `checkDraft` :40, `addLeadFact` :74 (A/review.ts) (`C/prospecting/editor/structured-editor.tsx:260-510`) | Revision 2 keeps the bound fact; a claim with no fact refused in words | O/A | prospecting-review.spec.ts:172, :252, :230, :303 · T+K | EDITOR |
| AGY-088 | /prospecting/review/note/:lead | LinkedIn note: build, check, "Copy", "Mark sent", "Log reply" · "Save reply", "Edit note" | `checkLinkedInNote` :107, `saveLinkedInNote` :121, `markLinkedInNote` :140 (A/review.ts) | Note sent and its reply logged | O/A | prospecting-review.spec.ts:320 · F+C | GAP |
| AGY-089 | /prospecting/replies | Reply groups; "Label" · "Save label" / "Yes, mark it"; "Not a stop? Lift the block" | `relabelReply` A/replies.ts:51, `liftStop` A/replies.ts:40 (`C/prospecting/reply-label.tsx:50-93`) | Reply moves group; block lifted | O/A | outreach-replies.spec.ts:80 · C | |
| AGY-090 | /prospecting/replies | "Draft the answer", "Edit", "Check again", "Send", "Send when the window opens", "Cancel the later send" | `draftReplyAnswer` :86, `sendAnswer` :113, `cancelLaterSend` :139 (A/replies.ts), `saveDraft` A/review.ts:52 | Answer in the thread; booked call confirmation | O/A | outreach-replies.spec.ts:217, :375 · F | GAP |
| AGY-091 | /prospecting/sending | Sending today: mailbox "Resume", leads "Move to", "Lift the stop", domain "Keep this domain" / "Retire for good" / "Stop email for good", "Pause run" / "Resume run", gate 2 "Choose" | `resumeMailbox` :86, `moveLeads` :111, `liftSourceStop` :131, `keepDomain` :143, `retireDomain` :154, `chooseGate2` :205 (A/deliverability.ts) | Ramp counts; paused mailbox moved; gate 2 waits for an owner | O/A | outreach-sending.spec.ts:275; prospecting-results.spec.ts:197, :238 · C | |
| AGY-092 | /prospecting/results | "Finding" / "Outreach" selects, funnel, costs, "Use the suggestion" / "Ignore" | `decideSuggestion` A/deliverability.ts:217 | Cost per booked call with and without person time | O/A | prospecting-results.spec.ts:137 · C | |

**Agency jobs a user starts or sees**

| ID | Job | Started by | Code | Outcome a user sees | E2E | Flags |
|---|---|---|---|---|---|---|
| JOB-AGY-1 | Audit worker: site read, speed test, Google Places, findings; evidence clean-up 03:00 UTC; receptionist pages re-read | "Start audit", pg_cron each minute | POST src/app/api/audit-worker/route.ts:22 | Checks and findings fill in | business-audits.spec.ts:89 · R | |
| JOB-AGY-2 | Outreach worker: imports (Overture, licence files), find, grading, gates, mailbox polls, answers, call-backs, DNC, expiry, later sends, release, health | "Start run", pg_cron each minute | POST src/app/api/outreach-worker/route.ts:15 | Leads in Ready; replies grouped; Sending today | prospecting.spec.ts:192 · R | GAP (real imports never run in e2e) |
| JOB-AGY-3 | Monthly results email | schedule | engine | Email to owners who chose it | results.spec.ts:151 · S | GAP |
| JOB-AGY-4 | Browser error capture | any page error | POST src/app/api/errors/route.ts:38 | HQ Errors list | hq.spec.ts:82 · R | |

### 5f. Client Settings (by the Settings home's groups)

The Settings home (/clients/:c/settings) lists the groups below, cut to the member's role, the client's pack and Trifecta's own account (`settingsFor`, src/lib/nav.ts). Funding-only pages (Authorizations, State registrations, Vault log) are in area 1.

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Roles | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| SET-001 | /clients/:c/settings | Settings home: groups and pages; old settings addresses still open | page `settings/page.tsx`, `C/client-sections.tsx:26` | Each page heading is its menu name | O/A/S | navigation.spec.ts:252, :435; design.spec.ts:328, :338 · C | |
| SET-002 | …/settings/locations | "Add location" / "Save changes" (Name, Address, Phone, Time zone) | `upsertLocation` A/settings.ts:223 (`C/locations-editor.tsx:47-57`) | Location after reload; phone checked | O/A | settings.spec.ts:276 · F | GAP |
| SET-003 | …/settings/business-hours | Week's hours · "Save hours"; "Closed days" link | `saveBusinessHours` A/ai-replies.ts:25 (`C/business-hours-form.tsx:62`) | Hours after reload; Auto-pilot answers inside them | O/A | conversations-autopilot.spec.ts:59 · F | GAP |
| SET-004 | …/settings/closed-days | "Add a closed day" (Label, From, To, every year) · "Save"; "Delete closed day" | `saveClosedDay` A/connections.ts:1921, `deleteClosedDay` A/connections.ts:1933 (`C/closed-days-form.tsx:100-110`) | Yearly closed day listed; counts as closed | O/A | connections.spec.ts:234 · F | GAP |
| SET-005 | …/settings/calendars | Calendars tab: "Filter calendars" (Status, Type, Owner), search, "Copy link", "Copy embed code", "Turn on" / "Turn off", "Duplicate", "Delete calendar"; tabs by arrow keys | `archiveCalendar` :105, `duplicateCalendar` :186, `deleteCalendar` :117, `listCalendars` :244, `makeOnceLink` :613 (A/calendars.ts; `C/calendars/calendar-list.tsx:216-223`, `shared.tsx:90`) | Real booking link copied; one-time link books once | O/A | calendar-settings.spec.ts:49, :96; booking-page.spec.ts:260; booking-after.spec.ts:303, :355 · C+F | GAP (search) |
| SET-006 | …/settings/calendars | Calendar wizard (each type): Name, Link name, Description, Service, Length, "Where it happens", "Whose calendar" ("Choose a person"), "Their hours", "Times start every", "Book at least this far ahead", free time before/after, "Days ahead customers can book", "Most bookings a day"; round robin priorities, daily max, equal turns · Next · "Make calendar" | `saveCalendar` A/calendars.ts:93, `setCalendarMembers` A/calendars.ts:170, `saveSchedule` A/calendars.ts:377 (`C/calendars/calendar-wizard.tsx:206-427`) | Calendar listed; booking page books it (QA-1 #6: class calendars could not book) | O/A | calendar-settings.spec.ts:96; round-robin.spec.ts:77 · F | GAP |
| SET-007 | …/settings/calendars?tab=services | Services: Name, Length, Price, Description, deposit rule · save; "Move up" / "Move down" (and drag); "Archive"; "Delete service" | `saveService` :305, `reorderServices` :326, `deleteService` :346 (A/calendars.ts; `C/calendars/services.tsx:203-208`, `use-reorder.ts`) | Order and price after reload; deposit taken on the booking page | O/A | calendar-settings.spec.ts:224; booking-pay.spec.ts:202 · F+C | GAP, EDITOR (reorder drag) |
| SET-008 | …/settings/calendars?tab=availability | Schedules: Name, "Whose hours", Time zone, weekday "Opens"/"Closes"; special dates (Name, From, To) "Edit date"/"Delete date"; "Delete schedule" | `saveSchedule` :377, `deleteSchedule` :391, `saveOverride` :421, `deleteOverride` :437 (A/calendars.ts; `C/calendars/schedules.tsx:170-272`) | New schedule starts from business hours; special date blocks times | O/A | calendar-settings.spec.ts:279 · F | GAP |
| SET-009 | …/settings/calendars?tab=groups | Groups: Name, Link name, Description; "Copy link", "Copy embed code", Turn on/off, "Delete group" | `saveCalendarGroup` :217, `deleteCalendarGroup` :232 (A/calendars.ts; `C/calendars/groups.tsx:192-217`) | Group page lists its calendars | O/A | round-robin.spec.ts:77 · F | GAP |
| SET-010 | …/settings/calendars?tab=statuses | Statuses: add (name), rename, "Move up"/"Move down", "Remove status" / "Restore" | `saveStatus` :30, `renameStatus` :53, `removeStatus` :63, `restoreStatus` :73, `reorderStatuses` :88 (A/appointment-statuses.ts; `C/calendars/statuses.tsx`) | Status offered on appointments | O/A | appointment-statuses.spec.ts:79, :179 · K+T | EDITOR (reorder) |
| SET-011 | …/settings/calendars?tab=preferences | "Time zone for new schedules", "Weeks start on", "New calendars' times start every", "Block busy times from Google", "Invite the person booked to the Google event" · "Save preferences" | `saveCalendarPreferences` A/calendars.ts:138 (`C/calendars/preferences.tsx:44-98`) | Busy times off: Settings and each person say so | O/A | google-busy.spec.ts:188; calendar-settings.spec.ts:279 · C | |
| SET-012 | …/settings/calendars | Google busy times: each person's status, "Reconnect Google", "Fix this" | `C/calendars/google-busy.tsx:35-90` | Status per person; reconnect asks Google again | O/A | google-busy.spec.ts:67 · C | |
| SET-013 | …/settings/my-availability | Own hours and days off (no buttons for others) | `saveSchedule` A/calendars.ts:377, `saveOverride` A/calendars.ts:421 | Own times bookable | every member | calendar-settings.spec.ts:352; google-busy.spec.ts:165 · F | GAP |
| SET-014 | …/settings/my-alerts | Kinds by email and by text, opt-in, cell number · "Text me a code" · "Code" · "Check the code" · "Save alerts" | `saveMyAlerts` :27, `sendCellCode` :48, `checkCellCode` :90 (A/my-alerts.ts; `C/my-alerts.tsx`) | Alerts arrive by email and text; STOP shown | every member | staff-alerts.spec.ts:104, :186 · K+T | EDITOR (code input) |
| SET-015 | …/settings/my-calendar | Connect my Google / "Fix this" / disconnect | `startMyGoogleConnect` A/my-calendar.ts:23, `disconnectMyGoogle` A/my-calendar.ts:43 (`C/my-calendar.tsx:76-91`) | Connected, broken, disconnected states; Meet link on video bookings | every member | my-calendar.spec.ts:76, :151 · K | |
| SET-016 | …/settings/pipelines | "Add pipeline", "Rename pipeline" · "Save name", "Add stage" (Name, Stage type), stage "Rename", "Move up"/"Move down" and drag, "Delete stage" | `upsertPipeline` :119, `upsertStage` :132, `reorderStages` :152, `deleteStage` :177 (A/settings.ts; `C/pipeline-editor.tsx:79-228`, `C/name-form.tsx`) | Board follows the order; a stage with a deal or the only won stage cannot be deleted | O/A | settings.spec.ts:149, :216, :237; team.spec.ts:71 · F+D | GAP, EDITOR (drag reorder) |
| SET-017 | …/settings/fields | "Add field" (Label, Key, Type, Options one per line) · "Save changes"; reorder drag | `upsertFieldDefinition` A/settings.ts:66, `reorderFields` A/settings.ts:93 (`C/field-form.tsx:61-73`, `C/fields-editor.tsx`) | Contact form offers the field; key and type locked after | O/A | settings.spec.ts:65 · F | GAP, EDITOR (reorder) |
| SET-018 | …/settings/tags | "Tag (required)" · "Add tag"; remove (contacts keep their tags) | `setTagOptions` A/settings.ts:214 (`C/tags-editor.tsx:36-76`) | Tag offered in pickers | O/A | settings.spec.ts:253 · F | GAP |
| SET-019 | …/settings/scoring | Rules (points per event, switch) · "Save rules"; "Start scoring with one click" | `saveScoringRules` A/scoring.ts:11, `startSuggestedRules` A/scoring.ts:26 (`C/scoring-rules-form.tsx:167-181`) | Contact's score with its reason; staff read sentences | O/A | scoring.spec.ts:43, :105 · C | |
| SET-020 | …/settings/connections | Google card · "Connect Google" / "Reconnect Google" / "Connect Google again" (OAuth) | `startGoogleConnect` A/connections.ts:320, GET src/app/api/oauth/google/callback/route.ts:55 (`C/google-connect.tsx`) | Back on the page, Google connected | O/A | connections.spec.ts:273 · C | |
| SET-021 | …/settings/connections | Google card · choose which client sends the agency's alerts | `chooseAlertClient` A/connections.ts:1733 | Alerts go through that client's senders | O/A | — | GAP |
| SET-022 | …/settings/connections | Business Profile · "Connect Business Profile", "Choose locations" / "Change locations" · "Save locations" | `findGbpLocations` :456, `saveGbpLocations` :465 (A/connections.ts; `C/business-profile.tsx:69-127`) | Reviews come in for those locations | O/A | — | GAP |
| SET-023 | …/settings/connections | Stripe · "Connect Stripe" / "Connect Stripe again" (OAuth) | `startStripeConnect` A/connections.ts:353, GET src/app/api/oauth/stripe/callback/route.ts:36 | Stripe connected; not offered on funding/credit-repair | O/A | payments.spec.ts:144, :252, :274 · C | |
| SET-024 | …/settings/connections | Authorize.net · "API Login ID", "Transaction Key", "Signature Key" · Connect | `connectAuthorizeNet` A/connections.ts:2002 (`C/connection-controls.tsx:145-148`) | Connected; pay page holds no card field | O/A | payments.spec.ts:304 · F | GAP |
| SET-025 | …/settings/connections | Calendly · "Personal access token" · Connect | `connectCalendly` A/connections.ts:2130 (`connection-controls.tsx:191-193`) | A Calendly booking shows as received | O/A | connections.spec.ts:323 · F | GAP |
| SET-026 | …/settings/connections | Twilio · "Account SID", "Auth Token" · Connect; "Check again"; "Use these numbers"; disconnect ("Yes, disconnect Twilio") | `connectTwilio` :551, `checkTwilio` :623, `listTwilioNumbers` :647, `attachTwilioNumbers` :669, `disconnectProvider` :1387 (A/connections.ts; `C/twilio-card.tsx:55-201`) | Card says Twilio bills the texts; focus stays on the card after disconnect | O/A | twilio.spec.ts:41, :98 · F | GAP |
| SET-027 | …/settings/connections | Texting registration (A2P): business fields · "Save and check", "Submit", Console steps "Copy" / "I did this", "Twilio shows" · "Save what Twilio shows", "Add to texting", "Fix and resubmit" | `loadA2p` :926, `saveA2pForm` :1007, `submitA2p` :1039, `markA2pStepDone` :1092, `setA2pStatusByHand` :1165 (A/connections.ts; `C/a2p-form.tsx:106-459`) | Review names what to fix; fees shown; submitted once | O/A (S reads) | a2p.spec.ts:41, :129 · F | GAP |
| SET-028 | …/settings/connections | GoHighLevel texting · "Turn on GoHighLevel texting" / "Turn off"; campaign registration · "Save" | `enableGhlTexting` :1427, `disableGhlTexting` :1466, `confirmGhlA2p` :1475 (A/connections.ts; `C/ghl-texting-card.tsx:51-162`) | On in 2 clicks; card says what is still missing | O/A | ghl-texting.spec.ts:41, :75 · C | |
| SET-029 | …/settings/connections | Resend · "API key", "Domain", "From address" · Connect; DNS records "Copy"; "Check again"; "Yes, disconnect Resend" | `connectResend` :1570, `checkResendDomain` :1651, `disconnectProvider` :1387 (A/connections.ts; `C/resend-card.tsx:62-199`) | Verified after the check; replies record listed | O/A | resend.spec.ts:38, :92 · F | GAP |
| SET-030 | …/settings/connections | Lead sources (Zapier, Google Ads, Make): "Set up", "Make the address and key", "Header name", "Send test data", "Check again" | `createWebhookEndpoint` A/connections.ts:150, `rotateWebhookSecret` A/connections.ts:200 (`C/lead-sources.tsx:199-306`) | A posted lead shows as received | O/A | connections.spec.ts:94, :141 · F | GAP |
| SET-031 | …/settings/connections | Inbound webhook: "Add inbound webhook" (Name, Sender) · "Create"; mapping (Source, Text consent, Email consent, Consent field, how the sender proves it, Header name, secret path, sender id) · "Save changes"; "Make a new secret"; "Delete webhook" | `createWebhookEndpoint` :150, `saveWebhookMapping` :238, `updateWebhookEndpoint` :276, `rotateWebhookSecret` :200, `deleteWebhookEndpoint` :291 (A/connections.ts; `C/webhook-endpoints.tsx:196-531`) | A signed POST creates a contact; secret shown once only | O/A | connections.spec.ts:51, :166 · F | GAP |
| SET-032 | …/settings/connections | Outbound webhook: "Add outbound webhook" (Name, Address) · "Create" / "Save changes"; "Make a new secret" | `createWebhookEndpoint` :150, `updateWebhookEndpoint` :276, `rotateWebhookSecret` :200 | New secret shown once | O/A | connections.spec.ts:188 · F | GAP |
| SET-033 | …/settings/connections | Connect invite: "Send an invite link" / "Send a new invite link" / "Cancel the invite" | `createConnectInvite` A/connections.ts:388, `revokeConnectInvite` A/connections.ts:423 (`C/connect-invite.tsx`) | Card says the invite is open; cancelled link is dead | O/A | connect-invites.spec.ts:48, :140 · C | |
| SET-034 | …/settings/connections | Sending rules: "Send email through", "Text through", texts start/stop, Sundays, marketing texts per day, texts per day, "AI spending cap each month" · "Save sending rules" | `saveSendingRules` A/connections.ts:1807 (`C/sending-rules-form.tsx:150-214`) | Rules after reload; AI cap beside this month's use | O/A | ai-steps.spec.ts:120 · F | GAP |
| SET-035 | …/settings/connections | "Pause all workflows" (Reason) / "Resume" | `setClientPause` A/connections.ts:1869 (`sending-rules-form.tsx:251-264`) | Workflows paused with the reason; counsel hold stays through delete and restore | O/A | connections.spec.ts:409, :456 · F | GAP |
| SET-036 | …/settings/connections | "Booking link", "Review link" · "Save links" | `saveMessageLinks` A/connections.ts:1886 (`sending-rules-form.tsx:300-308`) | {{booking.link}} and {{review.link}} use them | O/A | — | GAP |
| SET-037 | …/settings/connections | Disconnect (any card) · "Disconnect it" (confirm; Google says what to check) | `disconnectProvider` A/connections.ts:1387 (`C/connection-controls.tsx`) | Card disconnected | O/A | payments.spec.ts:394; twilio.spec.ts:98 · C | |
| SET-038 | …/settings/phone-numbers | Number row: "Rename" (Name), "Make default", "Allow calls to other countries" | `setNumberLabel` :17, `makeNumberDefault` :44, `setCallsAbroad` :31 (A/phone-numbers.ts; `C/phone-numbers.tsx:196-202`) | Name and default after reload; a forward number abroad rung only when allowed | O/A | calls-dialer.spec.ts:220, :285 · F | GAP |
| SET-039 | …/settings/phone-numbers | "Search Twilio's numbers" (Area code, City, State) · buy after the price question | `findTwilioNumbers` :729, `buyTwilioNumber` :773 (A/connections.ts; `C/phone-numbers.tsx:270-291`) | Number bought and listed | O/A | calls-dialer.spec.ts:220 · F | GAP |
| SET-040 | …/settings/phone-numbers | "Call settings": "Take calls here", "Ring for (seconds)", "Voicemail greeting", "Record calls", "What callers hear first", "Write out recorded calls and voicemails" · "Save call settings" | `saveNumberCalls` A/connections.ts:1239 (`C/phone-number-settings.tsx:80-126`) | Callers hear the greeting and notice; missed-call text | O/A | calls.spec.ts:54, :96, :132, :149 · F | GAP |
| SET-041 | …/settings/phone-numbers | Number porting checklist: steps "Mark done" / "Mark not done", notes "Add note" / "Edit note" (PIN masked) | `startNumberPort` :68, `setPortStep` :91 (A/phone-numbers.ts; `C/number-porting.tsx:223-229`) | Steps after reload; cancel step locked until open | O/A (S reads) | number-porting.spec.ts:51, :127 · K+T | |
| SET-042 | …/settings/phone-numbers (own account) | Do-not-call lists: "List file", "Downloaded on" · upload | `startDncImport` :335, `addDncNumbers` :345, `checkDncImport` :355, `finishDncArea` :367 (A/calls.ts; `C/dnc-lists.tsx:82-95`) | Area's list loaded; numbers never called | O | calls-dialer.spec.ts:359 · U | |
| SET-043 | …/settings/saved-replies | "Add a saved reply" (Name, Folder, Use it for, Reply) · "Add saved reply"/"Save"; "Edit <name>"; "Delete" | `saveSnippet` A/snippets.ts:22, `deleteSnippet` A/snippets.ts:41 (`C/snippets-editor.tsx:44-143`) | "/" in the composer offers it | O/A/S | conversations.spec.ts:497 · F | GAP |
| SET-044 | …/settings/ai-replies | "Auto-pilot for texts" (locked until enough replies), "Suggest a reply when a text comes in"; "Set business hours" | `setAiReplies` A/ai-replies.ts:38 (`C/ai-replies-settings.tsx:58-102`) | Auto-pilot answers in hours; suggestion waits in the box | O/A | conversations-autopilot.spec.ts:59 · C | |
| SET-045 | …/settings/my-calls | Browser / My phone / Both (microphone check), "My cell number" · Save | `saveMyCalls` A/calls.ts:39 (`C/calls.tsx:352-380`) | Call rings the cell or the browser | every member | calls-browser.spec.ts:249; calls-out.spec.ts:53 · F | GAP |
| SET-046 | …/settings/receptionist-knowledge | "Add a question" (Question, answer) · "Save question"; "Add a note" (Title, note) · "Save note"; "Edit the question/note"; "Turn off"/"Turn on"; "Remove" | `saveKnowledgeEntry` :103, `setKnowledgeEntry` :200, `removeKnowledgeEntry` :215 (A/receptionist-knowledge.ts; `C/receptionist/knowledge.tsx:490-494`) | Used from the next call or text; room used shown | O/A | receptionist-knowledge.spec.ts:70, :166 · K+T | |
| SET-047 | receptionist knowledge | Page: "Page address" · add; "Read it again" / "Read again" | `addKnowledgePage` :131, `readKnowledgePageAgain` :168 | Page read; one that cannot be read says why | O/A | receptionist-knowledge.spec.ts:70, :166 · T | |
| SET-048 | receptionist knowledge | Questions it couldn't answer: "Add this answer" · "Save answer" / "Dismiss" (asks) | `answerKnowledgeGap` :238, `dismissKnowledgeGap` :249 | A price answer refused, then saved | O/A | receptionist-knowledge.spec.ts:199 · K+T | |
| SET-049 | …/settings/sending (own) | Domains: "Add a domain" · records green/red with what to add, "Copy", "Check again", remove | `addSenderDomain` :62, `checkSenderDomain` :85, `removeSenderDomain` :97 (A/sending.ts; `C/prospecting/sending-settings.tsx:244-415`) | Records pass | O/A | outreach-sending.spec.ts:57 · F | GAP |
| SET-050 | …/settings/sending | "Connect a mailbox" (Domain, Who writes from it, First name, Last name) · Google sign-in; "Reconnect"; remove | `addMailbox` :141, `connectMailbox` :166, `removeMailbox` :181 (A/sending.ts) | Mailbox connected; a restricted word in the name refused | O/A | outreach-sending.spec.ts:139 · F | GAP |
| SET-051 | …/settings/sending | Mode "Save the mode", "Stop all prospecting email"/"Turn sending back on", "Postal address for the footer" · "Save the address", Waiting for Send · "Send" | `setOutreachMode` :211, `setOutreachStopped` :198, `savePostalAddress` :231, `sendOutreachNow` :254 (A/sending.ts; `C/prospecting/sending-controls.tsx:60-169`) | Mode and address after reload; waiting email sent | O/A | outreach-sending.spec.ts:187 · F | GAP |
| SET-052 | …/settings/sending | "Record a seed test" (Mailbox, Sent at) · "Save result"; spam rate (Domain, Week, percent) · "Save"; "Dollars an hour" · "Save the rate"; costs (seats, domains, seed inboxes) · "Save the costs" | `recordSeedTest` :45, `saveSpamRate` :69, `saveRate` :169, `saveOutreachCosts` :186 (A/deliverability.ts) | Rows in recent seed tests and spam rates; Results costs | O/A | outreach-sending.spec.ts:379 · F | GAP |
| SET-053 | …/settings/sending | Writing voice: "Add a sample" · "Save voice" · "Reset" (asks) | `saveVoice` A/review.ts:168 (`C/prospecting/voice-form.tsx:71-97`) | Voice kept; Reset clears it | O/A | prospecting-review.spec.ts:367 · F | GAP |
| SET-054 | …/settings/data-sources (own) | Sources, company facts, credits; "Open map data" | page | Read only | O/A | prospecting.spec.ts:380 · C | |
| SET-055 | …/settings/payments | "Default payment provider" (Manual, Stripe, Authorize.net) | `setDefaultProvider` A/payments.ts:1430 (`C/payment-settings-form.tsx:35`) | New invoices use it | O/A | payments.spec.ts:100, :144 · C | |
| SET-056 | …/settings/payments | Invoice defaults: Number prefix, Days until due, Title, Terms, estimate prefix, days valid, deposit %, state, business name/address/phone, logo link · save | `saveInvoiceSettings` A/payments.ts:1479 (`C/invoice-settings-form.tsx:51-84`) | New invoice uses them; customer page shows the business name | O/A | invoices.spec.ts:80 · F | GAP |
| SET-057 | …/settings/payments | Tax rates (Name, Rate) · save | `saveTaxRates` A/payments.ts:1524 (`C/invoice-money-settings.tsx:82-104`) | Rate offered on invoice lines | O/A | invoices.spec.ts:323 · F | GAP |
| SET-058 | …/settings/payments | Late fee policy (Days of grace, Most in all, Charge again every, At most) · save | `saveLateFeePolicy` A/payments.ts:1576 | Late fee added after grace | O/A | — | GAP |
| SET-059 | …/settings/payments | Coupons (Code, Takes off, Uses in all, per customer, Starts, Ends, Months) · save; "Turn on"/"Turn off" | `saveCoupon` :1630, `setCouponActive` :1656 (A/payments.ts) | Coupon applies in the editor | O/A | invoices.spec.ts:323 · F | GAP |
| SET-060 | …/settings/payments | Saved items (Item, Price) · save; remove | `saveInvoiceItem` :1673, `removeInvoiceItem` :1688 (A/payments.ts) | "Add a saved item" offers it | O/A | — | GAP |
| SET-061 | …/settings/access | Staff money and vault grants (per member) | `setClientGrant` A/grants.ts:17 (`C/funding/grants-form.tsx`) | Grant stays after reload; staff gets 404 here | O/A | grants.spec.ts:28, :51 · C | |
| SET-062 | …/settings/plan | "Choose a plan", add-ons, AI tier, keep the fee · "Save the plan" | `setClientPlan` A/plans.ts:39 (`C/client-plan-form.tsx:209`) | Fee follows the plan or is kept; modules on or locked | O/A | plans.spec.ts:306, :372, :441, :617 · C | |
| SET-063 | …/settings/plan | Own account switch · "Save the own-account setting" | `setClientInternal` A/plans.ts:82 (`client-plan-form.tsx:241`) | Everything on, no caps, no fee | O only | plans.spec.ts:463, :427 · C | |
| SET-064 | …/settings/billing | "Billing status", "Monthly fee", "Setup fee", "Term", dates, "Notes", "Stripe customer ID", "Billing contact", "Onboarding deal" · "Save billing" | `saveClientBilling` A/billing.ts:99 (`C/billing-form.tsx:72-134`) | Values after reload; field error keeps the saved record | O/A | agency-os.spec.ts:97, :128 · F | GAP |
| SET-065 | …/settings/ghl | "Location ID", "Private integration token" · "Test connection" · "Save connection" | `saveGhlConnection` A/ghl.ts:48 (`C/ghl-connection.tsx:93-98`) | Token never shown again; test needs the token | O/A | sync-settings.spec.ts:45; crm-flow.spec.ts:106 · F | GAP |
| SET-066 | …/settings/sync | "What to include" · "Start import" / "Start export"; job "Cancel job N", "View errors" (50 a page) | `startSyncJob` A/ghl.ts:89, `cancelSyncJob` A/ghl.ts:112 (`C/sync-start.tsx:52`, `C/sync-actions.tsx:30-35`, `C/sync-jobs.tsx`) | Job queued, cancelled; first export makes the GHL contact once, the second updates it | O/A | sync-settings.spec.ts:114, :148; crm-flow.spec.ts:116, :145 · C+R | |

**Settings jobs**

| ID | Job | Started by | Code | Outcome a user sees | E2E | Flags |
|---|---|---|---|---|---|---|
| JOB-SET-1 | GoHighLevel sync worker (every minute) | "Start import/export" | POST src/app/api/worker/route.ts:12 | Job progress and errors | crm-flow.spec.ts:116 · R | |
| JOB-SET-2 | Calendly events | Calendly | POST src/app/api/hooks/calendly/[hookKey]/route.ts:37 | Booking received | connections.spec.ts:323 · R | |
| JOB-SET-3 | A2P and Resend status checks | engine / "Check again" | engine; A/connections.ts:1651 | Status words on the cards | a2p.spec.ts:41; resend.spec.ts:38 · C | |

## 6. Public pages (no sign-in; the token or the slug is the only key)

| ID | Route | Control (words on screen) | Action / API (file:line) | Outcome that proves it | Who | E2E (spec:line · HOW) | Flags |
|---|---|---|---|---|---|---|---|
| PUB-001 | /b/:client/:calendar | "Times shown in" (change the zone), "Previous month" / "Next month", day grid (arrow keys, Enter), "Choose a time", Morning/Afternoon/Evening | `C/booking/booking-flow.tsx:288-367` | Times in the visitor's zone; arrows stop at the window's last day | visitor | booking-page.spec.ts:98; booking-after.spec.ts:206 · K+T | EDITOR (date grid) |
| PUB-002 | /b/:client/:calendar | "Your details": "Full name", "Mobile phone", "Email", "Address for the visit", "Text me about this appointment", "Email me news and updates", "Send me offers and news", Repeats · "Book this time" / "Book and pay the deposit" | `bookTime` src/lib/booking/actions.ts:12 | "You're booked"; appointment on the team's calendar; a time taken meanwhile offers the next times with details kept | visitor | booking-page.spec.ts:98, :218; round-robin.spec.ts:149; appointment-series.spec.ts:183 · T | |
| PUB-003 | /b/:client/:calendar | A phone typed and left (no booking) | `startedBooking` src/lib/booking/actions.ts:17 | "Started a booking" lead with its task for the owner | visitor | booking-page.spec.ts:241 · T | |
| PUB-004 | booked step | "Add to calendar" (Google Calendar, file), reschedule and cancel links, Meet link for video | `C/booking/booking-flow.tsx` | Event file; Meet link shown | visitor | booking-after.spec.ts:114; my-calendar.spec.ts:151 · C | |
| PUB-005 | /b/:client/g/:group | Pick a calendar of the group, then book; round robin says who only after booking | `bookTime` src/lib/booking/actions.ts:12 | Booking on the right person | visitor | round-robin.spec.ts:149 · K+T | |
| PUB-006 | /b/t/:token | One-time link books once | `bookTime` src/lib/booking/actions.ts:12 | Second use reads "This link has expired" | contact | booking-after.spec.ts:303 · C | |
| PUB-007 | /b/confirm/:token | "Confirm your booking" | `confirmBooking` src/lib/booking/actions.ts:22 | Booking confirmed; opening alone changes nothing | booker | — | GAP |
| PUB-008 | /b/reschedule/:token | "Pick a new day and time" · "Move my booking to …" | `moveTime` src/lib/booking/actions.ts:28 | "Your booking is moved"; same times in the booker's zone | booker | booking-after.spec.ts:144 · K | |
| PUB-009 | /b/cancel/:token | "Cancel my booking"; past the window the calendar's message and "Call" | `cancelBooking` src/lib/booking/actions.ts:44 (`C/booking/cancel-form.tsx`) | "Your booking is cancelled" | booker | booking-after.spec.ts:227 · C | |
| PUB-010 | /b/pay/:token | "Due now", cancel rule · "Pay now" | `payDeposit` src/lib/booking/actions.ts:34 (`C/booking/pay-form.tsx`) | Provider page, then booked by itself; unpaid time released after its hold | booker | booking-pay.spec.ts:94, :162 · K+T | |
| PUB-011 | /b/* dead links | One "This link has expired" page with the business's Call button | pages | Same page for every dead link; not framed or indexed | anyone | booking-after.spec.ts:261, :283; booking-page.spec.ts:286 · C | |
| PUB-012 | /b/:client/:calendar in a frame | Embed code on another site | page | Books inside the frame | visitor | booking-after.spec.ts:355 · C | |
| PUB-013 | /b/:client/texts | Receptionist texts page (business, the question, first text, how to stop) | page `b/[client]/texts/page.tsx` | Read only; unknown slugs read the same | anyone | receptionist-texts.spec.ts:44, :82 · K | |
| PUB-020 | /apply/:client | Step 1 "About you" (names, email, phone, business) · submit; honeypot | POST `(public)/apply/[client]/send/route.ts:15` | "Check your email"; a deal for staff; 5 tries an hour per address | applicant | funding-apply.spec.ts:127, :621 · F+R | GAP |
| PUB-021 | /d/:token (application) | Steps 2–3: held boxes, notes, answers · Continue / Back; "Save and finish later" | POST `d/[token]/answers/route.ts:8`, `d/[token]/new-link/route.ts:7` (`C/funding/apply/application-steps.tsx`) | Answers on the file; a question not asked left as it is | applicant | funding-apply.spec.ts:200, :470, :517 · F+R | GAP |
| PUB-022 | /d/:token | Secure details: "Social Security number" or ITIN, "Date of birth", "Business EIN" · "Save my numbers" | POST `d/[token]/details/route.ts:8` (`C/funding/apply/secure-details.tsx`) | Shown back as last 4; sealed in the vault; never replaced (QA-1 F1: skipped numbers can never be given later) | applicant | funding-apply.spec.ts:200 · F | GAP |
| PUB-023 | /d/:token | "Review and sign": the boxes (share my file, check my credit, our fee) · "Sign and send" | POST `d/[token]/sign/route.ts:61` (`C/funding/apply/sign-step.tsx`) | Application signed; View on its kept text | applicant | funding-apply.spec.ts:200 · C | |
| PUB-024 | /d/:token | "Upload documents": "Choose a file" · Upload (sealed in the browser, GIF refused) | POST `d/[token]/files/route.ts:20`, `d/[token]/files/[documentId]/route.ts:9` (`C/funding/link-page.tsx:61-127`) | "We received your document"; staff see it; a sent-back item shows the reason | client | document-link.spec.ts:157, :320; submissions.spec.ts:353 · U | EDITOR (WebCrypto seal, HEIC) |
| PUB-025 | /d/:token | Authorization boxes · "Confirm my choices" | POST `d/[token]/authorizations/route.ts:14` | Each ticked box its own authorization; packaging stops naming it as missing | client | document-link.spec.ts:157; submissions.spec.ts:116 · C | |
| PUB-026 | /d/:token | "Email and text preferences" (yes or no each) · "Save my preferences" | POST `d/[token]/preferences/route.ts:10` | Consent rows; a half answer refused | client | funding-portal.spec.ts:99 · C | |
| PUB-027 | /d/:token | Offers: figures as the lender states them, "View the lender's disclosure", "I choose this offer" / "Not for me" | POST `d/[token]/offers/route.ts:24` | Choice redraws the sentence and route; disclosure open logged | client | submissions.spec.ts:427, :562; funding-portal.spec.ts:336, :520 · C | |
| PUB-028 | /d/:token | "Close my file" (asks; "Keep my file open", Escape) | POST `d/[token]/close/route.ts:9` | Deal Changed Mind; link off | client | funding-portal.spec.ts:205 · K+C | |
| PUB-029 | /d/:token expired | "Email me a new link" | POST `d/[token]/new-link/route.ts:7` | Same answer for every token; email to the file's address | client | document-link.spec.ts:259 · C | |
| PUB-030 | /d/:token | File view: sentence, specialist, route, sections, "What you signed", footer | page `d/[token]/page.tsx` | Words per phase; never a commission | client | funding-portal.spec.ts:258, :419, :466; demo-funding.spec.ts:222, :247, :273 · S | |
| PUB-031 | /c/:token | Connect invite: the one button (Connect Google / Stripe) | POST `c/[token]/start/route.ts:14`, GET `c/callback/[provider]/route.ts:34`, /c/done | Client's account connected; URL holds only the token | client's person | connect-invites.spec.ts:48 · C | |
| PUB-032 | /e/:token | Estimate: "Accept" / "Decline it" (reason) | POST `e/[token]/answer/route.ts:21`; view `recordEstimateView` `(public)/e/[token]/actions.ts:10` | Accepted makes its invoice; decline reason for the owner | customer | estimates.spec.ts:79, :128 · C+F | GAP (decline reason) |
| PUB-033 | /i/:token | Invoice: "Pay", "Print or save as PDF"; voided invoice shows only that | view `recordInvoiceView` `(public)/i/[token]/actions.ts:9` (`C/invoice-page-actions.tsx`) | Provider page; Paid after the webhook | customer | invoices.spec.ts:106, :236 · C | GAP (pay to Paid) |
| PUB-034 | /pay/:token | Authorize.net hosted form (no card field in the app) | GET/POST `(public)/pay/[token]/route.ts:115, :142` | Payment at Authorize.net | customer | payments.spec.ts:304 · C | |
| PUB-035 | /p/:token | Proposal: sections, what-if sliders ("Conservative", "Base"), "Accept", "Pay the setup fee", "Download PDF", "Open the demo workspace", "Listen to the recording" | `recordProposalView` A/proposal-view.ts:8 (`C/proposal-view.tsx:328-687`, `C/what-if.tsx`) | Visit recorded with a follow-up task; slider recomputes, nothing saved | prospect | proposals.spec.ts:256, :290, :305, :341, :393 · C | EDITOR (sliders) |
| PUB-036 | /s/:token | "Open the document"; consent box; fields to fill | GET `s/[token]/document/route.ts:18`, POST `s/[token]/consent/route.ts:9`, `s/[token]/view/route.ts:7` | Opened recorded once an hour | signer | signing-signer.spec.ts:74 · C | |
| PUB-037 | /s/:token | Typed name · "Sign and agree" (works without JavaScript) | POST `s/[token]/sign/route.ts:18` | Signed; next signer's turn; deal Signed | signer | signing.spec.ts:62; signing-signer.spec.ts:27 · F+R | GAP |
| PUB-038 | /s/:token | Drawn signature ("Signature drawing area") · "Sign and agree"; download the copy | `C/signature-pad.tsx:91`, POST `s/[token]/sign/route.ts:18` | Drawing on the signed copy | signer | signing-signer.spec.ts:44 · D (Chromium) | EDITOR (canvas, touch) |
| PUB-039 | /s/:token | "Someone else should sign this" (name, email) | POST `s/[token]/hand-off/route.ts:23` | The other person's own link opens and signs | signer | signing-handoff.spec.ts:70 · F | GAP |
| PUB-040 | /s/:token | "Ask for paper instead" | POST `s/[token]/paper/route.ts:8` | Request stops; sender told | signer | — | GAP |
| PUB-041 | /s/:token | "I do not want to sign" · reason · "Decline to sign" | POST `s/[token]/decline/route.ts:13` | Request page says Declined | signer | signing-signers.spec.ts:137 · F | GAP |
| PUB-042 | /u/:token | Unsubscribe: one button | GET/POST `(public)/u/[token]/route.ts:113, :129` | Marketing stopped; prospecting address blocked at once | contact | public-links.spec.ts:21, :64 · C+R | |
| PUB-043 | /r/:token | Review link | GET `(public)/r/[token]/route.ts:16` | Click recorded once a day; goes to the review site | contact | — | GAP |
| PUB-050 | /partners/:code/sign-in | "Email" · send | POST `partners/[code]/sign-in/send/route.ts:13` | "Check your email" for any address | partner | partners.spec.ts:92, :194 · F | GAP |
| PUB-051 | /partners/:code/sign-in/:token | "Sign in" | POST `partners/[code]/sign-in/[token]/confirm/route.ts:8` | 7-day session; home | partner | partners.spec.ts:92 · C | |
| PUB-052 | /partners/:code | Home: "Copy your referral link", newest referrals, counts; "Refer a business" | page `partners/[code]/page.tsx:64` | Own partner's data only | partner | partners.spec.ts:92, :248 · C | |
| PUB-053 | /partners/:code/refer | "Refer a business": Business name, Email, Phone, "What are the funds for?" · "Send referral" | `referFromPartner` src/lib/partners/referral-actions.ts:29 (`C/partners/referral-form.tsx:59-65`) | Referral listed; staff confirm it | partner | partners.spec.ts:248 · F | GAP |
| PUB-054 | /partners/:code/r/:ref | Public referral link · "Send my details" | `referFromLink` src/lib/partners/referral-actions.ts:42 | Referral with the partner's credit | business owner | partners.spec.ts:248 · F | GAP |
| PUB-055 | /partners/:code/referrals | Search, pages | `searchReferrals` src/lib/partners/referral-actions.ts:56 | Own referrals only | partner | — | GAP |
| PUB-056 | /partners/:code/earnings | Totals, statement by month, print, spreadsheet | GET `partners/[code]/earnings/statement/route.ts:9` | Same amounts as the page; never a rate | partner | — | GAP |
| PUB-057 | /partners/:code/documents | "Sign the agreement" / "Sign the W-9"; "Which number do you file taxes under?" | POST `partners/[code]/documents/[kind]/sign/route.ts:15`, `saveTaxpayerId` src/lib/partners/document-actions.ts:25 (`C/partners/tin-form.tsx`) | Signed; taxpayer ID only in the vault | partner | partners.spec.ts:428 · F | GAP |
| PUB-058 | /partners/:code/confirm/:token | "Yes, contact me" | POST `partners/[code]/confirm/[token]/yes/route.ts:11` | Owner's consent recorded once | referred owner | partners.spec.ts:248 · C | |
| PUB-059 | partner portal | Sign out | POST `partners/[code]/sign-out/route.ts:8` | Session gone | partner | — | GAP |

## 7. Outside services (the list for Renan)

Every connector reads its address through `testBase` (src/lib/connectors/test-override.ts:8-52). The e2e run points each at a local mock;
QA-1's production build points each at a dead port. A real end-to-end test of the item needs what the last column says.

| Service | What calls it (items) | Code | A real end-to-end test needs |
|---|---|---|---|
| Twilio: texts, calls, browser calling, number search and purchase, A2P registration (TrustHub), call transcripts (Intelligence) | CRM-013, 058, 062, 067-072, JOB-CRM-1/2; SET-026, 027, 038-042; PUB-002 reminders; AUT-025 texts | src/lib/connectors/twilio/, src/app/api/hooks/twilio/* | A Twilio sub-account for testing with a paid number (test credentials cannot send to real phones or buy numbers), a TwiML app and API key for the browser phone, two real test phones (the business cell and a "customer"), and a registered A2P campaign or a toll-free verified number before any text reaches a US phone |
| Resend: client email sending, domain check, inbound replies | SET-029; CRM-058 (email), PAY-007/041 emails, JOB-CRM-6 | src/lib/connectors/resend/, src/app/api/hooks/resend/[publicId]/route.ts | A Resend account with a test domain whose DNS we control (SPF, DKIM, return path, reply MX), and an inbox to read what arrives |
| Google: OAuth, Gmail sending (client email and outreach mailboxes), Calendar (events, Meet links, busy times), Business Profile (locations, reviews, replies), PageSpeed | SET-020-022, SET-015, SET-012, SET-050; CRM-083 Google event, CRM-101/102, JOB-CRM-4/7; AGY-060 speed test | src/lib/connectors/google/, src/app/api/oauth/google/callback/route.ts | A Google Cloud project with an OAuth client in testing mode and listed test users; a Workspace test mailbox for Gmail sending and outreach; a test Google Calendar; for reviews, an approved Business Profile API project and a verified test listing; a PageSpeed API key |
| Google Places (New) | AGY-060, 061 (audit place and live panel), AGY-084 (lead on Google) | src/lib/business-audit/google.ts | A Places API key with a daily quota cap (no sandbox exists; every call is billed) |
| Stripe: Connect OAuth, invoices and payment links, subscriptions, refunds, webhooks | SET-023, SET-055; PAY-007, 014, 020, 021; PUB-010, PUB-033, PUB-035 "Pay the setup fee"; JOB-PAY-1 | src/lib/connectors/stripe/, src/app/api/hooks/stripe/*, src/app/api/oauth/stripe/callback/route.ts | Test-mode secret key and Connect client id, a test connected account, webhook secrets for both endpoints (Stripe CLI forwarding or a public test URL), test cards |
| Authorize.net: hosted payment form, webhooks | SET-024; PUB-034; JOB-PAY-2 | src/lib/payments/providers/authorizenet.ts, src/app/api/hooks/authorizenet/[hookKey]/route.ts | A sandbox merchant account (`AUTHORIZENET_SANDBOX`), its API login, transaction and signature keys, a public URL for its webhooks, sandbox test cards |
| Calendly | SET-025; JOB-SET-2 | src/lib/connectors/calendly/client.ts | A Calendly account on a plan that allows webhooks (Standard or higher), a personal access token, one test event type, a public URL for the webhook |
| GoHighLevel: sync, texting through GHL, A2P confirm | SET-028, SET-065, SET-066; JOB-SET-1; funding and credit-repair texts | src/lib/ghl/client.ts, src/lib/connectors/ghl-sms/ | A GHL sandbox sub-account (location) with a private integration token, a test phone number on it, and its own registered campaign for texts |
| Anthropic (the AI): suggested replies, Auto-pilot, AI steps, call summaries, the bank-statement reader, audit answers, outreach drafts and answers | CRM-064, JOB-CRM-3, CRM-071; AUT-031; FUN-044, JOB-FUN-1; AGY-060, AGY-087, AGY-090 | src/lib/ai/step.ts, src/lib/business-audit/answers.ts, statement reader | A test API key with a monthly spend cap; real sample bank statements (PDFs) with known figures for the statement reader |
| Website readers: the A2P website review and the audit's site reader | SET-027; AGY-060, JOB-AGY-1 | src/lib/connectors/twilio/a2p.ts, src/lib/business-audit/services.ts | A test website we control (with a privacy policy, terms, and a robots.txt we can change) |
| Overture Maps import (public S3 bucket, DuckDB) | AGY-080, JOB-AGY-2 | src/lib/outreach/sources/overture.ts | No account; outbound network to the bucket, and up to 5 minutes per area |
| Licence files (Florida DBPR, Texas TSBPE, Texas Open Data) | AGY-083, JOB-AGY-2 | src/lib/outreach/sources/licences/index.ts | No account; outbound network; the files change on their own schedule |
| DNS checks for outreach domains | SET-049 | src/lib/outreach/dns-check.ts | A test domain whose records we can set and clear |
| Supabase Auth email (invites, password reset) | AGY-001-006, AGY-040 | Supabase | Staging's SMTP and a test inbox for each test member (the local stack's mail catcher only works locally) |
| Partner and signer emails (sent through the client's own email account) | FUN-024, 025, 029; PAY-041-044; PUB-050 | client's Resend or Google | Covered by the Resend or Google rows above; QA-1 #7: a client with no email account refuses at the last click |

## 8. Server actions with no screen control

These are exported from "use server" files, so the browser can reach them, but no page calls them (found by `git grep`; most are used by
tests or by other server code): `getApplicationState` A/applications.ts:127, `confirmAuditCheck` A/business-audits.ts:347, `auditPictures`
A/business-audits.ts:390, `setEmailProvider` A/connections.ts:1713, `askClientForStip` A/offers.ts:185, `moveRun` A/outreach.ts:80, `addBlock`
A/outreach.ts:161, `saveStateSetting` A/outreach.ts:175, `createInvoice` A/payments.ts:169, `editInvoice` A/payments.ts:216, `markDeadlineDone`
A/rules.ts:115 (the registrations page still mentions "Mark as done"), `setDeadlineSkip` A/rules.ts:133, `saveSegment` A/segments.ts:31 (so no
one can save a contact segment in the app; QA-1 #18), `discardStatementRead` A/statements.ts:87, `createDraftWorkflow` A/workflows.ts:188,
`issueEstimateLink` src/lib/payments/estimates.ts:29 (used by a workflow step). Phase B cannot operate them; phase C may remove or wire them.

## 9. Counts, and the order for phase B

Items include the jobs. GAP and EDITOR as defined above; "no test" is the part of GAP with no e2e at all.

| Area | Items | GAP | EDITOR | No test |
|---|---|---|---|---|
| 1. Funding | 78 | 43 | 4 | 10 |
| 2. CRM core | 87 | 25 | 13 | 6 |
| 3. Automate | 46 | 16 | 6 | 1 |
| 4. Get paid | 50 | 25 | 9 | 7 |
| 5. Agency level and Settings (AGY 66, SET 69) | 135 | 68 | 10 | 6 |
| 6. Public pages | 47 | 18 | 4 | 6 |
| **Total** | **443** | **195** | **46** | **36** |

**Phase B order, riskiest first:**

1. **Get paid** (PAY): the signing writer is already broken for a real person (QF-5); the field editor was never dragged with a mouse; the
   invoice editor's line grid and the template uploads are custom; every send ends in a customer's inbox. Test the writer after QF-5 lands.
2. **Public pages** (PUB): real customers, no second chance. The signature pad (canvas, touch), the sealed uploads on the funding link
   (WebCrypto, HEIC), the booking date grid and the pay pages have only ever run in Chromium.
3. **Funding** (FUN): Renan's first priority and the most GAP (43 of 78): money, fee and statement-figure inputs, the step-up code, vault
   uploads, every form filled by tests. Four of QA-1's 13 Broken items were funding's own (F1, F2, F4, F5).
4. **CRM core** (CRM): the most EDITORs (13): the composer ("/", "@", Ctrl+Enter), the tag picker (QA-1 C1 typed-tag bug), the contact picker,
   the board drag, the Book dialog's typed day, the calendar grid keys, the dialer keypad.
5. **Automate** (AUT): the best-typed area (the message editor and a keyboard-built workflow are typed), but the condition builder, wait and
   split settings are filled, and folder drag is one `dragTo`.
6. **Agency level and Settings** (AGY, SET): many GAPs but mostly plain forms; sign-in code boxes, Find anything and Plans and prices are the
   custom parts. Most Settings outcomes need the vendor accounts in section 7; split SET between two agents if the run is long.
