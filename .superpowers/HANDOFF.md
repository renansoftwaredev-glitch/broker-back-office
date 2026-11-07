# Handoff — Trifecta CRM build (In flight updated 2026-10-22; the rest updated 2026-10-18; Renan's PC)

Read this first, then the last ~80 lines of the ledger: `.superpowers/sdd/2026-10-09-automation-engine/progress.md` (LEDGER). Everything is on GitHub (`renansoftwaredev-glitch/trifecta-crm`) and in the PC folders below. The ledger has every ruling (EN1–EN316) and every task line. When the ledger and git disagree, trust git, then add a ledger line saying what you found.

## Where everything is (Renan's PC, Windows)
- **Lane 1 (main build):** `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`.
  - Stack `AI_CRM_Platform_Engine` on 553xx, app 3100.
  - Agent context: LEDGER `pc-context.md`.
  - **Its local branch is NOT origin feat right now** (see In flight 2). The R4b-2 work is backed up on GitHub as `feat/lane1-r4b2`.
- **Lane 2:** `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, on branch `feat/lane2v` (= origin feat 74f617a4, no commits yet).
  - Stack `AI_CRM_Platform_Lane2` on 563xx, app 3200.
  - Never stage the skip-worktree files `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts`.
  - Agent context: `pc-context-lane2.md`. Its "never push" line is overridden by the controller for lane branches.
- **Release worktree:** `...\Worktrees\release-1`, on `release/r5` (shipped).
  - Stack `AI_CRM_Platform_Release` on 573xx, app 3300 (stopped).
  - Never delete its `.design-scratch/`. It holds untracked ledger copies from the R5 prep; move them out by hand before the next release prep, or lint with ignore patterns.
- **Staging folder:** `C:\Users\Renan\Desktop\AI CRM Platform Staging`, the ONLY folder linked to staging Supabase (ref `uclvrurgjogbrqejpbxr`). It is now on main (Renan's "deploy release 5" 8936e227). Renan runs backups, `db push`, `seed:packs` and his deploy commits there.
- **Backups:** `C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db\<stamp>`. The latest was taken 2026-10-17 ~9:10 PM, before Release 5.
- **Memory:** `C:\Users\Renan\.claude\projects\C--Users-Renan-Desktop-AI-CRM-Platform\memory\` (index MEMORY.md).
- **e2e lock (EN268/EN292):** `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`.
  - Every FULL suite (test:db, int, build, full e2e) and every Playwright run takes it: a text file with holder, suite and start time.
  - Others wait while it exists; delete it after, even on failure.
  - After a stop or crash, check whether its holder is still alive, and delete it if not.

## Staging now (https://trifecta-crm.vercel.app)
- **Release 5 shipped 2026-10-17.** main = `8936e227` (Renan's "deploy release 5" on `ab6fdf84`).
  - 16 migrations pushed, the last `20261017204340_conversation_search_fixes`.
  - 25 cron jobs.
  - `conversations` is in the `supabase_realtime` publication.
  - The `vault_dispose_url` Vault secret was MISSING since Release 1 and was added at R5 step 6.3. The nightly vault disposal had never called the app before.
  - Packs: ai-agency 16, roofing 15; appointment, hvac, job-estimate, plumbing and visit 14; b2b, consult, funding, law-firm and membership 13; credit-repair 12.
  - `POST /api/engine` answers 401. CSP carries `wss://…supabase.co`.
- Contents: the Conversations inbox (R4a-1..3), Task 102, 92-9, 92-12, 92-10a/b, 92-11, 92-13 (/api 404), C134. Release notes: LEDGER `release-5-report.md`.
- **Pending with Renan:**
  - **R5 Step 11**, the after-deploy click-through (inbox, composer, Send later, notes, search, export, live tabs, folders);
  - **R5 Step 12**, the next-day cron screenshot (25 rows, `vault-orphans` and `signing-written-sweep` ran; Vercel log `POST /api/vault/dispose` 200).
  Both are in `release-5-report.md`. Ask for them; one step at a time.
- **The Function Region is still iad1.** pdx1 is the biggest speed win (Vercel → Settings → Functions → pdx1, redeploy). Remind him once at most; don't push.
- **The staging service_role key has shown in chat twice** (2026-10-15, and a screenshot on 2026-10-17). Rotate it before real client data lands on staging; give Renan steps when he asks. Production gets its own key.
- `npm ci` in Staging reported "9 high severity vulnerabilities" (npm audit). Not looked at yet; a candidate for a lane-2 task (check what they are; no `--force`).

## In flight at the handoff (check these FIRST) — updated 2026-11-07 ~14:50Z

### ACCOUNT SWITCH 2026-11-07 ~14:50Z — START HERE (this block wins over every older line below)
Renan switched Claude accounts. Every background agent of the old session died with it. You are the CONTROLLER (SDD rhythm: briefs, fresh opus implementers in the background, fresh opus reviewers, fix rounds, EN543 controller checks, full merge gate, the controller fast-forwards origin feat). Plain short words to Renan.

