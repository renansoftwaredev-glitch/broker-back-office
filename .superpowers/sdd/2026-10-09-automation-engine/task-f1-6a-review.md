# Task F1-6a review: the funding deal page as a route (look C)

Reviewer: fresh, read-only. Branch `feat/lane2-f1-6a`, head `d054f3e9`, base `d09638c8`, worktree lane2.
Read: the brief, spec rev 1.5 (§13.3, §17 intro, §17.0, §17.1, §17.7, §20, §21, §23), progress (EN653, F1-6a implementation), the
report, the package diff, mock C (HTML, 1440 and 390 PNGs), direction.md, all eight built screenshots, and today's page at `d09638c8`.
Ran: `tests/unit/funding/phases.test.ts` (23 passed) and `tests/unit/funding/headline.test.ts` (21 passed), and a scratch probe of
`routeFacts` + `dealPhase` + `headline` with edge inputs (below). No e2e, no dev server, no db.

## Verdict: Approved after fixes

No Critical finding: nothing on today's page is lost, the non-funding page is unchanged, and no money figure reaches a user without the
grant. Eight Important findings, each a local fix (a filter, a state, a label, a test). No re-review needed if the controller checks
the eight fixes.

Counts: Critical 0 · Important 8 · Minor 13.

---

## Important

### I1. Published offers are counted as documents, and "offer" shows as a document's name
- **Where:** `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/(deal)/page.tsx:561`; read by `src/components/funding/deal/facts.ts:76-81`
  and `src/lib/funding/headline.ts:158-159`.
- **Scenario:** staff publish an offer. FX-0's publish (`supabase/migrations/20261107020142_funding_fx0_fixes.sql:638`) adds a
  `document_requests` row of kind `offer`, title null, status `needed`; nothing ever moves it to accepted. The page takes every request
  on the links still on, any kind, with `title: q.title ?? q.kind`. After one published offer on a file with 3 of 3 documents accepted:
  - the Documents stop and status read "3 of 4 accepted" for the rest of the file's life;
  - folded, Documents reads "3 of 4 accepted: Bank statements, Photo ID, Voided business check, offer." (a code word on screen);
  - `itemsAccepted` can never be true again on that link.
  The e2e seeds offers by SQL with no link, so it cannot see this.
- **Fix:** at page.tsx:561 keep only `kind` in `document`, `stip` and `authorization` (the SQL counts documents as `document`, `stip`,
  `supabase/migrations/20261009182838_document_links.sql:277`). Add a `routeFacts` unit case with an `offer` request (see I8).

### I2. "N lenders fit. Send the file next." names a lender that declined or already has the file
- **Where:** `page.tsx:564` (`fits` = every joined lender whose rules fit); `headline.ts:100-101`; `phaseLines` lenders line 171-178.
- **Scenario (probe):** stage Submitted, both lenders declined. `matchLenders` does not apply declines (`src/lib/funding/match.ts:16`),
  so `fits` = [Harbor, Pinecrest]. Headline: "2 lenders fit. Send the file next." with **Package for Harbor**. Harbor's row in phase 4
  shows "Declined" and no Package (`lender-match-panel.tsx` `offer` excludes `row.declined`), so the action leads nowhere. Same with a
  lender that has an open submission.
- **Fix:** at page.tsx:564 keep only fits with `!m.declined && m.openStatus === null` (the same test the Package button uses). When
  submissions were sent and none is open, none packaged and no fit is left, give a row such as "Every lender declined. Find more lenders
  next." with **See the programs to join**. Unit-test both.

