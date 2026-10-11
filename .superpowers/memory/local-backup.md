---
name: local-backup
description: "Renan wants an always-current backup of the Trifecta CRM repo on his own PC, not only on GitHub"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 1b2f91e6-6b8c-4d5f-a02a-c718b0e02e9d
  modified: 2026-10-09T03:04:27.102Z
---

Renan (2026-10-08): "just always make sure we have a backup here on my pc".

Set up 2026-10-08: `.git/hooks/post-commit` and `.git/hooks/post-merge` (local, not versioned) write `C:\Users\Renan\Desktop\AI CRM Platform Backups\trifecta-crm-YYYY-MM-DD.bundle` (`git bundle --all`, every branch) and `sdd-ledgers-YYYY-MM-DD.tgz` (the git-ignored `.superpowers/` ledgers) after every commit or merge. Restore: `git clone <bundle> <folder>`.

**Why:** GitHub is off-site; he wants a copy on his machine that does not depend on the working folder.

**How to apply:** Keep the hooks in place; if `core.hooksPath` or a hook manager (husky) is ever added, carry the backup step over. Uncommitted work is not in the bundle, so commit finished work promptly. Never delete the backups folder. Related: [[ai-crm-platform-decisions]].
