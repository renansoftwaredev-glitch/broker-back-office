### Merge QF-5: lane 1 feat = 137a094c + QF-5 cherry-picked from lane 2 (ruling EN798)

Work in LANE 1: `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine` (stack 553xx, app 3100).
- Lane 2 is read-only for you.
- QA-3 testers use `Worktrees\release-1` and the app on 3300. Never touch them.

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.

**Read first:**
- `LEDGER\task-qf5-rereview-4.md` (APPROVED).
- The QF-5 report's gate sections.
- Rulings EN790 and EN793 to EN798 in `progress.md`.

**1. Base.**
- HEAD must be `137a094c`, and equal to `origin/feat/automation-engine`. Stop if not.
- `git status` shows only ` M .superpowers/.../progress.md`. That is the controller's: never stage, restore or stash it.

**2. Cherry-pick,** in order, with `-x`, every commit in `6496b1cd..origin/feat/lane2-qf5` (head `c1488e49`).
- List them with `git log --reverse --oneline 6496b1cd..origin/feat/lane2-qf5`.
- `6496b1cd` is QF-4's last commit; feat already has QF-4.
- Skip ledger-only commits.
- Expect no conflict. If one comes, keep both sides and report it.
- Then `npm ci`: package.json adds the dev dependency `happy-dom` 21.0.4.

**3. Reduced merge gate (EN798).** QF-5 changes no SQL and no server action. It changes the writer, its helper `src/lib/signing/signers.ts`, the field editor's words, tests, a Playwright config and one dev dependency. So:
1. Clear `.next`. Run typecheck and lint.
2. The WHOLE unit suite.
3. Signing e2e:
   - `npm run test:e2e:writer` on `next dev` (three browsers);
   - every other signing spec alone, in Chromium: signing, signing-fields, signing-handoff, signing-signer, signing-signers, signing-write and bulk-send if present.
4. A production build (`next build`, then `next start -p 3100`). Then:
   - `npm run test:e2e:writer` against it;
   - csp.spec in three browsers.
   Stop the server after.

EN688 applies: rerun a failure alone. If it passes alone, it is a load flake; if it fails alone twice, it is red. A setup error is not a failure. A red is a finding: stop, do not push.

**4. Lock and quiet machine:**
- **The lock file** is `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`.
  - Take it with noclobber and a holder line `lane1 merge QF-5 <step> <UTC>` for steps 2 to 4. Wait while another holder has it; never overwrite it.
- **Quiet machine:** no gate while a game is busy. Idle Roblox is fine.
  - QA-3 testers run browsers against 3300 at the same time. That is expected load: under EN688 a load failure passes alone.
- **EN789:** stop every waiter and process you start before you hand back.

**5. C420, tightened:**
- Restore only rewritten `.png` files under `.superpowers/sdd/**/design/built/`, one path at a time.
- Never restore a folder, `.superpowers`, or any `.md` or `.diff` file. `progress.md` must still show ` M` after.

**6. Push** the backup only: `git push origin HEAD:refs/heads/feat/lane1-qf5`. Never push `feat/automation-engine`; the controller does.

**7. Report:** `LEDGER\merge-qf5-report.md`. Include:
- the commit map;
- any conflict;
- each gate step with exact counts, the lock times and the CPU;
- any rerun;
- the C420 before and after;
- the final sha.

If the harness refuses the write, put the full text in your final message under a line that reads exactly `# Merge QF-5 report`.

**Never-rules:**
- Never run `git add -A`, never a bare `git stash`, never a force-push.
- Never stage `.superpowers/`, `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts`, `client-audits/`, `reports/`, `research_notes/`, `.impeccable/`, `docs/screenshots/` or `scripts/walkthrough/`.
- Never read `.env.local`, `.demo/login.md` or `client-audits/`.
- Never kill a process you did not start. Never call the real model.
- Commit with `git commit -F`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No subagents. Send no cross-session messages.