### I3. Stops behind the current one show a done tick over "Not signed yet", "Not asked yet", "Not sent yet"
- **Where:** `src/lib/funding/phases.ts:128-134` (`routeStops`: any phase behind the current one is `done`); screenshots
  `funded-1440.png`, `funded-390.png` (all five ticks over "Not signed yet / Not asked yet / 0 of 6 numbers typed / Not sent yet / None
  yet"), `offers-1440.png` (Apply and Documents ticked over "Not signed yet" and "Not asked yet").
- **Scenario:** staff move a deal straight to Matching, or seed a funded deal. The tick says the work was done; the words under it say it
  never happened. A reader cannot tell which to trust. This answers the controller's first question: yes, it is confusing.
- **What such a stop should show:** a fifth state, **passed** (or "skipped"): a solid grey ring with its number (not a tick, not dashed),
  the line in words ("Passed without a signed application", "Passed with nothing asked"), and for screen readers "Phase 1 of 6, Apply,
  passed, nothing on record". The tick only where the records prove the phase: Apply = application signed; Documents = items asked and
  all accepted; Review = all numbers typed (business) or the checklist ready (personal); Lenders = a submission sent; Offers = an offer
  published or chosen. Amber "needs you" stays for a person's next move, not for a missing record, unless the gap blocks the current
  phase (optional: at Lenders with no signed application, packaging is refused, so that one can be amber).
- **Fix:** `routeStops(current, needs, funded, proved)` returning `passed` for a phase behind, not proved and not needing a person; a
  `passed` style in `node.tsx` and `STATE_WORDS`; `proved` from `routeFacts`. Update the e2e `states` expectations
  (`funding-deal.spec.ts:161`, `:206`).

### I4. "Needs you" and "current" differ only by colour, and the phase headings do not name the state
- **Where:** `src/components/funding/deal/node.tsx:15-19`, `route.tsx:32-37`, `phase.tsx:62`.
- **Scenario:** `offers-1440.png`: Lenders (needs you, amber ring "4") and Offers (current, brass ring "5") look the same: both orange
  rings with a number. The current stop's halo (`brand-soft` at 80% on white) is barely visible. The visible line under each stop has no
  state word. That is colour as the only signal (WCAG 1.4.1; direction.md:230 "Colour is never the only signal"). For screen readers
  the route names each state, but the phase list's headings do not: `name` adds only ", current", so a needs-you phase reads "Phase 4 of
  6, Lenders: Who got the file" and a done one "Phase 1 of 6, Apply".
- **Fix:** add a visible word to the stop's line for needs you ("Needs you · Sent to 2 · Nov 4") and to the open phase's status line;
  make the heading name use `STATE_WORDS[state]` for every state ("Phase 4 of 6, Lenders, needs you"). Keep `helpers.ts` `phase()` regex
  working (it already accepts `,`).

### I5. "Email Dana" opens a form set to send a text
- **Where:** `page.tsx:847` (`#panel-message` on the contact page) and `headline-card.tsx:22`; the form is `SendMessageForm`,
  `src/components/request-payment.tsx:169` (`useState(hasPhone ? "sms" : "email")`).
- **Scenario:** Offers row, Dana has a phone. Staff press **Email Dana**; the contact page opens "Send a message" with **Text** chosen.
  §17.1 says Email Dana opens the status-update Send dialog or the email conversation, "no text option exists". The button says email and
  the form sends a text.
- **Fix:** pass the channel (for example `?channel=email#panel-message`, read by the contact page into `SendMessageForm`'s initial
  channel; the contact page is lane 2's), or until then label the button "Message Dana".

### I6. The contact line says "Dana has not agreed to texts" while the status update goes by text
- **Where:** `page.tsx:580-582` (the line from the `texts` authorization only); the header's **Send a status update**
  (`status-update-button.tsx`: "a text, or an email when a text cannot go").
- **Scenario:** Dana has the contact's SMS consent (today's gate 2a) but no `texts` authorization on the link. The page reads "Funding
  updates go by email or a call. Dana has not agreed to texts." and the header button, one click away, texts her. Until F1-1's rule (texts
  only with the ledger's consent) is on feat, the line is not true.
- **Fix:** either show the consent line only once F1-1 is merged (a carry), or build it from the same gate the sender uses today
  (contact SMS consent and the `texts` grant), e.g. "Status updates go by text: Dana agreed to texts." / "Status updates go by email:
  Dana has not agreed to texts."

### I7. `clientPhase` reads a stage it does not know as a lost file
- **Where:** `src/lib/funding/phases.ts:64` (`stage === null` gives `status: "lost"`), pinned by `tests/unit/funding/phases.test.ts:83-85`;
  the deal page's own fallback is in `page.tsx:547` (unknown open stage = Apply), untested.
- **Scenario:** staff add a stage ("Waiting on bank") to Business funding (`upsertStage`, `src/lib/actions/settings.ts:132`). A deal
  there with no records: `stagePhase` gives null and `clientPhase` says lost. The deal page escapes only because page.tsx substitutes
  "apply" first. F1-5's portal will call `clientPhase(records, stagePhase(...))` and show the client "Your file is closed" for an open
  file. On the deal page the same deal reads "Application started. The client signs next." even when the stage sits after Submitted.
- **Fix:** move the fallback into `phases.ts` (one `fileStagePhase(pipeline, stage key, stage kind, stages in order)`): lost only when
  the stage kind is lost; an unknown open stage takes the phase of the nearest known stage before it; an unknown won stage is Funded.
  Make `clientPhase(r, null)` mean "no stage phase", never lost. Unit-test it.

### I8. `routeFacts` (which records count) has no unit test and no mutant
- **Where:** `src/components/funding/deal/facts.ts` (pure, 102 lines).
- **Scenario:** §13.3's records are derived here, not in `phases.ts`: accepted (status or client choice), offer published (not off the
  link), items accepted (an authorization counts once `done`), application signed (in force), open, packaged, waiting items. Mutate
  `offerPublished` to drop the off-link test, or `waitingItems` to count a declined lender's stips: no unit test fails, and no e2e
  seed has a declined or withdrawn submission with a published offer. I1 also lives here.
