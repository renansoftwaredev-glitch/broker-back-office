# Task 74 report: recurring and condition waits, and the workflow's time zone (+ carries 1–9)

Status: DONE_WITH_CONCERNS (every check passes; the concerns are limits and questions for later tasks, listed at the end)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE 34143d0.
Commit: `bd2f77b feat(engine): recurring and condition waits in the contact's or the business's time zone` (21 files, staged by path; tree
clean afterwards; not pushed).
Read first: task-74-brief.md, task-74-carries.md, dispatch-common.md, progress.md (rulings and carries, EN18/EN19/EN70), preflight.md (T74
rows), task-6/7/9/10/14/73 reports with fix rounds, the plan's Global Constraints, Amendments B3/B7 and Task 74, the newest SQL bodies
changed (below), `node_modules/next/dist/docs/01-app/01-getting-started/05-server-and-client-components.md` (the step card and builder are
client components; no new Next API is used).

## Built, file by file

### `src/lib/automation/definition.ts`
- Wait kinds gain `{ kind: "recurring"; weekdays?: number[]; month_days?: number[]; at: "HH:MM" }` (weekdays 0–6, month days 1–28, each
  once; exactly one of the two lists: "Choose days of the week or days of the month, not both") and `{ kind: "conditions"; when: BranchWhen
  (branchWhenSchema, so a v1 contact filter still reads); recheck_minutes (default 60, 15–1440 [A]); timeout_minutes?; on_timeout }`.
- An empty day list saves as a draft (a fresh card has no day ticked, so "Tuesday and Thursday" is two ticks); strict mode refuses it:
  `INVALID_PARAMS` "Choose at least one day for this wait." (strictErrors).
- The node refine "The timeout cannot be longer than the wait's limit" now covers any wait with `timeout_minutes` (event and conditions).
- `childLists` returns a condition wait's `on_timeout`, so `walkNodes`, `findNode`, `nextNodeId` (the give-up steps rejoin after the wait),
  publish checks and the builder treat it as they treat an event wait's.
- `settings.timezone: "contact" | "business"`, zod default `"contact"`. Optional in the TS type (hand-built definitions and fixtures compile
  unchanged; only `"business"` changes anything).
- Carry 9: "An if/else needs at least one path" / "An if/else can have at most 10 paths".

