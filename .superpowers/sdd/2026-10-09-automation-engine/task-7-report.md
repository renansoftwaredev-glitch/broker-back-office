# Task 7 report: step functions (apply, hold, stop, begin, finish)

Status: DONE_WITH_CONCERNS
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE 2144db4.
Commit: `c9171e4 feat(db): idempotent step functions with lease guard, send gate on begin, loop guard on visits` (5 files, staged by path; tree clean; not pushed).
Read first: task-7-brief.md, task-7-carries.md, dispatch-common.md, preflight.md (T7 rows, EF6, EF9, EF12), progress.md (EN8, EN10, EN18, EN27, EN29, every Task 7 carry), task-3/4/5/6-report.md, the plan's amendments, Global Constraints, Review Focus, Tasks 7 and 9; the shipped code it consumes (engine tables, `send_gate` newest body in `20261010185448_send_gate_fixes.sql`, `engine_match_events` / `engine_fire_schedules` / `engine_claim` newest bodies in `20261010201552_engine_events_fixes.sql`, `engine_history`, `redact_json`, `move_opportunity`, `funding_won_guard`, `client_ids_of`, `tasks_checklist_once`, `checklistTasks`, `src/lib/sync/store.ts`). supabase-postgres-best-practices applied (one consistent lock order, SKIP LOCKED where a skipped row is harmless, short transactions, explicit grants, definers with empty search_path).

## Built

`supabase/migrations/20261010205103_engine_steps.sql` (made with `npx supabase migration new engine_steps`; EN13 re-stamps it; nothing depends on the stamp).

