# Task F1-10 report: HQ and portal follow-ups (lane 2, EN743)

Implementer: fresh, lane 2 (`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, stack AI_CRM_Platform_Lane2, app 3200).
Branch `feat/lane2-f1-10` made at exactly `bd7b6747` (Merge F1-2g's gated head, `origin/feat/lane1-f1-2g-b`); no untracked file blocked the
switch, so nothing was moved. Setup: `npm ci`, `supabase db reset --local` (exit 0), `seed:packs` (exit 0), `demo:seed` (exit 0).
Backup: new branch `origin/feat/lane2-f1-10` pushed at `3f461875` (fast-forward, no force). feat, main and staging untouched.
Status: DONE for review, except bar (c), stopped on a lane 1 read (below), and M2's "only when it truly differs" (a lane 1 carry, below).

## Commits

| Hash | Subject |
|---|---|
| `cd0de9ef` | test(funding): F1-10 failing first: HQ numbers waiting, portal offer figures and What you signed, step 5's words, step 2's null, the band's one press for conditions, Review's flags and corrected numbers |
| `4c6947f0` | feat(funding): F1-10 the portal: offer figures as stated, What you signed with stop dates and the kept text, step 5's own words, step 2's null |
| `42c03c73` | feat(funding): F1-10 Funding HQ's numbers waiting to be confirmed |
| `58709dd3` | feat(funding): F1-10 the deal page: the vault counts, one press for the lenders' conditions, Review's flags and corrected numbers |
| `5a448eff` | test(e2e): C467 the call summary test's budget covers a full poll; C468 plans and proposals leave no second agency |
| `0a5ab44f` | test(funding): F1-10 end to end: offer figures, What you signed, step 5's words and the kept text, step 2's null, HQ's numbers waiting, the no-hub page for staff, the vault on the deal page, one press for conditions; Confirm again |
| `ac23528c` | test(funding): F1-10 the deal page's contact line reads Do not disturb from the loader (EN729), end to end |
| `6c3b9641` | test(e2e): F1-10 gate fixes: the file view's money as "$50,000", the application card by its title, a vault file's name, the folded consent line, Review's focus |
| `3f461875` | fix(funding): F1-10 the deal page's other submissions panel is keyed, so no React key warning names LenderMatchPanel (EN729, F1-6b concern 8) |

Package: `task-f1-10-package.diff` (`git diff bd7b6747..HEAD -- . ':!.superpowers' ':!.claude'`): 36 files, +1,262 -208. No migration, no
lane 1 file, no gen:types change. Files outside the brief's scope list, each lane 2: the deal page (`(deal)/page.tsx`,
`deal/funding-deal-view.tsx`, `band.ts`, `missing-band.tsx`, `review.ts`, `review-panel.tsx`) for EN729/EN731's items; `portal-footer.tsx`
(one type, C452); `tests/e2e/funding-deal.spec.ts`, `submissions.spec.ts` (expectations of the new money style), `users.ts` (C468's
helper); the named exceptions `calls-transcripts.spec.ts` (C467, one line), `plans.spec.ts`, `proposals.spec.ts` (C468).

## The bar, the carries and the release conditions, item by item

### Release conditions

- **C440, done.** What you signed shows "Stopped on {date}" (the client's calendar) from `PortalView.signed[].stoppedAt`, and a stopped card
  loses the agreed card's green rule (dashed grey; words and shape, not colour alone); no card ever says "in force". `signedCards`
  (`src/lib/funding/portal.ts`), `WhatYouSigned` (`portal-file.tsx`), `LINK_COPY.signedStopped`. Tests for granted, revoked, and
  revoked then granted again: unit `portal.test.ts` (3 cases), `portal-page.test.ts` (the page's mapping from the view), `portal-file.test.ts`
  (the card); e2e `funding-portal.spec.ts` "What you signed: a permission that stopped says so; given again, the new one does not"
  (a revocation naming the grant, then a new box agreed through the link's own route; 1440 and 390, axe).
- **C448, done.** Step 5 shows exactly portal signing's version 3 disclosure (`portalDisclosure(...).lines`, passed since EN724); the unit
  test now pins version 3, the lines, their SHA-256, and that "Ask for paper instead" is not on the page while the portal's own way to ask
  ("email … or call … to ask for paper instead") is; the e2e (`funding-apply.spec.ts`) still compares the shown lines' SHA-256 with the
  recorded consent. No code change was needed for C448 itself (EN724 landed it); the tests pass on the base too.
- **C460, done.** Step 5's Review answers now holds the application's own words as its PDF prints them (`composeApplication(...).text`,
  composed by the page exactly as the sign route composes it: owners and shares, "SSN: on file, ending 1234", "EIN: on file, …", the
  certification and the rest of the document), and the certification also stands above the signature, outside any fold. Going from step 4 to
  step 5 reloads the page's words (`router.refresh()` in a transition) and Sign and send waits until they are in, so answers saved on steps 2
  to 4 are what the page shows. A deal or applicant no longer there gives no words (the sign route answers CLOSED as before). Unit
  (`application-steps.test.ts`): every line of `signedApplicationText(document, boxes, disclosure)` is on the page; Review answers holds the
  document line by line in the PDF's order; Sign and send is disabled while waiting; `portal-page.test.ts`: the page passes the composed
  lines and `CERTIFICATION`. E2E (`funding-apply.spec.ts`): step 5 shows the owner line, both masked numbers and the certification outside the
  fold; after the sign, every line of `private.funding_application_texts` was in the page's words captured before Sign and send.
- **C463, done.** The deal page reads `deal_items_held` (item keys only, any member) and passes it to `missingItems`' `held`. E2E
  (`funding-deal.spec.ts`): the Review deal's three read statements keep "Business bank statements" off the Missing band, an ID stored by
  staff takes "A photo ID for each owner" off it; the same for staff without the vault grant.
- **C464, done.** The lenders' conditions not asked yet fold into one band press, "Ask Dana for these 3 lender items" (or the item's own name
  when it is the only one), which calls F1-2g's `askClientForStips` with all of them; no condition keeps a button of its own; an item already
  asked keeps Remind. The Send dialog previews the `stip_requested` email with the real count and lists the items. Unit (`deal-band.test.ts`):
  conditions of two lenders, keyed and title-only, in one action. E2E: three conditions of two lenders → one link holding the three, one
  approval, four queued messages (now and day 1, 3, 7) on one link each naming 3 keys, all three stips `asked_of_client`, three Remind
  buttons after. The Closing deal's single condition is now the band press "Ask Dana for a voided business check".

### The bar

- **(a) done.** Funding HQ's Needs you gains the numbers waiting card (`figuresCard`, `withFigures` in `src/components/funding/hq/words.ts`;
  HQ `page.tsx`): the file that has waited longest, "6 numbers wait to be confirmed since Nov 2, 2026." (the client's calendar), "1 more file
  waits." when more do, one action, Review the numbers → `/clients/{id}/opportunities/{deal}#phase-review` (the deal opens Review and focuses
  its heading). In §17.2's order (before a missing business address). Read only for a vault holder (G1; staff without it get none, and
  nothing of it in the page or payload); All processors keeps the chosen owner's deals (a lane 2 read of `opportunities.owner_user_id` for
  the waiting ids, as the route counts by owner). Unit `hq-page.test.ts` (4); e2e `funding-hq.spec.ts` "Needs you: the statement numbers …".
