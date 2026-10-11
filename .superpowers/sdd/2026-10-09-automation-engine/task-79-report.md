# Task 79 report: trigger "Deal has not moved" (stage clock, hourly sweep)

Status: DONE_WITH_CONCERNS (every check passes; the concerns are limits and follow-ups, listed at the end)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE a26b905.
Commit: `356facb feat(engine): Deal has not moved trigger on a stage clock members cannot change` (14 files, staged by path; tree clean; not pushed).
Read first: task-79-brief.md, task-79-carries.md, dispatch-common.md, `.superpowers/sdd/pipelines-carries.md` (all of it, §1 binding), progress.md
(EN12, EN13, EN17, EN20, EN34, EN39 and the Task 79 lines), preflight.md (T79 rows, EF16, R3), the plan's Global Constraints and Task 79,
task-6 and task-10 reports with fix rounds, task-73/76/78 reports where they touch this (describe names, M1 publish check, M4 tests).
Shipped code read: newest `engine_match_events` (20261011133619), newest `engine_maintenance` (20261011005114), the opportunities triggers
(`funding_won_guard`, `lock_attested_figures`, `lock_funded_figures`, `reject_sensitive`, `set_updated_at`, `engine_opportunity_events`),
`funding_hq`'s entered-stage rule, `catalog.ts`, `registry.ts`, `describe.ts`, `publish-check.ts`, `step-card.tsx`, `workflow-builder.tsx`.

## Built, file by file

### `supabase/migrations/20261011191726_stale_deals.sql` (made with `npx supabase migration new stale_deals`)
- **Column (EN12, names exactly as the pipelines carry consumes them):** `opportunities.stage_entered_at timestamptz not null default now()`, commented.
- **`private.keep_stage_entered_at()`** (invoker, `search_path=''`, revoked from public, anon, authenticated, service_role): on INSERT always
  `now()` (carry 1: a member cannot insert an old clock); on UPDATE `now()` when `stage_id` changes, else the old value.
- **Trigger `stage_entered_at`** `before insert or update ... for each row` (carry 1). Name chosen for order (carry 2), with the reason in a
  comment: before-row triggers fire in name order, and `stage_entered_at` sorts after `funding_won_guard`, `guard_deal_delete`,
  `lock_attested_figures`, `lock_funded_figures`, `reject_sensitive` and `set_updated_at`. None of them reads the clock or changes `stage_id`, the
  guards still refuse first, and the clock follows the final `stage_id` (also one the pipelines upgrade's `deal_stage_rules` might set; it sorts
  before too, and both write the same value).
- **Backfill `private.backfill_stage_entered_at() returns int`** (invoker, revoked from every API role), run once by the migration: the newest
  `stage_change` activity with `created_at <= now() and isfinite(created_at)` (the same rule as `funding_hq`), else `created_at`. It disables the
  keep-trigger and `set_updated_at` around its one UPDATE, so backfilled values stay and no deal looks edited (carry 1). It is a function so
  `stale_deals.test.sql` can prove the rule on fixtures, as the pipelines carry says this file covers the backfill.
