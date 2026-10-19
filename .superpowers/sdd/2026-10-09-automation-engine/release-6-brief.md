# Release 6 prep (controller, 2026-10-18) — Ruling EN338

Ship feat at **66330ff5**. Release 6 contains everything since Release 5 (main = 8936e227, Renan's "deploy release 5"):
- **Calls:** R4b-1 (My calls, ring-my-phone, the outbound route, calls in the thread, outcomes, the "After a call" trigger),
  R4b-2 (calls in the browser: tokens, TwiML App, incoming calls to the browser), R4b-3 (transcripts of recorded calls and voicemails
  and a three-line AI summary; the per-number switch);
- Task 98-4 (settings depth, clients list, audit log, state rules, plans and prices);
- C152, C154, C158 (composer caret, composer test, IME guard, browser error shapes);
- **Task 101** (template engine gaps: open-invoice catch-up and its hourly job, deposit invoices, estimate viewed, late cancels,
  review rating, digest content, hard declines, future-appointment condition, agency payment received, plan change "replaced").

Not included: R4c-1 (lane 1, running).

Follow LEDGER\release-5-brief.md and release-5-report.md exactly, with these changes:

1. **Worktree.** `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\release-1` (stack AI_CRM_Platform_Release, 573xx, app 3300; start it).
   New branch `release/r6` from `origin/feat/automation-engine` at 66330ff5. Drop `.superpowers/` and
   `.claude/skills/subagent-driven-development`; revert dca4a380 if it is in the history; then `git merge origin/main` (8936e227) so main
   fast-forwards. Do not delete `.design-scratch/`.
2. **EN13.** Staging's newest migration is `20261017204340_conversation_search_fixes` (release-5-report.md). List every migration on
   release/r6 not on origin/main, in apply order (expect 12: `20261017212339_calls_outbound` through
   `20261018184731_subscription_plan_ref`; verify). Re-stamp any that sorts before 20261017204340. Confirm no migration on main is
   missing or changed.
3. **Full gate on the release stack, each step once:** db reset, seed:packs, demo:seed; test:db; unit; int (verbose to a file);
   typecheck; lint; build; gen:types (no diff); the WHOLE e2e suite. Every full suite and Playwright run takes
   `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock` with an **exclusive create** (EN337: fail if it exists, then wait; check it
   still names you before each suite; never overwrite it). Lane 1 is running R4c-1, so wait for the lock. A failure is a finding: EN321
   decides load (timeout only, CPU ≥99% recorded, alone `--repeat-each=3` gives 0 failures); a real failure stops the work and is reported.
4. **Release notes for Renan**, plain words, one step at a time, exact PowerShell, in the shape of Release 5's report. They must include:
   - **Backup** (the previous one is the Release 5 backup named in release-5-report.md).
   - **The Staging folder on origin/release/r6**, then `npm ci`, and delete `.next\dev\types`.
   - **Pre-push checks** with exact SQL: any check the new migrations name (read each one: backfills, NOT VALID checks, dropped
     functions `client_daily_digest` and `subscription_from_provider`), and the Release 5 checks still pending.
   - **db push** with the expected migration count and list; say plainly which backfills run during the push (the hipaa switch backfill
     from R4b-3, any Task 101 backfill).
   - **The cron list after the push:** the full expected list and count (go-live §11 (b) and its drift test), naming the new job(s)
     (`invoice-catch-up` at :23 hourly from Task 101; verify any other).
   - **Main and the deploy:** the main fast-forward sha, then Renan's empty "deploy release 6" commit from the Staging folder, exact
     PowerShell.
   - **Vercel and vendors:** grep the diff for every new `process.env` name and every new webhook route
     (`/api/hooks/twilio/...` voice, browser token, transcript callbacks) and say exactly what Renan must set, or "none". Twilio pieces
     per client (TwiML App, API key, Conversation Intelligence service) are made by the app on Connect: say whether an already-connected
     Twilio client needs a reconnect or a button press to get browser calls and transcripts. Function Region: remind once that pdx1 is the
     speed win; not required.
   - **seed:packs:** the expected version of every pack (Task 101 bumped them one past Release 5's).
   - **After-deploy checks, in plain steps:** My calls saves a cell; Call on a contact rings Renan's phone from the business number;
     browser calling (if the staging Twilio is connected; else carried to go-live); a recorded call or voicemail shows "Still being
     written" then its transcript and summary (or carried, with why); the per-number switch shows; the Settings links count; the audit
     log reads by day; the Workflows gallery shows the new Task 101 templates; HQ Health "No problems found" (the new hourly job may not
     have run yet); `POST /api/shell` with no session 307 and unknown `/api/x` 404 (curl lines).
   - **Carried:** the Release 5 checks that could not run on staging (11.4–11.10: texting, email, contacts), the go-live
     click-throughs, the R4b-3 go-live checks (a)–(e), the Task 101 go-live lines (Authorize.net responseReasonCode, Stripe payments order,
     platform invoice.paid after a failure), and the decisions waiting on Renan (Function Region, Stripe Smart Retries, partner cutover,
     old backups, admins see Health, JWT signing keys, rotating the staging service-role key).

Rules: never push; never touch main; never read `.env.local` or `.demo/login.md`; never touch lane 1 (553xx, 3100) or the lane2 worktree
(563xx, 3200); no subagents and no messages to other sessions; commit by path, never `git add -A`.

Write LEDGER\release-6-report.md with the branch head sha, any re-stamps, the migration apply list, the gate counts and the release
notes. End with a short summary.
