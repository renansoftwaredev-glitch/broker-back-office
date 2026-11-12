# QA-3: every feature used by hand, ranked (2026-11-12)

Six testers used all 443 items of `features.md` with real mouse clicks and real typing on release-1 (`137a094c`, a production build on
3300, every vendor on a dead port). Chromium ran at 1440 and 390; the EDITOR items also ran in Firefox and WebKit (the writer's five
waited on QF-5). Details are in
`findings-public.md`, `findings-getpaid.md`, `findings-crm.md`, `findings-funding.md`, `findings-automate.md` and `findings-agency.md`;
screenshots under `shots/`, the scripts under `scripts/<area>/`.

**Lines.** Every file:line below was checked against lane 1 (`feat/automation-engine` at `0e9a1d26`). Since release-1, only
`document-writer.tsx`, `signing-field-editor.tsx` and `src/lib/signing/signers.ts` changed (QF-5). "Was :N" marks a line that moved or that
the finding gave slightly off.

## 1. Totals

| Area | Items | PASS | FAIL | VENDOR | BLOCKED | DEFERRED | Broken | Confusing | Ugly | Polish | Findings |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Public pages | 47 | 41 | 2 | 4 | 0 | 0 | 2 | 3 | 0 | 6 | 11 |
| Get paid | 50 | 34 | 2 | 5 | 4 | 5 | 2 | 4 | 2 | 8 | 16 |
| CRM core | 87 | 70 | 3 | 3 | 11 | 0 | 4 | 8 | 1 | 3 | 16 |
| Funding | 78 | 65 | 2 | 7 | 3 | 1 | 2 | 9 | 0 | 10 | 21 |
| Automate | 46 | 41 | 3 | 0 | 2 | 0 | 3 | 7 | 0 | 7 | 17 |
| Agency and Settings | 135 | 107 | 4 | 12 | 12 | 0 | 0 | 6 | 1 | 13 | 20 |
| **All** | **443** | **358** | **16** | **31** | **32** | **6** | **13** | **37** | **4** | **47** | **101** |

- 374 items could run to their outcome (443 less VENDOR, BLOCKED and DEFERRED). 358 of them passed (96%).
- After merging shared causes, the 101 findings are **83 rows: 9 Broken, 32 Confusing, 3 Ugly, 39 Polish** (section 3).
- QA-1's open rows are folded in: C7 is row 10, C9 row 17, C10 row 18, C20 row 29, C26 row 43.

**What held:**
- The product rules held everywhere except row 2: no promised results, no commission shown to a client, offers by email only, status
  texts only with consent.
- axe found no WCAG 2.2 AA violation on any public or funding page checked.
- Nothing scrolls sideways at 390 except the two Get paid tables in row 44.
- Sign-in, the code, reset and sign-out were typed by hand and work. The one-agency rule held both ways.
- Most EDITOR items work in Firefox and WebKit: all 9 in Agency and Settings, 10 in CRM. WebKit crashes in the Book dialog (row 3).
- QA-1 funding F4 and F5 are fixed. C488 (the sidebar) and C490 (the vault code once per sign-in) are confirmed.

## 2. Shared causes, checked

| Group the brief named | Verdict | Row |
|---|---|---|
| Money typing (CRM-F05, AGY-F03, FUN-F01, Get paid's money rows) | One cause: two parsers. `toCents` takes bare digits only; `typedCents` takes "$" and well-formed commas; about 12 callers strip "$" and every comma by hand (so "48,00" becomes $4,800, Get paid's line prices and payments among them) and 6 call `toCents` raw (so "1,097.50" is refused). FUN-F04, FUN-F15 and FUN-F16 join it | 5 |
| Phone typing (AGY-F01) | Two E.164-only boxes; no other box a person types into was found. `a2p-checks.ts:221` (texting registration, not reachable here) gets the same check in QF-12. Showing phones is a separate cause (PUBLIC-F09, AGY-F18) | 14, 47 |
| Date typing (AUT-F02, CRM-F04, GETPAID-F02) | One cause: controlled date fields pass every value seen while typing (Chromium gives year 0002; WebKit gives partial text) to parsers that throw during render or read years 0 to 99 as 19xx | 3 |
| Raw time-zone ids (AGY-F09, CRM-F15, AUT-F17) | One cause: `zoneWords` and `zoneChoices` (`src/lib/time.ts:101`, `:116`) exist, but only New client and the calendar use them | 46 |
| Duplicate-contact dead end (CRM-F02, CRM-F03, FUN-F02) | One cause: `createContact` returns `duplicate` and only Add contact acts on it. CRM-F02 is the Book dialog's silent SQL match, fixed by the same change. CRM-F01 (the name split) is the same dialog and is fixed by the same change | 4, 6 |
| Connector refusals answered with a 500 (AGY-F02) | One cause: `attempt` rethrows every error that is not an ActionError. CRM-F09, GETPAID-F09 and PUBLIC-F06 are other connector faults with their own causes | 13 |
| Stored keys shown instead of words (AGY-F08, the step cards, CRM-F14, AGY-F05) | Three causes, so three rows: tags (AGY-F08, CRM-F14, carry C494); the automation `describe`s and the Until list (AUT-F04, AUT-F05); the audit log's labels (AGY-F05) | 42, 21, 34 |

Others found: the funding header and headline (FUN-F07, FUN-F11, row 12); dates shown as ISO (CRM-F13, FUN-F21, QA-1 C26, row 43); two
tables at 390 (GETPAID-F07, F08, row 44); lost access and not-found pages (AGY-F16, AGY-F17, carry C492, row 48); phones shown raw
(PUBLIC-F09, AGY-F18, row 47).

