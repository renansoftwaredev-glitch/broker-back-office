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
