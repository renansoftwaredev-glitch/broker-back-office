# First message for a new cloud session (copy everything inside the fence)

```
Continue building the Trifecta CRM (Next.js 16 + Supabase) in repo renansoftwaredev-glitch/trifecta-crm.

FIRST: git checkout feat/automation-engine. Work only on that branch. Never commit to main.

Read, in this order:
1. .superpowers/HANDOFF.md (current state, what is waiting on me, the cloud setup notes)
2. .superpowers/memory/*.md (my standing notes)
3. The ledger: .superpowers/sdd/2026-10-09-automation-engine/progress.md. Rulings are EN1 onward; its LAST lines are the current step.
4. The build method: .claude/skills/subagent-driven-development/SKILL.md. Use it fully: a fresh implementer subagent per task, a task review, fix rounds, a re-review, and a "Task N: complete" line in the ledger. Never re-dispatch a task that has a "Task N: complete" line. Build review packages with git diff excluding .superpowers/ and .claude/.

BUILD ORDER (Ruling EN99): 21, 22, 81, 23, then texting 27, 28, 29, 70, 82, 58, 30, then calls 83, then payments 24, 25, 26, 69, then 31–33, 71, 34–38, 72, 39–57, 59–66. Each connector task starts with a "Verify first" check against the provider's official docs (a read-only research subagent), as Tasks 20 and 21 did.

ENVIRONMENT CHECK, before any implementer runs (details in HANDOFF.md):
- Start Docker (service docker start, or dockerd). If Docker Hub answers 429, pull the missing image from mirror.gcr.io and tag it with its Docker Hub name.
- npm ci
- npx supabase start (local ports 553xx; app on 3100; GHL mock on 4699)
- Write a LOCAL-ONLY .env.local from `npx supabase status` (never my real keys), including APP_URL=http://localhost:3100, GHL_MOCK_PORT=4699, MAILPIT_URL=http://127.0.0.1:55324, and random WORKER_SECRET and VAULT_KEK_V1.
- npx playwright install chromium
If an image pull or download is blocked, tell me the exact domain to allow under Custom network access. Do not build without a working local database.

MY RULES:
- Never read .env.local or .demo/login.md. Keys go only into Vercel or a terminal, typed by me.
- Ask me before: pushing to main, any staging db push, any merge, and anything irreversible or account-related. Pushing feat/automation-engine as steps finish is fine.
- Vercel (Hobby) only deploys commits authored by me: a release to main needs my own commit on top (I push an empty "deploy" commit from my PC).
- Never run tests with --linked/--db-url against hosted. Never run "supabase config push".
- Never "git add -A"; stage by path. Never stage docs/design/slogan-options.png, docs/screenshots/ or scripts/walkthrough/.
- Migrations only via "npx supabase migration new". Never edit a committed migration. Re-create functions from their NEWEST bodies, with grants restated.
- No AI or tool names in client-facing funding/credit text. Never copy GHL branding or wording.
- Numbers must be facts: sourced, or labelled as estimates.
- Credit repair is on hold; the demo is funding-only.
- No reports to other sessions.
- Keep going without check-ins and decide things yourself; log every decision in the ledger as "Ruling: <what> — <why> — <cost>".
- Talk to me in plain, short words, step by step whenever I must click something.
- Run "npm run demo:reset" after tests that run the matcher or e2e.
- Push feat/automation-engine after each completed task, so nothing is lost if the session ends.

MERGE CHECKLIST (also in the ledger): each release to main is cut on its own branch from feat/automation-engine: drop .superpowers/ and .claude/skills/subagent-driven-development, revert dca4a38 (the local port config), re-stamp any engine migration that sorts before main's newest, run the full gate including `npm run build`, then follow docs/go-live.md §9 with me.
```
