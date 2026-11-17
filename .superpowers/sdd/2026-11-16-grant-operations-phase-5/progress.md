# SDD ledger — plan: docs/superpowers/plans/2026-11-16-grant-operations-phase-5.md

Spec: docs/superpowers/specs/2026-11-16-grant-operations-phase-5-design.md. Plan: docs/superpowers/plans/2026-11-16-grant-operations-phase-5.md. Dependency map: docs/superpowers/specs/2026-11-16-grant-operations-phase-5-dependencies.md. Contracts: docs/superpowers/specs/2026-11-16-grant-platform-contracts-v1.md (v1.0, proposed).

- 2026-11-16: Worktree `.claude/worktrees/grant-operations-p5`, branch `claude/grant-operations-p5`, base 94131345 (Phases 1–2 gate rerun green; Phase 3 Task 1 started from it). Main is an ancestor of the base.
- Inspection: Phases 1–2 spec and the applications, workspaces, retention and notify migrations at the base; the Phase 3 spec (§2, §4.7, §4.9, §13.3, §14, §18, §19), its global constraints and ledger tail (Task 15 in fix round 1); CRM tasks, pipelines and deals, notifications, document links and their reminder task, authorizations, the signing system, the vault columns. Phase 4 had no worktree yet.
- Ruling P5-1: Phase 5 adds no value to any closed list Phase 3 widens (P3 §4.9). New kinds of things get new tables. — cost if wrong: merge conflicts in shared check constraints.
- Ruling P5-2: version fingerprint = SHA-256 of the stored (encrypted) object, computed by the server; no plaintext read, so no new `vault_access_log.reason` (a Phase 3 closed list). Rests on stored objects being write-once (CODE CHECK in plan Task 4). — cost if wrong: a fingerprint that does not pin the file.
- Ruling P5-3: milestones are CRM tasks; the task is the source of truth for due time, assignee and done. Task titles carry no workspace data. — cost if wrong: duplicate due dates.
- Ruling P5-4: the application's stage stays the only pipeline; no mirror deals. — cost if wrong: Renan expects deals; added later as a link.
- Ruling P5-5: the outside track gives Phase 5 real use before Phase 4; a live grant needs ELIGIBLE, a test-data grant may start at NEEDS VERIFICATION (fixture grants can never be ELIGIBLE, GR047) and every row it makes is test data. — cost if wrong: Q5 to Renan.
- Coordination 2026-11-16: proposal sent to Phase 4 (`local_0c9c4221-…`, queued) and Phase 3 (`local_95e7ed6a-…`, delivered): migrations P3 20261115, P4 20261117, P5 20261120; codes P3 GR029–GR399, P4 GR400–GR499, P5 GR500–GR599; P5 ports 603xx and app 3600; stage ownership C-1; version handoff C-2. Replies pending.
- Stage 1 documents committed at 6105938c.
- Phase 3 reply: no collision; Phase 3 stays below GR100 (at GR048), moves only strategy stages. Phase 4 had already reserved migrations 2026112000NNNN and GR100–GR149. Ruling P5-6: Phase 5 migrations move to 20261125NNNN00; codes stay GR500–GR599. — cost if wrong: renaming files before merge.
- Starting session relayed Renan (2026-11-16): "have all sessions just create what they need to and build using their best judgement"; he reviews in the morning. Ruling P5-7: build stage 1 now with the §17 defaults (Q1 client submits, Q2 email counts, Q3 offsets 14/7/4/2, Q4 no client auto-reminders, Q5 outside track on, Q6 analytics owners and admins), each recorded as changeable.
- Ruling P5-8: the lock rule follows the task's own words: the machine-wide lock serializes full e2e runs; targeted e2e runs with 1 worker and no lock; integration never beside an e2e run. npm ci, supabase start and test:db on this worktree's own stack (603xx) take no lock. The plan's stricter copy from Phase 3 is corrected. At 03:40Z release-1 held the lock and ran e2e; Automations ran e2e too.

## Pre-flight conflict scan (controller, 2026-11-17)

