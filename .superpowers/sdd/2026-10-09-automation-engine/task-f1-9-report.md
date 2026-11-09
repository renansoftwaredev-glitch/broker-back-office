# Task F1-9 report: Funding HQ (lane 2; ruling EN715)

**Lane 2**, `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2-f1-9` created at origin feat `14b95d51` (FETCH_HEAD,
exactly the named base; no untracked file blocked the switch, nothing moved). `npm ci`, `npx supabase db reset --local` (lane 2 stack),
`seed:packs`, `demo:seed`: all exit 0. Backup **`origin/feat/lane2-f1-9` = 1908d6ad** (new branch, one push, no force).

## Commits

| Hash | Subject |
|---|---|
| 58784db6 | test(funding): C451 the statement reader's timing checks hold under load |
| 15379422 | test(funding): F1-9 failing first: Funding HQ's words, the e2e rewritten, and the staff form's required fields (C453) |
| 1908d6ad | feat(funding): F1-9 Funding HQ as a route (MC screen 2), and the staff form asks a client's own required fields (C453) |

Package: `task-f1-9-package.diff` (`git diff 14b95d51..HEAD`, `.superpowers` and `.claude` excluded): 21 files, +1,598 -318.

## Files

- New, lane 2: `src/components/funding/hq/` `words.ts` (the pure pieces), `header.tsx`, `headline.tsx`, `commissions.tsx`, `renewals.tsx`,
  `scorecard.tsx`, `next-lender.tsx`; `tests/unit/funding/hq-page.test.ts`.
