# Task F1-8: the funding demo and the lane 2 follow-ups (EN753): report

**Status: DONE for review, except C473 (stopped: the lane 1 read it needs is not on the link view).** Lane 2, branch `feat/lane2-f1-8` from
`a3c57068` (Merge F1-2h), head `1a0037aa`, backup `origin/feat/lane2-f1-8` (fast-forward pushes only). Nothing pushed to feat, main or staging.
No ledger file committed. One untracked ledger file blocked the checkout and was moved, not deleted:
`design/built/f1-10/deal-recheck-1440.png` to `C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\f1-8-untracked\design\built\f1-10\`.

## Commits (oldest first)

| Commit | Subject |
|---|---|
| d280e6dd | test(funding): F1-8 the Review deal's statement months follow the client's month |
| 97de3f89 | test(funding): F1-8 C472 failing first: step 5 posts the hash of the lines it shows |
| 2bb788d7 | feat(funding): F1-8 C472 step 5 posts the hash of the lines it shows; a changed page loads them again |
| 836620c7 | test(funding): F1-8 C474 failing first: every live condition of a key in the press, each key once in the email |
| aac4fb1d | feat(funding): F1-8 C474 the press passes every live condition of a key; the Send dialog counts each key once |
| e7e93c23 | test(funding): F1-8 C470 failing first: the closing line names the months read and the day confirmed |
| 1a68249b | test(funding): F1-8 the portal page passes the hash of the lines it renders and the statements line |
| 7c8d213b | feat(funding): F1-8 C470 the portal's closing line names the months read and the day the figures were confirmed |
| 17aa54ad | test(funding): F1-8 C471 failing first: Changed only when the statements now give another number |
| ebbdbdee | feat(funding): F1-8 C471 Review says Changed only when the statements now give another number |
| 7f2c7159 | test(funding): F1-8 C475 Stopped on is expected on the revocation's own day in the client's zone |
| 67cb4c68 | test(funding): F1-8 C472 the waiting case renders step 5 with its hash and onChanged (typecheck) |
| c498d3cd | test(demo): F1-8 failing first: the funding desk's records for every F-1 screen |
| 2185aa9d | feat(demo): F1-8 the funding desk's sample records in the demo plan |
| b2bbb582 | feat(demo): F1-8 the seed writes the funding desk: every F-1 screen lit by sample records |
| a9ccc1f2 | fix(demo): F1-8 no state rules in the demo; earlier files funded through Example Capital's submissions |
| 99a19276 | test(e2e): F1-8 the funding demo, screen by screen, and demo:reset leaving nothing |
| 44859809 | docs(demo): F1-8 the funding walk-through |
| 1a0037aa | test(funding): F1-8 C470 the closing-line case stores its statements as the vault names them |

Package: `task-f1-8-package.diff` (`git diff a3c57068..HEAD -- . ':!.superpowers' ':!.claude'`): 25 files, +1,306 -82.

## Each item and where it is met

1. **funding-deal.spec.ts:188-190 (urgent, before 2026-12-01 06:00Z): met, d280e6dd.** The Review deal's three reads are the 3 months before the
   client's month (Chicago), the NSF date sits in the middle one, the later read (I2) is the month before them, and every month and date the
   test expects is worked out from them (across a year end too). The C463 case (`:659`) holds in December. Passed in the gate (18/18).
2. **C472: met (lane 2's line).** `page.tsx` builds the application's lines and the disclosure once, renders those very arrays and passes
   `shownHash(document, disclosure)`; the sign form carries it as a hidden `shown` and posts it with Sign and send. On 409 `CHANGED` step 5
   says "This page changed. Check the application again, then sign." (`LINK_COPY.signChanged`: the page loads the lines again by itself, so
   it does not say "Reload it") and reloads them, Sign and send waiting until they are in. Unit: application-steps (form carries the hash),
   portal-page (the hash is of the very lines rendered); e2e funding-apply (staff change the use of funds after the page loaded: refused,
   nothing written, lines reloaded, the next press posts exactly `sha256(JSON.stringify([lines, disclosure]))` of what the page shows).
   **Lane 1 carry:** the route can now require `shown`.
3. **C474: met.** The `.slice(0, 1)` stopgap is gone: the press passes every live condition of the item (requested, or asked on a dead link;
   an ended submission's never). `stipsEmail` lists one line per request as the email does: an item once however many lenders asked, nothing
   more for a key already open on the link, each title-only item its own line. e2e (C464 case): all four conditions asked, the second voided
   check's `shared_request_id` is the first's request, the dialog still says "needs 3 more items".
4. **C470: met.** `statementsLine` (portal.ts) from `portal.statements`: "We read your bank statements for August to October; our team
   confirmed the figures on Nov 2." A run is a range, a gap is named month by month ("July, August and October", M3), years appear only
   across a year end, the day is `portalDate` in the client's zone, no confirmed part while `confirmedAt` is null, no line with nothing read.
   The file view shows it before the count, in one closing line. Unit portal, link-page, portal-page; e2e funding-portal (a gap, then a
   run, then six figures confirmed; the date read back from the written instant).
5. **C471: met.** The deal page reads `statement_figures.proposed`; a number back for a check says "Changed since it was confirmed on …"
   only when the statements now give another number than that proposal; the same number keeps "Statements read or removed since …" and the
   panel says "The statements still give …"; null keeps today's words. Every such number still waits (HQ's rule, I2). e2e: the two existing
   rechecks now read "still give"; a second account's statement for the newest month makes the average Changed ($94,200) and leaves the
   lowest month the same.
6. **C473: NOT built (stopped).** "Our fee, as you agreed" needs, per offer, whether a fee will be billed (`noFeeReason`: the offer's
   product, the deal's SBA flag, the lender's `extra_client_fee_allowed`) and the fee terms as numbers (to work out "about $1,800 if $60,000
   is funded"). The portal's view has neither: `OfferView` carries no product and no lender bar, and the fee consent reaches the page only as
   words (`describeScope`). The F1-10 review said lane 1 gives the fee terms on the link view; it has not. Lane 1 needs to add to
   `link_portal_view`/`portalView`, per published offer, the no-fee reason (or a billed flag) and the agreed fee (rate or amount, basis, agreed
   date), never the commission. Lane 2's line is then small (offer-card row plus unit and e2e).
7. **C475: met, 7f2c7159.** The test reads back the revocation's written instant and expects that instant's day in Chicago.
8. **C466: met by having no co-owner deal.** No e2e file and no demo deal names a co-owner: each demo applicant's step 2 names no other
   owner (pinned in demo-data.test.ts), and no generated contact carries an `ownership_percent`. So one photo ID holds the item wherever a
   test expects it held, before and after F1-2i ("Photo ID, owner 2 of 2" appears only when owners outnumber IDs).

### The demo (bar a to f)

- **(a) met.** The broker profile (Trifecta Funding (Demo) LLC, 500 Meridian Avenue, Suite 900, New York, NY 10001, (212) 555-0142,
  funding@example.com, a privacy link), saved as its page saves it; every footer and the portal's disclosure read it (screens checked).
- **(b) met.** `scripts/demo-data.ts` `desk` (pure) and `seed-demo.ts` `seedDesk`:
  - two online applications through `funding_intake_submit` and the portal's own definers: Priya Raman stops after step 2 (deal at Apply,
    portal at step 3); Marcus Bell signs (permissions ticked, the application composed from the deal's answers with application-pdf.ts,
    sealed and stored, `link_application_sign`, the text kept through `link_application_text` so View shows it, the signature recorded on the
    request; Apply done);
  - Seasonal inventory at Offers: a link asking a photo ID with both lenders named and agreed, Example Capital's term loan and Sample
    Funding's advance as submissions at Offer, both offers with the new figures (APR as stated, factor, holdback, fees, term) published with
    their disclosures, Sample Funding's voided check asked (`stips_ask_client`), texts agreed on record;
  - statements read with six numbers confirmed and one flag on Seasonal inventory, and read with the six waiting on Payroll bridge (Review and
    HQ's card). The reads, months and flag are written as rows the way the worker saves them, through `supabase db query --local` as the e2e
    fixtures write theirs (the service role has no insert on those tables; a queued read could be taken by a worker and sent to the model, so
    none is ever queued); the six numbers are confirmed through `statement_figure_confirm` at the reader's own proposal (`proposeFigures`);
  - the funded file's contact stops sharing (`authorization_revoke`): "Revoked" on the consent card, "Stopped on" on the portal;
  - Funding HQ: five files funded 25 to 190 days back through Mark funded on their own days (each with Example Capital's accepted submission
    and its funding confirmation), three paid (`commission_record`), one with a $300 clawback (`commission_clawback`), one $750 late, one not
    due, Example Capital's renewal check at 180 days so one check is due, the stuck file, 2 new applications;
  - the deal page at each phase: Apply, Apply done, Documents, Review, Lenders, Offers, Funded.
- **(c) met.** Everything is the demo agency's funding client; the portal tokens go only to `.demo/login.md` (git-ignored, never printed).
  demo:reset deletes it all: the demo e2e's last case counts 0 rows of the old client in clients, opportunities, statement reads, offers,
  commissions, signing requests, links, link tokens, authorizations, consents, vault documents, kept application texts, broker profile and the
  vault's Storage objects.
- **(d) met.** Names end "(Demo)", emails @example.com, phones 555-01xx, lenders' words say "demo figure", the clawback reason says "sample";
  the plan's every string passes the claims check (existing walk over ten seeds); no claim of results. The demo no longer loads the research's
  state rules (Renan 2026-11-07); see concerns for the state deadline cards the app still shows.
- **(e) met.** docs/demo.md "The funding walk-through": 14 steps, which screen in which order and what each shows; counts and the login
  note's portal links updated.
- **(f) met.** `tests/e2e/demo-funding.spec.ts`: Funding HQ, the deal page at seven phases, the consent card twice, the broker profile, the
  online application page, the portal at Offers, at step 3, signed with View, and funded with Stopped on; each at 1440 and 390, axe clean,
  no sideways scroll, claims checked; then demo:reset leaves nothing. 9/9.

## Failing first (at each test commit, against the code before its fix)

| Item | Test | Before |
|---|---|---|
| C472 | unit application-steps | 17: 1 failed, 16 passed |
| C474 | unit deal-band | 31: 4 failed, 27 passed |
| C470 | unit portal + link-page | 76: 7 failed, 69 passed |
| C470/C472 page | unit portal-page (against the page without C470's line) | 12: 1 failed, 11 passed |
| C471 | unit deal-review + review-panel | 43: 6 failed, 37 passed |
| Demo plan | unit demo-data (against the plan without the desk) | 126: 5 failed, 121 passed |

e2e lines were written with their test commits and run after the fixes (not failing first); the demo e2e was written after the seed.

## Mutants (each killed; runner and log in `scratchpad\f1-8\mut.py`, `mutants.txt`)

| Rule | Mutant | Killed by |
|---|---|---|
| C472 | no hash in the form; ApplicationSteps passes another hash; page.tsx hashes other lines than it renders; a changed page not loaded again (e2e) | application-steps; portal-page; funding-apply e2e |
| C474 | the stopgap back; one email line per condition; a key already open counted again | deal-band |
| C470 | a gap read as a range; UTC's day; a confirmed part while a number waits; no years across a year end; the file view drops it; page.tsx passes none | portal, link-page, portal-page |
| C471 | the kept proposal ignored; compared with the value kept; the panel never says still | deal-review, review-panel |
| Demo plan | the current month read; a 120-day renewal check; no late commission; an offer expiring in 2 days; no NSF | demo-data |

21 mutants, 21 killed.

## Gate (EN501, EN688)

| Step | Result |
|---|---|
| Own unit files (8) | 305/305 |
| db reset, seed:packs | pass (11:59:44Z); 14 new packs |
| demo:seed twice | 1st builds (12:00:06Z); 2nd stops as documented: "The demo workspace already exists. Run npm run demo:reset …" |
| demo:reset twice | both pass (12:00:48Z, 12:01:12Z): "Deleted 1 demo workspace(s) and 20 vault file(s)", the desk rebuilt |
| typecheck (`.next` cleared) | exit 0 |
| lint | exit 0: 0 errors, the 2 known warnings in ledger mock files |
| gen:types | not run (no migration) |
| Lock | lane 1's F1-2i fix 1 held it (12:00:02Z); waited; taken atomically at 12:02:27Z as `lane2 F1-8 2026-11-10T12:02:27Z`, held through every run, rerun and the e2e mutant, removed at 12:19:42Z after checking the holder line. (Earlier, while building the demo e2e, the lock was taken 11:41:25Z-11:56:03Z.) |
| WHOLE unit suite | **443/443 files, 10,218/10,218 tests**, 0 failed (12:02:49Z-12:03:35Z) |
| e2e, one worker (demo-funding 9, funding-apply 5, funding-deal 18, funding-hq 9, funding-portal 10) | **49 passed, 1 failed, 1 did not run of 51** (12:03:35Z-12:13:12Z). The failure was red, not a flake: my new C470 case's fixture inserted vault rows the vault's file-name check refuses (`statement-2026-08.pdf`); fixed in 1a0037aa (statement-1..3, uuid paths). funding-portal rerun alone: **10/10**. |
| e2e mutant (C472) | funding-apply alone with the CHANGED reload removed: 1 failed (killed) |
| C420 | 57 tracked screenshots the runs changed restored with `git checkout --`; none committed |
| Flakes | none |
| Paid statement eval / model | never run; no model called (the e2e app runs on the model's stand-in; the seed queues no read) |

## Screenshots (`LEDGER\design\built\f1-8\`, 34)

Demo walk-through at 1440 and 390: `hq`, `deal-apply`, `deal-signed`, `deal-documents`, `deal-review`, `deal-lenders`, `deal-offers`,
`deal-funded`, `contact-texts`, `contact-stopped`, `broker-profile`, `apply-page`, `portal-offers`, `portal-application-step-3`,
`portal-signed`, `portal-stopped` (`-1440.png`, `-390.png` each); plus `deal-review-changed-1440.png` (C471) and
`portal-closing-line-1440.png` (C470).

## Untested, and concerns

1. **C473 stopped** (item 6): needs a lane 1 read first.
2. **Funding HQ still shows state deadline cards** ("Texas: register your business with the state by Dec 31, 2026", "California: file the
   commercial financing annual report …") on every funding client, the demo included. They come from `private.state_deadlines_open` (built-in
   deadlines), not from the demo's data, and the HQ page's comment says spec §5 keeps them; that conflicts with Renan's 2026-11-07 rule (no
   registration tracker, no state warnings). The demo no longer loads state rules for its agency (a9ccc1f2), but the cards are a screen
   change outside F1-8: a controller decision.
3. The signed application's kept text is built in the seed as the sign route builds it (`signedApplicationText` is server-only), without
   the permissions' scope lines (lender names, pull type); a real portal signature keeps those too. The signature itself is recorded on the
   request and signer rows (service role), not through signing's sign step (which stamps a PDF and sends the signed-copy email); the signed
   copy is a placeholder PDF, and no signing events are written.
4. The lenders' submissions (Seasonal inventory's two at Offer, the history's five accepted) are rows, as the e2e fixtures seed them, not
   through the package check.
5. The portal specialist card shows no name: the demo owner has no full name on record. The Lenders-phase deal (Fleet expansion) shows "No
   lender fits yet" because its random product has no lender criteria: honest, not a showcase.
6. In January to May a reset puts some history months in the previous year; Funding HQ's default period (year to date) then hides them
   (docs say to move From back).
7. A portal link opened from `.demo/login.md` and acted on (an upload, a choice) changes the demo like a real client would; docs say to
   reset after a walk-through.
8. The demo e2e joins the demo agency with its own admin for the run (as demo-readiness.spec.ts does) and ends with demo:reset, which gives
   the demo owner a new password; the gate's later specs do not use the demo login.

## Fix round 1 (EN756)

**Status: I1, I2 and M1 closed; M2 and M3 left as lane 1 and lane 2 carries (as ruled).** Head `a782400c`, pushed as
`origin/feat/lane2-f1-8` (fast-forward). Package: `task-f1-8-package-fix-1.diff` (`git diff 1a0037aa..HEAD`, outside `.superpowers` and
`.claude`): 5 files, +270 -55. Lane 2 files only.

| Commit | Subject |
|---|---|
| aebc6127 | test(demo): F1-8 fix round 1 failing first: year-proof dates, records in order, fitting deals, the owner's |
| 0a69333f | fix(demo): F1-8 fix round 1: year-proof history dates, records in order, fitting files, the owner's |
| 6157dda1 | fix(demo): F1-8 fix round 1: the seed dates every record after what it rests on |
| ccb58f7a | test(e2e): F1-8 fix round 1: year-proof HQ checks, records in order, the fitting Lenders file, the owner named |
| a782400c | docs(demo): F1-8 fix round 1: the walk-through's dates, files and flags as the demo now has them |

### Each item

- **I1, closed.** `deskFundedOn` (demo-data.ts) dates each history file. The files the commissions table must show are always funded in
  the client's current year:
  - the paid ones, the clawed-back one (Delivery van, $300) and the not-due one, at any date;
  - early in a year they are spread over its days so far, in their November order: days back = daysAgo × min(1, days into the year / 130).
  Two files cannot be this year's at every date:
  - a commission is late only 30 days and 5 business days after funding, so the late file (Salon chairs, $750) joins this year from 40 days
    in and before then funded last year;
  - the renewal file (Bakery ovens) is always 190 days back, since its check falls due 180 days after funding.
  Both always show on Needs you (not year-bound). Paid and clawback days are worked out from the funding day and never pass today.
  - Pinned at fixed clocks:
    - Jan 10, 2027: Delivery van Jan 1, Second kitchen Jan 6, Cold storage Jan 8; Salon chairs 2026-10-07 and Bakery ovens 2026-07-04
      (last year).
    - Nov 10, 2026: May 4, Jul 3, Aug 7, Sep 11, Oct 16 (five months).
  - The demo e2e checks the table for "$300 clawback" at any date and "$750 late" when the late file funded this year (read from its row).
  - The docs' "move From back" sentence is gone; they say what the table shows early in a year.
- **I2, closed.**
  - The file at Offers is sent a millisecond after the client's last agreement, as the database stamped it. Its submissions list those
    agreements, its offers are published after the send, and the portal reads "Sent Nov 10" with What you signed on Nov 10
    (portal-offers-390).
  - Each history file now has the client's permissions to share with Example Capital and for its soft credit check: rows on the local stack
    dated 14 days before funding, since `link_authorize` stamps only now. Then come the send (12 days before), the lender's answer (10 days
    before) and the funding. After Mark funded, the file's close and its move to Funded are put on its funding day.
  - Statements are read once their files are stored: they were dated 2 days before the files existed. The six numbers are confirmed
    against the newest read as the database wrote it, no longer against the Node clock.
  - Checks: a unit check over the plan at ten clocks (contact, deal, moves, permission, send, answer, funding, payment, clawback, texts
    consent), and a demo e2e query over every row of the funding client. That query covers sends before the permission or the deal, answers
    or offers before the send, reads before their file, numbers before a read, moves before the deal, close, funding or payment out of order,
    and consents and permissions before their contact. It finds none.
- **M1, closed (data only).**
  - The demo owner is "Morgan Avery" (`user_metadata.full_name`). The walk-through's files (Seasonal inventory, Equipment upgrade, Payroll
    bridge, Inventory for the busy season, Expansion term loan, the five history files) and the two online applications' files are theirs,
    so the specialist card names them (portal-offers-390).
  - Seasonal inventory (Offers) and Equipment upgrade, now the walk-through's Lenders step at Matching, are term loans both active lenders
    fit by `matchLenders`: "2 of 2 lenders you work with fit this file". Sample Funding now states term loan criteria too, a second criteria
    row.
  - Fleet expansion stays a background deal: the walk-through no longer uses a stage-only "Submitted" file.
  - The history files are opened 21 days before they funded, their moves are before then, and their contact is on file before they opened:
    an old contact's first record moves back when needed, and its import date with it.
- **Other self-contradictions found and fixed:**
  - the statements dated before their files;
  - the confirm's `p_seen_at` taken from the Node clock;
  - the texts consent possibly before its contact existed (it is now given when the file opened);
  - the history files' close and Funded move dated today.
  - Docs: HQ now shows two flags for the funding client, "Funding files stuck" and "Overdue work". The overdue tasks are the walk-through's
    own: check the late commission arrived, and the renewal check, 10 days past.
- **M2, M3:** not touched (carries, as ruled).

### Failing first

| Test | Before |
|---|---|
| unit demo-data (fix round 1's four cases, at aebc6127) | 130: 4 failed, 126 passed |

Two expectations of the earlier desk tests changed with the fix: `textsAt` for `textsSince`, and a spread of at least 3 months early in a
year (5 in November, pinned in the new test). The e2e changes were run after the fix.

### Mutants (each killed)

| Rule | Mutant | Killed by |
|---|---|---|
| I1 | dates never kept in this year; the late file put in this year before it can be late | demo-data (pinned clocks, every clock) |
| I2 | the permission after the send; a history file opened after it funded; the texts consent before its contact existed | demo-data (order) |
| M1 | no Sample Funding term loan criteria; the walk-through files not the owner's | demo-data (fit, owner) |

7 mutants, 7 killed. A first texts-consent mutant (40 days back) survived because it was equivalent: that contact is older than 40 days at
those clocks. It was replaced with one dated before the contact existed, which was killed.

### Gate (EN501, EN688)

| Step | Result |
|---|---|
| Own unit files (8) | 309/309 |
| typecheck (`.next` cleared) | exit 0 |
| lint | exit 0: 0 errors, the 2 known ledger mock warnings |
| db reset, seed:packs | pass (12:50:25Z); 14 new packs |
| demo:seed twice | 1st builds (12:50:54Z); 2nd stops as documented ("already exists") |
| demo:reset twice | both pass (12:51:23Z, 12:51:51Z), "Deleted 1 demo workspace(s) and 20 vault file(s)" |
| Lock | lane 1's Merge F1-2i held it from 12:20:26Z; waited; taken atomically at 14:08:11Z as `lane2 F1-8 fix 1 2026-11-10T14:08:11Z`, held through both runs, removed at 14:18:46Z after checking the holder line |
| WHOLE unit suite | **443/443 files, 10,222/10,222 tests**, 0 failed (14:08:11Z-14:08:57Z) |
| e2e, one worker: demo-funding 10, funding-deal 18, funding-hq 9, funding-portal 10 | **47/47 passed on the first run** (14:08:58Z-14:18:11Z) |
| C420 | 52 tracked screenshots restored with `git checkout --`; none committed |
| Flakes | none |
| Model / paid eval | never; nothing queued for the reader |

Screenshots: the 34 in `LEDGER\design\built\f1-8\` were refreshed from this run.

### Left as they are

- From Jan 1 to about Feb 9 the late commission's file is last year's, so the table shows no late row; its Needs you card shows it.
- C473 still waits for lane 1's read (unchanged).
