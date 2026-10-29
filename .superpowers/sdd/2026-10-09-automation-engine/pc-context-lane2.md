# Lane 2 context (2026-10-13; Ruling EN165) — overrides pc-context.md for lane-2 tasks

A second build lane runs beside the main engine checkout so two tasks build at once.

- Lane-2 checkout: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2` (Git Bash `/c/Users/Renan/Desktop/AI CRM Platform Worktrees/lane2`), branch `feat/lane2`. Work only there; do not switch branches.
- Its stack: project `AI_CRM_Platform_Lane2`, API 56321, DB 56322, Mailpit 56324; app on 3200; mocks GHL 4799, Google 4798, Twilio 4797, Resend 4796, Stripe 4795, Authorize.net 4794, Calendly 4793 (all set in its `.env.local`). Already running — never `supabase stop`, never start another stack.
- The main engine checkout (`C:\Users\Renan\Desktop\AI CRM Platform Automations`, 553xx, app 3100, mocks 4695–4699) is another lane building at the same time: never run commands there, touch its files, its stack or its ports. Never touch the other folders under `AI CRM Platform Worktrees\` (delete-client, video) or ports 543xx/3000.
- `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` carry local-only port edits marked skip-worktree: never stage, commit or revert them.
- `.env.local` holds local-only test values written by the controller. Never read, print or stage it. Never read `.demo/login.md`.
- E2E: `npx playwright test <spec>` (reads APP_URL and the mock ports from .env.local). Integration with NODE_OPTIONS=--max-old-space-size=4096; the e2e with NODE_OPTIONS unset (EN474: a 4 GB heap makes `next dev` restart near the end of the whole e2e).
- After tests that run the matcher or e2e: `npm run demo:reset`. After a `db reset`: `npm run seed:packs` then `npm run demo:seed`.
- Migrations: only via `npx supabase migration new`. Do not re-create any function the main lane is changing at the same time; if your task must re-create a shared function, stop and say so in the report (BLOCKED) instead.
- Commit messages end with exactly one trailer line: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never stage anything under `.superpowers/`, `.claude/`, `docs/design/slogan-options.png`, `docs/screenshots/` or `scripts/walkthrough/`. Never `git add -A`. Never push (the controller pushes and brings lane-2 commits onto feat/automation-engine).
- Commit each green part at once.
- Ledger (reports, briefs) stays in the main checkout: `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine` (LEDGER). Write reports there by absolute path.