Private helpers (plpgsql, `search_path = ''`, executable by no API role):
- `private.engine_lease(p_client_id, p_enrollment_id, p_lock) returns public.enrollments`: the common lease check. Reads the run's contact and workflow (both never change), then locks in the engine's order: contact `FOR KEY SHARE`, workflow `FOR KEY SHARE`, run `FOR UPDATE` where `client_id = p_client_id and status = 'active' and locked_until = p_lock`. Returns a row of nulls when stale, so a run of another client is never found.
- `private.engine_loop_pause(r)`: the visit guard: `paused` / `LOOP_NODE_VISITS`, lease cleared, history `paused` with `{"visit_no"}`, returns `{"applied": false, "reason": "LOOP_NODE_VISITS"}`.
- `private.engine_advance(r, p_next)`: `p_next` must be an object holding the `node_id` key (else `22023`); `node_id` null → `completed`, `ended_at`, history `completed`, then the queued re-entry. Otherwise node, `visit_no + 1`, `attempt 0`, `first_failed_at null`, `locked_until null`, `error_code null`, `next_run_at` (default now), `wait` (default `{}`), `goto_counts || {node: count}`, `vars || p_next.vars` (masked by Task 6's `redact_vars` trigger). Carry 4: when the run's wait carries `late` (below), `fired`, `event_id` and `stop` are merged into the new wait and the run is due now.
- `private.engine_start_queued(r)`: when `reentry_pending` and not a test run, and the workflow is still on and not deleted (read under the KEY SHARE the caller holds), a new run for the same subject at `nodes[0]`, visit 1, due now, the ended run's `trigger_id`, history `started`; `on conflict` of the live-run index does nothing.
- `private.engine_effect(r, p_effect)`: the fixed list, always on `r.client_id` and the run's own records; returns the history detail (kind and ids):
  - `none`; `tag_add` (no-op when present; a 51st tag is `23514`, MAX_TAGS) / `tag_remove`; `field_set` (`custom || {key: value}` on the contact or the run's deal); `task_create` (assignee must reach the client, else `EN001`; deal defaults to the run's deal; `on conflict (client_id, engine_key) do nothing`); `note_add` (activity `note`, body `{"text"}`); `checklist_add` (`jsonb_to_recordset(rows)` → tasks on the deal's current stage, assigned to the deal's owner, `on conflict (opportunity_id, checklist_stage_id, checklist_item) do nothing`; optional `stage_id` must equal the deal's stage, else nothing is added); `stage_move` (move_opportunity's semantics: deal `FOR UPDATE`, stage by keys inside the deal's own pipeline else `23503`, nothing when already there, else stage, status = kind, `closed_at`, one `stage_change` activity with actor null; F's `funding_won_guard` raises `CR024`); `deal_create` (by keys, or the first pipeline by position and its first open stage; status = the stage's kind; none found → `23503`); `owner_assign` (`r.client_id in (select private.client_ids_of(user))` else `EN001`; the deal for a deal subject, else the contact); `run_start` (workflow of the client else `23503`; a `manual` event, source `engine`, external id `<run>:<node>:<visit>`, `payload.match.workflow_id`, `caused_by_enrollment_id` = the run, `on conflict do nothing`); `runs_exit` (the contact's live non-test runs other than this one, in `workflow_ids` or, with `all_others`, in every other workflow → `exited` / `REMOVED_BY_WORKFLOW`, `ended_at`, lease cleared, history `removed` with `{"by_workflow": <this run's workflow>}`); anything else `22023`. An effect that needs a contact or deal the run lacks is `23514`.
- `private.engine_detail(p_detail)`: what goes into `enrollment_events.detail` from a caller (carry 8): `private.redact_json` (Task 6), then the keys `body`, `subject`, `text`, `phone`, `email`, `to` removed; over 2000 bytes, every string cut to 200 characters and masked again (a cut can change what a digit run reads as); still over → `{"trimmed": true}`.

Public step functions (security definer, postgres-owned, `search_path = ''`, revoked from public, anon, authenticated, granted to service_role; `p_client_id` first):
- `engine_apply(...) returns jsonb`: lease (with node and visit) → visit guard (`visit_no >= 500`) → `p_effect` must be an object → `insert step_runs ('done') on conflict (enrollment_id, node_id, visit_no) do nothing`. Effect applied when the row is new, or when the existing row is a **failed** outside step (the node's on_fail work, see Deviations 2); otherwise skipped. `engine.enrollment_id` set around the effect and cleared after it. History `step_done` (detail through `engine_detail`), advance. Returns `{"applied": true, "repeat": bool}` or the STALE / LOOP object.
- `engine_begin(...) returns jsonb`: lease (with node and visit) → visit guard → existing step run → `{"existing", "step_run_id", "message_id"}`. `p_send` null (webhook, payment) → step run `started`. Customer message (`marketing`/`transactional`): needs the run's contact (`23514`), `pg_advisory_xact_lock(hashtextextended('send:' || contact_id, 0))`, the contact row `FOR SHARE` (its phone and email), then `private.send_gate(client, contact, channel, purpose, workflow, kind, content_class, send_anyway, now())`; an email to a contact with no address is turned into `block NO_EMAIL` (fallback `task`); not `send` → `{"go": false} || decision`, nothing written. Staff notice (`internal`, carry 1): email only, `to_user_ids` uuid array, each must reach the client (`EN001`), no gate and no send lock. Then step run `started` (attempt = the run's) and the `messages` row `sending` (contact null for a notice; the Task 5 trigger stores the masked copy), `step_runs.message_id` set. Returns `{"go": true, "step_run_id", "message_id", "first_sms", "to"}`; `to` is the phone or email the gate checked (carry 2) or the members' emails.
- `engine_finish(...) returns boolean`: `p_status` done/failed/unknown (`22023` otherwise); lease; the step run must be this run's, at its node and visit, `started` (else false). Step run status, `provider_ref`, `error_code`; its message `sent` / `demo` (`p_provider_ref = 'demo'`, `provider_id` null) / `failed` / `unknown`, `provider_id`, `error_code`, `sent_at`; a sent or demo message with a contact adds an `activities` row (type `sms`/`email`, body `{"message_id"}`, the run's deal). History `step_done|step_failed|step_unknown` (reason = error code, detail ids). Then advance by `p_next`; `p_next` null records only and keeps the node and lease (Deviations 3).
- `engine_hold(...) returns boolean`: lease; `next_run_at = p_until` (now when a late reply or goal is on the wait), `attempt = p_attempt`, `first_failed_at` for `TRANSIENT`/`CONNECTION_INVALID`/`GATE_ERROR`, lease cleared, `error_code = p_reason` while it waits, `wait - 'late'`, and for `CONNECTION_INVALID` `wait.provider = p_detail.provider` (required, `22023`); history `held` unless `p_quiet`.
- `engine_stop(...) returns boolean`: `failed|paused|exited|completed`; lease; status, `error_code = p_reason`, lease cleared, `ended_at` for exited/completed (and the queued re-entry); history of the same kind with masked detail.
- `engine_connection_restored(p_client_id, p_provider) returns int`: the client's active runs with `error_code = 'CONNECTION_INVALID'` and `wait->>'provider' = p_provider`, taken `order by id for update skip locked`, get `next_run_at = now()`.

