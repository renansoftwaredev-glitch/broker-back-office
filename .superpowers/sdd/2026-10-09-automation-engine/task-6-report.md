# Task 6 report: event capture, matching, schedules and the claim

Status: DONE_WITH_CONCERNS
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE 1b4f0c2.
Commit: `72755e7 feat(db): event capture, trigger matching, loop guards on start, schedules and the claim` (5 files, staged by path; not pushed).
Read first: task-6-brief.md, task-6-carries.md, dispatch-common.md, preflight.md (T6 rows, EF12, EF17), progress.md (EN10, EN14, EN17–EN21, every Task 6 carry), task-3/4/5-report.md, the plan's amendments, Global Constraints, Review Focus 3 and Task 6; the shipped code it consumes (Task 3 tables, Task 4 `workflow_functions*` migrations, Task 5 `send_gate*` migrations and `is_zone_name`, `definition.ts`, `catalog.ts`, `contacts_in_segment`, `import_contacts`, the core schema, `src/lib/sync/store.ts`). supabase-postgres-best-practices applied (SKIP LOCKED queues, consistent lock order, partial indexes, explicit grants, definers with empty search_path).

## Built

`supabase/migrations/20261010194535_engine_events.sql` (made with `npx supabase migration new engine_events`; EN13 re-stamps it; nothing depends on the stamp):

