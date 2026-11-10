# Task F1-10 review (fresh reviewer, 2026-11-09)

Lane 2, `feat/lane2-f1-10`, base bd7b6747, head 3f461875 (9 commits, 36 files, +1,262 -208). Read: the brief with every "Added" section; the
report and the package; spec revision 1.7 §12, §13.2 to §13.5, §14.3, §16.4, §17.0 to §17.7, §20, §21, §23; the F1-2f, F1-2g and F1-2b
reports; the F1-6b re-review (N1, N2, N4, M2) and the F1-5a review; every changed source file in full and the e2e and unit diffs; lane 1,
read only: the sign route, `composeApplication`, `application-pdf.ts` and `composePdf`, `portalDisclosure` and `portalDisclosureText`,
`signedApplicationText`, `PortalView`, `offerView` and `numberOverText`, `missing.ts`, `askClientForStips` and `askClientForStip`,
`figuresWaiting`, `loadFundingConsents`, and the SQL of `link_portal_view` (signed, stopped_at), `authorization_in_force`, `deal_items_held`
and the client-message "replaced" rule. Screenshots: step-5-document-390, deal-conditions-asked-390.

## Verdict

**Fix round needed: three Important findings, all in lane 2's own files.** C464 is met for the Missing band but not for the deal page: the
Lenders phase still asks lender conditions one at a time (I1). HQ's new card can point to a Review that has nothing to press (I2). Confirm
again can re-confirm a corrected number without showing what the re-read statements now give (I3). C440, C448, C460 and C463 are met. The
rest is well built: offer figures, What you signed, step 5's words, step 2's null, the DnD line, C458, C467 and C468 are right.

## Release conditions

- **C440: met.** `signedCards` (portal.ts) maps `PortalView.signed[].stoppedAt` to "Stopped on {date}" with `portalDate(…, link.timeZone)`,
  the client's zone. The SQL's `stopped_at` is exactly `authorization_in_force`'s rule (a revocation naming the grant, or a later one of its
  kind for that contact), so a revoked grant always carries a date, and a grant given again after an earlier revocation carries none. A
  stopped card gets words plus a dashed grey rule; no card says "in force". Tested for granted, revoked and revoked then granted again
  (unit page mapping, e2e at 1440 and 390). I found no path where a revoked permission reads as current: other pages say only "You agreed to
  this.", which stays true.
