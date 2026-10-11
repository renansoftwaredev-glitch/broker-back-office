# Task 9 report: the executor (runEngine, internal and control steps, waits and goals)

Status: DONE_WITH_CONCERNS (concerns are follow-ups for later tasks and two untested fail-closed paths; nothing open in this task's scope)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE ec124a0.
Commit: `d050e34 feat(engine): runEngine with idempotent internal steps, waits, goals, loop guards and the retry ladder` (11 files, staged by path; tree clean; not pushed).
Read first: task-9-brief.md, task-9-carries.md, dispatch-common.md, task-1 … task-8 reports (with fix rounds), progress.md, preflight.md (T9 rows, EF6, EF7, EF18, EF38), the plan's amendments, Global Constraints, Review Focus and Tasks 9, 10, 12, 19, 21, 27, 30; the newest SQL bodies of every function called (`engine_begin`/`engine_hold` in `20261010213747_engine_steps_lease.sql`, `engine_finish`/`engine_stop`/`engine_match_events` in `20261010212449_engine_steps_fixes.sql`, `engine_apply`/`engine_effect`/`engine_advance`/`engine_claim`/`engine_start_queued`/`engine_connection_restored` in `20261010205103_engine_steps.sql`, `send_gate` in `20261010185448_send_gate_fixes.sql`, `funding_won_guard` in `20261010164225_funding_pack_scope.sql`). No Next.js API is touched (no route, page or action), so no `node_modules/next/dist/docs` guide applied.

## Built, file by file

### `src/lib/automation/run.ts` (no `server-only`)
- `ENGINE_BUDGET_MS = 35_000`, `KICK_BUDGET_MS = 8_000`, `CLAIM_BATCH = 25`, `EVENT_BATCH = 100`.
- `type EmailSender` (the brief's shape, verbatim), `type SmsSender = { send(input: { clientId; to; body; messageId: number }): Promise<{ providerId }> }` (Task 27's shape), `type Providers = { email?: EmailSender; sms?: SmsSender }`, `type SafePost = (url, body, headers) => Promise<{ status: number }>` (Task 12's shape), `type EngineDeps` (the brief's fields).
- `runEngine(deps): Promise<{ events; started; steps }>`: until the wall-clock budget is used: `engine_match_events(EVENT_BATCH)`, `engine_fire_schedules(10)`, (polls: Task 20, a comment), `engine_claim(CLAIM_BATCH)`, then one step per claimed run, all claimed runs at once (`Promise.all`), each with its own `scopedDb(admin, run.client_id)`. Per tick it caches each client's facts (row, `agencies.is_demo`, first location, `messaging_settings`) and each version (strict parse plus the run checks below). A version that does not read, or a run with no version, gets `engine_stop failed INVALID_DEFINITION`. A failure inside one run's step is logged `{ code, runId, clientId }` and the lease runs out (the next tick retries); the match, schedule and claim calls throw (the route answers 500, Task 10). Default `post` throws `ProviderError("WEBHOOK_NOT_BUILT", 400, false, null)` (permanent) until Task 12.

### `src/lib/automation/step.ts`
- `type ClientFacts`, `type StepContext` (the brief's fields plus `client: ClientFacts` and `version: number`), `runStep(ctx)`, `failureCode(error)` (the worker's pattern: a `ProviderError`'s code, `DB_<sqlstate>`, else `UNEXPECTED`), `stepKey(run)`.
- Order: (2) `wait.stop` → `engine_stop exited REPLIED`; node missing → `failed INVALID_DEFINITION`; `wait.skip` → `engine_apply none` to the next node (no second `skipped` line, EN27); `wait.fired` that is a goal → `goal` line, then `exited GOAL` or `engine_apply none` to the goal's step. (3) `settings.pause_on_closed_days` and `engine_closed_until(now)` → `engine_hold CLOSED_DAY`. (4) By node:
  - **wait**: on arrival the run stays at the node with `wait = {node, until}` (duration, until) or `{node, event, timeout_at}` (event; `timeout_minutes`, else `max_days`: EN18), due at that time, plus a `waiting` line; a time already passed → `if_passed` (continue by default; `skip` jumps over the next step with a `skipped` line `WAIT_PASSED`; `exit` → `exited WAIT_PASSED`); beyond `max_days` → `exited WAIT_MAX`; `record` → `failed NOT_BUILT` (EF18). On waking at the node: the waited event fired → next step (`resumed` line with the event id); the time or timeout passed → next step, or the event wait's `on_timeout` list (`resumed WAIT_TIMEOUT`); woken early (a retry) → waits on.
  - **if_else**: the first branch whose `when` passes `engine_contact_matches` (a `22023` filter passes nobody, as in matching), else the else list; a `branch` line `{branch: i | "else"}`.
  - **go_to**: `goto_counts[id] < max` → the target with `p_next.goto`, else the next step.
  - **exit** → `exited`; **approval** → `failed NOT_BUILT` (Task 32).
  - **action**: params are `spec.params.parse(node.params)` (carry 7); executors get the node with parsed params.
    - Internal: text fields rendered, `loadRecord`, `buildEffect`, one `engine_apply`. A database refusal (any SQLSTATE but class 40 and 55P03) → permanent failure with that code; class 40 / 55P03 → `TRANSIENT` hold on the ladder, dead letter `failed <sqlstate>`; anything else goes up (logged, lease runs out).
    - Messages (`spec.sends`): see "Message order" below.
    - Other outside steps: `executorFor(kind)` (none → `failed NOT_BUILT`); a step run already at the key → the lost-outcome table; else `engine_begin` (provider = the connector key, `p_send` null), the executor with the step key, `engine_finish done` (vars dropped for status-only clients, EN10).
  - Lost-outcome table (`resumeStep`): `started` + `at_most_once` → `engine_finish unknown INTERRUPTED` and on; `started` + `same_id_resend`/`idempotent_key` → the executor again with the same key; `failed` → the step's `on_fail` again (finish already wrote `step_failed`); `done`/`unknown`/`skipped` → `engine_apply none` on.
  - Provider failures (`providerFailed`, by `classify`): permanent → `engine_finish failed` then `on_fail`; auth → `connections` row of that provider `invalid` + `last_error_code`, `engine_hold CONNECTION_INVALID` (detail `{provider, code}`, frees the step itself) until `first_failed_at + 72 h`, past that `finish failed` + `failed CONNECTION_INVALID`; rate_limit → hold `RATE_LIMIT` until `retryAfterMs` (default 1 min), attempt unchanged; transient → `retryDelayMs(attempt, first_failed_at, now, random)` → hold `TRANSIENT` with attempt + 1 and `p_release: true`, or (null) `finish failed` + `failed <code>` (dead letter); unknown → `engine_finish unknown` and on.
  - (5) `fail()`: `stop` → `failed <code>`; otherwise a `step_failed` line (unless one exists), then `continue` → next, `path` → its first step, `task` → `engine_apply task_create` (the author's `on_fail.title`, else a plain title) then next. Every failure is logged `{ code, runId, nodeId, clientId }`.
- Gate decisions (`gateDecision`): hold → `engine_hold` until the gate's time with its reason (`ZONE_NEEDED` also makes one task per contact, `engine_key zone:<contact>`); a second `GATE_ERROR` in a row blocks. Block → a `blocked` line, then the step's email fallback for a text (`email_fallback`, Task 30's param), or on (no task) for `OPTED_OUT` / fallback `none`, else `on_fail` (default task: "Text not sent: no SMS consent. Contact them another way.").
- Executor history lines (`goal`, `waiting`, `resumed`, `branch`, `skipped`, `blocked`, `step_failed`) are inserted through `scopedDb` (the service role may insert `enrollment_events`). They hold ids, times, codes and placeholder keys; string values still go through F's `stripSensitive` and are cut to 200 characters (carry 14).

### `src/lib/automation/effects.ts`
- `type Effect`, `type EffectRecord`, `buildEffect(kind, params, record, now): Effect` (pure): `add_tag` → `tag_add`, `remove_tag` → `tag_remove`, `create_task` → `task_create` with `due_at = now + due_in_hours` (now when empty), `add_note` → `note_add`, `set_field` → `field_set` (the value in its stored form), `move_stage` → `stage_move`, `create_deal` → `deal_create`, `assign_owner` → `owner_assign`, `add_stage_checklist` → `checklist_add` with `stage_id` and `checklistTasks(items, now, client zone)` rows.
- `loadRecord(db, run, kind, params, client)`: `set_field` reads the client's `field_definitions` for that object and key and runs `validateCustom` (what `checkReferences` runs for a person's edit): unknown key → `FIELD_UNKNOWN`, bad value → `FIELD_INVALID`, money becomes cents, etc.; `add_stage_checklist` reads the deal's stage and `checklistOf(checklist)`, applies F's Tier 2 lock (funding pack, `business_credit` pipeline, `tier_2` stage, `tier2Lock(verifiedCount(tradelines))` → `TIER2_LOCKED`), and refuses an unreadable client zone (`TIMEZONE_INVALID`).

### `src/lib/automation/executors.ts` (`import "server-only"`)
- `type ActionNode`, `type Executor` (the brief's signature), `EXECUTORS: Record<string, Executor> = {}` (one line per connector task), `executorFor(kind)` (`Object.hasOwn`).

### `supabase/migrations/20261010224111_engine_reentry_vars.sql` (carry 17; made with `npx supabase migration new engine_reentry_vars`)
- `enrollments.reentry_vars jsonb` (null or an object), with a comment.
- `engine_match_events` re-created from its newest body (`20261010212449_engine_steps_fixes.sql`); a diff of the bodies shows only the queue branch's update, which now also sets `reentry_vars = private.redact_json(<the event's payload.vars or {}>)`.
- `private.engine_start_queued` re-created from its newest body (`20261010205103_engine_steps.sql`); the diff shows only `create or replace` and the insert, which now starts the run with `vars = coalesce(r.reentry_vars, '{}')` (masked again by `redact_vars`).
- Both signatures are unchanged, so `create or replace` keeps their grants (as the earlier fix migrations did).

### Tests and fixtures
- `tests/integration/engine.test.ts` (new, 31 tests): the brief's 17, plus a person's Skip, goals (exit and jump) and stop on reply, the gate's default task and the opt-out that goes on, the email fallback of a blocked text, branches, a passed date with `if_passed: skip` and `WAIT_MAX`, fail-closed steps (record wait, approval, a goal on an unknown event), the zone task, the 1,600 limit after the first text's name and STOP line, demo agencies, a Reg Z term in marketing, a funding step whose own text names AI, record steps (field in stored form, checklist, note, unknown field), the Tier 2 lock.
- `tests/integration/engine-fixture.ts` (new): `publishWorkflow(fx, client, def, opts)`, `publishVersion(fx, client, workflowId, def, version)` (for v2), `tick(deps)`, `fakeEmail()`, `fakeSms()`.
- `tests/integration/db.ts`: `type Member`; `Fixture.member(role, clientIds = [])` and `Fixture.owner()` (TOTP factor, aal2, made as `vault.test.ts` makes one; users removed by `cleanup()`); `Fixture.pendingEvents()` (due unmatched events of any client; the engine tests match them once in `beforeAll` so the demo seed's 289 events do not fill the first ticks).
- `supabase/tests/engine_events.test.sql` (plan 90 → 91): a queuing event's vars are kept with the pending start, masked (`SSN [number removed]`). `supabase/tests/engine_steps.test.sql` (plan 98 → 99): the queued run starts with those vars.
- `src/lib/database.types.ts`: regenerated, additive (`enrollments.reentry_vars`).

## Message order (carries 10, 11, 13; EF7)
For each customer message: a step run already at the key → lost-outcome table (never a second send); no purpose → `PURPOSE_MISSING`; no sender or provider name (`messaging_settings.email_provider` / `sms_provider`; demo agencies need none) → `CONNECTION_MISSING`; status-only client → `clientCopyProblem` on the **authored** subject and body (`CLIENT_COPY_CLAIM` → task); `renderText` (`MISSING_VALUE` / `UNKNOWN_PLACEHOLDER` → permanent, detail `{key}`); `contentCheck` on the **rendered** text (`CARD_NUMBER` / `REG_Z_TERM` / `REVENUE_PROMISE` → task); a rendered text over 1,600 → `TEXT_TOO_LONG`; `engine_begin` with `content_class` and `send_anyway` (the gate); for a first text, `contentCheck(..., firstSms: true)` adds the name and STOP line, the 1,600 limit is checked again **after** it (over → `finish failed TEXT_TOO_LONG` + on_fail), and `messages.body` is updated to the text actually sent; the provider gets the rendered text held in memory, sent to `begun.to` (the address the gate checked), never `messages.body`; a demo agency calls no provider (`finish done 'demo'` → status `demo`).

## Carries

| Carry | How it is met | Test |
|---|---|---|
| 1 claim in its own transaction | `engine_claim` is one RPC; every step function is its own RPC; the provider call sits between `engine_begin` and `engine_finish`, outside any transaction | all |
| 2 `engine_finish` p_next / false | every `p_next` has `node_id`; `finish` returning false stops work on that run | crash test |
| 3 `p_release` | `true` only on `TRANSIENT` holds after a provider failure; never on unknown/timeout (those are `engine_finish unknown`); `RATE_LIMIT`/`CONNECTION_INVALID` free themselves | ladder, reconnect (messages `failed CONNECTION_INVALID` then `sent`) |
| 4 history lines | the executor writes `branch`, `skipped` (only `if_passed: skip`), `goal`, plus `waiting`, `resumed`, `blocked`, `step_failed`; a person's Skip gets no second line | Skip test (one `skipped`), passed-date test |
| 5 transient SQL | class 40 / 55P03 from `engine_apply` → ladder; other SQLSTATEs permanent | refused-effect test (CR024); the transient path is reasoned only (concern 4) |
| 6 funding guards | CR024/CR020/CR021/CR033 map to permanent failures with plain words; nothing rolls back other work | refused-effect test |
| 7 parsed params | `spec.params.parse(node.params)` for every action; executors see the parsed node | all action tests |
| 8 strict checks per step | strict parse plus `publishErrors` filtered to `UNKNOWN_EVENT`, `GOTO_TARGET`, `SUBJECT_MISMATCH`, cached per version per tick | fail-closed test (unknown goal event) |
| 9 UNKNOWN_PLACEHOLDER permanent | both render failures go to `on_fail` with `{key}` | missing-placeholder test |
| 10 message order | as above | Claude, AI copy, Reg Z, 1,600-limit tests |
| 11 recipient pinning | `to` from `engine_begin` | Claude, crash and fallback tests (mutant "recipient not the gate's" caught by 3) |
| 12 tier2Lock, checkReferences | `loadRecord` | record-steps and Tier 2 tests |
| 13 NO_PHONE | plain words in `REASON_WORDS`; its `email` fallback runs the fallback email through its own gate | fallback test (NO_CONSENT, same path) |
| 14 EN10 / detail | executor vars dropped for status-only clients; executor lines masked and cut; step functions mask their own detail | reasoned |
| 15 wait.fired merge | the executor never writes `fired`/`stop`; `engine_advance`/`engine_hold` merge late marks (Task 7) | goal test |
| 16 EN18 | `timeout_minutes`, else `max_days` | event-wait test (mutant caught) |
| 17 queued re-entry vars | migration above | pgTAP (2 new) |
| Rules | lock order is the step functions'; no fixture client needs back-dating (no audit row asserted); tests use `Fixture.owner()` (aal2) for retry, move and switch | |

## TDD evidence
- Red: `npm run test:int -- tests/integration/engine.test.ts` with the modules missing → the file failed to import `@/lib/automation/executors` (0 tests ran). pgTAP: both files stopped at `column "reentry_vars" of relation "enrollments" does not exist` (engine_events 34 of 91 ran, engine_steps 0 of 99).
- First green run: 22 of 23 passed; the one failure was the test's own `ok()` helper rejecting `workflow_set_enabled`'s void result (fixed in the test, no code change). Then 23/23, then the added tests: 31/31.
- Mutations (each applied alone to the source, the engine file run, the source restored by the script; all 31 caught): lost send recorded as done; ladder attempt not counted; go_to one jump too many; event wait ignores `timeout_minutes`; no closed-day pause; no copy check; copy check on the rendered text; no first-text name and STOP; refused effect thrown instead of failed; opt-out makes a task; auth leaves the connection connected; the log carries the error message; no run checks; Skip ignored; goals ignored; reply stop ignored; no zone task; no 1,600 limit after the STOP line; demo agency sends; recipient not the gate's; no content gate; content block follows `on_fail`; no email fallback; missing value sends anyway; passed date ignores `if_passed`; no wait limit; every contact takes the else branch; version read from the workflow instead of the run; field value not converted; no Tier 2 lock; unknown field allowed.
- "two ticks at once run each step once" was run 5 more times on its own: 5 passes.

## Counts (each run in this worktree)

| Check | Result |
|---|---|
| `npx supabase db reset && npm run seed:packs` | OK, 13 packs |
| `npm run gen:types` | additive: `enrollments.reentry_vars` |
| `npm run test:int -- tests/integration/engine.test.ts` | 31 passed |
| `npm test` (unit) | 125 files, 3358 passed |
| `npm run test:int` | 10 files, 92 passed (61 + 31) |
| `npm run test:db` | 38 files, 2649 tests, PASS (2647 + 2) |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm run demo:seed` | run after the reset; after the integration runs (which match the demo's 289 queued events) `npm run demo:reset` rebuilt the demo, so 289 unmatched events are queued again |
| e2e | not run: no page, route, action, layout or e2e helper changed; the migration changes only the matcher's queue branch and the queued start, which no e2e path calls (no engine route until Task 10) |

## Deviations (and why)
1. **A migration** (not in the brief's file list) for carry 17: the queued run is started in SQL (`engine_start_queued`), and the queuing event's vars were not stored anywhere.
2. **Where the interfaces live.** `EmailSender`, `SmsSender`, `SafePost` and `Providers` are declared in `run.ts`: `Providers` must type them and `src/` cannot import from `tests/`; the fixture imports `EmailSender` from `run.ts`. Task 21 / 27 / 12 move them (the comments say so). `SmsSender` is defined now, with Task 27's shape, because `send_sms` is a core step this task runs (status-only texts, the first-text STOP line and the 1,600 limit are tested through it). `Providers` has `email` and `sms` only; payments, calendar and esign are defined by their tasks (no empty placeholder types).
3. **`StepContext` gains `client` and `version`** (the client's facts for placeholders, providers and pack rules; the version number for the history lines the executor writes).
4. **Messages are not in `EXECUTORS`.** A send needs the gate's recipient and the text rendered in memory, which the `Executor` signature does not carry, so `step.ts` sends messages itself through `providers.email` / `providers.sms`. `EXECUTORS` starts empty; `internal_notice` fails `NOT_BUILT` until Task 21 adds its executor.
5. **Stop condition.** A round ends the tick when it claimed nothing **and** started nothing (the brief: "claims nothing"). Two ticks at once take the claim lock in turn; a tick whose own match just started runs could otherwise find the claim lock busy, claim nothing and leave those runs for the next minute (a speed-to-lead text after the kick, for example).
6. **Counts.** `engine_match_events` returns the runs it started, not event ids, so `events` = runs started by events, `started` = runs started by events and schedules, `steps` = runs stepped.
7. **Waits** keep the run at the wait node (the brief's test reads `node_id` = `n_wait01` while waiting), so arrival and wake are each an `engine_apply none` (two step runs and visits per wait).
8. **go_to** jumps back `max` times, so the target runs `max + 1` times (the brief's "the target runs twice" for max 2 read as two jumps; `goto_counts` ends at 2, as the brief says).
9. **Self-trigger test.** With only `remove_tag vip → add_tag vip`, the run completes in the same tick before its own `tag_added` is matched, and Task 6 then writes `blocked SELF_TRIGGER` on the ended run (no second run, workflow on). The test adds a trailing wait so the run is in flight, which gives the brief's `paused:SELF_TRIGGER`.
10. **"now moves"** in the closed-day test: the gate and the claim read the database's clock, so the test moves the closed day to yesterday and makes the runs due, and moves `now` for the steps' own clock.
11. **Content and copy blocks always make a task**, whatever `on_fail` says (the brief: "→ task"). Gate blocks follow `on_fail` (default task); `OPTED_OUT` or fallback `none` go on without one.
12. **A step run already `failed`** re-applies the step's `on_fail` (the brief: "done/failed/unknown → advance"), so a crash between `engine_finish failed` and the on_fail call does not lose the task or the stop.
13. **A message step reads its step run first**, before rendering, so a lost outcome is handled even if a placeholder value went missing since.
14. **Demo agencies** call no provider (`ctx.demo`, from `agencies.is_demo`); Task 19's recorder can replace this.
15. **`{{owner.name}}`** is always a missing value: no member names are stored (members have emails only).
16. `Fixture.member(role, clientIds)` takes the clients to assign; `vault.test.ts` keeps its own copy (not in this task's files).
17. New codes: `INTERRUPTED`, `GOAL`, `WAIT_PASSED`, `WAIT_MAX`, `WAIT_TIMEOUT`, `NOT_BUILT`, `INVALID_DEFINITION`, `PURPOSE_MISSING`, `CONNECTION_MISSING`, `TEXT_TOO_LONG`, `FIELD_UNKNOWN`, `FIELD_INVALID`, `TIER2_LOCKED`, `TIMEZONE_INVALID`, `WEBHOOK_NOT_BUILT`.
18. Commit trailer `Co-Authored-By: Claude Opus 5.5` as required.

## Concerns for later tasks
1. **Task 10 / EN39:** the newest body of `engine_match_events` is now in `20261010224111_engine_reentry_vars.sql`; copy it from there. EN13 re-stamps this migration too.
2. **Task 14:** `REASON_TEXT` needs the codes above plus the gate's; `step.ts` holds `REASON_WORDS` for task titles only (point it at `REASON_TEXT` when that exists).
3. **Task 21:** the email provider's name comes from `messaging_settings.email_provider` (the `EmailSender` has none); `internal_notice` is `NOT_BUILT` until then. **Task 12:** `post` defaults to `WEBHOOK_NOT_BUILT`; `safePost` replaces it.
4. **Untested paths** (reasoned, not exercised): a second `GATE_ERROR` blocking (provoking a gate error needs a guard switched off), and an internal step's class 40 / 55P03 retry.
5. **Executor history lines are not lease-guarded** (direct inserts). Most are written after a successful step call; `goal` and `step_failed` are written before it, so a run lost to another executor at that instant can show one extra line.
6. **A reply stop or goal exit while a step run is `started`** (a crashed send) ends the run and leaves that message `sending`. Rare; the message is never sent twice.
7. **Clocks:** steps use `now` (JS), while the claim, the gate, `first_failed_at` and closed days use the database's clock. They agree in production; tests make runs due in the database and move `now`.
8. **Test runs** (`version_id` null) fail `INVALID_DEFINITION` until Task 14 runs drafts.

## Fix round 1

Commit: `a8b94ad fix(engine): no-contact sends fail with a task, SQLSTATE classes per EN43, lease-checked history, wait due on the DB clock` (9 files, staged by path; tree clean; not pushed). `d050e34` is untouched. No migration (so no `test:db`). Rulings EN42 and EN43 applied.

### Changes

| Item | Where | Change |
|---|---|---|
| I1 | `step.ts` `sendMessage` | A run with no contact (a schedule's run, a deal with no contact) fails the send with `NO_CONTACT` before any rendering or `engine_begin`, through `on_fail` (default task "Email not sent: the run has no contact to send it to. Contact them another way."). `REASON_WORDS.NO_CONTACT` added. |
| EN43 | `step.ts` `verdict()`, `refused()`, `begin()` | A SQLSTATE from `engine_apply` (internal steps) or `engine_begin` (messages and other outside steps): classes 40, 53, 57, 58 and 55P03 → `TRANSIENT` hold on the ladder with attempt + 1, then `failed <code>` (dead letter); classes 42, XX and 0A → the error goes up (stall loudly: logged, nothing marked, the lease runs out); anything else → a permanent failure with the code through `on_fail`. An error that is not the database's goes up. |
| EN42 | `placeholders.ts` | `owner.name` moved out of `PLACEHOLDERS` (the author's list, which the publish check and the builder read) into a render-only map: publishing refuses `{{owner.name}}` as an unknown value; a version that holds it renders it, and with no name fails closed with `MISSING_VALUE`. |
| M2 | `errors.ts` `DbError(what, code)`; `step.ts`, `run.ts`, `effects.ts` | Database failures are `DbError`s carrying their code; `sqlState()` and `failureCode()` read `error.code` first and parse the "(database error X)" text only as a fallback. |
| M3 | `step.ts` `line()`, `flush()` | The executor's own lines (`goal`, `step_failed`, `blocked`, and also `waiting`, `resumed`, `branch`, `skipped`) are held per step and written only after the next lease-checked call succeeds (`engine_apply` applied, `engine_hold`/`engine_stop`/`engine_finish` true, `engine_begin` not stale); dropped otherwise. Strings are still masked and cut. |
| M5 | `step.ts` `keyDetail()` | A render failure stores `detail.key` (and names it in the task title) only when it matches `^[a-z]+\.[A-Za-z0-9_]{1,60}$`; a stray piece of broken braces is left out. |
| M6 | `step.ts` `providerFailed` | Rate-limit hold: `max(retryAfterMs ?? 1 min, 30 s)`. |
| M7 | `step.ts` `runWait` | A waking wait moves on when `next_run_at` (what the claim compared with the database's clock) is at or after the wait's time; before it (a retry) it waits on. The app's clock no longer decides. |
| M8 | `step.ts` `settle()` | Before a reply stop, a goal (exit or jump) or a person's Skip leaves the step, a `started` step run at the current key is finished `unknown INTERRUPTED` with `p_next` null, so its message never stays `sending`. |

### Tests

- `tests/unit/automation/step.test.ts` (new, 23): `runStep` against a stub `ScopedDb`.
  - Gate: a first `GATE_ERROR` holds 15 min; a second in a row gives a `blocked` line, then the default task through `engine_apply`.
  - A run with no contact gets the `NO_CONTACT` task and `engine_begin` is never called.
  - A stray `{{https://…/d/<token>` never reaches the history or the task (M5).
  - EN43: `40P01` holds `TRANSIENT` with attempt 1 and is due in 1 s (random 0); at attempt 6 it ends `failed 40P01`; 53300, 57014, 58030 and 55P03 pass on the ladder; 42883, XX000 and 0A000 reject with a `DbError` and nothing more is called; 23514 fails the step; `engine_begin`'s 57014 holds, its 23514 makes the message task, and its XX000 rejects.
  - Rate limit with Retry-After 0 holds 30 s and keeps attempt 2.
  - A permanent 404 records `failed` (`p_next` null), then takes `on_fail: task`.
  - An idempotent step begun before a crash runs again with key `11:n_call0001:4` and step run 77, without `engine_begin`.
  - M8: a reply settles a started send (`unknown INTERRUPTED`, `p_next` null), then `exited REPLIED`.
  - M3: a goal's line is not written when `engine_stop` finds the lease gone, and is written when it holds; a branch line is dropped on `STALE`.
  - M7: a wait claimed at its time moves on with the app's clock 2 h behind; one claimed before its time waits on even with the app's clock ahead.
- `tests/integration/engine.test.ts` (31 → 34):
  - I1: a deal with no contact plus a send gives one task on the deal, no message, the run completed, and a `step_failed NO_CONTACT` line.
  - M7: with the app's clock 61 min behind, a 60-min wait ends within the same tick.
  - M8: a reply after a send's crash leaves the message `unknown` (not `sending`), the run `exited REPLIED`, and one send.
  - `makeDue` now moves the wait's own time (`until`, `timeout_at`) into the past as well, since waits read the database's clock. The crash setup is a `crashAfterSend` helper, and `dealFlow` takes `withContact`.
- `tests/unit/automation/placeholders.test.ts`: the key list drops `owner.name`; a new test checks it is not offered, renders a name when given and is `MISSING_VALUE` without. `tests/unit/automation/publish-check.test.ts`: `{{owner.name}}` is out of the "every registry key" list, and a new test checks publishing refuses it (`UNKNOWN_PLACEHOLDER`).
- Red first, against the fix-round-0 `step.ts` (the committed one, swapped in and back):
  - The step unit file: 14 of 23 failed. These are the no-contact, M5, EN43 pass/stall and `engine_begin` cases, the 30 s floor, M8, M3 and both M7 cases.
  - The 9 that passed pin behaviour that already held.
  - The three new integration tests failed:
    - no task (`[]`)
    - `paused`, not `completed`: the old wait re-slept every round until `LOOP_NODE_VISITS`
    - `sending`, not `unknown`
  - The two EN42 tests failed before `placeholders.ts` changed.

### Commands and outputs (in the worktree)

| Command | Output |
|---|---|
| `npx vitest run tests/unit/automation/step.test.ts` | 23 passed |
| `npm run test:int -- tests/integration/engine.test.ts` | 34 passed |
| `npm test` | 126 files, 3383 passed (3358 + 23 + 2) |
| `npm run test:int` | 10 files, 95 passed (61 + 34) |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm run test:db` | not run: no migration in this round |
| `npm run demo:reset` | run after the integration runs (which match the demo's queued events): 289 events queued again |

### Notes

- `REASON_WORDS` gains `NO_CONTACT` (Task 14's `REASON_TEXT` should too).
- A stall (classes 42, XX, 0A) leaves the run claimed every 120 s and logged by code each time. That is by design: loud, nothing marked. Task 16's HQ flag or Task 10's logs are where it shows.
- `owner.name` comes back to `PLACEHOLDERS` when members have display names.

## Fix round 2

Commit: `d288c39 fix(engine): every step-function call follows EN43, masked on_fail titles, Skip settles an interrupted send` (3 files, staged by path; tree clean; not pushed). No migration and no SQL change (EN46 goes to Task 10). Ruling EN45 applied.

### Changes

| Item | Where | Change |
|---|---|---|
| 1 EN45 | `step.ts` `guarded()`, `runStep`, `failRun`; `run.ts` | `runStep` runs the step inside one catch: any `DbError` from any call goes to `refused()`. A pass (classes 40, 53, 57, 58, 55P03) holds `TRANSIENT` with attempt + 1, then becomes the dead letter. A stall (42, XX, 0A) goes up. A refusal ends the run `failed <code>`; a step's own effect or `engine_begin` still go through its `on_fail` (`refused(ctx, error, failStep)`). `refused` never passes `p_release`, so a send whose `engine_finish` was lost stays begun and the next claim settles it as `unknown`. `run.ts` stops a run whose version cannot be read through `failRun`, so that stop follows the same rule. The helpers take a `RunContext` (db, run, now, random, optional version). |
| 1 title | `step.ts` `fail()` | The `on_fail` task title (the author's own, or the generated one) is masked with `stripSensitive(title).text` before `task_create`, so a title holding a card-like number is not refused with CR020 on every claim. |
| 2 | `step.ts` `begin()` | Only the `engine_begin` call sits in the try. The held history lines are written after it, so a failed history write after `go` reaches the top-level catch, not `engine_begin`'s refusal path. |
| 3 M8 Skip | `step.ts` `settle(ctx, visitNo)` | Skip has already moved the run to the next visit, so the Skip path settles the `started` step run at `visit_no - 1`: `engine_finish unknown INTERRUPTED` with `p_next` null. That call answers false (another visit) after recording the outcome, and nothing more is needed. `stepAt` takes the visit. |

### Tests (`tests/unit/automation/step.test.ts`, 23 → 30)

The stub `ScopedDb` now finds a step run only at its own visit, counts calls per function, and can fail history writes.

1. A wait's own `engine_apply` failing with 40001 holds `TRANSIENT`: attempt 1, `p_release` false.
2. An `engine_finish` failing with 57P01 after a done call holds `TRANSIENT` without `p_release`.
3. An effect refused with 23514, then an `on_fail` task refused with 23503, ends the run `failed 23503`.
4. The `on_fail` title "Call 4111 1111 1111 1111 back" makes the task "Call [removed] back".
5. `failRun` whose `engine_stop` fails with 40001 holds `TRANSIENT`.
6. A blocked text whose email fallback goes, but whose history write then fails with 23514, ends `failed 23514`. It does not make the `on_fail` task, and `email.send` is never called.
7. A Skip with a send started at visit 3 (the run at visit 4) settles step run 77 as `unknown INTERRUPTED` (`p_next` null), then moves on.

Red first: with the round-1 `step.ts` and `run.ts`, the six that do not need `failRun` all failed and the 23 earlier tests passed. Against round 1, the whole file fails to import `failRun`.

### Commands and outputs (in the worktree)

| Command | Output |
|---|---|
| `npx vitest run tests/unit/automation/step.test.ts` | 30 passed |
| `npm test` | 126 files, 3390 passed |
| `npm run test:int` | 10 files, 95 passed (engine 34) |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm run demo:reset` | run after the integration runs: 289 demo events queued again |
| `npm run test:db` | not run: no migration |

## Fix round 3

Commit: `52156d6 fix(engine): an unrecorded send outcome never ends the run, codes normalised before finish` (2 files, staged by path; tree clean; not pushed). No SQL change (EN46 goes to Task 10). Ruling EN45b applied.

### Changes (`src/lib/automation/step.ts`)

| Item | Change |
|---|---|
| EN45b, open step | A `WeakSet` marks a step as open while its outcome is not recorded. It is set when `engine_begin` answers `go`, and when `resumeStep` or `settle` take up a `started` step run. It is cleared as soon as `engine_finish` returns, with or without the lease (EN37), before the held lines are written. While a step is open, `guarded` re-throws a database error instead of calling `refused()`. The lease then runs out and the next claim settles the step from its step run (`unknown` for a send), so the run is never ended `failed` with a `started` step that a person's Retry could send again. |
| EN45b, codes | `providerFailed` uses a `ProviderError`'s code only when it matches `^[A-Z0-9_]{1,64}$` (what `engine_finish`, `engine_hold` and `engine_stop` accept), else `UNEXPECTED`. Example: `twilio-30003` is recorded as `UNEXPECTED`. Logs use the same code. |
| Minor | `guarded`'s catch drops the lines held for the failed work (`held.delete(ctx)`) before anything else. |
| — | `finish` is now a function: record, clear the open mark, then write the held lines. |

### Tests (`tests/unit/automation/step.test.ts`, 30 → 34)

- Changed: round 2's "a finish the database could not take holds without freeing the step" now expects the `DbError` to go up after `engine_begin`, `engine_finish`, with no hold and no stop.
- Changed: round 2's "a history line that cannot be written after engine_begin goes…" now expects the error to go up (the email's step is open), with no task and no send.
- New: a done send whose `engine_finish` fails with 40001 at attempt 6 rejects and never calls `engine_stop`.
- New: a step run taken up after a crash whose finish fails is left for the next claim.
- New: a send that throws `ProviderError("twilio-30003", 500, true, null)` finishes `unknown` with `UNEXPECTED` and moves on, with no `engine_stop`. The stub's `engine_finish` refuses codes outside the pattern with 22023, as the database does.
- New: a goal whose `engine_stop` fails with 40001 holds `TRANSIENT` (attempt 1) and writes no history line.
- Red first: against the round-2 `step.ts`, those six failed and the other 28 passed.

### Commands and outputs (in the worktree)

| Command | Output |
|---|---|
| `npx vitest run tests/unit/automation/step.test.ts` | 34 passed |
| `npm test` | 126 files, 3394 passed |
| `npm run test:int` | 10 files, 95 passed (engine 34) |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm run demo:reset` | run after the integration runs: 289 demo events queued again |
| `npm run test:db` | not run: no migration |

### Note

An auth or transient refusal whose `engine_hold` itself fails while the step is open also goes up. The next claim then settles that send as `unknown`, although nothing was sent. That is the safe direction: never a second send.
