# PC session context (2026-10-12, new account) — overrides cloud-context.md and the "Context" paths in dispatch-common.md / review-common.md

The build moved back from the cloud container to Renan's Windows 11 PC (new Claude account). Everything else in dispatch-common.md / review-common.md still binds.

- Engine checkout: `C:\Users\Renan\Desktop\AI CRM Platform Automations` (Git Bash path `/c/Users/Renan/Desktop/AI CRM Platform Automations`), branch `feat/automation-engine`. Work in place; do not switch branches. Shells: Git Bash (POSIX) and PowerShell 5.1.
- Its stack: project `AI_CRM_Platform_Engine`, API 55321, DB 55322, Mailpit 55324; app on 3100; GHL mock 4699. Already running in Docker Desktop — never `supabase stop`, never start another stack from this folder.
- A SECOND checkout runs at the same time: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\delete-client` (branch feat/delete-client) on project `AI_CRM_Platform` (543xx, app 3000, mock 4599). Never run commands there or touch its stack, ports or files.
- `.env.local` exists (local-only values written by the controller, incl. MAILPIT_URL and a local LINK_TOKEN_SECRET). Never read, print or stage it. Never read or touch `.env.local.pc-backup` (Renan's earlier file).
- E2E: Playwright's pinned Chromium is installed in the default location; run `npx playwright test <spec>`.
- After tests that run the matcher or e2e: `npm run demo:reset`. After a `db reset`: `npm run demo:seed`.
- Commit messages end with exactly one trailer line: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never stage anything under `.superpowers/`, `.claude/`, `docs/design/slogan-options.png`, `docs/screenshots/` or `scripts/walkthrough/`. Never `git add -A`. Never push (the controller pushes).
- Commit each green part at once (a session can end without warning; uncommitted work is lost).