### `src/lib/automation/step.ts` (executor)
- `hold()` takes `quiet` (passes `p_quiet`).
- Recurring: on arrival `nextFire()` reads the contact's `timezone` (only when the setting is not `business` and the run has a contact),
  then `engine_next_fire({ weekdays | month_days, at }, zone, now)` through scopedDb (null zone = the client's). The rest is the duration
  wait's path: `wait = {node, until}`, a `waiting` line, `WAIT_MAX` beyond `max_days`, M7 wake rule. No time back (null) → `failed
  INVALID_DEFINITION` (cannot happen for a parsed version).
- `runConditions()`: `loadFacts(ctx.db, run, ctx.now, ctx.client.timezone)` + `matchesWhen` (Task 73's matcher and facts, EN70 client day)
  on every visit.
  - Arrival, met → next node at once (engine_apply's `step_done` only).
  - Arrival, not met → `waiting` line `CONDITION_WAIT` `{until: give-up time}`; `wait = {node, conditions: true, timeout_at}` with
    timeout_at = now + (timeout_minutes ?? max_days × 1440) min (EN18); `next_run_at = min(now + recheck_minutes, timeout_at)`.
  - Later visit, met → `resumed CONDITION_WAIT` line, next node.
  - Later visit, claimed at/after `timeout_at` (next_run_at, the DB clock, M7) → `resumed WAIT_TIMEOUT`, then `on_timeout[0]` (else next).
    Met wins over a timeout reached at the same visit.
  - Otherwise `engine_hold(..., 'CONDITION_WAIT', ..., p_quiet => true)` until `min(now + recheck_minutes, timeout_at)`: no history line,
    no visit, `error_code = CONDITION_WAIT` while it waits.

### `src/lib/automation/test-run.ts`
- Recurring: "Would wait until the next Tuesday at 9:00 AM (contact's time zone)." (`recurringWords`, never a computed date in the
  words); the simulated clock moves to the next such time (`nextRecurring`, JS, in the setting's zone: `lookups.zone` = the contact's else
  the client's, or the client's for `business`), `detail.until` logged, `WAIT_MAX` like live (carry 2).
- Conditions: checked once with `matchesWhen(when, { ...facts, now })` at the simulated clock: met → `resumed CONDITION_WAIT` "Conditions
  met: goes on."; not met → `resumed WAIT_TIMEOUT` "Conditions not met in the test: after 30 days it goes down the 'gave up waiting'
  steps." (`duration()` words; "it goes on." when it has no give-up steps), clock moved to the give-up time, then `on_timeout[0]`.

### `src/lib/automation/describe.ts`
- `REASON_TEXT.CONDITION_WAIT` = "waiting until its conditions are met".
- Run log: `waiting CONDITION_WAIT` → "Waiting until its conditions are met, at most until 9:00 AM Tue, Nov 10 (contact's zone …)";
  `resumed CONDITION_WAIT` → "Its conditions were met: went on"; the give-up reads "The time to wait ran out: went on" (existing).
- `recurringWords(w, zone)`: "the next Tuesday or Thursday at 9:00 AM (contact's time zone)", "the next 1st or 15th of the month at …",
  "(business's time zone)". Shared by the card and the test run.

### `src/lib/automation/publish-check.ts`
`UNKNOWN_FIELD`, `UNKNOWN_TRIGGER`, `CONDITION_EMPTY` run on a condition wait's conditions too (one helper, `checkConditions`, for if/else
and condition waits; once per step).

### `src/components/step-card.tsx`
- The wait select: "For a length of time", "Until a date and time", "Until something happens", **"Until a day of the week or month"**,
  **"Until conditions are met"**. Switching away from a wait with give-up steps asks first (event or conditions).
- Recurring card: "Repeats on" (Days of the week / Days of the month); a fieldset "On these days" with seven named checkboxes (Sunday …
  Saturday), or "Days of the month" typed as "1, 15" (only 1–28, each once, reach the draft); "At" (`type="time"`, only a whole HH:MM reaches
  the draft) with the hint naming the zone; the sentence "Waits until the next Tuesday or Thursday at 9:00 AM (contact's time zone)." or
  "Choose at least one day.".
- Condition card: Task 73's editor (`ConditionSets`, now taking `legend` and `lead`) with legend "Goes on when" and the sentence "Waits
  until: Deal status is Won"; "Check again every (minutes)" (15–1440, hint: it also checks at once when something happens); "Give up after
  (days)" (max_days); "Checks again every 60 minutes and gives up after 30 days."; nested "If it gives up waiting" with its own step list.
  A new condition wait starts with one condition row (an empty value is caught at publish by CONDITION_EMPTY).
- The list helpers (`childList`, `setChildList`, `slotsOf`) handle any wait with `on_timeout`.

### `src/components/workflow-builder.tsx`
Settings: a native select "Days and hours follow" with "The contact's time zone (the business's when unknown)" / "The business's time
zone" (hint "For waits until a day of the week or month.").

### Database: `supabase/migrations/20261011133619_engine_waits.sql` (made with `npx supabase migration new engine_waits`)
- `private.local_instant(p_local timestamp, p_tz text)` (new, plpgsql stable, `search_path=''`, revoked from every API role): a wall time
  as an instant. A repeated time (fall back) is its **first** occurrence; a skipped time (spring forward) is **the moment the clocks
  change** (2:30 → 3:00; London 1:30 → 2:00 BST; Lord Howe's half-hour gap 2:15 → 2:30). Postgres's own `at time zone` gave the second
  occurrence and moved a skipped time by the gap (3:30).
- `private.next_fire` re-created from its only body (`20261010173449_workflow_functions.sql`): each candidate is `local_instant(...)`
  (diff: the select's candidate expression only). Revoke restated. Schedules get the same rule (consistent with recurring waits).
- `public.engine_next_fire(p_client_id bigint, p_params jsonb, p_tz text, p_after timestamptz)` replaces the 3-argument form (dropped; it
  had no caller): the executor reaches the database only through scopedDb, which always passes `p_client_id`. `p_tz` null → the client's
  zone. Definer, `search_path=''`, revoked from public/anon/authenticated, granted to service_role.
- `public.engine_match_events` re-created from its newest body (`20261011122555_engine_tags_on_create.sql`); body diff (script with
  asserted one-time replacements, `difflib` shown during the build): a `v_wakes` array; the wake is `wait ? 'conditions'` **or** a run
  leased at a node the version's definition says is a condition wait (`jsonb_path_exists(v.definition, '$.** ? (@.id == $n &&
  @.wait.kind == "conditions")')` — its arrival is in progress); the wake no longer requires `r.contact_id = v_contact` (the outer filter
  already is "the event's contact or its subject"), so a deal run with no contact wakes on its deal's event; and `late` is set when
  `((patch and urgent) or wake) and locked_until is not null`. Lock order unchanged (event contact KEY SHARE → workflows KEY SHARE → runs).
  Grants restated.

