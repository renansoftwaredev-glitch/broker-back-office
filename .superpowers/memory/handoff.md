---
name: handoff
description: START HERE in a new session — the build handoff file and the ledger that drive all current work
metadata:
  node_type: memory
  type: project
  originSessionId: 1b2f91e6-6b8c-4d5f-a02a-c718b0e02e9d
  modified: 2026-10-11T09:01:44.623Z
---

On 2026-10-10 Renan moved the Trifecta CRM build to a new Claude account. Read these before doing anything:

1. `C:\Users\Renan\Desktop\AI CRM Platform\.superpowers\HANDOFF.md`: where everything is, the status, the hard rules, and what is waiting on Renan.
2. `C:\Users\Renan\Desktop\AI CRM Platform\.superpowers\sdd\2026-10-09-funding-credit-pack\progress.md`: the SDD ledger, with task status and rulings FR1–FR55.

**Why:** the old conversation does not carry over to the new account. The files do.

**How to apply:** resume from the ledger with the `subagent-driven-development` skill. Never re-dispatch a task that has a "complete" line. The ledger's last lines are the current step. As of 2026-10-11: funding MERGED (1ff91ae) and live on staging; plans & entitlements MERGED to main 70762bc and on staging (go-live §8 has the plan steps, incl. marking Trifecta AI Agency own); refactor & optimize pass MERGED to main 20282ad and on staging (ledger 2026-10-11-refactor-optimize, RO1–RO13). Engine continues in its worktree (Tasks 1–16 complete, main merged in at e9eec9a; merge checklist + engine.bulk/email_key import_contacts note in its ledger). Three builds run in parallel, each with its own ledger in .superpowers/sdd/: the automation engine (worktree "AI CRM Platform Automations", 2026-10-09-automation-engine), plans & entitlements (main checkout, branch feat/plans-entitlements, 2026-10-10-plans-entitlements), and docs branches docs/plans-entitlements (pricing.md) and docs/industry-research-upgrade (unmerged). Docker Desktop must be running for the local database; start it from `C:\Users\Renan\AppData\Local\Programs\DockerDesktop\Docker Desktop.exe`, then run `npx supabase start`.

Related: [[keep-going]], [[credit-repair-hold]], [[staging-hosting]], [[local-backup]].
