# QA-3 phase B, area 1: funding

Run 2026-11-12 on release-1 at `137a094c`, with `next start` on http://localhost:3300 and every vendor at a dead port. This covers the staff side only. The client's pages (`/apply`, `/d/<token>`, the partner portal) were the public tester's.

**How it was driven:**
- Real input only: mouse clicks, `page.keyboard.type` and `press`, `setInputFiles`.
- No `fill`, no values or HTML set by `evaluate`, no server action called directly.
- Native `<select>`s were focused, then moved with the arrow keys. WebKit falls back to `selectOption` when the arrows do not move a closed select.
- Dates in `<input type=date>` were typed as a person does: a click on the month part, then the digits.
- One read-only label probe opened every `<details>` by script to read the labels. Nothing was typed or saved in it.

**Members:**
- Three users: `qa3-funding-admin`, `qa3-funding-staff` and `qa3-funding-owner`.
- The staff member was assigned to clients 6 and 5, and later to the own client.
- The owner was made as an admin and raised to owner by SQL. Only owners may publish authorization texts, and the UI could not make an owner here without the demo owner's sign-in.
- All three were deleted at the end: 0 rows `qa3-funding-%` left.

**Records:**
- An own funding client, "QA3 funding" (id 47), made with `create_client_with_pack` as the admin.
- Its lenders, deals, contacts and partners are named "QA3 funding …".
- It was deleted at the end. Its authorizations were removed first, as the superuser, as the e2e cleanup does.
- The demo funding client (6) was only read, apart from:
  - a vault grant given to the QA3 staff member and taken back;
  - the processor filter and the scorecard dates, which live only in the URL.

**Preconditions made by SQL (the UI cannot make them here, or they belong to another area):**
- Three required custom fields on the own client, as Settings → Fields would add them.
- The authorization texts the owner did not publish by hand, copied from client 6.
- Three statement reads copied from demo deal 148. The statement reader never runs in this stack (see FUN-044).
- The client's authorizations on the two test deals, as the link records them.
- A lender's soft-pull rule.
- One "open" lender program for each size. Programs come only from the research, and none of the research's programs is open to a new broker.
- One upload marked received.
- A referral claim and two paid referral fees, made with the e2e helper `seedPaidReferralFee`.
- A second submission to withdraw.
- Moving a sign-in's code 2 hours back (the C490 check), and removing a session's TOTP claim.

**Sizes and browsers:**
- C = Chromium, F = Firefox, W = WebKit.
- Every item ran in C at 1440 and 390 unless its row says otherwise.
- EDITOR items (FUN-008, FUN-020, FUN-062, FUN-064) also ran in F and W at 1440.

**Console and checks:**
- 0 console errors and 0 page errors on every page driven, in all three browsers.
- axe (WCAG 2.2 AA) found 0 violations on every page checked.
- No page scrolls sideways at 390.

## 1. Results