### Tests
- `tests/unit/automation/definition.test.ts`: the brief's three tests plus "a condition wait's give-up steps rejoin the main line", the
  settings default/values tests updated for `timezone`, carry 9's two messages.
- `tests/unit/automation/test-run.test.ts`: the brief's two tests, each also proving the simulated clock moved through the wait (a branch
  on "Contact created more than N days ago" after it).
- `tests/unit/automation/step.test.ts` (+6): engine_next_fire args (zone: contact's / null for no zone, business, no contact; no contact
  read for those), wake at its time, WAIT_MAX; condition arrival met/not met (exact p_next), quiet hold args and the give-up cap, re-check met
  line, timeout path by the DB clock, met at the last moment, EN18 timeout_minutes.
- `tests/unit/automation/publish-check.test.ts` (+4), `describe.test.ts` (2 assertions), `actions/workflows.test.ts` and
  `packs/content.test.ts` (parse output now carries `timezone: "contact"`).
- `tests/integration/engine-waits.test.ts` (new, 6; now = Wed 2026-10-14 15:00Z, contact in Los Angeles, client in Chicago): recurring
  contact zone → `next_run_at 2026-10-20T16:00:00Z` (then wakes and completes); business setting → `14:00Z`, and a contact with no zone →
  `14:00Z`; condition wait goes on at the next tick after the deal moves to won (deal workflow); three quiet re-checks (one `waiting`, no
  `held`, visit unchanged) then the give-up task; carry 1 twice: a deal won while the re-check is running, and while the run is arriving, are
  each seen **in the same tick**.
- `supabase/tests/engine_waits.test.sql` (new, 30): DST both ways (Chicago spring 2:30 → 3:00 and next day 2:30; London; Lord Howe;
  Chicago fall 1:30 first occurrence, then a week later, a daily 1:30 reached in the repeated hour waits for the next day), month days,
  `local_instant` grants; engine_next_fire zones, unknown client, no day (22023), grants/definer/old form gone; the matcher marks a leased
  re-check and a leased arrival `late`, wakes a held one without a mark, leaves a leased run at another step alone, wakes a deal run with
  no contact by its deal's event; the quiet hold then leaves the run due now with no `held` line; the arrival's engine_apply leaves it due
  now; an unmarked quiet hold waits its time; a claim takes the mark off; an event for a contact with no condition wait marks nothing.
