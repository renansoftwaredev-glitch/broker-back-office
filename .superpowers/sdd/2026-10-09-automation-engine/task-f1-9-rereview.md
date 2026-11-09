# Task F1-9 re-review 1 (fix round 1, ruling EN719; same reviewer, 2026-11-09)

Lane 2, `feat/lane2-f1-9`, 1908d6ad..7215d60c (74921d75 failing first, 7ae14b31 fix, 98678868 I1, 7215d60c the seed key; 9 files, +282
-65). Read: EN719 in `progress.md`, the report's "Fix round 1 (EN719)" section, the package, every changed file's diff and the changed
functions in full, `lender_programs`' key check, `funding_money_stats`' shape, and the refreshed `hq-staff-1440.png`. Ran here: `npx vitest
run` on `hq-page`, `hq-panels` and `staff-apply` at 7215d60c: 3 files, 49 tests, all passed (27, 9, 13, as the report says). No e2e run
(read only); the e2e results below are the report's, checked against the spec code.

## Verdict

**Ready to merge.** Every first-review finding is closed as asked, and nothing regressed. One new Minor finding (a test gap on the
no-hub page's money wiring; no leak today) can be carried.

## Each first-review finding

- **I1, closed.** `deadlines.spec.ts`'s `beforeAll` inserts a broker profile whose address meets the route's rule (`address ~ '\S'`),
  so `broker_address_missing` is false and the line-75 assertion "Nothing needs you today" stays as written. The report's run without the
  insert failed at :75, and the gate passed deadlines 2/2 with it, which matches the cause found in the first review.
- **I2, closed.** `nextProgram` (`words.ts`) keeps Programs' Open-now order (a filter, never a re-sort), offers only a program with no
  tracker deal whose lender is `prospect` (or whose lender row is unreadable; `lender_id` is `not null`, so that only happens if the row
  is hidden), and counts the other programs offered so as "N more". Unit tests cover the order, "N more", a started program, each of
  applying, active, paused and offboarded, a missing lender row, and none. The page's inline pick is gone. The e2e seeds one Open-now
  program of a prospect lender (its one gate, a submission in the last 30 days, which Dave's path sends). It checks the line and button
  for staff and runs the 44 px check at 390 px with no skip. Then the owner presses Start: the result line takes focus, and no program is
  offered after, because the lender is now applying.
- **M1, closed.** `isDay` refuses anything before `0001-01-01` (a string compare after the `YYYY-MM-DD` check), so year 0 falls back with
  "Those dates could not be read as a period…". Unit: two year-0 periods refused, `0001-01-01` kept.
- **M2, closed.** `capped` is worked out from the newest 501 deals read, before the phase filter. With a phase, the note "This phase shows
  the deals among the pipeline's newest 500; older ones are not on this board." stands above both the board and the empty state, and the
  board's own totals note is dropped. Without a phase, the board and list notes are as before. The e2e inserts 501 newer lost deals: the
  note shows and the stalled file is gone, after checking first that no note shows. The fillers are deleted after.
- **M3, closed.** The second `broker_profiles` select is gone; the insurance date comes from `loadBroker`'s profile. The e2e sees "Insurance
  expires …" on staff's Needs you.
- **M4, closed (ruled).** Hub page: `upkeepLines(…, powers.money)` gives holders `upkeepAlerts` unchanged. Everyone else gets the same lines
  in the same order (per lender: contact, review, volume; then insurance), with the volume line reading "Funding with <lender> in the last 30
  days is below the agreement's volume minimum": no dollar and no count. The e2e sets a $1,000,000 volume minimum on Example Capital and
  checks that "$1,000,000" and "volume minimum of" are absent from staff's HTML and RSC payload and present in the owner's. No-hub page:
  without the money power the two funded tiles count files, and the funded list has no amount column (absent, not blank). I checked that
  no dollar reaches that page's payload. `hq-panels.tsx`, `data-list.tsx` and `attention-list.tsx` are server components (no "use client"),
  so the funded rows with their cents are rendered on the server and never serialized, and the non-holder branch of `numberCells` never
  reads the cents. See R1 for the missing end-to-end check.
- **M5, closed.** `scoreColumns` gives every column except the lender's name its phone words. "Late or short" reads "None late or short",
  while "$2,400 late" and "$1,000 short" name themselves. The refreshed screenshots show it.
- **7215d60c hides nothing.** It changes one literal in the e2e seed, `'e2e-join'` to `'e2e_join'`. `lender_programs.key` has
  `check (key ~ '^[a-z0-9]+(_[a-z0-9]+)*$')` (`20261010020151_lenders.sql:57`), so the hyphen made the seed insert fail before any page step
  ran. The page, the words and every assertion are unchanged by it. The report also reran the two e2e mutants that had "died" on that seed
  error, and each was killed by its own step.
- **No regressions to the first review's checks:** the money grant (hub sections and keys still absent for non-holders), C437, C438 (now
  one broker read), stuck parity with Agency HQ, All processors through `p_owner` only, the period guard and its 3,660-day cap, C451 and
  C453 are untouched by this round. The page's other changes are the `nextProgram` and `upkeepLines` calls and the no-hub money props.

## Findings (new or still open)

### Critical

None.

### Important

None.

### Minor

**R1. The no-hub page's money wiring has no page-level or end-to-end check.**
- Where: `src/app/(app)/clients/[clientId]/funding/(hq)/page.tsx:151-157` (`numberCells(…, money, false, { month, year })` and
  `<FundedFiles … money={money !== null} />`).
- What is wrong: the unit tests render `FundingNumbers` and `FundedFiles` both ways, but nothing renders the no-hub page for a member
  without the money grant. `plans.spec.ts`'s no-hub tests sign in as an owner, and `funding-hq.spec.ts`'s client has the hub. A page mutant
  such as `money={true}` on `FundedFiles` survives every test. No dollar leaks today (checked by reading, above).
- Fix: when a no-hub spec next gains a staff member without the money grant, assert that their Funding HQ shows "N files" in the funded
  tiles, no "Funded" column in the funded list, and no "$" amount in the HTML and RSC payload. This can be carried as a follow-up. It does
  not block the merge.

## Still accepted from the first review

A stop's board opens business funding only and does not carry the processor (concern 2), and the no-figure volume line has no 30-day
count because `funding_lender_stats` (lane 1) gives none. Both are as ruled and recorded in the report.