- **C448: met.** Step 5 renders `portalDisclosure(db, business).lines`, the same function the sign route records, each line as is. Version
  3 has no "Ask for paper instead" control in any of its four cases (email and phone, email only, phone only, neither: "contact {business}
  the same way you got this link"). The unit test pins version 3, the lines and their SHA-256; the e2e compares the shown lines' hash with
  the recorded consent. Residual race noted in M1.
- **C460: met.** Step 5's Review answers holds `composeApplication(...).text`, the lines `applicationText` gives and the PDF prints, block by
  block (owners and shares, "SSN: on file, ending 1234", "EIN: …", the certification, the signature line). The boxes (title, body, scope as
  "label: value"), the e-records line, What this means and the small print are the other kept lines, all on the page. The certification
  also stands above the signature outside any fold. Step 4 to 5 refreshes the server words and Sign and send waits while it does (I checked
  this version's docs: `router.refresh()` inside a transition keeps `isPending` until the new payload renders). Identity numbers: the page
  reads only `vault_values.last4`, so no full number exists server-side to reach the HTML or the RSC payload. The e2e checks every kept line
  against the page's HTML after a real sign. Residual race noted in M1; a spec conflict about showing a stored last 4 is M6.
- **C463: met.** The deal page reads `deal_items_held` (text[] of item keys, any member with client access) and passes it as `held`.
  `missingItems` accepts a held item only when no stip asks it (`stipIds.length === 0`), so a lender's condition with the same key still
  shows (F1-2g's I1 rule). E2E: three stored statements and a stored ID leave the band, also for staff without the vault grant.
- **C464: not met (I1).** The band's press is right: one `askClientForStips` call, one link, one approval naming the keys once, four queued
  messages each counting three items (e2e). But the same page still offers "Ask the client" per condition in the Lenders phase, which starts
  one chain per condition, and a keyed item two lenders ask goes into the press only once (M2).

## Findings

### Critical

None.

### Important

**I1. The deal page still asks lender conditions one at a time, so C464's flood is still one click away.**
- Where: `src/components/funding/submissions-panel.tsx:125-127` renders `StipsList` for every sent submission on the funding deal page
  (through `perLender` and "Other submissions", `funding-deal-view.tsx:293`, `:472`); `src/components/funding/stips-list.tsx:63`, `:84-90`
  ("Ask the client" on each `requested` stip) calls `askClientForStip` (singular).
- What is wrong: `askClientForStip` approves one `stip_requested` email with reminders on day 1, 3 and 7 for `[item_key]`. Keyed conditions
  do not cover each other under the "replaced" rule, so each press starts its own chain, which is F1-6b re-review N2 exactly. It also
  approves with no Send dialog, so staff never see the email (§15.2). The band's new press and these buttons sit on the same page, and
  nothing steers staff to the band. The C464 e2e checks only the band.
- Failure: Harbor asks for a voided check, a landlord letter and a payoff letter. Staff open Harbor's "Answer, conditions, withdraw" in
  Lenders and press Ask the client three times. Dana gets three "needs one more item" emails now and up to nine reminders.
- Fix (lane 2): on the funding deal page, drop the per-condition Ask in `StipsList` (for example a prop the deal view sets) and say where
  asking happens ("Ask Dana from the Missing band above"), so the band's one press is the only way in. Add one e2e line: with conditions
  not asked yet, the Lenders phase has no "Ask the client" button.

**I2. HQ's "numbers waiting" card can point to a Review with nothing to press, and then never goes away.**
- Where: `src/lib/funding/hq.ts:490` (`figuresWaitingFrom`, lane 1: a deal waits while fewer than six confirmations are newer than its newest
  read save or discard), used as is by `figuresCard` (`hq/words.ts:920`); against `review.ts` and `flagsToLook` (this task's N4 rule).
- What is wrong: the two pages now use different rules. After all six are confirmed, a later read that moves no number (an older month, or
  Read again with the same result) keeps every number "confirmed" on the deal page. With no new flag, Review is not amber and shows no
  Confirm or Confirm again, which is what N4 asked for. But `figuresWaitingFrom` counts all six as waiting, because each confirmation is
  older than the new read.
- Failure: HQ says "6 numbers wait to be confirmed since Nov 9, 2026." with Review the numbers. The deal opens on six green numbers and
  nothing to press. The card stays on Needs you until someone uses Correct six times with the same values. This is N4's failure moved to HQ.
- Fix: one rule for both. Either lane 1 makes `figuresWaiting` count a number as waiting only when review.ts's rule says so (both are pure
  TS: `proposeFigures` over the deal's periods), or lane 2 runs the waiting deals through `review()` and `flagsToLook` before drawing the
  card. Add a unit case for the "later read moves nothing" deal on both pages.

**I3. Confirm again can re-confirm a corrected number without showing what the statements now give.**
- Where: `src/components/funding/deal/review.ts:150-160` (recheck state, `shown = c.value`); `review-panel.tsx:201-202` (Confirm only for
  check or changed; Confirm again for recheck).
- What is wrong: in the new "recheck" state (a corrected number whose read was read again since), the card shows the old corrected value
  and "A statement behind it was read again since it was corrected on …". The new worked-out number (`n.proposed`) is not shown anywhere,
  and plain Confirm is not offered. Before this task the same case showed the new number ("Changed …, was $X") with Confirm. §16.4 says the
  page shows the newly worked-out number beside the confirmed one. The source pages and detail lines under the old value describe the new
  proposal, which adds to the confusion.
- Failure: revenue was corrected to $82,000 because a page was misread. Staff press Read again and the reader now gets $86,400 right. The
  card shows $82,000 with a filled Confirm again button and no sign of $86,400. One press stamps $82,000 as confirmed over the new reads,
  clears HQ's card and Review's amber, and that figure goes to lenders.
- Fix (lane 2, a few lines): in recheck, show the new proposal as a line ("The statements now give $86,400") and offer both Confirm (the
  new number) and Confirm again (the kept correction). For "confirmed while a flag waits", Confirm again is safe as built (see below).

### Minor

**M1. The page and the sign route compose separately, and nothing checks they match (C460 and C448's residual race).**
- Where: `src/app/(public)/d/[token]/page.tsx:75`, `:89` compose the document and the disclosure at page load or refresh; the sign route
  composes both again at sign and keeps and records its own (lane 1).
- What is wrong: answers, owners or numbers changed by staff or in another tab while step 5 is open (implementer's concern 4), or the broker
  profile's email or phone changed, are signed and recorded though the page never showed them. Step 4 to 5 covers the applicant's own path.
- Fix (lane 1 carry): the page passes the hex SHA-256 of the document and of the disclosure lines it showed; the sign route refuses with "Your
  application changed. Open the page again." when either differs. Lane 2 then posts the two hashes it received.

**M2. A keyed item two lenders ask goes into the press for one lender only.**
- Where: `src/components/funding/deal/band.ts:81` (`toAsk` is the first `requested` stip of the item), `:98`.
- Failure: Harbor and Bayview both ask for a voided check. The press asks Harbor's condition; Bayview's stays Requested and keeps its own
  "Ask the client" in Lenders (I1), though the band now shows the item as asked with Remind.
- Fix: carry every `requested` stip id of the item into the press (the approval already sends each key once), after lane 1 confirms how two
  requests of one key read on the link; or leave the second one out on purpose and say so on its card.

**M3. More than 20 conditions not asked yet can never be asked from the band.**
- Where: `missing-band.tsx:94` sends all of them; `askClientForStips` refuses more than 20 ("Ask for at most 20 conditions at a time").
- Fix: send the first 20 and keep the rest for the next press (the label can say "these 20 of 23 lender items"). Rare, so low priority.

**M4. The Send dialog's preview counts only this press, but the email counts every open item of those keys on the link.**
- Where: `missing-band.tsx:54-57` (`count: n`, titles of this press only); the send fills `{stip}` and `{count}` from every open stip request
  of the approved keys on the link (`approvedState`).
- Failure: a title-only condition asked last week is still open. Staff ask two more. The dialog says "needs 2 more items: B, C"; Dana's email
  says "needs 3 more items: A, B, C". The email is true, but it is not the email the person approved (§15.2: the exact email).
- Fix: add the open stip requests of the same keys on the deal's open link to the preview's list and count, or add a line under the preview:
  "The email also lists items still open on Dana's link."

**M5. "Read again" is said when a statement was only disposed of.**
- Where: `review.ts:156`. `rebuildable` also fails when a read was discarded by a vault disposal, with no new read.
- Fix: "A statement behind it changed since it was corrected on …" (true in both cases).

**M6. Step 5 now shows stored identity numbers' last 4 on the portal, which §13.4 says the portal never does (spec conflict for the
controller).**
- Where: step 5's Review answers (this task) and the application's View (F1-2f's kept text).
- What is wrong: EN724 asked for these lines, so this is not a code defect. But §13.4 says the portal "never shows the stored value or its
  last 4", and M15 keeps tokens in request logs (FR57) because "a token still reads nothing back". A token now reads the last 4 of the
  applicant's SSN or ITIN and the EIN, and each co-owner's name, email, phone and stored last 4.
- Fix: a spec line in §13.4 and M15 that the application's own words (last 4 only) are shown on step 5 and in View, and whether FR57 still
  stands. No code change unless Renan or the controller decides otherwise.

**M7. Test gaps.** The HQ card at 390 is checked for fit, not for its 44 px action; Confirm again, N4 and M2 are unit-rendered only (the
report says so); the C464 e2e does not look at the Lenders phase (I1's fix adds it).

## Concerns

1. **(c) the closing line, stopped:** right to stop; `PortalView` has neither the months nor the date. The proposed lane 1 shape is good.
   One addition: give `confirmed_at` only when the same rule as HQ and the deal page (after I2) says nothing waits, so the portal never says
   "our team confirmed the figures" while staff see numbers waiting.
2. **M2's remainder needs lane 1:** agreed. Only the proposal kept on `statement_figures` at confirm can tell "truly differs". Until then,
   I3's fix (show the new number) keeps the shortcut safe.
3. **Step 5's headings as plain lines:** acceptable. They are not styled as headings, so nothing is lost for screen readers (no WCAG 1.3.1
   failure). It is harder to scan (see step-5-document-390). Carry: lane 1 exports the sections, lane 2 renders their headings.
4. **No reload on a change made in another tab:** real. It is M1, and the fix belongs in the sign route (lane 1).
5. **Dead-link condition words:** agree it should change, and it is now safe. The band marks a condition dead only when none of its requests
   was received anywhere, which is exactly when F1-2g's `stip_ask_client` asks it again, so adding it to the press cannot refuse the press.
   Fold it in and drop "set the condition back to Requested in Lenders": that advice leads staff to the one-by-one Ask in I1. Lane 2 only,
   small; fits this fix round.
6. **"Our fee, as you agreed" not built:** right, it is not in F1-10's bar. But §13.2, §13.5 and §21 ("an offer card with the agreed fee")
   still want it, so it needs a carry: lane 1 gives the fee terms on the link view, lane 2 draws the line, applying F1-6b N5's
   `noFeeReason` so a client is never shown a fee that will not be billed.
7. The money style change and the commit message note need nothing.

## Checked and fine

- **HQ card:** one action to `#phase-review` (phase.tsx opens and focuses it); read only with the vault grant (G1), nothing of it in a
  non-holder's HTML or payload (e2e); All processors filters by `owner_user_id`; no money in it, so the money grant has no bearing; placed
  before the business address as §17.2 orders.
- **Offer figures (C445, C462):** `OfferView` holds only the client-visible figures and `stated`; no commission, basis amount or fee line exists
  to leak; the e2e checks the HTML and the RSC payload. Number over text by label is right for fees, holdback, rate and term; payoff and APR
  only when stated; the APR is never worked out.
- **C441:** View shows the kept lines exactly (`whitespace-pre-line`), no "Text version" for it; a signature without kept text has no View
  and nothing else is said about it.
- **C452:** step 2 sends `null` for a question it did not ask; `recordAfterSave` keeps a null as on record; the e2e proves an unsubscribe made
  while the page was open stands.
- **C458:** a staff member without the money grant on the no-hub page; HTML and RSC checked; positive control; plan restored in `finally`.
- **Do not disturb:** `consents.dnd` is the same `contact_dnd` sms read the page did before; e2e both ways.
- **N4 and Confirm again, outside I3:** for a confirmed number while a flag waits, Confirm again sends the kept value and note; the server
  recomputes the proposal and `corrected` itself and refuses with FN008 if a read changed since load. In that state the proposal has not
  moved, so it cannot confirm a stale number. One press acknowledges every new flag, as any newer confirmation did before.
- **C467:** a real fix. The base waited up to 45 s inside Playwright's default 30 s test budget; the test now has 90 s, one line, nothing
  else changed. **C468:** the cleanup emails are the specs' own, so the shared agencies are never touched.
- **LenderMatchPanel key:** a static key on the server-made panel; no behaviour change.
- **WCAG and words:** visible text starts each accessible name (Remind, Confirm again, the presses); full-width 44 px buttons on phones; the
  stopped card says it in words; axe in each new e2e state; no AI, tool or vendor name, no promise, no state rule.

## Not checked

- I ran only the 10 changed unit files: **208/208 passed** at 3f461875. No e2e, whole suite, typecheck or lint (not allowed here); I relied on
  the report's 10,158/10,158, 56/56 and clean typecheck and lint.
- No browser or screen reader. I looked at 2 of the 12 screenshots.
- Lane 1's PDF character mapping (`winAnsi`) against the kept text for non-Latin answers.
