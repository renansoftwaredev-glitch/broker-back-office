# Grant writer Phase 4: progress ledger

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
- Status: waiting for Renan's review and approval of the plan. Nothing is implemented before it.
