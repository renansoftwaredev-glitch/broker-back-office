# Task F1-2c re-review 1 (fix round 1, ruling EN690; same reviewer, 2026-11-08)

Lane 1, local `feat/automation-engine`, fix commits ac5f9e98 (failing first) and c27cbd87 (fix) on 4f3d770b; `git diff 4f3d770b..c27cbd87`
outside `.superpowers`: 5 files, +437 -49. Read: the report's "Fix round 1 (EN690)" section, the fix package, every changed file in full
(`20261108160327_funding_f1_hq_fix.sql`, the pgTAP file, `hq.ts`, the unit and integration files); read only: `public.funding_files`
(its newest body, `20261011050730_perf_funding_query_shapes.sql`), `stuckReasons` and the thresholds, the stage clock's keep-trigger
(`20261011191726_stale_deals.sql`; its backfill was dropped in `20261011201030`), `scripts/seed-demo.ts`, `scripts/demo-data.ts` and
`tests/unit/scripts/demo-data.test.ts`. One read-only query on the lane 1 stack (rolled back): it holds no funding client today, so the
clock gap below is shown from the code, not from rows.

## Verdict

**Another fix round needed: one Important finding (R-I1).** The day count in the route's stage rule reads a different clock from the one
`stuckReasons` reads, so the two still disagree on the funding demo. The fix is small: read the stage clock `funding_files` already gives.
Everything else checks out:
- **I1 (other four rules): right.** `no_decision`, `documents`, `stip` and `offer_expiring` match `stuckReasons` exactly: the same inputs
  from `funding_files`, the same thresholds (7, 2), the same calendar, the same order. R12 is equivalent as claimed: `funding_files`
  sets `follow_up_due_at` only from submissions still waiting, and any waiting submission makes `decided` false. So "not decided" never
  changes the answer.
- **M1: closed.** 90 days back to 30 ahead, `renewals_older`, and the card rule. When an older check exists the summary card is used,
  because an older check has no row to make its own card from. That is a fair reading of EN690.
- **M2: closed.** The comment is in place.
- **M3: closed.** R14 is killed at any hour: Review stuck's clock at 23:30 New York reads 7 days on UTC's calendar. R15 is killed at any
  hour: between them, the Kiritimati (UTC+14) and UTC-12 zones differ from UTC's date at every hour.
- **EN692:** the four reason words are plain, name no AI or vendor and promise nothing. `reasons` holds only rule names, never a figure.
- **Regressions: none.** The function is still a security definer with `search_path ''`, and revoke and grant are restated. The money
  keys are still absent without the grant (the staff key walk still passes). `p_owner` still filters `f0`, `w` and `lc` within the
  client. `funding_files` runs inside the definer for the one client already checked, and the route still needs the lender hub.

## Findings

### Important

**R-I1. The stage rule counts days from `opportunities.stage_entered_at`; `stuckReasons` counts from the newest stage-change activity.**
- Where: `supabase/migrations/20261108160327_funding_f1_hq_fix.sql:49` (`days` from `o.stage_entered_at`), used at `:61` (the stage
  reason), `:97` (`oldest_days`) and `:105` (the oldest's order and `days`). The comment at `:8-9` and the report claim the two clocks are
  "equal in use". The integration parity seed sets both to the same time, so it cannot show a gap.
- What is wrong: they are not always equal. The keep-trigger sets `stage_entered_at := now()` on every insert, whatever the insert sends,
  and the backfill that once copied activity times is dropped. `funding_files.entered_stage_at` is the newest `stage_change` activity,
  else `created_at`. That is what `stuckReasons` reads, and so do Agency HQ's flag, the attention list and the HQ summary. Any deal written
  with its history backdated has a route clock of "when it was written". The funding demo is such a case: `seed-demo.ts:290-340` inserts
  deals with past `created_at` and past `stage_change` activities. Its one stuck file is defined by that activity: `demo-data.ts:1164`,
  "8 days in Docs Needed", pinned in `demo-data.test.ts:797-800`.
- Failure: reseed the demo and open Funding HQ (F1-9 on this route). The route says nothing is stuck: no stuck card, Documents "0 stuck",
  `oldest_days` 0. Agency HQ shows "Funding files stuck" for the same client, and today's stuck list says "8 days in Docs Needed". That is
  the "same client, two answers" that I1 was raised to remove, now on the demo Renan shows prospects.
- Fix: in `f0`, take the stage day from `ff.entered_stage_at` (already in `funding_files`' row), on the client's calendar. With no clock,
  give no stage reason and no day count, as `stuckReasons` does (`entered_stage_at` null). Keep `stage_entered_at` out of the route; the
  `opportunities_stale_idx` scan for open files is unaffected. Checks for the re-review:
  - a pgTAP case: a file whose `stage_change` activity is 9 days back while its `stage_entered_at` is today (written as the demo writes it)
    is stuck by `stage` with `days` 9 and counts in `oldest_days`;
  - the integration parity seed gives one file different clock times (activity 9 days back, `stage_entered_at` now), and the parity test
    still passes;
  - a SQL mutant "the stage day from `stage_entered_at`" is killed;
  - update the migration's comment at `:8-9`.

### Minor

**R-M1. The four new reason sentences skip the claims check.**
- Where: `src/lib/funding/hq.ts` `STUCK_WORDS`; `tests/unit/funding/hq-reads.test.ts`, "every word passes the claims check" (runs on `busy`,
  whose oldest has only `["stage"]`).
- What is wrong: spec §21 asks for every new fixed string to go through `claimProblems`. The renewal summary does (the new test's loop);
  the four reason sentences do not. I read them and they are clean today, so this is a test gap only.
- Failure: a later edit to one reason sentence that names a tool or promises speed passes the unit suite.
- Fix: run `claimProblems` over each `STUCK_WORDS` card in the new stuck-card test, for example the five-reason card already built there.

**R-M2. The route's cost changed and was not measured again (bar f).**
- Where: the fix migration, `ff` CTE (`public.funding_files(p_client_id)`); the report's gate says "no index changed in this round" and
  gives no new timing.
- What is wrong: the route now builds `funding_files` for every funding deal of the client, won and lost ones too. That means reading
  their submissions, conditions, offers, links, requests and stage changes, while the route uses only the open files. The first round's
  numbers (24-30 ms at 1,001 files) no longer describe it. F1-9's page may also call `funding_files` for its own lines, so the work would
  run twice on one load.
- Failure: none shown. The concern is a read whose cost now grows with the client's whole history, and no number backs it.
- Fix: record one `explain (analyze)` or timing of the route on client B (1,001 open and 1,001 funded) in the report. If it is much
  slower, a note for F1-9 to load `funding_files` once.

## Note for the controller (not a finding)

The summary renewal card links to `/clients/{id}/funding#renewals`; nothing carries `id="renewals"` yet (F1-9's section, as the report
says in "For the controller" item 1). Until F1-9 lands, the link opens HQ at the top.
