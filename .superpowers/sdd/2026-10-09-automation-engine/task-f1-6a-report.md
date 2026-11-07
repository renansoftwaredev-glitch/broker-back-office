# Task F1-6a report: the funding deal page as a route (look C), on today's data

Lane 2, `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2-f1-6a` from origin feat `d09638c8`.

**Status: DONE_WITH_CONCERNS** (every scope item built and green; the concerns below are decisions the controller should see, none is
an open failure).

## Commits

| Hash | Subject |
|---|---|
| `e44fcc88` | test(funding): F1-6a failing first: the route's phases, clientPhase, the open-or-folded rule and the headline rows |
| `20420f2c` | feat(funding): F1-6a the route map (phases.ts) and the headline card's rows (headline.ts) |
| `ef76fb50` | feat(funding): F1-6a the funding deal page as a route, in look C, on today's data |
| `d054f3e9` | test(funding): F1-6a e2e on the route: funding-deal.spec.ts and the funding specs that read the deal page |

Package: `task-f1-6a-package.diff` (`git diff d09638c8..HEAD`, `.superpowers` and `.claude` excluded). 30 files, +2,647 / −410.

## Each scope item

1. **`src/lib/funding/phases.ts` (pure) — done.** `PHASES`, `PHASE_NAMES`, `PHASE_STAGES` (§17.0's table for both pipelines; lost
   stages and any key the map does not name, Did not finish included, map to none), `stagePhase`, `clientPhase(records, stage)` (§13.3:
   the furthest record wins, a lost stage wins over all, the stage only as fallback; returns `{status, phase, done}`), `dealPhase`
   (the deal page's current phase, see concern 1), `CLIENT_STOPS` / `clientStop` / `clientStopWords` (the five stops; "With 3
   lenders", never "With 0 lenders"), `phaseNeeds` and `routeStops` (the open-or-folded rule). Records read only today's data: Mark
   funded (deal won), an accepted submission or offer, an offer published (not off the link), a submission sent, every item on the
   links still on accepted (an authorization asked counts once given), the application authorization in force.
   `tests/fixtures/funding/phases.json` was not created (lane 1's, F1-2c).
2. **`src/lib/funding/headline.ts` (pure) — done.** `headline(facts)` gives the sentence (two clauses), the facts line (parts, the
   amounts strong) and the actions for §17.1's rows that need no new data: Apply not signed; Documents (none asked, N to go, N in to
   accept); Review (numbers to type, all typed; personal funding's checklist); Lenders Matching (N fit, a package to send, none fit, no
   lender hub); Lenders Submitted; an offer recorded but not published; Offers published (Call and Email the contact, each only when it
   can work); Offers with open conditions; the client chose (Mark funded at the marking stage, else move to Closing); Closing (Mark
   funded, or waiting for the pick); Funded (Invoice the fee next only for a money-grant holder while the fee is To invoice); Lost. The
   facts line drops every part with no data. `phaseLines(facts)` gives each phase's route line, folded line and "Opens when …". Rows
   that need F1-2b, F1-3b or later (Missing items, Read statements, numbers proposed, the new offer figures, conditions to fund) are not
   there; see concern 4 on "lowest cost".
3. **`src/components/funding/deal/*` and the funding branch of `DEAL` — done.** `funding-deal.tsx` (the one column), `headline-card.tsx`,
   `route.tsx`, `phase.tsx` (`PhaseItem`, `Figure`, `More`), `node.tsx` (`Node`, `Status`, `Panel`), `offer-cards.tsx`,
   `file-so-far.tsx`, `facts.ts` (reads the loaded rows into the route's and the headline's inputs). The page builds every phase from
   today's components; other pipelines keep today's page. 390 px as §17.1 says: the route is a vertical list inside the card, the
   actions full width, the offer cards and every phase card stacked.
4. **e2e — done.** New `tests/e2e/funding-deal.spec.ts` (6 tests: Documents, Offers, 200% text, Funded with and without the money
   grant, Lost; each phase open or folded by the rule, the stop states, the headline and its actions, axe and no sideways scroll at 1440
   and 390). Updated: `submissions`, `funding-money`, `funding-hq`, `document-link`, `client-messages`, `plans`; `helpers.ts` gains
   `phase`, `openPhase`, `openMore`, and `openMarkFunded` now goes through the header's ⋮.
5. **Screenshots — done** (1440 and 390, a deal in Documents, one in Offers, one Funded, one Lost), in
   `design\built\f1-6a\` (paths at the end).

## What moved where (nothing lost)

| Today's funding deal page | On the route |
|---|---|
| Header title (the deal's name) | h1 is the business (the deal's company; the deal's name when it has none); the deal's name is in the line under it |
| Status badge and value | the stage rail and the route say the state; Value is in More › Details |
| Contact link, Call button, pipeline name, Referred by | the header, under the h1 (unchanged controls) |
| Move to the next stage (header) | the header, outline (unchanged) |
| Mark funded (header primary at the marking stage, its panel) | the same header panel, opened from the ⋮ ("Mark funded" while at the marking stage), from the headline card's action and from phase 6's link; its result line stays in the panel |
| ⋮ Move to another stage, Edit deal | unchanged |
| Stage rail | unchanged, under the header (§17.0: staff see when the stage and the route differ) |
| Details: owner (OwnerForm) | phase 1 Apply › The people (the processor) |
| Details: stage, in this stage, expected funding date, closed, added | More › Details (with Value); the expected funding date also in phase 6 › Funding when set |
| "Mark funded opens once the client has chosen …" | phase 6 Funded |
| Documents for signature (table, Send for signature) | phase 1 Apply › Documents for signature |
| Custom fields | More › Custom fields |
| Readiness checklist | phase 3 Review |
| Lenders › Which lenders fit (fits, unknown, excluded, Package for …, the stacking acknowledgement, next lenders after a decline) | phase 4 Lenders: the ranked list of the lenders you have joined (fits ranked, the rest "Out: …" or "Missing: …", each with its submission's status chip and channel), Package for … on its row; the lenders not joined yet with their standing and "see how to join" folded under the list; next lenders above it |
| Lenders › Submissions (Open the package, Mark submitted, Record the lender's answer, Withdraw, Conditions with Ask the client and Delete) | phase 4 Lenders, under the list (unchanged component) |
| Lenders › each submission's Offers (the figures, Edit the figures, Publish to the client with the optional disclosure, the link shown once with its message, Record an offer) | phase 5 Offers: one card per offer (the same figures and labels, Net to client large, the disclosure line), Edit the figures and Publish on the card, Record an offer: {lender} under the cards, the new link and its message shown once at the top |
| Compare the offers (table) | phase 5's cards side by side (`offer-comparison.tsx` removed; the same rows and the same "computed" hint) |
| Money (fee line, Invoice this fee, change the fee line, commission, payout, clawbacks, returns) | phase 6 Funded › Money, money-grant holders only (as before) |
| Documents › Document links (requests, Accept, Please replace, Turn off, Request documents, the link shown once) | phase 2 Documents |
| Documents › Authorizations given (Revoke) | phase 1 Apply › What was signed |
| Documents › the vault (files, Upload, Open, numbers) | phase 2 Documents › Files on this deal |
| Tasks (stage checklist, tasks, New task) | More › Tasks |
| Appointments | More › Appointments |
| Invoices | More › Invoices |
| History (timeline) | More › History; its newest six entries in "The file so far" |
| History › Send a status update | the header's "Send a status update" button (its panel, button "Send") |

## Tests

- **Failing first:** `phases.test.ts` and `headline.test.ts` against stubs: **42 failed, 2 passed (44)**. After: **44 passed**.
- **Mutants: 31, all killed** (one per rule; each run against its own test file):
  P1 a lost stage in a phase · P2 the furthest record wins · P3 a lost file wins over everything · P4 a stage further on wins (deal
  page) · P5 a phase proved done hands over · P6 Review is in "Documents in" · P7 Documents needs a received file · P8 a package not
  sent needs a person · P9 a closed submission's conditions hold nothing · P10 an offer off the link holds nothing · P11 a phase that
  needs a person opens · P12 a lost file has no current stop · P13 a funded file's Funded is done · H1 Lost · H2 the fee step for
  money holders only · H3 Mark funded only at the marking stage · H4 Closing waiting for the pick · H5 a turned-down offer is not "in"
  · H6 stips open, nothing published · H7 an offer recorded: publish next · H8 Lenders Submitted · H9 a package not sent · H10 "1
  lender fits" · H11 no lender hub · H12 numbers to type · H13 documents to go · H14 documents in, accept next · H15 the most cash is
  from the offers on the link · H16 a part with no data is dropped · H17 no contact: "the client" · H18 an ahead phase says when it
  opens.
- **Whole unit suite (under the lock):** **397 files, 9,599 tests passed, 0 failed.**
- **Funding e2e (under the lock, `.next` cleared first), on `d054f3e9`: 125 passed, 0 failed, 0 skipped (10.9 min)**:
  funding-deal 6, submissions 12, funding-money 8, funding-hq 4, document-link 9, client-messages 1, plans 27, and, since the page's
  generic branch was reshaped too, vault 4, authorizations 2, lenders 9, business-credit 3, proposals 18, business-audits 12,
  pipelines-tasks 10. Earlier runs this session: funding-hq's first test failed once on the h1 (a deal with no company showed its
  contact's name; fixed: the deal's own name), and one run stopped before its tests because the spec imported a client component
  (`JOINED_WORDS` moved to `src/lib/funding/submissions.ts`); one run's dev server failed to load the Google font at its first compile
  and was stopped and rerun with `.next` cleared. `npm run demo:reset` run after the e2e. Lock released.
- **Backup pushed:** `origin/feat/lane2-f1-6a` at `d054f3e9` (a new branch; no force, nothing else pushed).
- **Typecheck:** clean (`npm run typecheck`, `.next` cleared before). **Lint:** clean on every changed file. **gen:types:** no change
  (`database.types.ts` untouched; no migration).
- **Impeccable detector** on the new components: no findings.

## Concerns

1. **The deal page's current phase is `dealPhase`, not `clientPhase` alone.** §13.3 and §17.0 say the route comes from the records
   first, the stage only as fallback, "on the deal page's route as on the portal". Taken literally, a client who signed on the link
   (records: Apply done) on a deal staff moved to Matching would put the route at Documents and fold Lenders as a phase ahead, hiding
   Package for … . So the deal page uses `dealPhase`: records first (records ahead of the stage win, a phase they prove done hands over
   to the next), but a stage staff moved further on wins. `clientPhase` is exactly §13.3 for the portal (F1-5). Controller: confirm,
   or rule that the deal page must follow `clientPhase` too.
2. **A phase ahead of the current one opens when it holds something for a person** (an offer recorded while the file is still in
   Lenders), and every folded phase, ahead ones too, has Open. §17.0 names only phases behind the current one; without this an offer
   could not be published until the stage moved, and Request documents would be out of reach at Apply.
3. **200% text: the app shell's top bar** (the account email beside My tasks) runs past the edge at 1280 px with 200% text; that is the
   shell, not this page. The page's own content reflows (the headline card and the route are container queries, so 200% text stacks
   them); the 200% test checks the main column.
4. **The facts line has no "lowest cost" clause** and the cards have no "$0.34 per $1": cost per $1 is F1-2b's helper in lane 1's
   `offers.ts`, and "Most cash · Lowest total cost" under the cards is F1-6b's. "The most cash so far" uses today's net disbursed.
5. **The header button reads "Send a status update", not MC's "Email a status update".** Today's send path texts or emails; until F1-1's
   gate (texts only with the client's consent) is on feat, "Email" would not be true. Once it is: "Email a status update", or "Send …"
   when the contact agreed to texts.
6. **Not in the ⋮ yet:** Send the application to sign (F1-2d), Cancel reminders (F1-6b). Turn off the link stays on each link in phase
   2 (as today).
7. **Header line:** no "Dana Whitfield, owner" or "opened … by Maya Castillo": today's data has no contact role and the team has
   emails only. The line is pipeline · deal name · state · industry · opened date · "Stage: X, day N".
8. **Lane edges, each small:** `contact-sections.tsx` (in no lane's table) now exports `activityText`, the timeline's entry words, used
   by "The file so far" (Timeline's behaviour unchanged); `JOINED_WORDS` were added to `src/lib/funding/submissions.ts` (in no lane's
   list); `comparisonOffers` in lane 1's `offers.ts` is now unused by the app (left for F1-2b to drop or reuse).
9. **Shown as today's data allows:** phase 3 shows the six typed statement numbers with "Change the numbers" (Edit deal), never
   "Confirm"; Review never "needs you" until F1-3b; the Funded phase on a lost deal still reads "Opens when …"; the Apply stop is a tick
   when the route is past it even if nothing was signed on the link (its line says "Not signed yet").

## Screenshots

`C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine\design\built\f1-6a\`:
`documents-1440.png`, `documents-390.png`, `offers-1440.png`, `offers-390.png`, `funded-1440.png`, `funded-390.png`, `lost-1440.png`,
`lost-390.png`.

---

## Fix round 1 (EN654)

From `d054f3e9`, on `feat/lane2-f1-6a`. **Status: DONE_WITH_CONCERNS** (every I and m item and every choice (a) to (j) done and green;
no open failure; the concerns at the end are for the controller).

### Commits

| Hash | Subject |
|---|---|
| `c5c87cd3` | test(funding): F1-6a fix round 1 (EN654) failing first: passed stops, unknown stages, which records count, the new rows and the contact line |
| `518e6d9c` | fix(funding): F1-6a fix round 1 (EN654): passed stops, the records that count, the contact line, each lender's submissions in its row |
| `37d68ae7` | test(funding): F1-6a fix round 1 (EN654) e2e: passed stops, the headline's link pressed twice, each lender's submissions in its row |

`d054f3e9..37d68ae7`: 30 files, +1,423 / −634. Package: `task-f1-6a-package-fix-1.diff`.

### Findings

| Item | Done | Where |
|---|---|---|
| I1 offers counted as documents | An offer on the link is no item: `ITEM_KINDS` = document, stip, authorization. | `facts.ts` |
| I2 a fit that declined or holds the file | `fits` keeps a lender only when it fits, has not declined and holds no open submission here. Every lender declined: "N lenders declined. Find more lenders next." (action "See the programs to join"). | `facts.ts`, `headline.ts` |
| I3, (a) ticks over "Not … yet" | New state `passed`: a phase behind the current one ticks only when its records prove it (`proved`); otherwise a grey "passed" stop whose line says how it was passed ("Passed without a signed application", "Passed with nothing asked", "Passed with 1 of 3 accepted", "Passed with 0 of 6 numbers typed", "Passed with nothing sent", "Passed with no offer on the link"). Funded is done only when marked funded. | `phases.ts` `routeStops`, `headline.ts` `phaseLines`, `node.tsx` |
| I4, (b) needs-you vs current | Shapes differ: current has a 2 px brass outline ring, needs-you a filled amber badge with an alert icon, passed a grey filled ring, later dashed. Words: a "Now" or "Needs you" tag on the route line and the phase's area line. Each phase heading's name says its state: "Phase 4 of 6, Lenders, needs you: Who got the file". | `node.tsx` (`StateTag`, `STATE_WORDS`), `route.tsx`, `phase.tsx` |
| I5, (c) "Email Dana" | Links to `/contacts/<id>?channel=email#panel-message`; the contact page passes `channel` to the send form, which opens in email mode. | `funding-deal-view.tsx`, `contacts/[contactId]/page.tsx`, `request-payment.tsx` |
| I6, (d) the contact line | Reads the send gate's consent: the newest `consents` row for sms / transactional granted and `contact_dnd` sms off. In force: "Status updates may also go by text: Dana agreed on Nov 7, 2026." Otherwise "Funding updates go by email or a call. Dana has not agreed to texts." No contact: "No contact on this deal yet." The header button follows the same read: "Send a status update" with text consent, else "Email a status update". | `page.tsx` (second-round read), `facts.ts` `textsSince`, `headline.ts` `consentLine` |
| I7, (e) unknown stage | `clientPhase` with no record and an unknown stage gives `apply`, never closed. On the deal page an unknown stage falls back by `fileStagePhase`: lost kind none, won kind Funded, else the nearest known stage before it in the pipeline's order, else Apply. Tested both. | `phases.ts` |
| I8 `routeFacts` untested | `tests/unit/funding/route-facts.test.ts` (19 tests) and mutants F17 to F29. | |
| m1 an action works once | `useFragment` clears the hash with `history.replaceState` after opening, for phases and for More. | `phase.tsx` |
| m2 turned-down offer | "Dana turned down Harbor's offer. Find the next lender." (or "turned down N offers.") when every offer in hand was declined; action "See who fits". | `headline.ts` |
| m3 facts with no data | An ask of 0 or less is no fact; no contact reads "No contact on this deal yet." | `headline.ts` |
| m4 folded Documents | "1 of 3 accepted (Bank statements); ID and Lease to come." | `headline.ts` |
| m5 opens-when lines | Lost: Funded reads "Closed before funding."; the "once Dana has picked an offer" clause drops when Dana's pick is recorded. | `headline.ts`, `funding-deal-view.tsx` |
| m6, (h) money and dates | One style on the page: `$58,800`, `Nov 7, 2026` (`money()` and `dayWords`); offer cards strip `.00`; the ask and date fields in panels go through the same words. | `offer-cards.tsx`, `funding-deal-view.tsx` |
| m7 duplicated rules | `CLOSED_STATUSES` and `OFF_LINK_STATUSES` imported (phases, facts, submissions panel); `mostCash`, `cap`, `money` exported once from `headline.ts`; status lines built from `phaseLines`. | |
| m8 heading nesting | `Panel bare` (a named region, no heading) around Money and Readiness; `Section` takes a level, 3 inside More. | `node.tsx`, `contact-sections.tsx`, `page.tsx` |
| m9 tests that claim more | `funding-deal.spec.ts`: the headline's "Ask Dana" link (`#phase-lenders`) and "The full history" each pressed twice after folding (the m1 bug); `funding-money.spec.ts` checks for no form; the submissions unit test renamed; failing-first state committed (`c5c87cd3`). | |
| m10 page.tsx size | The lender branch is `FundingDealView` (server component); the page keeps the loading. | `src/components/funding/deal/funding-deal-view.tsx` |
| m11 `///`, `OtherItem` | Comment fixed; a lender not joined any more keeps "Open submission: …" and "Declined this deal". | `lender-match-panel.tsx` |
| m12, (j) phone sizes | At 390 the header buttons and the action buttons are full width and 44 px (checked in e2e: height ≥ 44, width > 300). Folded phases keep **Open** top-right in a grid at every width. | `record-header.tsx` `phoneFull`, `move-next-button.tsx`, `page-header.tsx`, `phase.tsx` |
| m13 small code | Both fixed. | `phase.tsx` |
| Look 2, (f) Phase 4 | Each joined lender's submissions fold into its row as one disclosure, "Answer, conditions, withdraw" ("Send the package" while packaged), holding today's `SubmissionItem`; the chip counts open conditions ("Conditions requested · 2 open"). A short "Other submissions" list only for lenders no longer joined. | `lender-match-panel.tsx`, `submissions-panel.tsx`, `submissions.ts` words |
| Look 4, (g) stage rail | `StageRail slim`: a thin line under the header, no card (labels for screen readers only). | `stage-rail.tsx` |
| Look 6, (i) offer cards | Stated rows, then one line "Not stated by the lender: fees, paying early, …"; published cards first. | `offer-cards.tsx` |
| Look 9 | More's button reads "Show more", the parts in its description. | `phase.tsx` |
| Look 7 (move "Move to …" into ⋮) | Not done: it was "consider", and EN654 did not choose it. | |

### Tests

- Failing first (`c5c87cd3`): `phases.test.ts`, `headline.test.ts`, `route-facts.test.ts`: **18 failed, 57 passed (75)**. After the fix:
  **75 passed**. `tests/unit/actions/submissions.test.ts`: 31 passed.
- Whole unit suite (under the lock): **398 files, 9,631 passed, 0 failed**.
- `npm run typecheck` and `npm run lint` clean, `.next` cleared first. No migration and no `database.types.ts` change.
- E2E under the lock (EN493, taken 2026-11-07T08:28:03-05:00 after waiting for lane 1's gate, released after the run), NODE_OPTIONS
  unset, `.next` cleared, on `37d68ae7`: **146 passed, 0 failed** (14.5 min): authorizations 2, business-audits 12, business-credit 3,
  client-messages 1, clients-contacts 7, document-link 9, funding-deal 9, funding-hq 4, funding-money 8, lenders 9, navigation 11,
  pipelines-tasks 10, plans 27, proposals 18, submissions 12, vault 4. Then `npm run demo:reset` (exit 0).
- Mutants: **32 new (F1 to F32), all killed**: phases F1 to F7, headline F8 to F16, facts F17 to F29, lender rows F30 to F32. F6 (an
  unknown won stage is Funded) survived the first run; a test with the won stage first in the order was added, then killed.

### Screenshots

Replaced in `design\built\f1-6a\` (1440 and 390): `documents-*`, `offers-*`, `funded-*`, `lost-*`. New: `passed-1440.png`,
`passed-390.png` (Brightline van, moved to Matching with nothing on record: three passed stops, Lenders current).

### Concerns

1. Shared components touched, each additive and off by default: `record-header.tsx` `phoneFull`, `page-header.tsx`
   `data-slot="page-actions"`, `move-next-button.tsx` `phoneFull`, `stage-rail.tsx` `slim`, `contact-sections.tsx` `Section level`,
   `request-payment.tsx` `channel`, `contacts/[contactId]/page.tsx` reads `?channel=email`, `collapsible.tsx` chevron now rotates only
   for its own `details` (`[details[open]>summary>&]:rotate-90`), which fixes nested disclosures showing open chevrons.
2. The contact line and the header button read today's `consents` and `contact_dnd` rows on the page; F1-1's loader can replace that
   read when it lands.
3. A passed phase is grey, not amber, even where the gap blocks the next step; whether a gap should "need you" is F1-6b's Missing band.
4. The dev server's warm-up twice failed to resolve next/font's Google font module ("Can't resolve
   '@vercel/turbopack-next/internal/font/google/font'"); a rerun with `.next` cleared passed. Environment, not this change.
