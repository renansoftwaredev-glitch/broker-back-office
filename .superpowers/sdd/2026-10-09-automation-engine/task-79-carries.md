# Task 79 carries (binding, on top of task-79-brief.md)

Read `task-3-report.md`, `task-6-report.md`, `task-10-report.md`, `task-73-report.md` and `task-77-report.md` (with fix rounds) for the exact names that shipped. Also read `.superpowers/sdd/pipelines-carries.md` §1 in the main checkout (`C:\Users\Renan\Desktop\AI CRM Platform`). It says the pipelines plan consumes your column, backfill and keep-trigger, so name them exactly as the brief does.

1. **Clock on insert too:** the keep-trigger runs `before insert or update`.
   - On insert, it always sets `now()`, so a member cannot insert a deal with an old clock and fire it at once.
   - On update, it sets `now()` when `stage_id` changes, and otherwise keeps the old value.
   - The migration's backfill runs before the trigger exists, or bypasses it, so backfilled values stay.
   - Test: a member insert with an old `stage_entered_at` stores now.
2. **Existing triggers:** opportunities already have the before-triggers `funding_won_guard`, `lock_attested_figures`, `lock_funded_figures` and `reject_sensitive`, plus the engine's after-triggers `engine_stage_entered`/`engine_stage_changed`. The new trigger must not change their behaviour or order effects. Name it so the order stays harmless, and say why in a comment.
   - Funding guards (EF5/EF6/EF19: CR024/CR033/CR020) still refuse as before. Test one funding guard still fires.
3. **Sweep:**
   - `private.stale_deal_sweep()` is a definer with `search_path=''`. Revoke it from public, anon, authenticated and service_role.
   - It is set-based: one `insert … select … on conflict do nothing` per tuple, or one statement for all. Never loop per deal.
   - It only reads the current versions of enabled workflows that are not deleted (`deleted_at is null`, Task 78).
   - It skips deleted deals (check whether opportunities have `deleted_at` or trash) and deals of clients in trash or paused, the way the matcher does.
   - The external id must dedupe across two workflows with different filters and the same days. `payload.match` always carries the deal's own pipeline and stage keys and `stage_kind`, so containment matches every workflow that wants it.
   - Test: two workflows `{days:14}` and `{days:14, pipeline_key:"sales"}` produce one event, and both start.
4. **Lock and cost:**
   - No long locks; the sweep must not block deal edits.
   - Show with `EXPLAIN` in the report that the sweep uses `opportunities_stale_idx`, or say why not.
   - `ponytail:` note the ceiling: one sweep per hour across all clients.
5. **EN39:** sweep events are created now, so a workflow switched on today fires for deals that are already stale on the next sweep. That is accepted (GHL-like). Say so in the trigger's describe or help text: "Deals that are already past the days count start at the next hourly check."
6. **Catalog words:**
   - Days must be a whole number from 1 to 365.
   - The pipeline and stage selects come from the client's pipelines, with the stage needing a pipeline (EN17 pattern).
   - `describe` reads as one sentence with names, never keys. When a pipeline or stage was deleted, follow the existing words for a missing stage.
   - The subject is `opportunity` only. A whole-business workflow cannot pick the trigger (publish check, same as Task 76 M1).
7. **Import note:** GHL-imported deals get `stage_entered_at = now()` at import. Note it in the report as a known limit; do not build it.
8. **Rules:** follow dispatch-common.md.
   - Create a new migration with `npx supabase migration new` in the worktree.
   - Re-create functions from their NEWEST bodies, and restate their grants.
   - Use back-dated fixture clients.
   - EN13.
   - Use the idempotent `cron.schedule` form.
   - Run `npm run demo:reset` after tests that run the matcher.

## Rides along (Task 78 re-review)
9. `supabase/tests/workflow_trash.test.sql`: add a comment by the two M4 tests. It says they check the purged-workflow refusal, and that the branch for "the purge took the row while we waited for its lock" is proved only by the two-session probe in task-78-report.md, because one pgTAP session cannot reach it.