- `supabase/tests/segments_client_day.test.sql` (new, 11; carry 8): client zone Kiritimati or Pago Pago (whichever date differs from UTC's
  now), Renews30/Renews31 (date field), MadeBefore/MadeAfter (created_at one minute either side of the client's midnight 30 days back);
  five filters, whole client and one contact at a time (`p_contact_id`), as the owner at aal2.
- `supabase/tests/workflow_functions.test.sql`: the three engine_next_fire grant lines name the new signature.
- `tests/e2e/workflows.spec.ts` (+1): "an owner sets a Tuesday and Thursday 9 AM wait and the card reads it back" (the five wait kinds in
  words; "Choose at least one day."; two ticks and a time → the sentence; the zone select's two options, switched to the business's →
  the sentence follows; a condition wait: Deal status / Won / give up after 30 → "Waits until: Deal status is Won" and "Checks again every 60
  minutes and gives up after 30 days."; reload keeps all; no codes on either card; month days "15, 1" → "the next 1st or 15th of the month";
  publishes; 375 px without sideways scroll; axe clean).

## Carries

| Carry | How it is met | Test |
|---|---|---|
| 1 condition wake latency | Matcher marks a condition wake on a **leased** run `late` (the existing mark; `fired`/`stop` never overwritten, `wait \|\| …`), including a run whose arrival is in progress (node is a condition wait, wait not set yet). `engine_hold` (quiet re-check) and `engine_advance` (arrival) then leave it due now; the claim drops the mark. Worst case below. | int ×2 (same tick); pgTAP 16–27, 30; mutants below |
| 2 same evaluator | `matchesWhen` + `loadFacts` with `ctx.client.timezone` (EN70) as branches; `simulateRun` advances its clock through recurring (JS next time) and condition (give-up time) waits and evaluates with it | unit test-run ×2 (branch after the wait), step ×4 |
| 3 workflow zone, DST | `settings.timezone` (contact → contacts.timezone else client; business → client); `local_instant` in `next_fire`: skipped 2:30 → 3:00, repeated hour fires once (first occurrence) | pgTAP 2–8 (both transitions, three zones); int ×2 zones |
| 4 give-up timeouts | EN18: `timeout_minutes` (new, optional) else `max_days`; history `resumed WAIT_TIMEOUT` "The time to wait ran out: went on"; `REASON_TEXT.CONDITION_WAIT` | step EN18; int give-up; describe |
| 5 exactly once / leases | waits re-arm only through `engine_apply` / `engine_hold`; no send path touched; lock order unchanged | all engine suites pass |
| 6 builder | kinds in plain words; zone picker a labelled native select; e2e adds a recurring and a condition wait | e2e + axe |
| 7 rules | `migration new`; newest bodies; grants restated; EN13 in the header; `demo:reset` after every run that matched events | — |
| 8 EN70 pgTAP | `segments_client_day.test.sql` | 11/11; red with the old body |
| 9 Path wording | definition.ts messages | definition unit |

## Worst-case condition-wake delay

From an event's commit to the re-check that sees it, with pg_cron's 30-second `engine-tick`:
- Run idle (held at its condition wait): the next tick's matcher makes it due now and the same round claims it → **≤ ~30 s** (one tick).
- Run mid-step (leased: its re-check or arrival is running): marked late; the step's own write leaves it due now; the next round of that
  tick, or the next tick, claims it → **≤ ~30 s after that step ends** (the int tests show it within the same tick).
- Bounds: a matcher backlog (> 50 events per round, 35 s tick budget) adds rounds; a crashed executor's lease must expire first (120 s,
  next_run_at already now → ≤ ~150 s); on an old pg_cron (`* * * * *` fallback) a tick is 60 s. A kick from an intake route can be sooner.
- Before this task: up to `recheck_minutes` (60 by default).

## TDD evidence
- Red: unit 15 failed in 3 files (definition 7, test-run 2, step 6); integration 6/6 failed (runs `failed` INVALID_DEFINITION: the strict
  parse refused the new kinds); pgTAP engine_waits failed 7 of the 9 that ran, then stopped (`local_instant` missing); publish-check 3 failed
  with the old publish-check.ts stashed; the e2e test failed (option list) with the two UI files stashed.
- `segments_client_day` passed at once (it guards EN70, already shipped); mutation: with the older body (`20261011052718`) applied, tests
  2–11 failed; the newest body restored → pass.
- Matcher mutants (applied in the DB, int file run, body restored): late not set for wakes → both carry-1 int tests fail; the old matcher
  body → the same two fail.
- Green after implementing: every suite below.