Task 6 functions re-created from their newest bodies (`20261010201552_engine_events_fixes.sql`; `diff` of the bodies shows only the lines below):
- `engine_match_events`: `p_limit := least(p_limit, 50)` (carry 12); re-raise classes `42`, `XX`, `0A` beside the transient ones (carry 11); a set-aside event keeps its payload (only `processed_at` and `error_code` set; carry 11); the resume marks `{"late": true}` when the patch is a goal or a stop and the run is leased, computed in the UPDATE from the row as updated (carry 4, below).
- `engine_fire_schedules`: `least(p_limit, 50)`; the same re-raise classes.
- `engine_claim`: the ponytail note on `limit p_limit * 4` (carry 13), and a new lease takes `late` off the wait (carry 4).

Other files:
- `supabase/tests/engine_steps.test.sql` (new, 78): the brief's 29 assertions (texts unchanged) plus 49.
- `supabase/tests/engine_events.test.sql`: plan 80 → 85. The set-aside fixture payload gained `"vars": {"note": "kept"}`; new: an event set aside keeps its payload; one tick matches at most 50 events; one tick fires at most 50 schedules; a renamed column (42703) stops the matcher and the schedule tick instead of setting events aside / switching schedules off.
- `src/lib/sync/store.ts` (carry 14, N2): `NewOpportunity` = `Pick<New<"opportunities">, "pipeline_id" | "stage_id" | "contact_id" | "name" | "value_cents" | "status" | "closed_at">` and `NewTask` = `Pick<New<"tasks">, "contact_id" | "title" | "due_at" | "done_at">`, the exact key lists of `sync_import_opportunity` / `sync_import_task`; `insertOpportunity` / `insertTask` take them.
- `src/lib/database.types.ts`: regenerated, additive only (the six step functions).

## How the functions are meant to be called (carry 10; Task 10 owns the route)

Each function is one short transaction (one `scopedDb.rpc` call). `engine_claim` runs alone in its own transaction first (it holds the claimer lock to its end). Per claimed run: an internal step is one `engine_apply`; an outside step is `engine_begin`, the provider call outside any transaction, then `engine_finish`. Never claim and run steps in one transaction. A refusal raised inside a call rolls back that one step only (carry 7: no unrelated work is rolled back; Task 9 maps the code to a permanent failure).

## Carries

