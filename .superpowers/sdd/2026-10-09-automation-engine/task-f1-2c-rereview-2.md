# Task F1-2c re-review 2 (fix round 2, rulings EN693 and EN694; same reviewer, 2026-11-08)

Lane 1, local `feat/automation-engine`, fix commits d430eb5b (failing first) and ba183d32 (fix) on c27cbd87; `git diff c27cbd87..ba183d32`
outside `.superpowers`: 5 files, +207 -21. Read: the report's "Fix round 2 (EN693)" section, EN693 and EN694, every changed file in full
(`20261108175253_funding_f1_hq_fix_2.sql`, compared line by line with the round 1 body; the pgTAP file; `hq.ts`; the unit and
integration files); read only: `public.funding_files` (newest body), `stuckReasons`, the opportunities and activities policies in
`20261007212353_rls_hardening.sql`. No SQL was run this round.

## Verdict

**Ready to merge.** Each check is settled below. One Minor finding is left (R2-M1), a test gap that a later round or the merge can carry.

- **R-I1: closed.** All three day counts read `funding_files.entered_stage_at` on the client's calendar: the stage reason (`:65`), each
  phase's `oldest_days` (`:101`) and the oldest's order and `days` (`:107-109`). That is the clock `stuckReasons` reads. The route body no
  longer reads `stage_entered_at` anywhere. The tests cover both directions:
  - pgTAP: Docs stuck has an old stage change and `stage_entered_at` of today, and is stuck with 9 days. Matching has
    `stage_entered_at` 20 days back and a stage change 1 day back, and is not stuck.
  - Integration parity: Stage file and Calm are set up the same two ways.
  - R20 is killed by 10 cases. These cases would also have caught round 1's clock.
- **R-M1: closed.** The new unit test runs 20 cards through `claimProblems`: every reason alone and all five, with 1, 2 and 4 files, plus
  both renewal summary forms. That covers each fixed string rounds 1 and 2 added to `hq.ts`. The single-renewal cards are round 0's and
  were already covered by the `busy` test.
- **R-M2 and EN694: correct.** The grouped shape (open deals and their `funding_files` rows, `union all`, `group by` deal) gives the same
  answers as the round 1 join on every edge case I traced:
  - **Owner filter.** Only the deal branch is filtered. Another owner's `funding_files` row forms a group with no deal row, which
    `having` drops.
  - **No `funding_files` row.** The group holds only the deal row, so every input is null. That gives no days and no reason, which is
    what `stuckReasons` would give for a file it never sees. An open deal in a funding pipeline always has a row, because `funding_files`
    lists every deal of both pipelines for a funding client.
  - **Lost or closed deal.** The deal branch needs `status = 'open'`, and the files branch needs `stage_kind = 'open'`. An open-status
    deal sitting in a stage of another kind therefore gets no reasons, which matches `stuckReasons` returning `[]` for a stage that is not
    open. This is slightly more faithful than round 1's left join.
  - **A stage the map does not name.** It is unaffected: `stage_id` comes from the deal row, then the same `st` join as before.
  - **Tenants.** `funding_files(p_client_id)` reads only the client already checked, so the shape opens no cross-tenant path.
- **The timings are believable for the grouped shape.** They are roughly linear, about 25 µs a file (30, 118 and 253 ms at 1,001, 5,001
  and 10,001 files), and `funding_files` alone fits its share. One remark that changes nothing in the code: the round 1 column at 5,001
  files (113-125 ms) cannot come from the plan the report quotes ("Rows Removed by Join Filter: 50,015,001"). Fifty million join-filter
  checks take seconds, not 0.1 s, so the timed calls and the logged plan were different plans. The likely cause is that plpgsql switches
  to a generic plan after five calls on one connection. In a generic plan `p_owner` is unknown, which gives the low row estimate the
  report describes. PostgREST reuses connections, so production would reach that plan. The grouped shape has no join between deals and
  files for the planner to get wrong, so it removes the risk either way.
- **R21: equivalent.** A group without the deal's own row has `stage_id` null (`any_value(...) filter (where u.deal)`), so the inner join
  to `st` drops it, and with it its name and amount. `having bool_or(u.deal)` never changes the answer; keeping it as documentation is
  fine.
- **Regressions: none.** The function is still a security definer with `search_path ''`, and revoke and grant are restated (`:138-139`).
  The money keys, `lc` and `w` are unchanged, so they are still absent without the grant and still filtered by owner. `p_owner` stays
  within the client. The EN692 `reasons` are unchanged, and `HqRoute` now types `stuck.oldest.days` as `number | null`.

## Findings

### Minor

**R2-M1. A stuck file with no stage clock can be reached, and its `nulls last` order is untested.**
- Where: `supabase/migrations/20261108175253_funding_f1_hq_fix_2.sql:109` (`order by f.days desc nulls last, f.id`). The implementer flagged
  this (report, "For the controller" item 3).
- When it happens: `funding_files` gives no clock when a deal has no valid stage change and its `created_at` is in the future or not
  finite. Two ways are possible:
  - Members may insert `opportunities` rows directly. The generic insert policy in `20261007212353_rls_hardening.sql:93-95` and no
    trigger fix `created_at`, so an API or import insert can carry a future date.
  - A deal created between the start of the route's transaction and its statement has `created_at` after the route's `now()`.
- How severe: low. Such a file never has the stage reason, so no card prints "null days". It can still be stuck by another reason:
  - With `nulls last`, it heads the oldest only when it is the only stuck file. Then `days` is null and `hqNeeds` words only its other
    reasons, which is correct.
  - Without `nulls last`, a descending order puts it first ahead of a genuinely old stuck file, and Funding HQ's stuck card names the
    wrong file.
  - Nothing tests that line, so a later rewrite could drop it unnoticed. F1-9 must also treat `days` as possibly null (the type already
    says so).
- Fix: one pgTAP case. As superuser, add an open deal with `created_at = now() + interval '1 day'`, no stage change and a lender condition
  overdue (stuck by `stip` only). Then assert:
  - `stuck.oldest` is still Docs stuck;
  - owned by G, who has no other file: with G's owner filter, `stuck.oldest.days` is null and `reasons` is `["stip"]`.
  - Kill the mutant that drops `nulls last`.
