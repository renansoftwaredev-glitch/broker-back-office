# Task 10 report: engine route, cron, maintenance, the kick, proxy and ruling 53 (+ EN39, EN46, EN43)

Status: DONE_WITH_CONCERNS (concerns are follow-ups and known ceilings; nothing open in this task's scope)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE 52156d6.
Commit: `cc60770 feat(engine): engine route on pg_cron, the kick, maintenance and retention, ruling 53` (15 files, staged by path; tree clean; not pushed).
Read first: task-10-brief.md, task-10-carries.md, dispatch-common.md, task-4/6/7/9 reports with every fix round, progress.md (EN6, EN13, EN39–EN46 and the Task 10 carries), preflight.md (T10 rows), the plan's Global Constraints and amendment index; the newest SQL bodies (`engine_match_events` 20261010224111, `engine_claim`/`engine_advance` 20261010205103, `engine_hold` 20261010213747, `engine_finish`/`engine_stop` 20261010212449, `enrollments_act` 20261010175504, `workflow_set_enabled` 20261010173449, `call_sync_worker` 20261008053927, `ensure_event_partitions` 20261010165720, `status_only_sms` 20261010182040); `node_modules/next/dist/docs` for `after`, `maxDuration`, route handlers and the proxy matcher.

## Verify first (EN44)

- pg_cron README (https://github.com/citusdata/pg_cron#readme): "to use `[1-59] seconds` to schedule a job based on an interval". The README gives no version; the CHANGELOG (raw.githubusercontent.com/citusdata/pg_cron/main/CHANGELOG.md) places it in **v1.5.0** (February 7, 2023): "Adds the possibility of scheduling a job with a 1-59 second interval". The README also says job_run_details "are not cleaned automatically" and suggests a daily delete of records older than seven days (done by maintenance).
- Hosted project: **not opened or queried** (EN44). The migration picks the schedule from the pg_cron version installed when it runs. `docs/go-live.md` §3 now has the line for Renan: read pg_cron and Postgres versions (Postgres ≥ 15.1.1.61), check `engine-tick` says `30 seconds` (with the one-line fix if it says `* * * * *`), and confirm the job runs every 30 seconds.
- Local (this worktree, 55322): pg_cron 1.6.4, PostgreSQL 17.11 → `engine-tick` is `30 seconds`.

## Built, file by file

### `supabase/migrations/20261010235721_engine_cron.sql` (made with `npx supabase migration new engine_cron`)
- **EN39**: `workflows.enabled_at timestamptz` (comment), back-filled `now()` for enabled rows, `workflows_enabled_at_check` (`not enabled or enabled_at is not null`), trigger `enabled_at` (`before insert or update of enabled`) → `private.workflows_enabled_at()` (invoker, `search_path=''`, execute revoked from public, anon, authenticated, service_role) sets `enabled_at = now()` whenever `enabled` turns true (insert on, or false → true).
- **EN46/EN43 columns**: `enrollments.pause_pending text` (code pattern check), `enrollments.expired_leases int not null default 0`, both commented; partial index `enrollments_pause_pending (id) where pause_pending is not null`.
- **EN43 view**: `private.engine_stalled_runs` (`security_invoker = true`): `client_id, enrollment_id, workflow_id, node_id, expired_leases, locked_until` of active runs with `expired_leases > 5` and a lease set; all revoked from public, anon, authenticated, service_role (Task 16's definer reads it). ponytail note: a scan; partial index when needed.
- **`public.engine_match_events`** re-created from 20261010224111 (a script built it from the old body with asserted one-time replacements; the body diff is only): `v_status text`; `and e.created_at >= wf.enabled_at` in both reads of the workflows (the FOR KEY SHARE pass and the loop), with a comment; the self-trigger update now leaves a run whose lease is live (`locked_until > now()`) active and sets `pause_pending = 'SELF_TRIGGER'`, else pauses as before (an expired or null lease); history `paused` when it paused, else `blocked` (the refused start), `SELF_TRIGGER`, `{event_id}`. N1 (set-aside keeps payload, re-raise of 40/53/57/58/42/XX/0A and 55P03) and `p_limit := least(p_limit, 50)` unchanged.
- **`public.engine_claim`** re-created from 20261010205103: after the claim lock, a loop over active runs with `pause_pending` set and no live lease (`for update skip locked`, id order) sets `paused`, `error_code = pause_pending`, clears the mark and the lease, and writes `paused` history; candidates exclude `pause_pending is not null` (never handed out while marked); the lease update adds `expired_leases = case when e.locked_until is null then 0 else e.expired_leases + 1 end`.
- **`private.enrollments_act`** re-created from 20261010175504 (remove branch unchanged): `s public.step_runs`; Retry/Skip first lock the runs (`array(select … order by e.id for update)`, same filter as before, after the workflows' KEY SHARE: workflow → run → step run → message, the order `engine_finish` uses); a `started` step run at the current key (node, visit) becomes `unknown`/`INTERRUPTED`, its message `unknown`/`INTERRUPTED`, and a `step_unknown INTERRUPTED` history line with the person as actor and `{step_run_id, message_id}`; the run update now sets `wait = {"skip": true}` for Skip **or** when the current key's step run is `done` or `unknown` (Retry moves past it), clears `pause_pending`, and filters `e.id = any(v_ids)`. A `failed` step run (or none) is run again by Retry, as before. Revoke restated.
- **`private.call_engine_tick() returns bigint`**: `call_sync_worker` (trim version) with `engine_url`; security definer, `search_path=''`, nothing when either secret is missing or blank, 60 s timeout; revoked from public, anon, authenticated, service_role. `cron.schedule('engine-tick', case when (select string_to_array(extversion, '.')::int[] from pg_extension where extname = 'pg_cron') >= '{1,5}' then '30 seconds' else '* * * * *' end, 'select private.call_engine_tick()')`.
- **`private.engine_maintenance() returns void`** (invoker, `search_path=''`, revoked from every API role), `cron.schedule('engine-maintenance', '17 3 * * *', 'select private.engine_maintenance()')`: `ensure_event_partitions(2)`; drops each `private.enrollment_events_YYYY_MM` partition whose whole month is older than 13 months (upper bound ≤ now − 13 months, months in UTC like `ensure_event_partitions`); deletes default-partition rows older than 13 months; deletes `messages` older than 13 months unless `private.status_only_sms(client_id)`, and those too after 5 years; deletes events with `processed_at` older than 7 days (matched and set-aside alike); cuts the payload of events still waiting after 7 days (`created_at`) to `{"match": …}`; deletes `cron.job_run_details` with `end_time` older than 7 days. Consents and `private.sms_suppressions` are never touched. ponytail note on single-statement deletes.

### `src/app/api/engine/route.ts`
`maxDuration = 60`; `WORKER_SECRET?.trim()` missing → 500 `{"error":"Engine not configured"}`; `bearerMatches` false → 401 `{"error":"Unauthorized"}`; `runEngine({ admin: createAdminSupabase(), providers: liveProviders() })` → `Response.json({ events, started, steps })`; when `stalled > 0`, `console.error("engine steps stalled", { count })`; any error → `console.error("engine failed", { code: failureCode(error) })` (the worker's `failureCode`, as the brief says) and 500 `{"error":"Engine failed"}`. `GET` → 405 with `Allow: POST`.

### `src/lib/automation/kick.ts` (`import "server-only"`)
`kickEngine(): void` = `after(() => runEngine({ admin: createAdminSupabase(), providers: liveProviders(), budgetMs: KICK_BUDGET_MS }).catch((error) => console.error("engine kick failed", { code: failureCode(error) })))`. Nothing calls it yet (intake routes, Task 11 on).

### `src/lib/automation/providers.ts` (`import "server-only"`)
`liveProviders(): Providers` returns `{}`.

### `src/lib/automation/run.ts` (EN43)
`runEngine` returns `{ events, started, steps, stalled }`; `stalled` counts steps whose error went up (the existing per-run log line `engine: a step stopped` with its code is unchanged).

### `src/proxy.ts`
Matcher exclusions `api/engine(?:/|$)`, `api/hooks/`, `u/`, `r/` beside `api/worker` and `p/`; the comment says why each skips the session check.

### Docs
- `docs/go-live.md` §3 (renamed "Vault secrets for the sync worker and the automation engine"): `select vault.create_secret('https://<app>/api/engine', 'engine_url');`, the EN44 version line, the check that `engine-tick` runs every 30 seconds (run details + Vercel logs, what 401/500 mean), the maintenance check. §6: `APP_URL=https://<app>` row (EF14), the `/api/engine` curl check, Firewall rate-limit rules on `/api/hooks/*`, `/u/*`, `/r/*` (spec §11 abuse).
- `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md`: ruling 53, verbatim from the brief, inserted between ruling 52 and ruling 54.

### Tests
- `supabase/tests/engine_cron.test.sql` (new, 62): the brief's guard block (texts unchanged) plus: tick schedule by pg_cron version; maintenance schedule; secrets one at a time, trimmed address and bearer to `http://host.docker.internal:3100/api/engine` (EN6; rolled back, never sent); no API role calls tick/maintenance; EN39 (switch-on sets `enabled_at`; event before switch-on → no run; after → run; an event while on → run; switch-off keeps the time; switch-on moves it; an event from while it was off → no run; the next event → run; no enabled workflow without `enabled_at`; nulling it is 23514; a direct insert gets it); EN46 (a) full sequence (leased run mid-send + its own event → still active, marked, no second run, `blocked` line; `engine_finish done` → true, moved on; next claim does not return it and pauses it at `n_next01`, mark gone, one `paused` line; one message, `sent`; an expired lease → paused at once); EN46 (b) (Retry of a never-run node keeps its wait; Retry after a `done` send → visit 2 + `{"skip": true}`, still one `sent` message; Retry after a `failed` send → runs again; Retry after a `started` send → step run and message `unknown:INTERRUPTED`, then skip; Skip after a `started` send → same, history `step_unknown:INTERRUPTED` then `skipped`, both with the person); EN43 (claim counts 5 → 6 for an expired lease and 9 → 0 after a cleared one; the view lists only the 6; no API role reads it); maintenance (14-month partition dropped, 12-month kept; history older than 13 months gone, default partition too; current month + 2 partitions; processed and set-aside events gone after 7 days; a 6-day set-aside keeps its payload; an 8-day waiting event keeps only `match`; 14-month HVAC message deleted, funding kept; a funding message over 5 years deleted; cron history trimmed to 7 days; old consents and suppressions kept).
- `tests/integration/engine-route.test.ts` (new, 6): the brief's four (no secret → 500 "Engine not configured", also for a blank one; wrong bearers → 401 and nothing runs; GET → 405 `Allow: POST`; right bearer → `{events: 1, started: 1, steps: 1}`, run completed, tag added) plus carry 8 (a contact made before the workflow existed, as the demo seed's 289 are, starts nothing; the next one does) and a failed tick (500 "Engine failed", log `{ code: "UNEXPECTED" }`, no secret in the log).
- `tests/integration/engine.test.ts` (+1, EN46 end to end with the real executor): a run rewound to a send whose step run is `done` (as the old matcher pause left it), then the owner's Retry and a tick → still one email, the run moves past the send and completes.
- `tests/unit/proxy-matcher.test.ts` (+10 rows, the brief's), `tests/unit/admin-client-guard.test.ts` (ruling 53 globs appended to `ALLOWED`, + the brief's test), `tests/unit/automation/step.test.ts` (fixture run gains the two new columns; type fix only).
- `src/lib/database.types.ts`: regenerated, additive (`workflows.enabled_at`, `enrollments.pause_pending`, `enrollments.expired_leases`).

## Carries

| Carry | How it is met | Test |
|---|---|---|
| 1 EN39 | `enabled_at` + trigger + check, back-fill, both workflow reads in the matcher; N1 and the 50 cap kept | pgTAP (8), route test (demo-like backlog) |
| 2 EN44 | README/CHANGELOG only; migration picks the schedule; go-live line | pgTAP schedule test |
| 3 set-aside trim | set-aside events keep their payload, deleted 7 days after `processed_at` | pgTAP (aside-8 gone, aside-6 kept with payload) |
| 4 EN43 health | `stalled` count in `runEngine` + route log line; `expired_leases` counted by the claim; `private.engine_stalled_runs` (> 5) | pgTAP (3); the route log line is covered by reading only (no stall is provoked in the route test) |
| 5 claim alone | the route only calls `runEngine`, which calls match, schedules, claim and each step as separate RPCs (unchanged) | — |
| 6 ports | `host.docker.internal:3100` in the pgTAP secret test; live check on 3100; nothing touched 3000/543xx | — |
| 7 ruling 53 / guard | ruling text verbatim; globs appended | unit |
| 8 demo events | route test: events before the switch-on start nothing; `npm run demo:reset` after the integration runs → 289 queued | int |
| 9 rules | `migration new`; newest bodies; `search_path=''`; explicit revokes; EN13 noted in the header | grants pgTAP |
| 10 EN46 | (a) mark + claim pause; (b) Retry/Skip settle `started` as unknown, Retry skips `done`/`unknown` | pgTAP full sequence; int Retry test |

## TDD evidence
- Red (tests first): unit proxy 5 failed (the guard test passed at once: the allow-list is its own subject); `engine-route.test.ts` failed to import the route (0 ran); `engine_cron.test.sql` failed tests 1–4 and stopped at `function private.call_engine_tick() does not exist`.
- Green: 62/62, 6/6, 35/35 (engine), 53/53 unit.
- Mutations (each old body applied with `create or replace` in this worktree's DB, the files run, the new body restored from the migration; then the full gate after a fresh reset):
  - old `engine_match_events` → pgTAP 12, 18, 23, 24, 26, 27 (the send's `engine_finish` returns false: the EN46 bug reproduced), 29, 36; route EN39 test.
  - old `engine_claim` → pgTAP 28–31, 34, 47, 48.
  - old `enrollments_act` → pgTAP 37, 40–45; the integration Retry test (a second email).

## Counts (in this worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Check | Result |
|---|---|
| `npm run test:db` | 39 files, 2711 tests, PASS (2649 + 62) |
| `npm test` | 126 files, 3406 passed (3394 + 10 proxy rows + 1 guard test + 1 pgTAP-guard case for the new file) |
| `npm run test:int` | 11 files, 102 passed (95 + 6 route + 1 engine) |
| `npm run gen:types` | additive (3 columns) |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| e2e | `tests/e2e/auth.spec.ts` (the proxy's gating and redirects): 12 passed. Whole suite not run: no page, layout or e2e helper changed; no existing route sits under the new exclusions. |
| live check | `next dev -p 3100`: `POST /api/engine` without a bearer → 401 JSON (not a redirect), `GET` → 405 `allow: POST`, `/u/x` → 404 (proxy skipped), `/users` → 307 to /login; server stopped |
| `npm run demo:reset` | run after the integration runs: 289 demo events queued again |

## Deviations (and why)
1. **EN39 switch-on time by a trigger**, not by re-creating `workflow_set_enabled`: the carry's goal is "set it whenever enabled turns true"; a trigger does that on every path (the switch function, the service role's direct writes in tests and fixtures, Task 17's installs, seeds), and a check constraint makes a missing value loud. `workflow_set_enabled`'s body is unchanged, so nothing was re-created for it.
2. **EN46 (a) mark is a column (`pause_pending`), not a key in `wait`**: `engine_advance` replaces `wait` with the next step's, so a `wait` mark would need `engine_advance` and `engine_hold` re-created; reusing `late` would also re-merge a stale `fired`. The column survives every step function untouched, and only the claim reads it. The run pauses at the first claim after its step ends (at most one tick), at the node the step moved it to; its history has `blocked SELF_TRIGGER {event_id}` when marked and `paused SELF_TRIGGER` when paused. An expired lease pauses at once, as the carry says (`locked_until > now()` decides).
3. **EN46 (b) "move past"** reuses Skip's `{"skip": true}` (the executor applies `none` to the next node; Task 9's `settle(visit_no − 1)` finds nothing `started`). The person's line stays `retried`; an interrupted send adds `step_unknown INTERRUPTED` with the person as actor. Retry and Skip also clear `pause_pending` (the person decided).
4. **EN43**: route response stays the brief's `{ events, started, steps }`; the stall count goes to the log line. `expired_leases` counts leases in a row that ran out (reset when the last step cleared its lease), so a fixed run drops out of the view at its next step.
5. **Retention details where the brief was silent**: processed and set-aside events are deleted by `processed_at`; the 7-day payload cut applies to events still waiting (matched ones are already cut, set-aside ones keep theirs until deleted); a partition is dropped only when its whole month is past 13 months; a status-only client's messages go after 5 years.
6. **Admin guard**: the ruling 53 globs added now are the engine route, kick, `api/hooks/**`, `api/oauth/**`, `(public)/u/**`, `(public)/r/**`; `connections.ts`, `payments.ts`, `reviews.ts` are left to the tasks that first import the admin client, as the ruling says ("each added to the test's `ALLOWED` by the task that first imports").
7. **Files beyond the brief's list**: `src/lib/automation/run.ts` (EN43 count), `tests/integration/engine.test.ts` (EN46 end to end), `tests/unit/automation/step.test.ts` (type of the fixture run).
8. `EVENT_BATCH` stays 100 in `run.ts`; the matcher caps every call at 50 (Task 7), so each call takes ≤ 50 (progress carry).
9. `kickEngine` has no test (one line around `after`, which needs a Next request scope; no caller yet). `.env.example` does not gain `APP_URL` (go-live §6 documents it; Task 15 creates `appUrl`).

## Concerns for later tasks
1. **Task 16**: read `private.engine_stalled_runs` in the HQ flag; the per-client counts of set-aside events (`automation_events.error_code`, kept 7 days) and stopped schedules (`next_fire_at` null while on) from the progress carry ("Tasks 10/16") are left to it. Task 14's `REASON_TEXT` gains `INTERRUPTED` (already listed by Task 9) and shows `pause_pending` runs as running until paused.
2. **A marked run** (`pause_pending`) shows as active until the next claim after its lease is gone; that claim pauses it whatever its client's pause (`messaging_settings.paused_reason`), its due time or its contact's other runs (the pause loop has none of the candidate filters). Only a run another transaction holds at that moment (`skip locked`) waits for a later tick. It never runs a step while marked. (Corrected in fix round 1: the first wording said a paused client's marked run waited for the client to resume.)
3. **Retry while a send is truly in flight** (a person retrying a failed/paused run whose old executor is still mid-call) records the send `unknown`; that executor's `engine_finish` then returns false, so a real `provider_id` is lost. Safe direction (never a second send).
4. `expired_leases` also counts a lease left set by a switch-off mid-step or a stale `engine_begin` (one each); the threshold (> 5) absorbs them.
5. Maintenance drops a partition with `drop table` (ACCESS EXCLUSIVE on `enrollment_events` for a moment at 03:17 UTC) and deletes in single statements; batch if a night's share grows large. Locally, `engine-tick` now runs every 30 s and does nothing (no `engine_url`), adding cron run rows that maintenance trims only when the local stack runs at 03:17.
6. **EN13**: this migration sorts after main's newest today, but re-check at the merge.
7. The route's stall log line is not exercised by a test (no stall is provoked through the route); `runEngine`'s count is plain arithmetic in the existing catch.

## Fix round 1

Commit: `64e9b2e fix(engine): retry clears the lease, partition drop last under a lock timeout, matcher drains full batches, marks cleared on end` (6 files, staged by path; tree clean; not pushed). `cc60770` and `20261010235721_engine_cron.sql` are untouched.

### Changes

New migration `supabase/migrations/20261011002348_engine_cron_fixes.sql` (made with `npx supabase migration new engine_cron_fixes`). Each function is re-created from its body in `20261010235721_engine_cron.sql` (the newest); a script built the file with asserted one-time replacements, and a diff of each body against the old one shows only the lines below. Signatures are unchanged (grants kept).

| Item | Where | Change |
|---|---|---|
| 1 | `private.enrollments_act` | The Retry/Skip update also sets `locked_until = null`, so an executor that outlived its lease no longer matches the run's lease after a person moved it on. |
| 2 | `private.engine_maintenance` | The default-partition delete stays first; the monthly partition drop moves last, after `set_config('lock_timeout', '5s', true)`, inside `begin … exception when lock_not_available then raise warning …; end`, and the previous `lock_timeout` is put back. A busy night skips only the drops. |
| 3 | tests only | see below |
| 4 | `public.engine_match_events`, new `public.engine_match_round(p_limit int) returns jsonb`, `src/lib/automation/run.ts` | The matcher counts the events it read (`v_read`) and leaves it in the transaction-local setting `engine.match_read`. `engine_match_round` (security definer, `search_path=''`, revoked from public, anon, authenticated, granted to service_role) resets the setting, calls the matcher, and returns `{"started": [run ids], "read": n}`. `runEngine` calls it, `EVENT_BATCH` is now 50 (the matcher's own cap), and the tick ends only when a round also read fewer than 50 events. Chosen over changing the matcher's return type, which every pgTAP file counts as runs started. |
| 5 | new trigger `end_clears_pause` on `enrollments` → `private.enrollments_end_clears_pause()` | `before update of status … when (new.status in ('completed', 'exited') and new.pause_pending is not null)` clears the mark. One trigger covers every way a run ends (`engine_advance`, `engine_stop`, Remove, `runs_exit`), so none of those functions was re-created. Invoker, `search_path=''`, execute revoked from every API role. |
| 6 | `docs/go-live.md` §3 item 3; this report's concern 2 | Go-live now says matched and set-aside events are deleted 7 days after they were processed, a waiting event keeps only its match keys once 7 days old, and old partitions are dropped last under a 5-second lock timeout (skipped on a busy night). Concern 2 above is corrected: the claim's pause loop pauses a marked run whatever its client's pause or due time. |

`src/lib/database.types.ts`: regenerated, additive (`engine_match_round`).

### Tests

- `supabase/tests/engine_cron.test.sql`: plan 62 → 81. Fixtures gain contacts d8–d10 and runs r8–r10.
  - Item 1: old leases left on r2, r3 and r4 before Retry/Skip; afterwards none of the five runs has a lease, and `engine_apply` with r4's old lock is `STALE`.
  - Item 2: a test-only event trigger on `DROP TABLE` raises `55P03` (what `lock_timeout` raises) while `test.drop = busy`. Maintenance still completes: the old partition stays, the default partition's old rows go, and the messages, events and cron history assertions pass after that run. With `test.drop = observe`, the trigger records what was already gone when the drop began: fresh old message, cron row and processed event all `0 0 0`, so the drop runs last. The partition then goes, and `lock_timeout` is back to `0`. The trigger is dropped at the end (the file rolls back anyway).
  - Item 3: `engine_finish(done)` on the step runs Retry (r5) and Skip (r3) recorded as unknown returns false for both. Both step runs and messages stay `unknown:INTERRUPTED` with no provider id. A marked run whose lease ran out (r8) is not handed out by the claim and is paused (`paused:SELF_TRIGGER`, mark gone). These two pin behaviour that already held.
  - Item 4: with 60 non-matching events queued, rounds read 50, then 10, then 0; a round returns the runs it started; only service_role executes `engine_match_round`.
  - Item 5: a marked run that exits through `engine_stop` (r9) and one that completes through `engine_apply` with `node_id` null (r10) keep no mark.
- `tests/integration/engine.test.ts` (+1): 60 `contact.created` events queued before the workflow is switched on, then a lead; one `tick()` returns `events: 1, started: 1`, and the lead's run completes with its tag.

### Red evidence and mutations

The pgTAP file failed first with `function engine_match_round(integer) does not exist` (22 of 81 ran). After the migration, one test of mine was wrong: it read the started run in the same statement as the call, which cannot see it. A temp table now holds the round. Then 81/81.

Each old body (from `20261010235721`) was applied in this worktree's database, the file was run, and the new body was restored:

| Mutant | Caught by |
|---|---|
| old `enrollments_act` (lease kept) | 56, 57 |
| old `engine_maintenance` (drop first, no lock timeout) | 65, 67, 69–73, 77: the busy drop aborts the whole run |
| old `engine_match_events` (no count) | 23, 24 |
| `end_clears_pause` trigger dropped | 43 |

The integration test against the old `run.ts` (stashed, then popped) fails with `expected { events: 0, started: 0, … }` and passes with the new one.

### Two-session probe (item 2, real lock)

A committed partition `private.enrollment_events_2025_08` (14 months old) existed in this worktree's database.

1. Session A ran `lock table public.enrollment_events in access share mode` and held it 8 s.
2. Session B ran `select private.engine_maintenance()` 1 s later. It returned after 5011 ms with `WARNING: engine_maintenance: run history was busy; old partitions are dropped another night`, and the partition was still there.
3. After A ended, a second run took 10 ms and dropped the partition. `lock_timeout` was back to 0.

The full reset below wiped the probe's other effects.

### Commands and outputs (in the worktree)

| Command | Output |
|---|---|
| `npx supabase db reset && npm run seed:packs && npm run demo:seed` | OK, 13 packs. The demo seed was cut short by a `head -1` pipe in my command, leaving 50 of 289 events. The demo was rebuilt by `demo:reset` and `test:int` was run again with the full backlog (below). |
| `npm run test:db` | 39 files, 2730 tests, PASS (2711 + 19) |
| `npm test` | 126 files, 3406 passed |
| `npm run test:int` | 11 files, 103 passed (102 + 1). Run twice: first on the partial demo, then again after `demo:reset` with the full 289-event backlog. Both passed. |
| `npm run gen:types` | additive: `engine_match_round` |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm run demo:reset` | run after the last integration run: 289 demo events queued |
| e2e | not run: no page, layout, proxy or helper changed |

### Notes

- Concern 5 above is resolved for the lock: the drop is last and bounded to 5 s, so a busy night skips it. The single-statement deletes stand.
- `engine_match_round` adds no lock and no round trip of its own: it is the matcher call with a count.
