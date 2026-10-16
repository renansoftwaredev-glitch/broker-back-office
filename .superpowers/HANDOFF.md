# Handoff — Trifecta CRM build (updated 2026-10-15 late evening, for a new Claude account on Renan's PC)

Read this first, then the last ~60 lines of the ledger: `.superpowers/sdd/2026-10-09-automation-engine/progress.md`. Everything is on GitHub (`renansoftwaredev-glitch/trifecta-crm`) and in the PC folders below. Only the old conversation stays behind; the ledger has every ruling (EN1–EN233) and every task line.

## Where everything is (Renan's PC, Windows)
- **Lane 1 (main build):** `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`. Local stack `AI_CRM_Platform_Engine` on 553xx, app 3100, mocks 4695–4699, Authorize.net 4694, Calendly 4693. Agent context file: ledger `pc-context.md`.
- **Lane 2 (second build lane):** `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2g` (= feat + Task 92-2/92-3 cherry-picked; pushed). Stack `AI_CRM_Platform_Lane2` on 563xx, app 3200, mocks 4795–4799, 4794, 4793. Skip-worktree local edits on `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts`: never stage them. Agent context file: `pc-context-lane2.md`.
- **Release worktree:** `...\Worktrees\release-1`, branch `release/r3` (NOT pushed yet). Stack `AI_CRM_Platform_Release` on 573xx, app 3300 (stopped). Holds `.design-scratch/`: never delete it.
- **Staging folder:** `C:\Users\Renan\Desktop\AI CRM Platform Staging`, the ONLY folder linked to staging Supabase (ref `uclvrurgjogbrqejpbxr`). Renan runs backups, `db push`, `seed:packs` and his deploy commits there.
- **Backups:** `C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db\<stamp>` (latest `20261015-1004`, taken before Release 2).
- **Ledger folder (LEDGER):** `.superpowers/sdd/2026-10-09-automation-engine/`: progress.md, per-task brief / report / review / re-review / fix files, `design/` (audit, mocks, built screenshots), `task-92-plan.md` (pre-production fix list), `release-N-brief.md` / `release-N-report.md`.
- **Memory:** `C:\Users\Renan\.claude\projects\C--Users-Renan-Desktop-AI-CRM-Platform\memory\` (index MEMORY.md).

## Staging now (live test site https://trifecta-crm.vercel.app)
- **Release 2 shipped 2026-10-15.** main = `94db6b2e` (Renan's "deploy release 2" on `2dad609c`). 25 migrations pushed (last `20261015010912`), 18 cron jobs, packs seeded (ai-agency 8, funding 6, the rest 5). Backup `staging-db\20261015-1004`.
- Vercel Production: LINK_TOKEN_SECRET (never change it), AUTHORIZENET_SANDBOX=true. ANTHROPIC_API_KEY: ask Renan whether he added it; AI steps need it plus one deploy after it, then the AI check in release-2-report.md Step 10.
- On 2026-10-15 Renan pasted the staging service_role key in chat and decided NOT to rotate it now. Rule: production gets its own new key; rotate the staging key before real client data lands on staging.

## In flight at the handoff (check these FIRST)
1. **Release 3: prepared, waiting for Renan's "yes".** `release/r3` head `dfb95281` (not pushed). Full gate green (the two signing specs re-ran 6/6 on a quiet machine). Renan's steps: LEDGER `release-3-report.md`, Step 0 onward. Same flow as Release 2 (see "Releases to staging" below). New this time:
   - before the db push, `select count(*) from payment_settings where invoice_prefix = 'EST-';` must return 0;
   - 31 migrations; 23 cron jobs after the push;
   - no e-signing between the db push and his deploy commit;
   - `npm ci` before `seed:packs`;
   - vendor settings: the five `customer.subscription.*` events on the Stripe Connect webhook, the Google and Stripe `/c/callback` redirect URLs, Vercel Firewall rules.
   On his yes: `git -C "<release-1>" push -u origin release/r3`; walk him through backup, Staging folder on `origin/release/r3`, the EST- check, migration list and dry run, db push, cron check; his OK; `git push origin dfb952817875a7999c119c2c57f9f3b9e6cef04c:refs/heads/main`; his deploy commit; `npm ci` + seed:packs; checks. Feat has moved past dfb95281 (Task 98 batch 2 and more): Release 3 ships dfb95281 as prepared; the rest goes in Release 4.
   - Give Renan ONE step at a time and wait. Long multi-part instructions confuse him.
2. **Lane 1: Task 98 batch 2 fix round 1.** An implementer was mid-work in the main checkout. Commit `e5806364` (the fix round) is in; re-shot screenshots and `src/components/contact-table.tsx` were still uncommitted at the handoff. New session: run `git status` there. If `task-98-2-fix-1-report.md` exists and its gate passed, commit the leftover files by path; otherwise dispatch an implementer with LEDGER `task-98-2-review.md` ("Fix-round list") to finish and gate it. Then a scoped re-review.
3. **Lane 2: Task 92 part 92-1 (webhook hardening).** An implementer was mid-work on `feat/lane2g`, uncommitted: the Authorize.net hook route renamed to `[hookKey]`, edits in `connections.ts`, the Calendly webhook, monitoring and the Authorize.net provider. New session: `git -C "<lane2>" status`; dispatch an implementer for 92-1 (LEDGER `task-92-plan.md`, rows marked 92-1) told to review and continue that uncommitted work (or set it aside with `git stash push -u -m 92-1-leftover` and redo), full gate, report `task-92-1-report.md`; then review.
4. **Merges pending onto feat:** lane2g's 92-2/92-3 commits (`b65c86e7`, `27dfe101`, `a6ade600`; migrations `20261015204456`, `20261015224907` — check they still sort after feat's newest) and 92-1 when done. Pattern (see merge-37-report.md): cherry-pick only those commits in the main checkout when it is free; re-stamp with `git mv` if a migration sorts before feat's newest; full gate; a merge report; byte-compare re-stamped migrations.

## Next work queue (after the in-flight items)
- **Task 98, design polish (EN225):** batch 3 funding staff screens (keep "Mark funded" as the funding deal's primary; partner lists to DataList), batch 4 agency admin and settings depth (include C01, C124), batch 5 polish (include 98-2 review M-6, demo seed with invoices and partners). Source: `design/audit-2026-10-15/audit.md` section 3. Lane 1.
- **Task 92, pre-production fixes:** `task-92-plan.md`. Done: 92-2, 92-3, 92-6, 92-7. Next: 92-1 (in flight), 92-4 money matching, 92-5 invoices and estimates, 92-8 engine (the only part touching step.ts / run.ts), 92-9 funding deadlines (after 98 batch 3), 92-12 flaky tests (what-if.test, workflows.spec 1882 / 1454 / 375 px, invoices.spec 375 / 386, partner_referrals #56), 92-10a/b, 92-11, 92-13 docs (go-live.md cron table and header checks), plus added rows C126, C127. The plan lists pairs that must not run at the same time.
- **Then:** R4 Conversations (needs a spec first: unified inbox, AI receptionist, suggest-mode AI agent, call summaries); R5 (Tasks 49–51, booking pages, forms and chat widget); production go-live (domain, Google production app, Supabase Pro, Vercel Pro, live Stripe and Twilio; Renan's accounts).
- **Go-live checklist items:** `task-92-plan.md` section 4, plus each release report's "still waiting" list (Stripe sandbox subscription checks; Make, n8n, Google Ads, Calendly click-throughs; firewall rules; redirect URLs).
- **Lawyer packet items** are listed in the ledger ("Lawyer packet" lines); never block on them.

## Hard rules (Renan's, binding)
- Never read `.env.local` or `.demo/login.md`. Keys go only into Vercel or a terminal, typed by Renan. If he pastes a secret in chat, tell him plainly.
- Ask before: pushing to main, any staging db push, any merge to main, anything irreversible or account-related. Pushing `feat/automation-engine` and lane branches as steps finish is fine.
- Vercel Hobby deploys only Renan's commits: every release ends with his empty "deploy" commit from the Staging folder (give exact PowerShell). The staging `db push` runs from the Staging folder BEFORE main moves.
- Never `--linked` / `--db-url` against hosted; never `supabase config push`.
- Never `git add -A`; stage by path. Never stage `docs/design/slogan-options.png`, `docs/screenshots/`, `scripts/walkthrough/`, or `.superpowers/` in code commits (ledger commits use `git add -f` and `git commit -- <paths>`).
- Migrations only via `npx supabase migration new`; never edit a committed migration; re-create functions from their NEWEST bodies with grants restated; no overloads; never re-create send_gate / call_record / health_check without need.
- No AI or tool names in client-facing funding/credit text; never copy GHL branding or wording; numbers are facts or labelled [A] estimates.
- Credit repair is on hold; the demo is funding-only. Funding offers go to business owners with consent, never by text.
- No reports to other sessions (this overrides the global CLAUDE.md report-handoff rule).
- Keep going without check-ins; decide and log "Ruling ENnnn: what — why — cost". Talk to Renan in plain, short words, one step at a time when he must click or type something.
- Run `npm run demo:reset` after tests that run the matcher or e2e. Never run unit and e2e at the same time. Three lanes running full e2e at once causes timeout flakes: re-run a flaky file once and name it.
- Old partner portal at `C:\Users\Renan\Desktop\partner-portal`: read source only; never read `app.env`, `dev.env` or `dev.db*`; never run it.

## Detailed notes for the next session (read all)

### First 10 minutes — check that GitHub and the files match (old cloud-era steps; on the PC just fetch and compare each branch with origin)
1. `git fetch --all --prune`, then compare each branch with GitHub. Each line must show `0 0`:
   - `git rev-list --left-right --count origin/feat/automation-engine...feat/automation-engine`
   - the same for `feat/delete-client`, `release/engine-e1` and `main`.
2. `git log --oneline -15 origin/feat/automation-engine`. The newest commits are ledger commits ("chore(sdd): …"). The last code commit on this branch is 3de20da (EN13 re-stamp) plus the E1 fix wave.
3. `git log --oneline -15 origin/feat/delete-client`. Look for the "fix round 1" commits (C1 money/vault helpers, I1 stale deals). If they are missing, fix round 1 was lost: redo it.
4. `git log --oneline -3 origin/main` must show `30ab6cc deploy automation engine` (Renan's commit) on top of `9184fbb`. If main has moved, read the new commits before doing anything.
5. Compare the ledger's last lines (`.superpowers/sdd/2026-10-09-automation-engine/progress.md`) with what `git log` shows. If they disagree, trust git, and add a ledger line saying what you found.
6. Check that the files the ledger names exist: `ls supabase/migrations | tail -5` on each branch. The engine branch ends with Task 20's `20261012061651_engine_poll_done_keeps_invalid.sql`. The delete-client branch ends with `20261012191004_client_trash_runs.sql`, plus any fix-round-1 migration.

### Environment (old cloud container notes; the PC setup is in pc-context.md and pc-context-lane2.md)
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

### Staging state (history; current state is at the top)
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
EN1–EN233 are in the ledger, each as "Ruling EN<n>: …". Recent: EN178 roadmap; EN198–EN200 design track; EN207 platform sender later; EN210–EN212b partner consent and "Earns commission" (default No); EN213 newest Claude models; EN217–EN218 AI plan tier; EN224–EN228 monthly results honesty; EN225–EN226 design audit and Task 98; EN230 never charge a card twice; EN233 pay-link masking. Older:
- EN83/EN84: stale-deal catch-up and its help words.
- EN85–EN91: the demo.
- EN92/EN93/EN98: release mechanics.
- EN94: the column move.
- EN95–EN97: Task 21 Gmail: link tokens, From address, size cap.
- EN99: the new build order.
- EN100–EN102: delete client.