- **Capture.** `private.engine_emit(p_client_id, p_kind, p_subject_type, p_subject_id, p_contact_id, p_payload)` exactly as the brief (source `db`, external id `gen_random_uuid()`, `caused_by_enrollment_id` from `engine.enrollment_id`, nothing when `engine.bulk = 'on'`); invoker, executable by no API role (only definers call it). Trigger functions `private.engine_contact_events()`, `engine_opportunity_events()`, `engine_task_events()`, each **security definer** owned by postgres with empty search_path (members fire them). Triggers: `engine_contact_created` (after insert, `when (new.imported_at is null)`), `engine_contact_tags` (after update of tags, `when (old.tags is distinct from new.tags)`; one `contact.tag_added` / `tag_removed` per tag, by set difference), `engine_stage_entered` / `engine_stage_changed` on opportunities (insert, and update of `stage_id` when it changes; `match = {pipeline_key, stage_key, stage_kind}`), `engine_task_completed` (update of `done_at` from null). Every event carries `payload.match`. `task.completed`'s subject is the task's deal, else its contact (the trigger's subjects).
- **`public.import_contacts`** re-created from the newest body (`20261008143421_contacts_imported_at.sql`; `git grep` on this branch, `main` and `feat/funding-credit` finds no newer one, EF17) with the one new first statement `perform set_config('engine.bulk', 'on', true);`. `diff` of the two bodies: exactly that line.
- **`public.engine_event_add(...)`** (sql definer): insert … `on conflict (client_id, source, external_id) do nothing returning id`; null payload stored as `{}`.
- **`public.engine_contact_matches(p_client_id, p_contact_id, p_filter)`** (sql stable definer): the brief's `exists`, with its ponytail line.
- **`private.engine_history(p_run, p_kind, p_reason, p_actor, p_detail)`**: one `enrollment_events` line on a run at its version and step (used 5 times).
- **`public.engine_match_events(p_limit int) returns setof bigint`**: events `processed_at is null and (not_before is null or not_before <= now())`, `order by id limit p_limit for update skip locked`; per event:
  - the event's contact is locked `for key share` (a contact deleted since counts as none);
  - 1 resume: active runs of the client with the event's contact, or with the event's subject, that wait for the kind, whose version has a goal on it (`jsonb_path_exists '$.goals[*] ? (@.on == $k)'`), or (`message.replied` and the version's `settings.stop_on_reply`) get `wait || {"fired", "event_id"}` (plus `"stop": "REPLIED"`) and `next_run_at = now()`; the contact's active runs with `wait ? 'conditions'` get `next_run_at = now()`. Their workflows are locked `for key share` (id order) before the runs are updated;
  - 2 start: workflows `client_id, enabled, deleted_at is null, trigger_kinds @> array[kind]` (uses the Task 3 GIN index), a manual event only the workflow its `payload.match.workflow_id` names, `order by id for key share of wf` (the enabled re-check under the lock, carries 2 and 3); the version's triggers of the kind in order, the first with `coalesce(params, '{}') <@ coalesce(payload.match, '{}')` and a passing filter (if any) wins; then subject, guards and insert (below); event `started` with the starter as actor;
  - 3 `processed_at = now()`, `payload = {"match": payload.match}`.
- **`public.engine_fire_schedules(p_limit int) returns setof bigint`**: enabled, not deleted, `next_fire_at <= now()`, `trigger_kinds @> '{schedule}'`, `order by next_fire_at limit p_limit for no key update of wf skip locked` (NO KEY UPDATE: does not block matchers' KEY SHARE; still waits for a switch's FOR UPDATE); a `client`-subject run at the first node with the schedule trigger's id unless one is live (`on conflict … do nothing`), event `started`; `next_fire_at = private.next_fire(params, clients.timezone, now())`.
- **`public.engine_claim(p_limit int) returns setof public.enrollments`**: candidates `status = 'active' and next_run_at <= now() and (locked_until is null or locked_until < now())`, client not paused (no `messaging_settings` row or `paused_reason is null`), workflow on or the run a test run, and no other run of the same contact leased right now; `order by next_run_at limit p_limit * 4 for update of e skip locked`; the loop keeps one per `coalesce(contact_id, -id)` up to `p_limit`, each `locked_until = now() + 120 s`, returns the updated rows.
- **Masking (carry 5, EN14).** `private.redact_json(jsonb)` masks every string of a JSON value with Task 5's `private.redact_text` (keys, numbers and shape kept, as F's guard reads strings only); returns the value unchanged when `sensitive_kind` finds nothing in its text and no `/d/` or `/p/` token is in it. `private.redact_engine_json()` (definer) runs `before insert or update of payload on private.automation_events` (`redact_payload`) and `before insert or update of vars on public.enrollments` (`redact_vars`). So every writer of an event payload (this task, Task 4's manual start, Tasks 7, 11, 77) and of run vars (this task, Tasks 7, 33) is masked in one place, never refused (an inbound event is never lost).
- **Zone helper (carry 7).** `private.is_zone_name` re-created from its newest body (`20261010191907_send_gate_zone_names.sql`) with only the pattern changed to `'^[A-Z][A-Za-z_]+(/[A-Z][A-Za-z_-]+)+$'`. All 518 Area/Location names of `pg_timezone_names` (minus Etc/, posix/, right/) still pass; `Pst/8`, `Xyz/-14`, `Abc/5`, `GMT/0` do not.
- **Indexes.** `enrollments_subject_idx (subject_type, subject_id, workflow_id)` (resume by subject; re-entry `never` looks at every earlier run of the workflow for the subject, which the partial unique index cannot answer); `workflows_next_fire_idx (next_fire_at) where enabled and next_fire_at is not null` (the schedule tick; Task 3 concern 7).
- **Grants.** The five public functions: revoke from public, anon, authenticated; grant to service_role; all security definer, empty search_path. Every private function here: revoke from public, anon, authenticated, service_role.

Tests:
- `supabase/tests/engine_events.test.sql` (new, 66): all 35 brief assertions (texts unchanged; one expected value changed, see Deviations) plus 31 more (listed under TDD).
- `supabase/tests/send_gate.test.sql` (carry 7): +2 assertions (plan 116 → 118): the four made-up names are not zone names; every real Area/Location name is. The purpose `internal` GATE_ERROR test moved below `alter table clients enable trigger clients_timezone_check` (text unchanged).
- `supabase/tests/workflow_functions.test.sql` (not in the brief's list): its manual-event assertion read `from private.automation_events, fx f` as a single row; the fixture contacts now emit `contact.created`, so it reads `where kind = 'manual'`. Text and expected value unchanged.

`src/lib/database.types.ts`: regenerated, additive only (the five engine functions).

## Carries

| Carry | Result |
|---|---|
| 1 Shipped shapes | Trigger ids, `settings.subject` / `reentry` (default `after_end`) / `stop_on_reply` (default false), `goals[].on`, `nodes[0].id` read as `definition.ts` stores them (defaults applied in SQL, since publish stores the draft as typed); EN17 stage params; Task 4's `next_fire`, manual event shape (`payload.match.workflow_id`, `payload.actor`); Task 5's `redact_text`, `messaging_settings.paused_reason`. |
| 2 Lock order | Event contact (KEY SHARE) → workflows (KEY SHARE, id order; NO KEY UPDATE in the schedule tick) → runs. Resume locks the runs' workflows before updating the runs; self-trigger pause, queue flag and inserts happen while the workflow's KEY SHARE is held. The claim locks runs only, SKIP LOCKED. Proven with two psql sessions (below). |
| 3 Enabled re-check | Done under the KEY SHARE lock (test `a manual start queued just before a switch-off starts nothing`; two-session probe). **"(and the client not paused)" not applied**: it contradicts the brief's own rule and test (GHL row O16, `events still start runs while paused, and nothing runs until resume`), plan Task 5's column comment ("Task 6 stops claiming its runs") and Task 9's test `a client paused mid-run resumes at the same node`. A paused client's events start runs and only the claim waits. See concern 1. |
| 4 Keys and kind | `match = {pipeline_key, stage_key, stage_kind}`; containment `params <@ match`, no trimming (EN20). Test: a trigger with only `stage_kind: won` starts on the pipeline's won stage, once, with subject the deal; a trigger naming another pipeline does not. |
| 5 Sensitive data | Task 5's redaction function, through `redact_json`, on `automation_events.payload` and `enrollments.vars` (triggers, both writers' paths). `enrollment_events.detail` written here holds ids only (`event_id`, `contact_id`), no guard added there. Tests: a payload with an SSN and a `/d/` link is stored masked, and the run's vars copy the masked values. |
| 6 EN10 | This task copies into a run only `payload.vars` of the event that starts it, and writes ids only into history. No event emitted here carries money (Task 24's payment events carry `match {provider, kind}` only, plan Task 24); the Task 24 carry (no invoice amounts or pay links in vars or detail for status-only clients) stands. |
| 7 Zone helper | Done (above), with the two tests and the moved GATE_ERROR line. |
| 8 Database rules | `migration new`; `import_contacts` and `is_zone_name` from their newest bodies; definers `search_path = ''`; explicit grants; no new table (no rls/schema/access fixture change); fixture clients back-dated; nothing depends on the stamp (EN13). |
| Task 7 carry (progress l.94) | `engine_claim` already skips runs whose workflow is off (test runs aside), so Task 7 need not re-create it. |

## TDD evidence

- Red (tests first, no migration, after a reset): `npx supabase test db` → 2 files fail: `engine_events.test.sql:70 ERROR: function public.engine_match_events(integer) does not exist` (0 of 66 ran); `send_gate.test.sql` test 67 (`have: {Pst/8,Xyz/-14,Abc/5,GMT/0} want: {}`).
- First green run: 3 failures in my test file, all fixture mistakes: contact ids came out of a `join (values …)` in no fixed order (tests 19 and 55 compare `order by contact_id`), and a `cross join (values (f.cl2 …))` needed `lateral`. Fixed with `unnest(...) with ordinality … order by`; then 66/66.
- Mutations (each applied with `create or replace` / `alter function` in this worktree's DB, the file run, the body restored; a fresh reset before the gate). All caught:

| Mutant | Failing tests |
|---|---|
| no self-trigger guard | 35, 36 |
| no runs-per-day guard | 37, 38 |
| manual events not limited to their workflow | 21, 24, 37 |
| `not_before` ignored | 21, 24 |
| trigger filter ignored | 10 (file stops) |
| no stop on reply | 40 |
| last matching trigger wins | 19 |
| `enabled` not checked at match | 10, 13, 14, 25 |
| condition waits not woken | 42 |
| goals ignored | 41 |
| processed payload kept | 44 |
| re-entry never ignored | 30, 31 |
| re-entry queue ignored | 34 |
| `engine.bulk` ignored | 1, 3, 4, 10 |
| no masking of strings | 28, 29 |
| claim: leased contact not excluded | 53, 55, 56 |
| claim: no one-per-contact in the batch | 52, 55, 56 |
| claim: pause ignored | 57, 59 |
| claim: workflow off not skipped | 60 |
| contact capture trigger as invoker | file stops at the member insert (`permission denied for function engine_emit`) |
| zone pattern of Task 5 | send_gate 67 (the red run) |

- Two-session probe (carries 2–3; committed probe agency `probe-t6`, deleted afterwards, then a fresh reset). A "switch-off" session as postgres (lock the workflow FOR UPDATE, set `enabled = false`, pause its active runs, hold 3 s) against `engine_match_events` 1 s later, and the reverse order:

| Order | Body | Result |
|---|---|---|
| control (no switch) | as committed | 1 run started, `active` |
| switch holds, match 1 s later | as committed | match waited for the switch's commit (2.0 s), started 0: `enabled=false runs=none` |
| match holds 3 s, switch 1 s later | as committed | switch waited for the match, then paused its run: `enabled=false runs=paused:WORKFLOW_OFF` |
| switch holds, match 1 s later | without `for key share of wf` | match still waited (the FK check's own lock) but had already read `enabled`: `enabled=false runs=active:-` (the race) |

Tests added beyond the brief's 35 (31): a task on a deal is about the deal and its contact; a member's write emits (the triggers are definers); no start for a workflow on without a version or with a filter on a deleted field (matching goes on); every due event processed; `engine_event_add` returns an id, and null for the same delivery (as service_role); the manual start's `started` event names the person; a manual start queued before a switch-off starts nothing (carry 3); stage kind only / other pipeline (carry 4); payload masked / run vars masked (carry 5); `REENTRY_NEVER` and `REENTRY_LIVE` history lines; the self-trigger history line; no eleventh run; stop on reply; a run waiting for nothing is left alone; a due schedule starts one run; its subject, contact, trigger and node; not due → nothing; due while live → no second run, and next fire moves; one run of each contact leased; then the contact's other run is claimed; a run of a workflow that is off is not claimed, a test run is; the service role executes the five functions, which are definers with empty search_path; the engine role runs match, schedules and claim; `engine_contact_matches` true/false; `engine_claim(0)` is `22023`; the capture and masking triggers are postgres-owned definers no API role calls.

## Counts (each run once, in this worktree, after the final reset)

| Check | Result |
|---|---|
| `npx supabase db reset && npm run seed:packs` | OK, 13 packs seeded |
| `npm run test:db` | 36 files, 2452 tests, PASS (2384 + 66 + 2) |
| `npm run gen:types` | additive diff: 5 functions |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm test` (unit) | 121 files, 3171 passed |
| `npm run test:int` | 9 files, 58 passed (includes `worker.test.ts`: the GHL import) |
| e2e | `npx playwright test` csv-import, clients-contacts, pipelines-tasks, crm-flow (the specs that create contacts, import, move deals and complete tasks): 18 passed. The whole suite was not run: no page, action, layout or shared TS helper changed. |
| `npm run demo:seed` | run after the reset: 5 demo clients, 132 contacts, 135 deals reseeded |

## Deviations and choices where the brief was silent

1. **Test `a daily schedule fires once and sets next_fire_at to tomorrow 07:00 local`**: the brief's expected value `('2026-10-15'::date + time '07:00') at time zone 'America/Chicago'` holds only when the file runs on 2026-10-14 (Chicago). The expected value is now the next 07:00 Chicago after `now()` computed independently of `next_fire` (`min` of today's and tomorrow's 07:00 that is after now); text unchanged. The fall-back test (fixed dates through `next_fire`) is verbatim.
2. **Claim and leased contacts.** Besides one per contact within a claim, a contact whose other run is leased right now is skipped. Without it the brief's pair `engine_claim takes one run per contact` (2) then `a leased run is not claimed again` (0) cannot both hold when a contact has two due runs (the second claim takes the other one), and two runs of one contact would execute at once across ticks. A crashed executor's lease ends after 120 s.
3. **Claim skips runs of a workflow that is off** (test runs aside): the Task 7 carry (progress l.94), done here so Task 7 need not re-create `engine_claim`.
4. **Re-entry refusals write history** ("each writing an event with reason_code when it refuses"): `blocked` with `REENTRY_NEVER` on the latest earlier run, `REENTRY_LIVE` on the live run; the queue case only sets `reentry_pending` (no line). New codes for Task 14's `REASON_TEXT`.
5. **Self-trigger when the causing run has already left `active`**: no pause; a `blocked` / `SELF_TRIGGER` line on that run instead of `paused`.
6. **`RUNS_PER_DAY` detail** `{contact_id, event_id}` (ids only), enrollment id null, version of the workflow's current version.
7. **Run subject**: `settings.subject` (default contact): `contact` → the event's contact; `client` → the client (contact_id null); otherwise the event's own subject when its type equals it; else no run. So an opportunity workflow on `task.completed` starts only for tasks on a deal.
8. **Defensive reads, so one bad event never blocks the queue**: a deleted contact counts as none (and is locked while it exists, so a concurrent delete waits instead of failing the insert's FK); `payload.actor` that is not a uuid or no longer a user → `started_by` null (FK); a non-numeric `job_id` → null; `payload.vars` that is not an object → `{}`; a trigger filter that raises `22023` (a field deleted since) passes nobody; `on conflict … do nothing` on the live-run index handles a concurrent start.
9. **`p_limit` null or < 1 → `22023`** in the three tick functions (`limit null` would take the whole queue).
10. **A processed event with no `match`** keeps `{"match": {}}` (coalesce).
11. **Indexes and test-file edits** beyond the brief's file list (above).

## Concerns for later tasks

1. **Carry 3's "(and the client not paused)"** conflicts with the brief, the plan (Task 5 column comment, O16) and Task 9's test; built per the brief (paused clients' events start runs; the claim waits). If the carry is meant, the change is one predicate in `engine_match_events` and the brief's test 58 flips. Needs a ruling.
2. **GHL sync writes outside `import_contacts`**: `src/lib/sync/store.ts` inserts deals (`insertOpportunity`) and tasks and updates contacts (`updateContact`, which can fill tags) directly, so a GHL import emits `opportunity.stage_entered` for every imported deal and `contact.tag_added` for re-imported tags; workflows that are on would start. Contacts created by the import start nothing (as the brief asks). The fix belongs to the sync (an RPC that sets `engine.bulk` for those writes); not in this task's files.
3. **`engine.bulk` lasts to the end of the transaction** that called `import_contacts`. Every API path calls it alone per request (CSV action, GHL worker), but a future SQL caller that imports and then writes in the same transaction emits nothing for those writes.
4. **Task 7/9: a resume while the run is leased.** The matcher can set `wait.fired` / `wait.stop` on a run the executor holds; Task 7's advance writes `wait` (default `{}`) and would drop it. Task 7 should keep a `fired`/`stop` it did not write (merge, or compare) so a reply arriving mid-step is not lost.
5. **Task 13: schedule fires move `workflows.updated_at`** (`next_fire_at` update, `set_updated_at`), like Task 4's switch (Task 4 concern 2). A draft auto-save or publish racing a fire gets a false "someone else changed this workflow" once per fire.
6. **A contact created with tags** emits `contact.created` only, no `tag_added` (the brief captures tag changes on update). Tag workflows do not start for the starting tags of a new contact; decide in the builder or parity work if that should change.
7. **Two matchers at once** can deadlock in rare cross-contact orders (Postgres aborts one; its batch retries next tick). Task 10 should run one matcher per tick.
8. **Task 14 `REASON_TEXT`** needs `REENTRY_NEVER` and `REENTRY_LIVE` (plus `SELF_TRIGGER`, `RUNS_PER_DAY` already listed). **Task 16** counts `SELF_TRIGGER` pauses; a self-trigger whose causing run had already ended writes only a `blocked` line.
9. **Task 77** should put `actor` and `job_id` in the bulk events' payload (read here) and `not_before` on later batches.
10. **Task 10 (ruling 53)**: `engine_match_events`, `engine_fire_schedules`, `engine_claim` are the cross-client claim functions; `engine_event_add` and `engine_contact_matches` take a client id and are called after a route's lookup.

## Fix round 1

Commit: `2144db4 fix(db): imports never start automations, schedule fires keep updated_at, one claimer, per-row guards` (staged by path; not pushed). `72755e7` and its migration are untouched. Rulings EN34 (carry 3's paused check withdrawn, so concern 1 above is settled with no change), EN35 and EN36 applied.

### Changes

| Item | Where | Change |
|---|---|---|
| I1 (EN35) | `supabase/migrations/20261010201552_engine_events_fixes.sql:22-70`; `src/lib/sync/store.ts:161-184` | Three service-role functions, each starting with `perform set_config('engine.bulk', 'on', true)` like `import_contacts`: `sync_import_opportunity(p_client_id, p_row jsonb) returns bigint` (pipeline_id, stage_id, contact_id, name, value_cents (default 0), status (default open), closed_at), `sync_import_task(p_client_id, p_row) returns bigint` (contact_id, title, due_at, done_at), `sync_update_contact(p_client_id, p_contact_id, p_changes jsonb)` (first_name, last_name, email, phone, source, tags, custom; only the keys given change, through `jsonb_populate_record(c, p_changes)`; other keys ignored). Security invoker (the service role already writes these tables; only `engine.bulk` is added), `search_path = ''`, revoked from public, anon and authenticated, granted to service_role. The sync store's `insertOpportunity`, `insertTask` and `updateContact` call them through `scopedDb.rpc` (scopedDb sets p_client_id); error mapping unchanged (CR020 and CR021 stay RecordErrors). |
| I2 (EN36) | migration `:75-78` | `set_updated_at` on `workflows` re-created with `when ((to_jsonb(old) - '{next_fire_at,updated_at}'::text[]) is distinct from (to_jsonb(new) - '{next_fire_at,updated_at}'::text[]))`. A fire (and the schedule tick setting next_fire_at to null, m4) keeps updated_at; a switch, a publish or a draft save still moves it. |
| m1, m2 | migration `:116` (match), `:361` (claim) | `if not pg_try_advisory_xact_lock(hashtext('engine_match' / 'engine_claim')) then return; end if;` after the p_limit check. Chosen over "pick one per contact, then lock by id" because it is one line each with no waiting: a second tick at the same moment returns nothing and the next tick goes on. It closes both races: two claimers each leasing a different run of one contact (neither sees the other's uncommitted lease), and two matchers deadlocking over two contacts' runs. The claim is a short transaction (the executor works after it), so running one at a time costs nothing measurable. The schedule tick keeps SKIP LOCKED per workflow (it has no cross-row lock pattern). |
| m3 | migration `:172-189` | The start step first runs `perform 1 from workflows … order by id for key share` (same filter), then reads the workflows joined to their current version (still `for key share of wf`, which no longer waits for rows already locked). A publish the match waited for is seen (probe below). |
| m4 | migration `:83`, `:125-295` (events), `:322-345` (schedules) | New column `private.automation_events.error_code text`. Each event runs in its own `begin … exception` block. On any error except a transient one, the event's work is undone, it is marked processed with `error_code = sqlstate` and its payload cut to `match`, and `raise warning 'engine_match_events: event % of client % set aside (%)'` logs ids and the code only. A transient error (SQLSTATE class 40, 53, 57 or 58, or 55P03) is re-raised, so the batch rolls back and the next tick retries. Run ids are collected per event and returned only after that event's block succeeded (`return query select unnest(v_started)`). Each schedule row works the same way: on error, `next_fire_at = null` (a publish or switch-on sets it again) and `raise warning 'engine_fire_schedules: workflow % of client % stopped firing (%)'`. ponytail line at `:89`: there is one subtransaction per event, so the tick should pass `p_limit` ≤ 50 (more than 64 writing subtransactions in one transaction overflow PostgreSQL's per-session cache). |
| m6 | migration `:135-140`, `:213` | Per event, an `opportunity`, `invoice` or `appointment` subject must exist in the event's client (`execute format('select exists (… public.%I x where x.client_id = $1 and x.id = $2)', table)`). A table not made yet (invoices, appointments) counts as no. A workflow of that subject type starts only when the check passes. Contacts were already checked (the locked lookup); client subjects use the event's client. |
| m7 | migration `:240-246`, `:267-271` | A re-entry refusal (`REENTRY_LIVE`, and `REENTRY_NEVER` too, since it makes the same noise) is written only when that run has no `blocked` line with that reason yet. |
| m9 | migration `:322-332` | The schedule tick uses `private.workflow_next_fire(definition, client_id, now())`. The clients join and the trigger lookup are gone; the run's trigger id is read inline. |

`src/lib/database.types.ts`: regenerated (additive: the three sync functions). `tests/integration/db.ts:105-109`: `Fixture.automationEvents(client)` counts as superuser, because the queue is in schema private.

### Tests

- `supabase/tests/engine_events.test.sql`: plan 66 → 80 (14 new). The m7 check is the existing `and the live run's history says why`, now run after two refused events for the same live run (`:248-250`). New:
  - One bad event (a `trigger_id` the runs table refuses) does not stop the batch: it is marked processed with `23514`, and the next event starts its run.
  - An event naming another client's deal starts nothing.
  - A schedule fire keeps `updated_at` (back-dated to 2000-01-01); switching off still moves it, and so does publishing.
  - A schedule whose client zone cannot be read (client Z set to `Mars/Base` with the zone check off) does not stop the others; it starts nothing and gets `next_fire_at` null.
  - A GHL import's deal, task and contact change emit no events. `engine.bulk` is reset to off before each call, so each function must turn it on itself. The functions write what they are given.
  - A sensitive number in an imported task title is still CR020.
  - The three sync functions are service-role only, with an empty search_path.
  - This transaction holds both the claim and the match advisory keys.
- `tests/integration/worker.test.ts:100-124`: a full GHL import (a contact with a tag, a pipeline, a deal, a done task), then a second import in which GHL has a new tag on the contact (`updateContact` adds it). Both jobs are done, the tags are `["vip","hot"]`, and `private.automation_events` holds 0 rows for the client. Red before the fix: `expected 2 to be +0` (the deal's stage_entered and the tag_added).
- `tests/unit/sync/store-import.test.ts`: the store calls `rpc.sync_update_contact`, `rpc.sync_import_opportunity` and `rpc.sync_import_task` with the client's id; their CR020 and CR021 refusals stay RecordErrors, and other errors stay plain errors.
- Red first: with the new pgTAP tests and no fix migration, test 33 failed (`have: {REENTRY_LIVE,REENTRY_LIVE}`), then the file stopped at `:310` (`enrollments_trigger_id_check`: the bad event killed the batch).
- One of my tests was wrong at first. It joined `engine_fire_schedules(10)` to `enrollments` in one statement, whose snapshot cannot see the runs the function inserts. It now counts the returned ids and reads the runs in the next statement.

### Mutations (each applied in this worktree's DB, the file run, the body restored; fresh reset before the gate)

| Mutant | Caught by |
|---|---|
| `sync_import_opportunity` without `engine.bulk` | 70 |
| `sync_update_contact` without `engine.bulk` | 70 (it first survived while the three calls shared one `engine.bulk`; the test now resets it between calls) |
| per-event handler re-raises everything | file stops at the bad event (44 of 80 ran) |
| schedule handler re-raises everything | file stops at the bad zone (57 of 80 ran) |
| subject not checked against the client | 45, 48 |
| `REENTRY_LIVE` written for every event | 33 |
| no match lock / no claim lock | 80 / 80 |
| `set_updated_at` on workflows without the `when` | 55 (and the file stops when the back-dated publish gets WF001) |

`sync_import_task` without `engine.bulk` is not caught: inserting a task emits nothing today (only completing one does). The function is there so that any future capture on task inserts stays quiet for imports.

### Two-session probes (probe agency `probe-t6b`, deleted afterwards, then a fresh reset)

| Probe | Body | Result |
|---|---|---|
| a claim while another session holds the claim key for 3 s (one due run) | fixed | `claimed 0` during the hold, `claimed 1` after it |
| a publish (FOR UPDATE, version 2, `current_version_id` moved) holds for 3 s; an event is matched 1 s later | fixed | the match waited for the publish: `started 1`, `runs on version: 2` |
| same | `72755e7` body | the match also waited, then `started 0`, `runs on version: none` (the start was dropped) |

### Commands and outputs (in the worktree, after the final reset)

| Command | Output |
|---|---|
| `npx supabase db reset && npm run seed:packs` | OK, 13 packs |
| `npm run test:db` | 36 files, 2466 tests, PASS (2452 + 14) |
| `npm run gen:types` | additive: 3 functions |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm test` | 121 files, 3171 passed |
| `npm run test:int` | 9 files, 59 passed (58 + 1) |
| e2e | `npx playwright test` crm-flow, sync-settings, csv-import, clients-contacts, pipelines-tasks (the GHL sync, imports, contacts, deals and tasks): 22 passed |
| `npm run demo:seed` | run after the reset: 5 demo clients reseeded |

### Concerns

1. **Subtransactions per event** (m4): Task 10 should call `engine_match_events` with `p_limit` ≤ 50 (and the schedule tick likewise), so one tick never holds more than 64 writing subtransactions.
2. **`workflows.alerted_on`** (the daily failing alert in Tasks 16 and 21) still moves `updated_at` under the EN36 trigger. If the alert writes it daily, a draft open in the builder gets a false "someone else changed this workflow" once a day. Adding `alerted_on` to the excluded keys is a one-word change when that task lands.
3. **Set-aside events** (`error_code` not null) are kept, but nothing shows them yet. Task 10's maintenance or Task 16's HQ flag may want to count them per client.
4. Concerns 1 (carry 3) and 2 (GHL sync) of the first report are settled (EN34, EN35); concerns 3–10 stand.