| Tasks | Produces → consumes | Found |
|---|---|---|
| 1 → 7, 9, 10 | `private.grant_ops_stage_guard` re-created three times | Each re-creation must keep every earlier rule (full body). Constraint already says so; carried into each brief. |
| 1 → all | audit labels for all of spec §8 added in Task 1 | labels.test requires lists equal: later tasks use, never add. Clean. |
| 2 → 5, 9, 11 | `grant_milestone_add`, milestone tasks | Task 9 calls it inside a definer as the staff caller: role check holds. Clean. |
| 2 (self) | spec §5.9 lists a `title` argument; plan derives the task title from the kind | Conflict (Ruling PF-1). |
| 3 → 4, 5, 11 | checklist SQL twin used by GR516 and reminders | Clean. |
| 4 → 6 | internal approval vs the outside move `drafting → client_review` | Spec §9.7 says internal approval moves the outside track to client_review; plan Task 6 adds an explicit move. Conflict (Ruling PF-2). |
| 4 → 7 | "version not internal_approved" code | Plan Task 7 says GR505; spec GR518 fits ("Approve this version inside the agency first"). Ruling PF-3. |
| 5 → 7 | Task 5's test "client approval waiting 3 days" needs `grant_client_approvals` (Task 7) | Ordering defect (Ruling PF-4). |
| 7 → 8 | `grant_client_approval_record` checks the signing request | Task 8 may re-create it with full body. Clean. |
| 9 → 10 | submission id for outcomes | Clean. |
| 10 (self) | closeout calls `grant_retention_assign` (owner or admin) and closeout is owner or admin | Clean; CODE CHECK in Task 10. |
| 11 → 14 | `tests/fixtures/grants/phase4/export.json` made in 11, used in 14 | Clean ("if Task 11 did not"). |
| 12, 13 | invoker read functions under RLS | Clean. |
| Every task (self) | tests vs code, files created vs touched | Tasks 1–15 agree with themselves except the rows above. |

- Ruling PF-1: a milestone gets an optional `label` (≤ 200 characters, sensitive guard) on `grant_milestones`, shown only on Phase 5 pages; the CRM task title stays "Grant milestone: <kind words>" — spec §5.2 forbids workspace data in client-wide task titles, and a free title would let staff type the grant name there — cost if wrong: staff see generic titles in the CRM task list.
- Ruling PF-2: `grant_version_internal_approve` on an outside-track application at `drafting` moves it to `client_review` with an event (spec §9.7). Task 6 provides only the start move (→ `drafting`); its `client_review` target is dropped — cost if wrong: one more explicit button later.
- Ruling PF-3: recording a client approval on a version that is not `internal_approved` raises GR518 — clearer words than GR505 — cost if wrong: a code number.
- Ruling PF-4: the "client approval waiting" reminder and its test move from Task 5 to Task 7, which re-creates `grant_ops_daily` with its full body — cost if wrong: none.
- Task 0: worktree env: config.toml ports 603xx (skip-worktree), .env.local generated for this worktree only, npm ci done, stack started (second try; first hit a transient bind error on 60324), demo and grant seeds running. Baseline typecheck/lint/unit running.
- Task 1: BASE ef06849b, implementer dispatched (opus).
- Baseline (ef06849b): typecheck clean, lint clean, unit 11,324/11,327: known P5 demo-safety 2 (config.toml port reads; this worktree's 603xx config makes them fail as in other worktrees) + sam-listings page test (the known load timeout; Phase 3 ledger notes it passes alone).
- Contracts v1.1 (2026-11-17): Phase 4 acknowledged C-1, C-2, C-5 to C-8 with R-a (owns client_review -> drafting on the platform track) and R-b (never writes prep_track); both accepted. Ruling P5-9: a version registered from Phase 4's owner/admin "Release to the client" counts as internal_approved in bridge B4 — the release already is an owner's or admin's approval — cost if wrong: one missing second approval on platform versions. Phase 4 ports 593xx, 3590. Commit after Task 1 finishes (avoid index race with the implementer).
