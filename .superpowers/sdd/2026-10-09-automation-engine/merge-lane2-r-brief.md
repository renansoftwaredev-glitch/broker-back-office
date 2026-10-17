### Merge 92-10a + 92-13 + C134: feat/lane2r = origin/feat + lane 2's three tasks (Ruling EN252 pattern)

Work in LANE 2: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2` (563xx, app 3200). Lane 1 is busy with R4a-3, so do not touch it.

Never run `git add -A`. Never stage `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts` or `.superpowers/`.

**1. Branch.** Run `git fetch origin`, then `git switch -c feat/lane2r origin/feat/automation-engine`. The base must be 66d1c68f (R4a-2 plus the ledger); stop if it is anything else.

**2. Cherry-pick,** in order, every commit from `cdbd566a..origin/feat/lane2q` (head d743013c). List them with `git log --reverse --oneline cdbd566a..origin/feat/lane2q`. That covers:
- 92-10a: 8662c625…e0e67101;
- 92-13: 71f3c07a…71731496;
- C134: 53da7ade… and any fix-round commits.
Skip ledger-only commits.

**3. Re-stamp.** `20261017082209_workflow_folders_polish.sql` (92-10a) sorts before feat's `20261017085503_composer_fixes` (R4a-2).
- Re-stamp it with `npx supabase migration new workflow_folders_polish </dev/null`.
- Keep it byte-identical, byte-compare it, and amend the commit that added it. Fix round 1 (2cfc319b) edits it in place, so make sure that edit lands on the new name.
- Check that no other lane 2 migration sorts before feat's newest.

**4. Newest bodies.** For every function the 92-10a migration re-creates, check whether feat (R4a-1/R4a-2) re-created it since cdbd566a. If so, rebuild from feat's newest body in a NEW migration and say so. Do the same for any policy or trigger it touches.

**5. Conflicts.** Keep both sides. The likely spots:
- `tests/e2e/users.ts` (both lanes);
- `database.types.ts` (regenerate it);
- `src/proxy.ts` (92-13) against anything R4a-2 added under `/api`. The route-list test must list any new route.
- `docs/releases/release-5-notes.md`: add R4a-2's migrations (`20261017065032_conversation_composer`, `20261017085503_composer_fixes`), Send later, saved replies and the re-stamped folder migration.

**6. Full gate, run each once:**
- db reset, then seed:packs, then demo:seed
- test:db
- unit
- int (verbose reporter to a file)
- typecheck
- lint
- build
- gen:types (no diff)
- the FULL e2e suite under the EN268 lock. Lane 1 may hold it; wait.
- demo:reset

The full e2e must pass on the first run. A failure is a finding: if it is load (C140 shape), sample the CPU, name the other processes, run each failed file alone once, and report. Do not push on a real failure.

**7. Push.** Run `git push -u origin feat/lane2r`. The controller then fast-forwards feat to it.

**8. Report:** LEDGER\merge-lane2-r-report.md, with the commit map, the stamp map, the conflicts, the counts and the final sha.

Do not dispatch subagents. Send no cross-session messages.

**Additions (controller, 2026-10-17):**
- **EN292:** every full suite (test:db, int, build and e2e) takes the lock file `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock` (holder, suite and start time) and waits while another holder has it. Focused single files need no lock.
- **C140:** add `test.setTimeout(60_000)` to `tests/e2e/invoices.spec.ts` test 1, with a comment naming its cause (a reload loop under load), as the repeat test has. Make it its own commit before the gate.
