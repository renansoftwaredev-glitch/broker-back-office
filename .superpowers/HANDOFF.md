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

## In flight at the handoff (check these FIRST) — updated 2026-10-25 ~02:50 (session limit hit)
Read the end of the ledger (progress.md; the "HANDOFF 2026-10-25" line). Rulings through EN404; **next is EN405**. origin feat = **008157ff** (R5a-1..3, R5b-1, R5b-2, Audit A–C, C172, zod 4.6.7; every merge gated green). Renan (2026-10-23): keep building; **nothing to main or staging until he says he is ready for the live site** (EN383); feat and lane branch pushes are fine.
- **Staging:** unchanged (Release 6 + hotfix 6.1 on main b9522937 not deployed, EN375). The next release cut from feat carries Release 7, calendars R5a/R5b, the audit tool, C172 and zod 4.6.7. Release-time items: Google Calendar scope `calendar.events.freebusy` and Renan's one Google reconnect (go-live doc); a staging count query that no stored row fails the place-id check (20261024192104); C194 (Renan's yes to download Google's Maps attribution logo before the first live audit).
- **STALE e2e.lock:** `Worktrees\e2e.lock` says holder "lane 1 Task R5b-3", start 2026-10-24 21:31:55. That agent died at the session limit (~21:50). The holder is dead: delete the lock on resume (the controller's delete was refused by the permission classifier). Check for leftover node/Playwright processes from lane 1 (10 node processes were running at 02:50; some may be Renan's).
- **Lane 1, Task R5b-3 (after booking; `task-r5b-3-brief.md`), interrupted mid-gate:** 4 commits on 008157ff, unpushed: 63afeed3 db (change links, one-time links, default booking page; pgTAP booking_after 95), 119cf038 booking pages, 5e502804 settings, 783182a5 test. Untracked: `tests/e2e/booking-after.spec.ts` (its e2e, uncommitted) and `tests/e2e/zz-r5b3-shots.spec.ts` (temporary screenshot spec — never commit). No report yet. On resume: SendMessage the R5b-3 implementer if still resumable, else a fresh opus implementer: commit the e2e spec, finish screenshots, run the full gate under the lock, write `task-r5b-3-report.md`. Then review → fix rounds → merge (EN388 pattern).
- **Lane 2, Audit Batch D (T14–T16; `task-audit-d-brief.md`):** built and pushed, `feat/lane2-audit-d` 6bea7b71 on 008157ff; gate green except calls-dialer.spec:169 axe contrast (C197, alone 5/5). Package `task-audit-d-package.diff`. Its opus review died at the limit: re-dispatch it (prompt shape in the ledger line for EN404; EN404's required fix: EN374 on proposal pack sources, the med-spa "Zenoti … (vendor)" citation). Then fix round, then Merge Audit D (rebase onto feat after R5b-3 if that landed).
- **Next after those:** R5b-4 Google write-back (EN392; brief not written), then R5c (round robin, groups, class, Meet; per-person Google; C193), then the rest of the parity queue below.
- **Open carries:** C180, C184, C185, C186 closed, C187 closed, C189, C190, C191, C192, C193, C194, C195, C196, C197, plus older C176–C178, C181 closed, C182 (closes with EN404's fix).
- **Untracked `client-audits/`** in lane 1 holds real prospect PDFs: never read, commit or upload it (Q8 unanswered).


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