- **(b) done (C445, C462).** The file view's offer cards show F1-2b's figures: each number over the lender's own words ("as stated: …"),
  paired with the link's display rows by label (fees, holdback, rate or factor; the term's months over its words), the payoff ("Pays off your
  current advance") and the APR ("APR" or "APR estimate, as the lender states it") only when stated, money as "$58,800" (cents only when
  there are some; the lender's own words never cut). `OfferView` carries no commission or money-grant figure, so none can show; the e2e
  checks the HTML and the RSC payload. `offerRows` (`portal.ts`), `OfferLines` (`link-page.tsx`). Unit `portal.test.ts` (6),
  `link-page.test.ts`; e2e `funding-portal.spec.ts` "the offer cards: …" at 1440 and 390. The older (non-file) link page keeps its rows.
- **(c) NOT DONE: stopped, a lane 1 read lacks the data.** The closing line's "We read your bank statements for August to October; our
  team confirmed the figures on Nov 2" needs the months the saved reads cover and when the six numbers were confirmed. `PortalView`
  (`link_portal_view`) gives neither, and the brief (and F1-5's) say to stop rather than read around the link definers. What lane 1 would
  add: `link_portal_view` returns e.g. `statements: { first_month, last_month, confirmed_at }` (the newest-3 months the proposal uses, and the
  newest confirmation when all six are confirmed since the newest save or discard, else null), only while the deal is the link contact's,
  never a number. Lane 2's part after that is a few lines in `portal.ts` and the closing line.
- **(d) C440, (e) C441:** above / below. **(e) C441, done.** One Application card per signature (`PortalView.applications`, oldest first),
  View on the exact lines kept at sign, no "Text version" line; a signature from before the text was kept has no View. Unit `portal.test.ts`,
  `portal-file.test.ts`, `portal-page.test.ts`; e2e `funding-apply.spec.ts` after the sign (View holds the certification, the masked SSN and the
  e-records line).
- **(f) C448:** above.
- **(g) C452, done.** Step 2's preferences save asks only its held boxes and sends null for the other question (`step2Preferences` in
  `apply/held.ts`); `recordAfterSave` leaves a question sent as null as it is on record. Unit `apply-steps.test.ts`; e2e
  `funding-apply.spec.ts` "C452: …": email marketing granted on record, the person unsubscribes while the page is open, step 2 unticks its texts
  box: the save posts `{ emailMarketing: null, texts: false }`, no email-marketing grant is written, the unsubscribe stays the newest row.
- **(h)** axe at 1440 and 390 on every new screen in the e2e (offer cards, What you signed, step 5, the application's View, the HQ card at
  1440, the no-hub page, the deal's one press at 1440 and 390); no sideways scroll at 390 (and the file view's existing 320 px and 200% text
  test passes with the new rows); 44 px phone buttons (portal and band checks); every new word through `claimProblems` (unit and e2e); no
  tool or vendor name, no promised result, no state rule.

### Added items

- **C458, done.** E2E (`funding-hq.spec.ts`): the lender hub off, staff without the money grant: "Funded this year" counts "1 file", the
  funded list has no Funded column, and no "$50,000", "$5,000", "Fees outstanding" or `funded_cents` in the HTML or the RSC payload; Dave
  (positive control) gets "$50,000". The plan row is put back in a `finally`. The `money={true}` mutant on the page's `FundedFiles` dies.
- **C462:** done in (b) (paired by label; no lane 1 change needed).
- **EN729:** the contact line reads Do not disturb from F1-1's loader (`consents.dnd`); the page's own `contact_dnd` read is gone (e2e: texts
  agreed, then Do not disturb on → "Funding updates go by email or a call. Dana has not agreed to texts."). **Concern 8 (React key
  warning):** reproduced in `submissions.spec.ts` on this branch before the fix (5 browser warnings "Each child in a list should have a unique
  key prop. Check the render method of `LenderMatchPanel`. It was passed a child from FundingDealView.", when a submission's lender is no
  longer in the list); the server-made Other submissions panel now has a key; the same spec shows none after (`3f461875`).
- **N4, done.** Once the numbers are confirmed, a later read brings back only the flags across files it made new: compared with the flags of
  the reads the newest confirmation rests on (rebuilt from their periods); when those cannot be rebuilt (one read again since), every flag
  across files counts. While a flag waits, each confirmed number offers **Confirm again** (keeps its value and note), so Review is never
  amber with only Correct to press. `flagsToLook` (`review.ts`), `FigureRow` (`review-panel.tsx`). Unit `deal-review.test.ts` (4),
  `review-panel.test.ts` (4).
- **M2 (rest), done in part.** A corrected number whose reads cannot be rebuilt (a read behind it read again, or its new read still waiting)
  no longer says "Changed": it says "A statement behind it was read again since it was corrected on Nov 3, 2026", keeps its corrected value
  and offers Confirm again and Correct. It is not called changed when it is not; but it still asks for a look even when the new read is the
  same, because the proposal at confirm is not kept anywhere lane 2 can read (only in `audit_log`, admins only). Code comment `shortcut:`.
  For "Changed only when it truly differs", lane 1 would keep the confirmed proposal on `statement_figures`. Unit `deal-review.test.ts` (3).
- **C467, done (named exception).** `calls-transcripts.spec.ts:87` gets `test.setTimeout(90_000)`; its wait for the "AI summary" heading
  already had its own 45 s timeout; nothing else in the file. Passed in both runs (12.2 s in run 1).
- **C468, done (optional).** `plans.spec.ts` and `proposals.spec.ts` remove their agency in `afterAll` by the owner's memberships too
  (`deleteAgenciesOf`, `users.ts`), so a beforeAll that timed out before it knew the agency's id leaves none behind. Both specs 45/45; only
  "E2E Agency" and "Trifecta Demo" remain afterwards.
- **C469 (recorded, not chased):** see the gate.

## Tests

### Failing first (`cd0de9ef`)

35 of 179 failed in the 8 files written first: `portal` 11/44, `portal-file` 2/11, `portal-page` 2/11, `application-steps` 3/16,
`apply-steps` 3/16, `hq-page` 4/31, `deal-band` 5/25, `deal-review` 5/25. The C448 checks passed on the base (EN724 landed the code). Written
with the code: `review-panel.test.ts` (Confirm again): 2 of 4 fail against `bd7b6747`'s panel. E2E steps were written after the code (not run
failing first); their e2e mutants are below.

