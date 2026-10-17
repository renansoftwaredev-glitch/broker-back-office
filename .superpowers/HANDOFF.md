# Handoff — Trifecta CRM build (updated 2026-10-16 late evening, for a new Claude session on Renan's PC)

Read this first, then the last ~80 lines of the ledger: `.superpowers/sdd/2026-10-09-automation-engine/progress.md` (LEDGER). Everything is on GitHub (`renansoftwaredev-glitch/trifecta-crm`) and in the PC folders below. The ledger has every ruling (EN1–EN262) and every task line. When the ledger and git disagree, trust git, then add a ledger line saying what you found.

## Where everything is (Renan's PC, Windows)
- **Lane 1 (main build):** `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`.
  - Stack `AI_CRM_Platform_Engine` on 553xx, app 3100.
  - Agent context: LEDGER `pc-context.md`.
- **Lane 2:** `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, now on branch `feat/lane2m`.
  - Stack `AI_CRM_Platform_Lane2` on 563xx, app 3200.
  - Never stage the skip-worktree files `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts`.
  - Agent context: `pc-context-lane2.md`.
- **Release worktree:** `...\Worktrees\release-1`, on `release/r4` (shipped).
  - Stack `AI_CRM_Platform_Release` on 573xx, app 3300 (stopped).
  - Never delete its `.design-scratch/`.
  - It is free between releases, so reviewers can use it detached.
- **Staging folder:** `C:\Users\Renan\Desktop\AI CRM Platform Staging`, the ONLY folder linked to staging Supabase (ref `uclvrurgjogbrqejpbxr`). Renan runs backups, `db push`, `seed:packs` and his deploy commits there.
- **Backups:** `C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db\<stamp>`. The latest is `20261016-1656`, taken before Release 4.
- **Memory:** `C:\Users\Renan\.claude\projects\C--Users-Renan-Desktop-AI-CRM-Platform\memory\` (index MEMORY.md).

## Staging now (https://trifecta-crm.vercel.app)
- **Release 4 shipped 2026-10-16.** main = `fae2ec1a` (Renan's "deploy release 4" on `a6d96c5d`).
  - 19 migrations pushed, the last `20261016175539_invoice_carries`.
  - 23 cron jobs, all succeeding.
  - Packs: ai-agency 15, roofing 14; appointment, funding, hvac, job-estimate, plumbing and visit 13; b2b, consult, credit-repair, law-firm and membership 12.
  - Health: all checks passing. The Vault check was run, with Success.
- **Vercel Production:** `STRIPE_WEBHOOK_PATH_KEY` is set (Production only). Stripe and Authorize.net are not connected on staging, so release step 9 was skipped.
  - **The Function Region is still iad1** (`X-Vercel-Id: iad1::iad1`). Renan skipped the pdx1 change. It is the biggest speed win: Vercel → Settings → Functions → pdx1, then redeploy. Remind him once, but don't push.
- **Pending with Renan:** Release 4 Step 12, the next-day cron check (the SQL is in LEDGER `release-4-report.md`). Ask for his screenshot.
- The staging service_role key was pasted in chat on 2026-10-15. Rotate it before real client data lands on staging. Production gets its own key.

## In flight at the handoff (check these FIRST)
1. **Merge R4a-1 (lane 1).** The approved Conversations inbox is being rebased onto `origin/feat/lane2l`, with its migration re-stamped after `20261017014903_redact_text_cap`, then the full gate and a fast-forward push of feat. Brief: LEDGER `merge-r4a-1-brief.md`.
   - **Done if** `origin/feat/automation-engine` contains `65799a1c` plus the R4a-1 commits (local rebased head was `b6b4f549` before the gate) and LEDGER `merge-r4a-1-report.md` exists.
   - Otherwise, look at `git status` and `git log origin/feat/automation-engine..feat/automation-engine` in lane 1. Finish the gate per the brief, or re-dispatch an implementer with the brief. Never force-push.
2. **Task 92-10b (lane 2),** builder words: C52, C78, C82, C83, C103, C105, C106, C109, C111, C112, C117, C121.
   - The implementer is DONE: 13 commits on `feat/lane2m` (base `65799a1c`), pushed. Report and package are in LEDGER (`task-92-10b-report.md`, `task-92-10b-package.diff`).
   - An opus **review was running** at the handoff. **Done if** LEDGER `task-92-10b-review.md` has a verdict. Otherwise dispatch a fresh opus reviewer with the brief, report and package.
   - **Then:** fix rounds if needed, "Task 92-10b: complete", and merge it the EN252 way (rebase `feat/lane2m` onto the newest `origin/feat`; it has no migration; gate; push as `feat/lane2n`). Lane 1 then rebases onto it, or fast-forwards if it has no unpushed commits.
   - EN263: the texting needs say "Set up texting for this client" without the provider's name.
3. **Ledger not committed** since 96a9a4fb, with many new files (briefs, reports, reviews, packages, the spec). When lane 1 is free, commit them by path with `git add -f` and `git commit -- <paths>`, then push feat. Never do this during a merge or rebase.

## Next work queue
- **Lane 1: Conversations (R4), Renan's top ask.** "do it just like go highlevel"; "calls too"; the Call button works BOTH ways, browser or ring-my-phone, and each person picks. Spec: LEDGER `r4-conversations-spec.md`. Renan said "do what you think is best", so it is approved. Move the spec into `docs/superpowers/specs/2026-10-16-conversations-design.md` with the next ledger commit.
  - **R4a-2,** the composer (brief ready: LEDGER `task-r4a-2-brief.md`): the Text/Email switch, segment counter, `/` snippets with a Saved replies settings page and pack snippets, Send later via `scheduled_messages` drained by the minute job, and drafts in localStorage.
  - **R4a-3,** to write: internal notes with @mentions (`conversation_notes`, `notification_add`), message-text search (tsvector + GIN, invoker), bulk actions, Export conversation (CSV), and live updates (Supabase Realtime on `conversations`).
  - **R4b-1/2/3,** calls: `user_call_settings` (mode, cell); ring-my-phone through the Twilio REST API; the outbound route `/api/hooks/twilio/voice/out`; the browser dialer through `@twilio/voice-sdk` (the one new dependency; per-client API key and TwiML App via the Twilio API, stored in Vault; tokens per user); incoming calls to the browser via `<Client>`; call outcomes firing a `call.outcome` trigger; Twilio transcripts plus an AI summary per call (no summary for funding/credit clients).
  - **R4c,** AI replies: Suggest reply first, then Auto-pilot with handover, off by default.
- **Lane 2 queue,** non-conflicting with Conversations:
  - 92-10a, workflow folders;
  - 92-11, documents and storage;
  - 92-13, docs, plus C135 (go-live lists 17 cron jobs, not 23), C136 (unused `CONNECT_EVENTS`) and **C137 (a POST to an unknown `/api/*` path answers 200: add an `src/app/api/[...rest]/route.ts` 404 before Stripe goes live)**;
  - C134, three sends that still use their first read: the engine repeat send, Mark as sent and `sendEstimate`;
  - Task 101, template engine gaps, including C101 (reminders for invoices already open when the template is switched on);
  - Task 98 batches 4 and 5 (design polish; batch 4 after R4a-2 lands its Settings page);
  - watch rows C140 and C141 (load flakes).
- **Release 5** (when Conversations R4a is in, or sooner if Renan asks):
  - **Contents so far:** 92-9 funding deadlines plus HQ in fewer calls (C126); Task 102 (inbound texts show on the contact page, with a backfill on push); 92-12 (test fixes, the redact cap, the invoice editor no longer shifting, the signing "Sent again" notice); the R4a-1 inbox; 92-10b when merged.
  - **How:** follow `release-4-brief.md` / `release-4-report.md`, cutting a release/r5 branch from the feat head.
  - **New notes for Renan:** the Conversations menu item; inbound texts now visible (the backfill runs during db push); the re-stamped migrations list.
- **Parked by Renan** (do not start unless he asks): Task 103 (client health score, AI morning brief, call grader). Skipped: SOP library, EOD reports, quiet-client alert.
- **Later:** R5 (booking pages, forms, chat widget); production go-live (domain, Google production app, Supabase Pro, Vercel Pro, live Stripe and Twilio, A2P 10DLC); the lawyer packet (never a gate).

## Decisions waiting on Renan (from release-4-report.md)
1. Function Region pdx1.
2. Stripe Smart Retries for "Failed payment recovery".
3. When to run the partner portal cutover.
4. Deleting staging backups older than the last three.
5. Whether admins should see Health.
6. Moving staging to Supabase's new JWT signing keys, which makes pages faster. That is an account change; write him the steps when he says so.

## Hard rules (Renan's, binding)
- Never read `.env.local` or `.demo/login.md`. Keys go only into Vercel or a terminal, typed by Renan. If he pastes a secret in chat, tell him plainly.
- Ask before: pushing to main, any staging db push, any merge to main, anything irreversible or account-related. Pushing `feat/automation-engine` and lane branches as steps finish is fine.
- Every release ends with Renan's empty "deploy release N" commit from the Staging folder; give him the exact PowerShell. The staging `db push` runs from the Staging folder BEFORE main moves.
- Never use `--linked` or `--db-url` against hosted; never run `supabase config push`.
- Never `git add -A`; stage by path. Never stage `docs/design/slogan-options.png`, `docs/screenshots/`, `scripts/walkthrough/` or `.superpowers/` in code commits.
- Migrations:
  - only via `npx supabase migration new`;
  - never edit a migration that has run anywhere shared (an unpushed one may be edited in place, as R4a-1 did);
  - re-create functions from their NEWEST bodies, with grants restated;
  - no overloads.
- No AI or tool names in client-facing text; never copy GHL branding or wording; numbers are facts or labelled [A].
- Credit repair is on hold. Funding offers go to business owners with consent, never by text. Lawyer questions never block anything.
- No reports to other sessions; this overrides the global CLAUDE.md report-handoff rule.
- Keep going without check-ins. Decide and log "Ruling ENnnn: what — why — cost". Talk to Renan in plain, short words, ONE step at a time when he must click or type something.
- Never run unit and e2e at the same time. Run `npm run demo:reset` after e2e. Gates must pass on the FIRST run now (92-12, EN258 warm-up). A failure is a finding: name it and decide; don't silently rerun.
- Old partner portal at `C:\Users\Renan\Desktop\partner-portal`: read the source only; never read `app.env`, `dev.env` or `dev.db*`; never run it.
- The Chrome extension was not connected this session. GHL study in Renan's Chrome is allowed (memory "GHL study allowed"), read-only.

## How this build is run (the SDD rhythm)
- **Per task:**
  1. Brief in LEDGER (`task-<id>-brief.md`).
  2. Implementer (opus, background).
  3. Review package: `git diff BASE..HEAD -- . ':(exclude).superpowers' ':(exclude).claude'` into `task-<id>-package.diff`.
  4. Opus reviewer, writing `task-<id>-review.md`.
  5. Fix rounds: resume the implementer with SendMessage.
  6. Scoped re-review: resume the reviewer.
  7. "Task <id>: complete" in the ledger.
- **Merges between lanes (EN252 pattern):**
  - build the lane's work on top of `origin/feat` as a new lane branch (`feat/lane2X`), re-stamping migrations that sort before feat's newest, run the full gate, and push;
  - lane 1 then rebases its unpushed commits onto that branch, so feat always moves as a fast-forward;
  - no merges into lane 1 while its implementer is working (EN235).
- One committer per checkout at a time. Reviewers can use the release worktree when both lanes are busy.

## Releases to staging (as Release 4 ran)
1. Cut `release/rN` from the feat head in the release worktree, drop `.superpowers/` and `.claude/skills/subagent-driven-development`, revert the local ports commit (dca4a380) if present, then `git merge origin/main`.
2. Re-stamp any migration that sorts before staging's newest (EN13).
3. Run the full gate on 573xx, including build.
4. Write Renan's steps, as in release-4-report.md.
5. Get his yes, then push the branch.
6. Then, one step at a time, with Renan:
   1. the backup;
   2. the Staging folder on the release, with `npm ci` and deleting `.next\dev\types`;
   3. the pre-push SQL checks;
   4. `migration list`, the dry run and `db push`;
   5. the cron check;
   6. his OK, then `git push origin <sha>:refs/heads/main`;
   7. his deploy commit;
   8. `seed:packs` (he types the service role key from https://supabase.com/dashboard/project/uclvrurgjogbrqejpbxr/settings/api-keys, then closes the window);
   9. the checks.

## Rulings this session (EN234–EN262; full text in the ledger)
- EN234–EN247: Release 3; lane and merge order; the Twilio AccountSid mismatch; Speed (EN237); counsel is not a gate (EN238); template quality (EN239); webhook alerts (EN240); 92-5 on current feat (EN247).
- EN248: C101 goes to Task 101.
- EN249: the Merge 99 re-stamps.
- EN250: send from the claimed invoice row.
- EN251: C126 folded into 92-9.
- EN252: lane-branch merges.
- EN253: Release 4 scope.
- EN254: 92-12 in lane 2.
- EN255: deadline job locks only acting lines.
- EN256: rerun the 4 e2e files with workers=1.
- EN257: Conversations next, like GHL.
- EN258: e2e warm-up instead of bigger timeouts.
- EN259: the 22-systems picks, later parked.
- EN260: Conversations is core.
- EN261: an unread message is never lost (inbound_seq).
- EN262: a 180 s warm-up limit.