- **Fix:** `tests/unit/funding/deal-facts.test.ts` (or under components): one case per record and per derived list, the `offer`-kind
  request (I1), a declined submission's stips, an authorization `done`; one mutant each, killed.

---

## Minor

- **m1. A headline action works once.** `phase.tsx:48-60`: the hash stays after opening, so after staff fold the phase, pressing the
  same action again changes nothing (no `hashchange`). Same for More (`phase.tsx:133-143`, "All N entries"). `RecordHeader` already
  clears the hash (`record-header.tsx:63`); do the same.
- **m2. A turned-down offer reads as "no answer yet".** Probe: Decisions In, Harbor's submission `offer`, its offer declined by the
  client: "With 1 lender. Record an answer next." (`facts.ts:86` counts every non-final sent submission as open; `headline.ts:97`).
  Better: "Dana turned down Harbor's offer. Find the next lender." when every offer in hand was declined.
- **m3. Facts with no real data.** `headline.ts:135` prints "asked for $0." for an amount of 0. With no contact the line reads "The
  client has not agreed to texts." (`page.tsx:582`; funded screenshots): say "No contact on this deal yet."
- **m4. Folded Documents line overclaims.** `headline.ts:159`: "1 of 3 accepted: Bank statements, ID, Lease." lists all titles after
  "accepted:". List only the accepted ones, or "1 of 3 accepted (Bank statements); ID and Lease to come."
- **m5. Wrong "opens when" lines.** `headline.ts:194-195`: on a lost file the Funded phase reads "Opens when Dana picks an offer…"
  (`lost-1440.png`, `lost-390.png`); use "Closed before funding." `page.tsx:797`: at Offer Accepted with Dana's pick recorded, phase 6
  says "Mark funded opens at Closing, once Dana has picked an offer." Drop the "once" clause when `chosen` is set.
- **m6. Money and dates in two styles.** Cards and panels show `$58,800.00`, `$60,000.00` (`offer-cards.tsx:121`, `page.tsx:621` via
  `formatCustomValue`) and "Funded on 2026-11-07" raw (`page.tsx:592`, `funded-1440.png`), next to "$58,800" and "Nov 7, 2026" in the
  headline. Use `money()` from `headline.ts` for whole amounts and `dayWords` for date fields on this page.
- **m7. Duplicated rules.** Status lists in `phases.ts:99-101`, `facts.ts:8-9`, `page.tsx:600`, `submissions-panel.tsx` `FINAL`,
  `deal-facts.ts` `CLOSED_STATUSES`, `offers.ts` `OFF_LINK_STATUSES` (phases.ts even comments the one it copies). The most-cash pick
  is in `headline.ts:130-132` and again `page.tsx:585-586` (the figure and the facts line can drift). `cap` twice; the Documents and
  Lenders status words in `page.tsx:647-650, 713-719` repeat `phaseLines`. Import the constants; export `mostCash(f)`; build the status
  text from `phaseLines`.
- **m8. Heading nesting.** `Panel` (h3) wraps components with their own h3: Money ("Client fee", "Lender commission",
  `money-section.tsx:95,128`), Readiness (`readiness-card.tsx:145`), Files ("Numbers", `vault-panel.tsx:101`). In More, the Sections are
  h2 under the "More" h2. No level is skipped, so axe passes, but the outline is flat. Give `Panel` a no-heading form, or a level prop to
  `Section`.
- **m9. Tests that claim more than they check.** `funding-deal.spec.ts:236` says "a link to it opens it too" but only clicks Open: the
  hash path (every headline action) has no e2e, and it has m1's bug. `funding-money.spec.ts:139` says "no form" but checks for no link.
  `tests/unit/actions/submissions.test.ts:172` still says "each with the lender's standing"; joined rows no longer show it. The
  failing-first stubs were never committed: `e44fcc88` alone fails at import, so "42 failed, 2 passed" is only in the message.
