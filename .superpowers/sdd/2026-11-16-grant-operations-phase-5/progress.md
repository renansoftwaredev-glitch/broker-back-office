# SDD ledger: grant platform Phase 5, agency operations (stage 1)

Spec: docs/superpowers/specs/2026-11-16-grant-operations-phase-5-design.md. Plan: docs/superpowers/plans/2026-11-16-grant-operations-phase-5.md. Dependency map: docs/superpowers/specs/2026-11-16-grant-operations-phase-5-dependencies.md. Contracts: docs/superpowers/specs/2026-11-16-grant-platform-contracts-v1.md (v1.0, proposed).

- 2026-11-16: Worktree `.claude/worktrees/grant-operations-p5`, branch `claude/grant-operations-p5`, base 94131345 (Phases 1–2 gate rerun green; Phase 3 Task 1 started from it). Main is an ancestor of the base.
- Inspection: Phases 1–2 spec and the applications, workspaces, retention and notify migrations at the base; the Phase 3 spec (§2, §4.7, §4.9, §13.3, §14, §18, §19), its global constraints and ledger tail (Task 15 in fix round 1); CRM tasks, pipelines and deals, notifications, document links and their reminder task, authorizations, the signing system, the vault columns. Phase 4 had no worktree yet.
- Ruling P5-1: Phase 5 adds no value to any closed list Phase 3 widens (P3 §4.9). New kinds of things get new tables. — cost if wrong: merge conflicts in shared check constraints.
- Ruling P5-2: version fingerprint = SHA-256 of the stored (encrypted) object, computed by the server; no plaintext read, so no new `vault_access_log.reason` (a Phase 3 closed list). Rests on stored objects being write-once (CODE CHECK in plan Task 4). — cost if wrong: a fingerprint that does not pin the file.
- Ruling P5-3: milestones are CRM tasks; the task is the source of truth for due time, assignee and done. Task titles carry no workspace data. — cost if wrong: duplicate due dates.
- Ruling P5-4: the application's stage stays the only pipeline; no mirror deals. — cost if wrong: Renan expects deals; added later as a link.
- Ruling P5-5: the outside track gives Phase 5 real use before Phase 4; a live grant needs ELIGIBLE, a test-data grant may start at NEEDS VERIFICATION (fixture grants can never be ELIGIBLE, GR047) and every row it makes is test data. — cost if wrong: Q5 to Renan.
- Coordination 2026-11-16: proposal sent to Phase 4 (`local_0c9c4221-…`, queued) and Phase 3 (`local_95e7ed6a-…`, delivered): migrations P3 20261115, P4 20261117, P5 20261120; codes P3 GR029–GR399, P4 GR400–GR499, P5 GR500–GR599; P5 ports 603xx and app 3600; stage ownership C-1; version handoff C-2. Replies pending.
- Stage 1 documents written and committed. Waiting for Renan's review of the spec (questions Q1–Q6). No code until he approves.