| Carry | Result |
|---|---|
| 1 Purpose branch | `internal` skips the gate and the `send:` lock, email only, recipients by user id, each must reach the client (`EN001`). Test: under a counsel hold on every message, a customer email is `COUNSEL_HOLD` and the notice goes (`go: true`, `to: ["m@example.test"]`); a recipient on staff not assigned to the client is `EN001`. |
| 2 Recipient pinning | The contact row is locked `FOR SHARE` before the gate and to the end of the call; `to` is returned. Test: `to` = `k@example.test`. |
| 3 Never send from messages.body | `body` is never returned; the executor sends the text it holds. |
| 4 wait.fired merge | The matcher marks a goal/stop patch `late` when the run is leased (read from the updated row, so a run whose step committed meanwhile is not marked); `engine_advance` merges `fired`/`event_id`/`stop` and makes the run due now; `engine_hold` keeps them, drops `late` and makes the run due now; a new claim drops `late`. Tests: a reply during a step is kept and due now; one the step had already seen is dropped; a hold keeps it and the next step drops it; a claim takes the mark off. Two-session probe below. |
| 5 EN18 | Nothing to store: `next_run_at` takes any instant from `p_next.next_run_at`; Task 9 sets it from `timeout_minutes` (else `max_days`). |
| 6 Lock order | Contact → workflow → run in every step function (`engine_lease`), as the matcher and Task 4 take them. `runs_exit` locks other runs only (no workflow lock after this run's). `engine_connection_restored` uses SKIP LOCKED. |
| 7 Funding guards | `CR024` (stage move, deal create), `CR020` (task title, note, custom), `CR021`/`CR033` (custom) raise out of one call; test `a stage move to won on a funding pipeline is refused with CR024 and changes nothing` plus deal and step-run state unchanged. Plain reasons are Task 9/14's `REASON_TEXT` (EF6). |
| 8 Detail redaction | `engine_detail` on every caller-provided detail (hold, stop); effect detail holds kinds and ids. Tests: an SSN and a 3000-character string → masked, no `body`, ≤ 2000 bytes, strings cut to 200; a card in a stop detail is masked. |
| 9 EN10 | Nothing here writes an amount or a pay link. `p_next.vars` is merged as given (masked by the trigger); Task 24's carry stands. |
| 10 Claim transaction | Above, and in the migration header. |
| 11 N1 | Done; tests (payload kept; 42703 stops both ticks). |
| 12 p_limit ≤ 50 | Done in both; tests. |
| 13 ponytail on claim | Done. |
| 14 N2 | Done (store.ts types). |
| Rules | `migration new`; re-created functions from the newest bodies; definers `search_path=''`; explicit grants and revokes; fixture clients back-dated; no new table (no rls/schema/access change); EN13 noted. |

## TDD evidence

- Red: with the test files and no migration, `engine_steps.test.sql` stopped at its first assertion (`function engine_apply(...) does not exist`; 0 of 73 ran); `engine_events.test.sql` failed exactly the 5 new tests (47 payload cut to `{"match": {}}`, 82 and 83 limits not applied, 84 and 85 no exception), the other 80 passed.
- First green run: 1 failure, a test mistake: `first_sms` is the gate's value (no text sent yet → true, for an email too); expectation corrected.
- Mutations (each applied with `create or replace` in this worktree's DB from the migration's own body, the file run, the original restored; a fresh reset before the gate). All caught except two equivalent ones:

| Mutant | Caught by |
|---|---|
| effect applied on every repeat | 7 |
| failed outside step does not take its on_fail effect | 49 |
| lease ignores `locked_until` | 1, 3, 55, 56 |
| lease ignores the client (both reads) | 2, 3 (removing it from one read only is equivalent: the other read still filters) |
| no visit guard in apply / in begin | 26, 27, 72 / 29, 36 |
| no late merge in advance | 58 |
| `engine.enrollment_id` not cleared | 17 |
| no gate in begin | 35–38, 44, 45, 62 |
| internal notice runs the gate | 63, 64 |
| no NO_EMAIL | 44, 45 |
| detail not masked first | 56 (first survived: the trim path masks again; a short-detail test was added) |
| detail keeps `body` / not trimmed | 57, 73 / 57 |
| demo recorded as sent | 46 |
| owner not checked | 12, 13 |
| `all_others` includes the run's own workflow | 72 |
| queued start ignores an off workflow / engine_stop starts no queued run | 34 / 33 |
| matcher never marks late | 58, 60 |
| hold keeps `late` / hold ignores `late` | 60, 61 / 60 |
| reconnect ignores the provider | 71 |
| stage move writes no activity | 10 |
| every hold reason counts as a failure | 51 |
| `runs_exit` ignores the named list | 70–72 |
| `run_start` accepts another client's workflow | 67 |
| claim keeps the late mark | 73 |
| matcher / schedules without the 50 cap | 82 / 83, 85 |
| set-aside event payload cut | 47 |
| matcher / schedules set 42xxx aside | 84 / 85 |

- Two-session probe (carry 4; committed probe agency `probe-t7`, deleted afterwards, then the final reset): session 1 runs `engine_apply` on a leased run and holds its transaction 3 s; session 2 adds a reply event and runs `engine_match_events` 1 s later. The matcher waited for session 1's commit (2.0 s), then patched the run: `wait = {"stop": "REPLIED", "fired": "message.replied", "event_id": 96688}`, no `late` (the step had cleared the lease), `locked_until` null, due now. A first probe attempt hit the local queue backlog (218 unprocessed demo events ahead of the probe event within the matcher's limit); the backlog was drained and the probe re-run.

Tests added beyond the brief's 29 (49): another client's run is STALE; the repeat says `repeat: true`; an effect is made once per step key (task with no key); stage move writes `closed_at` and one `stage_change` activity with no actor; the funding deal and the step stay unchanged after CR024; the run id is cleared after the effect; owner on the deal for assigned staff; field set on contact and deal; note on contact and deal; checklist once per deal to the owner; deal create defaults; tag remove; unknown effect `22023`; deal step on a contact run `23514`; loop pause history; begin at visit 500 pauses; queued re-entry from the first step, from `engine_stop exited`, and none when the workflow is off; `to` and `first_sms`; unknown step run state and the run moved; NO_EMAIL and nothing begun; sent and demo messages on the timeline by id; a finished step run cannot finish again; failed outside step then its on_fail task once; hold fields for RATE_LIMIT; quiet hold still holds; CONNECTION_INVALID counts as a failure and names its provider (and a `twilio` hold is not woken); stale and real `engine_stop`; detail masking/cap (2); late-reply merge (4); staff notices (3); run_start event shape and other-client refusal; `all_others`; the claim drops `late`; grants (public definers, private helpers); the engine role applies a step through the definer.

## Counts (each run once, in this worktree, after the final reset)

