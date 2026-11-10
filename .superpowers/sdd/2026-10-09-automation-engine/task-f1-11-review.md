# Task F1-11 part A: fresh review (lane 2)

Reviewed: `task-f1-11-brief.md` part A (a) to (d), `task-f1-11-report.md`, `task-f1-11-package.diff` (4970eb18..f9d1ee67, 18 files), the code
on lane 2 at f9d1ee67 (branch `feat/lane2-f1-11`), rulings EN757 and EN760, carries C478, C480, C482 and C483, F1-8's review (M3, the
C472 bullet), F1-8's re-review (N1), the `funding-no-state-rules` memory, the six F1-11 screenshots, and F1-2j's fix round 2 package
where part A meets it. Part B was not reviewed.

## Verdict

**Ready for part B.** 0 Critical, 0 Important, 6 Minor.

All four part A items do what the brief asks. The deadlines are gone from both HQs at every role and width, and nothing left in lane 2
still needs what was deleted. A box added after the page loaded now reloads step 5 without a double submit or a lost tick, and the refused
press writes nothing. A lender's Requested condition behind a catalogue request can now be asked from the band. The history closes can no
longer be dated after now. The six Minors are words, a narrow edge case, dead lane 1 code, the spec text and a test gap. M1 and M2 are
lane 2's and small enough to go into part B.

## Findings

### Critical

None.

### Important

None.

### Minor

**M1. The co-owner card says the lender's photo ID was asked, and the new press then reads like a repeat.**
- Where: `src/components/funding/deal/band.ts:65` and `:76-77` (the card line), `:103-106` (`behind`); seen in
  `design\built\f1-11\deal-condition-behind-request-1440.png`.
- What is wrong: the card reads "Asked on Dana's link Nov 10, 2026 · for the application and Example Capital (Demo)". Example Capital's
  condition is not on the link; that is why the band now offers "Ask Dana for a photo ID for each owner". The same item shows "Asked" and
  an "Ask" button, and the line names the lender as already asked. The words come from `missing.ts`'s merged `askedBy`, which is older
  than F1-11, but this task is the one that makes the two sit side by side.
- Failure: a processor reads "Asked … for Example Capital", takes the press for a duplicate of the photo ID already asked, and leaves it.
  The condition stays Requested and never reaches the client, which is M3's outcome by another route.
- Fix (lane 2, part B is fine): when `behind` is set, say so on the card, for example "Asked on Dana's link Nov 10 · for the application ·
  the lender's photo ID is not asked yet". `BandStip` carries no lender name, so "the lender's" or `item.askedBy` minus `null` will do.
  Add one unit line for the card text.

**M2. Step 5's BOXES refusal still says "If a box is missing, open the page again", and nothing points to the box that was added.**
- Where: `src/lib/funding/link-copy.ts:307` (`signBoxes`), `src/components/funding/apply/sign-step.tsx:97-101`; seen in
  `design\built\f1-11\step-5-box-added-390.png`.
- What is wrong: the page now loads the new box by itself, so "open the page again" asks the applicant to do something that is no longer
  needed and would cost them the typed name and the ticks. `signRefusal` gives BOXES `field: null`, so the new box gets no
  `aria-invalid` and focus does not move. The clicked button is disabled while the page reloads, so in Chromium focus falls back to the
  body. The status line is announced, but it does not say which box (WCAG 3.3.1 asks that the item in error be identified). This is the
  implementer's concern 3, plus the focus part.
- Failure: a screen reader user hears "Tick each box to sign and send. If a box is missing, open the page again.", reloads the page, and
  has to type the signature and tick the boxes again. A sighted user at 390 px sees red text at the bottom and an unmarked new box higher
  up.
