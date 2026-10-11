# Engine Task 0: run beside the funding checkout (setup, not in the plan)

Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine` (BASE 1bebacf). The main checkout `C:\Users\Renan\Desktop\AI CRM Platform` (branch feat/funding-credit) keeps building at the same time, using local Supabase on ports 543xx (project_id `AI_CRM_Platform`), the app on port 3000, the GHL mock on 4599 and Mailpit on 54324. **Never stop, reset or touch that stack or that checkout.**

Goal: this worktree gets its own local Supabase stack, app port and mock ports, so both checkouts can run every suite at the same time without colliding. Rulings EN5–EN6 in `progress.md` (this folder) are the authority.

## Part A — permanent change, defaults unchanged (this merges to main later)
Commit: `chore(test): local ports come from the environment, defaults unchanged`
1. **App URL in e2e.** One exported constant (for example in a small `tests/e2e/app-url.ts`, or an existing shared e2e helper if one fits): `APP_URL = process.env.APP_URL ?? "http://localhost:3000"`. Use it in `playwright.config.ts` (`use.baseURL`, `webServer.url`) and replace every literal `http://localhost:3000` in `tests/e2e/*` (cookies' `url`, origin checks, the `/d/` URL regex — build the regex from `APP_URL` with escaping). The dev server port follows `PORT` (Next.js `next dev` reads `PORT`); make sure the webServer command gets it (Playwright merges `process.env` into `webServer.env`; check the Next.js 16 docs in `node_modules/next/dist/docs/` for the CLI port flag/env and say what you found).
2. **GHL mock port.** `tests/e2e/mock-ghl.ts:16` `GHL_MOCK_PORT = Number(process.env.GHL_MOCK_PORT ?? 4599)` (validate it is an integer port, else throw).
3. **Mailpit** is already `process.env.MAILPIT_URL ?? ...` in `tests/e2e/users.ts:842` and `tests/integration/invite.test.ts:20` — leave as is.
4. **Local-only demo guard.** `scripts/seed-demo.ts`, `scripts/add-member.ts` and the guard tested by `tests/unit/scripts/demo-safety.test.ts` allow only `http://127.0.0.1:54321` / `http://localhost:54321`. Let the allowed API port come from `LOCAL_SUPABASE_API_PORT` (default 54321). Keep every other rule exactly (http only, local host only, a URL with a host). Add test rows: the default port still passes, another port passes only when the env names it, a hosted https URL still fails whatever the env says, a non-integer env value is refused.
5. Unit and integration tests that build `new Request("http://localhost:3000/...")` make no network call — leave them.
6. `grep` once more for `3000`, `4599`, `5432[0-9]` in `src/`, `scripts/`, `tests/`, `supabase/migrations/` and `supabase/seed*`: anything that is a real local network address gets the same treatment; report each hit and what you did.

## Part B — temporary commit, reverted before the engine merges to main
Commit: `chore(local): engine worktree ports` (exact subject; the final review searches for it)
- `supabase/config.toml`: `project_id = "AI_CRM_Platform_Engine"` and every local port moved from 543xx to 553xx (api 55321, db 55322, shadow/pooler/studio/smtp/analytics/inspector — every port key in the file; list them in the report). Change nothing else in the file.

## Part C — local only, never committed
- Create `.env.local` in THIS worktree from scratch (do not copy or read the main checkout's `.env.local`). Values: `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55321`; `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SERVICE_ROLE_KEY` from `npx supabase status -o env` run in this worktree after start; `WORKER_SECRET` and `VAULT_KEK_V1` freshly random (local test values only; `VAULT_KEK_V1` = 32 random bytes base64); `GHL_BASE_URL=` empty; `APP_URL=http://localhost:3100`; `PORT=3100`; `GHL_MOCK_PORT=4699`; `MAILPIT_URL=http://127.0.0.1:55324`; `LOCAL_SUPABASE_API_PORT=55321`. Confirm `git check-ignore .env.local` ignores it. Never print the keys in the report.
- Run `npx supabase start` in this worktree. Confirm with `docker ps` that two stacks run (`AI_CRM_Platform` and `AI_CRM_Platform_Engine`) and the funding stack was untouched.

## Verify (in this worktree, with the funding stack still running)
`npm run gen:types && npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`, then `npm run demo:reset`. Record pass counts per suite. If `gen:types` changes `src/` types, that means the stack differs from the funding one — investigate before committing. Root-cause any failure; never just re-run. CPU is shared with the funding checkout's runs, so a timing failure must be shown to be timing (trace) before it is called a flake.

## Rules
- Never read the main checkout's `.env.local` or `.demo/login.md`. Never use `--linked`, `--db-url`, `supabase config push`, or touch the hosted project or the `AI CRM Platform Staging` worktree.
- Stage files by path; never `git add -A`. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Do not push.
- No subagents. No cross-session reports or messages.
- Report to `task-0-report.md` in this folder (`C:\Users\Renan\Desktop\AI CRM Platform\.superpowers\sdd\2026-10-09-automation-engine\`): every file changed, the config.toml port list, grep hits, the env var names (not values) in `.env.local`, docker ps container prefixes, suite counts, concerns. Reply with only: status, commits, one-line test summary, concerns.
