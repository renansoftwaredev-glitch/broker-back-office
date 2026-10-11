# Task 3 report: engine tables, closed days and the guards

Status: DONE_WITH_CONCERNS
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE fd3a775.
Commit: `bb22a62 feat(db): workflows, versions, runs, step runs, partitioned run history, closed days` (7 files; staged by path; tree clean afterwards; not pushed).
Read first: task-3-brief.md, task-3-carries.md, dispatch-common.md, preflight.md (T3 rows, EF10, EF11, EF22, EF28), task-1-report.md, task-2-report.md, progress.md, the plan's Global Constraints, amendment index and Tasks 3, 4, 14, 78 (consumers), the supabase-postgres-best-practices guidance.

## Built

- `supabase/migrations/20261010165720_engine_tables.sql` (made with `npx supabase migration new engine_tables`; EN13 re-stamps it before merge, nothing depends on the stamp):
  - `public.workflows`, `public.workflow_versions`, `public.enrollments`, `public.step_runs`, `public.client_closed_days`: every column, check, unique and index of the brief, verbatim. Client conventions: `client_id` cascade, `unique (client_id, id)`, `created_at`/`updated_at` + `set_updated_at`, composite child FKs.
  - `public.enrollment_events` partitioned by range (`created_at`), PK `(id, created_at)`, `kind` and `detail` checks verbatim, index `(client_id, enrollment_id, created_at)` and `(actor_user_id)`.
  - `private.ensure_event_partitions(p_months_ahead int default 2) returns void`: default partition plus one partition per UTC month (this month through +N), named `private.enrollment_events_YYYY_MM`. A new month takes its rows out of the default partition (lock default, create like, move, attach), because a plain `partition of` fails when the default already holds that month's rows (proved by mutation, below). Null or negative N raises `22023`. Invoker, `search_path = ''`, execute revoked from public, anon, authenticated, service_role. The migration calls it (today: `2026_10`, `2026_11`, `2026_12`, `default`).
  - `private.automation_events` with the brief's columns, `unique (client_id, source, external_id)`, partial index `(id) where processed_at is null`; all privileges revoked from API roles.
  - New columns: `contacts.timezone` (1–64), `clients.booking_url` / `review_url` (`^https://`), `tasks.engine_key` with `unique (client_id, engine_key)`.
  - `client_closed_days` carries the `audit_settings` trigger (`settings.client_closed_days.*`).
  - CR020 guard (carry 4): `reject_sensitive_draft` on `workflows.draft` and `reject_sensitive_definition` on `workflow_versions.definition` (F's `private.reject_sensitive`, named per column as the lenders migration does, so `sensitive_guard.test.sql`'s list of `reject_sensitive` tables is unchanged).
  - Grants and policies exactly as the brief: workflows select + column grants `insert (client_id, key, name, draft, folder)`, `update (name, draft, folder)`, policies select/insert/update on `accessible_client_ids()`, no delete; versions, runs, step runs select for members, full for service_role; enrollment_events select for members, `select, insert` for service_role only; closed days full grants, select on `accessible_client_ids()`, insert/update/delete on `admin_client_ids()`.
  - Foreign-key indexes (EF28): `workflows (created_by)`, `workflow_versions (client_id, workflow_id)`, `enrollments (client_id, version_id)`, `enrollments (started_by)`, `enrollments (client_id, workflow_id, status)` and `(client_id, contact_id)` cover their FKs, `step_runs (client_id, enrollment_id)`, `enrollment_events (actor_user_id)` on the parent. The FK-coverage guard passes.
