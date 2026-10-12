# E1 release copy — brief (Rulings EN13, EN92, EN93)

Two parts, in order. Part 1 changes `feat/automation-engine` in `/home/user/trifecta-crm`; Part 2 builds `release/engine-e1` in its own worktree with its own local stack. Nothing is pushed (the controller pushes, after Renan approves).

Read first: `cloud-context.md`, `dispatch-common.md`, `progress.md` lines with "MERGE CHECKLIST", "EN13", "EN92", "EN93" (grep them), and `final-e1/review-A-sql.md` ("Re-stamp" and M1).

## Part 0 — go-live doc corrections on feat (from final-e1/fix-wave-rereview.md), one `docs(go-live): …` commit
- `docs/go-live.md:149`: on a database without the engine's migrations the §4 block fails first with `relation "public.connections" does not exist` (not webhook_endpoints) — correct the note.
- The old-pg_cron fix at `:98` and `:286` (and anywhere else it appears): replace "upgrade it under Database, Extensions" with "stop and ask: the project's Postgres needs an upgrade (Settings, Infrastructure)".
- Renan runs the steps on Windows: wherever the doc uses `curl`, add once in §9 that in Windows PowerShell it is typed `curl.exe` (PowerShell 5.1 maps `curl` to Invoke-WebRequest), and use `curl.exe` in the §9 lines.
- §9's database step: say `db push` asks `[Y/n]` before applying (type `Y`).
- §9's deploy step: Vercel may show a merge commit for main rather than "the release commit" — say what Renan should see.

## Part 1 — re-stamp on feat (EN13)
Staging already holds main's migrations through `20261011050730`. Supabase refuses to insert local migrations before the last applied one, so the 22 engine migrations that sort before it get new timestamps right after it, in their original order, before the next engine migration `20261011052718_engine_match_one_contact.sql`. The exact map (old → new; only the timestamp changes, never the content):

```
20261010165720_engine_tables.sql -> 20261011050731_engine_tables.sql
20261010171531_engine_tables_guards.sql -> 20261011050732_engine_tables_guards.sql
20261010173449_workflow_functions.sql -> 20261011050733_workflow_functions.sql
20261010175504_workflow_functions_locks.sql -> 20261011050734_workflow_functions_locks.sql
20261010182040_send_gate.sql -> 20261011050735_send_gate.sql
20261010185448_send_gate_fixes.sql -> 20261011050736_send_gate_fixes.sql
20261010190656_send_gate_nanp.sql -> 20261011050737_send_gate_nanp.sql
20261010191907_send_gate_zone_names.sql -> 20261011050738_send_gate_zone_names.sql
20261010194535_engine_events.sql -> 20261011050739_engine_events.sql
20261010201552_engine_events_fixes.sql -> 20261011050740_engine_events_fixes.sql
20261010205103_engine_steps.sql -> 20261011050741_engine_steps.sql
20261010212449_engine_steps_fixes.sql -> 20261011050742_engine_steps_fixes.sql
20261010213747_engine_steps_lease.sql -> 20261011050743_engine_steps_lease.sql
20261010224111_engine_reentry_vars.sql -> 20261011050744_engine_reentry_vars.sql
20261010235721_engine_cron.sql -> 20261011050745_engine_cron.sql
20261011002348_engine_cron_fixes.sql -> 20261011050746_engine_cron_fixes.sql
20261011005114_webhook_endpoints.sql -> 20261011050747_webhook_endpoints.sql
20261011011955_webhook_delivery.sql -> 20261011050748_webhook_delivery.sql
20261011015312_webhook_delivery_status.sql -> 20261011050749_webhook_delivery_status.sql
20261011023310_workflow_list.sql -> 20261011050750_workflow_list.sql
20261011033731_workflows_updated_at_scope.sql -> 20261011050751_workflows_updated_at_scope.sql
20261011041628_workflow_test_log.sql -> 20261011050752_workflow_test_log.sql
```

1. BEFORE renaming: dump the current local schema as the baseline — `pg_dump --schema-only --no-owner --no-privileges` is not enough (grants matter): dump with privileges for schemas `public` and `private`, plus `select jobname, schedule, command from cron.job order by jobname`, plus `select n.nspname, p.proname, pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','private') order by 1,2,3` (run inside the db container: `docker exec supabase_db_AI_CRM_Platform_Engine pg_dump -U postgres ...`). Save to the scratchpad, not the repo.
2. `git mv` each file per the map (one commit). Grep the repo (src, tests, scripts, supabase/tests, docs except docs/superpowers) for every old file name or old timestamp and update references (e.g. tests that scan migrations by name, go-live §9 or comments). Never edit a migration's content.
3. `npx supabase db reset`, then the same dumps; the diff against the baseline must be EMPTY. If not, stop and report NEEDS_CONTEXT with the diff.
4. Full gate on feat: `npm run seed:packs` (if the script exists), `npm run demo:seed`, `npm run test:db`, `npm test`, `npm run test:int`, `npm run gen:types` (no change expected), typecheck, lint, the WHOLE e2e suite; then `npm run demo:reset`.
5. Commit: `chore(db): re-stamp the 22 engine migrations after main's newest (EN13)` (stage the renames and reference updates by path).

## Part 2 — release branch in its own worktree
1. `git worktree add /home/user/release-e1 -b release/engine-e1 <feat HEAD after Part 1>`.
2. In it: `git revert --no-edit dca4a38` ("chore(local): engine worktree ports"). Then `git diff 1bebacf -- supabase/config.toml tests/unit/scripts/demo-safety.test.ts` must be empty (merge checklist 1). If the revert conflicts, resolve to exactly 1bebacf's content for those lines only and say so.
3. `git rm -r -q .superpowers .claude/skills/subagent-driven-development` and commit `chore(release): drop the build ledger and the SDD skill from the release`. Check `git diff origin/main --stat -- .superpowers .claude` is empty afterwards.
4. Environment for its own stack (project `AI_CRM_Platform`, ports 543xx — main's config): `ln -s /home/user/trifecta-crm/node_modules /home/user/release-e1/node_modules`; `cp /tmp/claude-0/-home-user-trifecta-crm/0ac5b8fd-0633-5ab4-b180-3d15f7b7605c/scratchpad/release.env.local /home/user/release-e1/.env.local` (a local-only file the controller prepared for API 54321, app 3000, GHL mock 4599, Mailpit 54324 — copy it, never print or read it, never stage it). Then `npx supabase start` from /home/user/release-e1 (a second stack beside the engine's; do not touch the engine stack).
5. Gate in /home/user/release-e1 on that stack: `npx supabase db reset`, `npm run seed:packs` (if present), `npm run demo:seed`, `npm run test:db`, `npm test`, `npm run test:int`, `npm run gen:types` (no change), typecheck, lint, the WHOLE e2e suite (app on 3000, GHL mock 4599 — the defaults; nothing else uses them here), then `npm run demo:reset`. Record every count.
6. `npx supabase migration list --local` in the release worktree: every engine migration is after `20261011050730`; record the count of engine migrations (go-live §9 says 51 — correct the doc on BOTH branches if it differs, as a separate commit).
7. `npx supabase stop` for the RELEASE stack only (from /home/user/release-e1) when the gate is green.

Commits by path with the cloud-context trailer. Report to `final-e1/release-report.md` (in the feat checkout's ledger folder): Part 1 map applied, reference updates, the empty-diff proof (command + byte counts), gate counts; Part 2 commits, the two empty diffs, gate counts, migration count, concerns. Final message: status, commits on each branch, one-line gate summary per branch, concerns.
