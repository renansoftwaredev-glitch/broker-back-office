# Task F1-2c review (fresh reviewer, 2026-11-08)

Lane 1, local `feat/automation-engine`, base d200fa47, head 4f3d770b (2 commits: 14460f60 failing first, 4f3d770b feat; 8 files, +1,363 -2).
Read: the F1-2c brief, the report (with the plans and both mutant tables) and the package; spec revision 1.7 §17.0, §17.2, §18.2 (F1-2c),
§19, §21, §23 and INV §2.6; every changed file in full; read only: `src/lib/funding/phases.ts`, `src/lib/funding/money.ts` (`payoutState`),
`src/lib/funding/hq.ts` (`stuckReasons`), `src/lib/hq/flags.ts`, `attention.ts`, `summary.ts`, the HQ page, `packs/overlays/funding.json`,
and in earlier migrations `private.money_client_ids()`, `require_client_access` and its helpers, `require_module`, `funding_lender_stats`,
`funding_files`, the `commissions`, `deal_fees`, `submissions`, `client_messages` tables and their indexes. No SQL was run.

## Verdict

**Fix round needed: one Important finding (I1), which a controller ruling can settle instead of code.** Everything else is Minor. The
security part is right: all three reads are definers with an empty search path and explicit revoke and grant, the five private helpers
belong to no API role, every read goes through `require_client_access` (MFA included), the funding pack and the lender hub, and every join
is pinned to `p_client_id`, so neither `p_owner` nor a lender id can reach another tenant. I walked every key of the three answers for a
member without the money grant: the route gives only `asked_cents` in dollars (the brief allows it), `funded_month` is a count,
`late_commissions` is absent, the scorecard rows have no money key, and the money read refuses with CR007. The phase twin matches
`phases.ts`, the fixture and the pack in both directions, lost stages and Did not finish give none, and the nearest-named-stage fallback
equals `fileStagePhase` for every open stage. Late, not due, short and clawback follow `payoutState` (a late date is only ever written
with a due date, so dropping `due_on is not null` is safe). No index is needed at this size: both named plans use existing indexes.

## Findings

### Important

**I1. "Stuck" in the route counts only days in the stage; the spec and the rest of the app count five reasons.**
- Where: `supabase/migrations/20261108125618_funding_f1_hq.sql:162` (each phase's `stuck`), `:168-170` (`stuck.files` and `stuck.oldest`);
  `src/lib/funding/hq.ts` `hqNeeds` (the stuck card reads `route.stuck`). Report "Choices" item 3.
- What is wrong: spec §17.2 item 2 says the facts line's stuck file is "stuck by today's rules, INV §2.6". INV §2.6 lists those rules:
  over 7 days in a stage, no lender decision after the follow-up time, documents incomplete 7 days after the link, a stip overdue, an
  offer expiring within 2 days. That is `stuckReasons` in `hq.ts:80`, which Agency HQ's "Funding files stuck" flag (`src/lib/hq/flags.ts:53`),
  the attention list (`src/lib/hq/attention.ts:40`), the HQ summary (`src/lib/hq/summary.ts:40`) and today's HQ page (`page.tsx:84`) all
  use. The route uses only the first rule. The report records this as a choice, but not as a concern for a ruling, and the brief does not
  narrow the rule.
- Failure: a file sits 3 days in Submitted, its lender follow-up passed yesterday with no decision. Agency HQ shows "Funding files stuck: 1"
  for this client and today's stuck list names the file. Funding HQ, built on this route (F1-9), says no file is stuck: no stuck card in
  "needs you", "0 stuck" on the Lenders phase, and no stuck clause in the facts line. Same client, two answers.
- Fix (either one, then a re-review):
  - (a) Count every `stuckReasons` reason in SQL. `funding_files()` already returns each input (`follow_up_due_at`, `decided`,
    `link_created_at`, `docs_requested`, `docs_complete_at`, `overdue_stips`, `offer_expires_on`, `offer_chosen`), so the route can
    reuse that logic for its open files. Keep `oldest` as the stuck file with the most days in its stage. Add one pgTAP file per extra
    reason that is stuck only by that reason (checked in `phases[].stuck` and `stuck.files`), and one SQL mutant per reason, each killed.
  - (b) The controller rules that Funding HQ's stuck means "more than 7 days in the stage" only. Then record the ruling in spec §17.2,
    change the migration's comment at `:96` to cite it, and put it in the F1-9 brief so the page never shows `stuckReasons` lines next to
    the route's counts.

### Minor

**M1. Every past renewal check stays in "needs you" for good.**
- Where: migration `:182-187` (`w.check_on <= v_today + 30`, no lower bound); `hq.ts` `hqNeeds`, one card per renewal.
- What is wrong: this follows spec §17.2 item 5 ("past or within 30 days"), but nothing marks a renewal check as done; the only way out
  is to edit or clear the date on the deal. The list has no cap.
- Failure: a year in, a client with 300 funded files whose check dates have passed gets 300 renewal cards in "N things need you", and the
  route's JSON carries all 300 on every HQ load.
- Fix: a ruling for F1-9: either a cap (for example past checks within 90 days [A] in SQL, with a count of the rest), or one summary card
  for renewals in `hqNeeds` with the list below it in item 5. A pgTAP case for whichever is picked.

**M2. The two plan cases test a stand-in query, not the reads.**
- Where: `supabase/tests/funding_f1_hq.test.sql:493-504`.
- What is wrong: the first case explains a hand-written join (`stages` to `pipelines`), not the route's `f` CTE (which joins the `st` CTE
  with its lookup per stage). The second repeats the money read's shape by hand. A later change to the functions' queries that brought
  back a scan would still pass. The deals case already flipped once under load (report), so it can still flake if the planner's
  statistics shift.
- Failure: someone rewrites `f` so that `o.status = 'open'` is no longer applied with `client_id`; the test file stays green.
- Fix: optional. Either explain the functions' own statements (for example `auto_explain` with `log_nested_statements` inside the
  test), or say in the test's comment that the plans in the report are the real check and these cases only guard the indexes.

**M3. The time-zone rules of the route are only caught at some hours of the day.**
- Where: migration `:113` (`v_today` on the client's calendar), `:130` (days in the stage on the client's calendar), `:167` (funded this
  month); fixture `funding_f1_hq.test.sql:184-189` (stage clocks set as `now() - N days`).
- What is wrong: the fixture sets each stage clock to whole days before `now()`, so a mutant that uses UTC instead of New York for the
  stage day or for `v_today` gives the same answer for most of the day. It is killed only between 19:00 and midnight New York time (and
  `funded_month` only at a month's edge). The mutant table lists a time-zone mutant for the scorecard (S45) but none for the route.
- Failure: a regression to UTC dates in the route passes the gate when it runs in the morning.
- Fix: set two stage clocks at fixed local times either side of A's midnight (as S45's submissions do: `(fx.today - N + time '00:30') at
  time zone 'America/New_York'` and `time '23:30'` the day before) and assert their days; add the route time-zone mutant to the table.

## Lane rules

Only lane 1 files changed (the eight in the package). `phases.ts` is untouched; the parity test imports it read only.
`src/lib/database.types.ts` gains only the three functions (+9 lines). No registrations item and no state rule anywhere. The needs-you
words name no AI or vendor and promise nothing.