- `supabase/tests/engine_tables.test.sql` (new, 37 tests): the brief's 25 plus 12 (listed under TDD).
- `supabase/tests/schema.test.sql`: RLS, created/updated and grant-matrix guards read `relkind in ('r', 'p')`; `enrollment_events` joins the `authorizations` branch; `workflows`, `workflow_versions`, `enrollments`, `step_runs` join the read-only branch; description string updated. Plan count unchanged (32).
- `supabase/tests/rls.test.sql`: select-policy and verb guards read `relkind in ('r', 'p')`; `workflows` → `INSERT,SELECT,UPDATE`, the other four → `SELECT`; one fixture row per client in each new public table. Plan count unchanged (77).
- `supabase/tests/access.test.sql`: the same fixtures for A, B and C. Plan count unchanged (36). `admin_only()` unchanged: staff read every new table.
- `src/lib/database.types.ts`: regenerated (additive only: the six tables, three columns).
- `tests/unit/sync/fake-store.ts` (not in the brief's list): `timezone: null` on the contact builder and `engine_key: null` on the task builder. Typecheck fails without it (the generated row types gained the columns).

## TDD evidence

- Step 3 (tests and guards first, no migration): `npx supabase db reset && npm run test:db` → FAIL, 3 files: `access.test.sql:109`, `engine_tables.test.sql:40`, `rls.test.sql:120`, each `ERROR: relation "workflows" does not exist`.
- First run with the migration: 2 failures, both fixed: (1) `engine_tables` test 20, `permission denied for table fx` as service_role (the test granted `fx` to authenticated only; now also to service_role); (2) `sensitive_guard.test.sql` test 32 pins the tables whose trigger is named exactly `reject_sensitive`; renamed my triggers `reject_sensitive_draft` / `_definition` (the lenders precedent) instead of editing that test.
- Then all 33 files pass.
- Guard probes (psql, rolled back): with update granted to service_role on `enrollment_events`, RLS disabled, `set_updated_at` dropped and the select policy dropped, the new guards each count 1; the old `relkind = 'r'` RLS guard counts 0 (it would have missed the partitioned table). Partitions carry no ACL, 8 cloned FKs and 4 cloned `set_updated_at` triggers.
- Mutations (applied in the DB, then a fresh reset): `ensure_event_partitions` as a plain `create ... partition of` → the file dies at the move test with "updated partition constraint for default partition would be violated by some row"; dropping `reject_sensitive_draft` → test 5 (CR020) fails.

Tests added beyond the brief's 25: a member adds a template by `key` (EF22); a bad key is `23514`; a draft holding an SSN is `CR020`; the engine role appends history; the engine role cannot edit history; an event waiting in the default partition moves into its month's partition when that month is made; partitions grant nothing to API roles; a malformed `trigger_id` is `23514`; a subject type outside `SUBJECT_TYPES` is `23514`; a blank contact time zone is `23514`; deleting a workflow deletes its versions, runs and step runs; its run history stays.

## Counts (each run once, in this worktree, after the final reset)

| Check | Result |
|---|---|
| `npx supabase db reset && npm run seed:packs` | OK, 13 packs seeded |
| `npm run test:db` | 33 files, 2168 tests, PASS (2131 + 37) |
| `npm run gen:types` | regenerated, additive diff |
| `npm run typecheck` | clean (after the fake-store change) |
| `npm run lint` | clean |
| `npm test` (unit) | 121 files, 3168 passed (3167 + 1: the pgTAP guard's case for the new file) |
| `npm run test:int` | 9 files, 58 passed |
| `npm run demo:seed` | run after the reset: 5 demo clients reseeded |
| e2e | not run: no page, route, layout, action or shared helper changed; the only `src/` change is generated types (compile-time only) |

## Carries

| Carry | Result |
|---|---|
| 1 Shapes / TS mirrors | `enrollments.subject_type` = `SUBJECT_TYPES` (`registry.ts:12`), comment names it. Added `enrollments.trigger_id` check `^t_[a-z0-9]{6,16}$` = `triggerId` (`definition.ts:47`), comment names it. `workflows.key` comment says Task 17's template keys must match `^[a-z][a-z0-9_]{0,39}$` (pack schema keys today are `^[a-z0-9_]+$`, looser). No column here holds a content class, stage kind or LIMITS value. Node ids are not checked (event rows may carry other ids; left to the writers). |
| 2 EN18 | The wake-up time of a waiting run is `enrollments.next_run_at` (`timestamptz`, any minute). Task 9 should set it to `now() + timeout_minutes` (else `max_days`) and may keep the deadline in `wait` (e.g. `{"event": ..., "timeout_at": ...}`, as Task 32 does). No day-only column exists. |
| 3 EN10 | No table here holds payment or invoice amounts (`enrollments` holds an `invoice` subject id only). Task 24 owns `invoices`/`payments` and `private.payment_reader_ids()`. |
| 4 CR020 / EN14 | Member-typed step texts are guarded: `workflows.draft` and `workflow_versions.definition` refuse an SSN or card number with CR020 (`CODE_MESSAGES.CR020` exists). Effects that write tasks, notes or custom values are already guarded by F's triggers (EF6 makes them permanent step failures). EN14 redaction of stored message bodies lands in Task 5 (the `messages` trigger, EF9); this task stores no message body. Not guarded here, by design: `enrollments.vars`, `enrollment_events.detail`, `private.automation_events.payload` (engine-written; a raising trigger there would fail a run start or drop an inbound event, against "never roll back an inbound event"). See concerns 4. |
| 5 DB rules | Migration via `migration new`; explicit grants and revokes; the one function is postgres-only (revoked from all API roles); fixtures and verb/grant cases added; FK indexes; `set_updated_at` on all six public tables; `engine_tables` back-dates client A one day (the closed-day audit assertion passes). |
| 6 Closed days | Per client; select on `accessible_client_ids()`, writes on `admin_client_ids()`; the access fixture shows staff on A see none of B's, unassigned staff and outsiders none. Task 5's gate reads them as a definer. |
| 7 EN13 | Nothing references the stamp. |

## Deviations and choices where the brief was silent

1. `enrollments.workflow_id` has FK `(client_id, workflow_id) → workflows on delete cascade` (the brief lists the column without the FK; Task 78's purge says "versions, runs and step runs cascade"). Its index is the brief's `(client_id, workflow_id, status)`. `version_id` FK has no action; a workflow delete cascades both in one statement (tested).
2. `enrollments.workflow_id` is `not null`; `version_id` is nullable, for Task 14's `workflow_test_log` on a draft that was never published.
3. `enrollment_events` has no `unique (client_id, id)`: a partitioned table's unique keys must include `created_at`, and nothing references it.
4. `private.automation_events` has no `updated_at` (the brief lists `created_at` only; private tables are outside the catalog guards).
5. `published_by` has no FK (brief: `published_by uuid`).
6. `ensure_event_partitions` moves rows out of the default partition (see Built); the brief only says "creates".
7. CR020 triggers on `draft` and `definition` (carry 4); named per column so F's pinned list stays as is.
8. `trigger_id` check (carry 1).
9. `tests/unit/sync/fake-store.ts` edited (two `null` fields) for typecheck.
10. Commit trailer `Co-Authored-By: Claude Opus 5.5` as dispatch-common.md requires.

## Concerns for later tasks

1. **Client audit rows now carry two URLs.** `private.audit_settings` on `clients` writes the whole row minus address/phone/email, so a change to `booking_url` or `review_url` puts the URL in `audit_log`. The Global Constraints say audit rows never hold URLs. These are public business links, not secrets, but the rule is literal. If it should hold, the task that saves them (Task 15 settings or Task 21) re-creates `audit_settings` from the newest body (`20261009085602_team_audit_gaps.sql`) and drops the two keys. Needs a ruling.
2. **Members can set `tasks.engine_key`.** `tasks` keeps table-level grants, so a member can insert a task whose key the engine later wants (e.g. `approval:<run>:<visit>`); the engine's `on conflict do nothing` then makes nothing. Only that client's own members can do it. A fix is a trigger or column grants on `tasks` (wider change); flagging only.
3. **No size cap on `workflows.draft` / `workflow_versions.definition`.** Members write `draft` directly through the column grant; Task 1's report routed the size limit to "the column (Task 3)", but neither the brief nor the carries give a value. The largest valid definition is about 100 steps x 10,000-character bodies (about 1 MB ASCII, up to about 4 MB in multi-byte text). Suggest `check (octet_length(draft::text) <= 4194304)` [A] in Task 4 or 13 if wanted.
4. **CR020 on engine-written JSON.** `enrollments.vars` (event values, AI drafts, `pay_link`), `enrollment_events.detail` and `private.automation_events.payload` are not guarded. `vars` and `detail` are readable by members. Tasks 6 (event vars copied into a run), 11 (inbound payloads; EF19 covers contact fields only) and 33 (AI drafts) should strip or mask sensitive values before writing them, or the writer should catch CR020. Task 10 trims payloads to their match keys after 7 days.
5. **Partition upkeep.** The migration made partitions through 2026-12. Task 10's nightly `engine_maintenance` must call `ensure_event_partitions(2)`; without it, events from 2027-01 land in the default partition (still readable, and moved into their month when it is made). Task 10's "drop partitions older than 13 months" should match names `enrollment_events_YYYY_MM` only, never `_default`.
6. **Workflow updates after delete.** The update policy does not exclude `deleted_at is not null`, so a member can still edit a deleted workflow's draft through the API until it is purged. Task 78 may want `and deleted_at is null` in `workflows_update` (a policy change in its own migration).
7. No index on `workflows.next_fire_at`; Task 6's schedule claim may want `(next_fire_at) where enabled and next_fire_at is not null`.
8. Engine-written `enrollments.node_id`, `step_runs.node_id` and `enrollment_events.node_id` are unchecked text; the executor writes the definition's ids.

## Fix round 1

Commit: `639d28d fix(db): engine keys only by the engine, workflow size cap, test-run check` (3 files; staged by path; tree clean; not pushed). Rulings EN25 and EN26 applied; EN24 settles concern 1 above (no change). `bb22a62` is untouched.

### Changes

| Item | Where | Change |
|---|---|---|
| I1 (EN25) | `supabase/migrations/20261010171531_engine_tables_guards.sql:12-24` | `private.tasks_engine_key_guard()`: plpgsql, **security invoker**, `search_path = ''`, reads no table; raises `42501` "Only the automation engine sets a task's engine key" when `current_user = 'authenticated'` and `new.engine_key is distinct from old.engine_key` (on insert `old` is null, so that one test covers an insert that sets a key and an update that changes one). Execute revoked from public, anon, authenticated. Trigger `engine_key_guard before insert or update of engine_key on public.tasks`. Members marking a task done never name `engine_key`, so the trigger does not fire for them. Service role and postgres-owned definers pass (their `current_user` is not `authenticated`). |
| I2 (EN26) | same file `:29-34`; `src/lib/automation/definition.ts:11-14` | `workflows_draft_check` and `workflow_versions_definition_check`: `octet_length(<col>::text) <= 524288 and jsonb_typeof(<col>) = 'object'`, comment naming 512 × 1024 and `DEFINITION_MAX_BYTES`. `export const DEFINITION_MAX_BYTES = 512 * 1024` beside `LIMITS`, with a comment: the database measures `jsonb::text`, which has a space after every `:` and `,`, so it is longer than `JSON.stringify` (Task 13 must leave that room). |
| m1 | `supabase/tests/engine_tables.test.sql:147-148` | `ensure_event_partitions()` runs as superuser before the next-month insert, so the test holds however long after a reset it runs. |
| m2 | migration `:38` | `enrollments_version_check check (test or version_id is not null)`. |

### Tests (9 new; engine_tables now 46)

`engine_tables.test.sql`: fixture engine task `zone:9` on A and a postgres-owned `pg_temp.engine_task` definer (`:46-50`). As S: a draft one byte over 512 KB is `23514`; exactly 512 KB (524,279 x's in `{"n": "..."}`) is saved; a draft `[]` is `23514` (`:81-85`); a member inserting a task with a key is `42501`; a member changing an engine task's key is `42501`; a member marks the engine task done (`isnt_empty ... returning id`); the definer the member calls sets a key (`:86-91`). As service_role: a task with a key is made. Superuser: a live run without a version is `23514` (`:170-171`). rls/schema/access tests are unchanged (no table, grant or policy changed).

### Evidence

- Tests first: with the new tests and no migration, 6 of 46 failed (11, 13, 14, 15, 16, 37; 16 only because 15 had renamed the key without a guard). 12 (exactly 512 KB) and the two "engine may" cases passed, as they should.
- First migration attempt failed to parse: PL/pgSQL's `IF` ends its condition at the first `THEN`, so a `case tg_op when ... then` inside the condition broke it. Replaced by the single `is distinct from` test.
- Mutations (applied in the DB, then a fresh reset): guard made `security definer` → 14 and 15 fail (members get through: the definer's `current_user` is postgres); `workflows_draft_check` dropped → 11 and 13 fail; `enrollments_version_check` dropped → 37 fails.

### Commands and outputs (in the worktree, after a final reset)

| Command | Output |
|---|---|
| `npx supabase db reset && npm run seed:packs` | OK, 13 packs |
| `npm run test:db` | 33 files, 2177 tests, PASS (2168 + 9) |
| `npm run gen:types` | no change |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm test` | 121 files, 3168 passed |
| `npm run test:int` | 9 files, 58 passed |
| `npm run demo:seed` | OK, 5 demo clients |

### Notes

- Concerns 2 and 3 of the first report are resolved; concern 1 by EN24. Concerns 4–8 stand.
- `DEFINITION_MAX_BYTES` has no unit test of its own (a constant); Task 13 is where a check reads it.