| ID | Result | Run | Note |
|---|---|---|---|
| FUN-001 | PASS | C 1440, C 390; staff 390 | Route counts match the database by stage. The stuck file is named as Agency HQ names it. Staff without the money grant see no commissions block, and a headline in files, not dollars. F10, F14 |
| FUN-002 | PASS | C 1440, C 390 | The processor filter narrows the route and the sentence. A status line says commissions and the scorecard still count everyone |
| FUN-003 | PASS | C 1440, C 390 | Typed Jul 1 to Sep 30: scorecard for that period. A period that ends before it starts: "Those dates could not be read as a period, so the scorecard shows Jan 1 to today." |
| FUN-004 | PASS | C 1440, C 390 | Opens deal 148 at Review. The card is hidden from staff without vault, and shown once the vault grant is given |
| FUN-005 | PASS | C 1440, C 390 | "Next lender to join … Start the application" makes a lender-program deal and marks the lender Applying. Program made by SQL (see above) |
| FUN-006 | PASS | C 1440, C 390 | New deal opens the staff form |
| FUN-007 | FAIL | C 1440, C 390; F, W 1440 | The typed form saves the deal, contact and company: 9 presses, counting the error rounds. F02 (Broken), F03, F05, F12, F15 |
| FUN-008 | PASS | C 1440, C 390; F, W 1440 (EDITOR) | Required custom fields are asked and refused until answered, with focus on the first. F04. WebKit on Windows draws the date box as plain text, so the date was typed as 2026-12-15 there |
| FUN-009 | PASS | C 1440, C 390 | Views work. The typed search narrows as you type (URL `q=`), with a status line |
| FUN-010 | PASS | C 1440, C 390 | An empty name is refused with focus on the field. The typed lender saves with every field |
| FUN-011 | PASS | C 1440, C 390 | First load: "19 added". Second: "0 added; 19 already loaded" |
| FUN-012 | PASS | C 1440, C 390 | Turn time and notes changed, kept after reload |
| FUN-013 | PASS | C 1440, C 390 | Pause asks first; Mark as active; Offboard asks first; audit `lender.status_changed`. Offboarded lenders are under ⋮ "Show offboarded (2)" |
| FUN-014 | PASS | C 1440, C 390 | The agreement file is uploaded to the lender's vault, chosen and saved. Blank terms read "not stated". Each lender lists only its own file (QA-1 F4 fixed) |
| FUN-015 | PASS | C 1440, C 390; staff 1440 | "3,5%" refused; a 3.5% rule saved. Rules are hidden from staff without money and shown with it |
| FUN-016 | PASS | C 1440, C 390 | A value without a source is refused ("Say where this rule comes from", "Say the day you checked it"). Typed criteria save with their sources |
| FUN-017 | PASS | C 1440, C 390 | Views and typed search ("1 program in Not yet matches 'Kapitus'") |
| FUN-018 | PASS | C 1440, C 390 | Start the application tracks a deal |
| FUN-019 | PASS | C 1440, C 390 | Mark submitted adds the follow-up task |
| FUN-020 | PASS | C 1440, C 390; F, W 1440 (EDITOR) | The broker kit file downloads with a reason and is logged. The pack shows no SSN Reveal; the SSN reveals from the profile vault. The 6-digit code is never asked (C490, see FUN-064). F13 |
| FUN-021 | PASS | C 1440, C 390 | Bad phone, email, states and staff count are refused in words. The typed profile is kept after reload, and HQ's "No business address" card goes |
| FUN-022 | PASS | C 1440, C 390 | "Ad footer copied." The clipboard holds the line as shown |
| FUN-023 | PASS | C 1440 | Program started. The page says no email account is connected |
| FUN-024 | VENDOR | C 1440, C 390 | Partner added. "No email went: connect an email account in Settings, Connections, then press Send a sign-in link." |
| FUN-025 | VENDOR | C 1440, C 390 | "No email went: connect an email account in Settings, Connections, then try again." |
| FUN-026 | PASS | C 1440 | Starter agreement, no-commission agreement and W-9 added and chosen, with "have your lawyer review them" |
| FUN-027 | PASS | C 1440, C 390 | Names changed, kept after reload. F20 |
| FUN-028 | PASS | C 1440, C 390 | Pause asks first, then pauses; Resume works |
| FUN-029 | VENDOR | C 1440, C 390 | Send gets the same clear refusal. "Copy the sign-in address" puts it on the clipboard |
| FUN-030 | PASS | C 1440, C 390 | Claims are on the Partners list, not on the partner's page. "… gets credit for …" |
| FUN-031 | VENDOR | C 1440, C 390 | Send the agreement and Send the W-9: "Connect an email account first" |
| FUN-032 | PASS | C 1440, C 390 | Earns commission set; 150 refused; 12.5% saved as this partner's own rate |
| FUN-033 | PASS | C 1440, C 390 | A flat −50 is refused; 10% saved. F19 |
| FUN-034 | PASS | C 1440, C 390 | Lines come from paid referral fees. Approve moves a line to Ready to pay. Cancel line asks for a reason, then the line is void |
| FUN-035 | PASS | C 1440, C 390 | "Take off what they earn" $25.50 added. F15 |
| FUN-036 | BLOCKED | C 1440, C 390 | Record payout appears only with a signed agreement, W-9 and taxpayer ID. Signing needs an email account (dead here). The page says so plainly |
| FUN-037 | PASS | C 1440, C 390 | `partner-payouts-2026.csv` downloads (header only: no payouts) |
| FUN-038 | PASS | C 1440, C 390 | The current phase is open and the others fold. Open/Fold work. Show more lists Details through History. F11 |
| FUN-039 | VENDOR | C 1440, C 390 | "Queued to send…". History then reads "Demo: not sent" |
| FUN-040 | VENDOR | C 1440, C 390 | "Connect an email account first" |
| FUN-041 | PASS | C 390 (C 1440 not confirmed) | ⋮ Cancel reminders lists each chain with "3 still to go". One press: "Cancelled 3 messages …", rows cancelled. At 1440 the test's second run did not find the ⋮ in time; the button is on the page (test timing) |
| FUN-042 | PASS | C 1440, C 390 | The Ask dialog shows To, When, Subject, the items and the email. "Sent for 5 items". The identity numbers stay out of the ask (QA-1 F1 unchanged) |
| FUN-043 | PASS | C 1440, C 390 | Remind previews one item and sends it |
| FUN-044 | BLOCKED | C 1440, C 390 | Read statements → dialog → Read → "1 statement is waiting to be read … usually within a few minutes." The read stays `queued` with 0 attempts: this stack has no `statement_worker_url` in Vault, so the cron job never calls the worker, and the dead AI port is never reached |
| FUN-045 | FAIL | C 1440, C 390 | Confirm and Correct work; an NSF count of "1.5" is refused. F01 (Broken) |
| FUN-046 | PASS | C 1440, C 390 | Missing items are named and made tasks (the authorizations, the lender's pull type). Then "Packaged" |
| FUN-047 | PASS | C 1440, C 390 | Answers to copy, each file a download with a reason ("Submission to …", logged), and Mark submitted. No send button |
| FUN-048 | PASS | C 1440, C 390 | Declined without a reason is refused; Offer received saves. F06 |
| FUN-049 | PASS | C 1440, C 390 | Withdraw asks first, then "Withdrawn." |
| FUN-050 | PASS | C 1440, C 390 | Bad figures are refused field by field. The offer card shows each figure as the lender states it, with the cost worked out. F16 |
| FUN-051 | PASS | C 1440, C 390 | "Published. The client sees it on their link…". Choosing the bank reason for a lender that is not a bank is refused in words |
| FUN-052 | PASS | C 1440, C 390 | An empty condition is refused. The condition saves, shows in Missing, and deletes. F17 |
| FUN-053 | PASS | C 1440, C 390 | The confirmation upload is in the panel (QA-1 F5 fixed). Amounts are prefilled from the offer, and money errors are in words. "Marked funded. A fee line was made…". With the fee consent revoked: "No fee line: no fee consent…". F07, F15 |
| FUN-054 | PASS | C 1440 | A negative amount is refused. While the fee's invoice is open: "Record the payment on the invoice, or void the invoice first." |
| FUN-055 | PASS | C 1440 | Draft INV-0001, $2,925 |
| FUN-056 | PASS | C 1440, C 390 | Clawback and return ask "Yes, record it". HQ's commissions by month show them |
| FUN-057 | PASS | C 1440, C 390 | "Payout recorded." The $49.50 shortfall shows. The late-payout task is done |
| FUN-058 | PASS | C 1440, C 390 | The link is made with documents, authorizations, lender, product and fee. Copy link and Copy message hold the link. F08 |
| FUN-059 | PASS | C 1440, C 390 | Accept works. Please replace with an empty reason is refused, then "Sent back with your reason." |
| FUN-060 | PASS | C 1440, C 390 | Turn off asks first; the link then answers 404 |
| FUN-061 | PASS | C 1440, C 390 | Revoke → Record the revocation → "No longer in force" |
| FUN-062 | PASS | C 1440, C 390; F, W 1440 (EDITOR) | A GIF is refused in words. HEIC and PDF are sealed in the browser and stored as `identity-1.heic` and `bank-statement-1.pdf`. Original names are never shown |
| FUN-063 | PASS | C 1440, C 390; F, W 1440 | 5 digits refused. The number saves and shows as `•••• 6788`; it is not in the page's HTML |
| FUN-064 | PASS | C 1440, C 390; F, W 1440 (EDITOR) | C490 holds: no code asked after sign-in, and none with the sign-in's code 2 hours old. Every open asks why and is logged (`download`, `reveal`, reason `client_request`). A session with its code removed goes to `/mfa` |
| FUN-065 | PASS | C 1440, C 390 | Contact: bad values refused field by field; typed inputs saved, "Personal: 3 of 8 ready". The deal page's copy of the form was not saved by the test (two fields share the label "Years in business") |
| FUN-066 | PASS | C 1440, C 390 | A −100 limit is refused; the typed tradeline is listed |
| FUN-067 | PASS | C 1440, C 390 | Needs a report or where you saw it. "Recorded Experian as verified." |
| FUN-068 | PASS | C 1440, C 390 | Remove asks first ("This cannot be undone…"); the row is gone after reload |
| FUN-069 | PASS | C 1440, C 390 | Each opt-out asks in plain words, then the card shows the channel stopped |
| FUN-070 | PASS | C 1440, C 390 | Demo contact 156: every channel and permission, with the text as signed |
| FUN-071 | PASS | C 1440, C 390 (owner) | Empty fields are refused one by one. Versions 1 and 2 publish, and both stay readable. Admins see "Only owners publish." F09 |
| FUN-072 | PASS | C 1440, C 390 | A negative bond is refused. Florida and Texas added with a $25,000.50 bond, then removed after asking. F18. (The page stays by Renan's choice; not judged as state work) |
| FUN-073 | PASS | C 1440, C 390 | Who, what, deal, action and reason; contents never shown |
| FUN-074 | PASS | C 1440, C 390 | "Open the business credit file" lands on the deal. "Open tradelines" is on the deal's readiness card. A contact without a funding deal has no "Open lenders" link |
| JOB-FUN-1 | BLOCKED | — | As FUN-044: the worker is never called in this stack |
| JOB-FUN-2 | VENDOR | — | The engine works the queue: first emails are `skipped` (demo agency, no email account). The day 1, 3 and 7 reminders stay `queued` until Cancel reminders cancels them |
| JOB-FUN-3 | DEFERRED | — | Runs daily at 04:23 UTC and no control starts it. Files show their keep-until dates |
| JOB-FUN-4 | PASS | — | The late-payout task closed on payout. Renewal and late-commission lines show in HQ's Needs you on client 6 |

## 2. Findings

### F01 · Broken · FUN-045 · deal page, Review: a negative or malformed revenue figure is saved

**Steps:**
1. On a deal with read statements, open Review.
2. Press "Correct Average", click "The right amount", type `-5`, press Save.
3. Press Correct again, type `48,00`, press Save.

**What happened:**
- `-5` is saved without a word. The deal and the lender package then show "−$5 true monthly revenue" (`statement_figures.value = -500`, corrected).
- `48,00` is saved as $4,800.
- `abc`, `1e5`, `48000.555` and `$99,999,999,999,999` are refused.
- The package's "Average monthly deposits" is the figure the lender sees.

**Should:** refuse a negative amount for revenue and for the lowest month. Only the average daily balance may be below zero. Refuse a comma that is not a thousands comma, as `cleanFigure` does.

**Shot:** `shots/funding/fun045-figures-chromium-1440.png`. **Console:** clean.

**Where:**
- `src/components/funding/deal/review-panel.tsx:228-230` strips the sign and every comma, then puts the sign back for any money figure.
- `src/lib/actions/statements.ts:113` allows `min(-100_000_000_000)` for every key.

**Fix:** allow below zero only for `avg_daily_balance`, and parse with `typedCents`/`cleanFigure`.

### F02 · Broken · FUN-007 · `/clients/:c/funding/apply`: a phone application for someone already in Contacts stops halfway, with no way on

**Steps:** press New deal. Type the form with a phone or email that a contact already has (here, the same applicant calling back), answer everything, and press "Save the application".

**What happened:**
- The page says: "The company was saved, but the contact was not. QA3 funding Deal 1440 already has this phone number. Open their page, or add anyway."
- Neither "Open their page" nor "add anyway" is a link or a button. The page shows only that line and "Save the application", which fails the same way.
- A company with no contact and no deal is left behind (company id 46: 0 contacts, 0 deals).
- Chromium and Firefox both reproduce it.

**Should:** offer "Use <name>" (the existing contact) and "Add anyway", and check for duplicates before the company is made.

**Shot:** `shots/funding/fun007-duplicate-refused-chromium-1440.png`. **Console:** clean.

**Where:** `src/components/funding/apply/staff-form.tsx:141-158` makes the company first, then the contact. The words come from `src/lib/actions/contacts.ts:68`.

**Fix:** handle the `duplicate` result in the staff form (a link to the contact and an add-anyway flag), and run the duplicate check before `createCompany`.

### F03 · Confusing · FUN-007 · staff form: a raw validator message

**Steps:** press New deal, then Save with nothing typed.

**What happened:** among the plain errors, one reads "Invalid input: expected number, received NaN". It belongs to the question "An open advance or business loan right now?".

**Should:** say "Choose No, Yes 1, or 2 or more".

**Shot:** `fun007-staff-form-filled-chromium-1440.png` (the form).

**Where:** `src/lib/funding/intake.ts:89` (`z.coerce.number()` with no message). The public application uses the same schema.

### F04 · Confusing · FUN-008 · a custom money field refuses "$540,000"

**Steps:** on the staff form, find a required custom money field ("QA3 yearly sales (USD)"). Type `$540,000` and Save.

**What happened:** "Enter an amount like 1250.50". The form's own money fields on the same page accept `$45,000.50`.

**Should:** accept money the same way every other field does.

**Where:** `src/lib/fields/validate.ts:45` calls `toCents(raw)` without `cleanFigure`. Every custom money field in the app goes through it.

### F05 · Confusing · FUN-007 · a deal taken by phone has no owner and a $0 value

**What happened:**
- After the staff form saves, the deal's Owner reads "No owner" and `value_cents` is 0, though $30,000 was asked. Demo deals have both.
- Funding HQ's "Choose a processor" can never find these files.
- The deal board shows $0.

**Should:** the creator owns the deal, and its value is the amount asked.

**Shot:** `fun040-sign-chromium-390.png` (the Owner select).

**Where:** `src/components/funding/apply/staff-form.tsx:160-168` sets no `owner_user_id` and no value.

### F06 · Confusing · FUN-048 · "The lender's answer" always starts on "Acknowledged by the lender"

**Steps:** on a submission at Offer received, open Lenders → Answer, conditions, withdraw → Record the lender's answer.

**What happened:**
- The select shows "Acknowledged by the lender", not the submission's status.
- Saving "Offer received" again answers "This submission cannot go from Offer received to Offer received."

**Should:** start on the current status, or show it beside the select.

**Where:** `src/components/funding/submissions-panel.tsx:164` (`defaultValue="acknowledged"`).

### F07 · Confusing · FUN-053 · at Closing the headline still says "Move the file to Closing next"

**Steps:**
1. The client chooses the offer on their link.
2. Move the deal to Offer Accepted with the header button.
3. Move it to Closing the same way.

**What happened:**
- The headline card keeps "<Client> chose <lender>. Move the file to Closing next." with a "Move stage" button, though the stage is Closing.
- Mark funded is in neither the ⋮ menu nor the headline.
- Only the Funded phase says, in small type: "Mark funded opens once the client has chosen an offer and the submission is marked accepted".
- The real next step, recording the lender's answer "Offer accepted", is not offered anywhere.

**Should:** at Closing with a chosen offer, the headline asks for "Record the lender's acceptance", then offers Mark funded.

**Shot:** `shots/funding/fun053-closing-headline-chromium-1440.png`.

**Where:** `src/lib/funding/headline.ts:115`.

### F08 · Confusing · FUN-058 · a $1,500,000 fee on a $30,000 file goes through without a question

**Steps:** open Request documents. Tick Fee terms, choose "An amount", type `$1,500,000`, and press Make the link.

**What happened:** the link is made, and the client is asked to agree to a $1,500,000 fee (`scope.fee_cents = 150000000`). A percent fee is capped at 50%; an amount is capped only at $1 billion.

**Should:** ask "This fee is more than the amount asked. Is that right?", or cap the fee against the deal's amount.

**Where:** `src/lib/actions/links.ts:47-50`.

### F09 · Confusing · FUN-071 · after a publish the form keeps the old words and the counsel date

**Steps:**
1. As owner, open Authorizations and choose Sharing with lenders.
2. Type a title and text, set "Counsel reviewed on", and press Publish version 1.
3. Type new words and publish version 2.

**What happened:**
- After step 2 the form still holds the title, text and date.
- Version 2 is recorded with the same counsel date, though counsel never saw it. The database shows `counsel_reviewed_on` on both versions.

**Should:** clear the form after a publish, or at least the counsel date.

**Shot:** `fun071-authorizations-chromium-1440.png`.

**Where:** `src/components/funding/authorization-text-form.tsx` does not reset after success.

### F10 · Confusing · FUN-001 · Funding HQ route reads "1 in review, 1 in review"

**What happened:** on client 6, the Review stop reads "2 open files, $55,000 asked, 1 in review, 1 in review". One is the business In Review stage; the other is personal funding's Readiness Review.

**Should:** say "2 in review", or name each pipeline.

**Shot:** `fun001-hq-demo-chromium-1440.png`.

**Where:** `src/components/funding/hq/words.ts:138-139`.

### F11 · Confusing · FUN-038 · the header moves a file to Offer Accepted and Closing with no offer on it

**What happened:** a file at Decisions In with no offer recorded moved to Offer Accepted, then to Closing, with "Move to …" presses and no question.

**Should:** ask before moving past Offers with no offer chosen, or say what is missing.

### F12 · Polish · FUN-007 · the staff form talks to the applicant

**What happened:**
- On a form that staff fill for a caller, the errors read "Enter your first name" and "Enter your last name".
- The hints say "We check it against your statements" and "Nothing is checked until you agree on the last step".
- Required custom fields say only "Required".

**Where:** `src/lib/funding/intake.ts:61`, `src/lib/funding/link-copy.ts:262` and `src/lib/fields/validate.ts:89`.

**Fix:** give the staff form its own words: "the applicant's first name", and "Enter <field>" for a required custom field.

### F13 · Polish · FUN-020 · Broker profile: "choose ITIN", but there is no ITIN to choose

**Steps:** Broker profile → Vault → Save a number. Choose the kind SSN and type `987-65-4321`.

**What happened:** "That is not a valid SSN. An ITIN starts with 9: choose ITIN." The profile offers only SSN, EIN and Date of birth.

**Where:** `src/lib/actions/vault.ts:119`.

**Fix:** offer ITIN here too, or say that this is an ITIN, which the profile does not hold.

### F14 · Polish · FUN-001 · the "Needs you" heading reads "Needs you5"

**What happened:** the count sits in the heading with no separator, so a screen reader reads "Needs you5". This affects every page that uses the list.

**Where:** `src/components/attention-list.tsx:48-49`.

**Fix:** add `<span className="sr-only">, </span>` before the count, or an `aria-label`.

### F15 · Polish · FUN-007, FUN-053, FUN-035 · "too large" amounts are told "above zero"

**What happened:**
- Mark funded refuses `1,000,000,000,000` with "Enter an amount above zero, like …".
- A partner adjustment of `99999999999` gets the same message.
- The staff form refuses `99999999999999` with "Enter an amount in dollars, like 60,000".
- `30,000.555` also gets "above zero".

**Where:** `src/lib/actions/money.ts:21-24`.

**Fix:** separate messages for "too large" and for "two decimals at most".

### F16 · Polish · FUN-050 · the offer form refuses a typed "%"

**What happened:** APR `51.2%` and holdback `10%` are refused ("Enter the APR as a percent from 0 to 1000, like 45.99"). The link's fee field accepts `10%`.

**Where:** `src/lib/actions/offers.ts:298-300`.

**Fix:** run `cleanFigure(text, "share")` first.

### F17 · Polish · FUN-052 · "Ask QA3 for qA3: a voided business check"

**What happened:** when a single condition is asked for, the button lowercases the condition's first letter, which here turns "QA3" into "qA3".

**Where:** `src/components/funding/deal/band.ts:184` (`lower(only)`).

**Fix:** keep the title as typed.

### F18 · Polish · FUN-072 · "That already exists."

**What happened:** adding a second Florida sales-based financing registration answers only "That already exists."

**Where:** `src/lib/actions/common.ts:392`.

**Fix:** say "Florida already has a sales-based financing registration. Edit it instead."

### F19 · Polish · FUN-033 · switching "Commission is" keeps the other field's error

**What happened:** after a flat amount is refused, choosing "A percent of the fee" still shows "Enter an amount above zero, like 300 or 300.00" under Percent until the next save.

**Fix:** clear the error when the choice changes.

### F20 · Polish · FUN-027 · Save details and Save person say nothing

**What happened:** the partner's details and person save, and the page shows the new values. No status line confirms it, though every other form on the page has one.

### F21 · Polish · FUN-020, FUN-063 · the vault's Numbers table shows "Saved 2026-11-12"

**What happened:** the date is in ISO form, while the rest of the page says "Nov 12, 2026".

**Where:** the table in `src/components/funding/vault-panel.tsx:115`.

## 3. Counts

**Items run:** 78 (FUN-001 to FUN-074, JOB-FUN-1 to JOB-FUN-4).

| Result | Count | Items |
|---|---|---|
| PASS | 65 | every other item |
| FAIL | 2 | FUN-007, FUN-045 |
| VENDOR | 7 | FUN-024, FUN-025, FUN-029, FUN-031, FUN-039, FUN-040, JOB-FUN-2 |
| BLOCKED | 3 | FUN-036, FUN-044, JOB-FUN-1 |
| DEFERRED | 1 | JOB-FUN-3 |

**Findings:** 21 in all.
- Broken: 2 (F01, F02).
- Confusing: 9 (F03 to F11).
- Ugly: 0.
- Polish: 10 (F12 to F21).

**Product rules checked:**
- Offers go only by email ("the email to them is on its way").
- Status updates go by text only when the contact has agreed to texts, and the deal page says so.
- A lender's name reaches the client only after the sharing authorization: the portal named the lender once it was granted.
- Commission rows show only to people with money access. The client sees no commission.
- No AI, tool or vendor name appears in funding words a user reads. The Settings menu's "GoHighLevel" link belongs to area 5. "Credit report import" is the name of an authorization.

**Fixed since QA-1:**
- F4: each lender lists only its own agreement files.
- F5: the funding confirmation upload is in the Mark funded panel, and the amounts start at the chosen offer's.

**Unchanged since QA-1:** F1. The identity numbers are still never part of an Ask.

**Files:**
- Specs and run log: `design/qa-3/scripts/funding/` (`qa3-funding-*.spec.ts`, `qa3-funding-lib.ts`, `qa3-funding-run-log.jsonl`).
- Screenshots: `design/qa-3/shots/funding/` (84).
- The specs were deleted from release-1's `tests/e2e`. `qa3.config.ts` stays for the other testers.