- Changed, lane 2: `FUND/(hq)/page.tsx`, `FUND/(hq)/loading.tsx`, `FUND/apply/page.tsx` and `src/components/funding/apply/staff.ts`,
  `staff-form.tsx` (C453, F1-4's files); `src/components/funding/hq-panels.tsx` (the old scorecard panel removed); `tests/e2e/funding-hq.spec.ts`
  (rewritten), `tests/e2e/plans.spec.ts` (two assertions follow the new page), `tests/unit/funding/hq-panels.test.ts`,
  `tests/unit/funding/staff-apply.test.ts`; C451's `tests/unit/funding/statement-scan.test.ts` and `tests/unit/scripts/statement-eval.test.ts`.
- **One file in neither lane's column (concern 2):** `src/app/(app)/clients/[clientId]/pipelines/page.tsx`, +22 -9: the deals board takes
  `?phase=` so each stop of the route opens "the deals board filtered to that phase" (bar (b)); the board had no such filter.
- No lane 1 file touched (`hq.ts`, the three reads, migrations, `database.types.ts` unchanged; gen:types not run, no migration).

## The bar (§17.2) and where each item is met

| Item | Where |
|---|---|
| (a) Header | `header.tsx`: "Funding HQ"; `asOfWords` "Nov 9, 2026, 2:27 AM · Chicago time" (the client's zone); **All processors**: a GET FilterForm, select "Processor" (All processors, the team, "Someone no longer on this client" for an id that left), `?owner=` → `hqOwner` (a UUID or nothing) → `hqRoute(db, id, owner)`, so the route, the sentence, the facts' stuck and late parts and hqNeeds follow it; the money read and the scorecard take no owner (client-wide); the period rides along as hidden fields. **New deal** is a link to `FUND/apply`. Offered with the lender hub only (the route is the hub's). |
| (b) Headline card | `headline.tsx` + `words.ts`: `headlineSentence` ("$50,000 funded so far in November." with the money key, "1 file funded so far in November." without; "Nothing funded yet in November."); `headlineFacts`: "N files are open with $X asked." (asked dropped at 0), the oldest stuck file per **C437** ("One has sat 10 days in Docs Needed." only when `reasons` holds `stage` and days is not null, else "One is stuck: <the first reason's words from hqNeeds' stuck card>"; with more stuck files "3 are stuck. The oldest …"), the newest late commission ("Lakeshore owes a $2,400 commission, late since …") only when the route gave `late_commissions` (money holders). The route: an `<ol>` "Open files by phase", six stops, each a link (min 44 px) to `/clients/{id}/pipelines?pipeline=<business funding>&phase=<phase>`, its count in the ring, its dollars asked, its line from `phaseLine` (MC's examples are unit cases: "3 new, 2 pre-qualified", "1 stuck, 9 days", "oldest 3 days", "1 matching, 3 sent", "2 choosing, 1 accepted", "1 closing; 3 funded this month"). A stop with a stuck file is amber with an alert badge and an icon plus words; each names itself for a screen reader ("Phase 2 of 6, Documents, needs you: 1 open file, $0 asked, 1 stuck, 10 days"). |
| (c) Needs you | `page.tsx` `needsList`: a vault alert (owners and admins, as today), today's state deadline lines (see concern 1), `hqNeeds(id, route)` in §17.2's order (stuck, late commission, renewals, new applications, message fallbacks, the missing broker address; **no registrations item, no new state item**), then lender upkeep (existing). The list keeps today's `AttentionList` (heading "Needs you" with its count, `#needs`), one action each. |
| (d) Commissions (money grant) | `commissions.tsx`: `hqMoney` is called only when `powers.money` (and the read itself refuses others with CR007); by funded month, Jan 1 to today, the months before the first with a file or a figure left out; the promised bar over the paid bar (decoration, `aria-hidden`; every figure in its own column), "estimate" until paid, "not stated", late (amber, words), clawback, not due yet, "all"; "Fees to invoice from January: $5,000". A non-holder's page has no section and no dollar of it (e2e: HTML and RSC payload). |
| (e) Renewals | `renewals.tsx`: `id="renewals"`, the route's renewals with "Check Nov 10, 2026" / "Check was due Nov 3, 2026" and the funding lender, "And N older checks, more than 90 days past due." from `renewals_older`. |
| (f) Scorecard | `scorecard.tsx`: a period form (From, To; `hqPeriod`: default Jan 1 to today; a period the reads would refuse, out of order, not a day, over 3,660 days or one end only, falls back and says "Those dates could not be read as a period, so the scorecard shows Jan 1 to today."); per lender the approval rate ("63%", "15 of 24", a bar), median days to a decision, files funded; components only. Money columns (Funded dollars, Commission promised, Paid, Late or short, Clawbacks) only when the read gave the keys (`scoreRows` adds `money` only then): absent, not blank. |
| (g) Next lender to join | `next-lender.tsx` + `page.tsx`: Programs' own grouping (`rankPrograms` over `lender_programs` and `loadBroker`'s figures), the first "Open now" program whose application is not started and whose lender is not active, with **Start the application** (Programs' `startProgram`) and "N more on Programs" (else "See Programs"; none: "No program is open to you now…"). |
| (h) C438 | Each read once per request: route, scorecard, money (holders only); `funding_files` is **not** read on the hub path (the route answers every stuck rule); `getClientTeam` is React-cached and shared. |
| (i) Agrees with Agency HQ | The hub path's stuck lines are the route's (F1-2c's parity with `stuckReasons`). The no-hub path now gives every reason `stuckReasons` gives (today's page dropped the lender reasons there), as Agency HQ counts them. e2e: the same file, "Stalled bakery file: 10 days in Docs Needed." on Agency HQ and "10 days in Docs Needed." on Funding HQ's card and facts. |
| (j) Access and phones | e2e at 390 (owner and staff, with and without a processor): no sideways scroll, the route a list down the card, New deal and Start the application 44 px, axe clean; 200% text at 640 px fits; at 1440 every non-inline control at least 24 px and axe clean. Words: every fixed word and built line through `claimProblems` (unit), no registration, state deadline, guarantee or pre-approved words in them. |

**Without the lender hub** (F1-2c concern 1, never ruled): the three reads refuse (PL001), so the page keeps its earlier panels (needs,
numbers, this year's funded files) under the new header (no processor filter) and says "The route, the commissions and the lender
scorecard come with the lender hub, which is not on this client's plan." plans.spec's no-hub tests pass unchanged.

## C451 and C453

- **C451** (58784db6, its own commit): the 512 MB and the no-heap-statistics checks no longer time the refusal; each passes a deadline no
  test reaches (1 hour) inside a 120 s test bound, so only the memory guards can stop the stream in time, and asserts the refusal and that
  its worker was stopped. Mutants: the external-memory guard dropped → the scan answers a blank page (`ok: true`), killed; the
  process-growth fallback dropped → the same, killed. "The file was changed after it was made" (its describe block) and statement-eval's
  dry-run block (the stand-in, never the paid eval) get a 120 s bound; they time nothing. Whole unit run under the lock afterwards: no
  timeout in either file.
- **C453** (in 1908d6ad, failing first in 15379422): `FUND/apply` loads the client's field definitions of company, contact and opportunity;
  `askedFields` asks each required one the form does not fill itself in its record's card (`CustomFieldInput`, named
  `deal-custom.<key>` etc.); `staffCustom` checks every record's fields as the actions do (`validateCustom`, all definitions) **before
  anything is saved**, each refusal keyed by its field (`customErrorKey`: the form's own question for a field it fills, e.g. a required
  `needed_by` on "Needed by", `product` on "Kind of funding"); an action's later `custom.<key>` refusal is marked the same way. e2e: a
  client with one required dropdown "Lead source": Save marks it invalid, focuses it, describes it "Required", saves no company; answered,
  the deal carries `lead_source = Phone` and one company.

## Tests

**Failing first** (15379422, before any implementation): `hq-page.test.ts` could not load (19 tests; `words.ts` missing);
`staff-apply.test.ts` 5 of 13 failed (`askedFields`, `staffCustom`, `customErrorKey` missing). The rewritten e2e was written before the page
and not run against today's page (cost); its first run on the new page failed on two of its own locators (fixed in the spec).
**After:** `hq-page` 20/20 (one test added for the trimmed months and one line case), `staff-apply` 13/13, `hq-panels` 7/7 (old scorecard cases
removed with the panel), `hq-reads` and `hq` unchanged and green.

**Gate** (EN501, EN688: run with whatever the machine had open; e2e `--workers=1`):
- Typecheck (`.next` cleared): exit 0. Lint: 0 errors, the 2 known warnings in untracked `.superpowers` mock files.
- Lock taken 08:24:50Z (noclobber, "lane2 F1-9 2026-11-09T08:24:50Z") after lane 1's F1-3b fix 1 released it; held without a gap to
  08:44:09Z, then removed after checking it was still mine. (An earlier hold 08:06:17Z–08:20:34Z was the iteration runs below.)
- **Whole unit suite once:** 431 files, **9,981 / 9,981 passed** (08:24:58Z–08:25:40Z).
- **e2e, the named specs, one run (`.next` cleared):** funding-hq 7, funding-money 8, navigation 11, hq 12: **38 / 38 passed** first run
  (5.4 min).
- **e2e, the spec I changed:** `plans.spec.ts --grep "lender pages|lender page|locked page|lender hub"` (the Funding HQ tests and their
  set-up chain): **6 / 6 passed**.
- Final clean `funding-hq.spec.ts` after the mutant runs (screenshots refreshed from the committed code): **7 / 7**.
- **C420:** no tracked file changed by any e2e run (`git diff HEAD` empty after each).

**Flakes:** none in the gate. Iteration runs before it (08:06Z–08:19Z, same lock hold): run 1 stopped in Dave's path at "Create client"
(the URL stayed `/clients/new` past 5 s; nothing of this task), and runs 2 and 5 never started (setup: the dev server's
`next/font/google` lookup failed, "next/font/google queries have exactly one entry", the known stale-cache/font-fetch issue in earlier
reports; `.next` cleared and rerun). Runs 3 and 4 failed on my own new locators (an `sr-only` span making "Documents , needs you"; a
strict-mode match on Agency HQ), fixed; run 6 7/7.

## Mutants (one per rule)

Unit (`words.ts`, `staff.ts`; the file changed, its test file run, the file restored byte for byte; script
`scratchpad\f1-9-mutants.py`): **20 / 20 killed** — M1 dollars without the money key; M2 C437 "sat N days" without the stage reason; M3 no
late commission; M4 a stop's stuck not said; M5 no "funded this month"; M6 no ten-year cap; M7 an out-of-order period kept; M8 any text as
an owner; M9 no "estimate"; M10 late not marked; M11 money columns without the money keys (2 tests); M12 "$0" for no fees; M13 a check due
today read as past; M14 the header's time in UTC; M15 only the asked fields checked; M16 typed values overriding what the form fills; M17
optional fields asked; M18 a refusal never on the form's own question (2); M19 leading empty months kept; M20 "oldest 0 days".

Page level, under the lock (`funding-hq.spec.ts` per mutant; `scratchpad\f1-9-e2e-mutants.py`): **4 / 5 killed** — P2 All processors not sent
to the route (the processor test), P3 the period not sent to the scorecard (the period test), P4 the deals board ignoring `?phase=` (the
board shows the funded file), P5 the C453 check skipped (the field not focused, a company saved). **P1 survived as equivalent:** the page
asking `funding_hq_money` for a member without the grant (with its error swallowed) shows nothing, because the read itself refuses with
CR007 (F1-2c's pgTAP, S9); the page's own `powers.money` gate is defence in depth, and without the swallow the page errors.

C451: 2 / 2 killed (above).

## Screenshots

`LEDGER\design\built\f1-9\` (copied from the final lane 2 run): `hq-money-1440.png`, `hq-money-390.png` (owner, money grant, All
processors), `hq-money-processor-1440.png`, `hq-money-processor-390.png` (a processor chosen), `hq-staff-1440.png`, `hq-staff-390.png`
(staff, no money grant), `hq-staff-processor-1440.png`, `hq-staff-processor-390.png`, `hq-money-200-percent.png` (640 px at 200% text),
`staff-form-required-field-1440.png` (C453: the required field marked, nothing saved). The e2e client has one funded file and one stuck
file; no renewal or late commission (those are unit-tested), so the demo (F1-8) will show a fuller page.

## Not tested, or not run

- `deadlines.spec.ts`, `vault.spec.ts` and `loading.spec.ts` also open Funding HQ; not run (EN501 names the gate's specs). The needs list,
  its `#needs` anchor, the deadline buttons and the vault-log link are the same code moved into `needsList`, so I expect them green; the
  merge gate runs them.
- The rest of `plans.spec.ts` (only the six lender-hub tests run) and any pipelines-board spec (the `?phase=` edit adds a column and a
  filter only when `phase` is set).
- The no-hub path with a money holder is covered by plans.spec's fee tile test; with a stuck lender reason it is not.
- No screen-reader run; names, states and descriptions are checked through roles in the e2e and axe.

## Concerns

1. **State deadlines stay on Funding HQ, against the brief's words.** The brief says "No state deadlines and no registrations item" in
   (c). Spec §5 and EN640 (Renan's "Drop new work, keep check") keep "the existing state deadlines on Agency HQ and Funding HQ (with Mark
   as done) … exactly as they are"; Funding HQ is the only place a deadline is marked done; Agency HQ's deadline line links to
   `/clients/{id}/funding#needs` ("Open deadlines", `src/lib/hq/attention.ts`, in neither lane); and `deadlines.spec.ts` asserts that flow.
   Removing them here would break that link, the spec and "Funding HQ and Agency HQ must agree". So F1-9 adds no state or registrations
   item and keeps today's deadline lines unchanged. If the controller rules them off, it is the `deadlines` block in `needsList` plus
   Agency HQ's line and `deadlines.spec.ts` (a wider change than lane 2's page).
2. **One file outside both lanes:** `src/app/(app)/clients/[clientId]/pipelines/page.tsx` (`?phase=`), needed for (b)'s "each stop opens the
   deals board filtered to that phase"; the board had no phase or stage filter. It filters only a funding pipeline's stages (with
   `fileStagePhase`, as the route counts), keeps `phase` on the pipeline tabs, and says "Showing the Documents phase: …. Show every stage".
   It shows one pipeline at a time, so a stop's link opens business funding (personal funding is one tab away), and it does not carry the
   processor.
3. **"N things need you":** the list keeps today's heading "Needs you" with its count (Agency HQ's form, and the locator of four specs);
   MC's "3 things need you" would need a change to the shared `AttentionList` (neither lane).
4. **Lender upkeep kept** on the hub page after hqNeeds's cards (§17.2 does not list it, nothing else shows it; plans.spec expects it).
5. **Dollars asked show to every member** (the route gives `asked_cents` to all, as MC's facts line); funded dollars, commissions, fees and
   the scorecard's money are holders' only. F1-2c concern 2 (today's funded files list showed funded amounts to all) is moot on the hub
   page: that list is gone there; it stays on the no-hub page as before.
6. **The no-hub page** keeps the earlier panels (F1-2c concern 1 was never ruled); a ruling may want the route to answer without the hub.
7. "Next lender to join" skips programs already started and lenders already active (a literal "first Open now program" could name a lender
   already joined).
8. The commissions table covers this year (Jan 1 to today) and leaves out the months before the first with a file or a figure; the fees
   line reads "from January" (the period's start).

## Fix round 1 (EN719)

Same lane 2 worktree and branch, from 1908d6ad. Review: `task-f1-9-review.md`. Backup **`origin/feat/lane2-f1-9` fast-forwarded
1908d6ad..7215d60c** (no force). Package: `task-f1-9-package-fix-1.diff` (`git diff 1908d6ad..HEAD`, `.superpowers` and `.claude`
excluded): 9 files, +282 -65.

| Hash | Subject |
|---|---|
| 74921d75 | test(funding): F1-9 fix round 1 failing first (EN719): next lender, year 0, the phase board's cap note, one broker read, money on upkeep and the no-hub page, phone labels |
| 7ae14b31 | fix(funding): F1-9 fix round 1 (EN719): next lender only a prospect, year 0 refused, the phase board's cap told, one broker read, money only to holders, phone labels |
| 98678868 | test(funding): F1-9 fix round 1 I1 (EN719): the deadlines client has a business address, so Needs you can be empty |
| 7215d60c | test(funding): F1-9 fix round 1: the seeded program's key in the form lender_programs takes (snake case) |

### Each item

- **I1, closed.** `tests/e2e/deadlines.spec.ts`'s `beforeAll` gives the deadlines client a broker profile with an address (one
  `localQuery` insert); the "Nothing needs you today" assertion stays. Failing first: the spec as it was, run under the lock at
  10:40:35Z, failed at line 75 exactly as the review said; after the change it passes (2/2).
- **I2, closed.** `nextProgram(open)` in `src/components/funding/hq/words.ts`: from Programs' Open now group in its own order, the first
  program with no tracker deal (`opportunity_id` null) whose lender is a `prospect` (a lender row the viewer cannot read leaves the
  program's own name); never `applying`, `active`, `paused` or `offboarded`; `more` counts the other programs offered so. The page calls
  it; the inline pick is gone. Unit: the order, "N more", each skipped status and a started program, a missing lender row, none. e2e:
  `funding-hq.spec.ts` seeds one Open now program of a prospect lender ("E2E Join Capital", its one gate a submission in the last 30
  days, which Dave's path sends): staff see "Next lender to join: E2E Join Capital." and the button; at 390 px the button's 44 px check
  always runs now (the `count()` skip is gone); at the end the owner presses Start the application, the result line takes focus
  ("Application started. It is tracked as a deal.") and no program is offered any more (the lender went `applying`). The screenshots
  show the line and the button.
- **M1, closed.** `isDay` refuses a day before `0001-01-01`, so `hqPeriod("0000-01-01", "0000-12-31")` falls back with "Those dates could
  not be read as a period, so the scorecard shows Jan 1 to today." Unit: two year-0 periods refused, `0001-01-01` kept.
- **M2, closed.** The deals board tells its cap from the newest deals it read, before the phase filter (`capped`), and with `?phase=`
  says "This phase shows the deals among the pipeline's newest 500; older ones are not on this board." above the board or its empty
  state, so the note shows even when the phase has nothing left. e2e (the All processors test): no note first; then 501 newer lost deals
  in business funding, and the Documents stop's board shows the note and no longer the stalled file; the fillers are deleted.
- **M3, closed.** The second `broker_profiles` select is gone; the insurance date comes from `loadBroker`'s profile. e2e: the broker's
  insurance ends in 10 days and staff see "Insurance expires Nov 19, 2026." on Needs you.
- **M4, closed (ruled).** `upkeepLines(stats, profile, today, money)` in `words.ts`: a money holder gets `upkeepAlerts` as it is; anyone
  else gets the same lines in the same order, except the volume line, which reads "Funding with <lender> in the last 30 days is below the
  agreement's volume minimum" with no figure (`funding_lender_stats` gives no 30-day file count, so the line carries no count either).
  The no-hub page: without the money power the two funded tiles count files ("2 files") and this year's funded files have no amount
  column (absent, not blank; `numberCells(..., files)`, `FundedFiles({ money })`). Tests both ways: unit for `upkeepLines`, `numberCells`
  and `FundedFiles`; e2e: Example Capital's agreement asks $1,000,000 a month, staff read the no-figure line and neither "$1,000,000" nor
  "volume minimum of" is in their HTML or RSC payload (new money markers), and the owner's page carries "volume minimum of $1,000,000".
- **M5, closed.** The scorecard's columns are `scoreColumns(clientId, money)`; every column but the lender's name has a phone label, and
  "Late or short" reads "None late or short" on a phone ("$2,400 late" names itself). Unit: each column's label, the late-or-short words.

### Failing first (74921d75, before the fix)

- `hq-page.test.ts`: **7 of 27 failed** (`nextProgram`, `upkeepLines`, `scoreColumns` missing; year 0 kept). `hq-panels.test.ts`: **2 of 9
  failed** (funded dollars to a non-holder in the tiles and the list).
- `deadlines.spec.ts` (I1): failed at line 75 under the lock (above).
- The new `funding-hq.spec.ts` steps were not run before the fix; their first run under the lock stopped on the spec's own seed (the key
  "e2e-join" breaks `lender_programs_key_check`; fixed in 7215d60c), then 7/7.

**After:** `hq-page` 27/27, `hq-panels` 9/9, `staff-apply` 13/13.

### Mutants (one per fix)

Unit (`scratchpad\f1-9-mutants.py`, F1-F9), **9 / 9 killed**: F1 a started program offered; F2 a paused or applying lender offered
(`status !== "active"`); F3 the last program, not the first; F4 "more" counting the offered one; F5 year 0000 kept (M1); F6 upkeep dollars
for everyone (M4); F7 the no-hub funded tiles in dollars for everyone (M4); F8 the no-hub funded list's amounts for everyone (M4); F9
"Late or short" with no phone label (M5).
e2e under the lock (`scratchpad\f1-9-e2e-mutants.py`), **2 / 2 killed**: Q1 the cap told after the phase filter (M2: the All processors
test, the note not found); Q2 the insurance not from the one broker read (M3: the staff test, no insurance line). A first pass of Q1 and Q2
"killed" both in the staff test only because of the seed's key error; both were rerun after 7215d60c and killed by their own steps.
I1's mutant is the failing-first run itself (the spec without the address).

### Gate (scoped, EN719; EN688)

- Before the e2e: `npx supabase db reset --local`, `seed:packs`, `demo:seed` (all exit 0); `.next` cleared before each e2e start; port
  3200 free.
- Typecheck (`.next` cleared): exit 0. Lint: 0 errors, the 2 known warnings in untracked `.superpowers` mock files.
- Lock: waited from 09:05Z while lane 1's Merge F1-3b gate held it; taken 10:40:24Z ("lane2 F1-9 fix 1 2026-11-09T10:40:24Z",
  noclobber), held without a gap to 11:03:07Z, then removed after checking it was still mine.
- **Whole unit suite once:** 431 files, **9,990 / 9,990 passed** (10:42:08Z-10:42:51Z).
- **e2e, one run:** funding-hq 7, funding-money 8, navigation 11, hq 12, deadlines 2, vault 4, loading 2: **46 / 46 passed** first run
  (10:54:08Z-11:01:43Z, 7.6 min).
- **plans.spec.ts**, lender-hub part (`--grep "lender pages|lender page|locked page|lender hub"`): **6 / 6 passed**.
- **C420:** no tracked file changed by any e2e run.
- **Flakes:** none. Named but not flakes: the I1 failing-first run (expected), and funding-hq's first run on the new steps (the spec's
  own seed key, fixed in 7215d60c, then 7/7, and 7/7 again in the gate).

### Screenshots

`LEDGER\design\built\f1-9\` refreshed from the gate's funding-hq run (same ten names): they now show "Next lender to join: E2E Join
Capital." with Start the application, the insurance upkeep line, and the volume line with no figure for staff and with its dollars for
the owner.

### Left open

- A stop's board still opens business funding and does not carry the processor (review concern 2, accepted).
- The no-figure volume line has no 30-day count: `funding_lender_stats` (lane 1) gives none.
