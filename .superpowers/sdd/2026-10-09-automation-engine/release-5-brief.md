# Release 5 prep (controller, 2026-10-17) — Ruling EN308

Ship feat at **82e8507d** (R4a-3 plus the ledger). Release 5 contains everything since Release 4 (main = fae2ec1a, Renan's "deploy release 4" on a6d96c5d):
- Merge 92-9 (funding deadlines, HQ in fewer calls);
- Task 102 (inbound texts on the contact page, with a backfill);
- Task 92-12 (test fixes, the redact cap, invoice editor, signing notice);
- **Conversations: R4a-1 inbox, R4a-2 composer (Send later, saved replies), R4a-3 notes/mentions, search, bulk actions, export, live updates;**
- 92-10b (builder words), 92-10a (workflow folders; drops `workflows.folder`);
- 92-13 (go-live docs, /api 404 catch-all, narrowed proxy matcher EN285);
- C134 (claimed-row sends);
- 92-11 (documents and storage; new cron jobs `signing-written-sweep`, `vault-orphans`).

Not included: Task 98 batch 4 (lane 2, running).

Follow LEDGER\release-4-brief.md and release-4-report.md exactly, with these changes:

1. **Worktree.** Use `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\release-1` (stack AI_CRM_Platform_Release, 573xx, app 3300; start it).
   - Make a new branch `release/r5` from `origin/feat/automation-engine` at 82e8507d.
   - Drop `.superpowers/` and `.claude/skills/subagent-driven-development`.
   - Revert dca4a380 if it is in the history.
   - Then `git merge origin/main` (fae2ec1a), so main fast-forwards.
   - Do not delete `.design-scratch/`.
2. **EN13.**
   - Staging's newest migration is `20261016175539_invoice_carries` (release-4-report.md).
   - List every migration on release/r5 that is not on origin/main, in apply order.
   - Re-stamp any that sorts before 20261016175539 (git mv, content unchanged).
   - Confirm no migration on main is missing or changed.
3. **Full gate on the release stack, each step once:**
   - db reset, then seed:packs, then demo:seed
   - test:db
   - unit
   - int (verbose to a file)
   - typecheck
   - lint
   - build
   - gen:types (no diff)
   - the WHOLE e2e suite

   Every full suite takes the EN292 lock `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`. Lane 2 is running Task 98-4, so wait for the lock.
   A failure is a finding. Under load (Renan keeps Roblox Studio and Blender open), sample the CPU, run each failed file alone once, and name it. A real failure stops the work and is reported.
4. **Release notes for Renan.** Plain words, step by step, with exact PowerShell, in the shape of Release 4's report (Steps 0–13). They must include:
   - **Backup** (as before; the previous one is 20261016-1656).
   - **The Staging folder on origin/release/r5,** then `npm ci`, and delete `.next\dev\types`.
   - **The pre-push checks,** with exact SQL:
     - the 92-10a count: `select count(*) from workflows where folder is not null and btrim(folder) <> '' and folder_id is null` (must be 0; the column is dropped);
     - any check the R4a migrations name;
     - the Release 4 checks still pending.
   - **db push,** with the expected migration count and the list. Say plainly that the Task 102 and R4a-1 backfills run during the push.
   - **The cron list after the push:** the full expected list and count (25 per the go-live drift test: verify), naming the new jobs.
   - **Realtime:** the R4a-3 migration adds `conversations` to the `supabase_realtime` publication. Say how Renan checks it is listed in the dashboard (Database → Publications) after the push.
   - **Main and the deploy:** the main fast-forward sha, then Renan's empty "deploy release 5" commit from the Staging folder, with exact PowerShell.
   - **Vercel:** any new variable, if any (say "none" if none). Function Region: still iad1 — remind once that pdx1 is the speed win (Settings → Functions → pdx1, redeploy); not required.
   - **seed:packs:** the expected version of every pack. R4a-2 bumped 11 packs (saved replies).
   - **After-deploy checks, in plain steps:**
     - the Conversations menu item and badge;
     - an inbound text shows in the inbox and on the contact page;
     - the composer sends a test text and email to Renan's own contact;
     - Send later at a near time arrives;
     - a note with @mention reaches the bell;
     - search finds a word in a message;
     - Export downloads a CSV;
     - live update: two tabs;
     - `POST /api/shell` with no session gives a 307 to /login, and an unknown `/api/x` gives 404 JSON (curl lines);
     - the Workflows list folders still show.
   - **Unchanged items:** the go-live click-throughs still pending and the decisions waiting on him, updated (Function Region, Stripe Smart Retries, partner cutover, old backups, admins see Health, JWT signing keys, and rotating the staging service-role key).
   - **Release 4 Step 12:** the next-day cron check is still pending; ask for his screenshot.

**Rules:**
- Never push.
- Never touch main.
- Never read `.env.local` or `.demo/login.md`.
- Never touch the lane2 worktree (563xx, 3200) or lane 1 (553xx, 3100).
- No subagents, and no messages to other sessions.

Write LEDGER\release-5-report.md with the branch head sha, the re-stamps, the migration apply list, the gate counts and the release notes. End with a short summary.