- **m10. page.tsx is now 989 lines**, with a ~350-line lender branch inline. Move the branch's JSX into a server component in
  `src/components/funding/deal/` that takes the loaded rows; the page keeps the loading.
- **m11. `lender-match-panel.tsx:18`** starts a comment with `///`. `OtherItem` (line 170) dropped "Open submission: …" and "Declined
  this deal" for a lender not joined any more that has a submission (still listed under Submissions, so nothing is lost).
- **m12. Phone sizes and placement.** The header's buttons ("Move to …", "Send a status update") are ~36 px tall at 390 and not full
  width (`documents-390.png`), while §17.7 asks 44 px for phone action buttons; this page put a new action there. The folded phase's
  **Open** sits top-right on short lines and bottom-right on wrapped ones (`documents-390.png`, Offers and Funded).
- **m13. Small code.** `phase.tsx:62` `STATE_WORDS[state] === "current"` is `state === "current"`; `phase.tsx:138` ternary returns
  `target` either way.

---

## Look against mock C (most visible first)

1. **Ticks over "Not … yet"** on stops behind (funded-1440/390: five ticks; offers-1440: two). MC ticks only proven phases. → I3.
2. **Phase 4 is twice as tall as MC's.** The Submissions card under the ranked list (offers-1440: about a third of the phases' height;
   offers-390 longer still) repeats each lender's status chip, channel and clock that the row already shows, then nests the Conditions
   block. The controller's second question: it does not belong as it is. **Fold each submission into its lender row:** the row keeps
   rank, name, reasons, chip ("Conditions requested · 2 open"), channel and clock; under it one disclosure "Answer, conditions,
   withdraw" (or "Open the package" while packaged) holding today's `SubmissionItem` for that lender. Keep a short "Other submissions"
   list only for submissions whose lender is no longer in the joined list. Conditions move to the Missing band in F1-6b. Doable in
   F1-6a (pass `SubmissionItem` nodes keyed by lender id into `LenderMatchPanel`); if not, a carry for F1-6b.
3. **Needs you vs current** read the same at a glance (offers-1440, stops 4 and 5). MC's current stop has a clear halo; the build's halo
   is nearly invisible. → I4 (words), and a stronger halo (`shadow-[0_0_0_5px_var(--brand-soft)]` on `bg-card` is about 1.1:1; use a 2 px
   brass outline offset instead).
4. **The stage rail card** sits between the header and the headline card on every screenshot: a full extra card MC does not have. §17.0
   keeps the rail, so keep it, but on lender deals show the one-line form the 390 view already uses ("Now: Decisions In · Stage 8 of
   10 · Next: Offer Accepted" with the thin bar), not the 14 labelled segments.
5. **Figures and dates:** "$58,800.00", "$54,975.00", "$60,000.00", "Nov 4, 2026", "2026-11-07" against MC's "$58,800", "Nov 3".
   → m6; drop the year when it is this year (MC style) in the route lines and status lines.
6. **Offer cards:** today's long labels wrap to two lines ("Total repayment or purchased amount", "Holdback, as the lender states it",
   "Rate or factor, as the lender states it") and four rows of "not stated" per card. F1-6b brings MC's figures; until then join the
   empty rows into one line, "Not stated: fees, paying early, personal guarantee, collateral."
