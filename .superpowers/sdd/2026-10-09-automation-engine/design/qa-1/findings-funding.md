# QA-1 phase B, area 1: Funding (2026-11-11)

Saved by the controller from the reviewer's hand-back (the harness refused the reviewer's write).

**Summary.** I drove a funding file end to end on release/r8 (localhost:3300): the public application, steps 2 to 5 on the portal, signing, the broker's desk from documents to Mark funded, the money section, the client's choice, Close my file, a file taken by phone, Funding HQ, lenders and programs.
Every page I opened was axe-clean at 1440 and 390, with no sideways scroll at 390 or 320 and no console errors. The client never saw a commission, and lender names showed only after the client authorized them.
**38 findings: 5 Broken, 17 Confusing, 3 Ugly, 13 Polish.** The worst: a client who skips the identity numbers can never give them afterwards, though staff are offered "Remind". Funding HQ's "Open the deals" opens an empty board. A file closed at New Application is drawn as if it went through Closing. A lender's page lists other lenders' agreements. Mark funded hides a required upload.
The biggest ease cost: an online application that is already signed cannot be packaged until the broker makes a second link, copies it into their own email, and the client signs twice more. The whole broker path from a signed application to funded took about 52 presses plus one email sent by hand.
Method: Playwright scripts `release-1\tests\e2e\qa1b-funding.spec.ts` with `qa1b-funding.config.ts` (untracked). I used my own member and three test applicants, so no demo record was changed. Everything I made was removed at the end: the rows, the 3 links and their tokens, the 4 vault files and the member. Screenshots are in `shots\phase-b\funding\`.

## Clicks per task (as driven, 2026-11-11)

| Task | Who | Presses (fields typed) | Screens | What got in the way |
|---|---|---|---|---|
| Start an application (step 1) | client | 1 (5 fields) | 2 (form, Check your email) | then wait for the email |
| Finish steps 2 to 5 and sign | client | 9: 3 Continue, choose file, Upload, 3 boxes, Sign and send (about 15 fields) | 4 | reopening the link lands on step 4 again while the numbers are skipped |
| Agree to the per-lender application and fee terms | client | 3 (2 boxes, Confirm) | 1 | on a second link the broker had to email by hand (F6) |
| Choose an offer | client | 1 | 1 | no confirm, no undo (F9) |
| Close my file | client | 2 | 1 | the link then says "expired" (F10) |
| Take a file by phone (New deal) | broker | 2 + 16 fields + 3 choices | 2 | client words on a staff form (F30) |
| Send the application to sign | broker | 2 (headline anchor, then the panel's button) | 0 | refused on the demo: "Connect an email account first", no link (F7) |
| Accept a received document | broker | 1 | 0 | |
| Package the file for a lender (first time, online application) | broker | 3 refused, then 9 to request two authorizations on a new link, an email sent by hand, then 3 again = 15 | 0 | F6 |
| Send the package and mark it submitted | broker | 3 ("Send the package", then "Open the package", then Mark submitted) | 0 | nested disclosures; each document download adds a dialog and an authenticator code |
| Record an offer | broker | 2 + 4 to 6 figures + Save, about 8 | 0 | 22 fields, several twice (F14) |
| Publish the offer | broker | 2 | 0 | no preview of the email the client gets |
| Record the lender's answer | broker | 4 | 0 | |
| Move the file to Closing | broker | 3 (Move stage, choose, Move) | 0 | stage not moved by the client's choice (F8) |
| Mark funded | broker | 4 refused, then 5 to upload the confirmation in Documents, then 4 again = 13 | 0 | the required upload is hidden (F5); the amounts are not prefilled |
| **Whole broker side, signed online application to funded** | broker | **about 52 + one email by hand** | 1 page, long scroll | |
| HQ "2 new applications", Open the deals | broker | 1 | 1 | lands on an empty Sales board (F2) |

## Broken

**F1 · Broken · Identity numbers can never be given after the client skips them, but staff are offered "Remind"**
- Page: portal `/d/<token>` after signing; deal page Missing band; phone-taken deals.
- Shots: `phase-b\funding\portal-step4-1440.png`, `portal-signed-1440.png`, `deal-A-signed-1440.png`, `deal-C-390-part2.png`.
- What a user meets: on step 4 the client can press Continue without "Your identity numbers (secure)" and sign. After that the portal's "We still need" lists the statements and the photo ID but never the numbers card. Its `details` request stays `needed` (checked in the database). The deal page says "Your identity numbers (secure) · Asked on Quinn's link · **Remind**", and Remind emails the client to a page with nothing to fill. On a file taken by phone the band says "Not asked yet · given on the online application", and a staff link cannot ask for them (`band.ts:88`).
- Why it matters: lenders ask for the SSN and EIN with every package. The broker has to collect them off-system by phone, which is exactly the leak the secure card exists to prevent. "Remind" sends the client on a dead errand.
- Fix: render `SecureDetails` in the file view's "We still need" while a `details` request is open, not only inside `ApplicationSteps`. Let the Ask dialog and Request documents add a `details` request to a staff link. Hide "Remind" for the numbers until the card is reachable.
- Where: `src/app/(public)/d/[token]/page.tsx:75-96` (the card is rendered only while `applying`); `src/components/funding/deal/band.ts:88`.

**F2 · Broken · Funding HQ "2 new applications → Open the deals" opens an empty board**
- Page: `/clients/6/funding`, Needs you.
- Shot: `phase-b\funding\hq-open-the-deals-1440.png`.
- What a user meets: Open the deals goes to `/clients/6/pipelines`, the first pipeline (Sales), which says "No deals in this pipeline yet. Add one with New deal." The new applications sit in Business funding.
- Why it matters: new applications are the freshest money on the desk. The one button that should show them makes them look lost.
- Fix: link to `${base}/pipelines?pipeline=<business funding id>&phase=apply`, as the route's stops already do (`hq-stop-documents-board-1440.png`).
- Where: `src/lib/funding/hq.ts:436`.

**F3 · Broken · A file closed at New Application is drawn as if it went through Closing**
- Page: any lost deal, for example the deal "Rory Qaoneb" after Close my file.
- Shot: `phase-b\funding\deal-B-closed-1440.png`.
- What a user meets: the stage rail under the header fills every open stage green, New Application through Closing, then red for Changed Mind. Screen readers hear "(done)" on each stage.
- Why it matters: wrong data at a glance. A broker reviewing lost files would read this one as a deal that reached closing and fell through.
- Fix: for a lost deal, fill only the stages before the one it left from (the last `stage_change` activity's from-stage), or none.
- Where: `src/components/stage-rail.tsx:27` ("a closed deal went through every open stage"). The rail is shared with every deal page.

**F4 · Broken · Every lender's page lists all the client's lender agreement files**
- Page: `/clients/6/funding/lenders/1` (Kapitus, "Not applied yet", "No agreement recorded yet") and `/lenders/18` (Example Capital).
- Shots: `funding-lender-1440.png` (phase A), `phase-b\funding\lender-example-capital-1440.png`.
- What a user meets: Kapitus shows "Agreement files: lender-agreement-1.pdf, lender-agreement-2.pdf", which are Example Capital's signed agreements. Every lender shows the same two files.
- Why it matters: wrong data on a legal record. A broker could believe an agreement with Kapitus exists, or attach Kapitus's terms to the wrong file.
- Fix: tie each agreement file to its lender (a `lender_id` on the vault row, or the agreement's file id) and filter by it.
- Where: `src/app/(app)/clients/[clientId]/funding/lenders/[lenderId]/page.tsx:56-60` (selects every `lender_agreement` of the client).

**F5 · Broken · Mark funded refuses with a requirement it never showed, and the upload lives elsewhere**
- Page: deal page, Funded phase, Mark funded panel.
- Shots: `phase-b\funding\deal-A-mark-funded-form-1440.png`, `deal-A-funded-money-1440.png`.
- What a user meets: the form shows Lender, Funded on, Funded amount and Net disbursed. Pressing "Mark this deal funded" answers "Save the lender's funding confirmation in the vault first." There is no upload in the panel and no link. The broker has to find Documents, then Upload a document, then type "Funding confirmation", then come back. The amounts are not prefilled from the offer the client chose ($50,000 / $48,500), so they are typed again.
- Why it matters: this is the moment the money lands. A dead end here means 13 presses instead of 4, and a typo risk on the figures the commission is computed from.
- Fix: put the funding confirmation upload in the Mark funded panel (spec §17.1 item 6: "the funding confirmation upload, Mark funded") and say it up front. Prefill the amounts from the chosen offer.
- Where: `src/lib/funding/money.ts:74` (the hint), `src/lib/actions/common.ts:54` (CR025).

## Confusing

**F6 · Confusing · A signed online application cannot be packaged: a second link, an email by hand, two more signatures**
- Page: deal page, Lenders, then Package for Example Capital (Demo); Documents, then Request documents.
- Shots: `phase-b\funding\deal-A-packaged-1440.png` (refused), `deal-A-request-form-ticked-1440.png`, `deal-A-link-made-1440.png`, `portal-link2-authorize-390.png`.
- What a user meets: after the client signed the application with sharing and a credit check, "Make the package" says "Not ready to package yet. Get the client's application authorization for Example Capital (Demo), Term loan. Get the client's acceptance of the fee terms." The fix is in another phase: Request documents, tick Application authorization and Fee terms, pick the lender from 20 checkboxes, pick the product, type the fee, then Make the link. That makes a **second** link, "shown only once", and nothing is emailed: "Copy it from the box above". The client then agrees again on that new link.
- Why it matters: it contradicts the application's own promise ("We chase the paperwork"). It costs the broker 15 presses plus an email written by hand for every first lender, and it asks the client to sign three times.
- Fix: let step 5 (or the first package) ask for the per-lender application authorization and the fee terms on the client's existing link through the Send dialog (spec §13.1 one link per deal, §15.2). Offer "Ask Quinn for these" from the refusal itself.
- Where: `src/lib/funding/submissions.ts:61` (Make the package); `src/components/funding/link-panel.tsx` (Request documents, Make the link).

**F7 · Confusing · The first action on a new file fails on the demo with no way forward**
- Page: deal page, "Send the application" (headline), which opens the panel "Send the application to sign".
- Shot: `phase-b\funding\deal-C-send-to-sign-1440.png`.
- What a user meets: "Connect an email account first", with no link to Settings and Connections. On the same page, "Ask Sam for these 5 items" opens a full Send dialog and accepts Send (it falls back to a task). Two sends behave differently.
- Why it matters: this is the demo Renan shows. The headline's only button is a dead end, and the broker cannot tell why one send works and the other does not.
- Fix: link the message to Connections. On a demo agency, show the dialog and answer "Demo: not sent", as the conversations composer does.

**F8 · Confusing · The stage does not follow the file, so the header, the headline and HQ disagree**
- Page: deal page header and Funding HQ route.
- Shots: `phase-b\funding\deal-A-signed-1440.png`, `deal-A-after-choice-1440.png`, `deal-C-390-part1.png`.
- What a user meets: after the client signs and uploads, the stage stays New Application. The header offers "Move to Pre-qualified", the route says Documents, and HQ counts the file under Apply. After the client chooses an offer, the headline says "Move the file to Closing next" while the header button says "Move to Decisions In". At 390 the two header buttons sit above the headline's primary action.
- Why it matters: the broker sees two "next steps" that disagree, and moves stages by hand to keep HQ's numbers true (3 presses per move).
- Fix: move the stage when the records prove a phase (signed: Docs Needed; all accepted: Docs Complete; the client chose: Offer Accepted), or make the header's move button follow `dealPhase`.

**F9 · Confusing · After choosing an offer, the client's page steps backwards**
- Page: portal at Offers.
- Shots: `phase-b\funding\portal-offer-link2-390.png`, then `portal-chosen-390.png`.
- What a user meets: "One offer is ready for QA Test Plumbing LLC" becomes "Lenders are reviewing your file" after one tap on "I choose this offer". The stop reads "Lenders are reviewing". The tap has no confirm and no undo.
- Why it matters: the client just made the biggest choice of the file and is told the lenders are still reviewing. A mis-tap on a phone cannot be taken back.
- Fix: treat a chosen offer as "Funded (closing)" in `clientPhase`, titled "You chose Example Capital (Demo). The lender's final checks are next." Add a one-line confirm, or a "Change my choice" until staff record the lender's answer.
- Where: `src/lib/funding/link-copy.ts:177`, `:194`; `src/lib/funding/phases.ts` (clientPhase).

**F10 · Confusing · A closed file's link says "expired" and offers a new link that never comes**
- Page: `/d/<token>` after Close my file.
- Shots: `phase-b\funding\portal-closed-390.png`, `portal-after-close-390.png`.
- What a user meets: right after closing, the page says "Your file is closed… You can apply again any time." but gives no link to apply. Opening the link again shows "This link has expired." with **Email me a new link**, which sends nothing for a closed deal (spec §13.1).
- Why it matters: the client is told two different things and pressed into a button that does nothing.
- Fix: a closed link shows the closed page, with "Start a new application" linking to `/apply/<slug>`.
- Where: `src/lib/funding/link-copy.ts:38`, `:162`.

**F11 · Confusing · Two links to one file tell the client two different stories**
- Page: portal, link 1 (the application) and link 2 (made by Request documents).
- Shots: `phase-b\funding\portal-offer-link1-1440.png`, `portal-offer-link2-1440.png`, `portal-link2-authorize-390.png`.
- What a user meets: link 1 shows "Documents in · 1 document to go" with "We still need: a photo ID". Link 2 shows "We are reviewing them" and no request. "What you signed" lists different permissions on each: sharing and credit check on one, application authorization and fee terms on the other.
- Why it matters: the client cannot tell which email to trust or what is still owed.
- Fix: one link per deal (spec §13.1). Request documents adds to the open link. Build "What you signed" and "We still need" from the deal, not the link.

**F12 · Confusing · The Review phase shows the business-credit readiness checklist, and typing a number means leaving it**
- Page: deal page, Review.
- Shot: `phase-b\funding\deal-A-review-open-1440.png`.
- What a user meets: under "The statements" sits "Trifecta readiness checklist… 0 verified tradelines, 2 needed… Enter a PAYDEX, Intelliscore Plus or Equifax business score… D-U-N-S number". That is the business-credit product, which is on hold. A number is typed "in Edit deal", a menu away.
- Why it matters: a funding processor is shown homework for another product, and the hand-typed path for the six numbers is hidden.
- Fix: hide the readiness checklist on the funding pipelines, and put "Type the numbers" inline in Review.
- Where: `src/components/funding/deal/funding-deal-view.tsx:401`.

**F13 · Confusing · The Missing band's counts disagree with its button and include items that are not missing**
- Page: deal page, Missing band.
- Shots: `phase-b\funding\deal-A-signed-1440.png`, `deal-A-closing-1440.png`.
- What a user meets: "Missing · 6 items, all for the application" next to "Ask Quinn for these 3 items". A statement already received ("accept it in Documents") counts as missing. At Closing and after funding the band still says "Missing · 5 items, all for the application", including articles and an EIN letter nobody needs any more.
- Fix: count only what is not received, name the split ("3 to ask, 2 asked"), and stop showing application items once a lender has accepted.

**F14 · Confusing · The offer form and Publish still carry the removed state-rule disclosure gate, and ask some figures twice**
- Page: deal page, Offers, then Record an offer and Publish to the client.
- Shots: `phase-b\funding\deal-A-offer-form-1440.png`, `deal-A-publish-form-1440.png`.
- What a user meets: "Basis amount for the state rule"; "Why no disclosure is needed: The lender is a bank, which the state rule exempts / Over the state rule's amount / No state rule covers this product"; and "If you have it, attach it: the client opens it before choosing" (it no longer waits). The form has 22 fields, several asked twice: Term in months and Term as the lender states it; Factor rate and Rate or factor as stated; APR and APR as the lender gives it; Holdback and Holdback as stated; Lender fees and Fees as stated.
- Why it matters: Renan dropped state rules and the gate on 2026-11-07 (spec §5: the reasons "go with it"). Twin fields make the broker guess which one the client sees.
- Fix: remove the basis and reasons, reword the hint, and keep one field per figure.
- Where: `src/lib/funding/offers.ts:189-194`, `:235`, `:238`, `:245`.

**F15 · Confusing · The client's offer card is mostly "not stated"**
- Page: portal, Your offers, at 390.
- Shot: `phase-b\funding\portal-offer-link2-390.png`.
- What a user meets: nine rows reading "not stated" (Term, Payment amount, Payment frequency, Holdback, Fees, Paying early, Personal guarantee, Collateral, Offer expires on) around the two real figures. "Total repayment or purchased amount" is the label even on a term loan.
- Why it matters: the card meant to make offers easy to compare looks empty and unfinished, and that is where the client decides.
- Fix: as the deal page does (spec §17.1), one line: "Not stated by the lender: term, payment, fees, …". Label the total by product ("Total you pay back").

**F16 · Confusing · The client's specialist has no name, and staff pick owners by email**
- Page: portal header card; deal page Owner; HQ Processor.
- Shots: `phase-b\funding\portal-signed-1440.png`, `hq-1440.png`.
- What a user meets: an online application's deal has no owner, so the client sees "Your funding specialist" with only the office phone and email. The Owner select and the HQ processor filter list `demo-owner@trifecta.test` and member emails instead of names. The header says "Quinn Qaoneb, owner", the business owner, beside an "Owner" field that means the processor.
- Fix: give online applications a default owner (a setting on the broker profile), show member names, and call the deal field "Processor".

**F17 · Confusing · The lender scorecard shows "100% approved" next to "No decisions yet"**
- Page: Funding HQ, Lender scorecard (Sample Funding (Demo)).
- Shot: `funding-funding-hq-1440.png` (phase A).
- What a user meets: an approval rate of 100% (1 of 1) beside days to decision "No decisions yet". Approval counts offers, while days to decision counts only `decided_at`.
- Fix: measure days to the lender's first answer, the earlier of `offer_at` and `decided_at`.
- Where: `src/components/funding/hq/words.ts:293` and its SQL.

**F18 · Confusing · The funding client's Home shows an empty Sales pipeline and different totals from Funding HQ**
- Page: `/clients/6`.
- Shot: `funding-home-1440.png` (phase A).
- What a user meets: the pipeline card is "Sales · 0 deals · $0.00" with eight empty stages. The top card says "$520,000.00 · 19 open deals" while Funding HQ says "16 files … $560,000 asked". Nothing on Home points to Funding HQ, the broker's real desk.
- Fix: for a funding pack, Home's pipeline card shows Business funding and links to Funding HQ (or the client opens on Funding HQ), and both read the same totals.

**F19 · Confusing · The public application: an error note points the wrong way, and there is no privacy link**
- Page: `/apply/trifecta-funding-demo`.
- Shots: `phase-b\funding\apply-step1-bad-email-390.png`, `public-apply-1440.png` (phase A).
- What a user meets: "Check the answers marked below." sits under every field, and the marked field is above it. A server-side error writes that same sentence as the field's own message. The page collects a name, email and phone with no privacy policy link, though the portal footer has one.
- Fix: "Check the answers marked above" (or put the summary at the top and focus it), keep each field's own message, and add the privacy link to the footer.
- Where: `src/lib/funding/link-copy.ts:244`; `src/components/funding/apply/step-one.tsx:39`, `:66`.

**F20 · Confusing · The demo's consent words promise named lenders that are not there**
- Page: portal step 5 and What you signed.
- Shot: `phase-b\funding\portal-step5-or-block-1440.png`.
- What a user meets: "Sharing your file with lenders (demo text): I agree that my application and bank statements may be shared with the lenders named here." No lender is named, only kinds, including "Lending marketplaces (they pass your file to many lenders)". The credit check text says the same. Every title reads "(demo text)" to the client.
- Why it matters: this is what prospects see in the demo, and it reads as a consent to something the page does not show.
- Fix: demo texts that match the scope ("the kinds of lender listed here"), without "(demo text)" in the client-facing title (keep the marker in Settings).
- Where: `scripts/demo-data.ts:847-851`.

**F21 · Confusing · Four signing controls on one screen, and "Send the application" takes two presses**
- Page: deal page, Apply.
- Shots: `phase-b\funding\deal-A-signed-1440.png`, `deal-C-send-to-sign-1440.png`.
- What a user meets: the headline's "Send the application" (an anchor) opens a panel with a second "Send the application to sign" button. Apply also has the link "Send the application to sign" and, just below it, "Documents for signature… Send for signature", which signs other documents.
- Fix: the headline button opens the Send dialog itself. Move "Send for signature" under More.

**F22 · Confusing · Broker words the broker would not know**
- Pages: Lenders, Programs, Add a lender, Request documents.
- Shots: `funding-lenders-1440.png`, `funding-programs-1440.png` (phase A), `phase-b\funding\lender-add-form-1440.png`, `deal-A-request-form-1440.png`.
- What a user meets: "Load the programs from the research" and "Products (from the research)": which research? "Tag a contact lender_contact to choose them here" (an internal tag key). "This stage lists no documents to collect" in Request documents, while the Missing band above lists 5. The same 17 programs appear both as "Not applied" lenders and on Programs.
- Fix: "Add the lender directory", "Tag a contact as Lender contact", "Pick what to ask for" (prefilled from the Missing band). Show the programs in one place.
- Where: `src/components/funding/lender-form.tsx:172`, `src/components/funding/link-panel.tsx:279`.

## Ugly

**F23 · Ugly · At 390 the deal header crowds out the next step, and phone buttons are under 44 px**
- Shot: `phase-b\funding\deal-C-390-part1.png`.
- What a user meets: two full-width secondary buttons ("Move to Pre-qualified", "Email a status update") come before the headline and its primary "Send the application". Call is 32 px tall and ⋮ is 36 px; spec §17.1 asks for at least 44 px, "the header's and the phone buttons included".
- Fix: put the headline first on phones, fold the header actions into ⋮, and make Call 44 px.

**F24 · Ugly · The portal's upload uses the browser's own file input**
- Shot: `phase-b\funding\portal-signed-1440.png`.
- What a user meets: "Choose a file" over the native "Choose File · No file chosen", beside the app's styled Upload button. The received card is stretched to the height of its neighbour, with empty space below.
- Fix: one styled "Choose a file" button showing the chosen name, and cards at their own height.

**F25 · Ugly · Money and dates in two styles**
- Shots: `phase-b\funding\deal-A-package-open-1440.png`, `lender-example-capital-1440.png`, `portal-link2-authorize-390.png`, `hq-stop-documents-board-1440.png`.
- What a user meets: "$50,000.00" and "$40,000.00" in the package, lender criteria, the client's figures to confirm, Home and the board, but "$50,000" on the deal page and HQ. "Business started on 2019-03-01" in the package. Spec §17.1 asks for one style: cents only when there are some, "Nov 7, 2026".
- Fix: use the funding money and date formatters everywhere.

## Polish

**F26 · Polish · "not stated" is used for things that have not happened yet**
- Shot: `phase-b\funding\deal-A-funded-money-1440.png`.
- What a user meets: on our own records, "Invoice reference / Invoiced on / Paid / Received / Variance / Clawed back: not stated". It reads as if the lender failed to state something. A lender agreement shows 14 "not stated" rows.
- Fix: "Not yet" or "—", and fold empty rows behind "More terms".
- Where: `src/lib/funding/lenders.ts:14`.

**F27 · Polish · HQ Review stop reads "1 in review, 1 in review"**
- Shot: `phase-b\funding\hq-1440.png`.
- Fix: merge stages with the same words, or say "1 business, 1 personal".
- Where: `src/components/funding/hq/words.ts:138-139`.

**F28 · Polish · "Stage 1 of 10" under a rail of 15 segments**
- Fix: count the won stage ("Stage 1 of 11"), or drop the count.
- Where: `src/components/stage-rail.tsx:21`.

**F29 · Polish · A field's help text is printed inside its label**
- Shots: `phase-b\funding\deal-A-signed-1440.png` (The ask), `deal-A-package-open-1440.png`.
- What a user meets: "State: business: principal place of business; personal: where the person lives". In the package's copy list it is "State (business: …)".
- Fix: show the hint under the field, never in the copied label.
- Where: `src/components/contact-sections.tsx:53`.

**F30 · Polish · Client words on the staff deal page and the staff form**
- What a user meets: "Your identity numbers (secure)" and "The IRS letter with your EIN" on the broker's page. The staff form says "We check it against your statements" and "Nothing is checked until you agree on the last step", and a phone application has no last step.
- Fix: staff titles for the items catalogue, and staff hints on the staff form.

**F31 · Polish · The signed application and permissions are filed as "contract-1.pdf" and "contract-2.pdf"**
- Shot: `phase-b\funding\deal-A-signed-1440.png` (Files on this deal).
- Fix: name them "Signed application, Nov 11" and "Signing certificate".

**F32 · Polish · Request documents stays filled after Make the link**
- Shot: `phase-b\funding\deal-A-link-made-1440.png`.
- What a user meets: the ticks and the 3% fee stay in place, and a second press makes a third link.
- Fix: reset or close the form after the link is made.

**F33 · Polish · Personal products offered on a business funding authorization**
- Shot: `phase-b\funding\deal-A-request-form-ticked-1440.png`.
- What a user meets: the Product list includes "Personal loan", "0% card" and "Consolidation loan". "0% card" would print on the client's authorization, which spec §20 forbids ("no 0% APR").
- Fix: filter the list by pipeline, and word card products without a rate.

**F34 · Polish · Closed-deal wording**
- Shot: `phase-b\funding\deal-B-closed-1440.png`.
- What a user meets: the headline is "Closed: Changed Mind.", without spec §17.1's "(closed by the client)". The Documents summary on a closed file ends "… to come.".
- Where: `src/lib/funding/headline.ts:230`.

**F35 · Polish · HQ placement and words**
- Shot: `phase-b\funding\hq-1440.png`.
- What a user meets: "See the full vault access log" sits on the "Needs you" heading line, though it has nothing to do with it. "Fees to invoice from January: $5,000" is ambiguous; the spec words it "from November".
- Fix: move the vault link to the vault alert card, and word it "Fees still to invoice this year: $5,000".

**F36 · Polish · Vault log table not reachable by keyboard at 390**
- Page: `/clients/6/settings/vault-log`.
- Shot: `funding-settings-vault-log-390.png` (phase A).
- What a user meets: axe "scrollable-region-focusable" (serious): the sideways-scrolling table cannot be focused.
- Fix: `tabIndex={0}`, `role="region"` and an `aria-label` on the scroller.

**F37 · Polish · State registrations is still in the funding client's Settings**
- Page: `/clients/6/settings/registrations`.
- What a user meets: "The states where this business is registered, with each registration's number, renewal date and bond." Spec §5 keeps the page as it is, but Renan said on 2026-11-07 "no registration tracker".
- Fix: Renan's call. Hiding it from the Settings menu is one line.

**F38 · Polish · The application's step route sits higher than its card**
- Shot: `public-apply-1440.png` (phase A).
- What a user meets: at 1440 the side route starts about 75 px above the card it describes, while the h1 and intro sit only over the right column.
- Fix: align the route's top with the card.

## Checked and fine
- Every page I opened was axe-clean at 1440 and 390: step 1, steps 2 and 4, the signed file, offers on both links, preferences, the deal page at each phase, the Ask dialog, and a lender's page. There was no sideways scroll at 390 or 320 and no console error on any flow page.
- The client never sees commission data (searched the portal's HTML at Offers and Funded). The fee line on the offer is the agreed fee, worked out: "about $1,500 if $50,000 is funded, billed after your funds arrive".
- The lender's name reached the client only after the client agreed to apply to that lender. Offers go by email ("offer_ready", person-approved by the Publish press). Step 1 offers "other funding options by email or phone", never by text.
- Close my file moved the deal to Changed Mind, turned the link off and logged "Closed by the client". The Ask dialog matches spec §15.2: exact email, recipient, day 1, 3 and 7 reminders, and "Pressing Send is your approval".
- Mark submitted moved the stage to Submitted by itself, and Mark funded to Funded. The money section computed the fee ($1,500) and the expected commission ($1,500, due Dec 11, 2026).

## Not driven
- Read statements, which calls the model (forbidden here). The six-number review with real reads.
- Typing identity numbers: no SSN or EIN was entered, by rule.
- Document downloads in the package (each needs a fresh authenticator code).
- Emails actually going out (vendors are off on this build), "Save and finish later", the partner portal (the demo has no partner), and Invoice this fee.
