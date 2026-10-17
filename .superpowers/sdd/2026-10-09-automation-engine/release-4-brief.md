# Release 4 prep (controller, 2026-10-16) — Ruling EN253

Ship feat/lane2j as it stands at the Merge 92-5 head: feat 9e050c01 plus Task 92-5. Release 4 contains everything since Release 3 (main = 991644fd "deploy release 3" on dfb95281):
- Task 98 batches 2 and 3;
- Merge 92 (92-1 webhooks, 92-2 and 92-3 hardening);
- Task 100 templates;
- Task 92-4 money matching;
- Task 92-8 engine;
- Merge 99 (speed);
- Task 92-5 invoices and estimates.

Not included: Task 92-9, which is running in lane 1.

Follow LEDGER\release-3-brief.md and release-3-report.md exactly, with these changes:

1. **Worktree.** Use `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\release-1` (stack AI_CRM_Platform_Release 573xx, app 3300; start it).
   - Make a new branch `release/r4` from `origin/feat/lane2j`.
   - Drop `.superpowers/` and `.claude/skills/subagent-driven-development`.
   - Revert dca4a380 (the local ports) if it is in the history.
   - Then `git merge origin/main` (991644fd), so main fast-forwards.
   - Do not delete `.design-scratch/`.
2. **EN13 (migration order).**
   - Staging's newest migration is the last one Release 3 applied; read release-3-report.md, "Migrations".
   - List every migration on release/r4 that is not on origin/main, in apply order.
   - Re-stamp any that sorts before staging's newest (git mv, content unchanged).
   - Confirm no migration on main is missing or changed.
3. **Full gate on the release stack:**
   - db reset, then seed:packs, then demo:seed
   - test:db
   - unit
   - int
   - typecheck
   - lint
   - build
   - gen:types (no diff)
   - the WHOLE e2e suite

   A failure stops the work and is reported. A known load flake (what-if.test, C128, C129, C133, C99) may be rerun once and must be named.
4. **Release notes for Renan.** Plain words, step by step, with exact PowerShell, in the same shape as Release 3's report (Steps 0–13). They must include:
   - **Backup.**
   - **The Staging folder on origin/release/r4.** Then `npm ci`, and delete `.next/dev/types` in the Staging folder if it exists (pages moved).
   - **The pre-push checks.**
     - The EST- check again.
     - Every check Merge 92 and Task 92-4 name before money flows, in particular "Authorize.net connections without hook_key", with the exact SQL. It is fine for this to be non-zero on staging today, but it must be 0 before real payments.
   - **db push** with the expected migration count.
   - **The cron list after the push.** Give the full expected list and count, including any job that 92-8 or 92-4 added or renamed (for example the signing held-email job).
   - **Main and the deploy.** The main fast-forward sha, then Renan's empty "deploy release 4" commit from the Staging folder.
   - **Vercel variables.**
     - `STRIPE_WEBHOOK_PATH_KEY`: what it is, how to make a random value in PowerShell, and that it goes only into Vercel Production, typed by him.
     - Any other new variable the reports name.
   - **Function Region.** Confirm it is pdx1 (Settings → Functions); Task 99's gains assume it.
   - **seed:packs** with the expected version of every pack. Task 100 and 92-8 bumped packs.
   - **Vendor settings.**
     - The two new Stripe webhook URLs (with the path key) replace the old ones. Name the exact events.
     - Every Authorize.net client presses Connect again, so their hook gets its key.
     - One Authorize.net sandbox check.
     - The "one delivery shows 200" check per webhook.
   - **After-deploy checks.**
     - The new Health alert kinds: what each one means and what to do.
     - The `/pay/` masking.
     - `object-src 'self' blob:` on /d/: a signing PDF still shows.
     - The loading states appear on click.
     - Invoices: copying and extending an estimate.
   - **Unchanged items.** The go-live click-throughs still pending and the decisions waiting on him, carried from Release 3, updated.

**Rules:**
- Never push.
- Never touch main.
- Never read another checkout's .env.local, or .demo/login.md.
- Never touch the lane2 worktree, ports 563xx or 3200, or the main checkout's 553xx or 3100.
- No subagents, and no messages to other sessions.

Write LEDGER\release-4-report.md with the branch head sha, the re-stamps, the migration apply list, the gate counts and the release notes. End with a short summary.