7. **Header:** two rows of controls (contact + Call; Move + Send) under a meta line, where MC has one meta line and one button. The
   outline "Move to Offer Accepted" next to "Send a status update" competes with the headline's primary. Consider moving "Move to …"
   into ⋮ on lender deals (the headline's "Move stage" action covers it when it is the next step).
8. **Lost file:** the greyed route matches MC; the Funded line "Opens when Dana picks an offer…" does not (→ m5).
9. **390:** the headline card, route list, full-width 44 px actions and stacked cards match MC's phone view. Gaps: header buttons
   (→ m12), "Open" placement, and the More button's long text wrapping centred over two lines (documents-390 bottom); shorten to
   "Show more" with the list of parts in the region's description.

What already matches MC well: the 52/58 px Petrona sentence in two lines, the facts line with strong amounts, the actions column, the
six-stop route with green done segments and the brass current ring, 28 px phase titles with the area and status line under them, the
large figure with its words at the right, folded phases as one-line cards with **Open**, offer cards with "Net to client" large and
green and the dashed card for an offer not on the link, chips with icon and words, "The file so far", and More folded.

---

## Checked and fine

- **The map** (`phases.ts:10-27`) equals §17.0 for both pipelines; the test reads `packs/overlays/funding.json`, so every open or won
  stage is in exactly one phase, the three lost stages per pipeline and `did_not_finish` in none, and the map names no stage the pack
  lacks.
- **`clientPhase`** follows §13.3's order (funded, closing, offers, lenders, documents done, apply done, stage); a lost stage wins.
- **`dealPhase`** follows EN653 (1): records first, a stage staff moved further wins. Its extra step (a phase the records prove done
  hands over to the next one, e.g. signed at New Application gives Documents) goes past EN653's literal "furthest of" but is tested (P5)
  and matches the page's purpose.
- **Open or folded:** current open; a phase holding something for a person open and needs you, behind or ahead (EN653 (2)); every
  folded phase has Open; a lost file greys every stop with no current one; a funded file's Funded stop is done.
- **Headline rows** match §17.1 for the rows today's data supports; the rows that need F1-2b/F1-3b are absent (carry C412); the facts
  line drops the ask without an amount, the most cash without a net on the link, the waiting items without any.
- **Nothing lost (bar b):** every row of the report's moved-where table checked against the code: link panel (requests, Accept, Please
  replace, Turn off, Request documents, link shown once) and vault in phase 2; Revoke, signing table and Send for signature, owner in
  phase 1; readiness and the typed numbers (Edit deal) in phase 3; ranked list with Package, next lenders after a decline, Submissions
  (Open the package, answers, Mark submitted, Record the answer, Withdraw, conditions) in phase 4; offer cards with Edit the figures,
  Publish (optional disclosure), the link shown once, Record an offer per open submission in phase 5; Mark funded (⋮ at the marking
  stage, headline action, phase 6 link to `#panel-funded`), Funding facts and Money in phase 6; stage moves, Edit, Referred by, Call in
  the header; Details with Value, Custom fields, Tasks with the stage checklist, Appointments, Invoices, History in More.
- **Non-funding page:** same sections in the same order, same header (MoveNextButton's `primary` defaults to true, as before), Status
  update still in History for other funding pipelines, Authorizations still inside LinkPanel (`authorizations` defaults on). No change
  a user would notice.
- **Money (bar c):** fee, commission and events are still loaded only for money-power holders on the server (`page.tsx` second round,
  unchanged); `feeToInvoice` is null without it; the new code adds no money value to any client prop; the e2e checks the page payload
  for the staff user. The funded amount and net disbursed were already shown to everyone under Custom fields.
- **Accessibility basics:** the route is an `<ol>` with `aria-current="step"` and each stop's state in words; Open/Fold are buttons
  with `aria-expanded` and `aria-controls`, the body uses `hidden`; h1 is the business, h2 the sentence; brass text 7.9:1 on card and
  7.1:1 on brass-soft, amber 5.8:1 on card and 5.2:1 on amber-soft, all above 8:1 in dark mode, and the pairs are in
  `tests/unit/design/contrast.test.ts`; headline actions are 44 px, Open and Fold 24 px; the e2e checks no sideways scroll at 390 and
  axe at 1440 and 390; 200% text reflows the main column (the shell's top bar is carry C411).
- **Words (bar e):** no AI, tool or vendor name; large numbers carry their words; "as each lender states its figures"; "Total cost
  (computed)"; the e2e runs `claimProblems` over the page text and the unit test over every headline string.
- **React and Next.js:** `FundingDeal`, `HeadlineCard`, `Route` are server components; only `PhaseItem`, `More` and `OfferCards` are
  client, each for real state; no new query; folded content stays rendered (hidden) so forms keep their input. The derived-state
  pattern in `PhaseItem` (set during render) is the React-sanctioned one.
- **Edits outside the file table (EN653 (5)):** `contact-sections.tsx` only extracts `activityText`; `Timeline` builds the same text.
  `JOINED_WORDS` passes `claimProblems` in the unit test. `comparisonOffers` left unused is carry C413.
- **Mutants:** the 31 named mutants map one-to-one onto rules in `phases.ts` and `headline.ts`, and the tests I read kill the ones I
  traced (P4, P5, P8, P9, P10, P12, P13, H5, H15, H17). Gaps are `facts.ts` (I8), the page's stage fallback (I7) and the hash path (m9).
