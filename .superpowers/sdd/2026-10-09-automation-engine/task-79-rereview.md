# Task 79 scoped re-review: fix rounds 1 and 1b (356facb..b2bdaee)

Commits: 5145e04 (fix round 1) and b2bdaee (fix round 1b). Rulings applied: EN83, EN84, and the ruling on concern 2. Read: cloud-context.md, the tail of progress.md, task-79-report.md "Fix round 1" / "Fix round 1b", and review-356facb..b2bdaee.diff. The local stack is up (this checkout's own), so the checks below include read-only SELECTs.

## Findings

| # | Finding | Verdict | Evidence |
|---|---|---|---|
| 1 | **I1:** a workflow switched on later never starts for deals already swept (EN83), and the help text (EN84) | **ADDRESSED** | See "Finding 1" below. |
| 2 | **M1:** the sweep's comment named the wrong indexes | **ADDRESSED** | See "Finding 2" below. |
| 3 | **M2:** pgTAP proves the keep-trigger is the last before-row trigger | **ADDRESSED** | See "Finding 3" below. |
| 4 | **M3 (part):** one wording for the days rule | **ADDRESSED** | See "Finding 4" below. |
| 5 | **M5:** `private.backfill_stage_entered_at()` dropped | **ADDRESSED** | See "Finding 5" below. |
| 6 | **M6:** the integration test counts this client's events | **ADDRESSED** | See "Finding 6" below. |
| 7 | **M4:** the WebServer stream error | **ADDRESSED** (shown pre-existing) | See "Finding 7" below. |
| 8 | **Concern 2 ruling:** a set-aside targeted catch-up counts on its own workflow only; a shared event counts on every matching workflow | **ADDRESSED** | See "Finding 8" below. |

### Finding 1: I1 (EN83, EN84)

**The sweep.** `20261011201030_stale_deals_catch_up.sql:30-96` re-creates `private.stale_deal_sweep()`. It is one statement, with CTEs `triggers` → `stale` → `shared` / `catch_up`.
- The catch-up row exists only when the deal's shared event has `created_at < enabled_at`.
- The catch-up's external id is `stale:<deal>:<epoch>:<days>:w<wf>:<epoch of enabled_at>`, so it is made once per switch-on.
- Its `payload.match` gains `workflow_id`.
- Both inserts use `not exists` and `on conflict do nothing`.

**The matcher.** `engine_match_events` (`:109-111`, `:120-121`) now starts a stale event with `match.workflow_id` only for that workflow.

**The help text.** `catalog.ts`: the help reads exactly "Only open deals count. Deals already past the days count start at the next hourly check after the workflow is switched on." It is pinned with `toBe` in `registry.test.ts`, and the e2e text is updated.

**The pgTAP tests** in `stale_deals.test.sql` (29–38):
- B, switched on later, gets exactly one catch-up, and only for the deal swept before B's switch-on.
- B starts from that catch-up, while A, whose run has ended so re-entry would allow a second start, does not start again (test 32).
- `caused_by_event_id` is the catch-up.
- The next sweep adds 0, and so does a sweep after maintenance at 8 days.
- Switching B off and on re-fires once, which is EN83's accepted cost.

### Finding 2: M1

`20261011201030…:22-29`, the comment by the re-created (newest) sweep body, now says:
- there is no index on `workflows.trigger_kinds` since EN62;
- the deals come through `opportunities_stage_idx`;
- why `opportunities_stale_idx` is not chosen.

It is a SQL comment beside the newest body rather than `comment on function`. Since the function was re-created, the newest body is where a reader looks.

### Finding 3: M2

`stale_deals.test.sql:202-206` takes the last non-internal row BEFORE INSERT/UPDATE trigger on `public.opportunities` by `tgname collate "C"` and expects `stage_entered_at`. The description no longer claims more than it checks (`:199`). The report says a `zz_probe` mutant is caught.

Live check: the before-row triggers in C order are `funding_won_guard, guard_deal_delete, lock_attested_figures, lock_funded_figures, reject_sensitive, set_updated_at, stage_entered_at`.

### Finding 4: M3 (part)

- `step-card.tsx`: `NumberField` takes `unit` and builds "Use a whole number of days from 1 to 365", the same words as the schema's `DAYS`.
- `registry.ts`: `ParamField.unit`.
- `catalog.ts`: `unit: "days"`.
- The unit test and the e2e test were updated.
- Other number fields keep their words, since `unit` is undefined for them.

### Finding 5: M5

- `20261011201030…:10`: `drop function private.backfill_stage_entered_at();`
- `stale_deals.test.sql:195`: `hasnt_function`.
- Live: `to_regprocedure('private.backfill_stage_entered_at()')` is NULL.
- No reference to it is left in `src/`, `tests/` or `supabase/tests` apart from the `hasnt_function` test.
- `pipelines-carries.md` §1 has been reworded.

### Finding 6: M6

`engine.test.ts:571-579` runs the sweep, then asserts `fx.automationEvents(c, "opportunity.stale")` is 1, and still 1 after the second sweep. `db.ts`: the kind is checked against an event-kind pattern before it goes into the SQL text.

### Finding 7: M4

The ledger has recorded the line since `task-13-report.md:253` ("appears once per e2e run, at the end of test 3…"), and again in task-14, 18, 73 and 75 and both merge-main reports.
- The fix report ties it to Task 13's "adds a second trigger" test: same digest, and that test run alone prints it.
- Task 79's test run alone does not print it.
- a26b905 itself was not run. The ledger history is enough evidence.

### Finding 8: Concern 2 ruling

`20261011204017_stale_set_aside_targeting.sql`: `hq_engine_problems()` and `workflow_set_aside_events(bigint)` use the matcher's predicate.

pgTAP 39–41:
- HQ counts A:1 and B:2: the shared event counts on both workflows, and the catch-up on B only.
- A lists only the shared event.
- B lists both.

## Named risks (one focused check each)

### 1. Re-created functions differ from their newest prior bodies only by the intended lines

I extracted each body with awk and diffed it against the newest prior body. In every case the language, `security definer` and `search_path` lines are unchanged.

- **`engine_match_events`**
  - The newest prior body is 20261011133619. Only 3 migrations define it, and 20261011201030 is the latest.
  - The diff is exactly the two workflow-picking predicates plus one comment line.
  - Grants match: revoke from public, anon and authenticated; grant to service_role.
  - Live: definer, `search_path=""`, service_role yes, authenticated and anon no.
- **`hq_engine_problems`**
  - The newest prior body is 20261011091914.
  - The diff is the one predicate plus a comment.
  - Grants match: revoke from public, anon and service_role; grant to authenticated.
  - Live: definer, `search_path=""`, authenticated yes, service_role and anon no.
- **`workflow_set_aside_events`**
  - The newest prior body is 20261011091914.
  - The diff is the one predicate plus a comment. The `require_client_access` and aal2 checks are unchanged.
  - Grants match: revoke from public and anon; grant to authenticated.
  - Live: as before.
- **`stale_deal_sweep`**: re-created from the only prior body, 20261011191726. Revoked from all four roles. Live: definer, `search_path=""`, no API role.
- **`engine_maintenance`**: untouched. Its keep rule (`like 'stale:<deal>:<epoch>:%'`) covers the catch-up ids. Test 37 proves it.

### 2. Manual events behave exactly as before

Taking the new predicate case by case:
- For `kind = 'manual'`, the first disjunct is false, so the predicate is exactly the old `wf.id::text = match.workflow_id`.
- For any non-stale kind, the predicate is `true`, as before.
- For stale without `workflow_id`, `#> … is not null` is false, so the predicate is `true`.
- For stale with `workflow_id`, only that workflow is picked.

The same holds in all four places: the matcher ×2, HQ and the set-aside list. The resume block is unchanged. `opportunity.stale` is not in `GOAL_EVENTS`, so only condition waits re-check, as any shared event already makes them do.

### 3. The catch-up is set-based and cannot double-start A

- It is one `insert … select` in a CTE.
- `stale` is `select distinct`, and its pipeline and stage keys are the deal's own, so two triggers of one workflow collapse to one row per deal and days.
- `on conflict do nothing` absorbs any duplicate.
- The catch-up names B, and the matcher picks only B (test 32).
- A gets a catch-up only if its own shared event predates its `enabled_at`. That means a switch-on after the event, and then A never started from that shared event (EN39). Or it means an off/on, which is EN83's accepted cost.
- The equality boundary is consistent: the sweep uses `<` and the matcher uses `>=`, so `created_at = enabled_at` starts from the shared event and gets no catch-up.
- `enabled_at` moves only when `enabled` turns true (trigger `workflows_enabled_at`, 20261010235721:34-47). Live: authenticated has no UPDATE on `workflows.enabled` or `workflows.enabled_at`. So a save or publish can never mint a new catch-up.

### 4. `created_at = greatest(now(), enabled_at)` cannot fire a catch-up before its workflow is on

- A catch-up is made only for a workflow the sweep's snapshot sees as `enabled`.
- Its `created_at` is at least that `enabled_at`.
- The matcher also needs `wf.enabled` and `e.created_at >= wf.enabled_at` when it matches.
- After an off/on, `enabled_at` is newer than the catch-up's `created_at`, so EN39 skips it and the next sweep mints the new switch-on's catch-up.
- An off then on in separate requests cannot both straddle the sweep's snapshot, so there is no double start for one switch-on.
- Test 38 covers a switch-on during a sweep (`enabled_at` = `now()` + 1 s).

## New Breakage in the Fix Diff

None found.

## Out-of-Scope Observations (deferred minors for the ledger)

1. **The sweep's steady-state cost now grows with workflows × stale deals.** `stale` holds one row per workflow and stale deal, and the catch-up `exists` / `not exists` probes run for each row every hour. The report measured 2.1 s for 76k stale deals × 2 workflows. The ponytail already covers it; at many workflows per client, consider deduping before the catch-up probe.
2. **A catch-up's `created_at` can sit a few milliseconds in the future.** This happens when `enabled_at` > the sweep's `now()`. It is harmless (lists order by it), and the comment explains it.
3. **EN84's publish-while-on limit is ruled and accepted.** The help text now says "after the workflow is switched on".
4. **The rest of M3 stays deferred, as the ledger already records:** the list and run log `triggerSummary` keys, and the "Choose a stage" shown for a deleted stage.

## Ran / checked

Read-only SELECTs with `npx supabase db query --local`:
- `schema_migrations` lists 20261011191726, 20261011201030 and 20261011204017.
- `has_column_privilege('authenticated', 'public.workflows', 'enabled' | 'enabled_at', 'UPDATE')` is false for both columns.
- `to_regprocedure('private.backfill_stage_entered_at()')` is NULL.
- The before-row trigger list on opportunities, in C order.
- `prosecdef`, `proconfig`, the execute privileges for anon, authenticated and service_role, and the predicate present in `prosrc` for `engine_match_events`, `hq_engine_problems`, `workflow_set_aside_events`, `stale_deal_sweep` and `engine_maintenance`.

Other checks:
- `npx vitest run tests/unit/automation/registry.test.ts`: 108/108.
- Body diffs extracted with awk from the migrations.
- Ledger grep for "destination stream".
- Repo grep for `backfill_stage_entered_at`.

Not re-run, per the scope: pgTAP (the report gives 3395/57, stale_deals 41), integration, e2e and the EXPLAIN probe.

**Overall: All addressed.**
