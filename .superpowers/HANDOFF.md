# Handoff — Trifecta CRM build (updated 2026-10-12, for a new Claude account's cloud session)

Read this first, then the engine ledger. Renan, the owner, is moving the build to a new Claude account. Everything lives on GitHub (`renansoftwaredev-glitch/trifecta-crm`): the code, the git history, the ledger and these notes. Only the old conversation stays behind.

## Where everything is
- **GitHub branches:**
  - `main`: live on staging (Vercel production https://trifecta-crm.vercel.app) at **30ab6cc** = the engine's E1 release (9184fbb) + Renan's deploy commit.
  - `feat/automation-engine`: the engine build. Work here. It also carries `.superpowers/` (ledger, memory, these notes) and `.claude/skills/subagent-driven-development` — both are dropped from every release to main.
  - `release/engine-e1`: the E1 release branch (already on main).
  - `feat/delete-client`: the Delete client side feature (see its section below).
  - Docs branches from earlier: `docs/ghl-research`, `docs/pipelines-upgrade-spec`, `docs/audit-tool-plan`, `docs/plans-entitlements`, `docs/industry-research-upgrade`.
- **Staging Supabase:** project ref `uclvrurgjogbrqejpbxr` (us-west-2). Linked ONLY from Renan's PC folder `C:\Users\Renan\Desktop\AI CRM Platform Staging`. Never link anything else; never use `--linked`/`--db-url` from a cloud session.
- **Renan's PC folders:** `C:\Users\Renan\Desktop\AI CRM Platform` (main checkout), `...\AI CRM Platform Automations` (engine worktree), `...\AI CRM Platform Staging` (linked to staging), backups in `...\AI CRM Platform Backups`.
- **Ledger (source of truth):** `.superpowers/sdd/2026-10-09-automation-engine/progress.md` — every task's status and commits, rulings EN1–EN100. Shared rules: `dispatch-common.md`, `review-common.md`, `cloud-context.md` in that folder. Per task: `task-N-brief.md`, `task-N-carries.md`, `task-N-verify.md` (connector tasks), `task-N-report.md`, reviews.
- **Plan:** `docs/superpowers/plans/2026-10-09-automation-engine.md` (82 tasks). Method: `.claude/skills/subagent-driven-development/SKILL.md`.
- **Memory:** `.superpowers/memory/*.md` (index `MEMORY.md`).
- **First message for the new session:** `.superpowers/NEW-SESSION-PROMPT.md`.

## Status on 2026-10-12
- **Released to staging (E1):** the engine core — workflows, builder, templates and gallery, branches/waits/splits, round-robin, bulk add, webhooks in/out, HQ "Workflow failing", "Deal has not moved", Connect Google (Task 20; Gmail sending not yet). Renan ran go-live §9 steps 1–7 (Vercel env, db push, cron check, engine_url, pack v2 seeded). Steps 8–11 (vault-delete re-check, client time zones, tick checks, next-day checks) may still be open — ask him.
- **Engine branch:** Tasks 1–20 and 67, 68, 73–80 complete (each reviewed). Final whole-branch review of E1 done (final-e1/). Re-stamp EN13 done for the E1 migrations.
- **Next: Task 21** (Gmail sending, unsubscribe, review links, alerts). Its `task-21-brief.md`, `task-21-verify.md` (Google's facts) and `task-21-carries.md` (items 1–20, rulings EN95–EN97) are ready. Its first implementer was stopped before committing anything — dispatch a fresh one.
- **Order after 21 (Ruling EN99, Renan 2026-10-12):** 22, 81, 23 → texting 27, 28, 29, 70, 82, 58, 30 → calls 83 → payments 24, 25, 26, 69 → 31–33, 71, 34–38, 72, 39–57, 59–66. Task 27 builds the generic Disconnect (Task 26's interface).
- **Delete client (side feature, Ruling EN100):** see the section below.
- **Funding:** live on staging since earlier; Funding HQ appears inside a client on the Funding pack (Renan creates "Trifecta Funding" as a client). Dave's training video on the lending flow was made from the local demo (14:52; the recording script is not in the repo).

## Waiting on Renan
1. Go-live §9 steps 8–11 for E1, if not done.
2. Delete client release (below).
3. E-signature: build our own "Documents & Contracts" (basic ~2–3 days, full ~1–2 weeks, estimates) in place of the BoldSign task (52)? Suggested timing: after texting and calls.
4. Audit tool: approved (all 5 choices) — timing per roadmap unless he moves it.
5. "For Renan" lists in the plans: Google Cloud production project + verification (when the live domain exists), `LINK_TOKEN_SECRET` in Vercel (Task 21), Twilio/A2P per client (texting), lawyer packet at the end.
6. Vercel Hobby deploys only Renan's own commits: every release to main ends with his empty "deploy" commit (or move to Vercel Pro).

## Hard rules (Renan's)
- Never read `.env.local` or `.demo/login.md`. Keys only in Vercel or a terminal, typed by Renan.
- Ask before: pushing to main, any staging db push, any merge, anything irreversible or account-related. Pushing `feat/automation-engine` as steps finish is fine.
- Never `--linked`/`--db-url` against hosted; never `supabase config push`.
- Never `git add -A`; stage by path. Never stage `docs/design/slogan-options.png`, `docs/screenshots/`, `scripts/walkthrough/`.
- Migrations only via `npx supabase migration new`; never edit a committed migration; re-create functions from their NEWEST bodies with grants restated.
- No AI or tool names in client-facing funding/credit text; never copy GHL branding or wording; numbers are facts or labelled estimates.
- Credit repair on hold; demo is funding-only. No reports to other sessions.
- Keep going without check-ins; log decisions as "Ruling: <what> — <why> — <cost>". Plain, short words; step by step for clicks. `npm run demo:reset` after matcher/e2e tests. Push the engine branch after each completed task.

## Cloud setup for the new account (Renan clicks)
1. claude.ai → connect GitHub (account `renansoftwaredev-glitch`) so the session can open `trifecta-crm`.
2. Create the cloud environment: Network access **Custom**, tick "include the default list" (package managers), and add these Allowed domains: `developers.google.com`, `support.google.com`, `cloud.google.com`, `cdn.playwright.dev`, `mirror.gcr.io`, `storage.googleapis.com`. Leave Network secrets and Environment variables empty.
3. Start a session on repo `trifecta-crm`, then paste the message from `.superpowers/NEW-SESSION-PROMPT.md`.

The session then: starts Docker (if Docker Hub answers 429, pulls the image from `mirror.gcr.io/<path>` and tags it), `npm ci`, `npx supabase start`, writes a LOCAL-only `.env.local` from `npx supabase status`, `npx playwright install chromium`.

## Delete client (side feature, Rulings EN100–EN102) — CURRENT STEP at the move (2026-10-12 ~20:30 UTC)
- Branch `feat/delete-client` on GitHub (from live main 30ab6cc). Built + pre-review fix (EN101 no member hard-delete, EN102 no late messages after Restore). Review: 1 Critical + 1 Important → **fix round 1 was running when the account ran out.**
- Fix round 1 scope (ledger, last lines): C1 re-create `private.money_client_ids()` and `private.vault_client_ids()` from their newest bodies so a grant holder cannot reach a client in Deleted (+ pgTAP before/after Restore); I1 at Restore set aside already-stale deals' stale events; M1 42501 for non-members; M2 `vault_legal_hold_set` refuses a Deleted client's item; M4 Restore message mentions stopped bulk-add batches; M5 FULL gate (whole test:int + whole e2e + `npm run build`).
- New session: `git fetch origin feat/delete-client`, make a separate worktree for it (e.g. `git worktree add ../delete-client origin/feat/delete-client -b feat/delete-client`), revert nothing (it is cut from main: main's 543xx ports), start ITS stack there, check `git log` for "fix round 1" commits; if missing, dispatch a fresh implementer with the scope above + delete-client-brief.md, delete-client-report.md, delete-client-review.md; then a scoped re-review.
- Release (ask Renan first): push the branch; Renan runs `db push` from his Staging folder at `origin/feat/delete-client`; fast-forward main to it; Renan pushes his empty deploy commit (Vercel Hobby); check the `client-purge` cron (go-live note).
- Deferred: M3 (purge leaves unreadable vault files in Storage). Carry → engine: later engine migrations copy client_ids_of / money_client_ids / vault_client_ids / engine functions from the delete-client migrations' bodies.

## Update Renan's PC (one PowerShell block)
Open **PowerShell**, paste the whole block, press Enter. It only pulls from GitHub and copies notes; it never deletes your files, and it stops if a folder has unsaved changes.

```powershell
$main = "C:\Users\Renan\Desktop\AI CRM Platform"
$eng  = "C:\Users\Renan\Desktop\AI CRM Platform Automations"
$mems = @("C:\Users\Renan\.claude\projects\C--Users-Renan-Desktop-AI-CRM-Platform\memory",
          "C:\Users\Renan\.claude\projects\C--Users-Renan-Desktop-AI-CRM-Platform-Automations\memory")

# 1. Engine folder: latest feat/automation-engine
Set-Location $eng
if (git status --porcelain --untracked-files=no) { Write-Host "STOP: the Automations folder has unsaved changes. Tell Claude." ; return }
git fetch origin
git checkout feat/automation-engine
git pull --ff-only origin feat/automation-engine
if ($LASTEXITCODE -ne 0) { Write-Host "STOP: the engine pull failed. Copy the message above to Claude." ; return }

# 2. Main folder: latest main, only if it is on main and clean
Set-Location $main
$branch = git branch --show-current
if ($branch -eq "main" -and -not (git status --porcelain --untracked-files=no)) { git pull --ff-only origin main }
else { Write-Host "Skipped the main folder pull (it is on '$branch' or has unsaved changes)." }

# 3. Build notes into the main folder (adds and updates, never deletes)
robocopy "$eng\.superpowers" "$main\.superpowers" /E /XO /NFL /NDL /NJH /NJS | Out-Null

# 4. Claude memory notes on this PC (adds and updates, never deletes)
foreach ($m in $mems) { if (Test-Path (Split-Path $m)) { New-Item -ItemType Directory -Force $m | Out-Null; Copy-Item "$eng\.superpowers\memory\*.md" $m -Force } }

# 5. Local test database in the engine folder (migration files were renamed; your computer only, never staging)
Set-Location $eng
docker info *> $null
if ($LASTEXITCODE -eq 0) { npx supabase db reset; npm run demo:seed }
else { Write-Host "Docker Desktop is not running: start it, then run in this folder:  npx supabase db reset ; npm run demo:seed" }

Write-Host "Done. Engine folder:" (git -C $eng log -1 --oneline) " Main folder:" (git -C $main log -1 --oneline)
```

## Detailed notes for the next session (read all)

### First 10 minutes — check that GitHub and the files match
1. `git fetch --all --prune`, then compare each branch with GitHub. Each line must show `0 0`:
   - `git rev-list --left-right --count origin/feat/automation-engine...feat/automation-engine`
   - the same for `feat/delete-client`, `release/engine-e1` and `main`.
2. `git log --oneline -15 origin/feat/automation-engine`. The newest commits are ledger commits ("chore(sdd): …"). The last code commit on this branch is 3de20da (EN13 re-stamp) plus the E1 fix wave.
3. `git log --oneline -15 origin/feat/delete-client`. Look for the "fix round 1" commits (C1 money/vault helpers, I1 stale deals). If they are missing, fix round 1 was lost: redo it.
4. `git log --oneline -3 origin/main` must show `30ab6cc deploy automation engine` (Renan's commit) on top of `9184fbb`. If main has moved, read the new commits before doing anything.
5. Compare the ledger's last lines (`.superpowers/sdd/2026-10-09-automation-engine/progress.md`) with what `git log` shows. If they disagree, trust git, and add a ledger line saying what you found.
6. Check that the files the ledger names exist: `ls supabase/migrations | tail -5` on each branch. The engine branch ends with Task 20's `20261012061651_engine_poll_done_keeps_invalid.sql`. The delete-client branch ends with `20261012191004_client_trash_runs.sql`, plus any fix-round-1 migration.

### Environment (cloud container)
- **Docker:** `service docker start` (or `nohup dockerd &`).
  - Subagents may be refused permission to start Docker. The controller starts it.
  - If an image pull gets 429 from Docker Hub: `docker pull mirror.gcr.io/<repo>:<tag>`, then `docker tag mirror.gcr.io/<repo>:<tag> <repo>:<tag>`. This was needed for `supabase/postgres:17.11.0.004` and `postgrest/postgrest:v16.4`.
- **Two local stacks are possible:**
  - the engine branch's stack (config in commit dca4a38: project `AI_CRM_Platform_Engine`, ports 553xx, app 3100, GHL mock 4699);
  - a main-based worktree's stack (project `AI_CRM_Platform`, 543xx, app 3000, mock 4599).
  - Never mix them.
- **`.env.local` (local only).** Write it from `npx supabase status -o json`, with these keys:
  - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (the local default keys);
  - random `WORKER_SECRET` (24 bytes hex) and `VAULT_KEK_V1` (32 bytes base64);
  - `GHL_BASE_URL=`, `APP_URL=http://localhost:3100`, `GHL_MOCK_PORT=4699`, `MAILPIT_URL=http://127.0.0.1:55324`.
  - After writing it, never read it again. Check it by running `npm run demo:reset`: its guard refuses a key that does not match the running stack.
- **Browser:** `npx playwright install chromium` (needs `cdn.playwright.dev` allowed).
- **Worktree `node_modules`:** a symlink breaks Next 16's dev server. Copy it instead (`cp -r`).
- **The container restarts without warning.** Docker stops and subagents die. After a restart: start Docker, `npx supabase start`, `npm run demo:reset`, then re-dispatch lost agents (their uncommitted work is gone). Tell every implementer to commit each green part at once.
- **Renan interrupting a tool call also kills running subagents.** Restart them only when he asks.

### How this build has been run (the SDD rhythm)
- **Per task:**
  1. `bash .claude/skills/subagent-driven-development/scripts/task-brief docs/superpowers/plans/2026-10-09-automation-engine.md <N>`. The script writes into a `…-plans` folder: move the file into the ledger folder.
  2. Write `task-N-carries.md`: the "Carry → Task N" lines plus your rulings.
  3. For connector tasks, run a read-only "Verify first" research subagent (sonnet) that reads the provider's official pages (WebFetch fails on DNS here, so use `curl` through the proxy) and writes `task-N-verify.md`.
  4. Implementer (opus).
  5. Review package: `git diff BASE..HEAD -- . ':(exclude).superpowers' ':(exclude).claude'`, written to the ledger folder. The skill's `review-package` script includes ledger commits, so don't use it.
  6. Opus reviewer, which writes `task-N-review.md`.
  7. Fix rounds: resume the implementer with SendMessage.
  8. Scoped re-review: resume the reviewer.
  9. The "Task N: complete" line.
  10. Commit and push the ledger (`git add -f` for new ledger files).
- **Only one committer in a checkout at a time.** The controller commits ledger files by path only (`git commit -- <paths>`), never during a merge.
- **The stop hook asks to commit and push.** Commit only your own ledger files. Never commit a subagent's half-done work.

### Releases to staging (learned 2026-10-12)
1. Cut a release branch from `feat/automation-engine`: drop `.superpowers/` and `.claude/skills/subagent-driven-development`, revert dca4a38, and re-stamp any engine migration that sorts before main's newest (EN13).
2. Run the full gate on its own stack, INCLUDING `npm run build`.
3. Get Renan's yes, then push the branch.
4. Renan runs `npx supabase db push` from `C:\Users\Renan\Desktop\AI CRM Platform Staging`, checked out detached at the pushed branch. This must happen BEFORE main moves.
5. With his OK, fast-forward main: `git push origin <sha>:refs/heads/main`.
6. Vercel (Hobby) refuses commits not authored by Renan. He pushes an empty commit from the Staging folder:
   `git fetch origin; git checkout --detach origin/main; git commit --allow-empty -m "deploy …"; git push origin HEAD:main`
7. Then the go-live §9 checks. Talk him through every step with exact commands. He uses PowerShell, so `curl` is `curl.exe`.

### Staging state
- Release 1 shipped 2026-10-14: main = 017c6a4 (Renan's "deploy release 1" on top of release/r1 9133870), Vercel Production Ready on 9133870. 60 migrations pushed (last 20261014095729); 17 cron jobs active; engine-tick succeeding; Agency HQ Health "No problems found". Backup before the push: `Desktop\AI CRM Platform Backups\staging-db\20261014-0822`.
- Packs seeded: ai-agency v7, the other 12 at v4. Credit repair is on hold, so it must not be used.
- Vercel Production has LINK_TOKEN_SECRET (never change it). AUTHORIZENET_SANDBOX=true was asked for (staging only). Stripe/Google keys are added only when those providers are offered.
- The "Trifecta Funding" client exists (Funding pack v2 workflows; new clients get v4).
- Release process now: release-1-brief.md / release-1-report.md in the engine ledger are the template for the next release.

### Open decisions with Renan
- E-sign: build our own "Documents & Contracts" in place of BoldSign (Task 52)? Estimate: basic 2–3 days, full 1–2 weeks. When?
- Moving to Vercel Pro would remove the deploy-commit step.
- The audit tool is approved (all 5 choices). Its timing follows the roadmap unless he moves it.
- Outbound engine (roadmap 2e): plan it for Trifecta's own prospecting AND as a paid client add-on (full outbound for B2B clients; win-back + inbound for consumer businesses).

### Rulings index
EN1–EN102 are in the ledger, each as "Ruling EN<n>: …". The latest:
- EN83/EN84: stale-deal catch-up and its help words.
- EN85–EN91: the demo.
- EN92/EN93/EN98: release mechanics.
- EN94: the column move.
- EN95–EN97: Task 21 Gmail: link tokens, From address, size cap.
- EN99: the new build order.
- EN100–EN102: delete client.