| Check | Result |
|---|---|
| `npx supabase db reset && npm run seed:packs` | OK, 13 packs seeded |
| `npm run test:db` | 37 files, 2549 tests, PASS (2466 + 78 engine_steps + 5 engine_events) |
| `npm run gen:types` | additive diff: 6 functions |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm test` (unit) | 121 files, 3172 passed (3171 + 1: the pgTAP guard's case for the new file) |
| `npm run test:int` | 9 files, 59 passed |
| e2e | not run: no page, route, action, layout or runtime TS changed (store.ts is a type-only narrowing; database.types.ts is generated) |
| `npm run demo:seed` | run after the reset: 5 demo clients reseeded |

## Deviations and choices where the brief was silent

1. **NO_EMAIL.** The gate checks a text's number (`NO_PHONE`) but not an email address. `engine_begin` turns a `send` for an email to a contact with no address into `block` / `NO_EMAIL` / fallback `task`, so no step run or message is made with no recipient. `send_gate_preview` (Task 5) does not show it.
2. **On_fail after a failed outside step.** Task 9's flow is "`on_fail: task` → `engine_apply task_create` then next", but an outside step already has its step-run row (from `engine_begin`), so the brief's "conflict → skip the effect" would drop that task. `engine_apply` applies the effect when the existing row is `failed` (internal steps never write a failed row: a refused effect rolls back). It stays once: the same call advances the run, so the lease cannot pass twice. The step run keeps `failed`.
3. **`engine_finish` with `p_next` null** records the outcome and keeps the node and lease, so the executor can follow with `engine_stop`, `engine_apply` (on_fail) or `engine_hold`. `engine_apply` requires a `p_next` object holding `node_id` (explicit null completes), so `{}` or null never completes a run by accident (`22023`).
4. **`engine_hold` writes `error_code = p_reason`** while the run waits (Task 14 can show why); every advance clears `error_code`. `CONNECTION_INVALID` requires `p_detail.provider`, stored in `wait.provider` (what `engine_connection_restored` reads).
5. **Lock order** contact → workflow → run in every step function, not only where a run is inserted: the queued re-entry insert's foreign-key check takes the workflow's KEY SHARE, which after the run's lock would deadlock with a switch-off; taking it first also makes the "still on" read exact.
6. **Late mark** (carry 4): matcher change + merge + claim/hold clearing, instead of asking the executor to pass what it consumed. Only goals and replies that stop are kept (a plain event-wait fire during a step is too late for that wait: the step in progress already decided).
7. **Staff notice shape**: `to_user_ids` (uuid array), email only; a text notice is `22023` until Task 82 re-creates `engine_begin`. Notices get a `messages` row (contact null) and no timeline activity.
8. **`first_sms`** is the gate's value as is (true for an email when the contact never got a text); false for a notice.
9. **`checklist_add`** takes an optional `stage_id` (the stage the rows were read from; a deal moved since gets none) and assigns the deal's owner.
10. **`task_create`** refuses an assignee who does not reach the client (`EN001`), like `owner_assign`.
11. **A 51st tag** is `23514` (a permanent failure with a reason), not silently skipped.
12. **A stage key outside the deal's pipeline** is `23503` (move_opportunity's `CR002` is not in EF6's list); a deal effect on a run with no deal, or a contact effect with no contact, is `23514`.
13. **`deal_create`** sets status from the stage's kind (and `closed_at` when not open), as `move_opportunity` would for that stage.
14. **Queued re-entry run** copies the ended run's `trigger_id`; `caused_by_event_id` is null (the queuing event is not stored). It also starts after `engine_stop exited|completed`.
15. **`runs_exit`** never exits the run itself, writes history with reason `REMOVED_BY_WORKFLOW` and no actor, and takes no workflow lock.
16. **Brief test edits** (texts unchanged): the `...` arguments filled; "the 501st node visit" runs at `visit_no` 500; test 24's `engine_hold(...) and (select attempt ...) = 2` reads the run in the same statement, whose snapshot cannot see the hold's own write, so fixture `s2` starts at attempt 2 (a rate limit keeps the attempt) and a separate statement checks the stored values; "run history holds no message body or contact data" moved near the end so it covers every event written; `run_start` "applied twice" re-applies the same step key after resetting the run.
17. `engine_events.test.sql` fixture payload for `bad-1`/`good-1` gained `vars` (to see the payload kept).
18. Commit trailer `Co-Authored-By: Claude Opus 5.5` as dispatch-common.md requires.

## Concerns for later tasks

1. **Task 9** must: pass `p_next` with a `node_id` key; use `engine_finish(failed, ..., null)` then `engine_apply` (on_fail effect, an `engine_key` for the task) / `engine_stop` / `engine_hold`; put `provider` in `p_detail` for `CONNECTION_INVALID`; write its own `branch` / `skipped` / `waiting` / `goal` history lines (the service role may insert `enrollment_events`; `engine_apply` writes `step_done` only); send texts to `to` and use `first_sms` for texts only.
2. **Task 9/14 REASON_TEXT**: `NO_EMAIL`, `LOOP_NODE_VISITS`, `REMOVED_BY_WORKFLOW`, `EN001` ("that person does not work on this client"), and the generic `23514` / `23503` texts for "no deal on this run" / "that stage is not in the deal's pipeline".
3. **Task 74**: a condition wake for a leased run is overwritten by the step's own write (a quiet hold of 1 h keeps its time), so it can come up to an hour late; marking such wakes late too is a one-line matcher change.
4. **Event waits**: an event that arrives while the step that sets up the wait is running is not matched to it (the run's old wait did not name it). Inherent to resuming by `wait.event`; GHL waits count only replies after the wait starts.
5. **Rare deadlock**: `runs_exit` (holding its run) and a matcher resume updating the same contact's runs in the other order can deadlock; Postgres aborts one (`40P01`, transient, retried next tick or by the executor's ladder).
6. **Task 2/13**: deal steps in a contact workflow fail at run time (`23514`); a publish check could refuse them.
7. **Task 82** re-creates `engine_begin` for notice texts; **Task 21** passes member ids (owners and admins resolved by the executor).
8. **EN10 / Task 24**: `p_next.vars` is merged as given; no amounts or pay links there for status-only clients.
9. **EN8**: `deal_create` and `stage_move` skip no archived pipelines (the column does not exist yet; the pipelines upgrade owns it).
10. Only the matcher-vs-step race was probed with two sessions; the other lock-order claims (contact delete, switch-off during a step, Task 38's `message_begin` on the same `send:` lock) are reasoned, not probed.

## Fix round 1

Commit: `9c82f2e fix(db): refused sends can retry, outcomes kept without the lease, checked codes, deeper detail strip` (4 files, staged by path; tree clean; not pushed). `c9171e4` and `20261010205103_engine_steps.sql` are untouched. Ruling EN37 applied.

### Changes

New migration `supabase/migrations/20261010212449_engine_steps_fixes.sql` (made with `npx supabase migration new engine_steps_fixes`). Each function is re-created from its body in `20261010205103_engine_steps.sql` (the newest). A script built the file from those bodies with asserted replacements, and a `difflib` diff of every re-created body against the old one shows only the lines below.

| Item | Where | Change |
|---|---|---|
| I1 | `:405-451` `engine_hold` | The old signature is dropped (`:405`). The new one adds `p_release boolean default false` after `p_quiet`, and its grants are restated (`:706-708`). When `p_release` is true or `p_reason in ('RATE_LIMIT', 'CONNECTION_INVALID')`, one statement under the lease deletes the current key's `started` step run and sets its message to `failed` with `error_code = p_reason`. The gate's caps do not count `failed`, and the next `engine_begin` runs the gate again and makes a new message. |
| M1 | `:482-703` `engine_match_events` (the re-entry branch) | The insert sits in `for v_try in 1 .. 3`. For `queue`, `update ... set reentry_pending = true where <workflow, subject> and status in ('active','paused','failed') and not test returning id into v_prev` finds and flags the live run in one statement. Otherwise the live run is looked up, and the `REENTRY_LIVE` line is written only when one exists. With no live run, the insert is tried again. After the loop, `continue when v_run is null`. |
| M2 (EN37) | `:350-403` `engine_finish` | The lease is taken first (contact → workflow → run, the order `engine_hold` uses before it frees a step run), but it no longer gates anything before the outcome. The step run is found by `(client, run, id, status 'started')`, then the step run, the message (status, `provider_id`, error code, `sent_at`) and the timeline activity are written. Only the history line and the advance require the lease, at the step run's own node and visit. Without it the function returns false and the run is untouched. |
| M2 (option) | `engine_begin` (`:255-348`) | `or r.locked_until <= now()` makes it STALE: no step begins on an expired lease. |
| M3 | `engine_hold`, `engine_stop`, `engine_finish` | `p_reason` and `p_error_code` must match `^[A-Z0-9_]{1,64}$`, else `22023`. Nulls stay allowed where they were (stop reason, finish error code). |
| M4 | `:18-31` `private.engine_strip_keys`; `:34-55` `engine_detail` | A new recursive plpgsql helper (immutable, `search_path=''`, no API role) drops `body`, `subject`, `text`, `phone`, `email` and `to` (any case) from objects at any depth, arrays included. `engine_detail` uses it instead of the top-level subtraction. |
| M6 | `engine_begin` | A staff notice whose members resolve to no email address raises `22023`. |
| M7 | `:60-253` `engine_effect` (checklist) | `v_user := case when r.client_id in (select private.client_ids_of(d.owner_user_id)) then d.owner_user_id end`. The deal's owner gets the task only while that person reaches the client; otherwise nobody does. |

`src/lib/database.types.ts` was regenerated with one line changed: `engine_hold` gains `p_release?`.

### Tests

- `supabase/tests/engine_steps.test.sql`: plan 78 → 94.
  - New fixtures: D (`5555…`, an agency admin with no email address) and runs `sr`, `srf`, `sw` (own workflow `wsw`), `sf`, `rnd`, `rex`, `ri3`. `fx` is now readable by authenticated.
  - `:207` an assignee who does not reach the client gets `EN001` (M5).
  - `:210`, `:215` `deal_create` in a won funding stage gets `CR024`, and no deal is made (M5). The existing "the step is not written" assertion covers the step run.
  - `:237` a checklist task whose deal owner left has no assignee (M7).
  - `:293`, `:296` begin, then hold `RATE_LIMIT`, then begin is `go: true`. One step run remains; the messages are `{failed:RATE_LIMIT, sending:}` (I1).
  - `:300` a `TRANSIENT` hold with `p_release = true` frees the step too (I1).
  - `:308`, `:311` begin, then the owner switches the workflow off (`workflow_set_enabled` as M, aal2), then finish returns false. The message is `sent` with `provider_id gm-9` and the step run is `done`. The run stays `paused` at `n_mail01` with no `step_done` (M2).
  - `:316` finish `failed` on a message: status `failed`, error code kept, no `sent_at`, no timeline activity (M5).
  - `:319` begin on an expired lease returns STALE (M2 option).
  - `:365`, `:367`, `:369` a non-code hold reason, a finish error code holding a phone (`call +12125550123`) and a stop reason with a space each get `22023` (M3).
  - `:373` the nested detail `{"a": {"Body": …, "n": 1}, "list": [{"phone": …, "k": 2}], "keep": "y"}` is stored as `{"a": {"n": 1}, "list": [{"k": 2}], "keep": "y"}` (M4).
  - `:405` a staff notice to D gets `22023` (M6).
  - The private-helper grant test now lists `engine_strip_keys` (6).
- `supabase/tests/engine_events.test.sql`: plan 85 → 90.
  - `:474` M1. A test-only `after insert ... referencing new table as ins for each statement` trigger ends the live run right after the insert that met it. It fires only when the insert added no row, so other events' inserts do not trip it. This reproduces the race (the run's own step completing it in another session). The result is `{completed:false, active:false}`: a new run started.
  - `:501-506` the matcher and the schedule tick re-raise `XX000` and `0A000`, through a test-only `before insert` trigger on enrollments that raises the SQLSTATE in `test.raise` (M5).
  - Both test triggers and their functions are dropped right after their tests (the file rolls back anyway).
- Red first, against the DB with Task 7's functions:
  - `engine_steps` failed exactly the new behaviour tests (25, 50, 51, 53, 55, 68–71, 79, 91). The `EN001`, `CR024` and failed-message tests passed, since those behaviours already existed.
  - The `XX`/`0A` tests passed: Task 7 already re-raised those classes; only the tests were missing.
  - The first M1 test also passed red. A pending `manual` event earlier in the queue inserted a run first and tripped the statement trigger before the `wrq` insert. Restricting the trigger to inserts that add no row made it fail red (`have: {completed:false}`) and pass with the fix.

### Mutations

Each mutant was applied in this worktree's DB from the fix migration's own body, the file run, and the body restored; a fresh reset ran before the gate. All were caught.

| Mutant | Caught by (engine_steps unless noted) |
|---|---|
| hold frees nothing | 50, 51 |
| hold frees only with `p_release` (not by reason) | 50, 51 |
| hold ignores `p_release` | 52 |
| freed message stays `sending` | 51 |
| finish returns before recording when the lease is gone | 53 |
| finish / hold / stop accept any code | 69 / 68 (file stops) / 70, 71 |
| detail stripped at the top level only | 71 |
| staff notice to nobody allowed | 79 |
| checklist assigns any owner | 25 |
| begin on an expired lease | 55 |
| queue flags an ended run (no status filter) | events 82 |
| no retry of the insert | events 82 |

### Commands and outputs (in the worktree, after the final reset)

| Command | Output |
|---|---|
| `npx supabase db reset && npm run seed:packs` | OK, 13 packs |
| `npm run test:db` | 37 files, 2570 tests, PASS (2549 + 16 engine_steps + 5 engine_events) |
| `npm run gen:types` | 1 line: `engine_hold` gains `p_release?` |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm test` | 121 files, 3172 passed |
| `npm run test:int` | 9 files, 59 passed |
| `npm run demo:seed` | run after the reset: 5 demo clients reseeded |
| e2e | not run: no app code changed (generated types only) |

