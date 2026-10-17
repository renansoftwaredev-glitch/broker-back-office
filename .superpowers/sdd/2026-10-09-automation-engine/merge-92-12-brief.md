### Merge 92-12: feat/lane2l = origin/feat + Task 92-12 (Ruling EN252 pattern)

Work in LANE 2: C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2 (563xx, app 3200). Lane 1 is busy with R4a-1, so do not touch it.

Never run `git add -A`. Never stage `supabase/config.toml` or `tests/unit/scripts/demo-safety.test.ts`.

**1. Branch.** Run `git fetch origin`, then `git switch -c feat/lane2l origin/feat/automation-engine`. The base must be 93f2ed20 (Task 102); stop if it is anything else.

**2. Cherry-pick** every commit from `d077a605..origin/feat/lane2k` (head d2058b93), in order. List them with `git log --reverse --oneline d077a605..origin/feat/lane2k`; there should be 21.

**3. Re-stamp.** `20261016191756_redact_text_cap.sql` sorts before feat's newest migration (Task 102's, and 92-9's 205813). Re-stamp it with `npx supabase migration new redact_text_cap`, keep it byte-identical, byte-compare it, and amend its commit.

**4. Newest bodies.** Check that `redact_text` on feat has not been re-created since d077a605. If it has, rebuild from feat's newest body in a NEW migration. Check every other function the 92-12 migration touches the same way.

**5. Conflicts.** Keep both sides. These are the likely ones:
- `tests/e2e/helpers.ts`;
- the e2e specs 92-9 and Task 102 touched;
- the Playwright global setup;
- `database.types.ts`: regenerate it.

**6. Full gate, run each once:**
- db reset, then seed:packs, then demo:seed
- test:db
- unit
- int
- typecheck
- lint
- build
- gen:types (no diff)
- the FULL e2e suite, with the new warm-up; it must pass on the first run, and a failure is a finding, not a rerun
- demo:reset

**7. Push.** Run `git push -u origin feat/lane2l`.

**8. Report.** Write it to LEDGER\merge-92-12-report.md, with the commit map, the stamp map, the conflicts, the counts and the final sha.

Do not dispatch subagents. Send no cross-session messages.