- Fix (lane 2; both files are lane 2's): give BOXES its own words, for example "A box was added to this page. Read it and tick it, then
  sign." Keep `signBoxes` for the in-page check and for `invalid`. Once `waiting` ends after a BOXES refusal, focus the first open box
  that is not ticked and mark it `aria-invalid`. The e2e then checks that the fee box is focused. The route's own BOXES text is never shown
  (FC32), so lane 1 has nothing to change.

**M3. A lender's condition asked on a dead link, behind a catalogue request, is still never asked again.**
- Where: `src/components/funding/deal/band.ts:105` (`behind` takes `status === "requested"` only).
- What is wrong: EN745 M2's rule is that every live condition still to ask goes in the press, Requested or asked on a link that is no
  longer open. F1-11 applies the first half behind a catalogue request but not the second. If the condition was `asked_of_client` on link
  A, link A expired, and link B now asks the same key as a catalogue request (F1-2i's "Photo ID, owner 2 of 2"), the item reads asked,
  `behind` is empty, and only Remind remains. After F1-2j's fix round 2, that Remind goes as the documents email for the catalogue
  request, so the condition stays asked on a dead link.
- Failure: a lender asks a photo ID, staff send it, the link expires, then owner 1's ID is accepted on a newer link and F1-2i asks for
  owner 2. Nothing on the band can put the lender's condition on an open link again.
- Fix: also put in `behind` the live `asked_of_client` conditions of the key when no request of that key with a `stipId` waits
  (`needed` or `replace`) on an open link. Test the key, not each condition id, because C474's shared request carries only the first
  condition's id and the joined ones would otherwise be asked twice. Add a unit case. It is an edge case, so the controller can place it
  in part B or later.

**M4. The deadline actions and helpers have no screen left, and EN757 said they go in this pair.**
- Where (all lane 1): `src/lib/actions/rules.ts:115` `markDeadlineDone`, `:133` `setDeadlineSkip`; `src/lib/funding/deadlines.ts:64`
  `deadlineLine` and `:86` `skippedLine` (only their unit tests call them now); the RPCs `state_deadline_done`, `state_deadline_skip`,
  `state_deadlines_due` and `state_deadlines_skipped`, still granted to signed-in users. Stale comments: `src/lib/funding/hq.ts:208`
  ("besides the state deadlines (they carry their own buttons)") and `tests/unit/funding/hq.test.ts:291`, which says the same.
- What is wrong: EN757 says the actions and their RPCs "stay until lane 2 stops calling them, then go in the same pair". Lane 2 stopped in
  f9d1ee67, and F1-2j has already finished, so nothing in flight removes them. `hq.ts` is lane 1's file (spec lane table), so lane 2 was
  right not to touch the comment.
- Failure: none for users. An owner can still mark a deadline done or not applying through the API with no screen behind it, and the next
  reader of `hq.ts` is told the deadline lines exist.
- Fix: a lane 1 carry for the controller: drop the two actions, `deadlineLine`, `skippedLine` and their unit tests, revoke or drop the
  four RPCs (keep the tables, rows, audit history and `isRenewal` while `rules.ts` uses it), and fix the two comments. Not blocking.

**M5. Spec revision 1.7 still says both HQs keep the state deadline lines.**
- Where: `funding-f1-spec.md` lines 77, 242, 784 (§17.2 item 3: "today's state deadlines (unchanged, with Mark as done)"), 807, 825
  (R10) and 1112 (D43).
- What is wrong: EN757 replaced EN718's keep, but the spec still describes the old screen. A later task or reviewer working from §17.2
  could put the cards back.
- Failure: a future Funding HQ task "restores" Needs you to spec.
- Fix: the controller notes EN757 in the next spec revision. No code change.

**M6. The seed's write of `fundedAt` is checked by one e2e line that can only fail from Jan 1 to 3 before 11:00 New York.**
- Where: `scripts/seed-demo.ts:889-893`; `tests/e2e/demo-funding.spec.ts:866-875` (the new "after now" lines); the unit at
  `tests/unit/scripts/demo-data.test.ts:1219-1229`.
- What is wrong: the Jan 1 clock checks the plan's `fundedAt`. No unit can see `seed-demo.ts`, and the e2e's after-now check only bites
  when a history file funds today before 11:00. If the seed went back to a fixed `T16:00:00Z`, every test would stay green for 362 days a
  year. Agency HQ's no-deadline check also runs at 1440 px only. Its content does not depend on width, so that part is cosmetic.
- Failure: a later seed edit brings N1 back, and the first red is a demo e2e run on a January morning.
- Fix (optional): in the demo e2e, check that every history file's `closed_at` equals its Funded move's `created_at`, and that a file
  funded before today closed at 11:00 New York on its `funded_on`. That catches a seed that ignores `fundedAt` in summer, when 16:00Z is
  noon in New York. Or accept the gap; the plan, not the seed, now holds the time.

## The numbered checks

**1. C482.**
- No deadline line, button, official source link, "Not applying" list, status line or "Open deadlines" link is left on Funding HQ or
  Agency HQ. Both pages no longer call `state_deadlines_due`, and Funding HQ no longer calls `state_deadlines_skipped`. The code has no role
  or width branch, so the result is the same for owner, admin and staff at every width. The e2e covers both HQs (Funding HQ also at
  390 px) for a client with Texas and Virginia due, California skipped and Virginia's registration marked done.
- `git grep` over `src` finds no "Open deadlines" and no `funding#needs`. The only `#needs` link left is the documents tile in
  `components/funding/hq-panels.tsx:55`, and the anchor still serves it.
- The new empty-state words are true for both paths. They name only the stuck files and lender upkeep; vault alerts, figures and the
  other §17.2 cards show as lines when present.
- `AttentionList` lost `status`, `footer`, `AttentionLine` and the h2's `tabIndex={-1}`. Only the deadline buttons used them; Agency HQ
  and `tests/unit/hq/attention-list.test.ts` use none of them. Every remaining item has an `action`, so `Line` always drawing the link is
  correct. The `Landmark` icon and the `deadline` kind are gone and the rank no longer special-cases it.
- Nothing deleted is still needed. `components/funding/deadlines.tsx` has no importer, and `lib/funding/deadlines.ts` is kept for
  `rules.ts` (`isRenewal`) and the integration test. What is left dead is lane 1's (M4).
- Still on screen, and right to stay: the registrations page's "Deadline marked done" row (C25 history; the data stays) and the audit
  log's `deadline.*` labels.
- For the controller: F1-2j fix round 2 closes the job's open tasks, but bell notifications the job already made stay ("Texas: register …
  60 days left", linking to Funding HQ, which no longer shows them). Texas's 60-day mark was Nov 1, so any database where the job ran with
  a funding client since then has them. That is a past alert, not a live card, but it is the one deadline "alert" still visible anywhere.
  Lane 1 could mark them read in the same carry as M4 if Renan wants none left.

**2. C478.**
- No double submit. On a refusal, `setBusy(false)` and the transition's pending flag land in the same render, so Sign and send stays
  disabled from the press until the reload ends, and a disabled default button also blocks Enter.
- No lost ticks. `SignStep` stays mounted across `router.refresh()` (the portal page sets no key, and `step` is client state). The boxes
  are uncontrolled and keyed by request id, so ticks, the name and the e-records box survive, and the new box arrives unticked. The e2e
  proves this indirectly: after BOXES it ticks only the fee box and the next press signs. The 390 px screenshot shows the earlier ticks and
  the name kept.
- Nothing written. The sign route answers BOXES before `link_application_sign` and every other write (`sign/route.ts:83-86`). The e2e
  checks `signing_requests` stays at 0 after the refused press; since signing is the route's first write, that is enough.
- Focus and announcement: the refusal is announced through `#sign-status` (`role="status"`, cleared at the start of each press, so the
  same words are announced again). Focus and the stale words are M2.
- Note: the route also answers BOXES for a needed box the page shows as "cannot agree" (no scope). Reloading does not fix that case, but
  each press only refreshes once, so there is no loop. It is older than this task.

**3. C480, the band part.**
- A live Requested condition behind a catalogue request goes in the lenders' press, and the card keeps its Remind. `stipItem` counts
  live conditions only. `toAsk` behaves exactly as before.
- No double ask. `behind` exists only when the card's ask is a Remind, and a stip card's ask never is, so one item adds at most one entry.
  An asked or ended condition is left out (unit). A condition behind a sibling lender's open stip request (same key) is also pressed now,
  and `stip_ask_client` joins it to that request (C474). That case is correct and better than before, but has no unit case.
- An ended condition is never re-asked (unit), and an ended one no longer turns Remind into the stip email (unit).
- The 20-a-press limit: `behind` entries go through `stipsBatch` like any other, counted by condition ids, so the limit holds.
- The Send dialog: `askStipsLabel` reads "Ask Dana for a photo ID for each owner". `stipsEmail` lists the item once, because the
  catalogue request has no `stipId` and is not counted as a lender line. The e2e shows one line, 4 queued emails on one link, the
  condition `asked_of_client`, and no press left afterwards.
- Gaps: the card's words (M1) and the dead-link variant (M3).

**4. C483.**
- `fundedAt = min(11:00 on the funding day, the plan's now)`, and the seed writes it to `closed_at` and the Funded move.
- The order holds at every unit clock: opened, then permission, send and answer (all `at` minus whole days), then the funding. The last
  move to Closing is at least a day before 11:00 on the funding day, so it is always before `fundedAt`. Paid and clawback dates never fall
  after today.
- The Jan 1 08:00 New York clock catches N1 where the time now lives. Removing the `Math.min` fails the unit, and the implementer's mutant
  list shows it killed. The e2e's after-now lines would catch N1 itself only from Jan 1 to 3 before 11:00 New York. The proof in a
  rolled-back transaction is a fair stand-in. The seed side is M6.
- Small note: `fundedAt` can equal the plan's own now exactly, with no margin. If the Docker database clock ran behind the host clock by
  more than the time between `demo:seed` and the e2e query, the after-now line could go red in that January window. That is unlikely and
  not worth a change unless it shows up.
- Re-review N1's optional point (Delivery van funded, paid and clawed back on Jan 1) is unchanged. It was optional.

**5. Words and WCAG.**
- §20: the new UI words are the two empty-state lines and nothing else. They contain no AI, tool or vendor name, no promised result and
  no state rule. The band and dialog words are unchanged. M1 is a truth problem in older words, not a §20 term.
- WCAG 2.2 AA:
  - Funding HQ and Agency HQ: removal only. The region keeps its labelled heading, the links keep accessible names that start with their
    visible labels (2.5.3), and axe passed at 1440 and 390 px with no sideways scroll.
  - Deal band: the new button is a normal press with a descriptive name and passed axe in the dialog state.
  - Step 5: M2 (3.3.1, focus after a refusal).

**6. Tests.**
- Failing-first, the e2e runs failed for the right reasons: Agency HQ showed the Texas line; Funding HQ showed "State deadline Texas …
  Mark as done"; the deal press was missing; the fee box never appeared. The unit runs failed partly because new exports and fields were
  missing (`signRefusal`, `fundedAt`), which is weaker. The implementer's 10 mutants cover the behaviours themselves, and all were killed.
- Bugs that would survive:
  - The seed ignoring `fundedAt` (M6).
  - `sign-step.tsx` dropping the `onChanged()` call: the unit tests `signRefusal` only. The funding-apply e2e catches it.
  - A future deadline link written as `${base}#needs`: the source scan looks for `funding#needs`. The deadlines e2e's `href$=` check on
    Agency HQ catches it there, not on other screens.
  - Two Requested conditions from two lenders behind one catalogue request (ids `[7, 8]`), and the sibling-lender case: no unit case,
    although the code handles both.
- The source scan in `attention.test.ts` (no "deadline" in four files, comments stripped) is blunt but cheap. It will need an update if a
  future HQ feature uses that word for something else.

**7. The implementer's concerns.**
1. Stale comments: agree. `hq.ts:208` and `tests/unit/funding/hq.test.ts:291` are lane 1's files (spec lane table), so lane 1 fixes them
   with M4. The `deadlines.ts` header is already fixed on lane 1 (F1-2j fix round 2).
2. Dead actions and helpers: agree. EN757 wanted them gone in this pair, so the controller should open a lane 1 carry now rather than "a
   later task" with no owner (M4).
3. Stale BOXES words: agree, and the missing focus goes with it. Lane 2 fixes both in part B (M2).
4. Remind refused FN010 on the co-owner card until part B: agree, and it never reaches feat, because part A and part B merge together.
   After the rebase onto F1-2j, the server already sends that Remind as the documents email (fix round 2's key-by-key rule). Part B's job
   is to make the band's template match what the server sends (below).
5. `.superpowers` files: agree; the controller commits them.
6. C483 not run in its window: agree. Accept the rolled-back proof; M6 offers a check that does not depend on the date.

## What part B must know

- Rebase onto Merge F1-2j first, then rerun this task's unit files and the funding-deal, funding-apply and demo-funding e2e.
  `shown` becomes required (a missing one answers 409 CHANGED); the portal already posts it.
- Remind's template (C480's rest): F1-2j fix round 2 approves a stip-email Remind as the documents email when the key waits on an open
  link only as a catalogue request, and refuses FN010 only for mixed keys the stip email cannot carry. Pick `documents_missing` when the
  key's waiting request on the open link is a catalogue one and no lender's item of the key waits there, and `stip_requested` when one
  does, so the Send dialog previews the email that is actually sent. On the co-owner card before the press, that means the documents
  email; after the press, the stip email. Extend the C480 e2e to press Remind in both states and check the template queued.
- Fold in M1 (the card line) and M2 (the BOXES words and focus) while touching `band.ts` and step 5. M3 too, if the controller agrees.
- C477's fee line: `offerFees` now carries each offer's amount in cents (EN761) for the worked example ("about $1,800 if $60,000 is
  funded"). Show the agreed terms only where a fee will be billed, "No fee" with its plain reason otherwise, and never a commission.
- C479: import `signedApplicationText` and `describeScope` from `src/lib/vault/link-text.ts`, not `link.ts` (server-only).
- `link-copy.ts` is lane 2's. Lane 1's `templates.test.ts` reads it for the claims check, so new words must pass `claimProblems`.

## Tests run

In lane 2 at f9d1ee67, `npx vitest run`:
- `tests/unit/scripts/demo-data.test.ts`, `tests/unit/funding/deal-band.test.ts`, `tests/unit/funding/application-steps.test.ts`,
  `tests/unit/hq/attention.test.ts`, `tests/unit/funding/deadlines.test.ts`: **5 files, 193 of 193 passed.**
- `tests/unit/hq/attention-list.test.ts`, `tests/unit/funding/hq.test.ts`, `tests/unit/funding/hq-page.test.ts`,
  `tests/unit/actions/rules.test.ts`: **4 files, 56 of 56 passed.**

Not run here: e2e (the merge gate holds the lock), the whole unit suite, typecheck, lint, `demo:seed` and `demo:reset`. For those I relied
on the report: 10,230 of 10,230 unit, typecheck and lint clean, 80 e2e passed with one load flake in `funding-portal.spec.ts` that passed
alone. M3 and the sibling-lender case were read from the code, not run. I opened three of the six F1-11 screenshots (the two deal
band shots and step 5 at 390 px); the HQ shots were not opened.
