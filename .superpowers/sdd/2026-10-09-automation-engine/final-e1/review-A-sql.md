# Final E1 review: A, the database (migrations)

Base main 20282ad, head 5a7c3b6, frozen copy `/home/user/review-e1`. I read `A-sql-migrations.diff` by file, in passes (49 files, 11,502 lines). I read the 22 migrations covered by the re-stamp and every migration that touches a table main already has in full. The large executor files (205103, 212449, 213747, 224111, the middle of 194535) I checked through the final body of each function they hold, using the version-chain diff and the live comparison under "Checked". I consulted `A-sql-tests.diff` only as needed.

**Release:** Ready. I found no Critical or Important issue. Every re-created function's live body is its newest migration body and keeps every earlier change. Every new table and function is closed as the rules require. The 22-migration re-stamp changes no live body, as long as the re-stamped files stay in the window given below. The hosted database still needs the setup steps listed below.

## Critical

None.

## Important

None.

## Minor

1. **The re-stamp bound in the ledger is too loose.** `progress.md:465` says the re-stamped files must sort before `20261012012223`. They must also sort before `20261011052718`, the first engine migration after main's newest. The 27 later engine migrations alter or replace objects the 22 create: `052947` alters `webhook_endpoints`, `052718` drops `enrollment_events_actor_user_id_idx`, and so on. A stamp of "now" or any stamp after `052718` makes `db reset` fail. The failure is loud, so the gate would catch it, but the checklist should give the exact window.
   - **Fix:** re-stamp the 22 files to `20261011050731`…`20261011052717`, keeping their order (for example `…050731` to `…050752`), with `git mv` only and no content change. Then run `db reset` and the gate. Two tests read these stamps, and neither breaks: `tests/unit/automation/describe.test.ts:49` scans every file `>= 20261010165720`, and `import_contacts_bulk.test.sql:18` names one only in a comment.
2. **A carry was not applied.** The carry at `progress.md:253` asks the next re-create of `private.enrollments_act` to refuse Retry and Skip on `LOOP_NODE_VISITS` runs in SQL. Task 78 re-created it at `supabase/migrations/20261011175741_workflow_trash.sql:110-150` without that predicate. The only filter is still the action-side one at `src/lib/actions/workflows.ts:471`, so an owner calling `enrollment_retry` directly can retry a loop-paused run. The run re-pauses at the 500-visit guard, so no harm follows, and the Task 14 review ruled the SQL refusal "not required".
   - **Fix:** apply the carry at the next re-create of `enrollments_act`, or close it in the ledger.
3. **Unneeded service-role grant.** `webhook_endpoint_create` and `webhook_endpoint_rotate` are granted to `service_role` as well as `authenticated` (`20261011005114_webhook_endpoints.sql:158`, `20261011052947_connections_settings.sql:66`, rotate still carries it). Both start with `require_client_admin`, so a service-role call (no `auth.uid()`, no aal) always fails with 42501, and no caller uses that path: `connections.ts:104,133` and `seed-demo.ts:701` all use a user's session. The rule is to grant only what a function needs.
   - **Fix:** in the next migration that touches these functions, revoke them from `service_role`.
4. **`docs/go-live.md` §3 (`:90-100`) checks only two of the four engine cron jobs.** It checks `engine-tick` and `engine-maintenance`. It does not check `workflow-purge` (`20261011175741:218`, daily 03:27 UTC) or `stale-deal-sweep` (`20261011191726:117`, hourly at :35). If either fails on the hosted database, nothing shows it: trashed workflows are never purged, and "Deal has not moved" never fires.
   - **Fix:** add both to §3 (see Hosted setup).
5. **Events pile up until `engine_url` is set.** Contact, deal and task writes now queue rows in `private.automation_events`. Nightly maintenance deletes only processed events; unprocessed ones keep only their match keys, and are never deleted (`20261011191726_stale_deals.sql:144-151`). So until `engine_url` is set on staging, the queue grows. It is harmless when the engine starts: under EN39, older events start nothing. Imports and the GHL sync emit nothing because of `engine.bulk`.
   - **Fix:** set `engine_url` right after the deploy (Hosted setup, step 3).
6. **`public.hq_engine_problems()` checks aal2 in a filter, not a first statement.** This member-callable definer has no guard statement; its final `where x.client_id = any (array(select private.accessible_client_ids()))` filter does the work, and `accessible_client_ids` checks aal2 (verified live). The result is equivalent: without access or MFA it returns nothing. Noted only because it departs from the "first statement checks" pattern.
   - **Fix:** none needed.

## Hosted setup Renan must do

These are the steps for the staging database, which already holds main's data and main's migrations through `20261011050730`.

