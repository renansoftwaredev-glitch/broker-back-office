---
name: cloud-build
description: "Since 2026-10-11 the engine build runs in Claude Code cloud sessions, not on Renan's PC; how the container is set up and what goes wrong"
metadata:
  node_type: memory
  type: project
  modified: 2026-10-12
---

From 2026-10-11 the automation engine is built in a Claude Code cloud session (Linux container) on branch `feat/automation-engine`; the ledger and these memory notes travel inside the branch under `.superpowers/` (force-added; dropped from every release to main).

**Container facts (2026-10-12):**
- The container restarts without warning: Docker stops and running subagents die. After a restart: `service docker start` (or `dockerd`), `npx supabase start`, then re-dispatch any lost agent. Agents must commit each green part at once.
- Docker Hub rate-limits (429): pull the missing image from `mirror.gcr.io/<same path>` and `docker tag` it with its Docker Hub name.
- Network: Renan set the environment to Custom with the default list plus `developers.google.com`, `support.google.com`, `cloud.google.com`, `cdn.playwright.dev`.
- The cloud checkout has no real `.env.local`: the controller writes a LOCAL-only one from `npx supabase status` (APP_URL http://localhost:3100, GHL_MOCK_PORT 4699, MAILPIT_URL http://127.0.0.1:55324, random WORKER_SECRET and VAULT_KEK_V1).
- Renan's interrupt of a tool call also stops running subagents; restart them only when he says so.

**How to apply:** follow `.superpowers/HANDOFF.md` and `.superpowers/NEW-SESSION-PROMPT.md`. Related: [[handoff]], [[vercel-author]].
