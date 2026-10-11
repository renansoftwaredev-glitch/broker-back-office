# Merge main (1ff91ae) into feat/automation-engine

Merge commit: 120e079 (parents 37807df engine, 1ff91ae main). Worktree: C:\Users\Renan\Desktop\AI CRM Platform Automations. Not pushed.

## Conflicts and resolutions

- scripts/seed-demo.ts: kept both. Main's imports (link token, localDate, vault crypto, demo-data's DEMO_SOURCE, demoKek, placeholderPdf,
  sealPlaceholder) plus the engine side's `parseAppUrl, portOf` from ./shared; in main() both `appUrl` (engine, login note) and `kek`
  (main, vault key) are read before anything is written.
- src/lib/database.types.ts: not hand-merged. `npx supabase db reset` (engine stack, 553xx), then `npm run gen:types`. Diff against the
  engine side adds only main's objects (client_fee_defaults, client_fee_default_set, deal_mark_funded's p_fee_bp, vault_access_page).
- supabase/tests/access.test.sql: engine fixtures (workflows, versions, enrollments, step_runs, enrollment_events, client_closed_days,
  messages, connections, messaging_settings) plus main's client_fee_defaults row; main's admin_only list kept. plan(36) unchanged (both
  sides' checks are table-driven, no new assertions).
- supabase/tests/rls.test.sql: both fixture blocks; verb case = engine's lists plus client_fee_defaults in the SELECT-only branch.
  plan(77) unchanged.
- supabase/tests/schema.test.sql: grant matrix = engine's lists plus client_fee_defaults in the authenticated-read-only branch;
  description text names both. plan(32) unchanged.
- dca4a38 files (supabase/config.toml, tests/unit/scripts/demo-safety.test.ts): main did not touch them; engine ports (553xx, 3100) stand.

## Fixes the merge needed (in the merge commit)

1. supabase/tests/send_gate.test.sql: `status_only_for_pack` switched one scratch client through funding, credit-repair, hvac and
   law-firm. Main's pack_key freeze (CR035) refuses leaving the funding pack, so the file stopped at 38/118. The helper now makes one
   scratch client per pack. Test-only; the freeze is correct.
2. tests/unit/sync/store-import.test.ts: main's new CR024 case failed `opportunities.insert`, but the engine routes deal imports
   through `rpc.sync_import_opportunity` (engine.bulk). Fake key moved to the RPC. Checked: funding_won_guard still fires inside
   sync_import_opportunity (security invoker, plain insert) and the error code passes through unchanged, so the RecordError mapping holds.

## Gates (after the fixes)

- typecheck: clean
- lint: clean
- npm test: 122 files, 3207/3207 passed
- test:int: 9 files, 61/61 passed
- test:db: 38 files, 2647 tests, PASS
- test:e2e (app on 3100): 177/177 passed (10.2 min)
- db reset applied every migration in timestamp order; demo:seed ran clean (6 clients, 158 contacts, 159 deals, funding demo incl.
  1 funded deal).

## Cross-branch findings (reported, not changed)

1. Demo seed leaves engine events behind. After demo:seed: 289 unprocessed rows in private.automation_events (124 contact.created,
   162 opportunity.stage_entered, 3 task.completed), 0 workflows, 0 enrollments. The seed writes through PostgREST, so engine.bulk
   (transaction-local) cannot be set from it. No automation starts today (no workflows, no matcher caller yet). But
   engine_match_events matches an event against workflows enabled at match time, not when the event happened: a demo workflow
   published and enabled before the backlog is drained would start runs for seed-time events. Same for any backlog (matcher downtime).
   Options: compare event time with the workflow's enable/publish time in the matcher, or have the seed clear the demo's events, or
   seed through an RPC that sets engine.bulk. Needs a ruling.
2. Migration order vs staging. Engine migrations 20261010165720, 171531, 173449 and 175504 sort before main's 20261010171544 and
   180450 (funding_polish, _fixes). If main's funding migrations reach staging before the engine merges, `supabase db push` will see
   older unapplied migrations and need `--include-all` (or the engine migrations re-stamped). Local reset in timestamp order is clean.
3. Benign: the e2e dev server logs one "destination stream errored while writing data" at start; no test failed.
