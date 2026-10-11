---
name: engine-parallel
description: "Automation engine is built in parallel with funding in its own worktree, stack and ports"
metadata:
  node_type: memory
  type: project
  originSessionId: 02a66ef7-fe82-4205-b039-f55a14c55154
  modified: 2026-10-10T15:07:14.708Z
---

Renan 2026-10-10 asked for the automation engine to be built at the same time as the funding pack.

- Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine` (from feat/funding-credit 0c332b0 + docs/automation-plan-gaps).
- Ledger: `C:\Users\Renan\Desktop\AI CRM Platform\.superpowers\sdd\2026-10-09-automation-engine\progress.md` (kept in the main checkout because the backup hook bundles only that `.superpowers`). Rulings EN1–EN8 there.
- Own local Supabase stack (project_id `AI_CRM_Platform_Engine`, ports 553xx), app port 3100, GHL mock 4699. The commit "chore(local): engine worktree ports" must be reverted before the engine merges to main.

**Why:** Renan wants automations sooner; both builds must not share a database or ports.

**How to apply:** never run supabase commands for one checkout from the other folder; merge main into the engine branch after funding merges. Related: [[handoff]], [[keep-going]].