### Concerns

1. **Task 9**:
   - Pass `p_release = true` on any hold after a provider refused a send. `RATE_LIMIT` and `CONNECTION_INVALID` free the step by themselves.
   - Never pass `p_release` after a timeout or an unknown outcome; those stay `engine_finish unknown`.
   - When `engine_finish` returns false, the outcome is recorded but the run was not moved. Do nothing more for that step.
2. A freed step's failed message keeps `step_run_id` pointing at the deleted step run (no foreign key). The run history keeps the `held` line with the reason.
3. The M1 test reproduces the race with a test trigger, not two sessions. The race in production needs another session's step to commit between the insert and the lookup.

## Fix round 2

Commit: `37807df fix(db): a release frees only a step begun under the caller's lease` (3 files, staged by path; tree clean; not pushed). Earlier commits and migrations are untouched. Ruling EN38 applied.

### Changes

New migration `supabase/migrations/20261010213747_engine_steps_lease.sql` (made with `npx supabase migration new engine_steps_lease`). `engine_begin` and `engine_hold` are re-created from their bodies in `20261010212449_engine_steps_fixes.sql` (the newest). A diff of the bodies shows only the lines below.

| Where | Change |
|---|---|
| `:9-11` | `step_runs.lease_until timestamptz` (nullable), with a column comment: the run's lease when `engine_begin` started the step. |
| `engine_begin :89-90` | The started step run stores `lease_until = r.locked_until`, the caller's lease, which the lease check has just matched to `p_lock`. |
| `engine_hold :131` | The release's delete also requires `x.lease_until = p_lock`. Both triggers stay, both bound to the lease: `RATE_LIMIT`/`CONNECTION_INVALID` free automatically, `p_release` frees explicitly. A step begun under an earlier lease whose outcome was lost stays `started`, and `engine_begin` keeps reporting it as `existing`, so it is never sent twice. |

