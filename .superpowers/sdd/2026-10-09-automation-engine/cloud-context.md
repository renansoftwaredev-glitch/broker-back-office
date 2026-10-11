# Cloud session context (2026-10-11) — overrides the "Context" paths in dispatch-common.md and review-common.md

The build moved from Renan's PC to a Linux cloud container. Everything else in dispatch-common.md / review-common.md still binds.

- Checkout: `/home/user/trifecta-crm`, branch `feat/automation-engine`. Work in place; do not switch branches. The Windows paths in older files mean this checkout.
- There is NO second checkout here. The local stack is this checkout's own: project `AI_CRM_Platform_Engine`, API 55321, DB 55322, Mailpit 55324; app on 3100; GHL mock on 4699. It is already running — never `supabase stop`, never start a second stack.
- `.env.local` exists (local-only values written by the controller, MAILPIT_URL=http://127.0.0.1:55324 included). Never read it, print it, or stage it.
- E2E: the pinned Chromium download is blocked here. Run Playwright with the pre-installed browser:
  `PLAYWRIGHT_BROWSERS_PATH=/tmp/claude-0/-home-user-trifecta-crm/0ac5b8fd-0633-5ab4-b180-3d15f7b7605c/scratchpad/pw npx playwright test <spec>`
  (Chromium 141 under Playwright 1.64; a failure that looks browser-specific is a concern to report, not a reason to change code).
- After tests that run the matcher or e2e: `npm run demo:reset` (Renan's rule). After a `db reset`: `npm run demo:seed`.
- Commit messages end with these two lines (instead of the single line in dispatch-common.md):
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
  `Claude-Session: https://claude.ai/code/session_01Tggy8uDATubr23iE3a9yiM`
- Never stage anything under `.superpowers/`, `.claude/`, `docs/design/slogan-options.png`, `docs/screenshots/` or `scripts/walkthrough/`. Never `git add -A`. Never push (the controller pushes).
