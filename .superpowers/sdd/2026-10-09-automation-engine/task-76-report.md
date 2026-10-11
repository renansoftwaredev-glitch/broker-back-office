# Task 76 report: add to or remove from another workflow, and "Calculate a value" (+ carries 1–8)

Status: DONE_WITH_CONCERNS (every check passes; the concerns are limits and follow-ups, listed at the end)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE e690ba8.
Commit: `bd961a6 feat(engine): add to and remove from other workflows, and calculate a value` (20 files, staged by path; tree clean
afterwards; not pushed).
Read first: task-76-brief.md, task-76-carries.md, dispatch-common.md, progress.md (EN10, EN13, EN32, EN39, EN45b, EN46, EN70, the Task 76
carry), preflight.md (T76 rows), task-4/6/7/9/10/13/75 reports with every fix round, the code and the newest SQL bodies they name
(`engine_effect` in `20261011114634_assignment_rotation_fixes.sql`, `engine_match_events` in `20261011133619_engine_waits.sql`,
`enrollments_act` in `20261011002348_engine_cron_fixes.sql`, `engine_advance`/`engine_apply` in `20261010205103_engine_steps.sql`,
`workflow_test_log` in `20261011145850_split_path_ids.sql`), and `node_modules/next/dist/docs/01-app/01-getting-started/05-server-and-client-components.md`
(the step card stays a client component fed by the server loader; no new Next API).

## Built, file by file