### Mutants (one per rule; each alone, the file restored from HEAD; all killed)

Unit, 27/27: C440 (stop date dropped), C440-card (stop line not drawn), C441 (kept text dropped), C445-numbers (no pairing), C445-term (term
words dropped), C445-payoff, C445-apr-basis, C445-money-style, C445-cheque (old rows on the cheque), C448 (a disclosure line dropped),
C460-document, C460-certification, C460-waiting, C460-page (no words passed), C452-step2 (page load's answers again), C452-record (null read as
revoked), a-href, a-order, a-zone (UTC day), C464-fold, C464-collect, N4 (every cross-file flag again), N4-rebuild, M2 (Changed again),
M2-kept, again (no Confirm again while a flag waits), again-recheck.
E2E, 5/5: C463-held (no `held` passed), EN729-dnd (Do not disturb dropped), C464-one-call (only the first condition sent), C458-money
(`money={true}` on the no-hub list), a-owner (All processors ignored).

### Gate (EN501, EN688; lock `lane2 F1-10 2026-11-10T02:06:58Z`, taken with noclobber, held without a gap, removed (mine) 03:38:21Z)

| Run | Result |
|---|---|
| whole unit, under the lock (02:07:05Z-02:07:50Z; again after the last commit 03:37:32Z-03:38:16Z) | 439 files, **10,158/10,158** both times |
| typecheck (`.next` cleared, after the last commit) | exit 0 |
| lint | 0 errors; the 2 known warnings in untracked `.superpowers/.../mock-src` files |
| e2e run 1, `--workers=1` (02:08:05Z-02:17:41Z): funding-portal, funding-apply, document-link, submissions, authorizations, funding-deal, calls-transcripts | 40 passed, 3 failed, 13 did not run (serial files after a failure) |
| funding-deal alone (02:18Z-02:21Z) | :476 Review passed (load flake, below); my new test failed (a test bug: a vault file name the check refuses), fixed |
| funding-deal alone 2, 3, 4, then `-g C463` (02:22Z-02:34Z) | test-side fixes (strict-mode match on the consent line; the line in a folded phase); run 3 was a setup error (next/font fetch, webServer timeout), retried; `-g C463` 1/1 |
| funding-apply alone (02:43Z-02:46:30Z) | 5/5 (after the application card's locator fix) |
| submissions alone (02:46Z-02:49:56Z) | 12/12 (after the money style expectation) |
| funding-hq `-g` Dave's path + my two tests (03:07Z-03:09:33Z) | 3/3 |
| **final run**, `--workers=1` (03:18:55Z-03:27:25Z), the same seven files | **56/56**: funding-portal 9, funding-apply 5, document-link 9, submissions 12, authorizations 2, funding-deal 17, calls-transcripts 2; no key warning |
| funding-hq whole, alone (03:27Z-03:29:43Z) | 1 passed, **1 failed: `:401` (was `:392`) at "Next lender to join" = C469**, 7 did not run (serial) |
| funding-hq, every test runnable without `:401`'s state, `-g` (03:30Z-03:32:15Z): `:168`, `:522`, `:538`, `:586`, `:644`, `:696` | **6/6** (`:473` and `:595` need `:401`'s seed, as in EN742's settle) |
| plans + proposals (C468), `--workers=1` (03:32Z-03:36:08Z) | **45/45** (plans 27, proposals 18); no second agency left |

C420: after every run the tracked screenshots it rewrote were restored with `git checkout --` (21 after run 1, 14 after the deal runs, 33
after the final run, and each smaller run's); nothing of `.superpowers/` staged.

**Failures in run 1, and what each was:**
- `funding-apply.spec.ts:194`: my new step's locator matched two "View" summaries (the sharing box's title holds "application"); the C460
  comparison before it had passed. Test fix (`6c3b9641`); the file passed 5/5 alone and in the final run.
- `funding-deal.spec.ts:476` Review: the `toPass` window after FN008 under load (the page showed both numbers confirmed at the end). **Load
  flake**: passed alone at once (02:21Z) and in the final run.
- `submissions.spec.ts:418`: it looked for "$50,000.00" on the client's cheque; the file view now writes "$50,000" (bar (b)). Expectations
  changed in `submissions.spec.ts` (and the same in `funding-hq.spec.ts:338`); 12/12 alone and in the final run.

**Flakes (EN688):** `funding-deal.spec.ts:476` (run 1, 21.6 s; alone at once: passed). **Setup errors:** funding-deal alone 3 (next/font fetch,
webServer timeout; retried), and one e2e mutant run (`a-owner` with `-g` that skipped Dave's path, so the client did not exist; rerun right).

**C469:** `funding-hq.spec.ts:401` failed in the 00:00Z-06:00Z window at "Next lender to join", the known brokerFigures UTC-day bug; it is
the only funding-hq failure; not chased.

## Screenshots (`LEDGER\design\built\f1-10\`, copied from the lane 2 run)

`offers-1440.png`, `offers-390.png` (the cheques with the new rows), `signed-stopped-1440.png`, `signed-again-1440.png`, `signed-again-390.png`
(What you signed), `step-5-document-390.png` (Review answers open with the document, the certification by the signature),
`signed-application-390.png` (the application's View after the sign), `hq-numbers-waiting-1440.png`, `hq-numbers-waiting-390.png`,
`hq-no-hub-staff-1440.png`, `deal-conditions-one-press-1440.png` (the Send dialog for three conditions), `deal-conditions-asked-390.png`.

## Not tested

- Bar (c) (not built). M2's "truly differs" (needs lane 1).
- `funding-hq.spec.ts:473` (All processors) and `:595` (390 px, 200% text, 24 px, axe on HQ) in this window (C469); my HQ card was checked
  for axe at 1440 and for fit at 390, not at 200% text.
- Confirm again pressed in a browser (unit-rendered only); N4 and M2 in a browser.
- Screen readers; 200% text on step 5's document and the deal's band press specifically.
- The whole e2e suite, build, test:db (EN501; no SQL changed).

## Concerns

1. **(c) is stopped** on a lane 1 read (above). Release conditions do not depend on it.
2. **M2:** a corrected number read again always asks for a look ("A statement behind it was read again since …"), never says Changed; only
   lane 1 keeping the confirmed proposal (`statement_figures.proposed`) lets it say Changed only when the new read truly differs.
3. **Step 5's document** is the PDF's flat lines in Review answers; its section headings ("The business", "Owners and shares") read as plain
   lines, since lane 1's `applicationText` does not mark them. A heading style needs lane 1 to give the sections, or a rule here that
   matches lane 1's words.
4. **C460 edge:** the page reloads the words when step 5 opens; answers changed in another tab while step 5 stays open are not reloaded (the
   sign route still keeps what it composes, so View and the PDF agree, but the page would lag).
5. **The application's View** shows the whole kept text (document, boxes, disclosure, small print) inside one small card: long, but exact.
6. **Dead-link conditions (N1):** the band still says to set a title-only condition back to Requested; F1-2g's `stip_ask_client` now re-asks
   such a condition, so the band could fold it into the press. Not changed (outside the brief; a refusal of one would refuse the whole press).
7. **Money style:** the file view's money now drops ".00" (MC's "$58,800"); the older link page keeps cents.
8. `3f461875`'s message says the 5 warnings were "on bd7b6747's code"; they were seen on this branch before the fix (the same F1-6a code path
   the base has). Not amended.
9. The portal's fee line on each offer ("Our fee, as you agreed on …", §13.2) is not built; it is not in the bar and needs the fee terms'
   scope on the link.

## Fix round 1 (EN745)

Same implementer, lane 2, from `3f461875`. Read `task-f1-10-review.md` in full and the coordinator's ruling. Lane 2 files only; no lane 1
file, no migration, no gen:types change. M1 is carry C472 (lane 1, F1-2h), "Our fee, as you agreed" carry C473 (F1-8); M6 accepted as ruled
(no code change).

### Commits

| Hash | Subject |
|---|---|
| `5df9b3f2` | test(funding): F1-10 fix round 1 (EN745) failing first: no Ask per condition, the press across lenders and 20 at a time with the email's count, one waiting rule with HQ, Confirm and Confirm again |
| `69408ef4` | fix(funding): F1-10 fix round 1 (EN745): lender conditions asked only by the band's one press, one waiting rule with HQ, Confirm beside Confirm again |
| `e741b1e8` | test(funding): F1-10 fix round 1 (EN745) end to end: conditions only through the band, across lenders; numbers back for a check on the deal page and in HQ alike; the HQ card's phone action |
| `cfe03fc0` | test(e2e): F1-10 fix round 1 gate fixes: the Review test waits on each number's own row; the later read uses a statement of its own |
| `159d03ef` | test(e2e): F1-10 fix round 1: the Review test's two rows as two locators (typecheck: no possibly-undefined array item) |
Package: `task-f1-10-package-fix-1.diff` (`git diff 3f461875..HEAD -- . ':!.superpowers' ':!.claude'`): 14 files, +432 -200; new head `159d03ef`, backup `origin/feat/lane2-f1-10` fast-forwarded `3f461875..159d03ef` (no force).

### Each item

- **I1 (C464), closed.** `StipsList` (`src/components/funding/stips-list.tsx`) has no "Ask the client" any more. It is rendered only on
  the funding deal page (through `SubmissionsPanel`, whose only caller is `FundingDealView`), so no other pack's page changes. While a
  condition waits to be asked the list says "Ask Dana for these from Missing, at the top of the page: one press asks for every condition not
  asked yet."; Delete and Change stay. The band's press is the only way to ask a lender condition, through the Send dialog. Unit
  `stips-list.test.ts`; e2e `funding-deal.spec.ts` (no "Ask the client" anywhere in Lenders, which points to Missing) and
  `submissions.spec.ts` (the two tests that pressed the per-condition Ask now ask through the band: one with the deal's open link, one
  with no open link, where the press makes a new link and the approved chain of four goes on it).
- **Concern 5, closed.** A condition asked only on a link no longer open (its stip `asked_of_client`, its item not asked, nothing received)
  goes into the press, keyed or title-only (F1-2g's `stip_ask_client` asks it again); its card says "Asked on a link that is no longer
  open · for Bayview"; the "set the condition back to Requested in Lenders" advice is gone. Unit `deal-band.test.ts`.
- **M2, closed.** The press carries every open condition of an item's key across lenders (`requested`, or `asked_of_client` on a dead link),
  one entry per item (`AskStip { ids, key, title }`). E2E: Harbor and Third Lender both ask for a voided check; the press asks four
  conditions for three items, four requests on one link, one chain of four messages naming three keys.
- **M3, closed.** `stipsBatch` takes items while their conditions fit in 20 (`askClientForStips`' limit); the press reads "Ask Dana for the
  first 20 of these 23 lender items", sends those, and the status line says "3 more lender items wait: press again to ask for them."; the
  press stays on the band for the rest. Unit.
- **M4, closed.** The Send dialog's lenders email lists and counts what the send will fill (`approvedState` over
  `client_message_link_items`): every condition of the press's keys still open on the link (needed or replace, its stip not received),
  the ones asked before first, then each condition asked now, one per lender (`stipsEmail`). Unit; e2e "needs 4 more items" with four
  items listed.
- **I2, closed.** The deal page's Review reads waiting numbers by Funding HQ's own rule: `review()` calls lane 1's `figuresWaitingFrom` on
  the deal's read and confirmation rows, and a number waits while its confirmation is older than the newest read saved or discarded. HQ's
  card and the deal page therefore count the same numbers. The N4-era path "Confirm again on a confirmed number while a flag waits" is gone:
  under this rule a confirmed number can no longer coexist with a flag of a later read (`flagsToLook` keeps N4's new-only counting).
  Unit `deal-review.test.ts` runs both against the same rows in six cases (none confirmed; all six after the reads; a later read that
  moves nothing; all six corrected then Read again; two after and four before the newest read; a read still waiting) and checks every
  waiting number has something to press. E2E: a later read brings all six back on the deal page ("6 to check") and HQ's card ("6 numbers
  wait"); after Confirm again on one, both say five.
- **I3, closed.** A number back for a check keeps the value confirmed then as its large number and shows "The statements now give $X" (or
  "no number"), with **Confirm** (the statements' number; its accessible name carries that number) and **Confirm again** (the kept value and
  its note, stamped against the new read; shown only when the two differ). Never a silent stamp of a stale correction. Unit
  `review-panel.test.ts` (both buttons; the same number: Confirm only; no number now: Confirm again only), `deal-review.test.ts`; e2e: the
  corrected NSFs show 2, "The statements now give 1", both buttons; Confirm again keeps 2, corrected, with its note, confirmed after the new
  read.
- **M5, closed.** "Statements read or removed since it was confirmed (or corrected) on Nov 3, 2026", true for a read again, a new read and a
  statement only disposed of. Unit (a disposal with no new read: the same words, "no number").
- **M6, ruled (no code change).**
- **M7, closed.** The HQ card's action at 390 is now checked for 44 px (e2e); it was 32 px, so `src/components/attention-list.tsx`'s
  Needs you actions are 44 px below md (§17.7; Agency HQ's list gets the same, nothing else changes). Confirm again, N4 and M2 are now
  pressed in a browser (the e2e above); the C464 e2e looks at Lenders.

### Failing first (`5df9b3f2`)

17 of 66 in 4 files: `deal-band` 7/28, `review-panel` 3/5, `stips-list` 1/2, `deal-review` 6/31.

### Mutants (each alone, its test file run, the file restored from HEAD; all killed)

Unit 10/10: concern5-dead (a dead-link condition not asked), M2-across (one condition per item), M3-limit (25 a press), M4-email (only
this press's titles), I2-rule (only corrected numbers come back), I3-now (no number shown now), I3-confirm (no Confirm on a number back for a
check), I3-again (no Confirm again), M5-words ("read again"), I1-ask-back (stips-list.tsx as it was at `3f461875`). E2E: 1/1, M7 (the attention list's phone height removed: the HQ card's action measured 32 px, the 44 px check fails).

### Gate (lock "lane2 F1-10 fix 1 …", taken with noclobber, held without a gap in each session, removed (mine) at the end of each)

| Run | Result |
|---|---|
| whole unit, under the lock (04:06:40Z-04:07:22Z) | 440 files, **10,170/10,170** |
| e2e run 1 (04:07Z-04:09:28Z): funding-deal, funding-portal, funding-apply, submissions, client-messages | setup error: next/font fetch, webServer timeout; nothing ran; retried |
| e2e run 2 (04:09Z-04:16:26Z), the same five | 36 passed, 1 failed, 8 did not run: funding-deal `:476` Review, a race in this round's new lines (it waited for "one Confirmed by" in the revenue card, which the stale average satisfied before the refresh); test fixed |
| funding-deal alone (04:16Z-04:19:09Z) | 11 passed, 1 failed (the new I2/I3 test's insert hit `statement_reads_live_idx`: the statement already had a live read; test fixed), 6 did not run |
| funding-deal alone (04:19Z-04:22:44Z) | **18/18** |
| **final run** (04:23:09Z-04:30:55Z), the same five | **45/45**: funding-deal 18, funding-portal 9, funding-apply 5, submissions 12, client-messages 1; no key warning |
| typecheck (`.next` cleared) | first exit 2: the e2e's destructured locators (`noUncheckedIndexedAccess`), fixed in `159d03ef` (two locators, same behaviour); then exit 0 |
| lint | 0 errors, the 2 known warnings (untracked mock-src) |
| funding-hq, the runnable set `-g` (lock 04:33:28Z-04:41:56Z, 04:33Z-04:35:46Z): `:168`, `:522`, `:538`, `:586`, `:644`, `:697` | **6/6** (the card's action 44 px at 390) |
| funding-deal alone on the final head `159d03ef` (04:38Z-04:41:45Z) | **18/18** |
| **funding-hq whole**, after Merge F1-2g's settle released the lock (lock 06:07:53Z-06:11:04Z; run 06:08Z-06:10:58Z) | **9/9**, `:401` included (past the C469 window) |

C420: after every run the screenshots it rewrote were restored with `git checkout --` (33 after the final run, 17 after the HQ set and the deal rerun, 9 after funding-hq whole).
Lock sessions (mine, noclobber, each removed by me): 04:06:40Z-04:31:48Z, 04:33:28Z-04:41:56Z, 06:07:53Z-06:11:04Z (taken after lane 1's "Merge F1-2g settle 2", 06:05:01Z, released it).
**Flakes:** none this round. **Setup errors:** run 1 (next/font fetch).

### Release conditions re-checked

- **C440, C448, C460:** unchanged code this round; funding-portal 9/9 and funding-apply 5/5 in the final run.
- **C463:** unchanged; its e2e passed in funding-deal 18/18.
- **C464:** now met on the whole deal page: no per-condition Ask anywhere (unit and e2e), the band's one press asks every open condition of
  the deal (dead-link ones and other lenders' of the same key included), 20 at a time, one link and one chain; the dialog shows the email as
  sent.

### Screenshots (added to `LEDGER\design\built\f1-10\`)

`deal-recheck-1440.png` (Review with the numbers back for a check, the corrected NSFs with Confirm and Confirm again); the earlier ones
regenerated by the runs (`deal-conditions-one-press-1440.png` now shows four conditions for three items).

### Not tested

- Screen readers; 200% text on the Review card's new line.
- M3 with more than 20 real conditions in a browser (unit only).

### Concerns

1. The per-condition Ask is gone everywhere it existed (only the funding deal page rendered it). A deal without the lender hub shows no
   Lenders list, so nothing changes there.
2. Two lenders' conditions of one key are two requests on the link, so the client's email lists that title twice ("A voided business check,
   A voided business check"); the preview shows the same. Lane 1 could word repeated titles once with "(2 lenders)".
3. Under the one rule, a later read that moves nothing brings every confirmed number back for a check (HQ's rule since F1-3b); each has
   Confirm (same number) one press away. If the controller wants fewer presses, lane 1 keeps the proposal at confirm (C472's neighbour)
   and both pages change together.

## Fix round 2 (EN747)

Ruling EN747 after the re-review (task-f1-10-rereview.md, verdict ready to merge): four small lane 2 fixes before the merge. Failing tests
first, then the fix; one mutant per rule, each killed. Branch `feat/lane2-f1-10`, from 159d03ef.

### Commits

- 40bbe116 test(funding): F1-10 fix round 2 (EN747): failing tests for N1 to N4 (unit: 8 failed, 29 passed in deal-band, review-panel
  and stips-list; e2e expectations in funding-deal.spec updated)
- 22adb76d test(funding): F1-10 fix round 2 (EN747, N1): the press's one condition is a live lender's (deal-band: 4 failed, 26 passed)
- 73845e78 fix(funding): F1-10 fix round 2 (EN747): one request per item, numbered Review buttons, live conditions in the preview, the
  hint only with a press

### The items

- **N1 (stopgap): done in lane 2; one part stopped, carry C474.** When two lenders ask for the same item, the band's press now puts ONE of
  their conditions on the link (`band.ts`: `toAsk` keeps one condition per item, and only a live lender's, because `stips_ask_client`
  refuses a declined or withdrawn submission's condition and the press is all or nothing). The link then holds one request per item
  key: the client sees one card, the email counts the document once, and one upload stops the reminders.
  **Stopped:** "mark both conditions asked" cannot be done in lane 2. The other lender's condition stays Requested. `stips_ask_client`
  marks only the conditions it puts on the link, and `saveStip`'s statuses (lane 1, `STIP_SET_STATUSES`) do not include
  `asked_of_client`, so lane 2 has no write that marks it. Staff mark it received by hand when the upload comes in. Carry C474 (lane 1):
  when a key's request is on the link, mark every open condition of that key asked (or hang the second condition on the request already
  there), and on upload mark them all received.
  - Unit (deal-band): "N1: Harbor and Bayview both ask for a voided check" (one card, the press `[{ ids: [10] }]`, `stipsEmail` gives the
    title once); "N1: Harbor declined: the press asks Bayview's voided check, never Harbor's"; the I3/C464 case now expects `ids: [4]`.
  - E2E (funding-deal, the C463/C464 test): Harbor and Third Lender both ask for a voided check, plus Harbor's landlord letter and Third's
    March-dip letter. The dialog says "needs 3 more items" and lists 3. The link holds one request per item key (landlord_letter 1,
    other 1, voided_check 1). One chain: 4 messages, 1 link, 3 keys, person approval. 3 conditions asked_of_client, 1 Requested. One
    voided-check card, 3 Remind buttons.
- **N2: done.** Review's buttons name the number they take: "Confirm $84,200" (the number the statements give now, or the proposal) and
  "Keep $82,000" (the kept correction; the button was "Confirm again"). Accessible names start with the visible words ("Confirm $84,200
  for Average", "Keep 2 for NSFs, last 90 days"), so WCAG 2.5.3 label-in-name holds. Unit (review-panel, 4 cases): Confirm and Keep each
  named; the same number gives Confirm only; no number now gives Keep and Correct; nothing confirmed gives Confirm with its number. E2E
  names updated in funding-deal (the Review test and the I2/I3 test); the I2/I3 test also checks the visible text "Confirm 1" and "Keep 2".
- **N3: done.** The Send dialog's list leaves out conditions of ended submissions, as the email does: `BandStip.ended` (from
  `submissionEnded` in missing.ts, set in funding-deal-view), and `stipsEmail` skips an ended condition's open request. Unit (deal-band):
  "N3: an open condition of an ended submission is not in the email, nor in the preview".
- **N4: done.** A submission's condition list says "Ask Dana for these from Missing ..." only when Missing's press holds one of its
  conditions: funding-deal-view passes the press's ids (`band.askAll.stips`) to SubmissionsPanel, which passes them to StipsList. No
  press (no contact, deal not open, item already on the link) means no hint. Unit (stips-list): "a condition the band's press does not
  hold: no line pointing to it" (press `[]` and `[3]`). E2E: after the press, Lenders shows no hint (Third's voided check is still
  Requested, but no press holds it).

### Mutants (one per rule, all killed)

N1-one (every condition back in the press): deal-band 2 failed. N1-live (an ended lender's condition allowed): deal-band 1 failed.
N3-ended (ended conditions back in the email list): deal-band 1 failed. N2-confirm (visible "Confirm" alone): review-panel 3 failed.
N2-keep (visible "Keep" alone): review-panel 2 failed. N4-press (the hint on any Requested condition): stips-list 1 failed.

### Gate

All under the lock "lane2 F1-10 fix 2 2026-11-10T06:23:35Z" (taken 06:23:35Z, released 06:31:40Z, no gap), on 73845e78:
- Unit, the whole suite once: 440 files, 10,173 of 10,173 passed.
- E2E (--workers=1), funding-deal.spec and submissions.spec in one run, 06:23:39Z to 06:29:27Z: 30 passed, 0 failed, 0 flaky, no
  reruns needed.
- Typecheck (`npm run typecheck`: next typegen and tsc, .next cleared first): clean.
- Lint (`npm run lint`): 0 errors; 2 warnings, both in `.superpowers/.../design/mock-src/partners.mjs` (not this round's files).
- C420: the run changed 24 tracked screenshots (f1-5a and f1-6b under .superpowers); all 24 restored with `git checkout --`, none
  committed. The tree had no tracked change after.
- Pushed: origin/feat/lane2-f1-10 fast-forward 159d03ef..73845e78.

### Not done or not checked

- C474 (lane 1): the second lender's condition of a key is not marked asked; staff mark it by hand until then.
- Screenshots: the run took three f1-10 shots again (untracked in lane 2, so not a C420 restore), copied to the ledger's
  designuilt1-10\: deal-recheck-1440 ("Confirm 1" and "Keep 2"), deal-conditions-one-press-1440 (the dialog: 3 lender items, "needs
  3 more items", the voided check once), deal-conditions-asked-390.
- Not re-run this round: funding-hq, funding-portal, funding-apply and client-messages e2e (EN747 scoped the gate to funding-deal and
  submissions; this round touched no file those pages render apart from SubmissionsPanel and StipsList, which submissions.spec covers).
