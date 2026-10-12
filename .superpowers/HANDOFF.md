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