### `src/lib/automation/calc.ts` (new, no server imports)
- `CALC_OPS` (the brief's ten ops), `type CalcOp`, `type CalcType = "number" | "money" | "date"`, `CALC_TYPES`, `isCalcType`, `opsFor(type)`
  (date ops for a date, arithmetic for number and money, all ten with no field).
- `calculate({ type, value, op, amount })` → `{ ok: true, value } | { ok: false, code: "MISSING_VALUE" | "CALC_DIVIDE_BY_ZERO" | "CALC_TYPE" }`:
  - number and money are worked out as exact decimals with `BigInt` (each number read as the decimal it prints as: 0.1 is one tenth),
    then rounded once: money to whole cents, half away from zero; a number to 10 decimal places. `100 x 1.005` is 101 cents (Math.round
    on the float product gives 100). A result that is not a safe integer of cents, or not a finite number, is `CALC_TYPE`. Never NaN or
    Infinity.
  - dates are calendar days (`YYYY-MM-DD`); a month or year added to the 29th–31st lands on the month's last day when the day does not
    exist; a result outside years 1000–9999, a stored value that is not a calendar day, or a non-whole count is `CALC_TYPE`.
  - a date op on number/money or the reverse is `CALC_TYPE`; an empty value `MISSING_VALUE`; divide by 0 `CALC_DIVIDE_BY_ZERO`.
- `calcSentence(op, amount, field)`: "Add 6 months to Next service date", "Add $50.00 to Balance", "Multiply Balance by 1.5", "Add the value
  of Deposit to Balance", "Add as many months as Term to Renewal".

### `src/lib/automation/registry.ts`
- `ParamField.input` gains `"workflow"`; a `"field"` input's `options` are the field types it offers.
- `OPTION_WORDS`: `deal` "Deal", `number`/`money`/`date`, and the ten ops ("Add", "Subtract", "Multiply by", "Divide by", "Add days" … "Subtract years").
- `type WorkflowRef = { key: string } | { id: number }`, `type DescribeNames` (a field's label and type, a workflow's name) and
  `describeNames(fields, workflows)`. `ActionSpec.describe(params, names?)`; `defineAction`/`safeDescribe` pass `names` through (every
  existing spec ignores it).

### `src/lib/automation/catalog.ts` (group `Records`, connector `core`, delivery `internal`)
- `workflow.start` "Add to another workflow": `{ workflow: { key } | { id } }` (key `^[a-z][a-z0-9_]{0,39}$`, the workflows.key check; id a
  positive integer); default `on_fail` `task`; one field `workflow` (input `workflow`); sentence `Add them to the workflow "Reminders"`
  (or "another workflow" without names).
- `workflow.remove` "Remove from a workflow": `{ from: "this" | "all_others" | "all" | { key } | { id } }`; default `on_fail` `stop`; one field
  `from` (input `workflow`, label "Remove them from"); sentences "Remove them from this workflow / every other workflow / every workflow,
  this one too / the workflow "Nurture"".
- `calc` "Calculate a value": `{ object: "contact" | "deal"; field; op: CalcOp; amount: number | { field } }`; amount 0 or more, at most
  100,000,000,000, at most 6 decimals, whole for date ops ("Use a whole number of days, months or years"), a literal divide by 0 is
  refused ("A number cannot be divided by 0"); default `on_fail` `stop`; fields Record (select), Field (field, options number/money/date),
  Operation (select), Amount (number); the sentence comes from `calcSentence` with the builder's names.

### `src/lib/automation/effects.ts`
- `EffectRecord` gains `workflowId`, `workflowName`, `expect`.
- `buildEffect`: `workflow.start` → `run_start {workflow_id}`; `workflow.remove` → `runs_exit {all_others: true}` for "all_others"/"all", else
  `{workflow_ids: [id]}` (`[]` when the named workflow is gone: nothing to end); `calc` → `field_set {object (deal→opportunity), key, value,
  expect}`. A pinned `TODO(EN32b, Task 83)` sits on the `workflow.start` case (carry 1).
- `loadRecord` (run now includes `contact_id`):
  - `workflow.start` / `workflow.remove` with a named workflow: read through the run's `scopedDb` (the run's client only) by key or id. A
    start needs it on, not deleted, with `manual` in `trigger_kinds`, else `TARGET_NOT_STARTABLE` (with the workflow's name for the task
    title when found).
  - `calc` (`loadCalc`): the field's definition (and the amount field's), `CALC_TYPE` unless number/money/date, `FIELD_UNKNOWN` for a
    field the client does not define, the record's `custom` now (the run's contact, or its own deal; no record: `23514`), `calculate`,
    then the result in its stored form through `validateCustom` (money passed as dollars text, so the field's own rules convert it once;
    a negative balance is `FIELD_INVALID`, as a person's edit would be), and `expect` = the value read. `MISSING_VALUE` is recorded as
    `CALC_EMPTY` (deviation 3).

### `src/lib/automation/step.ts`
- `workflow.remove` "this": `engine_stop exited REMOVED_BY_STEP` at once (the next step never runs).
- `workflow.remove` "all": one `engine_apply` (runs_exit all_others) whose `p_next` is the same node with `wait = {stop: "REMOVED_BY_STEP"}`;
  the next claim (same tick) ends the run through the existing reply-stop path (`wait.stop` → `engine_stop exited`).
- A refused effect: `EN003` → `TARGET_NOT_STARTABLE`, `EN002` → `NO_ASSIGNEE` (as before); `40001` (a calculation's field changed) goes
  on the `TRANSIENT` ladder like any class-40 code and is worked out again from the new value. `fail()` takes the workflow's name for
  the task title (`FailOpts.workflow`).

### `src/lib/automation/describe.ts`
- `REASON_TEXT`: `TARGET_NOT_STARTABLE` "the other workflow is off or cannot be started by hand", `EN003` (same words),
  `CALC_DIVIDE_BY_ZERO` "a calculation divided by zero", `CALC_TYPE` "the calculation does not fit the field's type" (the brief's three,
  verbatim), plus `CALC_EMPTY` "a field it calculates with is empty" and `REMOVED_BY_STEP` "a step removed it from this workflow".
- `failureTitle(spec, code, detail, channel, workflow?)`: `TARGET_NOT_STARTABLE` → "Could not add them to <name>: turn it on and give it a
  'Started from a contact' trigger" ("the other workflow" without a name).
- `LogContext.workflowName?(id)`; a `removed` line by a workflow reads "Removed by the workflow «Booked lead»" (fallback "Removed by
  another workflow").

### `src/lib/automation/test-run.ts` (carry 8 and the new steps)
- A split in a workflow whose subject is `client`: one `failed` step `SPLIT_NEEDS_RECORD` "Would fail: a split needs contacts or deals to
  share out, and this workflow runs for the whole business. The run would stop here." and the walk ends (no "always takes this path").
- `TestLookups.names` (optional); internal and outside steps are said with the card's names; `workflow.remove` "this"/"all" pushes an
  `exited` step `REMOVED_BY_STEP` ("… The run would end here.") and ends the walk.

### `src/lib/actions/workflows.ts` (`runWorkflowTest`)
Reads the client's field definitions (object, key, label, type) and workflows (id, key, name) and passes `describeNames(...)` to the test run.

### `src/lib/automation/load.ts`
- `BuilderOptions.workflows`: the client's other workflows not in the trash (`id, key, name, enabled, manual`), RLS plus `client_id`.
- `loadRunLog`: the workflows named by `detail.by_workflow` in the shown lines, read by id in the client, passed as `workflowName`.

### `src/components/step-card.tsx`
- `ParamInput` case `workflow`: a native select. "Remove them from" offers "This workflow", "Every other workflow", "Every workflow, this
  one too", then the client's other workflows by name. "Workflow" ("Add to another workflow") lists the client's other workflows; one
  that is off or has no "Started from a contact" trigger is listed `disabled` with the reason ("Nurture (it is off)"). A stored key is
  shown as its workflow; a ref to a workflow that is gone shows "A workflow that no longer exists". A choice stores `{ id }`.
- `CalcFields` (the card's body for `calc`): Record, Field (number/money/date fields of that record, "A field that no longer exists" for a
  stale one), Operation (only the ops that fit the field's type, in words), then the amount: "How many days/months/years" (whole), "Amount
  in dollars" for money added or taken away (kept in cents, the existing `AmountField`), "Multiply by" / "Divide by" / "Number" otherwise.
  Changing the record clears field and op; a field of another type clears an op that no longer fits. The card's sentence above reads
  "Add 6 months to Last service".
- The generic `field` input honours a field's `options` (types); every card's sentence gets the builder's names.

### `supabase/migrations/20261011154034_engine_other_workflows.sql` (made with `npx supabase migration new engine_other_workflows`)
`private.engine_effect` re-created from its newest body (`20261011114634_assignment_rotation_fixes.sql`, lines 76–300); a script built it
with asserted one-time replacements and a `difflib` diff of the bodies shows only:
- declarations `v_idle bigint[]`, `v_step public.step_runs`;
- `field_set`: an optional `expect`; the update writes only while `custom -> key = expect`; nothing updated while the record exists →
  `40001` (contact and deal alike); without `expect` it is the old behaviour;
- `run_start`: after the existing same-client check, the workflow must be `enabled`, `deleted_at is null`, `'manual' = any(trigger_kinds)`,
  else `EN003`; the event's `created_at` is `clock_timestamp()` (EN39, below);
- `runs_exit`: the runs are selected `for update` (id order) with whether their lease is live; a `started` step run at the current key of a
  run with no live lease becomes `unknown`/`INTERRUPTED`, its message `unknown`/`INTERRUPTED`, with a `step_unknown INTERRUPTED` line (actor
  null) before the `removed` line; a run whose lease is live keeps its step for its executor's `engine_finish`; then the update and the
  `removed` lines as before.
Signature unchanged; the revoke from public, anon, authenticated, service_role is restated. EN13 noted in the header.

### Tests
- `tests/unit/automation/calc.test.ts` (new, 21): the brief's four dates, seven more dates, money whole cents (1000/3 = 333, 2000/3 = 667,
  ±1001/2 = ±501, 100 x 1.005 = 101 against the float, 1005 x 1.1, 1.075, 0.5), money and number overflow, decimals (0.1 + 0.2 = 0.3, 1/3,
  1.5e-7), divide by zero and empty values, `CALC_TYPE` both ways and for bad values, `opsFor`, the sentences.
- `tests/unit/automation/registry.test.ts` (+19): the three labels, the default on_fail rule (workflow.start → task), 11 param samples
  (parse never changes them), 3 good/bad cases, and a "Task 76" block: the brief's "internal steps in the Records group" (plus fields),
  refs and scopes, amount refusals, sentences with and without names, and the EN32b pin (no trigger is a call trigger).
- `tests/unit/automation/step.test.ts` (+4; the stub's select chain gains `in` and an awaitable list read): "this" stops at once; "all" applies
  runs_exit with the stop mark, and the next claim exits; EN003 after the read makes the task naming "Reminders"; a calculation's
  `field_set` carries `value 17500, expect 12500`, and a 40001 holds `TRANSIENT` attempt 1.
- `tests/unit/automation/test-run.test.ts` (+2): carry 8; the new steps in words and "this"/"all" ending the test.
- `tests/unit/automation/describe.test.ts` (assertions added): the removed line names the workflow, REMOVED_BY_STEP, the two task titles.
- `tests/unit/actions/workflows.test.ts` (+1; `testRunReads` registers the workflows list and fields): the test run says "Would add them to
  the workflow "Nurture"" and "Would add $50.00 to Balance".
- `tests/integration/engine-other-workflows.test.ts` (new, 10): the brief's five plus: a key is found in the run's own client only and another
  client's id is never started; two workflows that add each other stop at 10 runs each (`RUNS_PER_DAY`); "this" and "all" end the run
  (`REMOVED_BY_STEP`) and "all" ends the others; a divide by a zero field, an empty field and a text field fail with `CALC_DIVIDE_BY_ZERO`,
  `CALC_EMPTY`, `CALC_TYPE` and store nothing; a funding client's calculation (99,999 x 1.5 = 149,999 cents) leaves vars `{}` and no
  amount in the history (EN10).
- `supabase/tests/engine_other_workflows.test.sql` (new, 24; guard block from rls.test.sql): EN003 for off, deleted and no-manual
  workflows (and no step left behind), one manual start for a startable one stamped after the transaction start; runs_exit settles the idle
  run's begun send (step run and message `unknown:INTERRUPTED`, history `step_unknown` then `removed {by_workflow}`), leaves the held run's
  step `started`, whose `engine_finish` then records `sent:gm-1` and returns false; `field_set` with a stale `expect` is 40001 and writes
  nothing (no step run), with the right `expect` it writes; the same on a deal.
- `tests/e2e/workflows.spec.ts` (+2): the brief's "an owner adds a step that removes the contact from the nurture workflow" (the four scopes,
  Nurture by name, the sentence, the choice kept after a reload, "Add to another workflow" lists Nurture disabled as "Nurture (it is off)",
  no codes on the cards, axe), and "an owner adds 6 months to Last service with three selects and a number" (Record, Field, Operation with
  the six date ops only, "How many months" 6, the sentence, publishes, kept after a reload, 375 px with no sideways scroll, axe).

## Carries

| Carry | How it is met | Test |
|---|---|---|
| 1 EN32b text-back | Not built yet (Task 83). `TODO(EN32b, Task 83)` on `buildEffect`'s `workflow.start` case and in registry.test.ts naming the fix (follow `enrollments.caused_by_event_id` → `automation_events.caused_by_enrollment_id` back to a call-started run); a pin test fails the day a trigger with `call: true` is registered | registry "no trigger is a call trigger until Task 83…" |
| 2 Add to another workflow | `run_start` (one manual event per step key) → the matcher's re-entry rule, self-trigger, runs-per-day; the same client (scopedDb read + SQL `w.client_id = r.client_id`); off/deleted/no-manual → `TARGET_NOT_STARTABLE` with the plain task, checked again in SQL (EN003); EN39: the event is stamped `clock_timestamp()`, so a start made now is never older than the switch-on it saw | int: once even when retried (second apply is `repeat: true`, one run), adds itself → `paused:SELF_TRIGGER`, ping-pong → 10 runs each + `RUNS_PER_DAY`, off target, key in own client only; pgTAP EN003 ×3, stamp |
| 3 Remove from workflow(s) | `runs_exit` (newest body); "this" / another (key or id) / "all_others" / "all"; a run no executor holds has its begun send settled `unknown INTERRUPTED` (never re-sent), a held run keeps its step for its executor (EN37); history "Removed by the workflow «X»", "Ended: a step removed it from this workflow" | int remove + this/all; pgTAP runs_exit ×9; unit "this"/"all"; describe |
| 4 Calculate | exact decimals, money whole cents half away from zero, no float decides a cent; dates are calendar days (date fields hold `YYYY-MM-DD`, so no zone conversion happens; the client's zone plays no part, see concern 8); divide by zero → permanent failure with words, never NaN/Infinity; number/money/date only (`CALC_TYPE`); written through `field_set` after `validateCustom` (checkReferences' rules), CR020 and the funding guards fire in the database as for any field_set; `expect` guards a person's edit made meanwhile | calc unit 21; int service date + balance + visits; int failures; pgTAP expect ×7 |
| 5 EN10 | the result goes only into the field; `engine_effect`'s field_set detail holds ids; nothing is put in run vars | int funding calc (vars `{}`, no amount or `value` key in history) |
| 6 Builder | the picker lists only the client's other workflows (RLS + client_id + not in the trash); plain words; native selects with labels, disabled options carry their reason in text; axe clean | e2e ×2 |
| 7 Rules | one new migration (`migration new`), newest body, revoke restated; EN13 noted; definers untouched; `demo:reset` after the integration and e2e runs | pgTAP |
| 8 test-run split for client | failed `SPLIT_NEEDS_RECORD` with the executor's words, walk ends | test-run unit |

## TDD evidence
- Red first, before any source: `npx vitest run` on calc, registry, test-run and describe → 4 files failed, 22 tests failed (calc.test.ts did not
  import; the registry's labels, samples and Task 76 block; the two test-run tests; the describe assertions).
- pgTAP red, before the migration: 12 of 23 failed (tests 1–5 EN003 and the event count, 9–11 the settle, 17–19 and 22 the `expect` guard).
- The step unit test "a workflow switched off after it was read (EN003) fails into the task that names it" failed red (no name) until
  `EffectRecord.workflowName` was added.
- The integration and e2e tests were written before the code they exercise but first run after it. The integration file's first run had 1
  failure in the test itself (it picked the `started` line instead of `step_done`); the e2e's first run had 1 wrong expectation of mine (an
  empty "Add to another workflow" step shows no sentence).
- My own first migration body declared a variable `s`, which made `s.id` ambiguous in the existing `deal_create`/`stage_move` branches:
  `engine_steps.test.sql` caught it (5 failures, the file stopped at 25 of 99); renamed to `v_step`, the migration not yet committed.
- Mutants (each applied alone, the file run, the source restored): `field_set` without `expect` → step unit fails; money rounded with
  `Math.round(Number(num) / Number(den))` → calc "rounds half away from zero, from the exact decimal" fails.

## Counts (in this worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Check | Result |
|---|---|
| `npm run test:db` | 54 files, 3240 tests, PASS (3216 + 24) |
| `npm test` | 149 files, 4030 passed (3982 + 48: calc 21, registry 19, step 4, test-run 2, workflows action 1, pgTAP-file guard 1) |
| `npm run test:int` | 20 files, 171 passed (161 + 10); then `npm run demo:reset` |
| `npm run gen:types` | no change (one function body changed, no signature) |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npx playwright test tests/e2e/workflows.spec.ts` (port 3100) | 26 passed (24 + 2); then `npm run demo:reset` |
| afterwards | ports 3100 and 4699 free, no dev server or background process left; tree clean |

## Deviations (and why)
1. **`workflow.remove`'s `from` also takes `"this"` and `"all"`** (carry 3: "this workflow / another / all others / all" as GoHighLevel),
   beyond the brief's `"all_others" | {key} | {id}`.
2. **"this" and "all" end this run as `exited REMOVED_BY_STEP`** (a new reason code with words). "this" is one `engine_stop`. "all" is the
   runs_exit apply plus a `wait.stop` mark that the next claim (in the same tick) turns into the stop, through the existing reply-stop
   path: `engine_apply` cannot end its own run as `exited` (node_id null completes it), and changing `engine_advance` was not needed.
3. **`calculate` returns `MISSING_VALUE` as the brief says; the executor records `CALC_EMPTY`** ("a field it calculates with is empty"),
   because `MISSING_VALUE`'s words are "a value in the message is empty".
4. **A migration** (the carry allows SQL when needed): settling a begun send on a removed run (carry 3), the `expect` guard so a calculation
   never overwrites a person's edit made between the read and the write (a lost update of a balance otherwise), the in-SQL start check
   (EN003), and the EN39 stamp. New code `EN003` → `TARGET_NOT_STARTABLE`.
5. **Amount rules**: 0 or more, at most 100,000,000,000 and 6 decimals; whole for date ops; a literal divide by 0 is refused at publish (a
   divide by a field that holds 0 is the run-time `CALC_DIVIDE_BY_ZERO`). Money added or taken away is in cents (the card takes dollars).
   `amount: { field }` works in the engine, the sentence and the test run; the card offers a typed number only and says so when a
   template's step reads another field.
6. **A number field's result** is rounded to 10 decimal places (exact decimal first), so 0.1 + 0.2 stores 0.3.
7. **Files beyond the brief's list**: effects/step/describe/test-run as listed, `load.ts` (the builder's workflows, the run log's names),
   `actions/workflows.ts` and its test (names in the test run), `step.test.ts`, `test-run.test.ts`, `describe.test.ts`, the migration and
   its pgTAP file.
8. **`describe(params, names?)`**: the second argument is new on `ActionSpec`; every existing spec ignores it.
9. **The builder lists the client's other workflows**; the workflow being edited is "This workflow" under Remove and is not offered under Add.
10. **No pack template uses the new steps** ("Used by" examples are not built here; `workflow.start {key}` is ready for them).

## Concerns
1. **Calculate writes the result back to the same field**, as the brief's interface (`object, field, op, amount`) defines it. "Next service
   date = Last service date + 6 months" across two fields needs a "save the result in" field (a later param, or a set-field step first).
2. **Why a run started**: a run another workflow added reads "Started when: Started from a contact" (its manual trigger). Naming the adding
   workflow needs the event's `caused_by_enrollment_id`, which sits in `private.automation_events`; a later run-log task.
3. **EN32b / Task 83**: the gate must follow the start chain before any call trigger ships; the pin test fails first.
4. **Whole-business workflows**: "Add to another workflow", "Remove from" (another, all others, all) and a calculation need a contact (or the
   run's own deal for a deal field) and fail at run time with `23514` ("the record does not allow this change"); no publish check refuses
   them yet (as Task 7 concern 6 for deal steps).
5. **A removed run whose lease ran out but whose executor is still mid-call** gets its send recorded `unknown` by runs_exit (as Retry and Skip
   do, Task 10 concern 3); that executor's `engine_finish` then finds no `started` step and the provider id is lost. Safe direction (never a
   second send).
6. **TARGET_NOT_STARTABLE also covers a workflow that is not found** (purged, or an id of another client): the words say "off or cannot be
   started by hand", and the task says "the other workflow".
7. **A field a person keeps changing** sends a calculation round the TRANSIENT ladder; at its end the run fails `40001`, whose words are "the
   database was busy, so it tries again". Rare; say if it needs its own code.
8. **Dates and zones (EN70)**: date custom fields hold calendar days, so a calculation never converts a zone. If a date field ever stores an
   instant, the calculation must take the client's local day first.
9. **EN13**: `20261011154034_engine_other_workflows.sql` is a new engine migration to re-stamp with the others.
10. `demo:seed` and `demo:reset` print the demo login file's path; I did not open it, nor `.env.local`.

## Fix round 1

Commit: `ef782b0 fix(engine): publish refuses contact and deal steps without one, amount fields of the wrong kind, call kinds trip the
text-back pin` (9 files, staged by path; tree clean; not pushed). `bd961a6` is untouched. No SQL change, so no migration and no pgTAP run.
Review items M1–M3 are fixed; M4–M6 are parked as instructed and were not touched.

### Changes

| Item | Where | Change |
|---|---|---|
| M1 | `src/lib/automation/publish-check.ts` (next to SEND_NEEDS_CONTACT) | `STEP_NEEDS_CONTACT` "This step works on a contact, and this workflow runs for the whole business." refuses these steps in a workflow whose subject is `client`: "Add to another workflow", "Remove from a workflow" with another workflow, every other one or all of them, and "Calculate a value" on a contact field. Removing them from this workflow alone needs no contact, so it is allowed. `STEP_NEEDS_DEAL` "This step changes a deal's field, so it works only in a workflow that runs for deals; this one runs for a contact." (the subject's words) refuses a calculation on a deal field in any workflow that does not run for deals, the whole business included. These are publish checks, not run checks: the run already fails once and loudly (23514), as the review said. |
| M2 | `src/lib/automation/calc.ts` `amountFieldType(target, op)`; `publish-check.ts` (`publishErrors(def, fields?)`, `calcAmountError`); `src/lib/actions/workflows.ts` `publishWorkflow`; `src/lib/automation/effects.ts` `loadCalc` | An amount read from another field must be a `money` field when money is added to or taken from a money field (both in cents). In every other case it must be a `number` field: a count of days, months or years for a date, a factor for money multiplied or divided, and any operand for a number field. Publish refuses a mismatch: "The field the amount comes from must be a number field." or "… a money field.". It reads the client's `field_definitions` (`object, key, type`) only when the draft has a calculation whose amount comes from a field. A field the client does not define is left to the run (FIELD_UNKNOWN), and without a field list nothing is checked (run.ts, packs, describe-it). The run checks the same thing again, because a field's type can change after publishing: a mismatch is a permanent failure `CALC_AMOUNT_TYPE`, "the field the amount comes from is not the right kind for this calculation", and nothing is written. |
| M3 | `tests/unit/automation/registry.test.ts` (the EN32b tripwire) | The tripwire now fails when a registered trigger has `call: true` or a kind starting with `call.`, which is what the send gate's gate 1 matches (`trigger_kinds like 'call.%'`). The test also checks its own predicate against `call.missed`, a flagged kind and `contact.created`. |
| words | `src/lib/automation/describe.ts` | `REASON_TEXT` gains `CALC_AMOUNT_TYPE`, `STEP_NEEDS_CONTACT` and `STEP_NEEDS_DEAL`, so the engine-source code scan still finds words for every code. |

### Tests (red first)
- `tests/unit/automation/publish-check.test.ts` (+3):
  - Whole-business workflow: five steps are refused, and "this workflow" and a contact or deal workflow are not.
  - STEP_NEEDS_DEAL in a contact and a whole-business workflow, and none in a deal workflow.
  - The amount kinds: four that fit and five that do not (number ← money, money ← number, money × money, date ← money, date ← date). An undefined field and a missing field list check nothing.
- `tests/unit/automation/step.test.ts` (+1): a money operand added to a number field stops the run, `failed CALC_AMOUNT_TYPE`, with no `engine_apply`.
- `tests/unit/actions/workflows.test.ts` (+1):
  - Publish refuses the mismatch with the card's words, reads `field_definitions` for the workflow's client, and never calls `workflow_publish`.
  - A typed amount reads no field list.
- `tests/unit/automation/registry.test.ts`: the tripwire assertions changed in place (no new test).
- Red run: all 5 new tests failed before the change (publish-check 3, step 1, action 1). The hardened tripwire passes against today's registry, which is expected because no trigger is a call trigger; its predicate is asserted directly.

### Commands and outputs (in the worktree)

| Command | Output |
|---|---|
| `npm test` | 149 files, 4035 passed (4030 + 5) |
| `npm run test:int -- tests/integration/engine-other-workflows.test.ts` | 10 passed (effects.ts changed); then `npm run demo:reset` |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run test:db`, e2e | not run: no SQL change, no page or card change |

### Notes
- The builder still offers these steps in a whole-business workflow, and Deal in a contact workflow; publishing says why they cannot be used. Hiding them in the add menu is the review's optional polish and is not done here.
- The amount-from-a-field case is still latent: the card offers a typed number only, and no template uses `{ field }` yet.