- **Index** `opportunities_stale_idx on public.opportunities (client_id, stage_entered_at) where status = 'open'`.
- **`private.stale_deal_sweep() returns int`**: security definer, `search_path=''`, revoked from public, anon, authenticated, service_role
  (carry 3). It is one `insert … select … on conflict (client_id, source, external_id) do nothing` for all clients, with no loop and no row locks.
  - Tuples: distinct `(client, days, pipeline_key, stage_key)` from the `opportunity.stale` triggers of current versions (`current_version_id`)
    of workflows that are `enabled`, `deleted_at is null` (Task 78) and `trigger_kinds @> {opportunity.stale}`. `days` is read only when it is
    1–3 digits, so a bad stored value is skipped and never cast into an error that would stop the whole sweep. Then it must be 1–365.
  - It skips clients with `status <> 'active'` (archived; clients have no trash) and paused clients (`messaging_settings.paused_reason is not
    null`, the claim's predicate). Deals have no trash; a deleted deal is gone.
  - Deals: `status = 'open'`, same client, `stage_entered_at <= now() - days`, in the named pipeline/stage when given.
  - Event: kind `opportunity.stale`, source `db`, subject `opportunity`, the deal's contact, external id `stale:<deal>:<epoch of the clock>:<days>`.
    `payload.match = {pipeline_key, stage_key, stage_kind, days}` always carries the deal's own keys, so one event serves every workflow with
    those days, whatever its filter (carry 3). Returns the number of events added. Has a ponytail line (carry 4).
- **Cron:** `select cron.schedule('stale-deal-sweep', '35 * * * *', 'select private.stale_deal_sweep()')` (the idempotent named form).
- **`private.engine_maintenance()`** re-created from its newest body (20261011005114). The diff is only the event-queue delete: an
  `opportunity.stale` event is kept while its deal is still in that stage visit (its external id starts with the deal's current
  `stale:<deal>:<epoch>:`). See deviation 1. Revoke restated.

### `src/lib/automation/catalog.ts`
- Trigger `opportunity.stale` "Deal has not moved". Subjects `["opportunity"]`. Params `strictObject({ days, pipeline_key?, stage_key? })`:
  `days` is a whole number 1–365, with every refusal reading "Use a whole number of days from 1 to 365". "A stage needs its pipeline" (EN17
  pattern). Keys use the existing exact `key()` (EN20/21).
- Fields: "Days without a stage change" (number, min 1, max 365, help "Only open deals count. Deals that are already past the days count start
  at the next hourly check." for EN39, carry 5); "Pipeline (optional)" and "Stage (optional)" with input `stage` (the client's pipelines, stage
  list from the chosen pipeline).
- `describe` reads as one sentence in names, never keys (carry 6):
  - "No stage change for 14 days in Sales · Quote sent" (the brief's words); also "… in Sales", "… 1 day in any pipeline".
  - A deleted pipeline or stage reads "a pipeline that no longer exists" / "Sales · a stage that no longer exists". This follows the existing
    "A field / workflow / choice that no longer exists" words.
  - Without the client's pipelines: "… in one chosen pipeline" / "… in one chosen stage", the webhook trigger's "one chosen" wording.
- `opportunity.stage_entered`'s `describe` also takes the names. With them: "A deal enters the stage Quote sent in the Sales pipeline".
  Without them the sentences are unchanged (existing tests untouched). This was needed because the trigger card now shows the sentence (below).
- Helper `pipelineNamed` and `GONE` words, shared by both.

### `src/lib/automation/registry.ts`
- `ParamField.min?/max?` (a number input's range).
- `DescribeNames.pipeline?(key)` and `describeNames(fields, workflows, pipelines?)`. The lookup is present only when pipelines are given, so
  "no names" and "deleted since" stay different.
- `TriggerSpec.describe(params, names?)`.

### `src/components/workflow-builder.tsx`, `src/components/step-card.tsx`
- The trigger card reads its trigger back as one sentence (usability acceptance). It uses `spec.describe(params, describeNames(fields,
  workflows, pipelines))` and is shown when it differs from the label, as step cards already do. Every trigger card now shows its sentence
  ("You start it from a contact", "Every day at 9:00 AM", …).
- A number field uses the spec's `min`/`max`, so typing 400 days says "Use a whole number from 1 to 365" on the field.

### `src/lib/database.types.ts`
Regenerated. Additive only: `stage_entered_at` in the opportunities Row, Insert and Update.

### Tests
- `supabase/tests/stale_deals.test.sql` (new, 26). It has the guard block, fixture clients back-dated, and the brief's 7 assertions with their
  texts verbatim. It adds:
  - the event's source, subject, contact and external id;
  - an archived or paused client gets no event, and once it is active again the next sweep adds what it skipped (nothing is lost);
  - a workflow that is off, deleted but enabled, or has the trigger only in an older version adds nothing;
  - as member M: a deal inserted with clock 2000-01-01 stores now() (carry 1); a member's stage move restarts the clock; the funding guard still
    refuses a won move with CR024 (carry 2);
  - the cron schedule and command; the three functions run by no API role, the sweep a definer, all `search_path=""`; the index definition;
    the trigger definition;
  - client B with workflows `{days:14}` and `{days:14, pipeline_key:"sales"}` makes one event, and both start (carry 3), plus a 10-day one that
    has its own event; a trigger naming another stage (12 days, won) adds nothing; the matcher's runs are about the deal and its contact;
  - maintenance after 7 days keeps the current visit's event and drops the older visit's; the next sweep adds nothing;
  - the backfill takes the newest stage change, never a future one, else `created_at`, and leaves `updated_at`.
- `supabase/tests/workflow_trash.test.sql` (ride-along 9): the comment by the two M4 tests, saying they check the refusal for an already purged
  workflow and that the "purged while we waited for its lock" branch is proved only by the two-session probe in task-78-report.md. No test
  changed.
- `tests/unit/automation/registry.test.ts`: label map +1. Three trigger samples (EN20 parse equals sample). New block "Deal has not moved
  (Task 79)" with 4 tests: subjects and fields with the EN39 help; days 1–365 whole, stage needs pipeline, no spaces; **"opportunity.stale
  describes its days, pipeline and stage in words"**; stage_entered with names.
- `tests/unit/automation/publish-check.test.ts`: +2 rows. SUBJECT_MISMATCH for "Deal has not moved" in a whole-business workflow (carry 6,
  the existing subject check, as Task 76 M1), and a control row for a deal workflow.
- `tests/integration/engine.test.ts`: **"a stale deal starts the follow-up workflow with the deal as its subject"**. A 15-day and a 13-day deal
  are swept, giving 1 event. One tick gives a completed run with subject the deal, its contact and trigger `t_stale001`, the task on that deal
  and the contact's tag. A second sweep adds 0 and a tick still leaves one run.
- `tests/integration/db.ts`: `Fixture.ageDeal(id, days)` (a DO block as superuser, keep-trigger off for that one transaction) and
  `Fixture.staleSweep()`. `superuserQuery` shares a `runLocal` helper, since the CLI prints `DO`, not JSON, for a DO block.
- `tests/e2e/workflows.spec.ts` (+1): an owner picks "Deal has not moved". The test checks the EN39 help, that 400 is refused on the field, and
  the sentence "No stage change for 14 days in any pipeline", then "… in Unsold estimates · Estimate Open" after picking the pipeline and stage.
  It also checks "Who it runs for" turns to deals, that it saves and reloads with the same sentence, and axe.
- `tests/unit/sync/fake-store.ts`: the fake opportunity row gains `stage_entered_at` (type fix after `gen:types`).

## Carries

| Carry | Result |
|---|---|
| 1 clock on insert too | `before insert or update`; insert always now(); backfill bypasses the trigger; member-insert test |
| 2 existing triggers | trigger named `stage_entered_at` (sorts last, comment says why); CR024 test as a member |
| 3 sweep | definer, `search_path=''`, revoked from all four roles; one statement; current versions of enabled, not deleted workflows; archived/paused skipped; deals have no trash; dedupe across filters (test: one event, both start) |
| 4 lock and cost | no row locks (plain INSERT…SELECT); EXPLAIN below; ponytail note in the function comment |
| 5 EN39 | sentence in the days field's help, verbatim |
| 6 words | 1–365 whole; pipeline/stage selects from the client's pipelines, stage needs pipeline; describe in names; deleted → "no longer exists"; subject opportunity only, whole-business refused at publish (SUBJECT_MISMATCH) |
| 7 import | not built; noted below |
| 8 rules | `migration new`; `engine_maintenance` from its newest body with grants restated; back-dated fixture clients; EN13 note in the header; idempotent cron form; `npm run demo:reset` after the matcher tests |
| 9 ride-along | comment added in workflow_trash.test.sql |

## TDD evidence

Red, with the tests written first and the migration empty (after `npx supabase db reset`):
- `npx supabase test db supabase/tests/stale_deals.test.sql`: stopped at line 114, `trigger "stage_entered_at" for table "opportunities" does
  not exist` (0 of 26 ran).
- `vitest run registry.test.ts publish-check.test.ts`: 12 failed (the label map, samples, the new block, the two publish rows).
- `npm run test:int -- engine.test.ts -t "stale deal"`: failed in `Fixture.ageDeal`, because the trigger does not exist.

Green: 26/26, 334/334, 1/1.

Mutations (each body applied with `create or replace` in this worktree's DB, the pgTAP file run, then the migration's body restored; a fresh
reset before the gate). All are caught:

| Mutant | Failing tests |
|---|---|
| keep-trigger keeps the inserted value on INSERT | 10, 18 |
| keep-trigger never restarts the clock on a move | 11 |
| sweep without the archived/paused checks | file stops at 3 (1–2 fail) |
| sweep without `deleted_at is null` | file stops at 3 (1–2 fail) |
| sweep reads every version, not the current one | file stops at 3 (1–2 fail) |
| sweep ignores the trigger's stage | 18, 19 (it survived at first: the wrong-stage trigger had the same days as the right one, so its event deduped; the fixture now uses 12 days) |
| external id without days | 5, 18–21, 23, 24 |
| external id without the clock (no stage visits) | 5, 8, 23, 24 |
| old `engine_maintenance` body | 23, 24 |

The first stage-only mutant of the keep-trigger (`if new.stage_id is distinct from old.stage_id`) was equivalent: OLD is null on INSERT, so it
still sets now(). It was replaced by a real one (row 1).

The e2e test was written after the builder change. It was then checked against a mutant, with the sentence line removed from `TriggerCard`:
it fails with "element(s) not found". The line was then restored.

## EXPLAIN (carry 4)

The sweep's statement, run with `explain (analyze)` in a rolled-back transaction:
- Data: the demo workspace plus 100,000 probe deals over every client's stages, with clocks spread over 60 days; one enabled workflow
  `{days: 14}`; triggers off only for the bulk insert.
- Plan: workflows (filter `enabled and deleted_at is null and trigger_kinds @> {opportunity.stale}`) → versions → `jsonb_array_elements` →
  clients, with an anti-join on `messaging_settings_pkey`. Then it walks the client's stages: `Seq Scan pipeline_stages` (229 rows) →
  `pipelines_pkey`. Then `Index Scan using opportunities_stage_idx on opportunities o (rows=328 loops=37)`, with the days and status as filters.
- Result: 9,428 events inserted, execution 67 ms. A second sweep adds 0.

**The one-statement sweep does not use `opportunities_stale_idx`, and this is why.** The client and the days come from the versions' JSON at
run time, so the planner cannot bound `stage_entered_at` when it plans. It uses the default selectivity for the inequality and prefers each
client's stages through `opportunities_stage_idx`. The same deal read with the client and days known at plan time (`o.client_id = 1 and …
<= now() - '330 days'`) does use it, as `BitmapAnd (opportunities_stage_idx, opportunities_stale_idx)`, in 3.8 ms. If the sweep ever gets
slow, the upgrade is one `execute … using` per tuple, which the carry allows; the index is ready for it. At an hourly cadence, 67 ms for
100k deals is not worth the extra code now (ponytail line in the function). No row locks are taken, so deal edits never wait.

## Counts (in this worktree)

Before the gate: `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`.

| Check | Result |
|---|---|
| `npm run test:db` | 57 files, 3380 tests, PASS (stale_deals 26 new; workflow_trash unchanged count) |
| `npm test` (unit) | 150 files, 4073 passed (+9: 7 registry, 2 publish-check) |
| `npm run test:int` | 21 files, 176 passed (+1) |
| `npm run gen:types` | additive: `opportunities.stage_entered_at` |
| `npm run typecheck` | clean (after the fake-store fix) |
| `npm run lint` | clean |
| e2e | `workflows.spec.ts` + `hq.spec.ts` before the new e2e test: 38 passed. Then `workflows.spec.ts` with it: 31 passed. One dev-server log line, `[WebServer] ⨯ Error: The destination stream errored while writing data`, appeared during the run with no test failing (an aborted response). |
| `npm run demo:reset` | run last, after the matcher tests: 6 demo clients reseeded |

No server is left running (3100 and 4699 free).

## Deviations and choices

1. **`engine_maintenance` re-created (not in the brief's file list).** Maintenance deletes processed events after 7 days. The stale event's
   external id is the only thing that stops the hourly sweep from adding it again. So without this change, a deal that stays put would start
   the workflow again every ~7 days, and with Re-entry "after the last run ends" it would nudge the owner and the customer weekly forever.
   Stale events of the visit the deal is still in are now kept (at most one per deal and number of days). They go once the deal moves or is
   deleted. Tests 23–24.
2. **Paused and archived clients are skipped** (carry 3). EN34 removed the paused check from the matcher because real events would be lost.
   Here nothing is lost: the clock does not move, so the first sweep after a resume or unarchive adds the event (test 22). "Clients in trash"
   is read as `clients.status = 'archived'`, since clients have no trash or `deleted_at`.
3. **Backfill as a postgres-only function** (`private.backfill_stage_entered_at`), so the backfill rule has a test, as the pipelines carry
   expects. It is the name the pipelines plan's own (now removed) function had, so a pipelines migration that still creates it fails loudly
   instead of silently replacing it.
4. **Epoch text** is `extract(epoch from stage_entered_at)` in full (microseconds, e.g. `1760190000.123456`), the same expression in the sweep
   and maintenance.
5. **The trigger card now shows its sentence for every trigger**, and `opportunity.stage_entered` uses names when the builder has them.
   Without this, the "reads back as one sentence" acceptance had no screen. Without names the old sentences are unchanged.
6. **Extra files:** `step-card.tsx` (number min/max), `workflow-builder.tsx` (sentence), `registry.ts` (types), `publish-check.test.ts`,
   `tests/integration/db.ts`, `tests/e2e/workflows.spec.ts`, `tests/unit/sync/fake-store.ts`, `supabase/tests/workflow_trash.test.sql`.
7. **Fixture d15 is 15 days 2 hours** in its stage, not exactly 15 days. Inside one pgTAP transaction `now()` is constant, so a d15 aged exactly
   15 days would get the same clock after `sweep_after_move()`, the same external id, and the brief's "a move starts a new stage visit" would
   read 0. The brief's assertion texts and values are unchanged.

## Concerns for later tasks

1. **Import limit (carry 7):** deals imported from GHL (and every deal the demo seed makes) get `stage_entered_at = now()` at import or seed,
   because the keep-trigger sets it on insert. An imported deal that has sat in GHL for months does not show as stale until the days pass here.
   The demo seed's back-dated stage-change activities do not move the clock, so the demo never shows a stale deal. Not built (carry 7).
2. **The run log and the Workflows list still use `triggerSummary`** (label plus raw values). This shows "Deal has not moved: 14, sales,
   quote_sent", just as today's "Deal entered a stage: sales, won". The builder card reads names; the list and log could use `describe` with
   `describeNames(…, pipelines)` later (the lookup now exists).
3. **Step sentences of `move_stage` and `create_deal` still name keys.** `DescribeNames.pipeline` makes the fix a few lines.
4. **A stage select whose stored stage was deleted** shows "Choose a stage" while the params keep the old key. This was already true for
   `move_stage` and `opportunity.stage_entered`; the sentence now says "a stage that no longer exists".
5. **EXPLAIN:** the stale index is not used by the one-statement form (see above). The per-tuple `execute … using` is the upgrade if a sweep
   ever passes a few hundred ms.
6. **Merge (EN12/EN13):** the stamp `20261011191726` is re-stamped at merge. `engine_maintenance`'s newest body is now this migration, so any
   later copy must start from it. The pipelines upgrade consumes `stage_entered_at`, `private.keep_stage_entered_at()` and the trigger
   `stage_entered_at` as named; its `deal_stage_rules` sorts before the keep-trigger, which is harmless.
7. **Edge:** a deal reopened (won → open) without a stage change keeps its clock. If its stale event for that visit was already made, it does
   not fire again until it moves. This is per "once per stage visit".
8. **Timing:** a deal crossing its threshold starts the workflow at the next :35 check, up to an hour late. The EN39 help text says so for
   already-stale deals.