**Carries C484 to C509:**
- Folded in: C492 (row 48), C494 (row 42), C495 (row 40), C500 (row 18), C503, C504 and C506 (QF-7).
- Closed: C487 (EN776), C488 (AGY-007), C490 (FUN-064).
- Renan's own step: C491, a workspace-scoped AI key (section 5).
- Later: C484 (drop the deadline functions), C485 (Remind names its link), C486 (the band's open link), C489 (statement reader logs),
  C493 (lender file tie and untie), C496 (connect invite chain on staging), C497 (invite accept step), C498 (StepUp dialog), C499
  (statement request cap, bidi), C501 (vault_open cap answer), C502 (describe.test.ts names).
- The writer group, C505, C507, C508, C509 and C504's writer part, waits on Renan's answer about rebuilding the writer on TipTap.

## 3. Ranked rows

Worst first: Broken, Confusing, Ugly, Polish. Within a severity, by how many people meet it and what it costs them. Size: S is a few
lines in one or two files, M is a round's worth.

### Broken

| # | Problem | Findings | Root cause | Fix | Size | Round |
|---|---|---|---|---|---|---|
| 1 | Pressing Enter in any invoice or estimate field sends it to the customer by email | GETPAID-F01 | `src/components/invoice-editor.tsx:214-217` (`onSubmit` always calls `save(true)`); the form at :235 takes the browser's Enter submit | Send only when the submitter is Save and send; Enter in a field never sends | S | QF-6 |
| 2 | The client's funding link names lenders on offer cards before the client agreed to share with them (product rule) | PUBLIC-F04 | `src/lib/vault/link.ts:150` (`lenders!inner(name)`) and `:173`. The file's items use `private.link_lender_name` (`supabase/migrations/20261108083845_funding_f1_held_read.sql:20`; used at `20261110142407_funding_f1_offer_fees.sql:56`, `:148`, was :126). It is revoked from the service role (:33), so link.ts cannot call it | One definer read that returns each offer's lender name only where that rule allows; the card says "A lender" otherwise | M (SQL) | QF-6 |
| 3 | Typed dates crash the page or save the wrong year: "Wait until" stores 1906 for 2026 and publishes; a repeating invoice's first due date crashes to "Something went wrong"; WebKit crashes the calendar on the Book dialog's Day | AUT-F02, GETPAID-F02, CRM-F04 | `src/lib/time.ts:28-33` (`wallClockToIso` uses `Date.UTC`, years 0 to 99 become 19xx) via `src/components/step-card.tsx:1764-1774`; `src/lib/payments/schedule.ts:58` (year not padded) then `src/lib/time.ts:72-74` (`dateMs` throws) during render from `src/components/invoice-plan.tsx:92` (called at :129); `src/components/calendars/book-dialog.tsx:279` (any value) then `dateMs` | One gate in time.ts: a full date (and time) with a year from 1900 to 2199, used by these fields; typed text held locally; `setUTCFullYear`; padded year; previews never throw. The Wait card says its date (`src/lib/automation/flow.ts:162`) and publish refuses a past one. "Use a date like 2026-11-15" (`src/lib/actions/common.ts:473`, `:480`, and the same words in calendars.ts:26, connections.ts:1901, :1908, rules.ts:165, :195, tradelines.ts:93) | M | QF-8 |
| 4 | A new contact whose phone or email is on file is a dead end in New deal and the funding phone application (which leaves an orphan company), and the Book dialog books the other person without asking | FUN-F02, CRM-F03, CRM-F02 | `createContact` returns `duplicate` (`src/lib/actions/contacts.ts:68`), but only `src/components/contact-form.tsx:121-131` offers the choice. `src/components/new-deal-dialog.tsx:39-44` and `src/components/funding/apply/staff-form.tsx:152-158` show the words with no controls; the staff form makes the company first (:141-151). The Book dialog's new person goes to `appointment_book`, which matches by phone or email silently (`supabase/migrations/20261025213333_round_robin_groups.sql:462-474`, was :463) | One shared "Use <name> / Add anyway" choice driven by `duplicate`, used by New deal, the staff form (checked before the company is made) and the Book dialog, which makes the contact through `createContact` first and then books by contact id. The public booking page keeps its silent match | M | QF-10 |
| 5 | Money typing: Review saves "-5" as −$5 revenue and "48,00" as $4,800, and the lender package shows it; deal values, custom money fields and Billing refuse "4,200.75", "$540,000", "1,097.50" | FUN-F01, CRM-F05, AGY-F03, FUN-F04, FUN-F15, FUN-F16 | `toCents` (`src/lib/money.ts:13-19`) takes bare digits; `typedCents` (`src/lib/proposals/figure.ts:30-37`) handles "$" and well-formed commas. Raw callers: `opportunity-form.tsx:58`, `src/lib/actions/billing.ts:38` (was :39), `src/lib/fields/validate.ts:45`, `funding/link-panel.tsx:163`, `offer-form.tsx:215` with `proposals/offer.ts:446`, `sending-rules-form.tsx:133`. Hand strips: `funding/deal/review-panel.tsx:229-230` (also puts a minus back on any money figure), `invoice-editor.tsx:72`, `invoice-list.tsx:442`, `invoice-money-settings.tsx:130,133`, `calendars/services.tsx:42,44`, `funding/apply/steps.ts:70`, `step-card.tsx:283`, `actions/common.ts:491`, `actions/calendars.ts:298`, `actions/payments.ts:48,245,313,1542`. `src/lib/actions/statements.ts:98` (was :113) allows below zero for every figure. `src/lib/actions/money.ts:21-24` says "above zero" for too large; `src/lib/actions/offers.ts:298-300` refuses "%" | `toCents` itself takes a leading "$" and well-formed thousands commas (cleanFigure's money rule moves into money.ts); every caller passes the raw text. Below zero only for `avg_daily_balance`. "Too large" and "two decimals at most" get their own words (FUN-F15) and offers' percents go through `cleanFigure(…, "share")` (FUN-F16); both in QF-13 | M (about 20 files, most one line) | QF-11 |
| 6 | The Book dialog's new contact is split at the first space ("Mary Ann" + "Lee" is stored as "Mary" + "Ann Lee"), so greetings use the wrong name | CRM-F01 | `src/components/calendars/book-dialog.tsx:143` joins first and last; `appointment_book` splits with `split_part` (`round_robin_groups.sql:476-478`, was :477) | Comes with row 4: the dialog makes the contact with first and last as typed, then books by id. No SQL change | S | QF-10 |
| 7 | Start win-back says "Started" while every email fails for a missing business phone and address | AUT-F03 | `src/components/winback-start.tsx:29-40` starts with no setup check; `startWinbackAction` (`src/lib/actions/winback.ts:21`); the template's emails use `{{business.phone}}` and `{{business.address}}` with on-fail continue | Show the template's setup list (the Workflows banner's) before Start, with links, and refuse Start until it is empty | S | QF-9 |
| 8 | Back on the funding application's step 3 wipes the typed amount and purpose | PUBLIC-F03 | `src/components/funding/apply/application-steps.tsx:125` (`go` unmounts the step's form) and `:302` (step 3 starts from saved answers only) | Keep each step's typed values across Back and Continue | S | QF-6 |
| 9 | Back from the run log to the builder's Versions tab never loads | AUT-F01 | `src/components/workflow-builder.tsx:882-893`: the tabs call `window.history.pushState` (:890) and `router.refresh()`, so the router meets a history entry it did not make | `router.push(tabHref(key), { scroll: false })` | S | QF-9 |

### Confusing

| # | Problem | Findings | Root cause | Fix | Size | Round |
|---|---|---|---|---|---|---|
| 10 | People are email addresses everywhere: owner lists, "With dana.reyes@…", "Give it to marcus.bell@…", @mentions, an Owner filter listing other members | CRM-F11 (QA-1 C7) | No member name is ever written (nothing in src sets `full_name`; a few SQL functions read it), and the shared lookup returns emails: `src/lib/team/users.ts:43` (`emailsById`), shown by e.g. `src/lib/data/calendar-board.ts:188`, `:284` | A name per member (typed in My account; the invite asks for it); one `namesById` (name, else email) used wherever a member is shown | M | QF-14 |
| 11 | A CSV row with a new email but a known phone is merged into the other contact; its email and name are dropped and the report does not say so | CRM-F10 | `import_contacts` matches by email, then phone (`src/lib/actions/import.ts:15-17`) | Per product call P3, and the report names each contact it updated | M (SQL) | QF-16 |
| 12 | The funding header moves a file past Offers with no offer, and at Closing the headline still says "Move the file to Closing next" while the real next step (record the lender's acceptance) is offered nowhere | FUN-F07, FUN-F11 | The next-stage button is the next open stage, with no look at offers (`src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/(deal)/page.tsx:396-398`); `src/lib/funding/headline.ts:115` | On a funding deal, no one-press move past Offers without a chosen offer (⋮ Move asks); at Closing with a chosen offer the headline asks for the lender's acceptance, then offers Mark funded | M | QF-13 |
| 13 | Connect Google, Business Profile, GoHighLevel's Test and Save, and Knowledge's Add page answer a 500 and "Check your connection" | AGY-F02 | `attempt` (`src/lib/actions/common.ts:23-30`) rethrows anything that is not an ActionError: `startGoogleConnect` (`src/lib/actions/connections.ts:320`, the address built outside the try), `findGbpLocations` (:456), `ghlFailure` returns unknown errors as they are (`src/lib/actions/ghl.ts:34-43`, called at :63, was :61), `readPage` with no catch (`src/lib/actions/receptionist-knowledge.ts:147`) | `attempt` turns an uncaught ProviderError into "That service did not answer. Try again in a minute." and logs the code; the four actions keep their own words. Knowledge's words name no vendor | S | QF-12 |
| 14 | New client and Call settings refuse "(720) 555-0142" | AGY-F01 | E.164-only regexes: `src/lib/actions/clients.ts:18` (and its message at :33), `src/lib/actions/connections.ts:1193` | The shared `phone` schema (`src/lib/actions/common.ts:448`), as Locations uses | S | QF-12 |
| 15 | A split invoice shows as its parent plus each part, so $6,000 looks owed on $3,000; Due counts 10 where 6 were sent | GETPAID-F03 | `src/app/(app)/clients/[clientId]/invoices/page.tsx:193` and the rows it lists | Parts under their parent, as the contact page does; counts follow the list | M | QF-15 |
| 16 | A deal taken by phone has no owner and a $0 value, so HQ's processor filter never finds it | FUN-F05 | `src/components/funding/apply/staff-form.tsx:160-168` passes no owner and no value | The creator owns it; its value is the amount asked | S | QF-10 |
| 17 | A deal goes to Lost with no reason asked; "Lost reason" sits on New deal instead | CRM-F07 (QA-1 C9) | `src/components/move-stage-form.tsx:30` offers stages only; "Lost reason" is a pack deal field (`packs/base/*.json`) | Per product call P2 | S | QF-16 |
| 18 | A contact segment cannot be saved | CRM-F08 (QA-1 C10), carry C500 | `saveSegment` (`src/lib/actions/segments.ts:31`) has no caller; `src/components/filter-form.tsx:68` offers only Clear filters. C500: the search box's pager in `contact-list.tsx` ignores `restarted` | "Save as a segment" beside Clear filters when a filter applies; C500's fix and unit test with it | M | QF-16 |
| 19 | A deal cannot be deleted | CRM-F06 | The ⋮ menu (`(deal)/page.tsx:566-570`) has no delete; no `deleteOpportunity` exists, though the guard does (CR034) | Per product call P1 | M | QF-16 |
| 20 | Plans and prices lose unsaved work on reload or leaving, with no question | AGY-F04 | `src/components/offer-form.tsx` has no `beforeunload`; `src/components/use-auto-save.ts:170` has one | The same guard while "Unsaved changes" shows | S | QF-19 |
| 21 | Step cards read "diagnostic_booked", "sales", "property_type"; the Until list shows four event codes and an agency-only event in a client's workflow | AUT-F04, AUT-F05 | `src/lib/automation/catalog.ts:373`, `:387`, `:415` (`describe` without `names`); `src/components/step-card.tsx:105-119` (`EVENT_WORDS` lacks four) and `:1779-1781` (every `GOAL_EVENTS` entry, no agency filter) | Pass `names` as the triggers do (catalog.ts:643); add the four words; filter agency events | S | QF-18 |
| 22 | "Create a deal" asks for "Value in cents": 1500 becomes $15.00 | AUT-F06 | `src/lib/automation/catalog.ts:412` | A dollars field stored as cents; the value on the card | S | QF-18 |
| 23 | "Delete step" removes a filled step at once, with no undo | AUT-F10 | `src/components/step-card.tsx:1056` (only steps that hold steps ask) | Ask when the step has content | S | QF-18 |
| 24 | A $1,500,000 fee on a $30,000 file goes onto the client's link with no question | FUN-F08 | `src/lib/actions/links.ts:47-50` (the cap is $1 billion) | Per product call P4 | S | QF-13 |
| 25 | After a publish the authorization form keeps the words and the counsel date, so version 2 is recorded as reviewed by counsel | FUN-F09 | `src/components/funding/authorization-text-form.tsx` does not reset after success | Clear the form after a publish, the counsel date at least | S | QF-13 |
| 26 | Signing says "it is tried again within the hour" on the form and "It is not tried again until you send it again" on the request | GETPAID-F05 | `src/components/send-for-signature-form.tsx:154`, `:167`; `src/components/signing-buttons.tsx:45`, `:316`; against `src/lib/signing/state.ts:60` | Both places take the words from the request's state | S | QF-15 |
| 27 | Inside the change window the booked step still offers Reschedule and Cancel, which lead to "can no longer be changed online" | PUBLIC-F01 | `src/components/booking/booking-flow.tsx:664-672`; `src/lib/booking/words.ts:58` | Inside the window, the calendar's message and Call instead of the links | S | QF-17 |
| 28 | A business with manual payment tells the customer "You can see and pay it on the next page", and the invoice has no Pay | PUBLIC-F05 | `src/app/(public)/e/[token]/page.tsx:266`, `:78` | Say "pay" only when the invoice will have a pay link | S | QF-17 |
| 29 | Import CSV maps only exact column names ("First", "Last", "Mobile", "Labels" start as Do not import) | CRM-F12 (QA-1 C20) | `src/app/(app)/clients/[clientId]/contacts/import/page.tsx:65-66` (`guess` compares names only) | A synonym list per field | S | QF-16 |
| 30 | A voicemail that cannot play opens a bare page that says "Connect Twilio again" | CRM-F09 | `src/app/(app)/clients/[clientId]/calls/[callId]/voicemail/route.ts:40-41` | Say it on the timeline in the app's words with a link to Connections; no vendor name | S | QF-12 |
| 31 | "Wait for approval" leaves the only draft unticked, and the publish error does not say where to fix it | AUT-F07 | `src/components/step-card.tsx:1357-1364`; `src/lib/automation/publish-check.ts:172` | Tick the only draft written before the approval by default; the error names the step and the box | S | QF-18 |
| 32 | "The lender's answer" always starts on "Acknowledged", and saving the current status again is refused | FUN-F06 | `src/components/funding/submissions-panel.tsx:164` | Start on the current status | S | QF-13 |
| 33 | The staff form shows "Invalid input: expected number, received NaN" | FUN-F03 | `src/lib/funding/intake.ts:89` (`z.coerce.number()` with no type message; the public application shares it) | "Choose No, Yes 1, or 2 or more" | S | QF-13 |
| 34 | The audit log prints "deleted_at: 2026-11-12T12:41:20…" and "Another change" | AGY-F05 | `src/app/(app)/agency/audit/page.tsx:159`; `src/lib/audit/labels.ts:188` | A label per field, dates in the app's words, labels for the missing codes | M | QF-19 |
| 35 | After a public booking the contact's activity has no "Booked" line, only "has not chosen a time yet" | PUBLIC-F02 | `booking_page_book` (`supabase/migrations/20261102011643_appointment_series.sql:1186`) writes no line; the started line is `20261024223817_booking_page.sql:380` | A system line in `booking_page_book`; the started line in the past tense | S (SQL) | QF-17 |
| 36 | Win-back counts a "Call list" that nothing opens | AUT-F08 | `src/app/(app)/clients/[clientId]/win-back/page.tsx:43`, `:95` | Link it to the contacts filtered to that audience | S | QF-9 |
| 37 | Escape in the workflow rename box saves the typed name | AUT-F09 | `src/components/workflow-builder.tsx:754` (was :753) | Escape puts the old name back | S | QF-9 |
| 38 | Every saved contract is named contract-N.pdf, numbered per contact | GETPAID-F04 | `supabase/migrations/20261111061600_funding_qf2_lender_files.sql:53`; `src/lib/signing/upload.ts:21` | Label saved contracts by title or template plus date | S | QF-15 |
| 39 | Staff fill the whole Send to many form, then read that only owners and admins send | GETPAID-F06 | `src/components/bulk-send-form.tsx:320-325` | Staff see that sentence and a link to Send for signature | S | QF-15 |
| 40 | Funding HQ reads "1 in review, 1 in review"; the route circle overflows at four digits | FUN-F10, carry C495 | `src/components/funding/hq/words.ts:138-139` | "2 in review", or each pipeline named; the circle fits four digits | S | QF-13 |
| 41 | Writing voice with two samples says "Each sample needs at least 20 characters" | AGY-F07 | `src/lib/actions/review.ts:161` (the empty third box fails first) | Drop empty samples before the check | S | QF-19 |

### Ugly

| # | Problem | Findings | Root cause | Fix | Size | Round |
|---|---|---|---|---|---|---|
| 42 | Settings → Tags lists stored keys ("new_lead"); a tag typed on a contact is rewritten ("Qa3 crm VIP"), so one list holds both forms | AGY-F08, CRM-F14, carry C494 | `src/components/tags-editor.tsx:79` prints the key; `src/lib/contacts/tags.ts:9` (`tagKey`) shown through `humanize` (`src/lib/format.ts:23`). C494: the GHL import and the other tag writers | Keep each tag's words as typed beside its key and show the words everywhere; every writer goes through the same function | M | QF-19 |
| 43 | Custom dates and the vault's Saved column show "2026-10-05" beside "Mar 14, 1980" | CRM-F13 (QA-1 C26), FUN-F21 | `src/lib/contacts/phone.ts:48-55` (`formatCustomValue` has no date case); `src/components/funding/vault-panel.tsx:115` | The app's date words | S | QF-20 |
| 44 | Templates and Subscriptions scroll sideways at 390 and cut Status and Archive | GETPAID-F07, GETPAID-F08 | `src/app/(app)/clients/[clientId]/documents/templates/page.tsx:46-47` (`min-w-[32rem]`); `invoices/page.tsx:231-232` | The phone list layout the invoices table already has | S | QF-15 |

### Polish

| # | Problem | Findings | Where | Fix | Round |
|---|---|---|---|---|---|
| 45 | Vendor names and codes in Automate words: "(Stripe)", "Google review", "(ai_ and the label)", a template named "A2P status…" | AUT-F15 | `src/lib/automation/step-picker.ts:52`; `trigger-picker.ts:59`; `src/components/step-card.tsx:120` | Per product call P5 | QF-18 |
| 46 | Time zones as ids ("America/Denver"), 400 of them from "Africa/Abidjan" | CRM-F15, AGY-F09, AUT-F17 | `src/components/contact-forms.tsx:234-238`; `locations-editor.tsx:57-61`; `calendars/schedules.tsx:179`; `calendars/preferences.tsx:44`; Automate's test run, Steps view and Wait hint | One zone select from `zoneChoices` in the four forms (QF-20); `zoneWords` in Automate's words (QF-18) | QF-20, QF-18 |
| 47 | Phones shown raw ("+13125558853") or broken across lines ("(312) 555-" / "0100") | PUBLIC-F09, AGY-F18 | `src/components/phone-number-settings.tsx:49`; `src/app/(public)/e/[token]/page.tsx:62`, `i/[token]/page.tsx:46` | The app's phone format; nowrap and `tel:` links | QF-20 |
| 48 | A removed member signs in to an empty HQ with menus; an unknown deal answers 200; a deleted client keeps its menu; an unmatched path gets the bare root not-found | AGY-F16, AGY-F17, carry C492 | the deal page (no `notFound()` for an unknown id); HQ for a member with no agency; C492's two | "You are not on a team" page; `notFound()`; C492's two fixes | QF-21 |
| 49 | Publish asks "Publish version 1?" before checking the steps | AUT-F11 | the publish dialog in `workflow-builder.tsx`; `publishWorkflow` (`src/lib/actions/workflows.ts:281`) | Check first, then ask | QF-9 |
| 50 | "Move 1 running contact to this version" names no version | AUT-F12 | `workflow-builder.tsx:1327` | "…to version 2 (live)" | QF-9 |
| 51 | The win-back copy has the template's name, so lists show two | AUT-F16 | `src/lib/actions/winback.ts` | Name the copy after its audience | QF-9 |
| 52 | Add contacts names a trigger that is already there; the preview warns about channels the workflow does not use | AUT-F13 | `src/components/bulk-add.tsx:97` | Say only what is missing | QF-18 |
| 53 | "is on or before" reads back "is at most" for a date field | AUT-F14 | `src/lib/automation/conditions.ts:506-516` | Pass the field's date type | QF-18 |
| 54 | "Save and finish later" notice stays on steps 3 to 5 | PUBLIC-F07 | `application-steps.tsx:125` | `setNotice(null)` in `go` | QF-6 |
| 55 | The Authorize.net failure page has no phone, no way back and a plain system look | PUBLIC-F06 | `src/app/(public)/pay/[token]/route.ts:178` | The business's Call button, a Back link, the public pages' look | QF-17 |
| 56 | "We still need" heads items that read "We received it" | PUBLIC-F08 | `src/lib/funding/portal.ts:173` | Split out the received items | QF-17 |
| 57 | Booking tap targets of 40, 36 and 24 px at 390 | PUBLIC-F10 | the booking grid | 44 px below 640 px | QF-17 |
| 58 | "Ask for paper instead" ends the signing link in one tap | PUBLIC-F11 | `src/app/(public)/s/[token]/page.tsx:189-195` | A confirm step, as Close my file has | QF-17 |
| 59 | A Stripe outage blocks every proposal re-send, even with no payment link | GETPAID-F09 | `src/lib/actions/proposals.ts:108-113` | Call `payLinkOf` first; skip Stripe with no link | QF-12 |
| 60 | A blank tool row says "Enter what they pay for ." | GETPAID-F10 | `src/lib/proposals/figures.ts:221` | "Tool 3: choose a tool or remove it." | QF-22 |
| 61 | "Uploaded. The pages are loading." stays after the pages load | GETPAID-F11 | `src/components/signing-field-editor.tsx:239` (was :238) | Update it when the pages arrive | QF-22 |
| 62 | Archive removes the row with its status; focus falls to the page | GETPAID-F12 | `src/components/signing-buttons.tsx:253-256` | A page-level live region; focus to the list | QF-22 |
| 63 | The demo agency can never send a proposal (no booking link or reply email) | GETPAID-F13 | `scripts/demo-data.ts` | Seed `example.test` values | QF-22 |
| 64 | "Choose who the invoice is for." stays while results show | GETPAID-F14 | `src/components/new-invoice-button.tsx:25` (was :94) | Clear it when the search changes | QF-22 |
| 65 | Field editor pages draw full width; page 2 sits about 2,150 px below the field kinds | GETPAID-F15 | `signing-field-editor.tsx:524-528` (was :515-519); `pdf-pages.tsx:91-120` | Sticky field kinds, or a capped page width | QF-22 |
| 66 | An invoice line's first box has no label on phones | GETPAID-F16 | `invoice-editor.tsx:276-300` | Show "What it is" on phones | QF-22 |
| 67 | In the demo the one-time link says "Sent" | CRM-F16 | `book-dialog.tsx:430` | "Demo: not sent…" | QF-22 |
| 68 | The staff form talks to the applicant ("Enter your first name"); required custom fields say only "Required" | FUN-F12 | `src/lib/funding/intake.ts:61`; `link-copy.ts:262`; `src/lib/fields/validate.ts:89` | Staff words; "Enter <field>" | QF-13 |
| 69 | "An ITIN starts with 9: choose ITIN", where no ITIN can be chosen | FUN-F13 | `src/lib/actions/vault.ts:119` | Say it is an ITIN, which the profile does not hold | QF-23 |
| 70 | Screen readers hear "Needs you5" | FUN-F14 | `src/components/attention-list.tsx:48-49` | A hidden separator before the count | QF-23 |
| 71 | "Ask QA3 for qA3: …" lowercases the first letter of a title | FUN-F17 | `src/components/funding/deal/band.ts:184` | Keep the title as typed | QF-23 |
| 72 | A second Florida registration answers only "That already exists." | FUN-F18 | `src/lib/actions/common.ts:392` | Name what exists and say "Edit it instead" | QF-23 |
| 73 | Switching "Commission is" keeps the other field's error | FUN-F19 | the commission form | Clear the error on change | QF-23 |
| 74 | Partner Save details and Save person say nothing | FUN-F20 | the partner forms | A status line, as the page's other forms | QF-23 |
| 75 | Find anything never says "Nothing matches" | AGY-F06 | `src/lib/palette.ts:97-108` | Count matches only | QF-21 |
| 76 | Every Settings h1 is "Settings"; six pages open on another heading | AGY-F10 | the six Settings pages | Each page's heading is its menu name | QF-21 |
| 77 | "Clear the search" drops focus to the page | AGY-F11 | `src/components/pack-list.tsx:68` | Focus back to the search box | QF-21 |
| 78 | The calendar wizard's Next passes with no name | AGY-F12 | the calendar wizard | Check the step's fields on Next | QF-21 |
| 79 | "By text" alert boxes stay on and saveable where texts cannot go | AGY-F13 | My appointment alerts | Dim them with the reason | QF-21 |
| 80 | Links in messages refuses `example.test/book` | AGY-F14 | the links action | Add `https://` to a bare domain | QF-21 |
| 81 | The licence number pattern is invalid, so the browser ignores it and logs an error | AGY-F15 | `src/components/prospecting/check-these.tsx:85` | `pattern="[A-Za-z0-9\-]+"` | QF-21 |
| 82 | An HVAC client's Plan lists "Lender matching, submissions and commissions: no monthly price set" | AGY-F19 | the Plan page's add-on list | Per product call P6 | QF-21 |
| 83 | Med spa shows no Use button and no reason | AGY-F20 | `pack-list.tsx:188-194` | "Not offered yet" with the reason | QF-21 |

## 4. Product calls for Renan

Each changes what the product does or says beyond the bug. The round named waits for the answer; the rest of that round goes ahead.

**Answered 2026-11-12 (EN801): Renan approved all six as recommended.**

1. **Delete a deal (row 19, QF-16).** Add "Delete deal" to a deal's ⋮ menu, asking first, with deals that have submissions, offers or money
   refused by the existing guard (CR034, "Move it to a closed stage instead")? Recommended: yes.
2. **Lost reason (row 17, QF-16).** Ask for the lost reason when a deal moves to Lost, and take the "Lost reason" box off New deal?
   Recommended: yes (QA-1 C9).
3. **CSV rows whose phone belongs to someone else (row 11, QF-16).** When a row's email is new but its phone is on another contact: make a
   new contact, or update the one on file and name it in the report? Recommended: make a new contact.
4. **A fee larger than the amount asked (row 24, QF-13).** When the fee typed on the document link is more than the amount the client
   asked for: ask "Is that right?" before making the link, or refuse it? Recommended: ask.
5. **Vendor names in workflow words (row 45, QF-18).** Steps and templates say "A new Google review" and "Charge the saved card again
   (Stripe)". The rule says no vendor names; the public pages name Google and Stripe only where the person connects or pays through
   them. Drop the names ("A new review comes in", "Charge the saved card again")? Recommended: yes.
6. **Add-ons from other packs (row 82, QF-21).** Should a client's Plan page list only add-ons that fit its pack and have a price?
   Recommended: yes.

Already with Renan, not new: rebuilding the signing writer on TipTap (closes C505, C507, C508, C509 and C504's writer part); Release 9's
staging database push. The state rules and registrations pages stay by his choice (EN640, EN792) and were not judged.

## 5. What could not be tested (the test-account list)

| Service | Items not tested to their outcome | What a real test needs |
|---|---|---|
| Stripe | PUB-010 deposit pay, PUB-033 Paid, PAY-020 payment link, PAY-021 subscription cancel, PAY-033 version 2 re-send, CRM-086 deposit link, SET-023 Connect, SET-033 invite link, JOB-PAY-1 webhooks | Test-mode secret key and Connect client id, a test connected account, webhook secrets for both endpoints, test cards |
| Authorize.net | PUB-034, SET-024, JOB-PAY-2 | A sandbox merchant account, its API login, transaction and signature keys, a public webhook URL, sandbox cards |
| Twilio | Live text and call halves of CRM-013, 058, 067; CRM-022 voicemail; CRM-069 incoming call; CRM-072 browser call; JOB-CRM-1 signed webhooks and delivery; JOB-CRM-2 recordings and transcripts; SET-014 text me a code; SET-026, 027 texting registration, 039; JOB-SET-3 | A test sub-account with a paid number, a TwiML app and API key, two real test phones, a registered campaign or a verified toll-free number |
| Resend (client email) | SET-029; live CRM-058 email; JOB-CRM-6 inbound; PAY-041, 042, 044 signing emails; FUN-024, 025, 029, 031, 039, 040; FUN-036 payout (needs the agreement signed by email); PUB-057; JOB-FUN-2 reminders | An account with a test domain whose DNS we control, and an inbox to read |
| Google | SET-012 busy times, 015, 020, 022, 050 mailbox; CRM-101 review reply; JOB-CRM-4 Calendar writes; JOB-CRM-7 review fetch; PUB-031 connect invite; AGY-060 Places, AGY-061 audit data; AGY-089 outreach replies; the speed test in JOB-AGY-1 | An OAuth client in testing mode with test users, a Workspace test mailbox, a test calendar, an approved Business Profile project with a verified test listing, a Places key with a daily cap, a PageSpeed key |
| GoHighLevel | SET-028, 065, 066; JOB-SET-1 | A sandbox sub-account with a private integration token and a test number |
| Calendly | SET-025; JOB-SET-2 | A plan with webhooks, a token, one event type, a public webhook URL |
| DNS | SET-049; SET-050 (with Google) | A test domain whose records we can set and clear |
| The AI model | CRM-057, 064 (also hidden in a demo agency); JOB-CRM-3; AUT-031's AI step; FUN-044 and JOB-FUN-1 statement reader; AGY-085, 086, 090 outreach drafts | A test key with a monthly cap (C491: a workspace-scoped key on staging), sample bank statements with known figures, the statement worker address in Vault on the test stack, a non-demo agency with the AI add-on |
| The engine tick | JOB-AUT-1; JOB-AUT-3 outbound webhooks (also an outside https address); CRM-062, 063 scheduled sends; the run ends and batches of AUT-031, 040, 060, 061 and JOB-AUT-4; JOB-PAY-3 send; JOB-PAY-4 later batches, reminders, expiry; JOB-CRM-3, 4, 5, 7; JOB-AGY-3 results email | No account: the tick must reach the app on the test stack; then the services above |
| Website readers and open data | JOB-AGY-1 site reader; AGY-080 preview; JOB-AGY-2 imports | A test website we control; outbound network to the open map data and licence files |

**Not tested for other reasons:**
- PAY-049 to 053 (the writer) waited on QF-5, which has merged: run them by hand next, in three browsers.
- Tool limits:
  - Playwright's WebKit on Windows never starts an HTML5 drag (CRM-031, AUT-006, PAY-054).
  - The date of birth could not be typed under touch at 390 (PUB-022).
  - WebKit copied nothing out of the message editor (AUT-026).
  - Check these on a real iPhone and in Safari.
- JOB-FUN-3 runs daily at 04:23 UTC and has no control.
- Missing test data, not services: PUB-027's disclosure button (no disclosure attached); PUB-056 amounts (no commission rule).

## 6. Fix plan

**Every round:**
- Tests first, failing before the fix.
- A fresh review, then the merge gate on lane 1.
- A round with a migration puts a database push into the next release, which asks Renan (QF-6, QF-16, QF-17, and QF-19 if tag
  words need a column).
- Shared causes are fixed once in the shared code (rows 3, 4, 5, 13, 46), never page by page.
- Every new e2e drives the page with the mouse and `page.keyboard` only: no `fill`, no values or HTML set by script, no action called
  directly. The browser's Back is Alt+Left.
- After QF-7 lands, every editor e2e is a `*.editor.spec.ts` and runs in Chromium, Firefox and WebKit.
- Every later merge gate runs `npm run test:e2e:editors` beside `test:e2e:writer`.

**Rounds.** Even numbers run in lane 1, odd numbers in lane 2. The two rounds of a wave touch no common file and can run side by side;
a wave starts when the wave before it has merged.

| Wave | Round (lane) | Fixes (rows) | Size |
|---|---|---|---|
| 1 | QF-6 (1): Enter never sends; lender names; application Back | 1, 2, 8, 54 | M (SQL) |
| 1 | QF-7 (2): three browsers for the editor specs | test only, see below | M |
| 2 | QF-8 (1): typed dates | 3 | M |
| 2 | QF-9 (2): workflow tabs and win-back | 7, 9, 36, 37, 49, 50, 51 | M |
| 3 | QF-10 (1): duplicate contacts, the Book dialog's new contact, phone deals | 4, 6, 16 | M |
| 3 | QF-11 (2): one money parser | 5 (FUN-F15 and F16 in QF-13) | M |
| 4 | QF-12 (1): connector answers, phones typed, voicemail words | 13, 14, 30, 59 | M |
| 4 | QF-13 (2): funding flow and words | 12, 24 (P4), 25, 32, 33, 40, 68, and row 5's FUN-F15, FUN-F16 | M |
| 5 | QF-14 (1): people's names | 10 | M |
| 5 | QF-15 (2): Get paid lists and words | 15, 26, 38, 39, 44 | M |
| 6 | QF-16 (1): contacts, deals and import | 11 (P3), 17 (P2), 18, 19 (P1), 29 | M (SQL) |
| 6 | QF-17 (2): public pages | 27, 28, 35, 55, 56, 57, 58 | M (SQL) |
| 7 | QF-18 (1): Automate words | 21, 22, 23, 31, 45 (P5), 52, 53, row 46's Automate words | M |
| 7 | QF-19 (2): Agency and Settings | 20, 34, 41, 42 | M |
| 8 | QF-20 (1): polish: zones, dates and phones shown | 43, 46, 47 | M |
| 8 | QF-21 (2): polish: Agency and Settings | 48, 75 to 83 (82 is P6) | M |
| 9 | QF-22 (1): polish: Get paid and CRM | 60 to 67 | M |
| 9 | QF-23 (2): polish: Funding | 69 to 74 | S |

**Files that set the order:**
- QF-8 and QF-10 both touch `book-dialog.tsx`, so QF-10 follows QF-8 in lane 1.
- QF-11 touches `invoice-editor.tsx` (QF-6), `common.ts`, `step-card.tsx`, `calendars.ts` and `validate.ts` (QF-8), so it starts after
  wave 2.
- QF-9 must leave `step-card.tsx` and `publish-check.ts` alone; AUT-F11's order of checks lives in `workflow-builder.tsx`.
- QF-13 and QF-16 both touch the deal page, in different waves. QF-14 may touch the deal page's owner select; QF-15 does not touch it.
- QF-18 and QF-20 split row 46 so that `step-card.tsx` stays in lane 1.

**The Broken e2e**, each grown from a phase B script and run in three browsers:

| Row | Grows from | What it types and checks |
|---|---|---|
| 1 | `scripts/getpaid/qa3-getpaid-invoices.spec.ts` (PAY-004, 009) | Type a price, press Enter: the dialog stays open, no send, no message recorded; the same on an estimate and on ⋮ Change |
| 2 | `scripts/public/qa3-public-funding.spec.ts` (PUB-027) | Staff record the sharing revocation (the FUN-061 path); the client's offer card reads "A lender" and the page holds no lender name |
| 3 | `scripts/automate/qa3-automate-builder.spec.ts` (AUT-027); `scripts/getpaid/qa3-getpaid-invoices.spec.ts` (PAY-006); `scripts/crm/qa3-crm-calendar.spec.ts` (CRM-083, 084) | Type 12 24 2026 10 30 A: the card says Dec 24, 2026, and a past date is refused at publish. Type 03152027 in First due date: no crash, the preview says Mar 15, 2027. In WebKit type 11152026 in Day: no crash, the day is kept |
| 4 | `scripts/crm/qa3-crm-deals.spec.ts` (CRM-035); `scripts/funding/qa3-funding-deal-a.spec.ts` (FUN-007); `qa3-crm-calendar.spec.ts` (CRM-083) | A phone on file: "Use <name>" picks them and "Add anyway" adds a second; no orphan company after the staff form; the Book dialog asks before booking |
| 5 | `scripts/funding/qa3-funding-deal-b.spec.ts` (FUN-045); `scripts/crm/qa3-crm-deals.spec.ts` (CRM-036); `scripts/agency/qa3-agency-set-d.spec.ts` (SET-064) | "-5" and "48,00" refused for revenue, "-1,250.50" kept for the average daily balance; "4,200.75" and "1,097.50" saved and shown after reload |
| 6 | `qa3-crm-calendar.spec.ts` (CRM-083) | Type "Mary Ann" / "Lee": after reload the contact's first name is "Mary Ann" |
| 7 | `scripts/automate/qa3-automate-runs.spec.ts` (AUT-064) | With no business phone, Start names what is missing and starts nothing; after adding them, Start works |
| 8 | `qa3-public-funding.spec.ts` (PUB-021) | Type step 3, Back, Continue: amount and purpose kept, at 1440 by mouse and at 390 by touch |
| 9 | `qa3-automate-builder.spec.ts` (AUT-022) | Settings, Versions, Run log, Alt+Left: the Versions tab shows |

**QF-7, the test round (no app code):**
- `playwright.editors.config.ts` with Chromium, Firefox and WebKit projects (as `playwright.writer.config.ts`), matching
  `*.editor.spec.ts`, and `npm run test:e2e:editors`.
- A unit check that fails when a `*.editor.spec.ts` calls `fill`, sets a value or HTML through `evaluate`, or dispatches synthetic input.
- The phase B scripts of the EDITOR items that passed, ported as the first editor specs: the composer's "/", "@" and Ctrl+Enter (CRM-059,
  060); the tag picker (CRM-006); the board's keyboard move (CRM-032); the calendar grid keys (CRM-082); the message editor's chips
  (AUT-026); adding a step by keys (AUT-023); the pipeline stage drag (SET-016); the field editor drag (PAY-054); the booking grid keys
  (PUB-001); the signature pad (PUB-038); the sealed uploads (PUB-024, FUN-062).
- In WebKit a drag test uses the keyboard path and says why: Playwright's WebKit on Windows never starts an HTML5 drag.
- Carries:
  - C504: the five Firefox and WebKit signing failures (signing-fields:122 and signing:140 interrupted loads; signing-write:68's
    synthetic clipboard event).
  - C503: pin the clock or zone in `funding_f1_hq` test 47; the stale "5 minutes" comment in `funding-statements.test.ts` goes with it.
  - C506: the prospecting specs restore the platform owner only when beforeAll captured it.

**After the rounds:** QA-3's Broken rows each have a three-browser e2e. Re-run the phase B scripts of the touched areas once on a fresh
production build, then cut Release 10 (Release 9 is ready and waiting on Renan's yes).