1. **Re-stamp, then dry-run the push.**
   - Re-stamp exactly as in Minor 1, run `db reset` and the full gate, then run `supabase db push --dry-run`.
   - The dry run must list the 49 engine migrations and nothing from main. All 49 must sort after `20261011050730`, and `20261012012223_merge_main_3_bodies` must be last.
   - Equivalent alternative: `db push --include-all` without the re-stamp gives the same order on staging. No engine migration depends on main's 12 interleaved migrations, and none of main's depends on the engine. But the re-stamp keeps the local history identical to staging's.
2. **Push the migrations before deploying the engine app.** The current main app keeps working on the new schema:
   - `contacts_in_segment` keeps a 2-argument call through its new optional third argument.
   - `agency_hq_summary` only gains a last column.
   - `consents` lose member update and delete, and main's code only inserts them (`src/lib/actions/consents.ts:35`).
   - `opportunities.stage_entered_at` is `not null default now()` and set by a trigger.
   - `tasks.engine_key` is nullable.
   - The reverse order would break: the new app on the old schema.
3. **Vault, after the Vercel deploy.**
   - Run `select vault.create_secret('https://trifecta-crm.vercel.app/api/engine', 'engine_url');`.
   - `worker_secret` already exists from main and must equal Vercel's `WORKER_SECRET`.
   - While `engine_url` is missing, `engine-tick` does nothing and events queue (Minor 5).
4. **Check the cron jobs after the push.** Run `select jobname, schedule, active from cron.job order by jobname;`. Besides main's `sync-worker` and `vault-dispose`, it must show:

   | Job | Schedule | Notes |
   |---|---|---|
   | `engine-tick` | `30 seconds` | `* * * * *` means pg_cron was older than 1.5: go-live §3.1 fix |
   | `engine-maintenance` | `17 3 * * *` | |
   | `workflow-purge` | `27 3 * * *` | |
   | `stale-deal-sweep` | `35 * * * *` | |

   - Every `cron.schedule` call is by name, so a re-run replaces the job instead of doubling it.
   - The day after, `cron.job_run_details` must show `succeeded` for all four.
   - `engine-maintenance` also trims every job's run history, main's included, to 7 days.
5. **Run go-live §4 (the vault-delete check) before release, even if it passed before.**
   - The engine adds two triggers that delete from `vault.secrets` as `postgres`: `private.delete_connection_secret` on `connections` and `private.webhook_endpoint_deleted` on `webhook_endpoints`.
   - A client delete now cascades through both. If hosted `postgres` lacks DELETE on `vault.secrets`, every client delete that has an endpoint or a connection fails.
   - The GHL check proves the same privilege. To be thorough, run a variant in the same `begin … rollback` block: insert a `webhook_endpoints` row (direction `'out'`, an https url), then `vault.create_secret('x', 'conn_hook_' || <its id>)`, then delete the client.
6. **Packs v2.**
   - After the merge, run `npm run seed:packs` from main (go-live §5.2) against staging. It adds the v2 packs that carry the workflow templates (EN64) beside staging's v1.
   - Existing clients get the templates only when their pack is re-applied at v2.
7. **Client time zones.** `clients.timezone` defaults to `'UTC'`. Set each real staging client's zone before switching on workflows: closed days, schedules, day filters (EN70) and the quiet window for contacts with a known zone all read it.
8. **Optional sanity checks after the push.**
   - `select pg_get_functiondef('public.import_contacts(bigint,jsonb,boolean)'::regprocedure) ~ 'engine.bulk' and pg_get_functiondef('public.import_contacts(bigint,jsonb,boolean)'::regprocedure) ~ 'email_key';` returns true.
   - `select to_regprocedure('private.backfill_stage_entered_at()');` returns null.
   - `select count(*) from private.automation_events where processed_at is null;` falls to near 0 within a few ticks of setting `engine_url`.

## Checked

### 1. Functions re-created more than once

- **Inventory.** A parser over every `create function` and `drop function` in all 147 migrations found:
  - **38 engine functions re-created on the branch:** `engine_match_events` ×11; `engine_effect` and `enrollments_act` ×5; `engine_claim`, `engine_maintenance`, `quiet_until` and `hq_engine_problems` ×4; `webhook_delivery` ×4; `engine_begin`, `engine_hold`, `engine_fire_schedules`, `engine_pick_owner`, `engine_start_queued`, `enrollment_job_preview`, `webhook_endpoint_updated`, `workflow_move_runs` and `workflow_set_aside_events` ×3; 21 more ×2.
  - **4 functions shared with main:** `import_contacts`, `apply_pack`, `agency_hq_summary`, `contacts_in_segment`.
- **Chain check.** For each function I diffed every consecutive pair of bodies in stamp order. A script then flagged any line an intermediate version added that is missing from the final body, and any removed line that came back.
  - 17 functions raised flags; I read each by hand. Every one was a later rewrite of the same change, not a loss.
  - Examples of rewrites: `engine_effect`'s owner_rotate lock became found-checks plus 23503; `quiet_until`'s inline zone test became `is_zone_name`; `enrollment_job_preview`'s filtered_out rework; `engine_pick_owner` EN68b became EN68c; `webhook_endpoint_updated`'s `url_host` became `url_domain`.
  - I read in full the last diffs of `engine_match_events` (EN51 `v_kinds`, Task 73 `reentry_trigger_id`, Task 74 wake, EN83 targeting), `enrollments_act` (lease clear, EN78 trash), `stale_deal_sweep` and `workflow_set_aside_events`.
