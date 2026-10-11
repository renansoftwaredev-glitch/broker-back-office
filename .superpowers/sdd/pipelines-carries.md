# Carries for the pipelines upgrade plan, from the engine preflight (2026-10-10)

Target: `docs/superpowers/plans/2026-10-10-pipelines-upgrade.md` on branch `docs/pipelines-upgrade-spec` (read at `29c3437`). This file only lists the changes; the branch itself is not edited. Line numbers below are at `29c3437`.

Binding sources: ruling **EN12** (the engine owns `opportunities.stage_entered_at`, its backfill and its keep-trigger; whichever branch merges second re-copies `apply_pack` from the newest body) and ruling **EN8** (the pipelines upgrade, not the engine, routes the engine's automated stage moves through its new move function and skips archived pipelines). Both are in `.superpowers/sdd/2026-10-09-automation-engine/progress.md`. The engine plan's text is `docs/superpowers/plans/2026-10-09-automation-engine.md` on `feat/automation-engine`: Task 79 (stage clock), Task 17 (`apply_pack`) and Task 7 (`stage_move`, `deal_create`).

## 1. The stage clock belongs to the engine (EN12)

| Pipelines plan line | Today | Change | Why |
|---|---|---|---|
| l.211 (Task 2, Produces) | adds `opportunities.stage_entered_at timestamptz not null default now()` | Remove the column add. Keep `opportunities.source` and both indexes: `opportunities_stage_entered_idx (client_id, pipeline_id, stage_id, stage_entered_at)` has a different shape from the engine's `opportunities_stale_idx (client_id, stage_entered_at) where status = 'open'`. Add: "Consumes `opportunities.stage_entered_at`, its backfill and the trigger `private.keep_stage_entered_at()` from the engine plan's Task 79 (EN12)." | Both branches add the same column, so the second migration to run fails with "column already exists". |
| l.212 | `private.backfill_stage_entered_at()` | Remove it. The engine's Task 79 migration backfills from the newest `stage_change` activity, else `created_at` (the same rule). | The backfill would be duplicated. |
| l.215 (`deal_stage_rules`) | "`stage_entered_at` := now on insert and on stage change" | May stay. The engine's keep-trigger sets the same value on a stage change and keeps it otherwise; setting it twice in one statement is harmless. If it stays, say "(as the engine's `keep_stage_entered_at` does)". | No conflict, but say so, so a reviewer does not see two owners. |
| l.223 | "the trigger sets status, `closed_at`, `stage_entered_at`" | "the triggers set status and `closed_at` (`deal_stage_rules`) and `stage_entered_at` (the engine's `keep_stage_entered_at`)" | Accuracy. |
| l.254–255 (pgTAP) | `the backfill touches every deal`, `stage_entered_at is backfilled from the newest stage change` | Remove both; the engine's Task 79 migration backfilled once when it ran, and its one-time helper `private.backfill_stage_entered_at()` was dropped afterwards (Task 79 fix round 1), so there is nothing left to call or test here. Keep l.253 `stage_entered_at moves with the stage`. Lower that file's `plan(n)` by 2. | They test a function this plan no longer makes. |
| l.637 (Consumes) | "Task 2 (`source`, `stage_entered_at`, …)" | "Task 2 (`source`, …) and the engine's `stage_entered_at` (Task 79)" | Source of the column. |
| l.20 (branch base) | from `main` after `feat/funding-credit` merges | Add: "and after the automation engine's Task 79 migration is on `main` (merge it first). If this plan must start before the engine merges, stop and ask for a ruling: EN12 gives the column to the engine." | Without the engine's migration on the branch, Task 2 and the board's stale badge and sort have no column. |

## 2. `apply_pack` is re-created by both plans (EN12)

| Pipelines plan line | Today | Change | Why |
|---|---|---|---|
| l.210 (Task 2) | "`apply_pack` (`create or replace` of the `20261008181313_stage_checklists.sql` body)" | "`apply_pack` (`create or replace` of the **newest** `apply_pack` body: run `git grep -l "function public.apply_pack" supabase/migrations` when the task starts. The automation engine's Task 17 also re-creates it, to install workflow templates; whichever branch merges second re-copies the newest body, EN12)." | Each plan copies the same old body, so the second one silently drops the first one's change (workflow templates, or `require_lost_reason`). |
| l.205, l.313 (`supabase/tests/apply_pack.test.sql`) | changed fixtures | Add: "the engine's Task 17 grows this file's plan by 3; on merge, keep both sets of tests and add the counts." | A merge conflict on `select plan(n)`. |

## 3. Automated stage moves and new deals (EN8)

| Pipelines plan line | Today | Change | Why |
|---|---|---|---|
| l.22 | "Tell the engine plan's ledger before its Task 6 runs: `deal_create` without keys picks the first non-archived pipeline, and `stage_move` calls `private.move_deal(…, 'automation')`" | Replace it with a step owned by this plan (EN8). After the engine merges, a task here re-creates `public.engine_apply`, copying its newest body (engine Task 7, plus later amendments), so that the `stage_move` effect calls `private.move_deal(deal, stage, null, null, true, 'automation')` and the `deal_create` effect without keys skips archived pipelines. Add the engine's tests `a stage move by keys`, `a stage move to won on a funding pipeline is refused with CR024 and changes nothing`, and a new `an automated move to a lost stage of a pipeline that requires a reason fails the step with CR005`. | The engine builds against today's stage update (EN8). Only this plan knows `move_deal` and archived pipelines. |
| same task | — | The engine maps database refusals in effects to permanent step failures with their code (engine EF6: `23503`, `23514`, `EN001`, `CR020`, `CR021`, `CR024`, `CR033`). Add `CR005`, `CR006`, `CR047` and the archived-pipeline `22023` to that mapping and to the engine's `REASON_TEXT` (`src/lib/automation/describe.ts`), in words, with no codes in the sentences. | The new refusals from `move_deal` must read as sentences in the run log. |

## 4. Running beside other checkouts (EN6 pattern)

| Pipelines plan line | Today | Change | Why |
|---|---|---|---|
| l.24 (Execution) | "one local database, one e2e port" | If this plan builds while the funding or engine checkout is also building, it gets its own Supabase stack and ports the way the engine's Task 0 did. Ports come from the environment (`APP_URL`, `PORT`, `GHL_MOCK_PORT` in `tests/e2e/app-url.ts`, commit `7312fea` on `feat/automation-engine`), and one temporary "chore(local): … ports" commit is reverted before the merge. Otherwise keep the line. | Two checkouts on one stack or port collide (port 3000 is the funding app). |

## 5. Codes

`CR005`/`CR006` stay the lost-reason codes here (`src/lib/actions/common.ts:34-35`). The engine plan no longer uses `CR006` (staff refusals are `CR007`, engine EF1), so the two plans no longer disagree.
