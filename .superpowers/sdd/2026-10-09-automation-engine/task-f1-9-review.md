# Task F1-9 review (fresh reviewer, 2026-11-09)

Lane 2, `feat/lane2-f1-9`, base 14b95d51, head 1908d6ad (3 commits: 58784db6 C451, 15379422 failing first, 1908d6ad feat; 21 files, +1,598
-318). Read: the F1-9 brief (bars (a) to (j), C437, C438, C451, C453), the report and the package; spec revision 1.7 §5, §17.0, §17.2, §17.6,
§17.7, §20, §21, §23; the F1-2c report (all three rounds); every changed file in full; lane 1 read only: `src/lib/funding/hq.ts`, `phases.ts`,
the three HQ migrations, `src/lib/hq/*`, `src/lib/data/lenders.ts` (`loadBroker`), `src/lib/plans/*`; the specs that open Funding HQ but were
not run (`deadlines`, `vault`, `loading`, the rest of `plans`); screenshots `hq-money-1440`, `hq-staff-1440`, `hq-money-390`,
`hq-staff-processor-390`. Controller ruling EN718 applied: today's state deadlines stay; I only checked that nothing new was added for state
rules, registrations or state warnings (nothing was).

## Verdict

**Fix round needed: two Important findings.** I1 is a merge-gate break in `deadlines.spec.ts` (a one-line setup fix). I2 is bar (g), "Next
lender to join", which has no test at any level and whose rule lets a paused or applying lender through. Everything else is Minor. The
rest is well built: the money grant holds on every new section, C437 and C438 are met, the stuck answer agrees with Agency HQ, the period
guard matches the SQL's own, C451 still proves a runaway stream is stopped, and C453 checks every record's fields before anything is saved.

## Findings

### Important

**I1. `deadlines.spec.ts` will fail: the new "No business address" card keeps Needs you from ever being empty.**
- Where: `src/app/(app)/clients/[clientId]/funding/(hq)/page.tsx:192` (the hub path now adds `hqNeeds`, whose last card is the missing
  broker address); `tests/e2e/deadlines.spec.ts:75` (`region.getByText(/^Nothing needs you today/)` must be visible).
- What is wrong: the deadlines client is made by `createPackClient`, which puts a funding client on the internal plan ("Own account", every
  module on), so it has the lender hub and gets the new route page. It has no broker profile, so `funding_hq_route` gives
  `broker_address_missing: true` (`not exists (... b.address ~ '\S')`) and `hqNeeds` adds "No business address". The F1-9 e2e screenshots
  show that card on a fresh funding client too. On today's page this client had nothing left after Texas was marked and California
  skipped; on the new page the address card stays.
- Failure: the merge gate (or the next full e2e) runs `deadlines.spec.ts`; after "Does not apply" on California the region still lists
  "No business address", the "Nothing needs you today" line never shows, and the test fails at line 75.
- Fix: in `deadlines.spec.ts`'s `beforeAll`, give the client a broker profile with an address (one `localQuery` insert), so the test keeps
  checking what it was written for. Do not drop the assertion. Then run `deadlines.spec.ts`, `vault.spec.ts` and `loading.spec.ts` once
  under the lock (see "The specs not run" below). The spec sits outside lane 2's file list, as `plans.spec.ts` did; the controller may
  want to name it in the fix brief.

