---
name: handoff
description: START HERE in a new session — the build handoff file and the engine ledger that drive all current work
metadata:
  node_type: memory
  type: project
  modified: 2026-10-12
---

Read, in order:
1. `.superpowers/HANDOFF.md` (in the repo, branch `feat/automation-engine`): where everything is, the status, the hard rules, what waits on Renan, and the cloud setup.
2. `.superpowers/sdd/2026-10-09-automation-engine/progress.md`: the engine's SDD ledger, rulings EN1 onward. Its last lines are the current step.

As of 2026-10-12:
- **Staging runs the engine's phase E1:** main 30ab6cc, which is the release 9184fbb plus Renan's deploy commit. The engine is on, with engine_url set, and pack v2 is seeded.
- **On feat/automation-engine:** Tasks 1–20 and 67, 68, 73–80 are complete. Task 21 (Gmail) is next. Its brief, verify and carries files are ready; its first implementer was stopped.
- **A Delete client side feature** is on branch `feat/delete-client`. Its release needs Renan's db push and his deploy commit.
- **The build runs in a cloud session** (see [[cloud-build]]).

**Why:** a new session or account has no memory of the old conversation. The files do.

**How to apply:** resume with the subagent-driven-development skill. Never re-dispatch a task that has a "complete" line. Related: [[keep-going]], [[vercel-author]], [[build-order-2026-10-12]], [[staging-hosting]].