## Counts (in this worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Check | Result |
|---|---|
| `npm run test:db` | 52 files, 3200 tests, PASS (3159 + 30 engine_waits + 11 segments_client_day) |
| `npm test` | 147 files, 3905 passed (3883 + 22) |
| `npm run test:int` | 19 files, 155 passed (149 + 6); then `npm run demo:reset` |
| `npm run gen:types` | one line: `engine_next_fire` Args gain `p_client_id` |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npx playwright test tests/e2e/workflows.spec.ts` (port 3100) | 22 passed (21 + 1), run twice (the second after the last edit); then `npm run demo:reset` |
| afterwards | port 3100 free, no dev server or background process |

## Deviations (and why)
1. **`engine_next_fire` gains `p_client_id`** (old 3-argument form dropped, no caller): the executor's database is scopedDb, which always
   adds `p_client_id`. It is used: `p_tz` null means the client's zone.
2. **`private.next_fire` changed for schedules too**: one DST rule for recurring waits and schedules (a daily 2:30 schedule fires at 3:00
   on the spring-forward night instead of 3:30; a 1:30 schedule fires at the first 1:30 on the fall-back night instead of the second). No
   test or template used those hours.
3. **Matcher wake by subject**: a deal run with no contact now wakes on its deal's event (it never woke before). Arrival detection reads the
   version's definition for leased runs only.
4. **Empty day lists save as drafts** (strict refuses with `INVALID_PARAMS`), so a fresh card needs only the owner's own ticks.
5. **`timeout_minutes` on condition waits** (optional, ≤ max_days of minutes), per carry 4's EN18; the card edits `max_days` ("Give up
   after (days)") and only shows a timeout in minutes.
6. **`settings.timezone` optional in the TS type** (zod always fills "contact"); default "contact" per the brief (carry 3's "default the
   client's zone" read as the fallback for a contact with none).
7. **Test-run kinds and words**: both condition outcomes are `resumed` lines (CONDITION_WAIT / WAIT_TIMEOUT); sentences end with a period
   like the other wait lines; "after 2 hours it goes on." when there are no give-up steps. The recurring words are not computed, but the
   simulated clock is (carry 2), with a JS mirror of next_fire.
8. **History**: the condition wait's `waiting` line carries `CONDITION_WAIT` and the give-up time; a met re-check writes `resumed
   CONDITION_WAIT`; met on arrival writes nothing extra (engine_apply's `step_done`).
9. **Publish checks** UNKNOWN_FIELD / UNKNOWN_TRIGGER / CONDITION_EMPTY extended to condition waits.
10. **Files beyond the brief's list**: publish-check.ts, database.types.ts, the migration, two new pgTAP files, workflow_functions.test.sql,
    publish-check/describe/step/workflows-action/pack-content unit tests (the last two: parse output now includes `timezone`).

## Concerns for later tasks
1. **"Wait until the deal is won" in a contact workflow never holds**: `loadFacts` reads a contact run's most recently updated **open**
   deal (Task 73 [A]); a won deal is no longer open, so `deal.status is Won` / `deal.stage_kind is Won` cannot match there. It works in a deal
   workflow ("Who it runs for: Deals", as the integration tests use). Needs a ruling: a publish warning on won/lost deal conditions in
   contact workflows, or facts that read the newest deal of any status (which would change Task 73's branches too).
2. **"Until a date and time"** still converts the owner's entry in the client's zone (EN19) whatever `settings.timezone` says: one instant
   for every contact. Task 81 or a ruling can revisit.
3. **Test-run clock on DST nights**: the JS mirror (`wallClockToIso`) moves a skipped time by the gap (3:30) where the live run uses the
   change (3:00); words are the same, only the simulated clock differs by up to the gap (ponytail comment).
4. **Wake cost**: every event for a waiting run's contact or subject costs one re-check (two reads, a quiet hold, no history, no visit),
   as B3 accepted. A contact with a heavy event stream re-checks often.
5. **The zone is read at arrival**: a contact whose zone changes during a recurring wait keeps the stored time.
6. **Task 81** reuses the setting: TS `def.settings.timezone === "business" ? client zone : contact zone ?? client zone`; SQL
   `engine_next_fire(client, params, null, after)` is the client's zone.
7. **EN13 / merge checklist**: the newest bodies of `engine_match_events`, `private.next_fire` and `public.engine_next_fire` are now in
   `20261011133619_engine_waits.sql`.

## Fix round 1

Commit: `842bfc9 fix(engine): moved runs re-arrive at a changed wait, contact workflows read the latest deal, quiet closed-day holds` (10
files, staged by path; tree clean; not pushed). `bd2f77b` is untouched. No SQL changed (no migration; the database was not reset).
Ruling EN71 applied.

| Item | Where | Change |
|---|---|---|
| 1 EN71 | `conditions.ts` `loadFacts`; `actions/workflows.ts` (comment); `step-card.tsx` | A contact run's deal is the contact's most recently updated deal of **any** status (`order by updated_at desc, id desc limit 1`, no status filter); a deal run still reads its own deal. Branches and condition waits, live and test runs, all read through `loadFacts`, so all follow it. Concern 1 of the first report is settled. Builder help: in a contact workflow, a condition editor using a deal field shows "Deal conditions read the contact's most recently updated deal, open, won or lost." |
| 2 moved runs | `step.ts` `runWait`, `runConditions` | A stored wait whose shape does not fit the node is a fresh arrival. `runConditions`: `arriving = wait.node !== node.id \|\| wait.conditions !== true`. `runWait`: armed only when `wait.node` is the node and, for an event wait, `wait.event` equals the node's event and `timeout_at` is set; for duration, until and recurring waits, `until` is set. Otherwise it arrives. (I also re-arm an event wait whose stored event is another one: it would never resume on its new event.) |
| 3 closed days | `step.ts` step 3 | On a closed day, a run already waiting at its condition wait (`wait.conditions && wait.node === node.id`) is held with `p_quiet`, so event wakes write no `held` lines. A run arriving there is held with its line, as before. |
| 4 one copy each | `describe.ts` exports `WEEKDAYS`; `definition.ts` exports `TIME_OF_DAY` (the schema uses it); `step-card.tsx` imports them and `duration` from `test-run.ts` | The card's local copies are gone. "gives up after" reads `duration(timeout_minutes ?? max_days × 1440)`. |

### Tests
- `step.test.ts` (+3, plus one changed assertion):
  - A 3-day wait's `{node, until}` at what is now a condition wait (not met) arrives. It writes a waiting line and makes a new `timeout_at` 30 days out; it does not give up. An event wait's `{node, event, timeout_at}` does the same.
  - The reverse: a condition wait's `{node, conditions, timeout_at}` at a recurring wait asks for `engine_next_fire` and waits until that time. At a duration wait it waits 60 minutes. An event wait whose event changed arrives for the new event.
  - Closed days: a run waiting at its condition wait gets `CLOSED_DAY` with `p_quiet: true`; a run arriving there gets `p_quiet: false`.
  - The branch test's deal read filters are now `{contact_id}` only.
- `engine-waits.test.ts` (+1): "a contact workflow waiting for the deal to be won finishes when the contact's deal is won" (contact.created → condition wait on deal status Won → tag).
- `engine-branches.test.ts`: renamed to "a contact's run reads its most recently updated deal, open or closed". The lost deal, updated last, is read. A contact whose deals are deleted has none.
- e2e: the Task 74 test also checks the EN71 help line on the condition wait card.
- Red first: the 3 new step tests and the changed branch test failed (4); the 2 integration tests failed (contact run stayed waiting; the lost deal was not read). Green after the change.

### Commands and outputs (worktree)

| Command | Output |
|---|---|
| `npm run test:db` | 52 files, 3200 tests, PASS (no SQL change) |
| `npm test` | 147 files, 3908 passed (3905 + 3) |
| `npm run test:int` | 19 files, 156 passed (155 + 1); then `npm run demo:reset` |
| `npm run gen:types` | no change |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npx playwright test tests/e2e/workflows.spec.ts` (port 3100) | 22 passed; then `npm run demo:reset` |
| afterwards | ports 3100 and 4699 free, nothing left running |

### Notes
- EN71 changes Task 73's contact-workflow branches too: a contact whose newest deal is won or lost now meets "deal status is Won/Lost" and no longer reads an older open deal. That is the ruling's intent, and both the branch test and the condition-wait tests pin it.
- The test run's panel still names the deal only for deal workflows (Task 73 fix round); contact workflows read the same latest deal without naming it.