- **Shared with main.** Each engine copy is main's newest body plus additions only:
  - `apply_pack` is 181313 plus the templates and EN63 needs.
  - `agency_hq_summary` is main's PL15 body (021801) plus the problems CTE and trash filters.
  - `contacts_in_segment` is 062856 plus `p_contact_id` and EN70.
  - `import_contacts` (`20261012012223`) is main's 050729 email_key body plus the single `engine.bulk` line. `email_key` is a generated column, so the interim 194535 body is harmless.
- **Live comparison.** For all 100 live engine functions (`backfill_stage_entered_at` is correctly dropped), `pg_proc.prosrc` is byte-identical to the last migration body by file order. No stale overloads remain.
- **Live triggers.** The triggers on `workflows`, `webhook_endpoints`, `connections`, `enrollments`, `tasks`, `contacts`, `consents` and `opportunities` are the last versions. Example: `workflows.set_updated_at` fires only when the draft or name changes.
- **Plans bodies.** The plans functions named in checklist item 3 (`deal_mark_funded`, `submission_*`, `commission_*` and the rest) have no engine copy.

### 2. Security

- **Function attributes (live).** I read `pg_proc` for all 100 engine functions:
  - `search_path=""` is set on every one.
  - No function grants execute to anon or PUBLIC.
  - Service-role functions (`engine_*`, `connection_secret_*`, `webhook_delivery`, `webhook_endpoint_resolve`, `sync_*`) are granted to `service_role` only.
  - Private helpers are owner-only.
- **Member-callable definers.** I read the first statements of all 22. Each resolves the client and then calls `require_client_access` or `require_client_admin`, whose `accessible_client_ids` and `agency_ids_with_role` check aal2 (verified live). The bulk run actions filter by `admin_client_ids` (aal2), and `hq_engine_problems` filters by `accessible_client_ids`.
- **Tables (live).**
  - RLS is on for all 11 new public tables.
  - Every policy uses `= any (array(select private.<helper>()))`.
  - No new table grants anything to anon.
  - Members' writes go only through column grants (`workflows` drafts, `messaging_settings` rules, `webhook_endpoints` edits) or definers.
  - The `webhook_endpoints.url` select was revoked (EN59), and `url_domain` fails closed.
  - Private tables (`automation_events`, `sms_suppressions`, `assignment_rotations`) and the event partitions have no API grants, and the API roles have no usage on schema `private` (checked live).
- **Logs.** The `raise warning` lines carry ids and sqlstate only.
- **Secrets.** Vault names are confined by `connection_secret_name_check`.
- **The send gate.** It runs inside `engine_begin` under the per-contact lock at send time. The `internal` purpose cannot reach a contact.

### 3. Hosted-release safety

- **Re-stamp.** None of the 22 re-stamped migrations references an object created by main's 12 interleaved migrations (grep: only post-main engine files touch `client_plans` and `email_key`). None of main's 12 references an engine object. The only function created on both sides is `import_contacts`, which `012223` settles.
- **Main tables the engine touches.**
  - New columns: `contacts.timezone` and `clients.booking_url`/`review_url` (nullable); `tasks.engine_key` (nullable, unique with NULLs distinct); `opportunities.stage_entered_at` (`not null default now()`, a fast default).
  - The `consents` policies being dropped exist on staging (main 20261007212353).
- **Backfills.**
  - `workflows.enabled_at` runs on a new, empty table.
  - `opportunities.stage_entered_at` (`20261011191726:40-59`) disables only `stage_entered_at` and `set_updated_at`. Every other trigger on `opportunities` is column-specific (`update of custom`, `status, stage_id`, `status, closed_at, contact_id`) or fires on insert or delete, checked live, so the funding guards, `vault_deal_retain` and `engine_stage_changed` do not fire. No events or audits come from the backfill.
- **Unique indexes on existing rows:** only `tasks (client_id, engine_key)`, which is all NULL.
- **Cron:** four `cron.schedule` calls, each by name, and each in one migration only.
- **Extensions and privileges:** no new extensions. `pg_cron`, `pg_net`, pgcrypto and vault are main's. Foreign keys to `auth.users` and the vault and pg_net use follow main's precedent.

### 4. Hosted settings

- The vault secrets, cron and vault-delete steps in Hosted setup come from `call_engine_tick` (`engine_url`, `worker_secret`), the four cron jobs, and the two vault-deleting triggers.
- I compared them with `docs/go-live.md` §3 (`:90-100`) and §4.
