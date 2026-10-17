### Merge 92-10b: feat/lane2n = origin/feat + Task 92-10b (Ruling EN252 pattern)

Work in LANE 2: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2` (563xx, app 3200). Lane 1 is busy with R4a-2, so do not touch it.

Never run `git add -A`. Never stage `supabase/config.toml` or `tests/unit/scripts/demo-safety.test.ts`.

**1. Branch.** Run `git fetch origin`, then `git switch -c feat/lane2n origin/feat/automation-engine`. The base must be f6777285 (R4a-1 plus the ledger and spec commits); stop if it is anything else.

**2. Cherry-pick** every commit from `65799a1c..origin/feat/lane2m` (head b96140c1), in order. List them with `git log --reverse --oneline 65799a1c..origin/feat/lane2m`; there should be 18 (13 for the task plus 5 for fix round 1). Do not pick anything under `.superpowers/`. The base already carries the ledger, so drop any ledger-only commit and say so.

**3. Re-stamp.** 92-10b has no migration; confirm that with `git diff --name-only 65799a1c..origin/feat/lane2m -- supabase/migrations` returning nothing.

**4. Conflicts.** Keep both sides. These are the likely ones:
- `src/components/workflow-builder.tsx`, `step-card.tsx` and `describe.ts` (R4a-1 should not touch them; check);
- `tests/e2e/design.spec.ts` (R4a-1 added `conversations` to ROUTE_WORDS);
- the pinned-bar CSS (92-10b's `scroll-padding-bottom` 6rem);
- `database.types.ts`: regenerate it if it is touched.

**5. Full gate, run each once:**
- db reset, then seed:packs, then demo:seed
- test:db
- unit
- int
- typecheck
- lint
- build
- gen:types (no diff)
- the FULL e2e suite, under the e2e lock (Ruling EN268)
- demo:reset

The e2e suite must pass on the first run. A failure is a finding, not a rerun. If the failure is load (C140 shape), sample CPU, name the other processes, run each failed file alone once, and report.

**6. Push.** Run `git push -u origin feat/lane2n`. Lane 1 will rebase its unpushed R4a-2 commits onto it later, so feat moves as a fast-forward.

**7. Report.** Write it to LEDGER\merge-92-10b-report.md, with the commit map, the conflicts, the counts and the final sha.

Do not dispatch subagents. Send no cross-session messages.