`src/lib/database.types.ts` was regenerated: the `step_runs` Row, Insert and Update types gain `lease_until`. Nothing else changed.

### Tests (`supabase/tests/engine_steps.test.sql`, plan 94 → 98)

New fixtures:
- Client X, with texts approved through Twilio and `sms_per_day = 1`.
- Contact kx, with a number, transactional text consent, and a zone picked at run time from eight zones spread around the world, the one where it is 12:00–18:59 now. The quiet window is therefore open whenever the file runs (Sundays included).
- Runs `sl` (A), and `sx` and `sx2` (X, both for kx).

| Line | Test |
|---|---|
| `:321` | begin under lease 1 → re-lease (lease 2) → hold `RATE_LIMIT` with `p_release` → begin returns `existing: 'started'` (failed before the fix: `go`). |
| `:322` | the message is not made twice: `{sending}` (failed before: `{failed,sending}`). |
| `:328` | the cap still excludes a released text: begin a text → hold `RATE_LIMIT` (same lease) → begin is `go: true` under a cap of 1. |
| `:330` | the text now sending does count: a second run for kx gets `CAP_SMS`. |

The same-lease release tests (`a send the provider refused begins again`, `... (p_release) frees the step too`) still pass.

Red first: against the fix-round-1 functions, tests 53 and 54 failed (`have: NULL` / `{failed,sending}`). The two cap tests passed, as the gate already excludes `failed`; they now pin it.

### Mutations (all caught)

| Mutant | Caught by |
|---|---|
| release not bound to the lease | 53, 54 |
| begin stores no lease (so nothing is ever freed) | 50, 51, 52, 55 |
| the freed text stays `sending` | 51, 55 (the cap test) |

### Commands and outputs (in the worktree, after the final reset)

| Command | Output |
|---|---|
| `npx supabase db reset && npm run seed:packs` | OK, 13 packs |
| `npm run test:db` | 37 files, 2574 tests, PASS (2570 + 4) |
| `npm run gen:types` | `step_runs` gains `lease_until` |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm test` | 121 files, 3172 passed |
| `npm run test:int` | 9 files, 59 passed |
| `npm run demo:seed` | run after the reset: 5 demo clients reseeded |

### Concerns

1. Step runs begun before this migration have `lease_until` null and can never be released. No database outside local dev has any (EN13).
2. The kx fixture's zone is picked by the current hour. If none of the eight zones were at 12:00–18:59 (impossible: no gap between their offsets is over 7 hours), the cap tests would hold for quiet hours instead.