**Numbers:** origin feat = **33368150**. Rulings through **EN658** (next **EN659**). Carries through **C414** (next **C415**). Funding F-1 spec `LEDGER\funding-f1-spec.md` rev 1.5; §23 is the plan and the task order (EN638).

**Done today (merged):** FX-0, C392, F1-3a (live eval = Renan's step, EN651), F1-1.

**Lane 2 (Worktrees\lane2): Merge F1-6a gate (EN658) was running when the session ended.**
- Branch feat/lane2-f1-6a at **df83bc81** = backup origin/feat/lane2-f1-6a-b (rebased onto 33368150; patch-id 50216e84 equal to the gated 37d68ae7).
- Gate log: `C:\Users\Renan\AppData\Local\Temp\claude\1f33112691e2530b\c779e422-3cb0-4a44-bf97-bd5ab7386f82\scratchpad\lane2-f16a-merge\summary.txt`. At 14:46Z passed: db reset, seed:packs, gen:types, test:db 206/11,809, unit 405/9,692; integration was running; typecheck, lint, build, demo:seed, whole e2e (expect 575), audit, demo:reset still to run.
- **Resume:** check `Worktrees\e2e.lock`. If it still says "lane 2 Merge F1-6a gate" and no node/vitest/playwright process of that run lives, rename the lock aside (never delete blindly). Dispatch a fresh opus implementer to rerun the full merge gate on df83bc81 (feat must still be 33368150; else rebase, backup -c), clear .next before typecheck and the e2e, write `LEDGER\merge-f1-6a-report.md`; then the controller fast-forwards feat. Then lane 2 takes **F1-7** (consent card and footer screens; needs F1-1: met), brief from §23 + §17.5 + §7, C414 is F1-6b's.

**Lane 1 (AI CRM Platform Automations): F1-2a was mid-task (EN638; brief `LEDGER\task-f1-2a-brief.md`).**
- Local feat/automation-engine holds 5 F1-2a commits on 33368150, **not pushed** (49eaf1d1, 08eb7282, 81db1741, 7381ac3f, c7c511da). Per its last note: new pgTAP 128/128, the touched funding/vault/link pgTAP files pass one by one, 17 SQL + 8 TS mutants killed, the integration file 8/8, typecheck, lint, gen:types only its migration. It was waiting for the lock to run its scoped gate (test:db over funding/vault/link files, whole unit, funding/vault/link/client-messages integration, e2e document-link, authorizations, funding-money, submissions, client-messages), then write `LEDGER\task-f1-2a-report.md` and `task-f1-2a-package.diff` and push backup origin/feat/lane1-f1-2a.
- **Already pushed** by the controller at handoff: backup origin/feat/lane1-f1-2a = c7c511da. If local feat has more commits than that, fast-forward the backup (no force). **Resume:** dispatch a fresh opus implementer to finish F1-2a from the brief: read the 5 commits, run the scoped gate under the lock, write report and package. Then a fresh review (re-review yes: public definers, identity numbers, tokens), fix rounds, Merge F1-2a. Then lane 1 order: F1-2d, F1-2c, F1-2b, F1-3b.
- A stale lock with a "lane1 F1-2a" holder line may be left by its waiting loop: same rule (rename aside if no live process).

**Uncommitted ledger in lane 1:** progress.md lines after "Merge F1-1: DONE" (F1-2a dispatch, F1-6a fix round 1, EN658, C414) and this HANDOFF.md edit; also new ignored files (task-f1-2a-brief.md, merge-f1-1-report.md, task-f1-6a-report.md, -review.md, -package*.diff, design/built/f1-6a/). Commit them with `git add -u` plus `git add -f` (named files) only when lane 1 has no git operation running, and before any lane 1 rebase (a dirty tracked file blocks it).

**Renan's open steps (none blocks the build):** the statement eval once in his own terminal with his AI key (`npx tsx --conditions=react-server scripts/statement-eval.ts --live` from a checkout of feat, key set for that terminal only; about $0.90, capped at $5; before the reader goes live); tick "Own account" on Trifecta AI's Plan tab; later the staging Vault `audit_worker_url` and the Google key; Release 7c leftovers. Nothing to main or staging until he says ready (EN383).

**Renan asked 14:40Z how far funding is:** 16 tasks (FX-0 + 15): 3 merged (FX-0, F1-1, F1-3a; plus C392 outside funding), F1-6a in its merge gate, F1-2a in build, 11 not started (F1-7, F1-2d, F1-5, F1-4, F1-2c, F1-2b, F1-3b, F1-9, F1-6b, F1-10, F1-8). Told him 2-3 days of continuous build [A]; later research phases (lender matrix, commission reconciliation, renewal paid-down tracking) after the core.

**Gate habits learned today:** clear .next before typecheck (stale .next/dev/types); a lane rebase needs a clean tracked tree (commit the ledger first); integration subsets in fix rounds can miss a file (Merge F1-1's connectors-gmail); the Google-font dev-server flake goes away with .next cleared.

### Older in-flight notes (2026-11-07 ~03:15Z to 13:50Z; superseded by the block above)
**Newest state (this block wins over everything below it; the ledger's end wins over this block):**
- **Priority (Renan 2026-11-06):** funding first, then the AI agency (memory priority-ai-funding). Funding has no state rules, registration tracker or disclosure gate (memory funding-no-state-rules; EN640-EN642). Rulings through **EN642** (next **EN643**); carries through **C399** (next **C400**).
- **origin feat = c6ad2fd0** (AU-1 merged at 171646c8 plus ledger commit). Ledger appends after c6ad2fd0 are **uncommitted** in lane 1 (FX-0 dispatch line, EN641, EN642, spec rev 1.5 line): commit them when lane 1 is idle, `git add -u -- .superpowers/sdd/2026-10-09-automation-engine/progress.md` plus `git add -f` for any new ledger file, `git commit -F` with the Co-Authored-By line. This HANDOFF.md edit is also uncommitted.
- **Lane 1: FX-0** (funding fixes; brief `LEDGER\task-fx-0-brief.md`; base c6ad2fd0; backup origin/feat/lane1-fx-0). Items 1-2 dropped (EN641; C395/C396 parked, never propose again unless Renan asks). Item 7 added (EN642): remove the lender disclosure gate, keep an optional attached disclosure. At 03:15Z local feat had eca22160 (failing first) and 5bd997cf (fix). Implementer agent was a019eca349b396a56 (dies with the session). On resume: read `LEDGER\task-fx-0-report.md` and `task-fx-0-package.diff`; if missing, check `git log` on local feat and the lock, then resume with a fresh opus implementer from the brief plus EN641/EN642 (do not redo committed items). Then: fresh opus reviewer (money; re-review yes), fix rounds, EN543 check, full merge gate, controller fast-forwards feat.
- **Update 13:50Z (newest):** **Merge F1-1 DONE**, origin feat = **33368150** (F1-1 complete; ledger through EN656 inside it). Lane 1: **F1-2a** (intake and portal data, L) dispatched: brief `LEDGER\task-f1-2a-brief.md`, backup origin/feat/lane1-f1-2a, report task-f1-2a-report.md; then review (re-review yes). Lane 2: F1-6a fix round 1 (EN654) running; then the controller's EN543 check and Merge F1-6a (rebase onto 33368150). Rulings through EN657 (next EN658), carries through C413 (next C414).
- **Update 12:15Z:** F1-1 re-review DONE (Approved after fixes: R-I1 an offer typed into a contact's first name could be texted). Ruling **EN655** fix round 2 running (same implementer; "Fix round 2 (EN655)", task-f1-1-package-fix-2.diff). Then the controller's EN543 check, then Merge F1-1. Next ruling **EN656**.
- **Update 12:00Z:** F1-6a review DONE (Approved after fixes, 8 Important, 13 Minor). Ruling **EN654** fix round 1 running (same implementer; "Fix round 1 (EN654)", task-f1-6a-package-fix-1.diff, new screenshots). Then the controller's EN543 check of the package and screenshots, then Merge F1-6a (after Merge F1-1; rebase onto feat). Next ruling **EN655**.
- **Update 11:45Z:** F1-1 fix round 1 DONE (head 29feb799 = backup origin/feat/lane1-f1-1). Fresh scoped **re-review running**, writes `task-f1-1-rereview.md`. Then Merge F1-1 (rebase onto d09638c8, backup origin/feat/lane1-f1-1-b, full gate). F1-6a review still running.
- **Update 11:30Z:** F1-6a built (head d054f3e9 = backup origin/feat/lane2-f1-6a; screenshots design/built/f1-6a/). Ruling **EN653** (dealPhase, ahead phases open, carries C411-C413). Fresh opus **review running**, writes `task-f1-6a-review.md`. F1-1 fix round 1 (EN652) still running on lane 1. Next ruling **EN654**, next carry **C414**.
- **Update 11:00Z:** F1-1 review DONE (Approved after fixes: I1 a typed {when} could text an offer; I2 partner emails had no footer). Ruling **EN652** fix round 1 running (same implementer; "Fix round 1 (EN652)" and task-f1-1-package-fix-1.diff). Then a fresh scoped re-review (send gate), then Merge F1-1 (rebase onto d09638c8, backup -b, full gate). Carry C410. Next ruling **EN653**, next carry **C411**.
- **Update 10:40Z:** F1-1 head **e0165ab5** = backup origin/feat/lane1-f1-1 (footer in sendOneOff done). Fresh opus **review running**, writes `task-f1-1-review.md` (re-dispatch if missing). Carry C409 (invoices axe flake). Next carry **C410**.
- **Update 10:15Z:** **Merge F1-3a DONE**, origin feat = **d09638c8**. Lane 2: **F1-6a** (deal page as the route, today's data) dispatched: brief `LEDGER\task-f1-6a-brief.md`, branch feat/lane2-f1-6a, backup origin/feat/lane2-f1-6a, report task-f1-6a-report.md, screenshots design/built/f1-6a/. Lane 1: F1-1 EN650 step (footer in sendOneOff) running on local feat (base 95de0931; rebase onto d09638c8 at its merge). Gate habit: clear .next before typecheck. Rulings through EN651 (next EN652), carries through C408 (next C409).
- **Update 09:00Z:** F1-3a fix round 2 DONE (7fd267e4); the live eval did not run (no ANTHROPIC_API_KEY in any worktree; $0 spent). Ruling **EN651**: **Merge F1-3a** running (rebase onto 95de0931, backup origin/feat/lane2-f1-3a-b, full gate, merge-f1-3a-report.md). The live eval is **Renan's step** (his terminal, his key, once), required before the reader goes live (F1-6b or a release), not before merge. After Merge F1-3a, lane 2 takes **F1-6a**. Next ruling **EN652**.
- **Update 08:45Z:** F1-1 built (906e9c4a, 73fbc1b5, 87e3c1d6 on local feat in lane 1). Ruling **EN650**: push backup origin/feat/lane1-f1-1, add the footer to sendOneOff (one footer per email), then hand back; then a fresh review (re-review yes: send gate, footers). Carries C407, C408 (outreach test flakes, not F1-1). Next ruling **EN651**, next carry **C409**.
- **Update 08:30Z:** F1-3a re-review DONE (Approved after fixes: worker memory not bounded outside the V8 heap, 9 Minor). Ruling **EN649**: fix round 2 plus ONE paid eval run (go given in EN649; about $0.90, $5 cap) by the same implementer; results in task-f1-3a-report.md "Fix round 2 (EN649)" and "Live eval run". If the session died mid-run, check the report before re-running anything paid (never run the eval twice). Then the controller's EN543 check of task-f1-3a-package-fix-2.diff, then Merge F1-3a. Next ruling **EN650**.
- **Update 08:05Z (superseded):** F1-3a fix round 1 DONE (head 15a734dc = backup origin/feat/lane2-f1-3a). Fresh scoped **re-review running**, writes `task-f1-3a-rereview.md` (has a "Ready for the paid eval run" line). If ready: the controller runs or orders the live eval (about $0.90, the script caps the run at $5), logs the result, then Merge F1-3a (rebase onto 95de0931, backup -b, full gate). C404 amended (F1-3b: cost recorded right after the call; pdfjs-dist kept in the deployment).
- **Update 07:50Z:** **Merge FX-0 DONE**, origin feat = **95de0931** (FX-0 complete; ledger committed through EN648 inside it). **Lane 1: F1-1** (texts, footers, consents) dispatched: brief `LEDGER\task-f1-1-brief.md`, backup origin/feat/lane1-f1-1, report task-f1-1-report.md; then review (re-review yes), fix rounds, merge gate. **Lane 2: F1-3a fix round 1 (EN647)** running (it held the lock from 06:08Z for its unit run); then a fresh scoped re-review, the paid eval on the controller's go, Merge F1-3a (rebase onto 95de0931), then **F1-6a** (needs FX-0: now met). Rulings through EN648 (next EN649), carries through C406 (next C407). Ledger lines after "Merge FX-0" uncommitted.
- **Lane 1, update 06:15Z (done):** FX-0 re-review DONE (Approved after fixes: invoice_view still shows "late fee is charged" on fee invoices). Ruling **EN646** fix round 2 running (writes "Fix round 2 (EN646)" and task-fx-0-package-fix-2.diff). Then the controller's own EN543 check of fix-2, then Merge FX-0 (rebase onto 62430029, backup -b, full gate). Next ruling **EN647**.
- **Lane 1, update 05:25Z (superseded):** FX-0 fix round 1 DONE (head 0972edbe = backup origin/feat/lane1-fx-0). Fresh scoped **re-review running**, writes `task-fx-0-rereview.md` (re-dispatch if missing). Then Merge FX-0 (rebase onto origin feat 62430029, backup -b, full gate, EN525, controller fast-forwards).
- **Lane 1, update 05:10Z (superseded):** FX-0 review DONE (Approved after fixes, 1 Important late fees on fee invoices, 10 Minor). Ruling **EN644** fix round 1 running (same implementer; writes "Fix round 1 (EN644)" in task-fx-0-report.md and task-fx-0-package-fix-1.diff). Then a fresh scoped re-review of the fix package (money), then Merge FX-0: rebase onto 62430029, backup origin/feat/lane1-fx-0-b, full gate. Carries C400-C403 added; next carry **C404**, next ruling **EN645**. Staging is Postgres 17.11 with 0 deal_fees rows.
- **Lane 1, update 04:35Z (superseded):** FX-0 implementation DONE (head 36e557db = backup origin/feat/lane1-fx-0; report and package in LEDGER; its own scoped gate green). Fresh opus **review running**, writes `task-fx-0-review.md`; if missing on resume, dispatch a fresh reviewer (focus list in progress.md "FX-0 implementation: DONE" line). Then fix round, scoped re-review (money), Merge FX-0 full gate, fast-forward feat. Commit the ledger AFTER Merge FX-0 (local feat holds unmerged FX-0 commits).
- **Lane 2, update 06:35Z:** F1-3a review DONE: Changes needed (2 Critical, 7 Important, 13 Minor). Ruling **EN647** fix round 1 running (same implementer; writes "Fix round 1 (EN647)" and task-f1-3a-package-fix-1.diff). Then a fresh scoped re-review, then the paid eval run on the controller's go (`npx tsx --conditions=react-server --env-file=.env.local scripts/statement-eval.ts --live`, about $0.79, cap $5), then Merge F1-3a. Carry **C405** added. Next ruling **EN648**, next carry **C406**.
- **Lane 2, update 06:00Z (superseded):** F1-3a head **17a7137f** = backup origin/feat/lane2-f1-3a. Fresh opus **review running**, writes `task-f1-3a-review.md` (re-dispatch if missing). Lane 2's next build task F1-6a needs FX-0 merged first.
- **Lane 2, update 05:45Z (superseded):** F1-3a built (f0a2e2f2, 242c8c27, 2b3717df on feat/lane2-f1-3a), blocked only on the pdf-pages guard test; ruling **EN645** (named exception for statements.ts, mutant) sent to the implementer, who then pushes backup origin/feat/lane2-f1-3a. Next: a fresh opus review (re-review yes: AI data path, injection guards), fix round, then the paid eval run (about $0.79, at most $4.58) with the controller's go, then Merge F1-3a. Carry **C404** = F1-3b brief items. Next ruling **EN646**, next carry **C405**.
- **Lane 2, update 04:50Z (superseded):** **Merge C392 DONE**, origin feat = **62430029**. **F1-3a** (statement reader core, no database) dispatched: brief `LEDGER\task-f1-3a-brief.md`, branch feat/lane2-f1-3a from 62430029, backup origin/feat/lane2-f1-3a, report task-f1-3a-report.md. The paid eval run waits for the controller's go (spec §16.7/§16.8 budget). On resume: read the report; if missing, check the branch and resume with a fresh implementer from the brief. FX-0 must rebase onto 62430029 at its merge (disjoint files).
- **Lane 2, update 04:10Z (done):** Merge C392 full gate PASSED on 46380f2d (e2e run 2 565/565), but feat moved to c6ad2fd0. Ruling **EN643**: rebase, backup origin/feat/lane2-c392-c, patch-id check, scoped re-check under the lock (gen:types after reset, unit whole, receptionist integration, typecheck, lint), results in merge-c392-report.md "Re-check (EN643)"; then controller fast-forwards feat. Next rulings EN644.
- **Lane 2: Merge C392** (receptionist leftovers; EN639; branch feat/lane2-c392, head 46380f2d before rebase; rebases onto c6ad2fd0 with backup name -b). At 03:15Z it held `Worktrees\e2e.lock` ("lane 2 Merge C392 gate (feat/lane2-c392-b) 2026-11-07T01:46:52Z"). Agent af90f2a3cef8d0f9b (dies with the session). On resume: read `LEDGER\merge-c392-report.md`; if the gate passed, check `git merge-base --is-ancestor refs/remotes/origin/feat/automation-engine <head>` and `git push origin <sha>:refs/heads/feat/automation-engine`. If it died mid-gate: the lock is stale only if no process of that run lives; rename it aside (never delete blindly), rerun the gate.
- **Next (EN638):** lane 2 after Merge C392 takes **F1-3a** (statement reader core, no database). Lane 1 after FX-0: F1-1, F1-2a, F1-2d, F1-2c, F1-2b, F1-3b. Lane 2 then F1-6a (after FX-0 merges), F1-7, F1-5, F1-4, F1-9, F1-6b, F1-10, F1-8. Spec `LEDGER\funding-f1-spec.md` revision 1.5, §23 is the plan; write each task brief from §23 at dispatch (like task-fx-0-brief.md). Look C "the route" (`LEDGER\design\mock-funding-c.html`).
- **Audit upgrade AU-2..AU-7** wait behind funding (`LEDGER\audit-upgrade-plan.md`). AU-2 brief must carry r2 (a pack-signal Found takes the signal's own severity) and m9 (`toRows` met_by); AU-5 brief must carry m8 (the demo-data.test helper).
- **Renan's open steps:** tick "Own account" on Trifecta AI's Plan tab; later the staging Vault `audit_worker_url` and the Google key; Release 7c leftovers. Tell him before a whole e2e so he closes Battle.net, Riot and Spotify.

Read the end of the ledger (progress.md), from "Merge RXb-3 DONE" on. Rulings through EN550; **next is EN551**; next carry **C347**. origin feat = **e01995f3** (Merge RXb-1; full gate green, e2e 546/546). Receptionist spec: `rx-receptionist-spec.md` revision 2.2.
- **Complete since 2026-11-01 (on feat, each reviewed and gated):** R6f-3, R5d-1, R5d-2, R5d-4, RXa-1, RXa-2, RXa-3a, RXc-1, **RXb-3** (c17851c8), **RXc-2** gaps (ec6d1a26), **RXb-1** booking by voice (e01995f3). Never merge or apply origin/feat/lane1-rxb-3 (old body of migration 20261103003543).
- **Lane 1 now (EN550):** RXb-2 texts on a call (brief task-rxb-2-brief.md; send path and consent: re-review yes), from e01995f3, with C279 (engine_begin mark) as its first commit and C345 folded in. C277 and C278 stay parked (no code). Backup branch origin/feat/lane1-rxb-2.
- **Lane 2 now:** C346 (connectors-ghl-sms page-bound poll test flaky under load) on feat/lane2-c346; then RXd-4 porting checklist (EN550).
- **Older lines below in this section describe RXb-1 before its merge: done.**
- **Lane 1, RXb-1** booking by voice (brief task-rxb-1-brief.md; money: re-review yes). Local feat/automation-engine in lane 1 = **016aba84** = backup origin/feat/lane1-rxb-1-b: 6 commits on ec6d1a26 (feature 287a6d52..6054b2e3, fix round 1 EN547 b8e5ffef, 016aba84). Migration 20261104180214_receptionist_booking.sql (unpushed to any shared db: may be edited in place). Review task-rxb-1-review.md (Approved after fixes); fix round 1 done (task-rxb-1-report.md, package task-rxb-1-package-fix-1.diff). **At the handoff the scoped re-review was running** and writes task-rxb-1-rereview.md: if that file is missing or has no verdict, dispatch a fresh opus reviewer for it (read the review, the EN547 line, the fix section of the report, the fix package; judge also (a) dry run still starts tomorrow, (b) today's times said by weekday name). Then any fix round (EN413 if small), then **Merge RXb-1** (EN252): feat is still ec6d1a26 so no rebase, mutants (73) under the lock, full gate, EN525, fast-forward feat.
- **Lane 2:** idle. **Next after RXb-1:** C277-C279 (send-gate carries), then RXb-2. RXa-3b, RXa-4, RXa-5 wait on RXa-0b (Renan's 3 setup steps: Deepgram, Vercel Pro/Fluid, a test number). Open receptionist carries: C336 revised, C338, C339, C340-C343 (EN547).
- **Release 7** is prepared (release/r7b 19508a55, Worktrees\release-1) but Renan said "not yet": do not ask again unprompted; a re-cut from newer feat needs a new release gate.
- **Older notes below this line may be stale; the ledger wins.**
- **Report .md files:** the subagent guard sometimes refuses a subagent's report .md write; the controller then writes LEDGER\task-<id>-report.md from the hand-back (done for R5c-3).
- **Windows ports (2026-10-30):** after a reboot Hyper-V reserved TCP 56295-56394 and lane 2's stack lost its ports; Renan ran (elevated) `net stop winnat`, `netsh int ipv4 add excludedportrange protocol=tcp startport=56320 numberofports=20`, `net start winnat`; then `docker restart` of the _Lane2 containers. 56320-56339 is now an administered exclusion. After a reboot: start Docker Desktop, check `docker ps` ports, move a dead e2e.lock aside (rename, never delete blindly).
- **AI staff demo (client-facing, private artifact):** https://claude.ai/artifact/EA4KyhD1HeuLfbpjRKeTNP — 7 roles + Whole office (HVAC "Kestrel Bay Cooling & Heat", "Harbor Lane Properties", accounting firm "Coastline Tax & Bookkeeping"), WOW version 2; source in the old session's scratchpad ai-staff-demo/index.html. Renan shares it from the page's Share menu.
- **AI staff offer (EN485, approved by Renan as launch defaults):** `docs/offers/ai-staff/` (README internal + 7 client sheets) and two rows in pricing.md §0. Untracked copies also sit in the main checkout's `docs/offers/ai-staff/` (written there first): remove them before main takes feat. Memory `sell-build-to-order`.
- **Gate habits from this session:** whole e2e with NODE_OPTIONS unset (EN474); nothing else runs on the PC during a whole e2e (EN486; Renan keeps Roblox Studio, VALORANT, Chrome open, so a whole run can take 1.1 h and flake); lane-named scratch files (EN476). Line endings: core.autocrlf=true turned raw newlines inside pgTAP `E''` strings into CRLF after a rebase (R6d-2 gate) — write `\n` escapes; carry C257 scans the other pgTAP files (or adds `*.sql text eol=lf` to .gitattributes).
- **Then:** R6a-9 waits on Renan's Apollo decision (C229). Open carries from this session C239–C256 (C242 needs a ruling: "wait N days" across daylight saving).
- **Stale backup branches** (superseded by feat; no force-push): origin/feat/lane2-r6a-7, origin/feat/lane1-r6c-4, origin/feat/lane2-r6b-4, origin/feat/lane1-r6d-1, origin/feat/lane2-c238-r6d-3, origin/feat/lane2-c238-r6d-3b, origin/feat/lane1-r6d-2, origin/feat/lane1-r6d-2b.
- **Waiting on Renan:** Apollo Custom-plan decision (R6a-9), the R6b-3 live eval, "release to staging".
- **Parked by Renan:** class booking (C211, brief kept), audit check automation (C205), credit repair.
- **Staging:** unchanged; nothing to main or staging until Renan says ready (EN383). Hotfix 6.1 waits for the next release (EN375).
- **Renan's steps before the lead engine goes live:** SAN (do-not-call list access), a voice number, the own_agency_id SQL line (go-live §5), Texas/Florida documents (both off until then), registering "Trifecta" under Fla. Stat. 865.09 (entity: decide later), the Google Maps logo OK, rotating the staging service-role key.
- **Untracked `client-audits/`** in lane 1 holds real prospect PDFs: never read, commit or upload it.

## Next work queue (Renan, 2026-10-17: keep the current order — match GoHighLevel first)
- **Lane 1, Conversations calls and AI:**
  - finish R4b-2;
  - **R4b-3**, transcripts (Twilio transcription of recordings) plus a 3-line AI summary per call. There is no summary for funding or credit clients; use `runAiStep` with its guards. Brief not written; spec in `docs/superpowers/specs/2026-10-16-conversations-design.md`.
  - **R4c-1**, Suggest reply; then **R4c-2**, Auto-pilot with handover (off by default, after 20 suggested replies sent).
- **Then (GHL parity, in order):**
  - R5 booking pages and calendars, forms and surveys, the website chat widget;
  - the pipelines upgrade (plan on `docs/pipelines-upgrade-spec`);
  - the GHL parity pack (1a);
  - custom objects (approved 2026-10-11, plan not written);
  - more inbox channels (inbound email, MMS, Facebook/Instagram/Google messages);
  - the AI receptionist.
- **Then Trifecta's own:** the audit tool (2c; plan on `origin/docs/audit-tool-plan`, decisions approved 2026-10-12, EN238 not a gate), then the **outbound engine (2e)**, which is Renan's "AI that finds ICP leads, nurtures and books" idea. Its plan is `docs/research/agency-ops/outbound-trygtm-product.md`; ROADMAP row 2e. Also the content studio (2d), the Claude panel (2b), get found (4b) and the brand kit (1b). Renan was told how 2e works; he chose to keep it after parity.
- **Lane 2 queue:**
  - Task 98 batch 5 (empty states, StatusBadge over Chip, Home polish, demo seed with invoices/signing/partner);
  - carries C144–C151 (claim time limit, the engine "Send an estimate" claim, editInvoice installment guard, stuck claimed draft, Realtime DELETE leak (C148), inbound email body cap, vault removal-path gap, the vault backlog Health check);
  - the npm audit check;
  - watch rows C140, C141, C143.
- **Release 6:** when R4b (calls) is in. Contents so far: R4b-1 (ring-my-phone with press-1, outcomes, the `call.outcome` trigger), 92-11 extras, Task 98-4 (design), Merge 98-4, plus R4b-2 once done.
  - Same procedure as Release 5 (`release-5-brief.md`/`-report.md`).
  - Update the stale `docs/releases/release-5-notes.md` stub into release-6 notes.
  - The new migration `20261017212339_calls_outbound` adds a cron change (calls-trim close); check the cron list.
- **Parked by Renan:** Task 103 (health score, AI morning brief, call grader). Skipped: SOP library, EOD reports, quiet-client alert.
- **Production go-live (later):**
  - own domain;
  - Google production app verification (weeks; start early);
  - Supabase Pro and Vercel Pro;
  - live Stripe and Twilio;
  - A2P 10DLC (about 10–15 days);
  - rotate keys;
  - real-Twilio checks listed in go-live §12 (press-1 Digits, browser calls each way, Decline=ignore, CSP with the SDK);
  - the lawyer packet (never a gate).

## Decisions waiting on Renan
1. Function Region pdx1.
2. Stripe Smart Retries for "Failed payment recovery".
3. When to run the partner portal cutover.
4. Deleting staging backups older than the last three.
5. Whether admins should see Health.
6. Moving staging to Supabase's new JWT signing keys (an account change; write him the steps when he says so).
7. Rotating the staging service-role key (shown in chat twice).

## Hard rules (Renan's, binding)
- Never read `.env.local` or `.demo/login.md`. Keys go only into Vercel or a terminal, typed by Renan. If he pastes or shows a secret in chat, tell him plainly.
- Ask before: pushing to main, any staging db push, any merge to main, anything irreversible or account-related. Pushing `feat/automation-engine` and lane branches as steps finish is fine.
- Every release ends with Renan's empty "deploy release N" commit from the Staging folder; give him the exact PowerShell. The staging `db push` runs from the Staging folder BEFORE main moves. Paste SQL blocks into chat when he asks ("just send it here").
- Never use `--linked` or `--db-url` against hosted; never run `supabase config push`.
- Never `git add -A`; stage by path. Never stage `docs/design/slogan-options.png`, `docs/screenshots/`, `scripts/walkthrough/` or `.superpowers/` in code commits. Ledger commits are separate `chore(sdd)` commits with `git add -f` by path.
- Migrations:
  - only via `npx supabase migration new … </dev/null` (it hangs on stdin otherwise);
  - never edit a migration that has run anywhere shared (an unpushed, never-shared one may be edited in place);
  - re-create functions from their NEWEST bodies, with grants restated;
  - no overloads.
- No AI or tool names in client-facing text; never copy GHL branding or wording; numbers are facts or labelled [A].
- Credit repair is on hold. Funding offers go to business owners with consent, never by text. Lawyer questions never block anything.
- No reports to other sessions; this overrides the global CLAUDE.md report-handoff rule.
- Keep going without check-ins. Decide and log "Ruling ENnnn: what — why — cost". **The next ruling is EN317.** Implementers leave proposals unnumbered; the controller numbers them. Talk to Renan in plain, short words, ONE step at a time when he must click or type something.
- **The PC is shared with Renan's heavy apps** (Roblox Studio, Blender, Discord; he keeps them open; TextInputHost has been seen at ~70% CPU). So:
  - one full suite at a time across all lanes (the lock);
  - a failure under load is a finding: sample the CPU, run each failed file alone once, and report;
  - accepting a load failure needs a ruling with evidence (EN267/EN291/EN306 pattern);
  - never silently rerun.
- Never run unit and e2e at the same time. Run `npm run demo:reset` after e2e.
- Old partner portal at `C:\Users\Renan\Desktop\partner-portal`: read the source only; never read `app.env`, `dev.env` or `dev.db*`; never run it.
- GHL study in Renan's Chrome is allowed (memory "GHL study allowed"), read-only.

## How this build is run (the SDD rhythm)
- **Per task:**
  1. Brief in LEDGER (`task-<id>-brief.md`).
  2. Implementer (opus, background) on its lane branch.
  3. Review package: `git diff BASE..HEAD -- . ':(exclude).superpowers' ':(exclude).claude'` into `task-<id>-package.diff`.
  4. Opus reviewer, writing `task-<id>-review.md`.
  5. Fix rounds: resume the implementer with SendMessage.
  6. Scoped re-review: resume the reviewer.
  7. "Task <id>: complete" in the ledger.
- **Merges between lanes (EN252 pattern):**
  - build the lane's work on top of `origin/feat` as a new lane branch (`feat/lane2X`), re-stamping migrations that sort before feat's newest, run the full gate, push, then fast-forward feat (`git push origin origin/feat/lane2X:refs/heads/feat/automation-engine`);
  - lane 1 rebases its unpushed commits onto feat when its task completes;
  - no rebases while an implementer is working in that checkout (EN235).
- One committer per checkout at a time. Reviewers run focused tests only (no Playwright) while another lane holds the lock.

## Releases to staging (as Release 5 ran; `release-5-brief.md`, `release-5-report.md`)
1. Cut `release/rN` from the feat head in the release worktree, drop `.superpowers/` and `.claude/skills/subagent-driven-development`, revert dca4a380 if present, then `git merge origin/main`.
2. Re-stamp any migration that sorts before staging's newest (EN13).
3. Run the full gate on 573xx, including build, under the lock.
4. Write Renan's steps (Steps 0–13).
5. Get his yes, then push the branch.
6. Then, one step at a time, with Renan:
   1. Vercel variables;
   2. the backup;
   3. the Staging folder on the release (`npm ci`, delete `.next\dev\types`);
   4. the pre-push SQL checks (get the numbers, or a yes to "all as expected");
   5. `migration list`, the dry run and `db push`;
   6. the post-push checks (cron list, publication, vault secrets, go-live §4 block — "Success. No rows returned" means passed);
   7. his OK, then `git push origin <sha>:refs/heads/main`;
   8. his deploy commit plus `curl` 401;
   9. `seed:packs` (he types the service role key in a new window and types `exit` after);
   10. the click-through;
   11. the next-day cron screenshot.

## Rulings since the last handoff (EN263–EN316; full text in the ledger)
- EN263: texting needs words without the provider name.
- EN264: notes don't move the list.
- EN265: expression GIN indexes, 'simple'.
- EN266: Realtime on conversations only.
- EN267: accept a load-failed gate with evidence.
- EN268 and EN292: the one-suite lock.
- EN269: a pack template installs published; turn it on.
- EN270–EN280: the composer (drain in the engine tick, from_number, client_number, team edit/cancel, quiet hours, no saved replies for status-only packs, the email fallback needs an email, the contact page keeps its form, CC/BCC follow contact opt-outs, >24 h late cancelled).
- EN281: folder delete lock order.
- EN282: names in quotes.
- EN283/EN284: demo composer channels, and the demo texting approved.
- EN285: the narrowed proxy matcher.
- EN286: C102 SKIP keeps.
- EN287–EN290: one claim for every send, a coupon-use log at the point of no return, estimate words, the claim-time re-read.
- EN291: accept C134's load gate.
- EN293: staff see Saved replies.
- EN294–EN302: R4a-3 (bulk Assign for all members, export POST, the export cap, mention alert text, CSP ws/wss, live skip, deleted-note row, Note tab, the Saturday test fix).
- EN303: Realtime DELETE leak accepted (C148).
- EN304–EN307: vault sweep, Storage removal, accept 92-11's gate, the orphan pass.
- EN308: Release 5 scope.
- EN309: R4b-1 offers My phone only.
- EN310: press-1 Gather.
- EN311: missed-call consent never covers call.outcome.
- EN312/EN313: Call anyway on closed days and in quiet hours.
- EN314: staff see My calls.
- EN315: Decline = ignore.
- EN316: ring cap order.