**I2. "Next lender to join" (bar (g)) has no test, and its rule offers a lender the client already works with.**
- Where: `page.tsx:177-184` (the pick, inline in the page); `src/components/funding/hq/next-lender.tsx`.
- What is wrong:
  1. No unit test, e2e step or mutant covers the pick, the "N more on Programs" count or the Start button. The e2e client has no Open-now
     program, so the page only ever shows "No program is open to you now"; the 44 px check on "Start the application" at 390 px is skipped
     (`if (await action.count())`), and every screenshot shows the empty state. Dropping `p.opportunity_id === null`, or the status check, or
     taking the last program instead of the first, passes every test. The spec's practice (§21) is one killed mutant per rule.
  2. The rule skips only `status === "active"`. A lender that is `paused` (joined, agreement on file, "Leaves matching; open files
     continue"), `applying` (marked by hand on its lender page, with no tracker deal) or `offboarded` still passes when its program's
     `opportunity_id` is null.
- Failure: Lakeshore is a joined lender, paused for a month; its program sits in Programs' Open-now group and was never started through the
  tracker. Funding HQ says "Next lender to join: Lakeshore. Its entry gates match your broker profile." with a Start the application button.
- Fix: move the pick into a pure function in `words.ts` (for example `nextProgram(open)` returning the program and the count), offering
  only a program whose application is not started and whose lender is a prospect (or has no lender row); unit cases for a started program,
  an active, paused and applying lender, the order (first of Programs' own order) and "N more"; one mutant per rule. In the e2e, seed one
  Open-now program (gates the e2e broker meets) so the page shows the line and the button, assert its words and its 44 px at 390, and take
  one screenshot of it.

### Minor

**M1. A hand-typed period in year 0000 turns Funding HQ into an error page.**
- Where: `src/components/funding/hq/words.ts:46-57` (`isDay`, `hqPeriod`).
- What is wrong: JavaScript reads "0000-01-01" as a real day, so `hqPeriod("0000-01-01", "0000-12-31", …)` keeps it. Postgres has no year
  0: `select '0000-01-01'::date` fails with "date/time field value out of range" (checked on the lane 2 stack). `hqScorecard` then throws
  and the whole page errors. A date input cannot produce year 0, so only an edited address reaches it.
- Fix: refuse a day before "0001-01-01" in `isDay` (falls back with the "could not be read" line), and add the case to the unit test.

**M2. The deals board's phase filter runs after the 500-deal cap, and hides the cap's note.**
- Where: `src/app/(app)/clients/[clientId]/pipelines/page.tsx:52-54` (newest 501 deals of the pipeline, any status), `:88` (phase filter
  on those), `:152` and `:191` (the "newest 500" notes test `found.length` after the filter).
- What is wrong: with `?phase=`, `found` almost never passes 500, so neither note shows, while files of that phase older than the newest
  501 deals of the pipeline (won and lost included) are silently missing.
- Failure: a broker with 700 business funding deals clicks the Documents stop, which says "1 stuck, 40 days". The stuck file is older than
  the newest 501 deals, so the board shows "No deals in this phase" with no note.
- Fix: read the deals with `.in("stage_id", <the phase's stage ids>)` when a phase is set (the stages are needed first), or keep the note
  from the unfiltered count ("Showing deals among the newest 500").

**M3. The broker profile is read twice on every hub load.**
- Where: `page.tsx:163` (`broker_profiles.insurance_expires_on`) and `page.tsx:166` (`loadBroker`, which already selects that column,
  `src/lib/data/lenders.ts:35`, and returns it as `profile`).
- What is wrong: against C438's "one request loads each read once" in spirit (C438 names the HQ reads and `funding_files`, which are once).
- Fix: drop the select at line 163 and pass `broker.profile?.insurance_expires_on ?? null` to `upkeepAlerts`.

**M4. The lender upkeep line shows funded dollars to members without the money grant.**
- Where: `page.tsx:170-176` builds upkeep for every viewer; the words are `upkeepAlerts` in `src/lib/funding/hq.ts:194-198` (lane 1):
  "$12,000 funded with Lakeshore in the last 30 days, below the agreement's volume minimum of $50,000."
- What is wrong: the new page hides funded dollars from non-holders everywhere else (the sentence, R8; the scorecard's Funded column,
  F1-2c choice 2), but this kept line still gives a lender's 30-day funded dollars. The e2e's `MONEY_MARKERS` check passes only because
  the fixture's lenders have no volume minimum. Not a commission or fee figure, and the volume minimum itself is on the lender page for
  every member, so this is the open F1-2c concern 2 ("are funded dollars money?") showing up on the new page, not a breach of FR49.
- Fix: a controller ruling first. If funded dollars are money, the page shows that alert without dollars to non-holders (a no-dollar
  wording in `hq.ts` is lane 1's; or the page filters by `powers.money` and words it itself) and the e2e fixture gets a volume minimum. If
  they are not, say so in the ledger, and the sentence's count-only rule stays a design choice.

**M5. On a phone a scorecard row can read a bare "None" with no label.**
- Where: `src/components/funding/hq/scorecard.tsx:75-90` ("Late or short" has no `unit`; DataList prints a column's words on the phone's meta
  line only through `unit`).
- What is wrong: at 390 px a money holder's row reads "None None clawed back" (visible in `hq-money-390.png`); the first "None" is late or
  short, with nothing saying so. The "$2,400 late" and "$1,000 short" cases carry their own word.
- Fix: give the column a unit ("late or short"), or make its empty cell "None late or short".

## Concerns 2-7

**2. The `?phase=` edit to the deals board.** Safe for every other pack and pipeline. The filter applies only when `isRoutePipeline(pipeline.key)`
(the two funding pipelines) and the value is exactly one of `PHASES`; anything else (junk, wrong case, a second value, a non-funding
pipeline, `?mine=1`) gives today's unfiltered board, raises nothing and is never echoed into the page. It filters rows row-level security
already returned, so it cannot show anything the viewer could not see before. The pipeline tabs carry the phase, so personal funding's
files are one tab away at the same phase; the stop's count includes them while the link opens business funding. Gaps: M2 (the cap), and the
processor is not carried, so with a processor chosen a stop's count can be lower than the board it opens. Both are acceptable to merge
with M2 fixed or noted.

**3. "Needs you" with a count instead of "3 things need you".** Agree. `AttentionList` is shared with Agency HQ and four specs find the region
by `/^Needs you/`. One note for the controller: §17.2 item 3 lists the stuck file and the late commission before today's state deadlines;
the page keeps today's order (vault alert, deadlines, then the rest), which is also Agency HQ's ranking (`deadline` before
`funding_stuck`) and fits EN718's "exactly as they are". I did not count it as a finding.

**4. Lender upkeep kept.** Agree: nothing else on the hub shows it, dropping it would lose working alerts, and `plans.spec.ts` expects it.
See M4 for its dollar figures.

**5. Dollars asked shown to every member.** Right. §17.2 item 2 marks only the commission part of the facts line as money-grant; the asked
amount is the deal's own requested figure, which every member sees on the deal, and F1-2c's review allowed `asked_cents`. On the hub page
a non-holder gets no commission, fee, late commission or funded-dollar figure (checked in the code and the e2e's HTML and RSC checks),
except M4's upkeep line. The no-hub page still shows funded dollars to every member (the tiles and the funded list), unchanged from
today: F1-2c concern 2, still unruled.

**6. Without the lender hub the page keeps its earlier panels.** Right for now: all three reads refuse with PL001 without the hub, so the
page cannot draw the route, and keeping today's panels loses nothing. The no-hub stuck lines now give every reason, as Agency HQ counts
them (bar (i)). Whether the route should answer without the hub is F1-2c concern 1, a ruling, not a fix here.

**7. "Next lender to join" skips started programs and active lenders.** Right in intent (a literal first Open-now program can name a lender
already joined), but the rule is too narrow and untested: see I2.

**The specs not run.**
- `deadlines.spec.ts`: will fail at line 75 (I1).
- `vault.spec.ts`: likely green. Its one Funding HQ step clicks "See the full vault access log" in the Needs you region, which is unchanged.
  `loadBroker` now selects `vault_values` and `vault_documents` on each hub load, but a select writes no access-log row, so the log's
  exact count of 6 holds.
- `loading.spec.ts`: likely green. It checks only that the loading state's h1 "Funding HQ" shows before the data; `loading.tsx` keeps the title.
- The rest of `plans.spec.ts`: I found no other Funding HQ locator outside the six tests that were run.

## Checked and fine

- **Money grant:** `hqMoney` is called only for `powers.money` (`page.tsx:160`); the Commissions section is not rendered without it; the
  scorecard's money columns exist only when the read sent the keys (`scoreRows` adds `money` only then), so they are absent, not blank; the
  sentence and the late commission come from the route, which leaves those keys out for non-holders. Nothing route-shaped reaches the
  browser: the headline, renewals and scorecard are server components, and `NextLender` gets only an id and two names.
- **P1 (the page asking `funding_hq_money` for a non-holder, error swallowed) is equivalent**, as claimed: `funding_hq_money` raises CR007
  unless the client is in `private.money_client_ids()` (`20261108125618_funding_f1_hq.sql:215-216`), and neither fix migration re-creates it.
  The real mutant (drop the gate, no swallow) errors the staff page, so the e2e kills it.
- **C437:** the facts line says "has sat N days in <stage>" only when `reasons` holds `stage` and `days` is set, else the first reason in the
  needs card's words; `Renewals` carries `id="renewals"`.
- **C438:** route, scorecard and money are each read once; `funding_files` is not read on the hub path; the team is read once and shared
  (M3 is the one double read).
- **Stuck agrees with Agency HQ:** both use `stuckReasons`' five rules on `funding_files`' stage clock (the route was proven equal in
  F1-2c's integration parity); the e2e checks the same file and reason on both pages.
- **All processors:** only `hqRoute` takes the owner (a UUID or nothing); `hqMoney` and `hqScorecard` take none, so the Commissions section
  and the scorecard stay client-wide. The dollar sentence and the late commission follow the processor because the route's money keys
  follow `p_owner` (F1-2c choice 4, reviewed there). Any UUID only narrows the client's own deals; no cross-client read.
- **Period picker:** no period gives Jan 1 to today; one end only, out of order, not a real day or over 3,660 days falls back and says so;
  the cap matches the SQL's `p_to - p_from > 3660` (both keep exactly 3,660). Only M1's year 0 slips through.
- **C451:** the two memory checks pass a 1-hour deadline inside a 120 s bound, so a refusal in time can only come from the memory guards,
  and each asserts the refusal and that its worker was stopped. Without either guard the scan answers a blank page and fails; the deadline
  path keeps its own timed test. Not hollowed out.
- **C453:** `staffCustom` runs `validateCustom` over every definition of the company, contact and deal before `setBusy` and before any
  action; asked inputs are named `<record>-custom.<key>`, matching `CustomFieldInput`'s id; each refusal is keyed to its input or to the
  form's own question; the e2e shows the field marked, focused, described "Required" and no company saved.
- **WCAG and words:** the route is an `<ol>`, each stop one link (44 px) whose name holds its visible words; amber stops have an icon and
  words; the commission and approval bars are `aria-hidden` with every figure in words beside them; at 390 px the route goes down the
  card and nothing scrolls sideways (screenshots and e2e). Every fixed word and built line passes `claimProblems`; no AI, tool or vendor
  name, no promised result, and no new state, registration or warning words.
- **Tests run here:** `npx vitest run` on `hq-page`, `staff-apply` and `hq-panels`: 3 files, 40 tests, all passed. One read-only query on the
  lane 2 stack to confirm Postgres refuses year 0 (M1).

## Not checked

No e2e run and no db reset (read-only review); the implementer's 20 unit and 5 page mutants were not re-run; no screen-reader pass.
