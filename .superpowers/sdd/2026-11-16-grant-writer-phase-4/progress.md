# SDD ledger — plan: docs/superpowers/plans/2026-11-16-grant-writer-phase-4.md

Grant writer Phase 4: progress ledger.

What is actually built and tested (F6). The spec and plan describe targets; this file records facts.

- Spec: `docs/superpowers/specs/2026-11-16-grant-writer-phase-4-design.md`
- Contract: `docs/superpowers/specs/2026-11-16-grant-writer-phase-4-contract.md`
- Plan: `docs/superpowers/plans/2026-11-16-grant-writer-phase-4.md`

## 2026-11-16

- Worktree `.claude/worktrees/grant-writer-p4`, branch `claude/grant-writer-p4`, created from `049081f5` (Phase 3 ledger through Task 14, the last commit whose task had passed review). Phase 3's Task 15 (`23152296`) was in fix round 1 at the time, so it is not in the base; sync S1 brings it in.
- Ports reserved for this worktree: Supabase API 59321, DB 59322, shadow 59320, Studio 59323, Inbucket 59324, analytics 59327, pooler 59329; app 3590. Checked free against every worktree's `supabase/config.toml` (543xx, 553xx, 563xx, 573xx, 583xx in use) and `netstat` (nothing on 5932x or 3590). No stack started.
- Reservations sent to the Phase 3 session (message queued, not yet confirmed read): migrations `2026112000NNNN_grants_writer_<topic>.sql`; error codes GR100-GR149; `grant_jobs_kind_check` re-created later as Phase 3's full list plus `watch_page` plus Phase 4's four kinds; sync points S1 (Task 15), S2 (Gate 3C), S3 (Task 51).
- Stage 1 deliverables written: spec, contract, plan. No code, no migration, no test run. No `npm install` in this worktree yet.
- Found Phase 5 (session local_309f1484, branch `claude/grant-operations-p5`, commit 287e2713) with contracts v1.0 (`docs/superpowers/specs/2026-11-16-grant-platform-contracts-v1.md`, read-only). Phase 5 had already adopted Phase 4's reservations (20261120, GR100-GR149) and records Phase 3 at GR029-GR099. Reconciled the Phase 4 docs with C-1 and C-2 (commit a6f14cc1): Phase 4 now ends at `client_review` ("Release to the client", owner or admin); `client_review` to `ready_to_submit` is Phase 5's; the client package is stored once as a `platform_export` grant document (never read for facts, Phase 4 trigger) so Phase 5 can register those bytes; `registerVersion` is wired by Phase 5's bridge because Phase 5 merges last. Acknowledgement and two requests (R-a: Phase 4 owns `client_review` to `drafting`; R-b: Phase 4 never writes `prep_track`) are in contract §12. Request A4 to Phase 3 (list `platform_export` in its never-read rule) is in contract §8.3.
- Docker project id for this worktree: `AI_CRM_Platform_GrantWriter`.
- Status at stage 1: waiting for Renan's review and approval of the plan.

## 2026-11-17: build go-ahead

- Go-ahead (03:4xZ): the starting session relayed Renan's words, "have all sessions just create what they need to and build using their best judgement on how to do things. I will look at all of it when i wake up". Building now without an approval stop; open owner questions take the spec §22 defaults, recorded as changeable. Still binding: no push, merge, deploy, staging or main; Phase 3 code is not ours; fixtures never submission-ready; machine and lock rules.
- Coordination settled: Phase 3 confirms GR up to GR048 (stays below GR100) and its post-Task-2 list values (`watch_page` held, `reviewer_feedback` Task 39, `vault_access_log.reason` `grant_page_read` near Task 51). Phase 5 at 20261125, GR500-GR599, 603xx/3600. Phase 4 keeps 20261120, GR100-GR149, 593xx/3590.
- Setup: `supabase/config.toml` set to 593xx, app 3590, project id `AI_CRM_Platform_GrantWriter`, marked `skip-worktree` (never committed).
- Ruling R0-a: `npm ci` runs without the e2e lock — the task's machine rules and Phase 5 C-7 lock only full e2e, `supabase start`, `test:db` and `test:int`; the plan's stricter line copied Phase 3's — cost if wrong: one install's disk load beside another session's run.
- The lock has named "release-1 R10.7 s01-npm-ci 2026-11-16T23:37:42Z" for 4 h (release-1 node_modules last written 18:42Z); asked the starting session whether it is stale. Not removed: not ours.
- Ruling R0-b: while the lock blocks the database, run the pure tasks first, in this order: 2, 5, 8, 16, 19, 20; then the database tasks from 1 in plan order once the stack can start — cost if wrong: none, these tasks share no files with the database tasks except types they define.
- Ruling R0-c: Task 3's seed helpers are in `scripts/seed-grants-fixtures.ts` (`npm run seed:grants`); the plan's `scripts/seed-grants.ts` is a slip — cost if wrong: none.
- Ruling R0-d: every task that adds a table also appends it to the table lists of `supabase/tests/rls.test.sql` and `schema.test.sql` in a `-- Phase 4` block (Phase 5 C-6) — cost if wrong: a failing schema test the task would catch anyway.

### Pre-flight scan (pairs that share a file or interface)

| Tasks | Shared | Found |
|---|---|---|
| 1 / 6, 10, 15, 17 | `handlers.ts` stubs replaced | consistent |
| 2 / 3 | `refsOf` vs `private.grant_writer_refs_of` | consistent (equality test in 3) |
| 3 / 26 | `grant_writer_input_take` re-created | consistent |
| 4 / 23 | `grant_writing_stage_move` re-created | consistent |
| 5 / 6 | `Skeleton` into `grant_plan_build` | consistent |
| 8 / 9 / 10 | `checkDraft`, case table, structural SQL | consistent |
| 10 / 11 | `WriteAction` union, edit rules | consistent |
| 8 / 14 | budget lines as plain arrays in `ctx` | consistent (8 is pure) |
| 16 / 17 | `practiceScore` and its SQL twin | consistent |
| 19, 20 / 21 | `DocBlock` | consistent |
| 21 / 22 / 23 | `Manifest`, `storeClientPackage`, release | consistent after the Phase 5 reconciliation |
| 3 | seed helper path | slip, ruling R0-c |
| every table task | rls/schema test lists | not named in plan, ruling R0-d |
