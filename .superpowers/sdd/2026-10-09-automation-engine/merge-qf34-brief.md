### Merge QF-3 + QF-4: lane 1 feat = QF-3 (approved) + QF-4 cherry-picked from lane 2, then the combined merge gate (ruling EN785)

Work in LANE 1: `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine` (local stack AI_CRM_Platform_Engine: API 55321, db 55322, app 3100). Lane 2 (`Worktrees\lane2`) is read-only for you: read its branch, never change it. The QA production app on port 3300 (`Worktrees\release-1`) stays alone.

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.

**Read first:**
- `LEDGER\task-qf3-rereview.md` and `LEDGER\task-qf4-rereview.md` (both APPROVED). Read their merge notes.
- In `LEDGER\progress.md`, read rulings EN785 to EN788 and the merge notes under EN786.
- Skills: `database-migrations`, `supabase-postgres-best-practices`, `verification-before-completion`.
- AGENTS.md: this Next.js has breaking changes. If a conflict touches the proxy, CSP or headers, read the matching guide in `node_modules/next/dist/docs/` first.

**1. Base.**
- `HEAD` must be `8762500c` (QF-3 fix round 1, = `origin/feat/lane1-qf3`). Its ancestor is `origin/feat/automation-engine` at `659ed187`. Stop if either is different.
- `git status` must show only ` M .superpowers/.../progress.md`. That is the controller's uncommitted ledger: never stage it, restore it or stash it.

**2. Cherry-pick QF-4,** in order, every commit in `222c4a5d..origin/feat/lane2-qf4` (16 commits, head `6496b1cd`).
- List them with `git log --reverse --oneline 222c4a5d..origin/feat/lane2-qf4`.
- Skip any commit that only touches the ledger.
- Use `git cherry-pick -x`.

**3. Migrations.**
- QF-4's `20261111120000_qf4_deals_contacts_at_volume.sql` sorts before QF-3's six `20261111145*` migrations and `20261112000600_qf3_fix_round_1.sql`.
- Keep its name. None of these has shipped, and all of them go to staging in the same Release 9 push.
- Confirm that no QF-4 migration sorts before `20261111061600` (the newest migration on `origin/feat` before QF-3).

**4. Live sessions (QF-3's SA2) against QF-4's code.**
- **pgTAP:** QF-4's pgTAP files that set JWT claims (`deals_at_volume.test.sql` is new; `owners.test.sql` and `search_contacts.test.sql` are edited) must use QF-3's pgTAP live-session helper, the way commit `b3478ae1` changed the other files.
- **Other tests:** `git grep -n "request.jwt.claims" -- tests scripts src` must show only sites that carry a live `session_id`. Today there are three: staff-alerts, calendars and deadlines. Add any new site from QF-4.
- **Functions:** QF-4 adds or re-creates `pipeline_stage_totals`, `pipeline_board_cards`, `count_contacts` and `search_contacts`. Run QF-3's `live_session.test.sql` catalog checks against them.
  - If a SECURITY DEFINER function checks access without the shared access helpers (so it skips `session_live`), fix it in a NEW migration timestamped after `20261112000600`. Rebuild it from its newest body and add the live-session check, with a pgTAP test that fails first.
  - Never edit an older migration in place.

**5. Conflicts.** Keep both sides. The likely places:
- `src/app/api/errors/route.ts`: one import line. QF-3 removed `@/lib/supabase/server`.
- `src/lib/database.types.ts`: regenerate it with `gen:types`; do not merge it by hand.
- `supabase/tests/owners.test.sql` and `supabase/tests/search_contacts.test.sql`.
- `tests/e2e/helpers.ts`, `tests/e2e/team.spec.ts` and `tests/e2e/vault.spec.ts`.

Write each conflict, and how you resolved it, in the report.

**6. Combined merge gate (EN785).** Under the lock, on a quiet machine. Run each step once:
1. Clear `.next`. Run db reset, then `seed:packs`, then `demo:seed`.
2. The WHOLE `test:db`.
3. The WHOLE unit suite.
4. The WHOLE integration suite (verbose reporter to a log file in LEDGER).
5. typecheck and lint.
6. `gen:types`: no diff after step 5's regeneration is committed.
7. The production build (`next build`, then `next start -p 3100`):
   - Run `csp.spec` and `prefetch.spec` in Chromium, Firefox and WebKit.
   - Check the headers with `curl -I` on `/login`, `/api/nope`, `/b/pay/<token>` and `/c/<token>`, as QF-4's gate did.
   - Stop the server after.
8. The WHOLE e2e suite once, with `--workers=1`, on `next dev`.
   - EN688: rerun any failure alone at once. If it passes alone, it is a load flake; if it fails alone twice, it is red. A setup error is not a test failure.
   - `funding-money.spec` must pass now: feat already has `437de5c5`.
9. `demo:seed` then `demo:reset`, twice.

A real failure (red under EN688) is a finding. Fix it in its own commit only if the cause is the merge itself (a conflict, a missing live session, a stale test), and say so. Otherwise stop and report; do not push.

**7. C420, tightened.**
- Run `git status --short -- .superpowers` before and after the gate.
- After a run, restore ONLY the rewritten `.png` files under `.superpowers/sdd/**/design/built/`, each with its own `git checkout -- <path>`.
- Never restore a folder, `.superpowers` itself, or any `.md` or `.diff` file. `progress.md` must still show ` M` after.

**8. Push.**
- Push the backup only: `git push origin HEAD:refs/heads/feat/lane1-qf34`.
- Never push `feat/automation-engine`. The controller checks your report, then pushes feat as a fast-forward.

**9. Report:** `LEDGER\merge-qf34-report.md`. Include:
- the commit map (lane 2 sha to lane 1 sha), and the skipped commits;
- the conflicts and how each was resolved;
- step 4's findings: the pgTAP files changed, the grep output, and the catalog check result for QF-4's functions;
- each gate step with exact pass, fail and skip counts, the lock times, and CPU samples, with any game named;
- any rerun under EN688;
- the C420 before and after;
- the final sha.

If the harness refuses a write to LEDGER, put the full text in your final message.

**Lock and quiet machine:**
- **The lock file** is `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`.
  - Take it with noclobber, with a holder line: `lane1 merge QF-3+QF-4 <step> <UTC time>`.
  - Wait while another holder has it. Never overwrite another holder's line.
  - Release it when the gate ends or when you stop.
- **Quiet machine:** run the gate only when no game is busy. Renan plays VALORANT (`VALORANT-Win64-Shipping.exe`, 2 to 5 cores).
  - An idle Roblox client at 3 to 5% of one core is acceptable.
  - Sample the CPU before each whole suite.
  - If a game becomes busy mid-run, stop your own processes, release the lock, wait, and resume from the step that was interrupted.

**Never-rules:**
- Never run `git add -A`, and never use a bare `git stash`. Never force-push.
- Never stage any of these:
  - `.superpowers/`, `supabase/config.toml` or `tests/unit/scripts/demo-safety.test.ts`;
  - a `database.types.ts` that differs only in line endings;
  - `client-audits/`, `reports/`, `research_notes/`, `.impeccable/`, `docs/screenshots/` or `scripts/walkthrough/`.
- Never read `.env.local`, `.demo/login.md` or `client-audits/`.
- Never kill a process you did not start.
- Never call the real AI model or run the paid statement eval.
- Commit with `git commit -F` and a message that ends with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Do not dispatch subagents. Send no cross-session messages.
