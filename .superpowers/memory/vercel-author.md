---
name: vercel-author
description: "Vercel (Hobby) deploys only commits authored by Renan; a release to main needs Renan's own commit on top"
metadata:
  node_type: memory
  type: project
  modified: 2026-10-12
---

2026-10-12: the E1 release push to main (commits authored "Claude") was refused by Vercel ("Error"); production kept serving the previous deployment. Fix: Renan pushed an empty commit authored by himself on top of main (`git commit --allow-empty -m "deploy automation engine"`, from his Staging worktree), and Vercel built it.

**Why:** Vercel's Hobby plan deploys a private repo's commits only when the Git author is the account owner.

**How to apply:** every release to main ends with Renan's own commit (give him the 5 PowerShell lines), or Renan moves to Vercel Pro (needed before real clients anyway). Every release gate also runs `npm run build` (the E1 gate had not). Related: [[staging-hosting]].
